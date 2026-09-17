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
    params_to_matrix,
    resample_rigid,
    warp_to_fixed,
    world_transform,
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
    sigma = float(parameters.get("smoothing_sigma_vox", 1.0))
    n_iter = int(parameters.get("max_iterations", 10))
    order = int(parameters.get("interpolation_order", 3))
    mask_pct = float(parameters.get("mask_percentile", 25))

    if ref_type == "first":
        ref = data[:, :, :, 0].astype(np.float64)
    elif ref_type == "middle":
        ref = data[:, :, :, n_vols // 2].astype(np.float64)
    else:
        ref = data.mean(axis=3).astype(np.float64)

    ref_s = ndimage.gaussian_filter(ref, sigma) if sigma > 0 else ref
    positive = ref_s[ref_s > 0]
    if positive.size < 100:
        raise StepNotApplicableError(
            "motion_correction",
            "The reference volume has almost no signal; realignment would be "
            "estimating motion from noise.",
        )
    mask = ref_s > np.percentile(positive, mask_pct)
    if int(mask.sum()) < 100:
        raise StepNotApplicableError(
            "motion_correction",
            "Fewer than 100 voxels survive the reference mask; there is not enough "
            "structure to estimate head motion from.",
        )

    center_vox = (np.array(data.shape[:3], dtype=np.float64) - 1.0) / 2.0
    design = build_design(ref_s, affine, mask, center_vox)

    params = np.zeros((n_vols, 6))
    for t in range(n_vols):
        vol = data[:, :, :, t].astype(np.float64)
        vol_s = ndimage.gaussian_filter(vol, sigma) if sigma > 0 else vol
        params[t] = estimate_rigid6(ref_s, vol_s, affine, mask, center_vox, design, n_iter=n_iter)
        if t % 10 == 0 or t == n_vols - 1:
            progress(0.05 + 0.65 * (t + 1) / n_vols,
                     f"Realigning volume {t + 1}/{n_vols}")

    corrected = np.empty_like(data)
    for t in range(n_vols):
        corrected[:, :, :, t] = resample_rigid(
            data[:, :, :, t].astype(np.float64), affine, params[t], center_vox, order=order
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

def _downsample(img, mm=4.0):
    from nilearn.image import resample_img

    zooms = np.abs(np.asarray(img.header.get_zooms()[:3], dtype=float))
    if np.all(zooms >= mm - 1e-6):
        return img
    target = np.eye(4)
    target[:3, :3] = np.diag([mm, mm, mm]) * np.sign(np.diag(img.affine)[:3])
    target[:3, 3] = img.affine[:3, 3]
    return resample_img(img, target_affine=target, interpolation="linear",
                        force_resample=True, copy_header=True)


def _mean_3d(img):
    """Reduce a 4D image to its mean volume; pass a 3D image through."""
    data = np.asarray(img.dataobj, dtype=np.float32)
    if data.ndim == 4:
        return nib.Nifti1Image(data.mean(axis=3), img.affine)
    return nib.Nifti1Image(data, img.affine)


def _estimate_affine(fixed_img, moving_img, dof_stages, bins=32, sigma=1.0,
                     progress=None, progress_span=(0.05, 0.9)):
    """Powell optimisation of -NMI over ``dof_stages`` (e.g. [6] or [6, 9, 12])."""
    from scipy.optimize import minimize

    fixed = np.asarray(fixed_img.dataobj, dtype=np.float64)
    aff_fix = np.asarray(fixed_img.affine, dtype=np.float64)
    moving = np.asarray(moving_img.dataobj, dtype=np.float64)
    aff_move = np.asarray(moving_img.affine, dtype=np.float64)

    fixed_s = ndimage.gaussian_filter(fixed, sigma) if sigma > 0 else fixed
    positive = fixed_s[fixed_s > 0]
    fmask = fixed_s > np.percentile(positive, 20) if positive.size > 100 else fixed_s > 0

    center_vox = (np.array(fixed.shape, dtype=np.float64) - 1.0) / 2.0
    center_world = (aff_fix @ np.append(center_vox, 1.0))[:3]

    evals = {"n": 0}

    def cost_for(dof):
        def cost(p):
            evals["n"] += 1
            w = warp_to_fixed(moving, aff_move, fixed.shape, aff_fix, p, dof, center_world, order=1)
            w = ndimage.gaussian_filter(w, sigma) if sigma > 0 else w
            return -nmi(fixed_s, w, bins=bins, mask=fmask)
        return cost

    # Powell's default unit step is meaningless here: 1.0 is a sensible probe for
    # a translation in mm but an enormous one for a rotation in radians. Scaling
    # the initial directions per parameter type roughly halves the number of cost
    # evaluations and keeps the optimiser out of absurd rotations.
    scale = np.array([2.0, 2.0, 2.0, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02, 0.02])

    p = np.zeros(12)
    lo, hi = progress_span
    for i, dof in enumerate(dof_stages):
        res = minimize(cost_for(dof), p[:dof], method="Powell",
                       options={"xtol": 0.05, "ftol": 1e-4, "maxiter": 15,
                                "direc": np.diag(scale[:dof])})
        p[:dof] = res.x
        if progress:
            progress(lo + (hi - lo) * (i + 1) / len(dof_stages),
                     f"Estimating {dof}-parameter alignment")

    dof = dof_stages[-1]
    nmi_before = -cost_for(dof)(np.zeros(dof))
    nmi_after = -cost_for(dof)(p[:dof])
    if nmi_after < nmi_before:
        # The optimiser could not beat "no transform at all" (the images were
        # already aligned, or the cost surface is flat). Keep the identity
        # rather than degrade the data — and say so in the metrics.
        logger.info("Affine estimation did not improve NMI (%.5f -> %.5f); keeping identity",
                    nmi_before, nmi_after)
        p = np.zeros(12)
        nmi_after = nmi_before
    return p[:dof], dof, center_world, float(nmi_before), float(nmi_after), evals["n"]


def coregistration(img, parameters, output_dir, out_name, base_name, progress_cb=None):
    """Rigid-6 mutual-information alignment of this image onto a second image."""
    progress = progress_cb or _noop_progress
    from pathlib import Path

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

    bins = int(parameters.get("bins", 32))
    sigma = float(parameters.get("smoothing_sigma_vox", 1.0))
    # Default False, like SPM: coregistration only needs to update the header —
    # resampling every frame onto the reference grid is expensive and throws away
    # resolution for no gain. Set True to physically reslice.
    resample_output = bool(parameters.get("resample_output", False))

    fixed_3d = _mean_3d(fixed_img)
    moving_3d = _mean_3d(img)
    progress(0.05, "Preparing images for coregistration")

    p, dof, center_world, nmi_before, nmi_after, n_evals = _estimate_affine(
        _downsample(fixed_3d, 4.0), moving_3d, [6], bins=bins, sigma=sigma,
        progress=progress, progress_span=(0.05, 0.85),
    )

    data = np.asarray(img.dataobj, dtype=np.float32)
    aff_move = np.asarray(img.affine, dtype=np.float64)
    aff_fix = np.asarray(fixed_3d.affine, dtype=np.float64)
    fixed_shape = fixed_3d.shape

    if np.allclose(p, 0.0):
        raise StepNotApplicableError(
            "coregistration",
            f"The optimiser found no rigid transform that improves the match with "
            f"{fixed_label} — the two images are already aligned, so there is "
            "nothing to correct. Writing an unchanged copy would be a fake step.",
        )

    M = params_to_matrix(p, dof)
    T = np.eye(4); T[:3, 3] = center_world
    Ti = np.eye(4); Ti[:3, 3] = -center_world
    world_M = T @ M @ Ti

    if resample_output:
        if data.ndim == 4:
            out = np.empty(tuple(fixed_shape) + (data.shape[3],), dtype=np.float32)
            for t in range(data.shape[3]):
                out[..., t] = warp_to_fixed(
                    data[..., t].astype(np.float64), aff_move, fixed_shape, aff_fix,
                    p, dof, center_world, order=1,
                ).astype(np.float32)
                if t % 10 == 0:
                    progress(0.85 + 0.13 * (t + 1) / data.shape[3],
                             f"Resampling volume {t + 1}/{data.shape[3]}")
        else:
            out = warp_to_fixed(data.astype(np.float64), aff_move, fixed_shape, aff_fix,
                                p, dof, center_world, order=1).astype(np.float32)
        out_affine = aff_fix
        resampled_grid = True
    else:
        out = data
        out_affine = world_M @ aff_move
        resampled_grid = False

    resample_grid_flag = resampled_grid
    src_zooms = img.header.get_zooms()
    tr = float(src_zooms[3]) if len(src_zooms) > 3 and src_zooms[3] > 0 else None
    out_path = output_dir / out_name
    if resampled_grid:
        save_volume(out, out_affine, out_path, tr=tr)
    else:
        save_nifti(out, out_affine, img.header, out_path)

    xfm_path = output_dir / f"{base_name}_coreg_xfm.txt"
    np.savetxt(str(xfm_path), world_M, fmt="%.6f")

    gain = 100.0 * (nmi_after - nmi_before) / nmi_before if nmi_before > 0 else 0.0
    changed = None
    if not resample_grid_flag:
        changed = {
            "metric": "affine_change_l1",
            "value": float(np.abs(np.asarray(out_affine) - np.asarray(aff_move)).sum()),
            "identical": False,
        }

    return {
        "output_path": str(out_path),
        "changed": changed,
        "metrics": {
            "fixed_image": fixed_label,
            "dof": int(dof),
            "nmi_before": round(nmi_before, 5),
            "nmi_after": round(nmi_after, 5),
            "nmi_gain_pct": round(gain, 3),
            "translation_mm": [round(float(v), 3) for v in p[:3]],
            "rotation_deg": [round(float(np.degrees(v)), 3) for v in p[3:6]],
            "n_cost_evals": int(n_evals),
            "resampled_to_fixed_grid": resample_output,
        },
        "sidecars": [{"kind": "transform", "path": str(xfm_path)}],
        "note": (
            f"Aligned this image onto {fixed_label} with a 6-parameter rigid-body "
            "transform found by maximising mutual information. The 4x4 world matrix "
            f"was saved as {base_name}_coreg_xfm.txt."
        ),
        "limitations": [
            "Rigid 6-parameter coregistration corrects position and orientation only.",
            "It does not correct EPI distortion.",
            "It will fail if the two images are of different brains, or if one has its "
            "skull and the other does not — strip both first for the best result.",
            "By default only the image header is updated (like SPM), so the voxels are "
            "untouched and no resolution is lost; tick 'reslice' if you need the moving "
            "image physically resampled onto the reference grid.",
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


def normalization(img, parameters, output_dir, out_name, base_name, progress_cb=None):
    """Bring the image into MNI152 space.

    ``mode="reslice"`` only resamples onto the MNI grid (default for 4D fMRI —
    this is what preserves the time series). ``mode="affine"`` first estimates a
    staged 6 -> 9 -> 12 DOF affine to the template (default for structural).
    """
    from nilearn.image import resample_to_img

    progress = progress_cb or _noop_progress

    data = np.asarray(img.dataobj, dtype=np.float32)
    is_4d = data.ndim == 4
    n_in = int(data.shape[3]) if is_4d else 1

    mode = str(parameters.get("mode") or ("reslice" if is_4d else "affine"))
    if mode not in ("reslice", "affine"):
        raise StepNotApplicableError(
            "normalization", f"Unknown normalization mode '{mode}'; use 'reslice' or 'affine'."
        )

    res = parameters.get("target_resolution_mm")
    resolution = float(res) if res else (3.0 if is_4d else 2.0)

    tpl, grid = _template_grid(resolution)
    progress(0.1, f"Prepared the MNI152 {resolution:g} mm grid")

    src_zooms = img.header.get_zooms()
    tr = float(src_zooms[3]) if len(src_zooms) > 3 else None

    ref_src = data.mean(axis=3) if is_4d else data
    # Fair baseline: what the image looks like on the SAME output grid without
    # any transform (i.e. a pure reslice). Comparing the input on its own grid
    # against the output on the MNI grid would confound interpolation with
    # alignment.
    tpl_on_grid = np.asarray(
        resample_to_img(tpl, grid, interpolation="linear",
                        force_resample=True, copy_header=True).dataobj,
        dtype=np.float32,
    )
    baseline = np.asarray(
        resample_to_img(nib.Nifti1Image(ref_src, img.affine), grid,
                        interpolation="linear", force_resample=True,
                        copy_header=True).dataobj,
        dtype=np.float32,
    )
    corr_before = _corr(baseline, tpl_on_grid)
    nmi_before = nmi(baseline, tpl_on_grid, bins=32)

    xfm_path = None
    if mode == "affine":
        moving_3d = nib.Nifti1Image(ref_src, img.affine)
        p, dof, center_world, est_nmi_before, est_nmi_after, n_evals = _estimate_affine(
            _downsample(tpl, 4.0), moving_3d, [6, 9, 12],
            bins=32, sigma=1.0, progress=progress, progress_span=(0.1, 0.8),
        )
        aff_fix = np.asarray(grid.affine, dtype=np.float64)
        aff_move = np.asarray(img.affine, dtype=np.float64)
        shape = grid.shape[:3]
        if is_4d:
            out = np.empty(tuple(shape) + (n_in,), dtype=np.float32)
            for t in range(n_in):
                out[..., t] = warp_to_fixed(
                    data[..., t].astype(np.float64), aff_move, shape, aff_fix,
                    p, dof, center_world, order=1,
                ).astype(np.float32)
                if t % 10 == 0:
                    progress(0.8 + 0.15 * (t + 1) / n_in, f"Resampling volume {t + 1}/{n_in}")
        else:
            out = warp_to_fixed(data.astype(np.float64), aff_move, shape, aff_fix,
                                p, dof, center_world, order=1).astype(np.float32)
        out_affine = aff_fix
        M = params_to_matrix(p, dof)
        T = np.eye(4); T[:3, 3] = center_world
        Ti = np.eye(4); Ti[:3, 3] = -center_world
        xfm_path = output_dir / f"{base_name}_norm_xfm.txt"
        np.savetxt(str(xfm_path), T @ M @ Ti, fmt="%.6f")
    else:
        resampled = resample_to_img(img, grid, interpolation="linear",
                                    force_resample=True, copy_header=True)
        out = np.asarray(resampled.dataobj, dtype=np.float32)
        out_affine = np.asarray(resampled.affine, dtype=np.float64)
        n_evals = 0
        est_nmi_before = est_nmi_after = None
        progress(0.9, "Resampled onto the MNI grid")

    n_out = int(out.shape[3]) if out.ndim == 4 else 1
    if n_in != n_out:
        raise RuntimeError(
            f"normalization changed the number of timepoints ({n_in} -> {n_out}); "
            "refusing to write a volume that silently destroyed the time series."
        )

    out_path = output_dir / out_name
    save_volume(out, out_affine, out_path, tr=tr)

    ref_out = out.mean(axis=3) if out.ndim == 4 else out
    corr_after = _corr(ref_out, tpl_on_grid)
    nmi_after = nmi(ref_out, tpl_on_grid, bins=32)

    size_mb = round(out_path.stat().st_size / (1024 * 1024), 2)
    sidecars = []
    if xfm_path is not None:
        sidecars.append({"kind": "transform", "path": str(xfm_path)})

    progress(1.0, "Normalization complete")
    return {
        "output_path": str(out_path),
        "metrics": {
            "mode": mode,
            "template": "MNI152_2mm",
            "target_resolution_mm": resolution,
            "n_timepoints_in": n_in,
            "n_timepoints_out": n_out,
            "corr_with_template_before": round(corr_before, 4),
            "corr_with_template_after": round(corr_after, 4),
            "nmi_with_template_before": round(nmi_before, 5),
            "nmi_with_template_after": round(nmi_after, 5),
            "output_mb": size_mb,
            "n_cost_evals": int(n_evals),
            "estimation_nmi_before": round(est_nmi_before, 5) if est_nmi_before is not None else None,
            "estimation_nmi_after": round(est_nmi_after, 5) if est_nmi_after is not None else None,
        },
        "sidecars": sidecars,
        "note": (
            "Put the image into MNI152 standard space so atlas labels and results "
            "from different people line up. "
            + (
                "A 12-parameter affine transform was estimated against the template and "
                "then applied."
                if mode == "affine"
                else "The voxels were resampled onto the MNI grid without re-estimating a "
                     "transform (reslice mode), which keeps the full time series intact."
            )
        ),
        "limitations": [
            "Niarb normalises with a linear (at most 12-parameter affine) transform only.",
            "Real pipelines (SPM unified segmentation, FSL FNIRT, ANTs SyN) also warp the "
            "brain non-linearly, which is what makes small structures line up across "
            "people. Niarb cannot do that without shipping ANTs.",
            "Use these normalised images for atlas lookups and teaching, not for "
            "publication-grade group statistics.",
        ],
    }
