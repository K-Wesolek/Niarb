"""
One quality check per preprocessing step (SPEC-QC §4.1).

Each ``qc_<step_id>(before, after, extras)`` returns
``{plots, metrics, interpretation, code, package, references}``; the wrapper in
``qc/__init__.py`` adds the envelope (step, status, title, what_it_checks,
elapsed_s) and guarantees that a failure here can never break a preprocessing
run.

Two rules hold everywhere in this module:

* **The numbers are measured, not copied.** Where a metric can be recomputed
  from the files on disk it is recomputed, so the QC is independent evidence
  that the step did what its own metrics claim.
* **The interpretation is a template over those measurements** and says so when
  they look wrong. It must never read as "everything is fine" by construction.
"""
from __future__ import annotations

import importlib
from pathlib import Path

import numpy as np
import nibabel as nib

from pipelines._base import brain_mask_for
from qc import figures as F
from qc import metrics as M

__all__ = [
    "qc_quality_check",
    "qc_bias_field_correction",
    "qc_skull_stripping",
    "qc_slice_timing",
    "qc_motion_correction",
    "qc_coregistration",
    "qc_tissue_segmentation",
    "qc_normalization",
    "qc_spatial_smoothing",
    "qc_denoising",
]


# ===== shared helpers =====

def packages(*names: str) -> str:
    """"nilearn 0.12.1, matplotlib 3.9.2" — versions read at runtime."""
    parts = []
    for name in names:
        try:
            mod = importlib.import_module(name)
            parts.append(f"{name} {getattr(mod, '__version__', 'unknown')}")
        except Exception:  # pragma: no cover - defensive
            parts.append(f"{name} unavailable")
    return ", ".join(parts)


def _load(path):
    img = nib.load(str(path))
    return img, np.asarray(img.dataobj, dtype=np.float32)


def _mask_for(img, extras: dict | None, data: np.ndarray | None = None) -> np.ndarray:
    """The brain mask this QC works in: the step's own sidecar when it fits."""
    extras = extras or {}
    path = extras.get("mask")
    shape = tuple(img.shape[:3])
    if path and Path(path).exists():
        try:
            m = np.asarray(nib.load(str(path)).dataobj).astype(bool)
            if tuple(m.shape[:3]) == shape:
                return m
        except Exception:  # pragma: no cover - defensive
            pass
    try:
        return np.asarray(brain_mask_for(img), dtype=bool)
    except Exception:  # pragma: no cover - defensive
        ref = M.mean_volume(data if data is not None else np.asarray(img.dataobj))
        return ref > np.percentile(ref[ref > 0], 40) if (ref > 0).any() else ref > 0


def _panel(ax, sl: np.ndarray, title: str, cmap: str = "gray"):
    lo, hi = F.window(sl)
    ax.imshow(sl, cmap=cmap, vmin=lo, vmax=hi, interpolation="nearest")
    ax.set_title(title, color=F.TEXT_COLOR, fontsize=10)
    ax.axis("off")
    ax.set_facecolor(F.BG_COLOR)


def _nilearn_panel(plot_fn, img, ax, fig, title: str, robust: bool = True, **kwargs):
    """Draw a nilearn display into our own dark figure.

    ``robust`` windows the greyscale on the 2nd-98th percentile of the image.
    Without it nilearn's default scaling saturates a mean EPI into a white
    blob, which hides exactly the blurring a before/after panel exists to show.
    """
    if robust and "vmin" not in kwargs and "vmax" not in kwargs:
        arr = np.asarray(img.dataobj, dtype=np.float32)
        arr = arr[np.isfinite(arr)]
        if arr.size:
            lo, hi = F.window(arr[arr > 0] if (arr > 0).any() else arr, 2.0, 98.0)
            kwargs["vmin"], kwargs["vmax"] = float(lo), float(hi)
    display = plot_fn(img, figure=fig, axes=ax, black_bg=True, annotate=False,
                      colorbar=False, **kwargs)
    ax.set_title(title, color=F.TEXT_COLOR, fontsize=10)
    return display


