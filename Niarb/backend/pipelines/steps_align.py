"""
Alignment steps: realignment (motion correction), coregistration and spatial
normalization to MNI152.

All three share the world-space geometry helpers in ``pipelines._geometry``.
"""
from __future__ import annotations

import numpy as np
import nibabel as nib
from scipy import ndimage

from pipelines._base import StepNotApplicableError, logger, save_nifti, save_volume
from pipelines._geometry import (
    MOTION_TSV_COLUMNS,
    build_design,
    estimate_rigid6,
    framewise_displacement,
    nmi,
    realignment_mask,
    resample_rigid,
)

__all__ = ["motion_correction", "coregistration", "normalization"]


def _noop_progress(fraction: float, message: str) -> None:  # pragma: no cover
    return None


def _corr(a: np.ndarray, b: np.ndarray) -> float:
    a = np.asarray(a, dtype=np.float64).ravel()
    b = np.asarray(b, dtype=np.float64).ravel()
    keep = (a != 0) | (b != 0)
    if keep.sum() < 10:
        return 0.0
    a, b = a[keep], b[keep]
    if a.std() == 0 or b.std() == 0:
        return 0.0
    return float(np.corrcoef(a, b)[0, 1])


# ===== 2.5 motion correction = realign (+ the honest half of "unwarp") =====

