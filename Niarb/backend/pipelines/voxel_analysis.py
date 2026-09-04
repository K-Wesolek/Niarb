"""
Voxel-level functional connectivity on a single 4D fMRI scan.

Pure NumPy (no FSL/SPM). Two primitives power the Analysis panel:

  * seed_voxel_correlation — Pearson r of a seed voxel's BOLD time series with
    every other voxel → a correlation ("F") map, optionally thresholded, saved
    as a NIfTI so the viewer can overlay it.
  * voxel_timeseries — raw BOLD time series for one or more voxels, so the UI
    can plot voxel-vs-voxel (scatter) or intensity-over-time charts.

"F map" here follows the app's educational framing: the map IS the correlation
between voxel strengths; the F statistic is derived from r for those who want a
significance view (F = r^2 (n-2) / (1-r^2), df = 1, n-2).
"""
from __future__ import annotations

from pathlib import Path

import numpy as np
import nibabel as nib


class NotFourDimensional(ValueError):
    """Raised when a voxel-level analysis is asked of non-4D data."""


def _load_4d(file_path: str):
    img = nib.load(file_path)
    data = img.get_fdata().astype(np.float32)
    if data.ndim != 4:
        raise NotFourDimensional(
            f"Voxel-level connectivity requires 4D time-series data; got {data.ndim}D."
        )
    return img, data


def _check_ijk(ijk, shape) -> tuple[int, int, int]:
    i, j, k = (int(round(v)) for v in ijk)
    nx, ny, nz = shape[:3]
    if not (0 <= i < nx and 0 <= j < ny and 0 <= k < nz):
        raise IndexError(f"Voxel {(i, j, k)} out of bounds for volume {shape[:3]}.")
    return i, j, k


def seed_voxel_correlation(
    file_path: str,
    seed_ijk,
    threshold: float = 0.0,
    output_dir: str | Path | None = None,
    out_name: str | None = None,
) -> dict:
    """Correlate a seed voxel's time series with every voxel.

    Returns the saved correlation-map path plus summary stats. ``threshold`` is
    applied to the absolute correlation |r| (voxels below are set to 0 in the
    saved map), so the user can suppress weak/noisy correlations.
    """
    img, data = _load_4d(file_path)
    nx, ny, nz, nt = data.shape
    i, j, k = _check_ijk(seed_ijk, data.shape)

    seed = data[i, j, k, :].astype(np.float64)
    seed_c = seed - seed.mean()
    seed_norm = np.linalg.norm(seed_c)
    if seed_norm == 0:
        raise ValueError("Seed voxel has no signal (flat time series); pick another voxel.")

    flat = data.reshape(-1, nt).astype(np.float64)
    flat_c = flat - flat.mean(axis=1, keepdims=True)
    denom = np.linalg.norm(flat_c, axis=1) * seed_norm

    # Full correlation over brain voxels; non-brain (flat) voxels are NaN so the
    # viewer renders them transparent. We DON'T bake the threshold into the map —
    # the map keeps the real r everywhere in the brain, and the viewer applies
    # the threshold as a display cutoff (cal_min), FSLeyes-style. That way moving
    # the threshold is instant and the background never gets tinted.
    active = denom > 0
    r = np.full(flat.shape[0], np.nan, dtype=np.float64)
    r[active] = np.clip((flat_c[active] @ seed_c) / denom[active], -1.0, 1.0)
    rmap = r.reshape(nx, ny, nz)  # brain = r in [-1,1], background = NaN

    thr = float(threshold)
    thresholded = rmap.astype(np.float32)

    # Save as NIfTI in the input's space for overlay.
    out_dir = Path(output_dir) if output_dir else Path(file_path).parent
    out_dir.mkdir(parents=True, exist_ok=True)
    if not out_name:
        base = Path(file_path).name
        for ext in (".nii.gz", ".nii"):
            if base.endswith(ext):
                base = base[: -len(ext)]
                break
        out_name = f"{base}_seedcorr_{i}-{j}-{k}.nii.gz"
    out_path = out_dir / out_name
    # IMPORTANT: do NOT reuse the input header — its datatype is often an integer
    # (e.g. int16), which would cast our float r-values and turn the NaN mask
    # into 0 (re-tinting the whole volume). A fresh float32 image keeps NaN.
    out_img = nib.Nifti1Image(thresholded, img.affine)
    out_img.header.set_data_dtype(np.float32)
    nib.save(out_img, str(out_path))

    # Suprathreshold count over brain voxels (NaN background compares False).
    with np.errstate(invalid="ignore"):
        supra_count = int(np.count_nonzero(np.abs(rmap) >= thr)) if thr > 0 \
            else int(np.count_nonzero(np.abs(rmap) > 0))
    # F statistic at the peak (excluding the seed's own r=1).
    r_no_seed = rmap.copy()
    r_no_seed[i, j, k] = np.nan
    r_peak = float(np.nanmax(np.abs(r_no_seed)))
    f_peak = (
        float(r_peak**2 * (nt - 2) / (1 - r_peak**2))
        if r_peak < 1.0 and nt > 2
        else 0.0
    )

    return {
        "output_path": str(out_path),
        "seed": [i, j, k],
        "threshold": thr,
        "n_timepoints": int(nt),
        "n_voxels_suprathreshold": supra_count,
        "r_max": float(np.nanmax(rmap)),
        "r_min": float(np.nanmin(rmap)),
        "r_peak_excluding_seed": r_peak,
        "f_peak": f_peak,
    }


def voxel_timeseries(file_path: str, voxels) -> dict:
    """Return BOLD time series for one or more voxels (for charts).

    ``voxels`` is a list of [i, j, k]. Also returns the Pearson r between the
    first two voxels when at least two are given (for the scatter view).
    """
    img, data = _load_4d(file_path)
    nt = data.shape[3]
    tr = float(img.header.get_zooms()[3]) if len(img.header.get_zooms()) > 3 else None
    if tr is not None and tr <= 0:
        tr = None

    series = []
    for v in voxels:
        i, j, k = _check_ijk(v, data.shape)
        ts = data[i, j, k, :].astype(np.float64)
        series.append({"voxel": [i, j, k], "values": [float(x) for x in ts]})

    pairwise_r = None
    if len(series) >= 2:
        a = np.asarray(series[0]["values"])
        b = np.asarray(series[1]["values"])
        ac, bc = a - a.mean(), b - b.mean()
        denom = np.linalg.norm(ac) * np.linalg.norm(bc)
        pairwise_r = float(np.clip((ac @ bc) / denom, -1.0, 1.0)) if denom > 0 else 0.0

    return {
        "n_timepoints": int(nt),
        "tr_s": tr,
        "series": series,
        "pairwise_r": pairwise_r,
    }
