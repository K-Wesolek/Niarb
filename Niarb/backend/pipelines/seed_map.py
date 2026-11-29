"""
Seed-based functional connectivity maps with honest statistics.

Given a 4D run (ideally denoised and in MNI space) and a seed — a sphere around
an MNI coordinate, a voxel, or an ROI mask — this computes, for every brain
voxel:

* ``r``      Pearson correlation with the mean seed time series
* ``z``      Fisher transform, atanh(r) — the scale on which maps are averaged
* ``zstat``  z · sqrt(N_eff − 3): an approximate standard-normal statistic

N_eff, the effective number of independent samples, is NOT the number of
volumes: band-pass filtering and the slow BOLD response make neighbouring
volumes correlated, and treating them as independent inflates every
statistic. Niarb uses Bartlett's (1946) large-lag correction, as in
Afyouni, Smith & Nichols (2019, xDF) simplified to a brain-wide autocorrelation:

    N_eff = N / (1 + 2 Σ_k ρ_seed(k) · ρ_brain(k)),  k = 1 … N/4

Thresholds are reported three ways — |r|, uncorrected p < 0.001 and
Benjamini–Hochberg FDR q < 0.05 — because "the map and its threshold are one
finding".
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import nibabel as nib

__all__ = ["SEED_PRESETS", "seed_map"]

#: Classic seeds, MNI mm. Sources in the ``ref`` field.
SEED_PRESETS = {
    "pcc": {"label": "Posterior cingulate (default mode)", "mni": [0, -52, 18],
            "ref": "nilearn seed-based tutorial; Fox et al., 2005"},
    "mpfc": {"label": "Medial prefrontal (default mode)", "mni": [0, 50, -5],
             "ref": "Fox et al., 2005"},
    "l_m1": {"label": "Left motor cortex (hand)", "mni": [-37, -21, 58],
             "ref": "Biswal et al., 1995 (the first resting-state map)"},
    "r_m1": {"label": "Right motor cortex (hand)", "mni": [37, -21, 58],
             "ref": "Biswal et al., 1995"},
    "v1": {"label": "Primary visual cortex", "mni": [0, -88, 4], "ref": "calcarine sulcus"},
    "l_dlpfc": {"label": "Left dorsolateral prefrontal", "mni": [-44, 36, 20],
                "ref": "fronto-parietal control network"},
}


def _acf(x: np.ndarray, max_lag: int) -> np.ndarray:
    """Autocorrelation of each column of ``x`` (n_t, n) up to ``max_lag``."""
    x = x - x.mean(0)
    n = x.shape[0]
    f = np.fft.rfft(x, n=2 * n, axis=0)
    ac = np.fft.irfft(f * np.conj(f), axis=0)[: max_lag + 1]
    ac = ac / np.where(ac[0] > 0, ac[0], 1.0)
    return ac


def effective_n(seed_ts: np.ndarray, Y: np.ndarray, rng=None) -> float:
    n = int(seed_ts.shape[0])
    L = max(1, n // 4)
    rng = rng or np.random.default_rng(0)
    pick = rng.choice(Y.shape[1], size=min(2000, Y.shape[1]), replace=False)
    rho_b = np.median(_acf(Y[:, pick], L), axis=1)
    rho_s = _acf(seed_ts[:, None], L)[:, 0]
    s = float(np.sum(rho_s[1:] * rho_b[1:]))
    n_eff = n / max(1.0 + 2.0 * s, 1e-3)
    return float(np.clip(n_eff, 4.0, n))


def _bh_threshold(p: np.ndarray, q: float = 0.05) -> float | None:
    """Benjamini–Hochberg: the largest p that survives, or None."""
    ps = np.sort(p[np.isfinite(p)])
    if ps.size == 0:
        return None
    m = ps.size
    ok = ps <= q * (np.arange(1, m + 1) / m)
    if not ok.any():
        return None
    return float(ps[np.where(ok)[0].max()])


def seed_map(file_path: str, *, seed_mni=None, seed_ijk=None, seed_mask: str | None = None,
             radius_mm: float = 6.0, mask_path: str | None = None, output_dir=None,
             r_threshold: float = 0.3, label: str = "") -> dict:
    from scipy.stats import norm

    img = nib.load(str(file_path))
    data = np.asarray(img.dataobj, dtype=np.float32)
    if data.ndim != 4 or data.shape[3] < 10:
        raise ValueError("A seed map needs a 4D run with at least 10 volumes.")
    nx, ny, nz, nt = data.shape
    aff = np.asarray(img.affine, dtype=np.float64)

    flat = data.reshape(-1, nt)
    sd = flat.std(axis=1)
    brain = sd > 0
    if mask_path and Path(mask_path).exists():
        m = nib.load(str(mask_path))
        if m.shape[:3] == data.shape[:3]:
            brain &= np.asarray(m.dataobj).reshape(-1) > 0
    if brain.sum() < 100:
        raise ValueError("Fewer than 100 voxels with signal — is this a masked, 4D run?")

    # ---- the seed
    ijk = np.indices((nx, ny, nz)).reshape(3, -1).T
    world = ijk @ aff[:3, :3].T + aff[:3, 3]
    if seed_mask:
        sm = nib.load(str(seed_mask))
        from nilearn.image import resample_to_img

        sm = resample_to_img(sm, nib.Nifti1Image(np.zeros((nx, ny, nz), np.uint8), aff),
                             interpolation="nearest", force_resample=True, copy_header=True)
        in_seed = (np.asarray(sm.dataobj).reshape(-1) > 0) & brain
        centre = world[in_seed].mean(0) if in_seed.any() else None
        seed_desc = f"ROI {Path(seed_mask).name}"
    else:
        if seed_mni is None and seed_ijk is not None:
            seed_mni = (aff @ np.append(np.asarray(seed_ijk, float), 1.0))[:3]
        if seed_mni is None:
            raise ValueError("Give a seed: MNI coordinates, a voxel or an ROI mask.")
        centre = np.asarray(seed_mni, dtype=np.float64)
        dist = np.linalg.norm(world - centre, axis=1)
        in_seed = (dist <= float(radius_mm)) & brain
        if not in_seed.any():  # radius smaller than a voxel: nearest brain voxel
            cand = np.where(brain)[0]
            in_seed = np.zeros_like(brain)
            in_seed[cand[np.argmin(dist[cand])]] = True
        seed_desc = (f"{radius_mm:g} mm sphere at MNI ({centre[0]:.0f}, {centre[1]:.0f}, "
                     f"{centre[2]:.0f})")
    n_seed = int(in_seed.sum())
    if n_seed == 0:
        raise ValueError("The seed contains no brain voxel with signal — move it into the brain.")

    Y = flat[brain].T.astype(np.float64)                 # (nt, n_brain)
    seed_ts = flat[in_seed].mean(axis=0).astype(np.float64)
    Yc = Y - Y.mean(0)
    sc = seed_ts - seed_ts.mean()
    denom = np.linalg.norm(Yc, axis=0) * np.linalg.norm(sc)
    r = np.clip((sc @ Yc) / np.where(denom > 0, denom, np.inf), -0.999999, 0.999999)
    n_eff = effective_n(seed_ts, Y)
    z = np.arctanh(r)
    zstat = z * np.sqrt(max(n_eff - 3.0, 1.0))
    p = 2.0 * norm.sf(np.abs(zstat))

    seed_in_brain = in_seed[brain]
    outside = ~seed_in_brain
    p_fdr = _bh_threshold(p[outside], 0.05)
    z_fdr = float(norm.isf(p_fdr / 2.0)) if p_fdr else None
    z_001 = float(norm.isf(0.001 / 2.0))
    r_for_z = lambda zz: float(np.tanh(zz / np.sqrt(max(n_eff - 3.0, 1.0))))

    def vol(values):
        out = np.full(nx * ny * nz, np.nan, dtype=np.float32)
        out[brain] = values.astype(np.float32)
        return out.reshape(nx, ny, nz)

    out_dir = Path(output_dir) if output_dir else Path(file_path).parent
    out_dir.mkdir(parents=True, exist_ok=True)
    base = Path(file_path).name.replace(".nii.gz", "").replace(".nii", "")
    tag = (label or "seed").replace(" ", "_").replace("/", "-")
    maps = {}
    for key, values in (("r", r), ("z", z), ("zstat", zstat)):
        pth = out_dir / f"{base}_{tag}_{key}.nii.gz"
        im = nib.Nifti1Image(vol(values), aff)
        im.header.set_data_dtype(np.float32)
        nib.save(im, str(pth))
        maps[key] = str(pth)
    if z_fdr is not None:
        thr_vals = np.where(np.abs(zstat) >= z_fdr, zstat, np.nan)
        pth = out_dir / f"{base}_{tag}_zstat_fdr05.nii.gz"
        im = nib.Nifti1Image(vol(thr_vals), aff)
        im.header.set_data_dtype(np.float32)
        nib.save(im, str(pth))
        maps["zstat_fdr"] = str(pth)
    seed_path = out_dir / f"{base}_{tag}_seedmask.nii.gz"
    sm_img = nib.Nifti1Image(in_seed.reshape(nx, ny, nz).astype(np.uint8), aff)
    sm_img.set_data_dtype(np.uint8)
    nib.save(sm_img, str(seed_path))
    maps["seed_mask"] = str(seed_path)

    r_out = r[outside]
    peak_idx = np.where(brain)[0][outside][int(np.argmax(r_out))]
    peak_mni = world[peak_idx]
    stats = {
        "n_volumes": int(nt),
        "n_eff": round(n_eff, 1),
        "n_brain_voxels": int(brain.sum()),
        "r_peak": round(float(r_out.max()), 4),
        "r_min": round(float(r_out.min()), 4),
        "peak_mni": [round(float(v), 1) for v in peak_mni],
        "mean_r": round(float(r_out.mean()), 4),
        "n_abs_r_ge_thr": int((np.abs(r_out) >= r_threshold).sum()),
        "r_threshold": float(r_threshold),
        "z_p001": round(z_001, 3),
        "r_equiv_p001": round(r_for_z(z_001), 4),
        "n_p001": int((p[outside] < 0.001).sum()),
        "z_fdr05": round(z_fdr, 3) if z_fdr else None,
        "r_equiv_fdr05": round(r_for_z(z_fdr), 4) if z_fdr else None,
        "n_fdr05": int((np.abs(zstat[outside]) >= z_fdr).sum()) if z_fdr else 0,
    }
    return {
        "maps": maps,
        "seed": {"description": seed_desc, "centre_mni": [round(float(v), 1) for v in centre]
                 if centre is not None else None, "radius_mm": float(radius_mm),
                 "n_voxels": n_seed},
        "n_seed_voxels": n_seed,
        "seed_timeseries": [round(float(v), 4) for v in seed_ts],
        "stats": stats,
        "affine": aff.tolist(),
    }


def render_seed_figures(result: dict, out_dir, title: str) -> list[dict]:
    """Ortho stat map at the seed + glass brain at the FDR threshold (nilearn)."""
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from nilearn import plotting

    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    st = result["stats"]
    figs = []
    thr_r = float(st["r_threshold"])
    fig = plt.figure(figsize=(10, 3.6), facecolor="white")
    try:
        from atlas.offline_assets import load_mni152_template

        bg = load_mni152_template()
    except Exception:  # pragma: no cover
        bg = None
    cut = result["seed"]["centre_mni"]
    d = plotting.plot_stat_map(result["maps"]["r"], bg_img=bg, threshold=thr_r, vmax=1.0,
                               cut_coords=cut, figure=fig, title=f"{title}: r ≥ |{thr_r:g}|",
                               cmap="cold_hot")
    d.add_contours(result["maps"]["seed_mask"], levels=[0.5], colors="lime", linewidths=1.2)
    p1 = out_dir / "seed_r_ortho.png"
    fig.savefig(p1, dpi=100)
    plt.close(fig)
    figs.append({"path": str(p1), "caption": (
        f"Pearson r with the seed ({result['seed']['description']}, green outline), "
        f"shown where |r| ≥ {thr_r:g}. Red = rises and falls with the seed; blue = "
        "moves against it. The threshold is a display rule — change it and the picture "
        "changes, the data do not.")})
    z_thr = st.get("z_fdr05") or st["z_p001"]
    which = "FDR q < 0.05" if st.get("z_fdr05") else "p < 0.001 uncorrected"
    fig = plt.figure(figsize=(10, 3.6), facecolor="white")
    plotting.plot_glass_brain(result["maps"]["zstat"], threshold=z_thr, colorbar=True,
                              plot_abs=False, figure=fig, cmap="cold_hot",
                              title=f"z-statistic, {which} (N_eff = {st['n_eff']:.0f})")
    p2 = out_dir / "seed_zstat_glass.png"
    fig.savefig(p2, dpi=100)
    plt.close(fig)
    figs.append({"path": str(p2), "caption": (
        f"Voxels whose correlation with the seed survives {which}, using "
        f"N_eff = {st['n_eff']:.0f} effective samples (of {st['n_volumes']} volumes; "
        "Bartlett correction for autocorrelation). Single-subject statistics describe this "
        "run, not a population.")})
    return figs