def motion_correction(img, parameters, output_dir, out_name, base_name, progress_cb=None):
    """Rigid-6 realignment by inverse-compositional Gauss-Newton.

    Writes ``<base>_mc.nii.gz`` and the motion-parameter sidecar
    ``<base>_mc_motion.tsv`` that the FD quality check and the denoising
    outlier detector both read.
    """
    progress = progress_cb or _noop_progress

    data = np.asarray(img.dataobj, dtype=np.float32)
    if data.ndim != 4:
        raise StepNotApplicableError(
            "motion_correction",
            "Motion correction requires 4D time-series data; this image is "
            "3D structural and has no time dimension.",
        )
    n_vols = int(data.shape[3])
    if n_vols < 2:
        raise StepNotApplicableError(
            "motion_correction",
            "A single-volume series has nothing to realign to.",
        )

    affine = np.asarray(img.affine, dtype=np.float64)
    ref_type = str(parameters.get("reference_volume", "mean"))
    zooms = np.abs(np.asarray(img.header.get_zooms()[:3], dtype=np.float64))
    zooms[zooms <= 0] = 1.0
    # Smoothing before estimation, in mm (SPM realign: 5 mm FWHM ~ sigma 2 mm).
    sigma_mm = float(parameters.get("smoothing_sigma_mm", 2.0))
    sigma = sigma_mm / zooms if sigma_mm > 0 else 0
    n_iter = int(parameters.get("max_iterations", 30))
    order = int(parameters.get("interpolation_order", 3))

    def smooth(v):
        return ndimage.gaussian_filter(v, sigma, mode="nearest") if sigma_mm > 0 else v

    if ref_type == "first":
        ref = data[:, :, :, 0].astype(np.float64)
    elif ref_type == "middle":
        ref = data[:, :, :, n_vols // 2].astype(np.float64)
    else:
        ref = data.mean(axis=3).astype(np.float64)

    ref_s = smooth(ref)
    if (ref_s > 0).sum() < 100:
        raise StepNotApplicableError(
            "motion_correction",
            "The reference volume has almost no signal; realignment would be "
            "estimating motion from noise.",
        )
    mask = realignment_mask(ref_s)
    if int(mask.sum()) < 100:
        raise StepNotApplicableError(
            "motion_correction",
            "Fewer than 100 voxels survive the reference mask; there is not enough "
            "structure to estimate head motion from.",
        )

    center_vox = (np.array(data.shape[:3], dtype=np.float64) - 1.0) / 2.0
    design = build_design(ref_s, affine, mask, center_vox)
    ref_mean = float(ref_s[mask].mean())

    params = np.zeros((n_vols, 6))
    for t in range(n_vols):
        vol_s = smooth(data[:, :, :, t].astype(np.float64))
        # Global intensity drifts are not motion: match the volume's mean first.
        m = float(vol_s[mask].mean())
        if m > 0:
            vol_s *= ref_mean / m
        params[t] = estimate_rigid6(ref_s, vol_s, affine, mask, center_vox, design, n_iter=n_iter)
        if t % 10 == 0 or t == n_vols - 1:
            progress(0.05 + 0.65 * (t + 1) / n_vols,
                     f"Realigning volume {t + 1}/{n_vols}")

    corrected = np.empty_like(data)
    for t in range(n_vols):
        corrected[:, :, :, t] = resample_rigid(
            data[:, :, :, t].astype(np.float64), affine, params[t], center_vox, order=order,
            mode="nearest",
        ).astype(np.float32)
        if t % 10 == 0 or t == n_vols - 1:
            progress(0.70 + 0.28 * (t + 1) / n_vols,
                     f"Applying realignment to volume {t + 1}/{n_vols}")

    out_path = output_dir / out_name
    save_nifti(corrected, affine, img.header, out_path)

    motion_path = output_dir / f"{base_name}_mc_motion.tsv"
    with open(motion_path, "w") as fh:
        fh.write("\t".join(MOTION_TSV_COLUMNS) + "\n")
        for row in params:
            fh.write(
                "\t".join(
                    [f"{v:.4f}" for v in row[:3]] + [f"{v:.6f}" for v in row[3:]]
                )
                + "\n"
            )

    fd = framewise_displacement(params)
    deg = np.degrees(params[:, 3:])
    progress(1.0, "Realignment complete")

    return {
        "output_path": str(out_path),
        "metrics": {
            "n_volumes": n_vols,
            "reference_volume": ref_type,
            "mean_fd_mm": round(float(fd.mean()), 4),
            "max_fd_mm": round(float(fd.max()), 4),
            "n_vols_fd_gt_0p2": int((fd > 0.2).sum()),
            "n_vols_fd_gt_0p5": int((fd > 0.5).sum()),
            "max_translation_mm": round(float(np.abs(params[:, :3]).max()), 4),
            "max_rotation_deg": round(float(np.abs(deg).max()), 4),
            "mask_voxels": int(mask.sum()),
        },
        "sidecars": [{"kind": "motion_params", "path": str(motion_path)}],
        "note": (
            "Estimated six rigid-body parameters (3 translations in mm, 3 rotations in "
            "radians) for every volume and resampled each volume back onto the "
            "reference, so the brain stays still across the run. The parameters and "
            "the framewise displacement were saved next to the output as "
            f"{base_name}_mc_motion.tsv."
        ),
        "limitations": [
            "Niarb's \"realign & unwarp\" does the realign half only. True unwarping "
            "removes the movement-by-susceptibility interaction, and that needs a "
            "fieldmap (or a reverse-phase-encode pair) to know how the EPI is "
            "distorted. Without one, no tool — Niarb, SPM or FSL — can unwarp your "
            "data; SPM's Unwarp additionally estimates a movement-related distortion "
            "model that Niarb does not implement.",
            "What you get is 6-parameter rigid-body realignment plus the motion "
            "parameters and framewise displacement that let you judge how much motion "
            "there was.",
        ],
    }


# ===== 2.7 coregistration =====

def _euler_deg(R: np.ndarray) -> list[float]:
    """Rotation angles (x, y, z) in degrees for R = Rz @ Ry @ Rx (scale removed)."""
    U, _, Vt = np.linalg.svd(R)
    R = U @ Vt
    ry = float(np.arcsin(np.clip(-R[2, 0], -1.0, 1.0)))
    rx = float(np.arctan2(R[2, 1], R[2, 2]))
    rz = float(np.arctan2(R[1, 0], R[0, 0]))
    return [round(float(np.degrees(v)), 3) for v in (rx, ry, rz)]


def _centre_world(img) -> np.ndarray:
    c = (np.array(img.shape[:3], dtype=np.float64) - 1.0) / 2.0
    return (np.asarray(img.affine, dtype=np.float64) @ np.append(c, 1.0))[:3]


def coregistration(img, parameters, output_dir, out_name, base_name, progress_cb=None):
    """Rigid (6 DOF) mutual-information alignment of this image onto a reference.

    For the functional path: the mean of the realigned run is aligned to the
    participant's brain-extracted T1. By default only the header is rewritten
    (like SPM's "Coregister: Estimate"), so the voxels — and the time series —
    are untouched and the run now lives in the T1's world coordinates. That is
    what lets normalisation reuse the T1's transform to MNI.
    """
    from pathlib import Path

    from pipelines.register import affine_register, mean3d, resample_to_grid, save_xfm

    progress = progress_cb or _noop_progress
    fixed_path = str(parameters.get("fixed_path", "") or "").strip()
    if not fixed_path:
        raise StepNotApplicableError(
            "coregistration",
            "Coregistration needs a second image to align to — assign a structural "
            "scan in Setup and set it as the reference, or choose the MNI152 template.",
        )
    if fixed_path == "template":
        try:
            from atlas.offline_assets import load_mni152_template
        except ImportError:  # pragma: no cover
            from backend.atlas.offline_assets import load_mni152_template  # type: ignore
        fixed_img = load_mni152_template(resolution=2)
        fixed_label = "MNI152 2mm template"
    else:
        if not Path(fixed_path).exists():
            raise StepNotApplicableError(
                "coregistration",
                f"The reference image '{fixed_path}' does not exist, so there is "
                "nothing to align to.",
            )
        fixed_img = nib.load(fixed_path)
        fixed_label = Path(fixed_path).name

    dof = int(parameters.get("dof", 6))
    bins = int(parameters.get("bins", 32))
    resample_output = bool(parameters.get("resample_output", False))
    cost = str(parameters.get("cost", "nmi"))

    fixed_3d = mean3d(fixed_img)
    moving_3d = mean3d(img)
    fdat = np.asarray(fixed_3d.dataobj, dtype=np.float32)
    fmask = fdat > (np.percentile(fdat[fdat > 0], 5) if (fdat > 0).any() else 0)
    progress(0.05, "Preparing images for coregistration")

    # Fine level adapts to the moving voxel size: no point fitting at 2 mm on
    # 4 mm EPI voxels.
    mv = float(np.abs(np.asarray(moving_3d.header.get_zooms()[:3])).max())
    fine = max(2.0, min(4.0, round(mv)))
    levels = (8.0, 4.0) if fine >= 4.0 else (8.0, 4.0, fine)
    same_subject = fixed_path != "template"
    # Two starting points, keep the better fit: the scanner's own header
    # positions (right for most same-session data) and a centre-of-mass guess
    # with a coarse search (right when the headers disagree — older datasets
    # often put the T1 and the run tens of millimetres apart).
    common = dict(fixed_mask=fmask, dof=dof, cost=cost, levels=levels, bins=bins)
    regs = []
    if same_subject:
        regs.append(affine_register(moving_3d, fixed_3d, init_forward=np.eye(4), search=False,
                                    progress=lambda f, m: progress(0.05 + 0.25 * f, m), **common))
    regs.append(affine_register(moving_3d, fixed_3d, init_forward=None, search=True,
                                progress=lambda f, m: progress(0.3 + 0.25 * f, m), **common))
    reg = max(regs, key=lambda r: r.similarity_after)
    forward = reg.forward
    method = "nmi"
    bbr = None
    bbr_note = None
    wm_path = str(parameters.get("wm_seg_path", "") or "")
    if same_subject and wm_path and Path(wm_path).exists() and dof == 6:
        from pipelines.register import bbr_cost_at, bbr_register

        progress(0.6, "Refining on the grey/white boundary (BBR)")
        wm_img = nib.load(wm_path)
        cand = bbr_register(moving_3d, wm_img, init_forward=forward)
        # BBR refines; it must not relocate the brain. A large jump means the
        # boundary cost found a wrong local fit (strong distortion, poor WM map).
        c = _centre_world(moving_3d)
        probes = np.array([c + d for d in ([0, 0, 0], [50, 0, 0], [-50, 0, 0], [0, 50, 0],
                                            [0, -50, 0], [0, 0, 50], [0, 0, -50])], dtype=float)
        ph = np.c_[probes, np.ones(len(probes))].T
        jump = float(np.linalg.norm((cand.forward @ ph - forward @ ph)[:3], axis=0).mean())
        if jump <= 6.0 and cand.cost_after < cand.cost_start:
            bbr = cand
            # the cost at the scanner's own positions, for the report
            bbr.cost_start = bbr_cost_at(moving_3d, wm_img, np.eye(4))
            forward = bbr.forward
            method = "bbr"
        else:
            bbr_note = (f"Boundary-based refinement was not used: it moved the run {jump:.1f} mm "
                        "away from the mutual-information fit, which points at a wrong local "
                        "optimum rather than a refinement.")
        progress(0.85, "Boundary alignment done")
    if np.abs(forward - np.eye(4)).max() < 1e-3:
        raise StepNotApplicableError(
            "coregistration",
            f"The optimiser found no rigid transform that improves the match with "
            f"{fixed_label} — the two images are already aligned, so there is "
            "nothing to correct. Writing an unchanged copy would be a fake step.",
        )

    data = np.asarray(img.dataobj, dtype=np.float32)
    aff_move = np.asarray(img.affine, dtype=np.float64)
    src_zooms = img.header.get_zooms()
    tr = float(src_zooms[3]) if len(src_zooms) > 3 and src_zooms[3] > 0 else None
    out_path = output_dir / out_name
    changed = None
    if resample_output:
        pull = np.linalg.inv(forward)
        shape = fixed_3d.shape[:3]
        if data.ndim == 4:
            out = np.empty(tuple(shape) + (data.shape[3],), dtype=np.float32)
            for t in range(data.shape[3]):
                out[..., t] = resample_to_grid(data[..., t], aff_move, shape,
                                               fixed_3d.affine, pullback=pull)
                if t % 10 == 0:
                    progress(0.85 + 0.13 * (t + 1) / data.shape[3],
                             f"Resampling volume {t + 1}/{data.shape[3]}")
        else:
            out = resample_to_grid(data, aff_move, shape, fixed_3d.affine, pullback=pull)
        save_volume(out, fixed_3d.affine, out_path, tr=tr)
    else:
        out_affine = forward @ aff_move
        save_nifti(data, out_affine, img.header, out_path)
        changed = {
            "metric": "affine_change_l1",
            "value": float(np.abs(out_affine - aff_move).sum()),
            "identical": False,
        }

    xfm_path = output_dir / f"{base_name}_coreg_xfm.txt"
    save_xfm(xfm_path, forward, moving=str(img.get_filename() or base_name), fixed=fixed_label,
             note="Rigid coregistration (moving -> reference world).")

    c = _centre_world(moving_3d)
    translation = (forward @ np.append(c, 1.0))[:3] - c
    nmi_before, nmi_after = reg.similarity_start, reg.similarity_after
    gain = 100.0 * (nmi_after - nmi_before) / nmi_before if nmi_before > 0 else 0.0
    progress(1.0, "Coregistration complete")
    return {
        "output_path": str(out_path),
        "changed": changed,
        "metrics": {
            "fixed_image": fixed_label,
            "dof": int(dof),
            "cost_function": reg.cost,
            "nmi_before": round(float(nmi_before), 5),
            "nmi_after": round(float(nmi_after), 5),
            "nmi_gain_pct": round(float(gain), 3),
            "translation_mm": [round(float(v), 3) for v in translation],
            "rotation_deg": _euler_deg(forward[:3, :3]),
            "n_cost_evals": int(reg.n_evals) + (bbr.n_evals if bbr else 0),
            "pyramid_mm": list(reg.levels),
            "resampled_to_fixed_grid": resample_output,
            "coreg_method": method,
            **({"bbr_cost_before": round(bbr.cost_start, 4),
                "bbr_cost_after": round(bbr.cost_after, 4),
                "bbr_points": bbr.n_points} if bbr else {}),
        },
        "sidecars": [{"kind": "transform", "path": str(xfm_path)}],
        "note": (
            f"Aligned this image onto {fixed_label} with a {dof}-parameter rigid-body "
            + ("transform: a mutual-information fit, refined so the grey/white boundary of "
               "the run sits on the T1's white-matter surface (boundary-based registration, "
               "as FSL epi_reg and fMRIPrep do). " if bbr else
               "transform found by maximising normalised mutual information (a measure that "
               "works across contrasts). ")
            + ("The voxels were resampled onto the reference grid. " if resample_output else
               "Only the header was updated, so no voxel was interpolated and the time "
               "series is untouched. ")
            + f"The 4x4 world matrix was saved as {base_name}_coreg_xfm.txt."
            + (f" {bbr_note}" if bbr_note else "")
        ),
        "limitations": [
            "Rigid 6-parameter coregistration corrects position and orientation only.",
            "It does not correct EPI distortion (that needs a fieldmap).",
            "It will fail if the two images are of different brains; strip the T1 first "
            "so the skull does not compete with the brain for the fit.",
        ],
    }


# ===== 2.8 normalization =====

def _template_grid(resolution_mm: float):
    from nilearn.image import resample_img
    try:
        from atlas.offline_assets import load_mni152_template
    except ImportError:  # pragma: no cover
        from backend.atlas.offline_assets import load_mni152_template  # type: ignore

    tpl = load_mni152_template(resolution=2)
    zooms = np.abs(np.asarray(tpl.header.get_zooms()[:3], dtype=float))
    if np.allclose(zooms, resolution_mm, atol=1e-3):
        return tpl, tpl
    target = np.eye(4)
    target[:3, :3] = np.diag(
        [resolution_mm, resolution_mm, resolution_mm]
    ) * np.sign(np.diag(tpl.affine)[:3])
    target[:3, 3] = tpl.affine[:3, 3]
    grid = resample_img(tpl, target_affine=target, interpolation="linear",
                        force_resample=True, copy_header=True)
    return tpl, grid


def _brain_of(vol: np.ndarray) -> np.ndarray:
    pos = vol[vol > 0]
    if pos.size == 0:
        return vol > 0
    return vol > 0.2 * float(np.percentile(pos, 98))


def _template_metrics(vol: np.ndarray, grid, tpl) -> dict:
    """Correlation, NMI and mask overlap with the MNI152 brain on ``grid``."""
    from nilearn.image import resample_to_img

    t = np.asarray(resample_to_img(tpl, grid, interpolation="linear",
                                   force_resample=True, copy_header=True).dataobj,
                   dtype=np.float32)
    tmask = t > 0
    brain = _brain_of(vol)
    return {
        "corr": _corr(vol * tmask, t),
        "nmi": float(nmi(vol, t, bins=32)),
        "dice": float(2 * (brain & tmask).sum() / max(brain.sum() + tmask.sum(), 1)),
    }


def _find_sidecar(img, parameters, key, suffix):
    from pathlib import Path

    explicit = parameters.get(key)
    if explicit and Path(str(explicit)).exists():
        return str(explicit)
    fn = img.get_filename()
    if not fn:
        return None
    from pipelines.denoising import _sidecar, base_name_of

    return _sidecar(Path(fn).parent, base_name_of(fn), suffix)


def normalization(img, parameters, output_dir, out_name, base_name, progress_cb=None):
    """Bring the image into MNI152 space.

    Modes:
      * ``affine``    — estimate a 12-parameter affine to the MNI152 brain
                        (default for a 3D T1; starts from brain extraction's
                        head-to-MNI fit when it exists) and apply it.
      * ``transform`` — apply an existing forward transform (``transform_path``)
                        without estimating anything: the functional path reuses
                        the T1's transform on a run that coregistration already
                        placed in the T1's world (default for 4D when given).
      * ``reslice``   — resample onto the MNI grid only; correct only when the
                        header is already in MNI space (legacy default for 4D).
    """
    from pathlib import Path

    from pipelines.register import affine_register, load_xfm, resample_to_grid, save_xfm

    progress = progress_cb or _noop_progress
    data = np.asarray(img.dataobj, dtype=np.float32)
    is_4d = data.ndim == 4
    n_in = int(data.shape[3]) if is_4d else 1
    transform_path = parameters.get("transform_path")

    mode = str(parameters.get("mode") or
               ("transform" if transform_path else ("reslice" if is_4d else "affine")))
    if mode not in ("reslice", "affine", "transform"):
        raise StepNotApplicableError(
            "normalization",
            f"Unknown normalization mode '{mode}'; use 'affine', 'transform' or 'reslice'.",
        )
    if mode == "transform" and not (transform_path and Path(str(transform_path)).exists()):
        raise StepNotApplicableError(
            "normalization",
            "This mode reuses the T1-to-MNI transform, but no transform file was given. "
            "Normalise the T1 first (structural path), or pick 'affine'.",
        )

    res = parameters.get("target_resolution_mm")
    resolution = float(res) if res else (3.0 if is_4d else 2.0)
    tpl, grid = _template_grid(resolution)
    shape = grid.shape[:3]
    aff_grid = np.asarray(grid.affine, dtype=np.float64)
    aff_in = np.asarray(img.affine, dtype=np.float64)
    progress(0.05, f"Prepared the MNI152 {resolution:g} mm grid")

    src_zooms = img.header.get_zooms()
    tr = float(src_zooms[3]) if len(src_zooms) > 3 else None
    ref_src = data.mean(axis=3) if is_4d else data

    # Fair baseline: the input on the SAME output grid with no transform.
    baseline = resample_to_grid(ref_src, aff_in, shape, aff_grid)
    before = _template_metrics(baseline, grid, tpl)

    forward = None
    reg = None
    init_path = None
    if mode == "affine":
        init_path = _find_sidecar(img, parameters, "init_transform_path", "_bet_xfm.txt")
        init = load_xfm(init_path) if init_path else None
        tpl_mask = np.asarray(tpl.dataobj, dtype=np.float32) > 0
        reg = affine_register(
            nib.Nifti1Image(ref_src, aff_in), tpl, fixed_mask=tpl_mask, dof=12, cost="corr",
            levels=(4.0, 2.0) if init is not None else (8.0, 4.0, 2.0),
            init_forward=init, progress=lambda f, m: progress(0.05 + 0.7 * f, m),
        )
        forward = reg.forward
    elif mode == "transform":
        forward = load_xfm(transform_path)

    pull = None if forward is None else np.linalg.inv(forward)
    if is_4d:
        out = np.empty(tuple(shape) + (n_in,), dtype=np.float32)
        for t in range(n_in):
            out[..., t] = resample_to_grid(data[..., t], aff_in, shape, aff_grid, pullback=pull)
            if t % 10 == 0 or t == n_in - 1:
                progress(0.78 + 0.18 * (t + 1) / n_in, f"Resampling volume {t + 1}/{n_in}")
    else:
        out = resample_to_grid(data, aff_in, shape, aff_grid, pullback=pull)

    n_out = int(out.shape[3]) if out.ndim == 4 else 1
    if n_in != n_out:
        raise RuntimeError(
            f"normalization changed the number of timepoints ({n_in} -> {n_out}); "
            "refusing to write a volume that silently destroyed the time series."
        )
    out_path = output_dir / out_name
    save_volume(out, aff_grid, out_path, tr=tr)

    ref_out = out.mean(axis=3) if out.ndim == 4 else out
    after = _template_metrics(ref_out, grid, tpl)

    sidecars = []
    if forward is not None and mode == "affine":
        xfm_path = output_dir / f"{base_name}_norm_xfm.txt"
        save_xfm(xfm_path, forward, moving=str(img.get_filename() or base_name),
                 fixed="MNI152 2mm brain template",
                 note="12-parameter affine, subject world -> MNI world.")
        sidecars.append({"kind": "transform", "path": str(xfm_path)})

    # Carry the structural path's mask and tissue maps into MNI space with the
    # same transform, so the functional path can take its WM/CSF signals there.
    carried = {}
    if forward is not None and not is_4d:
        mask_src = _find_sidecar(img, parameters, "mask_path", "_mask.nii.gz")
        if mask_src:
            m = np.asarray(nib.load(mask_src).dataobj, dtype=np.float32)
            m_img = nib.load(mask_src)
            if m.shape[:3] == data.shape[:3]:
                mm = resample_to_grid(m, m_img.affine, shape, aff_grid, pullback=pull) > 0.5
                p_ = output_dir / f"{base_name}_norm_mask.nii.gz"
                mi = nib.Nifti1Image(mm.astype(np.uint8), aff_grid)
                mi.set_data_dtype(np.uint8)
                nib.save(mi, str(p_))
                sidecars.append({"kind": "brain_mask_mni", "path": str(p_)})
                carried["mask"] = str(p_)
        for tissue in ("gm", "wm", "csf"):
            src = _find_sidecar(img, (parameters.get("seg_paths") or {}),
                                tissue, f"_seg_{tissue}.nii.gz")
            if not src:
                continue
            s_img = nib.load(src)
            sd = np.asarray(s_img.dataobj, dtype=np.float32)
            if sd.shape[:3] != data.shape[:3]:
                continue
            w = np.clip(resample_to_grid(sd, s_img.affine, shape, aff_grid, pullback=pull), 0, 1)
            p_ = output_dir / f"{base_name}_norm_seg_{tissue}.nii.gz"
            nib.save(nib.Nifti1Image(w.astype(np.float32), aff_grid), str(p_))
            sidecars.append({"kind": "tissue_prob_mni", "path": str(p_), "tissue": tissue})
            carried[tissue] = str(p_)

    size_mb = round(out_path.stat().st_size / (1024 * 1024), 2)
    progress(1.0, "Normalization complete")
    how = {
        "affine": ("A 12-parameter affine transform to the MNI152 brain was estimated "
                   + ("starting from brain extraction's head-to-MNI fit " if init_path else "")
                   + "and applied in one interpolation."),
        "transform": ("No new transform was estimated: the T1-to-MNI transform from the "
                      "structural path was applied to this run, which coregistration had "
                      "already placed on the participant's anatomy."),
        "reslice": ("The voxels were resampled onto the MNI grid without estimating a "
                    "transform. This is only correct if the header was already in MNI space."),
    }[mode]
    metrics = {
        "mode": mode,
        "template": "MNI152_2mm",
        "target_resolution_mm": resolution,
        "n_timepoints_in": n_in,
        "n_timepoints_out": n_out,
        "corr_with_template_before": round(before["corr"], 4),
        "corr_with_template_after": round(after["corr"], 4),
        "nmi_with_template_before": round(before["nmi"], 5),
        "nmi_with_template_after": round(after["nmi"], 5),
        "dice_with_mni_mask_before": round(before["dice"], 4),
        "dice_with_mni_mask_after": round(after["dice"], 4),
        "output_mb": size_mb,
    }
    if reg is not None:
        metrics["n_cost_evals"] = int(reg.n_evals)
        metrics["fit_similarity_r"] = round(reg.similarity_after, 4)
    if transform_path and mode == "transform":
        metrics["transform_reused"] = Path(str(transform_path)).name
    if carried:
        metrics["carried_to_mni"] = sorted(carried)
    return {
        "output_path": str(out_path),
        "metrics": metrics,
        "sidecars": sidecars,
        "note": ("Put the image into MNI152 standard space so atlas labels and published "
                 "coordinates land in the right place. " + how),
        "limitations": [
            "Niarb normalises with a linear (at most 12-parameter affine) transform only.",
            "Production pipelines (SPM unified segmentation, FSL FNIRT, ANTs SyN) add a "
            "non-linear stage that lines up individual sulci. Niarb cannot do that without "
            "shipping ANTs, so expect the outline and ventricles to match, not every gyrus.",
            "Good for atlas lookups, seed placement and teaching; say 'affine normalisation' "
            "in your methods.",
        ],
    }
