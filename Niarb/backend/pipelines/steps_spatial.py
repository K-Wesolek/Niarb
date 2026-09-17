"""
Spatial preprocessing steps: bias-field correction, brain extraction,
spatial smoothing and tissue segmentation.

Every function returns the extended step contract described in
docs/repolish/SPEC-PREPROCESSING.md §2.0:
``{output_path, metrics, sidecars, note, limitations}``. The dispatcher adds
``changed`` on top by comparing the input and output volumes.
"""
from __future__ import annotations

import numpy as np
import nibabel as nib

from pipelines._base import (
    StepNotApplicableError,
    brain_mask_for,
    logger,
    save_nifti,
)

__all__ = [
    "bias_field_correction",
    "brain_extraction",
    "spatial_smoothing",
    "tissue_segmentation",
]


def _cv(values: np.ndarray) -> float:
    """Coefficient of variation — the uniformity number bias correction moves."""
    values = np.asarray(values, dtype=np.float64)
    m = values.mean()
    return float(values.std() / m) if m != 0 else 0.0


# ===== 2.2 bias field correction =====

def bias_field_correction(img, parameters, output_dir, out_name, base_name):
    """Log-domain, mask-restricted low-pass bias estimation (N3-style).

    4D input: the field is estimated on the MEAN volume and the SAME field is
    divided out of every frame, so the time series survives intact (the old
    implementation kept frame 0 only and silently threw the rest away).
    """
    from scipy.ndimage import gaussian_filter

    sigma_mm = float(parameters.get("sigma_mm", 40.0))
    save_field = bool(parameters.get("save_field", True))
    if sigma_mm <= 0:
        raise StepNotApplicableError(
            "bias_field_correction",
            "sigma_mm must be > 0; a zero-width smoothing kernel would be a no-op.",
        )

    data = np.asarray(img.dataobj, dtype=np.float32)
    zooms = [float(z) for z in img.header.get_zooms()[:3]]
    zooms = [z if z > 0 else 1.0 for z in zooms]
    ref = data.mean(axis=3) if data.ndim == 4 else data

    mask = brain_mask_for(img)
    pos = (ref > 0) & mask
    if int(pos.sum()) < 100:
        raise StepNotApplicableError(
            "bias_field_correction",
            "Fewer than 100 positive in-brain voxels; there is nothing to "
            "estimate a bias field from.",
        )

    logv = np.zeros(ref.shape, dtype=np.float64)
    logv[pos] = np.log(ref[pos])
    w = pos.astype(np.float64)
    sig = [sigma_mm / z for z in zooms]
    num = gaussian_filter(logv * w, sig)
    den = gaussian_filter(w, sig)
    den[den < 1e-6] = 1e-6
    logbias = num / den
    logbias -= np.median(logbias[pos])
    field = np.exp(logbias).astype(np.float32)
    field[field <= 0] = 1.0

    cv_before = _cv(ref[pos])
    if data.ndim == 4:
        out = data / field[..., None]
    else:
        out = data / field
    ref_after = out.mean(axis=3) if out.ndim == 4 else out
    cv_after = _cv(ref_after[pos])

    out_path = output_dir / out_name
    save_nifti(out, img.affine, img.header, out_path)

    sidecars = []
    if save_field:
        field_path = output_dir / f"{base_name}_bf_field.nii.gz"
        nib.save(nib.Nifti1Image(field, img.affine), str(field_path))
        sidecars.append({"kind": "bias_field", "path": str(field_path)})

    gain = 100.0 * (1.0 - cv_after / cv_before) if cv_before > 0 else 0.0
    return {
        "output_path": str(out_path),
        "metrics": {
            "sigma_mm": sigma_mm,
            "cv_in_mask_before": round(cv_before, 4),
            "cv_in_mask_after": round(cv_after, 4),
            "uniformity_gain_pct": round(gain, 2),
            "field_min": round(float(field.min()), 4),
            "field_max": round(float(field.max()), 4),
            "mask_voxels": int(pos.sum()),
        },
        "sidecars": sidecars,
        "note": (
            "Estimated the smooth multiplicative intensity shading inside the brain "
            "and divided it out, so the same tissue has the same intensity everywhere "
            "in the image. The uniformity gain is the drop in the coefficient of "
            "variation inside the brain mask."
        ),
        "limitations": [
            "This is a low-pass (N3-style) approximation, not ITK N4.",
            "It removes smooth intensity shading; it will not fix sharp intensity artefacts.",
            "Sigma 40 mm assumes the bias field is much smoother than the anatomy — on an "
            "image with genuinely large smooth anatomical contrast it can flatten real signal.",
        ],
    }