def _tri(vol: np.ndarray):
    """The three orthogonal mid-cuts, oriented for display."""
    v = np.asarray(vol, dtype=np.float64)
    return [
        (F.orient(v[v.shape[0] // 2, :, :]), "sagittal"),
        (F.orient(v[:, v.shape[1] // 2, :]), "coronal"),
        (F.orient(v[:, :, v.shape[2] // 2]), "axial"),
    ]


def _before_after_fig(step_id: str, before_vol: np.ndarray, after_vol: np.ndarray,
                      b_img, a_img, plot_fn, *, name: str, title: str, caption: str,
                      labels=("before", "after"), share_window: bool = True) -> dict:
    """Two stacked ortho views sharing ONE intensity window and ONE set of cuts.

    Windowing each row on its own data would make any pair look different even
    when nothing changed — the comparison has to be made under identical
    display settings or it is not evidence.
    """
    plt, fig = F.new_fig(9.0, 5.6)
    positive = before_vol[np.isfinite(before_vol) & (before_vol > 0)]
    lo, hi = F.window(positive if positive.size else before_vol, 2.0, 98.0)
    cuts = None
    for i, (vol, img_, label) in enumerate(((before_vol, b_img, labels[0]),
                                            (after_vol, a_img, labels[1]))):
        ax = fig.add_subplot(2, 1, i + 1)
        # Two images of different kinds (your scan vs a template) keep their own
        # windows; a genuine before/after pair must share one.
        scale = ({"robust": False, "vmin": float(lo), "vmax": float(hi)}
                 if share_window else {"robust": True})
        display = _nilearn_panel(plot_fn, _to_img(vol, img_), ax, fig, label,
                                 display_mode="ortho", **scale,
                                 **({"cut_coords": cuts} if cuts is not None else {}))
        if cuts is None:
            try:
                cuts = tuple(float(c) for c in display.cut_coords)
            except Exception:  # pragma: no cover - defensive
                cuts = None
    return F.save_fig(fig, step_id, name, title, caption)


#: One colour per tissue class, used by every segmentation plot so the overlay,
#: the bar chart and the histogram can be read against each other.
CLASS_COLORS = {1: "#3b82f6", 2: "#f59e0b", 3: "#10b981"}
CLASS_NAMES = {1: "CSF", 2: "grey matter", 3: "white matter"}


def _seg_overlay_fig(step_id: str, anat: np.ndarray, labels: np.ndarray, *,
                     name: str, title: str, caption: str, header: str) -> dict:
    """Three cuts of the anatomy with each tissue class in its own colour.

    Drawn by hand rather than with ``plot_roi`` so the legend is guaranteed to
    say which colour is which class — a colour-coded map you cannot decode is
    not evidence.
    """
    from matplotlib.colors import to_rgb
    from matplotlib.patches import Patch

    plt, fig = F.new_fig(9.0, 3.8)
    for i, ((sl_a, cut), (sl_l, _)) in enumerate(zip(_tri(anat), _tri(labels))):
        ax = fig.add_subplot(1, 3, i + 1)
        lo, hi = F.window(sl_a)
        base = np.clip((sl_a - lo) / (hi - lo if hi > lo else 1.0), 0, 1)
        rgb = np.dstack([base] * 3)
        for value, colour in CLASS_COLORS.items():
            sel = np.isclose(sl_l, value)
            if sel.any():
                rgb[sel] = 0.35 * rgb[sel] + 0.65 * np.asarray(to_rgb(colour))
        ax.imshow(rgb, interpolation="nearest")
        ax.set_title(cut, color=F.TEXT_COLOR, fontsize=10)
        ax.axis("off")
    fig.suptitle(header, color=F.TEXT_COLOR, fontsize=10)
    fig.legend(
        handles=[Patch(facecolor=CLASS_COLORS[v], label=CLASS_NAMES[v]) for v in (1, 2, 3)],
        loc="lower center", ncol=3, fontsize=9, frameon=False, labelcolor=F.TEXT_COLOR,
    )
    fig.tight_layout(rect=(0, 0.06, 1, 1))
    return F.save_fig(fig, step_id, name, title, caption)


def _edge_overlay_fig(step_id: str, base: np.ndarray, edge_src: np.ndarray, *,
                      name: str, title: str, caption: str, header: str) -> dict:
    """Three cuts of ``base`` with the Canny edges of ``edge_src`` drawn on top."""
    plt, fig = F.new_fig(9.0, 3.8)
    for i, ((sl_b, cut), (sl_e, _)) in enumerate(zip(_tri(base), _tri(edge_src))):
        ax = fig.add_subplot(1, 3, i + 1)
        _panel(ax, sl_b, cut)
        ys, xs = np.nonzero(_canny(sl_e, sigma=1.5))
        ax.scatter(xs, ys, s=1.2, c="#22d3ee", alpha=0.95, linewidths=0)
    fig.suptitle(header, color=F.TEXT_COLOR, fontsize=10)
    fig.tight_layout()
    return F.save_fig(fig, step_id, name, title, caption)


def _checkerboard_fig(step_id: str, a: np.ndarray, b: np.ndarray, *,
                      name: str, title: str, caption: str, header: str,
                      tile: int = 8) -> dict:
    """Three cuts, each an alternating-tile mix of the two images."""
    plt, fig = F.new_fig(9.0, 3.8)
    for i, ((sl_a, cut), (sl_b, _)) in enumerate(zip(_tri(a), _tri(b))):
        ax = fig.add_subplot(1, 3, i + 1)
        h, w = sl_a.shape
        yy, xx = np.mgrid[0:h, 0:w]
        board = ((yy // tile) + (xx // tile)) % 2 == 0
        lo_a, hi_a = F.window(sl_a)
        lo_b, hi_b = F.window(sl_b)
        na = np.clip((sl_a - lo_a) / (hi_a - lo_a if hi_a > lo_a else 1), 0, 1)
        nb = np.clip((sl_b - lo_b) / (hi_b - lo_b if hi_b > lo_b else 1), 0, 1)
        ax.imshow(np.where(board, na, nb), cmap="gray", vmin=0, vmax=1,
                  interpolation="nearest")
        ax.set_title(cut, color=F.TEXT_COLOR, fontsize=10)
        ax.axis("off")
    fig.suptitle(header, color=F.TEXT_COLOR, fontsize=10)
    fig.tight_layout()
    return F.save_fig(fig, step_id, name, title, caption)


def _resample_like(src_img, target_img):
    from nilearn.image import resample_to_img

    return resample_to_img(src_img, target_img, interpolation="linear",
                           force_resample=True, copy_header=True)


def _fixed_image(extras: dict):
    """The reference image a coregistration was aligned to, and its label."""
    params = (extras or {}).get("step_params", {}) or {}
    fixed_path = str(params.get("fixed_path", "") or extras.get("fixed", "") or "").strip()
    if not fixed_path or fixed_path == "template":
        try:
            from atlas.offline_assets import load_mni152_template
        except ImportError:  # pragma: no cover
            from backend.atlas.offline_assets import load_mni152_template  # type: ignore
        return load_mni152_template(resolution=2), "MNI152 2mm template", "template"
    if not Path(fixed_path).exists():
        raise FileNotFoundError(f"The reference image '{fixed_path}' is gone, so the "
                                "alignment cannot be checked against it.")
    return nib.load(fixed_path), Path(fixed_path).name, fixed_path


def _canny(sl: np.ndarray, sigma: float = 2.0) -> np.ndarray:
    from skimage.feature import canny

    arr = np.asarray(sl, dtype=np.float64)
    lo, hi = F.window(arr)
    norm = np.clip((arr - lo) / (hi - lo if hi > lo else 1.0), 0.0, 1.0)
    return canny(norm, sigma=sigma)


def _to_img(vol: np.ndarray, ref_img) -> nib.Nifti1Image:
    return nib.Nifti1Image(np.asarray(vol, dtype=np.float32), ref_img.affine)


# ===== quality_check =====

def qc_quality_check(before: str, after: str | None, extras: dict) -> dict:
    from nilearn.image import mean_img
    from nilearn.plotting import plot_anat, plot_epi, plot_stat_map

    img, data = _load(before)
    zooms = [float(z) for z in img.header.get_zooms()]
    mask = _mask_for(img, extras, data)
    is_4d = data.ndim == 4
    ref = M.mean_volume(data)
    plots = []

    plt, fig = F.new_fig(9.0, 3.2)
    ax = fig.add_subplot(111)
    if is_4d:
        _nilearn_panel(plot_epi, mean_img(img, copy_header=True), ax, fig,
                       "Mean of every volume", display_mode="ortho")
    else:
        _nilearn_panel(plot_anat, img, ax, fig, "Structural scan",
                       display_mode="ortho")
    plots.append(F.save_fig(
        fig, "quality_check", "mean_volume", "What the data looks like",
        "The image the rest of the pipeline starts from. Look for wrap-around, "
        "signal drop-out at the bottom of the brain, and obvious ghosting.",
    ))

    n_t = int(data.shape[3]) if is_4d else 1
    tr_s = float(zooms[3]) if len(zooms) > 3 and zooms[3] > 0 else None
    tsnr_median = None
    dvars_median = None
    n_outliers = 0

    if is_4d and n_t > 2:
        tsnr_map = M.tsnr(data, mask)
        in_brain = tsnr_map[mask]
        in_brain = in_brain[in_brain > 0]
        tsnr_median = float(np.median(in_brain)) if in_brain.size else 0.0

        plt, fig = F.new_fig(9.0, 3.2)
        ax = fig.add_subplot(111)
        _nilearn_panel(
            plot_stat_map, _to_img(tsnr_map, img), ax, fig,
            f"Temporal SNR (median {tsnr_median:.0f} in brain)",
            bg_img=mean_img(img, copy_header=True), cmap="viridis",
            symmetric_cbar=False, display_mode="ortho",
            vmax=float(np.percentile(in_brain, 99)) if in_brain.size else None,
        )
        plots.append(F.save_fig(
            fig, "quality_check", "tsnr_map", "Temporal signal-to-noise",
            "Mean divided by standard deviation over time, per voxel. Bright = "
            "stable signal. Dark patches inside the brain are where you will not "
            "detect anything.",
        ))

        d = M.dvars(data, mask)
        dvars_median = float(np.median(d[1:])) if d.size > 1 else 0.0
        gs = M.global_signal(data, mask)
        gs_mean, gs_sd = float(gs.mean()), float(gs.std())
        flagged = np.where(np.abs(gs - gs_mean) > 3 * gs_sd)[0] if gs_sd > 0 else np.array([], int)
        n_outliers = int(flagged.size)

        stride = F.decimation_step(n_t)
        x = np.arange(n_t)[::stride]
        plt, fig = F.new_fig(9.0, 4.2)
        ax = fig.add_subplot(111)
        ax.plot(x, gs[::stride], color=F.ACCENT, lw=1.3, label="mean in-brain signal")
        ax.axhline(gs_mean, color=F.TEXT_COLOR, lw=0.8, ls="-", alpha=0.6, label="run average")
        for k, sign in ((3, 1), (3, -1)):
            ax.axhline(gs_mean + sign * k * gs_sd, color="#f59e0b", lw=0.9, ls="--",
                       label="±3 SD" if sign > 0 else None)
        for t in flagged:
            ax.axvspan(t - 0.5, t + 0.5, color="#ef4444", alpha=0.25)
        ax.set_xlabel("volume")
        ax.set_ylabel("mean intensity inside the brain")
        ax.grid(True, alpha=0.3)
        ax.legend(fontsize=8, facecolor=F.FACE_COLOR, edgecolor=F.GRID_COLOR,
                  labelcolor=F.TEXT_COLOR)
        cap = ("One point per volume. Shaded volumes are more than 3 SD from the "
               "run average — those are the frames to look at first.")
        if stride > 1:
            cap += f" Decimated by {stride}× to keep the trace readable."
        plots.append(F.save_fig(fig, "quality_check", "global_signal",
                                "Whole-brain signal over time", cap))
    elif not is_4d:
        plt, fig = F.new_fig(9.0, 4.2)
        ax = fig.add_subplot(111)
        vals = ref[mask]
        ax.hist(vals, bins=80, color=F.ACCENT, alpha=0.85)
        ax.set_xlabel("voxel intensity inside the brain mask")
        ax.set_ylabel("number of voxels")
        ax.grid(True, alpha=0.3)
        plots.append(F.save_fig(
            fig, "quality_check", "intensity_histogram", "Intensity distribution",
            "A T1 usually shows separate humps for CSF, grey matter and white "
            "matter. One broad hump means poor tissue contrast.",
        ))

    if is_4d and n_t > 10:
        try:
            dv = M.std_dvars(data, mask)
            plt, fig = F.new_fig(9.0, 5.4)
            gs_ = fig.add_gridspec(3, 1, height_ratios=[1, 2.4, 0.05])
            ax_t = fig.add_subplot(gs_[0])
            ax_t.plot(np.arange(len(dv)), dv, lw=1.2, color=F.ACCENT)
            ax_t.axhline(1.5, ls="--", lw=1.0, color="#ef4444", label="1.5 (typical limit)")
            ax_t.set_ylabel("std-DVARS", fontsize=8)
            ax_t.set_xlim(-0.5, n_t - 0.5)
            ax_t.grid(True, alpha=0.3)
            ax_t.legend(fontsize=8, facecolor=F.FACE_COLOR, edgecolor=F.GRID_COLOR,
                        labelcolor=F.TEXT_COLOR, loc="upper right")
            ax_c = fig.add_subplot(gs_[1])
            _carpet_panel(ax_c, fig, img, nib.Nifti1Image(mask.astype(np.uint8), img.affine),
                          tr_s or 2.0, "raw data — every in-brain voxel over time")
            fig.tight_layout()
            plots.append(F.save_fig(
                fig, "quality_check", "raw_carpet", "Carpet plot of the raw run",
                "Each row is a voxel, each column a volume. A vertical stripe is a moment "
                "when the whole brain changed at once, and it lines up with a peak in the "
                "DVARS trace above — this is the 'before' picture denoising is judged "
                "against (Power, 2017).",
            ))
        except Exception:  # pragma: no cover - a figure must never break the QC
            pass

    signal = float(data[mask].mean()) if mask.any() else 0.0
    noise = float(data[~mask].std()) if (~mask).any() else 0.0
    snr = float(signal / noise) if noise > 0 else 0.0

    metrics = {
        "snr": round(snr, 2),
        "tsnr_median": round(tsnr_median, 2) if tsnr_median is not None else None,
        "dvars_median": round(dvars_median, 3) if dvars_median is not None else None,
        "n_vols_global_outlier": n_outliers,
        "n_timepoints": n_t,
        "tr_s": tr_s,
        "voxel_size_mm": [round(float(z), 3) for z in zooms[:3]],
        "mask_voxels": int(mask.sum()),
    }

    if is_4d and tsnr_median is not None:
        if tsnr_median < 20:
            level = (f"Median tSNR {tsnr_median:.0f} inside the brain, which is LOW — "
                     "typical resting-state EPI sits between 30 and 80, so expect weak, "
                     "noisy connectivity estimates from this run.")
        elif tsnr_median > 80:
            level = (f"Median tSNR {tsnr_median:.0f} inside the brain, above the 30–80 "
                     "band typical of resting-state EPI — usually a sign of heavy "
                     "smoothing, a phantom, or synthetic data rather than an unusually "
                     "good scanner.")
        else:
            level = (f"Median tSNR {tsnr_median:.0f} inside the brain, inside the 30–80 "
                     "band typical of resting-state EPI.")
        outlier_txt = (
            f"{n_outliers} volume(s) sit more than 3 SD from the run's average "
            "brightness — check them in the global-signal trace before trusting the run."
            if n_outliers else
            "No volume sits more than 3 SD from the run's average brightness."
        )
        interpretation = f"{level} {outlier_txt} Median DVARS is {dvars_median:.2f}."
    else:
        interpretation = (
            f"This is a 3D image ({n_t} timepoint), so temporal SNR, DVARS and the "
            "global-signal trace do not exist for it — the numbers reported here are "
            f"spatial only. Rough SNR {snr:.1f} (mean inside the brain mask divided by "
            "the SD outside it); that is a crude proxy, not an fBIRN SNR."
        )

    code = (
        "import numpy as np, nibabel as nib\n"
        "from nilearn.image import mean_img\n"
        "from nilearn.masking import compute_epi_mask, compute_brain_mask\n"
        "from nilearn.plotting import plot_epi, plot_stat_map\n"
        f"img = nib.load({before!r})\n"
        "data = np.asarray(img.dataobj, dtype=np.float32)\n"
        "mask = np.asarray((compute_epi_mask(img) if data.ndim == 4 else\n"
        "                   compute_brain_mask(img)).dataobj).astype(bool)\n"
        "tsnr = data.mean(3) / np.where(data.std(3) > 0, data.std(3), np.nan)\n"
        "print('median tSNR in brain:', np.nanmedian(tsnr[mask]))\n"
        "d = np.diff(data[mask], axis=1); dvars = np.sqrt((d ** 2).mean(0))\n"
        "gs = data[mask].mean(0)\n"
        "print('volumes >3 SD from the mean:', np.where(np.abs(gs - gs.mean()) > 3 * gs.std())[0])\n"
        "plot_epi(mean_img(img))\n"
    )
    return {
        "plots": plots,
        "metrics": metrics,
        "interpretation": interpretation,
        "code": code,
        "package": packages("nilearn", "nibabel", "numpy", "matplotlib"),
        "references": [
            "Power et al. 2012, NeuroImage 59:2142 (DVARS)",
            "Friedman & Glover 2006, JMRI 23:827 (fBIRN QA conventions)",
        ],
    }


# ===== bias_field_correction =====

def qc_bias_field_correction(before: str, after: str, extras: dict) -> dict:
    from nilearn.plotting import plot_stat_map

    b_img, b_data = _load(before)
    a_img, a_data = _load(after)
    mask = _mask_for(b_img, extras, b_data)
    ref_b = M.mean_volume(b_data)
    ref_a = M.mean_volume(a_data)
    pos = mask & (ref_b > 0)
    cv_before = M.cv(ref_b[pos])
    cv_after = M.cv(ref_a[pos])
    step_m = (extras or {}).get("step_metrics", {}) or {}
    # The honest uniformity measure is the spread WITHIN a tissue (Vovk et al.,
    # 2007): white matter should have one brightness everywhere. The whole-brain
    # CV mixes in grey/white contrast, which correction must NOT remove.
    if step_m.get("wm_cv_before"):
        cv_before, cv_after = float(step_m["wm_cv_before"]), float(step_m["wm_cv_after"])
    gain = 100.0 * (1.0 - cv_after / cv_before) if cv_before > 0 else 0.0

    plots = []
    field_path = (extras or {}).get("field")
    field_min = field_max = None
    if field_path and Path(field_path).exists():
        f_img, field = _load(field_path)
        f_in = field[pos] if field.shape == pos.shape and pos.any() else field.ravel()
        field_min, field_max = float(np.percentile(f_in, 1)), float(np.percentile(f_in, 99))
        plt, fig = F.new_fig(9.0, 3.4)
        ax = fig.add_subplot(111)
        dev = field - 1.0
        if dev.shape == pos.shape and pos.any():
            # Only the brain: outside it the field is an extrapolation nobody uses.
            dev = np.where(pos, dev, 0.0)
        vmax = float(np.percentile(np.abs(dev[pos]), 99)) if pos.any() else float(np.abs(dev).max())
        com = np.array(np.nonzero(pos)).mean(1) if pos.any() else np.array(ref_b.shape) / 2
        cut = (b_img.affine @ np.append(com, 1.0))[:3]
        display = plot_stat_map(
            _to_img(dev, f_img), bg_img=_to_img(ref_b, b_img), figure=fig, axes=ax,
            black_bg=True, annotate=False, cmap="cold_hot", display_mode="ortho",
            vmax=vmax if vmax > 0 else None, colorbar=True, threshold=1e-4,
            cut_coords=tuple(float(c) for c in cut), draw_cross=False,
        )
        ax.set_title("Estimated bias field (deviation from 1.0)",
                     color=F.TEXT_COLOR, fontsize=10)
        del display
        plots.append(F.save_fig(
            fig, "bias_field_correction", "bias_field", "The field that was divided out",
            "Red = the scanner was reading too bright there, blue = too dark. This map "
            "should look like a smooth gradient. If it looks like anatomy, the sigma is "
            "too small and real signal is being flattened.",
        ))

    plt, fig = F.new_fig(9.0, 4.2)
    ax = fig.add_subplot(111)
    ax.hist(ref_b[pos], bins=80, color=F.ACCENT, alpha=0.6, label="before")
    ax.hist(ref_a[pos], bins=80, color=F.ACCENT3, alpha=0.6, label="after")
    ax.set_xlabel("voxel intensity inside the brain mask")
    ax.set_ylabel("number of voxels")
    ax.grid(True, alpha=0.3)
    ax.legend(fontsize=9, facecolor=F.FACE_COLOR, edgecolor=F.GRID_COLOR,
              labelcolor=F.TEXT_COLOR)
    plots.append(F.save_fig(
        fig, "bias_field_correction", "hist_before_after", "Intensity spread inside the brain",
        "Correcting the shading should make each tissue's hump narrower and better "
        "separated, without shifting the overall intensity scale.",
    ))

    metrics = {
        "cv_in_mask_before": round(cv_before, 4),
        "cv_in_mask_after": round(cv_after, 4),
        "uniformity_gain_pct": round(gain, 2),
        "field_min": round(field_min, 4) if field_min is not None else None,
        "field_max": round(field_max, 4) if field_max is not None else None,
        "mask_voxels": int(pos.sum()),
    }

    if gain > 0.5:
        head = (f"White-matter intensity spread fell from {cv_before:.3f} to "
                f"{cv_after:.3f} ({gain:.0f}% more uniform).")
    elif gain >= -0.5:
        head = (f"White-matter intensity spread barely moved ({cv_before:.3f} to "
                f"{cv_after:.3f}, {gain:.1f}%) — this image had little smooth shading "
                "to remove, so the step changed very little.")
    else:
        head = (f"White-matter intensity spread ROSE from {cv_before:.3f} to "
                f"{cv_after:.3f} ({-gain:.0f}% worse). The estimated field did not match "
                "the real shading; try a different sigma or skip this step.")
    if field_min is not None:
        head += (f" Inside the brain the field runs from {field_min:.2f} to {field_max:.2f} "
                 f"({field_max / max(field_min, 1e-6):.2f}× range).")
    else:
        head += " No field sidecar was written, so only the histograms can be shown."

    code = (
        "import numpy as np, nibabel as nib\n"
        "from nilearn.plotting import plot_stat_map\n"
        f"before = np.asarray(nib.load({before!r}).dataobj, dtype=np.float32)\n"
        f"after  = np.asarray(nib.load({after!r}).dataobj, dtype=np.float32)\n"
        + (f"field  = nib.load({str(field_path)!r})\n" if field_path else "")
        + "cv = lambda v: float(v.std() / v.mean())\n"
        "print('CV before/after:', cv(before[mask]), cv(after[mask]))\n"
        + ("plot_stat_map(field, bg_img=nib.load(%r), cmap='cold_hot')\n" % before
           if field_path else "")
    )
    return {
        "plots": plots,
        "metrics": metrics,
        "interpretation": head,
        "code": code,
        "package": packages("nilearn", "nibabel", "numpy", "matplotlib"),
        "references": ["Zhang et al. 2001, IEEE TMI 20:45 (FAST)",
                       "Vovk et al. 2007, IEEE TMI 26:405 (uniformity measures)"],
    }


# ===== skull_stripping (Brain extraction) =====

def qc_skull_stripping(before: str, after: str | None, extras: dict) -> dict:
    from nilearn.plotting import plot_anat, plot_epi, plot_roi

    b_img, b_data = _load(before)
    mask_path = (extras or {}).get("mask")
    if not (mask_path and Path(mask_path).exists()):
        raise FileNotFoundError(
            "Brain extraction did not leave a mask sidecar next to its output, so "
            "there is no mask to draw."
        )
    m_img = nib.load(str(mask_path))
    mask = np.asarray(m_img.dataobj).astype(bool)
    zooms = b_img.header.get_zooms()
    ref_b = M.mean_volume(b_data)
    is_4d = b_data.ndim == 4

    plots = []
    plt, fig = F.new_fig(9.0, 3.4)
    ax = fig.add_subplot(111)
    display = plot_roi(
        nib.Nifti1Image(mask.astype(np.uint8), m_img.affine),
        bg_img=_to_img(ref_b, b_img), figure=fig, axes=ax, black_bg=True,
        annotate=False, display_mode="ortho", alpha=0.35, colorbar=False,
    )
    ax.set_title("Brain mask over the original image", color=F.TEXT_COLOR, fontsize=10)
    del display
    plots.append(F.save_fig(
        fig, "skull_stripping", "mask_contour", "Where the mask falls",
        "The coloured region is what the step kept. Check the edge: cutting into "
        "cortex means the threshold is too high; keeping neck, eyes or dura means "
        "it is too low.",
    ))

    voxels_zeroed = 0
    if after and Path(after).exists():
        a_img, a_data = _load(after)
        ref_a = M.mean_volume(a_data)
        outside = ~(mask if a_data.ndim == 3 else mask)
        voxels_zeroed = int(np.count_nonzero(
            (M.mean_volume(b_data) != 0) & outside
        ))
        plots.append(_before_after_fig(
            "skull_stripping", ref_b, ref_a, b_img, a_img,
            plot_epi if is_4d else plot_anat,
            name="before_after", title="Before and after extraction",
            caption=("Same cuts, same intensity window. Everything outside the mask "
                     "was set to zero — the brain itself must look identical between "
                     "the two rows, only the surroundings should change."),
        ))

    frac = float(mask.sum()) / float(mask.size)
    volume_ml = M.brain_volume_ml(mask, zooms)
    metrics = {
        "brain_volume_ml": round(volume_ml, 2),
        "brain_fraction": round(frac, 4),
        "mask_voxels": int(mask.sum()),
        "voxels_zeroed": voxels_zeroed,
        "voxel_size_mm": [round(float(z), 3) for z in list(zooms)[:3]],
    }

    if 1100 <= volume_ml <= 1500:
        verdict = ("which is inside the 1100–1500 ml an adult brain usually occupies")
    elif volume_ml < 1100:
        verdict = ("which is BELOW the 1100–1500 ml an adult brain usually occupies — "
                   "either the mask is cutting into the brain, or this is not a "
                   "whole-head scan at full resolution")
    else:
        verdict = ("which is ABOVE the 1100–1500 ml an adult brain usually occupies — "
                   "on a real T1 that means neck, eyes or dura survived the mask; on a "
                   "downsampled phantom it is expected")
    interpretation = (
        f"The mask keeps {volume_ml:.0f} ml ({frac:.0%} of the image), {verdict}. "
        f"{voxels_zeroed} non-zero voxels were set to zero. Judge it on the outline, "
        "not the number: the contour plot is the actual evidence."
    )

    code = (
        "import numpy as np, nibabel as nib\n"
        "from nilearn.plotting import plot_roi\n"
        f"mask = nib.load({str(mask_path)!r})\n"
        "m = np.asarray(mask.dataobj).astype(bool)\n"
        "zooms = mask.header.get_zooms()[:3]\n"
        "print('brain volume (ml):', m.sum() * float(np.prod(zooms)) / 1000)\n"
        f"plot_roi(mask, bg_img={before!r}, black_bg=True)\n"
    )
    return {
        "plots": plots,
        "metrics": metrics,
        "interpretation": interpretation,
        "code": code,
        "package": packages("nilearn", "nibabel", "numpy", "matplotlib"),
        "references": [],
    }


# ===== slice_timing =====

def qc_slice_timing(before: str, after: str, extras: dict) -> dict:
    from pipelines.steps_temporal import slice_times_for_order

    b_img, b_data = _load(before)
    a_img, a_data = _load(after)
    if b_data.ndim != 4 or a_data.ndim != 4:
        raise ValueError("Slice-timing QC needs the 4D series before and after the step.")

    step_metrics = (extras or {}).get("step_metrics", {}) or {}
    params = (extras or {}).get("step_params", {}) or {}
    n_slices = int(b_data.shape[2])
    zooms = b_img.header.get_zooms()
    tr = float(step_metrics.get("tr_s") or (zooms[3] if len(zooms) > 3 else 0) or 2.0)
    order = str(step_metrics.get("slice_order", params.get("slice_order", "interleaved")))
    explicit = params.get("slice_times")
    if explicit is not None and len(list(explicit)) == n_slices:
        slice_times = np.asarray(list(explicit), dtype=np.float64)
    else:
        slice_times = slice_times_for_order(order, n_slices, tr)
    ref_time = float(step_metrics.get("ref_time_s", float(np.median(slice_times))))

    # Show the voxel where the correction is largest: the highest-variance voxel
    # on the slice that was acquired furthest from the reference instant. A
    # voxel on a near-reference slice barely moves and teaches nothing.
    mask = _mask_for(b_img, extras, b_data)
    sd = b_data.std(axis=3)
    sd_masked = np.where(mask, sd, -np.inf)
    slice_rank = np.argsort(-np.abs(slice_times - ref_time))
    idx = None
    for z in slice_rank:
        plane = sd_masked[:, :, int(z)]
        if np.isfinite(plane).any() and float(np.nanmax(plane)) > 0:
            xy = np.unravel_index(int(np.argmax(plane)), plane.shape)
            idx = (int(xy[0]), int(xy[1]), int(z))
            break
    if idx is None:
        idx = tuple(int(v) for v in np.unravel_index(int(np.argmax(sd_masked)), sd.shape))
    n_t = int(b_data.shape[3])
    stride = F.decimation_step(n_t)
    t = np.arange(n_t)[::stride] * tr
    before_ts = b_data[idx][::stride]
    after_ts = a_data[idx][::stride]

    plots = []
    plt, fig = F.new_fig(9.0, 4.4)
    ax = fig.add_subplot(111)
    ax.plot(t, before_ts, color=F.ACCENT, lw=1.4, marker="o", ms=3, label="before")
    ax.plot(t, after_ts, color=F.ACCENT3, lw=1.4, marker="o", ms=3, label="after")
    if t.size <= 60:
        for tick in t:
            ax.axvline(tick, color=F.GRID_COLOR, lw=0.6, alpha=0.6)
    ax.set_xlabel(f"time (s) — one gridline per TR of {tr:g} s")
    ax.set_ylabel("signal")
    ax.set_title(
        f"Voxel ({idx[0]}, {idx[1]}, {idx[2]}) — slice {idx[2]}, acquired "
        f"{slice_times[idx[2]] - ref_time:+.3f} s from the reference",
        color=F.TEXT_COLOR, fontsize=10,
    )
    ax.grid(True, alpha=0.25)
    ax.legend(fontsize=9, facecolor=F.FACE_COLOR, edgecolor=F.GRID_COLOR,
              labelcolor=F.TEXT_COLOR)
    cap = ("The highest-variance voxel in the brain, before and after. The curve should "
           "SHIFT left or right by a fraction of a TR and keep its shape. A change of "
           "shape means the assumed slice order is wrong.")
    if stride > 1:
        cap += f" Decimated by {stride}x."
    plots.append(F.save_fig(fig, "slice_timing", "voxel_timecourse",
                            "One voxel, before and after", cap))

    plt, fig = F.new_fig(9.0, 4.0)
    ax = fig.add_subplot(111)
    ax.stem(np.arange(n_slices), slice_times - ref_time, basefmt=" ")
    ax.axhline(0.0, color="#f59e0b", lw=1.0, ls="--")
    ax.set_xlabel("slice index (z)")
    ax.set_ylabel("acquisition offset from the reference (s)")
    ax.grid(True, alpha=0.25)
    plots.append(F.save_fig(
        fig, "slice_timing", "slice_offsets", f"Assumed slice order: {order}",
        f"How far each slice was acquired from the {ref_time:.3f} s reference inside "
        "each TR — this is the shift that was applied. Niarb cannot read the true "
        "order from a bare NIfTI; this is the order you selected.",
    ))

    mean_abs_change = float(np.abs(a_data - b_data).mean())
    metrics = {
        "max_shift_s": round(float(np.abs(slice_times - ref_time).max()), 4),
        "tr_s": round(tr, 4),
        "n_slices": n_slices,
        "slice_order": order,
        "ref_time_s": round(ref_time, 4),
        "mean_abs_change": round(mean_abs_change, 4),
        "example_voxel": [int(v) for v in idx],
    }
    max_shift = metrics["max_shift_s"]
    interpretation = (
        f"Slices were acquired up to {max_shift:.2f} s apart within each {tr:g} s "
        f"volume; every slice was shifted onto the {ref_time:.2f} s reference, changing "
        f"the data by {mean_abs_change:.3g} intensity units on average. "
        + ("The example time-course should move slightly left or right — if it changed "
           "shape instead, the slice order is probably wrong."
           if mean_abs_change > 0 else
           "The data did not change at all, which means the shift resolved to zero — "
           "check the slice order and the reference slice.")
    )
    code = (
        "import numpy as np, nibabel as nib\n"
        "import matplotlib.pyplot as plt\n"
        f"before = np.asarray(nib.load({before!r}).dataobj, dtype=np.float32)\n"
        f"after  = np.asarray(nib.load({after!r}).dataobj, dtype=np.float32)\n"
        f"tr, n_slices, ref_time = {tr!r}, {n_slices!r}, {ref_time!r}\n"
        f"slice_times = np.array({[round(float(v), 6) for v in slice_times]!r})\n"
        f"vox = {tuple(int(v) for v in idx)!r}\n"
        "t = np.arange(before.shape[3]) * tr\n"
        "plt.plot(t, before[vox], label='before'); plt.plot(t, after[vox], label='after')\n"
        "plt.xlabel('time (s)'); plt.legend()\n"
        "plt.figure(); plt.stem(np.arange(n_slices), slice_times - ref_time)\n"
    )
    return {
        "plots": plots,
        "metrics": metrics,
        "interpretation": interpretation,
        "code": code,
        "package": packages("numpy", "nibabel", "matplotlib"),
        "references": [],
    }


# ===== motion_correction =====

def qc_motion_correction(before: str, after: str, extras: dict) -> dict:
    from nilearn.plotting import plot_epi

    motion_tsv = (extras or {}).get("motion_tsv")
    if not (motion_tsv and Path(motion_tsv).exists()):
        raise FileNotFoundError(
            "Realignment did not leave its <base>_mc_motion.tsv next to the output, "
            "so framewise displacement cannot be computed."
        )
    params = M.load_motion_tsv(motion_tsv)
    fd = M.framewise_displacement(params, radius_mm=50.0)
    n_vols = int(params.shape[0])
    deg = np.degrees(params[:, 3:])

    stride = F.decimation_step(n_vols)
    x = np.arange(n_vols)[::stride]
    plots = []

    plt, fig = F.new_fig(9.0, 4.2)
    ax = fig.add_subplot(111)
    ax.plot(x, fd[::stride], color=F.ACCENT, lw=1.3)
    ax.axhline(0.2, color="#f59e0b", lw=1.0, ls="--", label="0.2 mm (strict)")
    ax.axhline(0.5, color="#ef4444", lw=1.0, ls="--", label="0.5 mm (common censoring line)")
    over = np.where(fd > 0.5)[0]
    for t in over[:200]:
        ax.axvspan(t - 0.5, t + 0.5, color="#ef4444", alpha=0.2)
    ax.set_xlabel("volume")
    ax.set_ylabel("framewise displacement (mm)")
    ax.grid(True, alpha=0.3)
    ax.legend(fontsize=8, facecolor=F.FACE_COLOR, edgecolor=F.GRID_COLOR,
              labelcolor=F.TEXT_COLOR)
    cap = ("Each point is how far the head moved between one volume and the next "
           "(Power et al. 2012, 50 mm head radius). The dashed lines are the 0.2 mm "
           "and 0.5 mm conventions.")
    if stride > 1:
        cap += f" Decimated by {stride}x."
    plots.append(F.save_fig(fig, "motion_correction", "fd_trace",
                            "Framewise displacement", cap))

    plt, fig = F.new_fig(9.0, 4.0)
    ax = fig.add_subplot(111)
    for i, name in enumerate(["x (right)", "y (anterior)", "z (superior)"]):
        ax.plot(x, params[::stride, i], lw=1.2, color=F.COLORS[i], label=name)
    ax.set_xlabel("volume")
    ax.set_ylabel("translation (mm)")
    ax.grid(True, alpha=0.3)
    ax.legend(fontsize=8, facecolor=F.FACE_COLOR, edgecolor=F.GRID_COLOR,
              labelcolor=F.TEXT_COLOR)
    plots.append(F.save_fig(
        fig, "motion_correction", "translations", "Translation parameters",
        "The estimated position of the head along each axis, relative to the "
        "reference volume. Slow drift is usually the participant settling; sudden "
        "steps are real movements.",
    ))

    plt, fig = F.new_fig(9.0, 4.0)
    ax = fig.add_subplot(111)
    for i, name in enumerate(["pitch (about x)", "roll (about y)", "yaw (about z)"]):
        ax.plot(x, deg[::stride, i], lw=1.2, color=F.COLORS[i + 3], label=name)
    ax.set_xlabel("volume")
    ax.set_ylabel("rotation (degrees)")
    ax.grid(True, alpha=0.3)
    ax.legend(fontsize=8, facecolor=F.FACE_COLOR, edgecolor=F.GRID_COLOR,
              labelcolor=F.TEXT_COLOR)
    plots.append(F.save_fig(
        fig, "motion_correction", "rotations", "Rotation parameters",
        "Rotations converted to degrees. Framewise displacement turns these into "
        "millimetres by assuming a 50 mm head radius.",
    ))

    b_img, b_data = _load(before)
    a_img, a_data = _load(after)
    plots.append(_before_after_fig(
        "motion_correction", M.mean_volume(b_data), M.mean_volume(a_data),
        b_img, a_img, plot_epi,
        name="mean_before_after", title="Mean volume, before and after",
        labels=("mean volume before realignment", "mean volume after realignment"),
        caption=("Same cuts, same intensity window. Averaging misaligned volumes blurs "
                 "the edges, so the 'after' mean should look sharper; if it does not, "
                 "the alignment did not work."),
    ))

    mean_fd = float(fd.mean())
    max_fd = float(fd.max())
    n02 = int((fd > 0.2).sum())
    n05 = int((fd > 0.5).sum())
    metrics = {
        "n_volumes": n_vols,
        "mean_fd_mm": round(mean_fd, 4),
        "max_fd_mm": round(max_fd, 4),
        "n_vols_fd_gt_0p2": n02,
        "n_vols_fd_gt_0p5": n05,
        "pct_vols_flagged": round(100.0 * n05 / n_vols, 2) if n_vols else 0.0,
        "max_translation_mm": round(float(np.abs(params[:, :3]).max()), 4),
        "max_rotation_deg": round(float(np.abs(deg).max()), 4),
    }
    level = "low" if mean_fd < 0.2 else ("moderate" if mean_fd < 0.5 else "high")
    tail = (f"Scrub or censor them in the Denoising tab." if n05 else
            "Nothing crossed 0.5 mm, so there is nothing to scrub.")
    interpretation = (
        f"Mean framewise displacement {mean_fd:.2f} mm ({level}), peaking at "
        f"{max_fd:.2f} mm. {n05} of {n_vols} volumes crossed 0.5 mm and {n02} crossed "
        f"0.2 mm. {tail} The largest single translation was "
        f"{metrics['max_translation_mm']:.2f} mm and the largest rotation "
        f"{metrics['max_rotation_deg']:.2f}°."
    )
    code = (
        "import numpy as np\n"
        f"params = np.loadtxt({str(motion_tsv)!r}, skiprows=1)  # trans_x/y/z (mm), rot_x/y/z (rad)\n"
        "d = np.abs(np.diff(params, axis=0))\n"
        "fd = np.concatenate([[0.0], d[:, :3].sum(1) + 50.0 * d[:, 3:].sum(1)])  # Power et al. 2012\n"
        "print('mean FD', fd.mean(), 'max FD', fd.max(), 'over 0.5 mm:', (fd > 0.5).sum())\n"
        "import matplotlib.pyplot as plt\n"
        "plt.plot(fd); plt.axhline(0.2, ls='--'); plt.axhline(0.5, ls='--')\n"
        "plt.xlabel('volume'); plt.ylabel('framewise displacement (mm)')\n"
    )
    return {
        "plots": plots,
        "metrics": metrics,
        "interpretation": interpretation,
        "code": code,
        "package": packages("numpy", "nibabel", "nilearn", "matplotlib"),
        "references": ["Power et al. 2012, NeuroImage 59:2142"],
    }


# ===== coregistration =====

def qc_coregistration(before: str, after: str, extras: dict) -> dict:
    fixed_img, fixed_label, _fixed_src = _fixed_image(extras)
    step_metrics = (extras or {}).get("step_metrics", {}) or {}

    b_img, b_data = _load(before)
    a_img, a_data = _load(after)
    b3 = _to_img(M.mean_volume(b_data), b_img)
    a3 = _to_img(M.mean_volume(a_data), a_img)
    fixed3 = _to_img(M.mean_volume(np.asarray(fixed_img.dataobj, dtype=np.float32)), fixed_img)

    # Everything is compared on the FIXED image's grid, which is the space the
    # alignment was estimated in.
    moved = np.asarray(_resample_like(a3, fixed3).dataobj, dtype=np.float32)
    start = np.asarray(_resample_like(b3, fixed3).dataobj, dtype=np.float32)
    ref = np.asarray(fixed3.dataobj, dtype=np.float32)
    overlap = (ref > 0) & ((moved > 0) | (start > 0))
    nmi_before = M.nmi(ref, start, bins=32, mask=overlap if overlap.any() else None)
    nmi_after = M.nmi(ref, moved, bins=32, mask=overlap if overlap.any() else None)
    gain = 100.0 * (nmi_after - nmi_before) / nmi_before if nmi_before > 0 else 0.0

    plots = []
    plots.append(_edge_overlay_fig(
        "coregistration", moved, ref,
        name="edge_overlay", title="Reference outlines over your image",
        header=f"your image, with the edges of {fixed_label} in cyan",
        caption=(f"The cyan outlines are the edges of {fixed_label}. They should sit on "
                 "the same structures in the underlying image. Where they float free, "
                 "the two scans are still misaligned."),
    ))
    plots.append(_checkerboard_fig(
        "coregistration", ref, moved,
        name="checkerboard", title="Checkerboard blend",
        header=f"alternating tiles: {fixed_label} / your image",
        caption=("Alternating tiles come from the two images. Structures should run "
                 "straight across the tile borders; visible steps at the borders are "
                 "misalignment."),
    ))

    metrics = {
        "fixed_image": step_metrics.get("fixed_image", fixed_label),
        "nmi_before": round(float(nmi_before), 5),
        "nmi_after": round(float(nmi_after), 5),
        "nmi_gain_pct": round(float(gain), 2),
        "translation_mm": step_metrics.get("translation_mm"),
        "rotation_deg": step_metrics.get("rotation_deg"),
        "resampled_to_fixed_grid": step_metrics.get("resampled_to_fixed_grid"),
        "coreg_method": step_metrics.get("coreg_method", "nmi"),
    }
    for k in ("bbr_cost_before", "bbr_cost_after", "bbr_points"):
        if k in step_metrics:
            metrics[k] = step_metrics[k]
    tr_txt = ""
    t = metrics.get("translation_mm")
    r = metrics.get("rotation_deg")
    if isinstance(t, (list, tuple)) and isinstance(r, (list, tuple)):
        tr_txt = (f" The transform moved the image "
                  f"{float(np.linalg.norm(np.asarray(t, dtype=float))):.1f} mm and rotated it "
                  f"{float(np.abs(np.asarray(r, dtype=float)).max()):.1f}° at most.")
    if gain > 0.1:
        head = (f"Mutual information with {fixed_label} rose from {nmi_before:.3f} to "
                f"{nmi_after:.3f} ({gain:.1f}% better), measured here independently of "
                "the optimiser.")
    elif gain > -0.1:
        head = (f"Mutual information with {fixed_label} is essentially unchanged "
                f"({nmi_before:.3f} to {nmi_after:.3f}) — the images were already "
                "aligned, or the transform was too small to matter.")
    else:
        head = (f"Mutual information with {fixed_label} FELL from {nmi_before:.3f} to "
                f"{nmi_after:.3f}. The alignment made the match worse; inspect the edge "
                "overlay before using this output.")
    if "bbr_cost_after" in metrics:
        head = (f"Grey/white boundary cost fell from {metrics['bbr_cost_before']:.3f} at the "
                f"scanner's own positions to {metrics['bbr_cost_after']:.3f} (lower is better; "
                "above 0.6 deserves a look).")
    interpretation = head + tr_txt + " Judge it on the edge overlay too."
    code = (
        "import numpy as np, nibabel as nib\n"
        "from nilearn.image import resample_to_img\n"
        "from skimage.feature import canny\n"
        f"fixed = nib.load({_fixed_src!r}) if {_fixed_src!r} != 'template' else None\n"
        f"moved = nib.load({after!r})\n"
        "moved_on_fixed = resample_to_img(moved, fixed, interpolation='linear',\n"
        "                                 force_resample=True, copy_header=True)\n"
        "# normalised mutual information (Studholme), higher is better\n"
        "def nmi(a, b, bins=32):\n"
        "    h = np.histogram2d(a.ravel(), b.ravel(), bins=bins)[0]; h /= h.sum()\n"
        "    ha, hb = h.sum(1), h.sum(0); nz = h > 0\n"
        "    Hab = -(h[nz] * np.log(h[nz])).sum()\n"
        "    Ha = -(ha[ha > 0] * np.log(ha[ha > 0])).sum()\n"
        "    Hb = -(hb[hb > 0] * np.log(hb[hb > 0])).sum()\n"
        "    return (Ha + Hb) / Hab\n"
        "sl = np.rot90(np.asarray(fixed.dataobj)[:, :, fixed.shape[2] // 2])\n"
        "edges = canny(sl / sl.max(), sigma=2.0)\n"
    )
    return {
        "plots": plots,
        "metrics": metrics,
        "interpretation": interpretation,
        "code": code,
        "package": packages("nilearn", "nibabel", "numpy", "skimage", "matplotlib"),
        "references": ["Studholme et al. 1999, Pattern Recognition 32:71 (NMI)"],
    }


# ===== tissue_segmentation =====

def qc_tissue_segmentation(before: str, after: str, extras: dict) -> dict:
    b_img, b_data = _load(before)
    seg_img = nib.load(str(after))
    labels = np.asarray(seg_img.dataobj).astype(np.int16)
    ref = M.mean_volume(b_data)
    step_metrics = (extras or {}).get("step_metrics", {}) or {}
    zooms = seg_img.header.get_zooms()
    ml = M.voxel_ml(zooms)
    names = {1: "CSF", 2: "grey matter", 3: "white matter"}
    counts = {k: int((labels == k).sum()) for k in names}
    volumes = {k: counts[k] * ml for k in names}

    plots = [_seg_overlay_fig(
        "tissue_segmentation", ref, labels.astype(np.float32),
        name="seg_overlay", title="The three tissue classes",
        header="tissue labels over the anatomy",
        caption=("White matter should form a connected core, grey matter a ribbon "
                 "around it, and CSF the ventricles and the outer rim. "
                 "Salt-and-pepper labels mean the classes overlap too much to trust."),
    )]

    plt, fig = F.new_fig(9.0, 4.0)
    ax = fig.add_subplot(111)
    ax.bar([names[k] for k in (1, 2, 3)], [volumes[k] for k in (1, 2, 3)],
           color=[CLASS_COLORS[k] for k in (1, 2, 3)])
    ax.set_ylabel("volume (ml)")
    ax.grid(True, axis="y", alpha=0.3)
    for i, k in enumerate((1, 2, 3)):
        ax.text(i, volumes[k], f"{volumes[k]:.0f}", ha="center", va="bottom",
                color=F.TEXT_COLOR, fontsize=9)
    plots.append(F.save_fig(
        fig, "tissue_segmentation", "tissue_volumes", "Volume of each class",
        "Counted from the hard label map. The step's own numbers are weighted by the "
        "class probabilities, so they differ slightly from these.",
    ))

    plt, fig = F.new_fig(9.0, 4.2)
    ax = fig.add_subplot(111)
    class_means = {}
    for k in (1, 2, 3):
        vals = ref[labels == k]
        if vals.size:
            class_means[names[k]] = round(float(vals.mean()), 3)
            ax.hist(vals, bins=60, alpha=0.6, color=CLASS_COLORS[k], label=names[k])
            ax.axvline(float(vals.mean()), color=CLASS_COLORS[k], lw=1.2, ls="--")
    ax.set_xlabel("voxel intensity")
    ax.set_ylabel("number of voxels")
    ax.grid(True, alpha=0.3)
    ax.legend(fontsize=9, facecolor=F.FACE_COLOR, edgecolor=F.GRID_COLOR,
              labelcolor=F.TEXT_COLOR)
    plots.append(F.save_fig(
        fig, "tissue_segmentation", "intensity_hist", "Intensity of each class",
        "Three clearly separated humps mean the fit is trustworthy; humps that sit on "
        "top of each other mean the classes were split on noise.",
    ))

    total = sum(volumes.values())
    metrics = {
        "csf_ml": round(volumes[1], 2),
        "gm_ml": round(volumes[2], 2),
        "wm_ml": round(volumes[3], 2),
        "gm_fraction": round(volumes[2] / total, 4) if total > 0 else 0.0,
        "class_means": class_means,
        "class_assignment_rule": step_metrics.get("class_assignment_rule", "unknown"),
        "labelled_voxels": int((labels > 0).sum()),
        "volumes_from": "hard_label_map",
    }
    gm, wm = volumes[2], volumes[3]
    plausible = (500 <= gm <= 800) and (500 <= wm <= 800)
    ratio_note = (
        "Both sit in the 500–800 ml range a healthy adult brain usually shows."
        if plausible else
        "In a healthy adult, grey and white matter are each roughly 500–800 ml and "
        "similar in size — these numbers are outside that range, which is expected on "
        "a downsampled or synthetic image but a warning sign on a real T1."
    )
    interpretation = (
        f"Grey matter {gm:.0f} ml, white matter {wm:.0f} ml, CSF {volumes[1]:.0f} ml "
        f"(counted from the label map). {ratio_note} Classes were named by "
        f"{metrics['class_assignment_rule']}. Check the histogram: separated humps mean "
        "the three classes are really distinguishable in this image."
    )
    code = (
        "import numpy as np, nibabel as nib\n"
        "from nilearn.plotting import plot_roi\n"
        f"seg = nib.load({after!r})\n"
        "labels = np.asarray(seg.dataobj).astype(int)  # 1=CSF 2=GM 3=WM\n"
        "ml = float(np.prod(seg.header.get_zooms()[:3])) / 1000\n"
        "for k, name in [(1, 'CSF'), (2, 'GM'), (3, 'WM')]:\n"
        "    print(name, (labels == k).sum() * ml, 'ml')\n"
        "# the QC panel draws the classes by hand so the legend is exact; the\n"
        "# nilearn one-liner that shows the same thing is:\n"
        f"plot_roi(seg, bg_img={before!r}, cmap='tab10', black_bg=True)\n"
    )
    return {
        "plots": plots,
        "metrics": metrics,
        "interpretation": interpretation,
        "code": code,
        "package": packages("nilearn", "nibabel", "numpy", "matplotlib"),
        "references": [],
    }


# ===== normalization =====

def qc_normalization(before: str, after: str, extras: dict) -> dict:
    from nilearn.plotting import plot_anat

    try:
        from atlas.offline_assets import load_mni152_template
    except ImportError:  # pragma: no cover
        from backend.atlas.offline_assets import load_mni152_template  # type: ignore

    step_metrics = (extras or {}).get("step_metrics", {}) or {}
    b_img, b_data = _load(before)
    a_img, a_data = _load(after)
    a3 = _to_img(M.mean_volume(a_data), a_img)
    b3 = _to_img(M.mean_volume(b_data), b_img)

    tpl = load_mni152_template(resolution=2)
    tpl_on_grid = np.asarray(_resample_like(tpl, a3).dataobj, dtype=np.float32)
    after_vol = np.asarray(a3.dataobj, dtype=np.float32)
    before_on_grid = np.asarray(_resample_like(b3, a3).dataobj, dtype=np.float32)

    def _corr(x, y):
        keep = (x != 0) | (y != 0)
        if keep.sum() < 10:
            return 0.0
        x, y = x[keep].ravel(), y[keep].ravel()
        if x.std() == 0 or y.std() == 0:
            return 0.0
        return float(np.corrcoef(x, y)[0, 1])

    corr_before = _corr(before_on_grid, tpl_on_grid)
    corr_after = _corr(after_vol, tpl_on_grid)
    nmi_before = M.nmi(tpl_on_grid, before_on_grid, bins=32)
    nmi_after = M.nmi(tpl_on_grid, after_vol, bins=32)

    plots = [_edge_overlay_fig(
        "normalization", after_vol, tpl_on_grid,
        name="template_edges", title="MNI152 outline over your image",
        header="your image in MNI space, with the MNI152 outline in cyan",
        caption=("The cyan outline is the MNI152 template. The brain edge and the "
                 "ventricles should follow it. Individual sulci will NOT match — "
                 "Niarb aligns linearly only."),
    )]

    plots.append(_before_after_fig(
        "normalization", after_vol, tpl_on_grid, a3, a3, plot_anat,
        name="ortho_side_by_side", title="Your image next to the template",
        labels=("your normalised image", "MNI152 template"),
        share_window=False,
        caption=("The same three cuts through both images (each with its own "
                 "intensity window, because they are different kinds of image). "
                 "Compare overall size, the position of the ventricles and how far "
                 "the brain reaches in each direction."),
    ))

    n_in = int(b_data.shape[3]) if b_data.ndim == 4 else 1
    n_out = int(a_data.shape[3]) if a_data.ndim == 4 else 1
    metrics = {
        "mode": step_metrics.get("mode", "unknown"),
        "target_resolution_mm": step_metrics.get("target_resolution_mm"),
        "corr_with_template_before": round(corr_before, 4),
        "corr_with_template_after": round(corr_after, 4),
        "nmi_with_template_before": round(float(nmi_before), 5),
        "nmi_with_template_after": round(float(nmi_after), 5),
        "n_timepoints_in": n_in,
        "n_timepoints_out": n_out,
        "output_mb": round(Path(after).stat().st_size / (1024 * 1024), 2),
    }
    if corr_after > corr_before + 0.005:
        head = (f"Similarity to the MNI152 template rose from r={corr_before:.2f} to "
                f"r={corr_after:.2f}.")
    elif corr_after > corr_before - 0.005:
        head = (f"Similarity to the MNI152 template is unchanged (r={corr_before:.2f} to "
                f"r={corr_after:.2f}) — in reslice mode only the sampling grid changes, "
                "so this is expected; in affine mode it means the fit found nothing.")
    else:
        head = (f"Similarity to the MNI152 template FELL from r={corr_before:.2f} to "
                f"r={corr_after:.2f}. Check the outline plot before using this output "
                "for atlas lookups.")
    ts = (f"{n_in} volumes in, {n_out} out — the time series survived."
          if n_in == n_out else
          f"{n_in} volumes in but {n_out} out — the time series did NOT survive.")
    interpretation = (
        f"{head} {ts} Niarb aligns linearly only, so expect the outline to match and "
        "individual sulci not to."
    )
    code = (
        "import numpy as np, nibabel as nib\n"
        "from nilearn.datasets import load_mni152_template\n"
        "from nilearn.image import resample_to_img\n"
        "from skimage.feature import canny\n"
        f"out = nib.load({after!r})\n"
        "tpl = resample_to_img(load_mni152_template(resolution=2), out,\n"
        "                      interpolation='linear', force_resample=True, copy_header=True)\n"
        "a = np.asarray(out.dataobj, dtype=np.float32)\n"
        "a = a.mean(3) if a.ndim == 4 else a\n"
        "t = np.asarray(tpl.dataobj, dtype=np.float32)\n"
        "keep = (a != 0) | (t != 0)\n"
        "print('correlation with template:', np.corrcoef(a[keep], t[keep])[0, 1])\n"
    )
    return {
        "plots": plots,
        "metrics": metrics,
        "interpretation": interpretation,
        "code": code,
        "package": packages("nilearn", "nibabel", "numpy", "skimage", "matplotlib"),
        "references": [],
    }


# ===== spatial_smoothing =====

def qc_spatial_smoothing(before: str, after: str, extras: dict) -> dict:
    from nilearn.plotting import plot_anat, plot_epi

    b_img, b_data = _load(before)
    a_img, a_data = _load(after)
    mask = _mask_for(b_img, extras, b_data)
    ref_b = M.mean_volume(b_data)
    ref_a = M.mean_volume(a_data)
    step_metrics = (extras or {}).get("step_metrics", {}) or {}
    params = (extras or {}).get("step_params", {}) or {}
    fwhm = float(step_metrics.get("fwhm_mm", params.get("fwhm", 0)) or 0)
    zooms = [float(z) for z in b_img.header.get_zooms()[:3]]
    voxel = float(np.mean([z for z in zooms if z > 0])) if any(zooms) else 1.0

    plots = []
    plt, fig = F.new_fig(9.0, 4.2)
    ax = fig.add_subplot(111)
    ax.hist(ref_b[mask], bins=80, color=F.ACCENT, alpha=0.6, label="before")
    ax.hist(ref_a[mask], bins=80, color=F.ACCENT3, alpha=0.6, label="after")
    ax.set_xlabel("voxel intensity inside the brain mask")
    ax.set_ylabel("number of voxels")
    ax.grid(True, alpha=0.3)
    ax.legend(fontsize=9, facecolor=F.FACE_COLOR, edgecolor=F.GRID_COLOR,
              labelcolor=F.TEXT_COLOR)
    plots.append(F.save_fig(
        fig, "spatial_smoothing", "hist_before_after", "Intensity spread",
        "Averaging neighbouring voxels pulls extreme values towards the middle, so "
        "the histogram gets narrower. That narrowing IS the noise reduction.",
    ))

    is_4d = b_data.ndim == 4
    plots.append(_before_after_fig(
        "spatial_smoothing", ref_b, ref_a, b_img, a_img,
        plot_epi if is_4d else plot_anat,
        name="slice_before_after", title="The same cut, before and after",
        caption=("Same cuts, same intensity window. Fine detail disappears and the "
                 "boundaries soften — that is the cost you pay for the extra "
                 "signal-to-noise. The 'after' panel also looks dimmer because "
                 "averaging neighbours lowers the peaks; no signal was lost."),
    ))

    e_before = M.edge_energy(ref_b, mask)
    e_after = M.edge_energy(ref_a, mask)
    drop = 100.0 * (1.0 - e_after / e_before) if e_before > 0 else 0.0
    metrics = {
        "fwhm_mm": fwhm,
        "intensity_std_before": round(float(ref_b[mask].std()), 3),
        "intensity_std_after": round(float(ref_a[mask].std()), 3),
        "mean_abs_diff": round(float(np.abs(ref_a - ref_b).mean()), 4),
        "edge_energy_drop_pct": round(float(drop), 2),
        "voxel_size_mm": [round(z, 3) for z in zooms],
    }
    # Forman et al. (1995): measured smoothness before/after vs the expectation
    # that Gaussian kernels add in quadrature.
    fw_b = M.estimate_fwhm(b_data, mask, zooms)
    fw_a = M.estimate_fwhm(a_data, mask, zooms)
    if fw_b and fw_a and fwhm > 0:
        expected = float(np.sqrt(fw_b ** 2 + fwhm ** 2))
        metrics.update({
            "est_fwhm_before_mm": round(fw_b, 2),
            "est_fwhm_after_mm": round(fw_a, 2),
            "expected_fwhm_after_mm": round(expected, 2),
            "smoothness_ratio": round(fw_a / expected, 3),
        })
    ratio = fwhm / voxel if voxel > 0 else 0.0
    if drop > 0.5:
        head = (f"A {fwhm:g} mm kernel cut the voxel-to-voxel spread from "
                f"{metrics['intensity_std_before']:.1f} to "
                f"{metrics['intensity_std_after']:.1f} and blurred edges by {drop:.0f}% "
                "(mean gradient magnitude inside the brain — a smoothness proxy, not an "
                "AFNI ACF FWHM estimate).")
    else:
        head = (f"A {fwhm:g} mm kernel barely changed this image: edge energy moved by "
                f"{drop:.1f}%. Either the kernel is smaller than a voxel, or the data "
                "was already smooth.")
    interpretation = (
        f"{head} Smoothing raises signal-to-noise and costs spatial detail; {fwhm:g} mm "
        f"is about {ratio:.1f}x your voxel size"
        + (" — beyond roughly 2x, neighbouring regions start to merge."
           if ratio > 2 else ".")
    )
    code = (
        "import numpy as np, nibabel as nib\n"
        "from nilearn.image import smooth_img\n"
        f"before = nib.load({before!r})\n"
        f"after  = nib.load({after!r})   # produced by smooth_img(before, fwhm={fwhm!r})\n"
        "b = np.asarray(before.dataobj, dtype=np.float32); b = b.mean(3) if b.ndim == 4 else b\n"
        "a = np.asarray(after.dataobj, dtype=np.float32);  a = a.mean(3) if a.ndim == 4 else a\n"
        "grad = lambda v: np.sqrt(sum(g ** 2 for g in np.gradient(v)))\n"
        "print('edge energy drop %:', 100 * (1 - grad(a).mean() / grad(b).mean()))\n"
        "# smoothness (Forman 1995): FWHM = dx*sqrt(-2ln2 / ln(1 - var(diff)/(2 var)))\n"
    )
    if "est_fwhm_after_mm" in metrics:
        interpretation += (
            f" Measured smoothness rose from {metrics['est_fwhm_before_mm']:.1f} to "
            f"{metrics['est_fwhm_after_mm']:.1f} mm; kernels add in quadrature, so "
            f"{metrics['expected_fwhm_after_mm']:.1f} mm was expected (Forman et al., 1995)."
        )
    return {
        "plots": plots,
        "metrics": metrics,
        "interpretation": interpretation,
        "code": code,
        "package": packages("nilearn", "nibabel", "numpy", "matplotlib"),
        "references": [],
    }


# ===== denoising (SPEC-DENOISING §7 — the "why was this frame thrown out" QC) =====

def _denoise_detection(before_img, before_data, extras: dict, mask: np.ndarray):
    """The per-volume traces this QC draws.

    Prefers the arrays the denoising run already decided on (handed over in
    ``extras['detection']``), so the picture can never disagree with the file
    that was written. Falls back to computing them here — with the same
    detector — when the QC is run standalone (e.g. on the legacy ``denoising``
    step, which does confound regression only).
    """
    from pipelines import denoising as D

    det = (extras or {}).get("detection")
    if det is not None:
        return det, False

    tr = (extras or {}).get("tr_s")
    if not tr or float(tr) <= 0:
        zooms = before_img.header.get_zooms()
        tr = float(zooms[3]) if len(zooms) > 3 and float(zooms[3]) > 0 else 2.0
    Y = before_data[mask].T.astype(np.float64)          # (n_t, n_vox)
    motion_tsv = (extras or {}).get("motion_tsv")
    params = None
    if motion_tsv and Path(str(motion_tsv)).exists():
        try:
            loaded = M.load_motion_tsv(motion_tsv)
            if loaded.shape[0] == Y.shape[0]:
                params = loaded
        except Exception:  # pragma: no cover - defensive
            params = None
    det = D.detect_outliers(
        Y, tr_s=float(tr), motion_params=params,
        fd_thresh_mm=0.5 if params is not None else None,
        std_dvars_thresh=1.5, gs_z_thresh=None,
    )
    return det, True


def _carpet_panel(ax, fig, img, mask_img, tr, title: str):
    """One nilearn carpet plot into an existing axis."""
    from nilearn.plotting import plot_carpet

    plot_carpet(img, mask_img=mask_img, t_r=float(tr), detrend=True,
                figure=fig, axes=ax)
    ax.set_title(title, color=F.TEXT_COLOR, fontsize=10)


def qc_denoise_confounds(before: str, after: str, extras: dict) -> dict:
    return qc_denoising(before, after, {**(extras or {}), "stage": "confounds"})


def qc_denoise_bandpass(before: str, after: str, extras: dict) -> dict:
    return qc_denoising(before, after, {**(extras or {}), "stage": "bandpass"})


def qc_denoise_scrub(before: str, after: str, extras: dict) -> dict:
    return qc_denoising(before, after, {**(extras or {}), "stage": "scrub"})


def qc_denoising(before: str, after: str, extras: dict) -> dict:
    """Three pictures that answer three questions, plus the numbers behind them.

    1. ``outlier_traces`` — *which* volumes were thrown out and by *which*
       detector, with the threshold drawn as a line so the decision is visible
       rather than asserted.
    2. ``carpet_before_after`` — what those volumes looked like in the data, and
       whether the stripe is gone afterwards.
    3. ``power_spectrum`` — the proof the band-pass kept what it says it keeps.
    4. ``variance_explained`` — only when confounds were regressed; where in the
       brain the nuisance model actually explained something.
    """
    extras = extras or {}
    b_img, b_data = _load(before)
    if b_data.ndim != 4 or b_data.shape[3] < 2:
        raise ValueError(
            "Denoising works on a 4D time series; this image has no time dimension, "
            "so there are no volumes to check."
        )
    a_img, a_data = _load(after) if after and Path(str(after)).exists() else (None, None)

    mask_img = extras.get("mask_img")
    if mask_img is not None:
        mask = np.asarray(mask_img.dataobj).astype(bool)
    else:
        mask = _mask_for(b_img, extras, b_data)
        mask_img = nib.Nifti1Image(mask.astype(np.uint8), b_img.affine)

    det, recomputed = _denoise_detection(b_img, b_data, extras, mask)
    tr = float(det.get("tr_s") or extras.get("tr_s") or 2.0)
    n_t = int(det["n_timepoints"])
    policy = str(extras.get("policy") or "flag")
    band = extras.get("band_hz")
    run_metrics = dict(extras.get("run_metrics") or {})
    flagged = np.asarray(det["flagged"], dtype=bool)
    flagged_idx = np.where(flagged)[0]

    plots = []
    stage = extras.get("stage")  # None = everything (classic tab)
    want = {
        "confounds": ["carpet_before_after", "fc_distribution"],
        "bandpass": ["power_spectrum", "carpet_before_after"],
        "scrub": ["outlier_traces", "carpet_before_after", "fc_distribution"],
    }.get(stage)

    # ---- 1. the money plot: one panel per enabled measure
    panels = [
        ("fd_mm", "framewise displacement (mm)", det["fd_mm"]),
        ("std_dvars", "std-DVARS (x a typical change)", np.asarray(det["std_dvars"])),
        ("gs_z", "global signal (robust z)", np.asarray(det["gs_z"])),
    ]
    active = [p for p in panels if det["enabled"].get(p[0])] or [panels[1]]
    stride = F.decimation_step(n_t)
    x = np.arange(n_t)
    plt, fig = F.new_fig(9.0, 2.1 * len(active) + 1.2)
    axes = fig.subplots(len(active), 1, sharex=True, squeeze=False)[:, 0]
    for ax, (key, label, trace) in zip(axes, active):
        ax.plot(x[::stride], np.asarray(trace)[::stride], lw=1.2, color=F.ACCENT)
        thr = det["thresholds"].get(key)
        if thr:
            ax.axhline(thr, ls="--", lw=1.0, color="#ef4444",
                       label=f"threshold {thr:g}")
            if key == "gs_z":
                ax.axhline(-thr, ls="--", lw=1.0, color="#ef4444")
            ax.legend(fontsize=8, facecolor=F.FACE_COLOR, edgecolor=F.GRID_COLOR,
                      labelcolor=F.TEXT_COLOR, loc="upper right")
        for t in flagged_idx[:300]:
            ax.axvspan(t - 0.5, t + 0.5, color="#ef4444", alpha=0.22)
        ax.set_ylabel(label, fontsize=8)
        ax.grid(True, alpha=0.3)
    # Name the three worst volumes so the eye lands on them first. Adjacent
    # volumes are skipped: two labels a single volume apart overlap into an
    # unreadable smear, which is exactly the dense-flagging case where the
    # reader most needs to know WHICH volume is meant.
    worst_source = np.asarray(det["std_dvars"])
    min_label_gap = max(2, int(round(n_t * 0.04)))
    labelled: list[int] = []
    for t in np.argsort(worst_source)[::-1]:
        if len(labelled) >= 3:
            break
        t = int(t)
        if not flagged[t] or any(abs(t - u) < min_label_gap for u in labelled):
            continue
        labelled.append(t)
        axes[-1].annotate(f"vol {t}", xy=(t, float(worst_source[t])),
                          xytext=(3, 6), textcoords="offset points",
                          fontsize=8, color=F.TEXT_COLOR)
    axes[-1].set_xlabel(f"volume  (1 volume = {tr:g} s, run = {n_t * tr:.0f} s)")
    fig.tight_layout()
    cap = (
        "Every volume is checked three ways: how far the head moved (FD), how much "
        "the image changed from one volume to the next (DVARS), and whether the whole "
        "brain got suddenly brighter or darker. A volume is thrown out when ANY of "
        "these crosses its dashed line; the shaded columns are the volumes that were."
    )
    if stride > 1:
        cap += f" Decimated by {stride}x."
    plots.append(F.save_fig(fig, "denoising", "outlier_traces",
                            "Why each volume was kept or thrown out", cap))

    # ---- 2. carpet before / after
    if a_img is not None:
        plt, fig = F.new_fig(9.0, 6.4)
        ax_b, ax_a = fig.subplots(2, 1, squeeze=True)
        _carpet_panel(ax_b, fig, b_img, mask_img, tr, "before denoising")
        after_mask = mask_img
        if tuple(a_img.shape[:3]) != tuple(mask.shape):
            after_mask = None
        _carpet_panel(ax_a, fig, a_img, after_mask, tr, "after denoising")
        # plot_carpet's x axis is in VOLUME INDICES; only its tick *labels* are
        # rendered in seconds (nilearn sets xticks on the index and then
        # relabels them t_r * index). Shading in seconds would therefore mark
        # the wrong columns — a picture that lies about which frame went.
        # Only the "before" panel is shaded: after censoring the "after" panel
        # no longer has those columns at all, which is exactly the point.
        for t in flagged_idx[:300]:
            ax_b.axvspan(t - 0.5, t + 0.5, color="#ef4444", alpha=0.22)
        fig.tight_layout()
        plots.append(F.save_fig(
            fig, "denoising", "carpet_before_after", "Carpet plot, before and after",
            "Each row is a voxel, each column a volume. Vertical stripes are moments "
            "when the whole brain changed at once — that is what motion looks like. "
            "After denoising the stripes at the removed volumes are gone and the "
            "background drift is flatter."
            + (" The 'after' panel is shorter because censored volumes really were "
               "removed from the file." if policy == "censor" and len(flagged_idx) else ""),
        ))

    # ---- 3. power spectrum, the proof the band-pass did what it says
    Yb = b_data[mask].T.astype(np.float64)
    Yb = Yb - Yb.mean(axis=0, keepdims=True)
    freqs = np.fft.rfftfreq(Yb.shape[0], d=tr)
    p_before = (np.abs(np.fft.rfft(Yb, axis=0)) ** 2).mean(axis=1)
    plt, fig = F.new_fig(9.0, 4.4)
    ax = fig.add_subplot(111)
    ax.semilogy(freqs[1:], p_before[1:], lw=1.3, color=F.ACCENT, label="before")
    if a_data is not None and a_data.ndim == 4 and tuple(a_data.shape[:3]) == tuple(mask.shape):
        Ya = a_data[mask].T.astype(np.float64)
        Ya = Ya - Ya.mean(axis=0, keepdims=True)
        fa = np.fft.rfftfreq(Ya.shape[0], d=tr)
        p_after = (np.abs(np.fft.rfft(Ya, axis=0)) ** 2).mean(axis=1)
        ax.semilogy(fa[1:], p_after[1:], lw=1.3, color=F.ACCENT3, label="after")
    if band and band[0] and band[1]:
        ax.axvspan(float(band[0]), float(band[1]), color=F.ACCENT2, alpha=0.15,
                   label=f"kept band {band[0]:g}–{band[1]:g} Hz")
    ax.set_xlabel("frequency (Hz)")
    ax.set_ylabel("mean power over brain voxels")
    ax.grid(True, alpha=0.3)
    ax.legend(fontsize=8, facecolor=F.FACE_COLOR, edgecolor=F.GRID_COLOR,
              labelcolor=F.TEXT_COLOR)
    fig.tight_layout()
    plots.append(F.save_fig(
        fig, "denoising", "power_spectrum", "Power spectrum, before and after",
        "The band-pass keeps only the slow fluctuations that resting-state "
        "connectivity is built on. Everything left of the shaded band is scanner "
        f"drift; everything right of it is mostly breathing and heartbeat — at TR "
        f"{tr:g} s they are aliased and cannot be separated properly, which is why "
        "they are discarded rather than modelled.",
    ))

    # ---- 4. FC distribution (Morfini et al., 2023, CONN QC): correlations
    # between random pairs of in-brain voxels, before vs after. Residual global
    # noise pushes the whole histogram to the right; over-denoising (e.g. GSR)
    # centres it below zero.
    fc = {}
    rng = np.random.default_rng(0)
    vox = np.flatnonzero(mask.ravel())
    if vox.size > 50:
        pick = rng.choice(vox, size=min(1000, vox.size), replace=False)
        iu = np.triu_indices(len(pick), k=1)

        def _pair_r(data4):
            Y = data4.reshape(-1, data4.shape[3])[pick].T.astype(np.float64)
            Y = Y - Y.mean(0)
            sd = Y.std(0)
            keep = sd > 0
            Y = Y[:, keep] / sd[keep]
            C = (Y.T @ Y) / Y.shape[0]
            k = np.triu_indices(C.shape[0], k=1)
            return C[k]

        r_b = _pair_r(b_data)
        fc.update(fc_mean_before=round(float(r_b.mean()), 4),
                  fc_sd_before=round(float(r_b.std()), 4))
        r_a = None
        if a_data is not None and a_data.ndim == 4 and tuple(a_data.shape[:3]) == tuple(mask.shape):
            r_a = _pair_r(a_data)
            fc.update(fc_mean_after=round(float(r_a.mean()), 4),
                      fc_sd_after=round(float(r_a.std()), 4))
        plt, fig = F.new_fig(9.0, 4.0)
        ax = fig.add_subplot(111)
        bins = np.linspace(-1, 1, 81)
        ax.hist(r_b, bins=bins, color=F.ACCENT, alpha=0.55, density=True,
                label=f"before (mean r = {r_b.mean():.2f})")
        if r_a is not None:
            ax.hist(r_a, bins=bins, color=F.ACCENT3, alpha=0.55, density=True,
                    label=f"after (mean r = {r_a.mean():.2f})")
        ax.axvline(0, color=F.TEXT_COLOR, lw=0.8, alpha=0.6)
        ax.set_xlabel("Pearson r between two random in-brain voxels")
        ax.set_ylabel("density")
        ax.grid(True, alpha=0.3)
        ax.legend(fontsize=8, facecolor=F.FACE_COLOR, edgecolor=F.GRID_COLOR,
                  labelcolor=F.TEXT_COLOR)
        fig.tight_layout()
        plots.append(F.save_fig(
            fig, "denoising", "fc_distribution", "Connectivity distribution, before and after",
            "Correlations between ~500 000 random voxel pairs. Before denoising, shared "
            "noise (motion, drift, breathing) makes almost every pair correlate, so the "
            "histogram sits to the right. After good denoising it is centred near zero "
            "and narrower; a centre clearly below zero warns of over-denoising "
            "(Morfini et al., 2023).",
        ))

    # ---- metrics
    fd_ok = bool(det.get("fd_available"))
    metrics = {
        "n_volumes": n_t,
        "n_flagged": int(len(flagged_idx)),
        "pct_flagged": round(100.0 * len(flagged_idx) / n_t, 2) if n_t else 0.0,
        "mean_fd_mm": round(float(np.mean(det["fd_mm"])), 4) if fd_ok else None,
        "max_fd_mm": round(float(np.max(det["fd_mm"])), 4) if fd_ok else None,
        "max_std_dvars": round(float(np.max(det["std_dvars"])), 3),
        "policy": policy,
        "tr_s": tr,
    }
    for key in ("n_volumes_out", "band_hz", "tr_source", "variance_reduction_pct",
                "dof_lost", "tsnr_before", "tsnr_after", "n_confound_columns",
                "tdof_remaining", "clean_minutes", "band_fraction"):
        if key in run_metrics:
            metrics[key] = run_metrics[key]
    metrics.update(fc)
    if recomputed:
        metrics["source"] = "recomputed_by_qc"

    # ---- interpretation: a template over the numbers above
    band_txt = (f"Band-pass {band[0]:g}–{band[1]:g} Hz at TR {tr:g} s "
                f"(Nyquist {0.5 / tr:.3f} Hz)." if band and band[0] and band[1]
                else "No band-pass filter was applied.")
    if len(flagged_idx):
        worst = int(flagged_idx[int(np.argmax(np.asarray(det['std_dvars'])[flagged_idx]))])
        removal = {
            "censor": f"They were removed, leaving {metrics.get('n_volumes_out', n_t - len(flagged_idx))} volumes.",
            "spike_regress": "Each got its own regressor, so the run keeps its length "
                             "and those frames contribute nothing.",
            "flag": "Nothing was removed — you chose 'flag only', so the artefacts are "
                    "still in the data.",
        }.get(policy, "They were flagged.")
        outlier_txt = (
            f"{len(flagged_idx)} of {n_t} volumes ({metrics['pct_flagged']:.1f}%) crossed "
            f"a threshold, the worst at volume {worst} (std-DVARS "
            f"{float(np.asarray(det['std_dvars'])[worst]):.2f}). {removal}"
        )
    else:
        outlier_txt = (
            f"No volume crossed a threshold: std-DVARS peaked at "
            f"{metrics['max_std_dvars']:.2f} against a limit of "
            f"{det['thresholds'].get('std_dvars') or 1.5:g}. Nothing needed scrubbing."
        )
    fd_txt = (f" Mean framewise displacement {metrics['mean_fd_mm']:.2f} mm, peaking at "
              f"{metrics['max_fd_mm']:.2f} mm." if fd_ok else
              " No realignment parameters were available, so framewise displacement "
              "was not part of this check.")
    var_txt = ""
    if "variance_reduction_pct" in metrics:
        var_txt = (f" Temporal variance inside the brain fell by "
                   f"{float(metrics['variance_reduction_pct']):.1f}%.")
    interpretation = band_txt + " " + outlier_txt + fd_txt + var_txt

    code = (
        "import numpy as np, nibabel as nib\n"
        "from nilearn.masking import apply_mask, compute_epi_mask\n"
        f"img  = nib.load({before!r})\n"
        "mask = compute_epi_mask(img)\n"
        "Y    = apply_mask(img, mask)                     # (n_volumes, n_voxels)\n"
        "dv        = np.concatenate([[0.0], np.sqrt((np.diff(Y, axis=0) ** 2).mean(axis=1))])\n"
        "std_dvars = dv / np.median(dv[1:])               # 1.0 = a typical frame change\n"
        "gs   = Y.mean(axis=1)\n"
        "mad  = 1.4826 * np.median(np.abs(gs - np.median(gs)))\n"
        "gs_z = (gs - np.median(gs)) / mad\n"
        f"print('flagged volumes:', np.where(std_dvars > "
        f"{det['thresholds'].get('std_dvars') or 1.5!r})[0])\n"
        "import matplotlib.pyplot as plt\n"
        f"freqs = np.fft.rfftfreq(Y.shape[0], d={tr!r})\n"
        "power = (np.abs(np.fft.rfft(Y - Y.mean(0), axis=0)) ** 2).mean(axis=1)\n"
        "plt.semilogy(freqs[1:], power[1:]); plt.xlabel('Hz')\n"
        "from nilearn.plotting import plot_carpet\n"
        f"plot_carpet(img, mask_img=mask, t_r={tr!r})\n"
    )
    if want:
        by_name = {pl.get("name"): pl for pl in plots}
        plots = [by_name[n] for n in want if n in by_name]
        if stage == "confounds":
            interpretation = (var_txt.strip() + " " + (
                f"Mean voxel-to-voxel correlation went from {fc.get('fc_mean_before', 0):.2f} "
                f"to {fc.get('fc_mean_after', 0):.2f} — shared noise makes every pair "
                "correlate, so this should move towards zero." if "fc_mean_after" in fc else
                "")).strip()
        elif stage == "bandpass":
            interpretation = band_txt + var_txt
        else:
            interpretation = outlier_txt + fd_txt
    return {
        "plots": plots,
        "metrics": metrics,
        "interpretation": interpretation,
        "code": code,
        "package": packages("nilearn", "nibabel", "numpy", "matplotlib"),
        "references": [
            "Power et al. 2012, NeuroImage 59:2142",
            "Power et al. 2014, NeuroImage 84:320",
            "Lindquist et al. 2018, Human Brain Mapping 40:2358",
            "Morfini et al. 2023, NeuroImage (CONN QC: FC distributions)",
            "Pruim et al. 2015 / Parkes et al. 2018 (temporal degrees of freedom)",
        ],
    }
