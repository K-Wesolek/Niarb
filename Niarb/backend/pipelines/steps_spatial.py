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
    "estimate_brain_mask",
    "spatial_smoothing",
    "tissue_segmentation",
]


def _cv(values: np.ndarray) -> float:
    """Coefficient of variation — the uniformity number bias correction moves."""
    values = np.asarray(values, dtype=np.float64)
    m = values.mean()
    return float(values.std() / m) if m != 0 else 0.0


# ===== 2.2 bias field correction =====

def _gmm1d(x: np.ndarray, k: int = 3, n_iter: int = 30):
    """Three-class Gaussian mixture on log intensities (CSF / GM / WM on a T1)."""
    x = np.asarray(x, dtype=np.float64)
    mu = np.percentile(x, [20, 50, 85]).astype(np.float64)[:k]
    sd = np.full(k, max(x.std() / k, 1e-3))
    w = np.full(k, 1.0 / k)
    r = None
    for _ in range(n_iter):
        ll = np.stack([w[c] * np.exp(-0.5 * ((x - mu[c]) / sd[c]) ** 2) / sd[c]
                       for c in range(k)]) + 1e-300
        r = ll / ll.sum(0)
        n = r.sum(1) + 1e-12
        mu = (r * x).sum(1) / n
        sd = np.sqrt((r * (x - mu[:, None]) ** 2).sum(1) / n) + 1e-6
        w = n / n.sum()
    order = np.argsort(mu)
    return mu[order], sd[order], w[order], r[order]


def estimate_bias_field(ref: np.ndarray, mask: np.ndarray, zooms, sigma_mm: float = 25.0,
                        step_mm: float = 3.0, n_iter: int = 6) -> np.ndarray:
    """Multiplicative bias field by alternating tissue classification and smoothing.

    The principle of FAST (Zhang et al., 2001) and of Wells et al. (1996):
    the log image is "tissue class mean + smooth bias + noise". Each iteration
    (1) fits a three-class mixture to the bias-corrected log intensities,
    (2) takes the residual = log intensity − expected class mean, so the
    anatomy's own contrast is REMOVED before smoothing, and (3) smooths that
    residual with a Gaussian (normalised convolution inside the mask, weighted
    by how certain the classification is). Smoothing the raw image instead
    — the old method — lets grey/white contrast leak into the field.

    Estimated on a ~3 mm sub-grid (the field is smooth by definition) and
    interpolated back. Returns the field on the full grid, median 1 in the mask.
    """
    from scipy import ndimage

    zooms = np.abs(np.asarray(zooms, dtype=np.float64))
    f = np.maximum(1, np.round(step_mm / zooms)).astype(int)
    sl = tuple(slice(None, None, int(s)) for s in f)
    d = np.asarray(ref, dtype=np.float64)[sl]
    m = np.asarray(mask, dtype=bool)[sl] & (d > 0)
    if int(m.sum()) < 100:
        raise StepNotApplicableError(
            "bias_field_correction",
            "Fewer than 100 positive in-brain voxels; there is nothing to "
            "estimate a bias field from.",
        )
    L = np.zeros_like(d)
    L[m] = np.log(d[m])
    B = np.zeros_like(d)
    sig = sigma_mm / (zooms * f)
    for _ in range(int(n_iter)):
        mu, sd, _w, r = _gmm1d((L - B)[m])
        res = np.zeros_like(d)
        res[m] = L[m] - (r * mu[:, None]).sum(0)
        wts = np.zeros_like(d)
        wts[m] = 1.0 / (r * (sd[:, None] ** 2)).sum(0)
        num = ndimage.gaussian_filter(res * wts, sig, mode="nearest")
        den = ndimage.gaussian_filter(wts, sig, mode="nearest")
        Bn = np.where(den > 1e-9 * den.max(), num / np.maximum(den, 1e-12), 0.0)
        B = Bn - np.median(Bn[m])
    full = ndimage.zoom(B, np.array(ref.shape[:3]) / np.array(B.shape), order=1, mode="nearest")
    full = full[: ref.shape[0], : ref.shape[1], : ref.shape[2]]
    pad = [(0, ref.shape[i] - full.shape[i]) for i in range(3)]
    if any(p[1] > 0 for p in pad):
        full = np.pad(full, pad, mode="edge")
    return np.exp(full).astype(np.float32)