# ===== 2.3 brain extraction (step id stays skull_stripping) =====

def brain_extraction(img, parameters, output_dir, out_name, base_name, modality=None):
    """nilearn-based brain masking; always writes the mask as a sidecar."""
    from scipy.ndimage import binary_dilation

    data = np.asarray(img.dataobj, dtype=np.float32)
    mask_type = parameters.get("mask_type") or (
        "epi" if data.ndim == 4 else "whole-brain"
    )
    apply_mask = bool(parameters.get("apply", True))
    dilate = int(parameters.get("dilate_voxels", 0))

    if mask_type == "epi":
        mask, mask_method = brain_mask_for(img, "fmri_4d", return_method=True)
    elif mask_type == "gm":
        from nilearn.masking import compute_brain_mask
        from nilearn.image import mean_img

        ref_img = mean_img(img, copy_header=True) if data.ndim == 4 else img
        mask = np.asarray(compute_brain_mask(ref_img, mask_type="gm").dataobj).astype(bool)
        mask_method = "nilearn_gm"
    else:
        mask, mask_method = brain_mask_for(img, "structural", return_method=True)

    if dilate > 0:
        mask = binary_dilation(mask, iterations=dilate)

    frac = float(mask.sum()) / float(mask.size)
    if frac < 0.02:
        raise StepNotApplicableError(
            "skull_stripping",
            f"The estimated brain mask covers only {frac * 100:.1f}% of the image, "
            "which is almost certainly wrong — try bias-field correction first, or "
            "check that the image is a brain scan.",
        )

    zooms = [float(z) for z in img.header.get_zooms()[:3]]
    voxel_ml = float(np.prod([z if z > 0 else 1.0 for z in zooms])) / 1000.0

    voxels_zeroed = int(np.count_nonzero((data != 0) & ~(mask[..., None] if data.ndim == 4 else mask)))

    mask_path = output_dir / f"{base_name}_bet_mask.nii.gz"
    mask_img = nib.Nifti1Image(mask.astype(np.uint8), img.affine)
    mask_img.set_data_dtype(np.uint8)
    nib.save(mask_img, str(mask_path))

    result: dict = {}
    if apply_mask:
        out = data * mask[..., None] if data.ndim == 4 else data * mask
        out_path = output_dir / out_name
        save_nifti(out, img.affine, img.header, out_path)
        result["output_path"] = str(out_path)
    else:
        # apply=False means "only estimate the mask". Writing an unchanged copy
        # of the input would be exactly the silent no-op CLAUDE.md forbids, so
        # this branch is a report: the mask sidecar is the whole output.
        result["report"] = True

    result.update({
        "metrics": {
            "mask_type": mask_type,
            "mask_estimator": mask_method,
            "mask_voxels": int(mask.sum()),
            "brain_volume_ml": round(float(mask.sum()) * voxel_ml, 2),
            "brain_fraction": round(frac, 4),
            "voxels_zeroed": voxels_zeroed,
            "dilate_voxels": dilate,
            "applied": apply_mask,
        },
        "sidecars": [{"kind": "brain_mask", "path": str(mask_path)}],
        "note": (
            "Estimated which voxels are brain and set everything outside them to zero. "
            "The mask itself was saved next to the output so the viewer, the denoising "
            "tab and every quality check reuse exactly the same brain definition."
        ),
        "limitations": [
            "nilearn's mask is a threshold-plus-morphology estimate, not FSL BET's "
            "deformable surface model.",
            "Expect some dura/neck to survive on a full-head T1 — check the mask outline "
            "before trusting downstream volumes.",
        ],
    })
    return result


