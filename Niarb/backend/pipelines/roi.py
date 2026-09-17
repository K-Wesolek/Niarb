"""
Regions of interest, and the correlation between them (TASKS P3-3).

CLAUDE.md §4.3/§4.4 asks for ROIs defined three ways — a voxel/MNI coordinate
with a radius, an atlas parcel, or a circle drawn on a slice (which the UI
sends as a centre + radius, i.e. the first case) — and for a ROI-to-ROI
comparison built on them.

Two primitives, both pure NumPy + nibabel so they run offline inside the
frozen binary:

  * ``define_roi``  — build the mask, save it as a NIfTI next to the results,
    and report how many voxels it really covers and whether it has signal.
  * ``roi_to_roi``  — mean BOLD time series per ROI, then the Pearson r matrix
    between them.

Honesty rules applied here:

  * An ROI that lands entirely outside the brain, or on flat (zero-variance)
    voxels, is reported as such instead of silently producing r = 0.
  * An atlas parcel is resampled to the scan's grid with nearest-neighbour
    interpolation only — interpolating label values would invent regions that
    do not exist.
  * Nothing is written over the input; masks go to the caller's output dir.
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import nibabel as nib


class RoiError(ValueError):
    """The requested ROI cannot be built (and we will not fake one)."""


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

def _load(file_path: str):
    img = nib.load(str(file_path))
    return img, np.asarray(img.dataobj)


def _zooms_mm(affine: np.ndarray) -> np.ndarray:
    """Voxel size in mm along each axis, read from the affine itself."""
    return np.sqrt((np.asarray(affine)[:3, :3] ** 2).sum(axis=0))


def mni_to_ijk(affine: np.ndarray, xyz) -> tuple[int, int, int]:
    """World (mm) coordinate -> nearest voxel index on this scan's grid."""
    inv = np.linalg.inv(np.asarray(affine, dtype=float))
    ijk = inv @ np.array([float(xyz[0]), float(xyz[1]), float(xyz[2]), 1.0])
    return tuple(int(round(v)) for v in ijk[:3])  # type: ignore[return-value]


def ijk_to_mni(affine: np.ndarray, ijk) -> list[float]:
    xyz = np.asarray(affine, dtype=float) @ np.array(
        [float(ijk[0]), float(ijk[1]), float(ijk[2]), 1.0])
    return [round(float(v), 2) for v in xyz[:3]]


def sphere_mask(shape, affine, center_ijk, radius_mm: float) -> np.ndarray:
    """Boolean mask of every voxel whose centre is within ``radius_mm``.

    Distances are computed in millimetres using the scan's own voxel sizes, so
    a 6 mm ROI is 6 mm whether the data is 2 mm or 4 mm isotropic.
    """
    nx, ny, nz = shape[:3]
    zx, zy, zz = _zooms_mm(affine)
    i, j, k = (int(round(v)) for v in center_ijk)
    gx, gy, gz = np.ogrid[:nx, :ny, :nz]
    d2 = (((gx - i) * zx) ** 2 + ((gy - j) * zy) ** 2 + ((gz - k) * zz) ** 2)
    return d2 <= float(radius_mm) ** 2


def atlas_parcel_mask(atlas_path: str, label_value: int, ref_img) -> np.ndarray:
    """Boolean mask of one atlas parcel, on the reference scan's grid."""
    atlas_img = nib.load(str(atlas_path))
    if atlas_img.shape[:3] != ref_img.shape[:3] or not np.allclose(
        atlas_img.affine, ref_img.affine, atol=1e-4
    ):
        from nilearn.image import resample_to_img

        # Nearest-neighbour only: any smoothing of label values would blend
        # region 41 and region 43 into a region 42 that does not exist.
        atlas_img = resample_to_img(
            atlas_img, ref_img, interpolation="nearest",
            force_resample=True, copy_header=True,
        )
    return np.asarray(atlas_img.dataobj) == int(label_value)


# ---------------------------------------------------------------------------
# define_roi
# ---------------------------------------------------------------------------

