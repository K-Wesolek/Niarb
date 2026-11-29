"""
The numbers behind the quality checks (SPEC-QC §3).

Nothing here invents a second definition of anything the pipeline already
computes: framewise displacement and the motion-parameter loader are
*re-exported* from ``pipelines._geometry`` so the QC panel, the notebook and
(in Phase 2) the denoising outlier detector all read the same FD from the same
``<base>_mc_motion.tsv``.
"""
from __future__ import annotations

import numpy as np

from pipelines._geometry import (  # noqa: F401  (the ONE implementation)
    MOTION_TSV_COLUMNS,
    framewise_displacement,
    load_motion_tsv,
    nmi,
)

__all__ = [
    "MOTION_TSV_COLUMNS",
    "framewise_displacement",
    "load_motion_tsv",
    "nmi",
    "fd",
    "dvars",
    "std_dvars",
    "tsnr",
    "cv",
    "global_signal",
    "brain_volume_ml",
    "edge_energy",
    "voxel_ml",
    "mean_volume",
]


def fd(motion_tsv, radius_mm: float = 50.0) -> np.ndarray:
    """Framewise displacement (Power et al. 2012) from a motion .tsv path."""
    return framewise_displacement(load_motion_tsv(motion_tsv), radius_mm=radius_mm)


def mean_volume(data: np.ndarray) -> np.ndarray:
    """The 3D volume a step's QC looks at: mean over time for 4D, as-is for 3D."""
    data = np.asarray(data)
    return data.mean(axis=3) if data.ndim == 4 else data


def dvars(data: np.ndarray, mask: np.ndarray | None = None) -> np.ndarray:
    """RMS of the volume-to-volume intensity change. ``dvars[0] == 0``."""
    data = np.asarray(data, dtype=np.float32)
    if data.ndim != 4 or data.shape[3] < 2:
        return np.zeros(1 if data.ndim != 4 else data.shape[3])
    ts = data[mask] if mask is not None else data.reshape(-1, data.shape[3])
    if ts.size == 0:
        return np.zeros(data.shape[3])
    d = np.diff(ts.astype(np.float64), axis=1)
    return np.concatenate([[0.0], np.sqrt((d ** 2).mean(axis=0))])


def std_dvars(data: np.ndarray, mask: np.ndarray | None = None) -> np.ndarray:
    """DVARS standardised by its own robust (median) level — unitless."""
    d = dvars(data, mask)
    body = d[1:]
    med = float(np.median(body)) if body.size else 0.0
    if med <= 0:
        return np.zeros_like(d)
    return d / med


def tsnr(data: np.ndarray, mask: np.ndarray | None = None) -> np.ndarray:
    """Per-voxel temporal SNR (mean/SD over time). Zero where SD == 0."""
    data = np.asarray(data, dtype=np.float32)
    if data.ndim != 4 or data.shape[3] < 2:
        return np.zeros(data.shape[:3] if data.ndim >= 3 else (1,))
    mean = data.mean(axis=3)
    sd = data.std(axis=3)
    out = np.zeros_like(mean, dtype=np.float32)
    good = sd > 0
    if mask is not None:
        good = good & mask
    out[good] = mean[good] / sd[good]
    return out


def cv(values: np.ndarray) -> float:
    """Coefficient of variation — the uniformity number bias correction moves."""
    v = np.asarray(values, dtype=np.float64)
    v = v[np.isfinite(v)]
    if v.size == 0:
        return 0.0
    m = v.mean()
    return float(v.std() / m) if m != 0 else 0.0


def global_signal(data: np.ndarray, mask: np.ndarray | None = None) -> np.ndarray:
    """Mean in-brain intensity per volume."""
    data = np.asarray(data, dtype=np.float32)
    if data.ndim != 4:
        return np.zeros(1)
    if mask is not None and mask.any():
        return data[mask].mean(axis=0).astype(np.float64)
    return data.mean(axis=(0, 1, 2)).astype(np.float64)


def voxel_ml(zooms) -> float:
    z = [float(v) if float(v) > 0 else 1.0 for v in list(zooms)[:3]]
    return float(np.prod(z)) / 1000.0


def brain_volume_ml(mask: np.ndarray, zooms) -> float:
    return float(np.asarray(mask).sum()) * voxel_ml(zooms)


def edge_energy(vol: np.ndarray, mask: np.ndarray | None = None) -> float:
    """Mean gradient magnitude — a cheap, honest smoothness proxy.

    This is NOT an AFNI ACF FWHM estimate and must never be reported as one.
    """
    v = np.asarray(vol, dtype=np.float64)
    if v.ndim != 3:
        v = mean_volume(v)
    g = np.gradient(v)
    mag = np.sqrt(sum(gi ** 2 for gi in g))
    if mask is not None and np.asarray(mask).any():
        return float(mag[np.asarray(mask, dtype=bool)].mean())
    return float(mag.mean())


def estimate_fwhm(data: np.ndarray, mask: np.ndarray, zooms) -> float | None:
    """Global smoothness in mm, after Forman et al. (1995) / AFNI's 3dFWHMx (classic).

    For a Gaussian random field, the variance of first differences along an
    axis relates to the field's FWHM: FWHM = dx * sqrt(-2 ln 2 / ln(1 - var(d) / (2 var))).
    4D input: each voxel's time series is demeaned and the estimate is made on
    the residuals (the noise), averaged over volumes — the standard practice.
    """
    data = np.asarray(data, dtype=np.float64)
    mask = np.asarray(mask, dtype=bool)
    if data.ndim == 4:
        vols = data - data.mean(axis=3, keepdims=True)
        step = max(1, vols.shape[3] // 20)
        frames = [vols[..., t] for t in range(0, vols.shape[3], step)]
    else:
        frames = [data - (data[mask].mean() if mask.any() else 0.0)]
    per_axis = [[], [], []]
    for v in frames:
        var = v[mask].var()
        if var <= 0:
            continue
        for ax in range(3):
            a = np.take(v, range(1, v.shape[ax]), axis=ax)
            b = np.take(v, range(0, v.shape[ax] - 1), axis=ax)
            mm = np.take(mask, range(1, mask.shape[ax]), axis=ax) & \
                np.take(mask, range(0, mask.shape[ax] - 1), axis=ax)
            if mm.sum() < 50:
                continue
            vd = (a - b)[mm].var()
            r = 1.0 - vd / (2.0 * var)
            if 0.0 < r < 1.0:
                per_axis[ax].append(float(zooms[ax]) * np.sqrt(-2.0 * np.log(2.0) / np.log(r)))
    vals = [np.median(p) for p in per_axis if p]
    return float(np.mean(vals)) if vals else None