# ===== 2.9 spatial smoothing =====

def spatial_smoothing(img, parameters, output_dir, out_name, base_name):
    """Gaussian smoothing at a given FWHM, via nilearn (3D and 4D safe)."""
    from nilearn.image import smooth_img

    fwhm = float(parameters.get("fwhm", 6.0))
    if fwhm <= 0:
        raise StepNotApplicableError(
            "spatial_smoothing",
            "FWHM must be greater than 0 mm; a zero-width kernel would leave the "
            "data byte-identical, which is a no-op rather than a processing step.",
        )

    before = np.asarray(img.dataobj, dtype=np.float32)
    smoothed = smooth_img(img, fwhm=fwhm)
    after = np.asarray(smoothed.dataobj, dtype=np.float32)

    out_path = output_dir / out_name
    save_nifti(after, smoothed.affine, img.header, out_path)

    return {
        "output_path": str(out_path),
        "metrics": {
            "fwhm_mm": fwhm,
            "intensity_std_before": round(float(before.std()), 3),
            "intensity_std_after": round(float(after.std()), 3),
            "mean_abs_diff": round(float(np.abs(after - before).mean()), 4),
        },
        "sidecars": [],
        "note": (
            f"Blurred the image with a {fwhm:g} mm FWHM Gaussian kernel. Neighbouring "
            "voxels were averaged together, so random noise drops and the intensity "
            "standard deviation falls."
        ),
        "limitations": [
            "Smoothing trades spatial resolution for signal-to-noise.",
            "Smoothing more than about twice your voxel size starts to merge "
            "neighbouring regions together.",
        ],
    }


# ===== 2.6 tissue segmentation =====

def _prior_maps(target_img):
    """MNI GM/WM priors resampled onto the image grid, or None when unavailable."""
    try:
        from nilearn.datasets import load_mni152_gm_template, load_mni152_wm_template
        from nilearn.image import resample_to_img

        priors = {}
        for name, loader in (("gm", load_mni152_gm_template), ("wm", load_mni152_wm_template)):
            tpl = loader(resolution=2)
            res = resample_to_img(
                tpl, target_img, interpolation="linear",
                force_resample=True, copy_header=True,
            )
            priors[name] = np.asarray(res.dataobj, dtype=np.float32)
        return priors
    except Exception as exc:  # pragma: no cover - offline fallback
        logger.warning("Tissue priors unavailable (%s); falling back to intensity order", exc)
        return None


