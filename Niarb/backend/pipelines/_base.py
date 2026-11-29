"""
Shared primitives for every preprocessing step (Phase 1a).

Holds the pieces the individual step modules and the dispatcher both need, so
that ``pipelines.preprocessing`` can import the steps without the steps having
to import it back.
"""
from __future__ import annotations

import logging
from pathlib import Path

import numpy as np
import nibabel as nib

logger = logging.getLogger("neurovis.preprocessing")

__all__ = [
    "StepNotApplicableError",
    "save_nifti",
    "save_volume",
    "assert_changed",
    "brain_mask_for",
    "jsonable",
]


class StepNotApplicableError(Exception):
    """Raised when a step cannot meaningfully run on the given data.

    The run path catches this and records the step as explicitly *skipped*
    (with a human reason) instead of silently writing an identical file —
    so a 4D-only op on 3D data is never a silent no-op (CLAUDE.md §2.1).
    """

    def __init__(self, step: str, reason: str):
        self.step = step
        self.reason = reason
        super().__init__(f"{step} not applicable: {reason}")


def _compact_ok(data: np.ndarray) -> bool:
    """Can ``data`` be stored as scaled int16 without losing anything that matters?

    Scaled int16 (value = stored * scl_slope + scl_inter) keeps 65 536 levels
    across the data range — for MRI intensities that is far below the thermal
    noise (BOLD at tSNR 60 has a noise SD of ~1.5 % of the mean; one int16 step
    is ~0.002 % of the range). It is how scanners and SPM write images, and it
    makes a 4D run ~3-4x smaller than float32. NaN maps (statistical maps with
    transparent background) and data whose range is dominated by a few extreme
    voxels stay float32.
    """
    if data.size == 0 or not np.issubdtype(data.dtype, np.floating):
        return False
    sample = data.ravel()[:: max(1, data.size // 2_000_000)]
    if not np.isfinite(sample).all():
        return False
    lo, hi = float(sample.min()), float(sample.max())
    if hi <= lo:
        return False
    p_lo, p_hi = np.percentile(sample, [0.01, 99.99])
    # if 99.98 % of the voxels use less than 1 % of the range, the int16 step
    # would be coarse for them — keep float.
    return (p_hi - p_lo) >= 0.01 * (hi - lo)


def save_nifti(data, affine, header, path, storage: str = "auto") -> str:
    """Write a processed volume, preserving the source header (and its TR).

    ``storage="auto"`` writes scaled int16 when that is lossless in practice
    (see :func:`_compact_ok`), otherwise float32. Never plain int16 without a
    scale factor: that would round every processed value to an integer and
    silently throw away the very changes the step just made.
    """
    arr = np.asarray(data, dtype=np.float32)
    img = nib.Nifti1Image(arr, affine, header)
    if storage == "float32" or not _compact_ok(arr):
        img.set_data_dtype(np.float32)
        img.header["scl_slope"] = 1.0
        img.header["scl_inter"] = 0.0
    else:
        img.set_data_dtype(np.int16)
        img.header["scl_slope"] = np.nan  # nibabel computes slope/intercept
        img.header["scl_inter"] = np.nan
    nib.save(img, str(path))
    return str(path)


def save_volume(data, affine, path, tr: float | None = None, storage: str = "auto") -> str:
    """Write a NIfTI on a NEW grid, deriving zooms from ``affine``.

    Used by the steps that resample onto a different grid (coregistration,
    normalization), where reusing the source header would carry the wrong voxel
    sizes. ``tr`` restores pixdim[4] on 4D output so the time step survives.
    """
    arr = np.asarray(data, dtype=np.float32)
    img = nib.Nifti1Image(arr, affine)
    if storage == "float32" or not _compact_ok(arr):
        img.set_data_dtype(np.float32)
    else:
        img.set_data_dtype(np.int16)
        img.header["scl_slope"] = np.nan
        img.header["scl_inter"] = np.nan
    if arr.ndim == 4 and tr and tr > 0:
        zooms = tuple(float(z) for z in img.header.get_zooms()[:3]) + (float(tr),)
        img.header.set_zooms(zooms)
    img.header.set_xyzt_units("mm", "sec")
    nib.save(img, str(path))
    return str(path)


def jsonable(value):
    """Coerce numpy scalars/arrays to JSON-native types.

    A stray ``np.float32`` in a FastAPI response body is an HTTP 500, so every
    metric leaving a step goes through here.
    """
    if isinstance(value, dict):
        return {str(k): jsonable(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [jsonable(v) for v in value]
    if isinstance(value, np.ndarray):
        return [jsonable(v) for v in value.tolist()]
    if isinstance(value, (np.floating, float)):
        f = float(value)
        return None if (np.isnan(f) or np.isinf(f)) else f
    if isinstance(value, (np.integer, int)) and not isinstance(value, bool):
        return int(value)
    if isinstance(value, (np.bool_, bool)):
        return bool(value)
    return value


def assert_changed(before: np.ndarray, after: np.ndarray, step: str,
                   affine_before=None, affine_after=None) -> dict:
    """Proof that a step did something. Never reports success on a no-op.

    Same grid  -> ``mean_abs_diff`` over the voxels.
    New grid   -> ``grid_change_l1`` (how much the shape+affine moved), which is
                  strictly positive whenever the sampling grid really changed.
    Raises ``RuntimeError`` if nothing at all changed, because a byte-identical
    output reported as "completed" is exactly the silent no-op CLAUDE.md forbids.
    """
    same_shape = tuple(before.shape) == tuple(after.shape)
    if same_shape:
        identical = bool(np.array_equal(before, after))
        if not identical:
            mad = float(np.abs(after.astype(np.float64) - before.astype(np.float64)).mean())
            return {"metric": "mean_abs_diff", "value": mad, "identical": False}
        # Voxels are identical — the grid may still have moved (affine-only ops).
        if affine_before is not None and affine_after is not None:
            l1 = float(np.abs(np.asarray(affine_after) - np.asarray(affine_before)).sum())
            if l1 > 0:
                return {"metric": "affine_change_l1", "value": l1, "identical": False}
        raise RuntimeError(
            f"{step} produced a byte-identical volume — refusing to report success. "
            f"This is a bug or the parameters are a no-op (e.g. fwhm=0)."
        )
    l1 = float(np.abs(np.asarray(after.shape, dtype=np.float64)
                      - np.asarray(before.shape, dtype=np.float64)).sum())
    if affine_before is not None and affine_after is not None:
        l1 += float(np.abs(np.asarray(affine_after) - np.asarray(affine_before)).sum())
    return {"metric": "grid_change_l1", "value": l1, "identical": False}


def _fallback_mask(img) -> np.ndarray:
    """Data-driven mask: smooth, threshold, fill, open. Used when the
    template-based estimator returns something implausible."""
    from scipy.ndimage import binary_closing, binary_fill_holes, binary_opening, gaussian_filter

    data = np.asarray(img.dataobj, dtype=np.float32)
    ref = data.mean(axis=3) if data.ndim == 4 else data
    positive = ref[ref > 0]
    if positive.size == 0:
        raise StepNotApplicableError(
            "brain_mask",
            "The image contains no positive voxels, so no brain mask can be estimated.",
        )
    smoothed = gaussian_filter(ref, sigma=1.0)
    thr = float(np.percentile(smoothed[smoothed > 0], 40))
    mask = smoothed > thr
    mask = binary_fill_holes(binary_closing(mask, iterations=2))
    mask = binary_opening(mask, iterations=1)
    if not mask.any():
        mask = ref > 0
    return mask


def brain_mask_for(img, modality: str | None = None, return_method: bool = False):
    """Whole-brain mask — nilearn's estimator, with an honest fallback.

    nilearn's ``compute_brain_mask`` warps an MNI template into the image, so it
    only works on roughly MNI-shaped data; on a phantom or an oddly-oriented
    scan it can return a mask covering ~2% of the image. Rather than fail (or,
    worse, silently mask away the brain) we detect an implausible mask and fall
    back to a data-driven threshold, reporting which estimator was used.

    Returns a boolean array, or ``(mask, method)`` when ``return_method``.
    """
    from nilearn.masking import compute_brain_mask, compute_epi_mask

    ndim = len(img.shape)
    is_4d = ndim == 4
    if modality is None:
        modality = "fmri_4d" if is_4d else "structural"

    method = "nilearn_epi" if (modality == "fmri_4d" and is_4d) else "nilearn_whole_brain"
    mask = None
    try:
        if modality == "fmri_4d" and is_4d:
            mask_img = compute_epi_mask(img)
        else:
            ref = img
            if is_4d:
                from nilearn.image import mean_img

                ref = mean_img(img, copy_header=True)
            mask_img = compute_brain_mask(ref, mask_type="whole-brain")
        candidate = np.asarray(mask_img.dataobj).astype(bool)
        frac = float(candidate.sum()) / float(candidate.size)
        if 0.02 <= frac <= 0.9:
            mask = candidate
        else:
            logger.info(
                "nilearn mask covered %.1f%% of the image — falling back to a "
                "data-driven threshold mask", frac * 100,
            )
    except Exception as exc:  # pragma: no cover - defensive
        logger.warning("nilearn mask estimation failed (%s); using the fallback mask", exc)

    if mask is None:
        mask = _fallback_mask(img)
        method = "intensity_threshold_fallback"

    return (mask, method) if return_method else mask