def _class_cv(values: np.ndarray) -> tuple[float, float]:
    """(CV of white matter, CV of grey matter) from a three-class fit on log intensities."""
    x = np.log(np.asarray(values, dtype=np.float64)[::max(1, values.size // 300_000)])
    mu, sd, _w, _r = _gmm1d(x)
    # for a log-normal class, SD of log ≈ coefficient of variation
    return float(sd[2]), float(sd[1])


def bias_field_correction(img, parameters, output_dir, out_name, base_name):
    """Segmentation-based bias-field correction (FAST/Wells principle).

    4D input: the field is estimated on the MEAN volume and the SAME field is
    divided out of every frame, so the time series survives intact.
    """
    sigma_mm = float(parameters.get("sigma_mm", 25.0))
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

    field = estimate_bias_field(ref, pos, zooms, sigma_mm=sigma_mm)
    field[~np.isfinite(field) | (field <= 0)] = 1.0

    cv_before = _cv(ref[pos])
    out = data / (field[..., None] if data.ndim == 4 else field)
    ref_after = out.mean(axis=3) if out.ndim == 4 else out
    cv_after = _cv(ref_after[pos])
    wm_cv_b, gm_cv_b = _class_cv(ref[pos])
    wm_cv_a, gm_cv_a = _class_cv(ref_after[pos])
    f_in = field[pos]
    field_ratio = float(np.percentile(f_in, 99) / max(np.percentile(f_in, 1), 1e-6))

    out_path = output_dir / out_name
    save_nifti(out, img.affine, img.header, out_path)

    sidecars = []
    if save_field:
        field_path = output_dir / f"{base_name}_bf_field.nii.gz"
        # The sidecar is for looking at; 0.1 % steps keep it ~10x smaller on disk.
        save_nifti(np.round(field, 3), img.affine, None, field_path)
        sidecars.append({"kind": "bias_field", "path": str(field_path)})

    gain = 100.0 * (1.0 - wm_cv_a / wm_cv_b) if wm_cv_b > 0 else 0.0
    return {
        "output_path": str(out_path),
        "metrics": {
            "sigma_mm": sigma_mm,
            "wm_cv_before": round(wm_cv_b, 4),
            "wm_cv_after": round(wm_cv_a, 4),
            "gm_cv_before": round(gm_cv_b, 4),
            "gm_cv_after": round(gm_cv_a, 4),
            "uniformity_gain_pct": round(gain, 2),
            "cv_in_mask_before": round(cv_before, 4),
            "cv_in_mask_after": round(cv_after, 4),
            "field_min": round(float(np.percentile(f_in, 1)), 4),
            "field_max": round(float(np.percentile(f_in, 99)), 4),
            "field_ratio": round(field_ratio, 3),
            "mask_voxels": int(pos.sum()),
        },
        "sidecars": sidecars,
        "note": (
            "Estimated the smooth intensity shading of the scanner and divided it out, "
            "so white matter has the same brightness at the front and the back of the "
            "head. The gain is the drop in white-matter intensity spread."
        ),
        "limitations": [
            "Same principle as FSL FAST's bias estimate (tissue classes + smooth "
            "field), without its spatial prior; ANTs N4 uses B-splines instead of a "
            "Gaussian.",
            "It removes smooth shading only; sharp artefacts stay.",
        ],
    }


# ===== 2.3 brain extraction (step id stays skull_stripping) =====

def _parse_bounds(raw) -> tuple[float, float, float, float, float, float] | None:
    """[x0, x1, y0, y1, z0, z1] as fractions of the image's world extent.

    x runs left→right, y posterior→anterior, z inferior→superior (RAS), so the
    same box means the same part of the head whatever the file's orientation.
    ``None`` (or the full [0,1] box) means "no manual limit".
    """
    if raw is None or raw == "":
        return None
    try:
        vals = [float(v) for v in raw]
    except (TypeError, ValueError):
        raise StepNotApplicableError(
            "skull_stripping", "bounds must be six numbers [x0, x1, y0, y1, z0, z1] between 0 and 1."
        )
    if len(vals) != 6:
        raise StepNotApplicableError(
            "skull_stripping", "bounds must be six numbers [x0, x1, y0, y1, z0, z1] between 0 and 1."
        )
    vals = [min(1.0, max(0.0, v)) for v in vals]
    for lo, hi in ((vals[0], vals[1]), (vals[2], vals[3]), (vals[4], vals[5])):
        if hi - lo < 0.05:
            raise StepNotApplicableError(
                "skull_stripping", "The selected box is too thin — widen it before estimating the mask."
            )
    if vals == [0.0, 1.0, 0.0, 1.0, 0.0, 1.0]:
        return None
    return tuple(vals)  # type: ignore[return-value]


def world_fraction_grid(shape3, affine) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """Per-voxel position as a 0..1 fraction of the image's RAS bounding box."""
    i = np.arange(shape3[0], dtype=np.float32)[:, None, None]
    j = np.arange(shape3[1], dtype=np.float32)[None, :, None]
    k = np.arange(shape3[2], dtype=np.float32)[None, None, :]
    a = np.asarray(affine, dtype=np.float64)
    corners = np.array(
        [[x, y, z, 1.0] for x in (0, shape3[0] - 1) for y in (0, shape3[1] - 1) for z in (0, shape3[2] - 1)]
    )
    world = corners @ a.T
    out = []
    for axis in range(3):
        coord = (a[axis, 0] * i + a[axis, 1] * j + a[axis, 2] * k + a[axis, 3]).astype(np.float32)
        lo, hi = float(world[:, axis].min()), float(world[:, axis].max())
        out.append((coord - lo) / (hi - lo if hi > lo else 1.0))
    return out[0], out[1], out[2]


def _box_mask(shape3, affine, bounds, ellipsoid: bool) -> np.ndarray:
    fx, fy, fz = world_fraction_grid(shape3, affine)
    x0, x1, y0, y1, z0, z1 = bounds
    if ellipsoid:
        cx, cy, cz = (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2
        rx, ry, rz = (x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2
        return ((fx - cx) / rx) ** 2 + ((fy - cy) / ry) ** 2 + ((fz - cz) / rz) ** 2 <= 1.0
    return (fx >= x0) & (fx <= x1) & (fy >= y0) & (fy <= y1) & (fz >= z0) & (fz <= z1)


def _manual_mask(img, data: np.ndarray, box: np.ndarray, intensity_pct: float) -> np.ndarray:
    """User-guided mask: bright tissue inside the user's box, cleaned up."""
    from scipy.ndimage import (
        binary_closing,
        binary_fill_holes,
        binary_opening,
        gaussian_filter,
        label,
    )

    ref = data.mean(axis=3) if data.ndim == 4 else data
    smoothed = gaussian_filter(ref.astype(np.float32), sigma=1.0)
    inside = smoothed[box & (smoothed > 0)]
    if inside.size == 0:
        raise StepNotApplicableError(
            "skull_stripping", "The selected box contains no signal — move it over the brain."
        )
    thr = float(np.percentile(inside, min(95.0, max(0.0, intensity_pct))))
    mask = box & (smoothed > thr)
    mask = binary_opening(mask, iterations=1)
    labels, n = label(mask)
    if n > 1:
        sizes = np.bincount(labels.ravel())
        sizes[0] = 0
        mask = labels == int(sizes.argmax())
    mask = binary_fill_holes(binary_closing(mask, iterations=2))
    return mask & box


def estimate_brain_mask(img, parameters: dict | None = None):
    """The brain mask brain extraction would apply, without writing anything.

    Returns ``(mask, method, mask_type)``. Shared by the step itself and by the
    ``/preprocessing/mask-preview`` route, so what the user adjusted in the
    preview is exactly what gets applied.

    Parameters: ``mask_type`` ('' auto | template | whole-brain | epi | gm | manual),
    ``template_threshold`` (template only, 0.2–0.8: lower keeps more tissue),
    ``bounds`` [x0,x1,y0,y1,z0,z1] RAS fractions, ``ellipsoid`` (manual only),
    ``intensity_pct`` (manual only), ``dilate_voxels``, ``erode_voxels``.
    """
    from scipy.ndimage import binary_dilation, binary_erosion

    parameters = parameters or {}
    data = np.asarray(img.dataobj, dtype=np.float32)
    mask_type = parameters.get("mask_type") or ("epi" if data.ndim == 4 else "template")
    bounds = _parse_bounds(parameters.get("bounds"))
    shape3 = data.shape[:3]
    extra: dict = {}

    if mask_type == "template":
        from pipelines.template_guided import template_brain_mask

        mask, reg, info = template_brain_mask(
            img, threshold=float(parameters.get("template_threshold", 0.5) or 0.5),
            progress=parameters.get("_progress"),
        )
        mask_method = "mni_template_affine"
        extra = {"registration": reg, **info}
    elif mask_type == "manual":
        box = _box_mask(shape3, img.affine, bounds or (0, 1, 0, 1, 0, 1),
                        bool(parameters.get("ellipsoid", True)))
        mask = _manual_mask(img, data, box, float(parameters.get("intensity_pct", 35)))
        mask_method = "manual_box_threshold"
    elif mask_type == "epi":
        mask, mask_method = brain_mask_for(img, "fmri_4d", return_method=True)
    elif mask_type == "gm":
        from nilearn.masking import compute_brain_mask
        from nilearn.image import mean_img

        ref_img = mean_img(img, copy_header=True) if data.ndim == 4 else img
        mask = np.asarray(compute_brain_mask(ref_img, mask_type="gm").dataobj).astype(bool)
        mask_method = "nilearn_gm"
    else:
        mask, mask_method = brain_mask_for(img, "structural", return_method=True)

    if bounds is not None and mask_type != "manual":
        mask = mask & _box_mask(shape3, img.affine, bounds, False)
        mask_method += "+manual_bounds"

    erode = int(parameters.get("erode_voxels", 0) or 0)
    if erode > 0:
        mask = binary_erosion(mask, iterations=erode)
    dilate = int(parameters.get("dilate_voxels", 0) or 0)
    if dilate > 0:
        mask = binary_dilation(mask, iterations=dilate)
    if parameters.get("_return_extra"):
        return np.asarray(mask, dtype=bool), mask_method, mask_type, extra
    return np.asarray(mask, dtype=bool), mask_method, mask_type


def _mask_shape_metrics(mask: np.ndarray, voxel_ml: float) -> dict:
    """Pieces and holes — the two ways a brain mask visibly goes wrong."""
    from scipy.ndimage import binary_fill_holes, label

    lab, n = label(mask)
    sizes = np.bincount(lab.ravel())[1:] if n else np.array([])
    min_vox = max(1, int(round(1.0 / max(voxel_ml, 1e-9))))  # pieces >= 1 ml
    filled = binary_fill_holes(mask)
    holes = int(filled.sum() - mask.sum())
    return {
        "n_components_ge_1ml": int((sizes >= min_vox).sum()),
        "holes_pct": round(100.0 * holes / max(int(filled.sum()), 1), 3),
    }


def brain_extraction(img, parameters, output_dir, out_name, base_name, modality=None,
                     progress_cb=None):
    """Template-guided (T1), EPI-based (BOLD) or user-guided brain masking.

    Always writes the mask. For a T1 with the default template estimator it
    also writes ``<base>_bet_xfm.txt``: the head-to-MNI affine the mask came
    from, which segmentation and normalisation reuse as their starting point.
    """
    from pipelines.register import save_xfm

    data = np.asarray(img.dataobj, dtype=np.float32)
    apply_mask = bool(parameters.get("apply", True))
    dilate = int(parameters.get("dilate_voxels", 0) or 0)
    mask, mask_method, mask_type, extra = estimate_brain_mask(
        img, {**parameters, "_return_extra": True, "_progress": progress_cb})

    frac = float(mask.sum()) / float(mask.size)
    if frac < 0.02:
        raise StepNotApplicableError(
            "skull_stripping",
            f"The estimated brain mask covers only {frac * 100:.1f}% of the image, "
            "which is almost certainly wrong — preview the mask and adjust the box, "
            "try bias-field correction first, or check that the image is a brain scan.",
        )

    zooms = [float(z) for z in img.header.get_zooms()[:3]]
    voxel_ml = float(np.prod([z if z > 0 else 1.0 for z in zooms])) / 1000.0

    voxels_zeroed = int(np.count_nonzero((data != 0) & ~(mask[..., None] if data.ndim == 4 else mask)))

    mask_path = output_dir / f"{base_name}_bet_mask.nii.gz"
    mask_img = nib.Nifti1Image(mask.astype(np.uint8), img.affine)
    mask_img.set_data_dtype(np.uint8)
    nib.save(mask_img, str(mask_path))
    sidecars = [{"kind": "brain_mask", "path": str(mask_path)}]

    reg_metrics: dict = {}
    reg = extra.get("registration") if extra else None
    if reg is not None:
        xfm_path = output_dir / f"{base_name}_bet_xfm.txt"
        save_xfm(xfm_path, reg.forward, moving=str(img.get_filename() or base_name),
                 fixed="MNI152 2mm brain template",
                 note="Initial head-to-MNI affine used to place the template brain mask.")
        sidecars.append({"kind": "transform_init", "path": str(xfm_path)})
        reg_metrics = {
            "template_similarity_r": round(reg.similarity_after, 4),
            "template_threshold": extra.get("template_threshold"),
        }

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
            "manual_bounds": list(_parse_bounds(parameters.get("bounds")) or []),
            "applied": apply_mask,
            **_mask_shape_metrics(mask, voxel_ml),
            **reg_metrics,
        },
        "sidecars": sidecars,
        "note": (
            ("Aligned the head to the MNI152 template (12-parameter affine), carried the "
             "template's brain mask back onto this scan and trimmed it with the scan's own "
             "intensities. " if mask_method == "mni_template_affine" else
             "Estimated which voxels are brain. ")
            + "Everything outside the mask was set to zero; the mask itself was saved next "
            "to the output so the viewer, the denoising tab and every quality check reuse "
            "exactly the same brain definition."
        ),
        "limitations": [
            "The template mask is placed with a linear (affine) fit, so an unusually "
            "shaped brain can be clipped at the cortex or keep a rim of dura — check "
            "the outline, and adjust the threshold, box or dilation if needed.",
            "This is not FSL BET's deformable surface model or ANTs' atlas-based "
            "extraction; it is their simplest ancestor, which is why it can run offline "
            "with no external tools.",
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


def _find_transform(img, parameters, *suffixes) -> str | None:
    """An explicit ``transform_path`` or a head-to-MNI sidecar next to the input."""
    from pathlib import Path as _P

    explicit = parameters.get("transform_path") or parameters.get("init_transform_path")
    if explicit and _P(str(explicit)).exists():
        return str(explicit)
    fn = img.get_filename()
    if not fn:
        return None
    from pipelines.denoising import _sidecar, base_name_of

    for suffix in suffixes:
        hit = _sidecar(_P(fn).parent, base_name_of(fn), suffix)
        if hit:
            return hit
    return None


def _tissue_segmentation_priors(img, vol, parameters, output_dir, out_name, base_name,
                                forward):
    """SPM-style: Gaussian mixture whose weights are the template priors."""
    from pipelines.template_guided import prior_em_segmentation, warp_tissue_priors

    mask = vol > 0
    if parameters.get("mask_path"):
        try:
            m = np.asarray(nib.load(str(parameters["mask_path"])).dataobj).astype(bool)
            if m.shape == vol.shape:
                mask = m & (vol > 0)
        except Exception:  # pragma: no cover - defensive
            pass
    n_vox = int(mask.sum())
    if n_vox < 1000:
        raise StepNotApplicableError(
            "tissue_segmentation",
            f"Only {n_vox} brain voxels — run brain extraction first so there is a "
            "brain to segment.",
        )
    priors = warp_tissue_priors(nib.Nifti1Image(vol, img.affine), forward)
    post, info = prior_em_segmentation(vol, mask, priors)
    return post, mask, info


def tissue_segmentation(img, parameters, output_dir, out_name, base_name):
    """3-class segmentation into CSF / GM / WM.

    With a head-to-MNI transform available (written by brain extraction, or
    passed as ``transform_path``) the MNI152 tissue priors are carried into this
    scan and used as the class weights of an EM fit (SPM's idea, linear only).
    Without one it falls back to an intensity-only Gaussian mixture.
    """
    from sklearn.mixture import GaussianMixture

    data = np.asarray(img.dataobj, dtype=np.float32)
    was_4d = data.ndim == 4
    vol = data.mean(axis=3) if was_4d else data

    xfm = None if (was_4d or parameters.get("use_priors") is False) else \
        _find_transform(img, parameters, "_bet_xfm.txt", "_norm_xfm.txt")
    if xfm is not None and float(vol.max()) > 0:
        from pipelines.register import load_xfm

        post, mask, info = _tissue_segmentation_priors(
            img, vol, parameters, output_dir, out_name, base_name, load_xfm(xfm))
        return _write_segmentation(img, vol, post, mask, output_dir, out_name, base_name,
                                   rule="mni_prior_em", info=info, was_4d=was_4d,
                                   transform=xfm)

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


def _write_segmentation(img, vol, post: dict, mask, output_dir, out_name, base_name, *,
                        rule: str, info: dict, was_4d: bool, transform: str | None):
    """Label map + three probability maps + the metrics the QC reads."""
    from scipy.ndimage import binary_erosion

    stack = np.stack([post["csf"], post["gm"], post["wm"]], axis=-1)
    label_map = np.zeros(vol.shape, dtype=np.uint8)
    label_map[mask] = (np.argmax(stack[mask], axis=1) + 1).astype(np.uint8)

    out_path = output_dir / out_name
    label_img = nib.Nifti1Image(label_map, img.affine)
    label_img.set_data_dtype(np.uint8)
    nib.save(label_img, str(out_path))

    zooms = [float(z) for z in img.header.get_zooms()[:3]]
    voxel_ml = float(np.prod([z if z > 0 else 1.0 for z in zooms])) / 1000.0
    sidecars, volumes = [], {}
    for tissue in ("csf", "gm", "wm"):
        p_path = output_dir / f"{base_name}_seg_{tissue}.nii.gz"
        nib.save(nib.Nifti1Image(post[tissue].astype(np.float32), img.affine), str(p_path))
        sidecars.append({"kind": "tissue_prob", "path": str(p_path), "tissue": tissue})
        volumes[tissue] = round(float(post[tissue].sum()) * voxel_ml, 2)
    total = max(sum(volumes.values()), 1e-9)
    wm_core = binary_erosion(post["wm"] > 0.9, iterations=1)
    csf_core = post["csf"] > 0.9
    means = info.get("class_means", {})
    metrics = {
        "csf_ml": volumes["csf"],
        "gm_ml": volumes["gm"],
        "wm_ml": volumes["wm"],
        "gm_fraction": round(volumes["gm"] / total, 4),
        "wm_fraction": round(volumes["wm"] / total, 4),
        "csf_fraction": round(volumes["csf"] / total, 4),
        "class_means": [means.get("csf"), means.get("gm"), means.get("wm")],
        "class_order_ok": bool(means and means["csf"] < means["gm"] < means["wm"]),
        "class_assignment_rule": rule,
        "wm_eroded_voxels": int(wm_core.sum()),
        "csf_core_voxels": int(csf_core.sum()),
        "mask_voxels": int(mask.sum()),
    }
    if transform:
        metrics["prior_transform"] = str(transform)
    note = (
        "Carried the MNI152 grey/white/CSF prior maps into this scan with the "
        "head-to-MNI transform from brain extraction, then fitted a three-class "
        "Gaussian mixture in which every voxel's class weights are those priors "
        "(the principle of SPM's unified segmentation, with a linear transform). "
        f"The white-matter and CSF maps ({base_name}_seg_wm / _seg_csf) are what "
        "denoising takes its noise signals from."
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
            "The priors are placed with a linear transform, so where this brain differs "
            "in shape from the template the priors are blurrier than SPM's.",
            "No bias-field model of its own — run bias-field correction first.",
            "Good enough for WM/CSF noise regressors and for seeing the tissue classes; "
            "not a replacement for FAST/SPM/FreeSurfer in morphometry.",
        ],
    }