def tissue_segmentation(img, parameters, output_dir, out_name, base_name):
    """3-class Gaussian-mixture segmentation into CSF / GM / WM."""
    from sklearn.mixture import GaussianMixture

    data = np.asarray(img.dataobj, dtype=np.float32)
    was_4d = data.ndim == 4
    vol = data.mean(axis=3) if was_4d else data

    if float(vol.max()) <= 0:
        raise StepNotApplicableError(
            "tissue_segmentation",
            "The image has no positive intensities, so there are no tissue classes to find.",
        )

    mask_pct = float(parameters.get("mask_percentile", 5))
    positive = vol[vol > 0]
    mask = vol > np.percentile(positive, mask_pct)
    n_vox = int(mask.sum())
    if n_vox < 100:
        raise StepNotApplicableError(
            "tissue_segmentation",
            f"Only {n_vox} voxels survive the intensity mask; too few to fit three "
            "tissue classes.",
        )

    x = vol[mask].reshape(-1, 1).astype(np.float64)
    stride = max(1, x.shape[0] // 150_000)
    gmm = GaussianMixture(
        n_components=3, covariance_type="full",
        random_state=0, n_init=1, max_iter=100,
    ).fit(x[::stride])
    post = gmm.predict_proba(x)
    means = gmm.means_.ravel()
    intensity_order = np.argsort(means)  # ascending: CSF < GM < WM on a T1

    priors = _prior_maps(nib.Nifti1Image(vol, img.affine)) if parameters.get("use_priors", True) else None
    rule = "intensity_order"
    assign = {"csf": int(intensity_order[0]), "gm": int(intensity_order[1]), "wm": int(intensity_order[2])}

    if priors is not None:
        gm_prior = priors["gm"][mask]
        wm_prior = priors["wm"][mask]
        if gm_prior.max() > 0 and wm_prior.max() > 0:
            gm_score = [float((post[:, k] * gm_prior).sum() / max(post[:, k].sum(), 1e-9)) for k in range(3)]
            wm_score = [float((post[:, k] * wm_prior).sum() / max(post[:, k].sum(), 1e-9)) for k in range(3)]
            gm_k = int(np.argmax(gm_score))
            wm_candidates = [k for k in range(3) if k != gm_k]
            wm_k = max(wm_candidates, key=lambda k: wm_score[k])
            csf_k = [k for k in range(3) if k not in (gm_k, wm_k)][0]
            assign = {"csf": csf_k, "gm": gm_k, "wm": wm_k}
            rule = "mni_priors"

    label_map = np.zeros(vol.shape, dtype=np.uint8)
    hard = np.argmax(post, axis=1)
    codes = {assign["csf"]: 1, assign["gm"]: 2, assign["wm"]: 3}
    label_map[mask] = np.vectorize(codes.get)(hard).astype(np.uint8)

    out_path = output_dir / out_name
    label_img = nib.Nifti1Image(label_map, img.affine)
    label_img.set_data_dtype(np.uint8)
    nib.save(label_img, str(out_path))

    zooms = [float(z) for z in img.header.get_zooms()[:3]]
    voxel_ml = float(np.prod([z if z > 0 else 1.0 for z in zooms])) / 1000.0

    sidecars = []
    volumes = {}
    for tissue in ("csf", "gm", "wm"):
        prob = np.zeros(vol.shape, dtype=np.float32)
        prob[mask] = post[:, assign[tissue]].astype(np.float32)
        p_path = output_dir / f"{base_name}_seg_{tissue}.nii.gz"
        nib.save(nib.Nifti1Image(prob, img.affine), str(p_path))
        sidecars.append({"kind": "tissue_prob", "path": str(p_path), "tissue": tissue})
        volumes[tissue] = round(float(prob.sum()) * voxel_ml, 2)

    metrics = {
        "csf_ml": volumes["csf"],
        "gm_ml": volumes["gm"],
        "wm_ml": volumes["wm"],
        "gm_fraction": round(volumes["gm"] / max(sum(volumes.values()), 1e-9), 4),
        "class_means": [round(float(m), 2) for m in means],
        "class_assignment_rule": rule,
        "mask_voxels": n_vox,
    }
    note = (
        "Fitted a three-component Gaussian mixture to the in-brain intensities and "
        "turned it into a CSF/GM/WM label map plus three probability maps you can "
        "load as overlays. The grey-matter map is written as "
        f"{base_name}_seg_gm.nii.gz."
    )
    if was_4d:
        note += " The input was a 4D series, so the mean volume was segmented."
        metrics["segmented"] = "mean_volume_of_4d"

    return {
        "output_path": str(out_path),
        "metrics": metrics,
        "sidecars": sidecars,
        "note": note,
        "limitations": [
            "Intensity-only clustering with a template prior used only for naming the classes.",
            "No spatial smoothness term and no bias-field model of its own — run bias-field "
            "correction first.",
            "Noisier than SPM's unified segmentation or FSL FAST; good enough for WM/CSF "
            "regressors and for seeing the tissue classes, not for morphometry.",
        ],
    }