def define_roi(
    file_path: str,
    *,
    source: str = "sphere",
    name: str = "",
    center_ijk=None,
    center_mni=None,
    radius_mm: float = 6.0,
    atlas_id: str = "",
    atlas_path: str = "",
    label_value: int | None = None,
    region_name: str = "",
    output_dir: str | Path | None = None,
) -> dict:
    """Build one ROI mask and describe it truthfully.

    ``source`` is ``"sphere"`` (centre + radius, which is also what a circle
    drawn on a slice sends) or ``"atlas"`` (one parcel of a bundled atlas).
    """
    img, data = _load(file_path)
    shape = img.shape

    if source == "atlas":
        if not atlas_path or label_value is None:
            raise RoiError("An atlas ROI needs both an atlas file and a region label.")
        mask = atlas_parcel_mask(atlas_path, int(label_value), img)
        label = region_name or f"{atlas_id or 'atlas'} #{label_value}"
    elif source == "sphere":
        if center_ijk is None:
            if center_mni is None:
                raise RoiError("A spherical ROI needs a centre (voxel or MNI mm).")
            center_ijk = mni_to_ijk(img.affine, center_mni)
        i, j, k = (int(round(v)) for v in center_ijk)
        if not (0 <= i < shape[0] and 0 <= j < shape[1] and 0 <= k < shape[2]):
            raise RoiError(
                f"ROI centre {(i, j, k)} lies outside this scan's grid {tuple(shape[:3])}."
            )
        if float(radius_mm) <= 0:
            raise RoiError("ROI radius must be greater than 0 mm.")
        mask = sphere_mask(shape, img.affine, (i, j, k), float(radius_mm))
        center_ijk = (i, j, k)
        label = name or f"sphere r={radius_mm:g}mm @ ({i},{j},{k})"
    else:
        raise RoiError(f"Unknown ROI source {source!r}; expected 'sphere' or 'atlas'.")

    n_voxels = int(mask.sum())
    if n_voxels == 0:
        raise RoiError(
            "That ROI contains no voxels on this scan's grid. "
            + ("Try a larger radius or a centre inside the brain."
               if source == "sphere" else
               "This atlas parcel does not overlap the scan's field of view.")
        )

    # Is there anything to correlate? A mask over background is a real answer,
    # not an error — but the caller (and the notebook) must be told.
    if data.ndim == 4:
        series = data[mask].astype(np.float64)          # (n_voxels, n_volumes)
        mean_ts = series.mean(axis=0)
        variance = float(mean_ts.var())
        n_flat = int((series.var(axis=1) == 0).sum())
    else:
        mean_ts = np.asarray([])
        variance = float(data[mask].var())
        n_flat = int(np.count_nonzero(data[mask] == 0))

    out_dir = Path(output_dir) if output_dir else Path(file_path).parent
    out_dir.mkdir(parents=True, exist_ok=True)
    safe = "".join(c if (c.isalnum() or c in "-_") else "_" for c in (name or label))[:48]
    mask_path = out_dir / f"roi_{safe or 'roi'}.nii.gz"
    mask_img = nib.Nifti1Image(mask.astype(np.uint8), img.affine)
    mask_img.header.set_data_dtype(np.uint8)
    nib.save(mask_img, str(mask_path))

    zooms = _zooms_mm(img.affine)
    volume_mm3 = float(n_voxels * zooms[0] * zooms[1] * zooms[2])

    note = (
        f"{n_voxels} voxel(s) ({volume_mm3:.0f} mm³). "
        + (f"{n_flat} of them carry a completely flat signal — they contribute "
           "nothing to a correlation."
           if n_flat else "Every voxel in it carries a varying signal.")
    ) if data.ndim == 4 else f"{n_voxels} voxel(s) ({volume_mm3:.0f} mm³)."

    return {
        "name": name or label,
        "label": label,
        "source": source,
        "mask_path": str(mask_path),
        "n_voxels": n_voxels,
        "volume_mm3": round(volume_mm3, 1),
        "center_ijk": list(center_ijk) if center_ijk is not None else None,
        "center_mni": ijk_to_mni(img.affine, center_ijk) if center_ijk is not None else None,
        "radius_mm": float(radius_mm) if source == "sphere" else None,
        "atlas_id": atlas_id or None,
        "label_value": int(label_value) if label_value is not None else None,
        "region_name": region_name or None,
        "n_flat_voxels": n_flat,
        "timeseries_variance": round(variance, 6),
        "n_timepoints": int(data.shape[3]) if data.ndim == 4 else 1,
        "mean_timeseries": [float(v) for v in mean_ts] if data.ndim == 4 else [],
        "note": note,
    }


# ---------------------------------------------------------------------------
# roi_to_roi
# ---------------------------------------------------------------------------

def roi_to_roi(file_path: str, rois: list[dict]) -> dict:
    """Pearson r between the mean BOLD time series of every pair of ROIs.

    ``rois`` are dicts as returned by :func:`define_roi` (only ``name`` and
    ``mask_path`` are required).
    """
    if len(rois) < 2:
        raise RoiError("A ROI-to-ROI comparison needs at least two ROIs.")

    img, data = _load(file_path)
    if data.ndim != 4:
        raise RoiError(
            f"ROI-to-ROI correlation needs 4D time-series data; this file is {data.ndim}D."
        )

    names: list[str] = []
    series: list[np.ndarray] = []
    warnings: list[str] = []
    for roi in rois:
        name = str(roi.get("name") or roi.get("label") or f"ROI{len(names) + 1}")
        mask_path = roi.get("mask_path")
        if not mask_path:
            raise RoiError(f"ROI {name!r} has no saved mask to read.")
        mask_img = nib.load(str(mask_path))
        if mask_img.shape[:3] != img.shape[:3]:
            raise RoiError(
                f"ROI {name!r} was defined on a {mask_img.shape[:3]} grid but this "
                f"scan is {img.shape[:3]}. Redefine it on this scan."
            )
        mask = np.asarray(mask_img.dataobj) > 0
        if not mask.any():
            raise RoiError(f"ROI {name!r} has an empty mask.")
        ts = data[mask].astype(np.float64).mean(axis=0)
        if ts.var() == 0:
            warnings.append(
                f"{name} has a completely flat mean time series, so every "
                "correlation with it is undefined and is reported as 0."
            )
        names.append(name)
        series.append(ts)

    stacked = np.vstack(series)
    with np.errstate(invalid="ignore", divide="ignore"):
        matrix = np.corrcoef(stacked)
    matrix = np.nan_to_num(np.atleast_2d(matrix))

    pairs = []
    for a in range(len(names)):
        for b in range(a + 1, len(names)):
            pairs.append({
                "a": names[a],
                "b": names[b],
                "r": round(float(matrix[a, b]), 6),
            })

    n_t = int(stacked.shape[1])
    tr = float(img.header.get_zooms()[3]) if len(img.header.get_zooms()) > 3 else None
    if tr is not None and tr <= 0:
        tr = None

    return {
        "names": names,
        "matrix": [[round(float(v), 6) for v in row] for row in matrix],
        "pairs": pairs,
        "n_timepoints": n_t,
        "tr_s": tr,
        "series": [[float(v) for v in s] for s in series],
        "warnings": warnings,
    }
