"""
Temporal preprocessing steps that stay in the Preprocessing tab.

Currently: slice-timing correction by Fourier phase shift.
(Band-pass filtering and confound regression belong to the Denoising tab and
live in ``pipelines.preprocessing`` until that tab is built.)
"""
from __future__ import annotations

import numpy as np

from pipelines._base import StepNotApplicableError, save_nifti

__all__ = ["slice_timing_fft", "slice_times_for_order", "slice_timing_correction"]


def slice_times_for_order(order: str, n_slices: int, tr: float) -> np.ndarray:
    """Acquisition offset (seconds within the TR) of each slice."""
    step = tr / float(n_slices)
    if order == "sequential_up":
        return np.arange(n_slices) * step
    if order == "sequential_down":
        return np.arange(n_slices)[::-1] * step
    if order == "interleaved_down":
        seq = np.concatenate([np.arange(n_slices - 1, -1, -2), np.arange(n_slices - 2, -1, -2)])
        times = np.zeros(n_slices)
        for i, s in enumerate(seq):
            times[s] = i * step
        return times
    # default: interleaved ascending (odd slices first)
    seq = np.concatenate([np.arange(0, n_slices, 2), np.arange(1, n_slices, 2)])
    times = np.zeros(n_slices)
    for i, s in enumerate(seq):
        times[s] = i * step
    return times


def slice_timing_fft(data: np.ndarray, slice_times_s, tr: float, ref_time_s: float) -> np.ndarray:
    """Shift every slice's time series onto ``ref_time_s`` by a Fourier phase shift.

    ``data`` is (x, y, z, t); ``slice_times_s[k]`` is the acquisition offset of
    slice k within the TR. The series is mirror-padded before the FFT so the
    shift does not wrap the end of the run onto its beginning.
    """
    nt = data.shape[3]
    out = np.empty_like(data, dtype=np.float32)
    for s in range(data.shape[2]):
        shift = (float(slice_times_s[s]) - float(ref_time_s)) / float(tr)
        sl = data[:, :, s, :].astype(np.float64)
        pad = np.concatenate([sl[..., ::-1], sl, sl[..., ::-1]], axis=-1)
        n = pad.shape[-1]
        f = np.fft.fftfreq(n)
        F = np.fft.fft(pad, axis=-1) * np.exp(-2j * np.pi * f * shift)
        out[:, :, s, :] = np.real(np.fft.ifft(F, axis=-1))[..., nt:2 * nt].astype(np.float32)
    return out


def slice_timing_correction(img, parameters, output_dir, out_name, base_name):
    data = np.asarray(img.dataobj, dtype=np.float32)
    if data.ndim != 4:
        raise StepNotApplicableError(
            "slice_timing",
            "Slice timing correction requires 4D time-series data; this image is "
            "3D structural and has no time dimension.",
        )

    n_slices = int(data.shape[2])
    if n_slices < 2:
        raise StepNotApplicableError(
            "slice_timing",
            f"The image has {n_slices} slice(s); there is no between-slice timing "
            "difference to correct.",
        )
    if data.shape[3] < 3:
        raise StepNotApplicableError(
            "slice_timing",
            f"Only {data.shape[3]} timepoint(s); a temporal shift needs at least 3.",
        )

    zooms = img.header.get_zooms()
    tr = float(parameters.get("tr") or (zooms[3] if len(zooms) > 3 else 0) or 2.0)
    if tr <= 0:
        tr = 2.0

    order = str(parameters.get("slice_order", "interleaved"))
    explicit = parameters.get("slice_times")
    if explicit:
        slice_times = np.asarray(explicit, dtype=np.float64)
        if slice_times.size != n_slices:
            raise StepNotApplicableError(
                "slice_timing",
                f"You supplied {slice_times.size} slice times but the image has "
                f"{n_slices} slices.",
            )
        order = "custom"
    else:
        slice_times = slice_times_for_order(order, n_slices, tr)

    ref_param = parameters.get("ref_slice", "middle")
    if isinstance(ref_param, (int, np.integer)) and not isinstance(ref_param, bool):
        ref_time = float(slice_times[int(ref_param) % n_slices])
    elif isinstance(ref_param, str) and ref_param.isdigit():
        ref_time = float(slice_times[int(ref_param) % n_slices])
    elif ref_param == "first":
        ref_time = float(slice_times.min())
    else:
        ref_time = float(np.median(slice_times))

    corrected = slice_timing_fft(data, slice_times, tr, ref_time)
    out_path = output_dir / out_name
    save_nifti(corrected, img.affine, img.header, out_path)

    return {
        "output_path": str(out_path),
        "metrics": {
            "n_slices": n_slices,
            "tr_s": round(tr, 4),
            "slice_order": order,
            "ref_time_s": round(ref_time, 4),
            "max_shift_s": round(float(np.abs(slice_times - ref_time).max()), 4),
            "mean_abs_change": round(float(np.abs(corrected - data).mean()), 4),
        },
        "sidecars": [],
        "note": (
            "Every slice was acquired at a different moment inside each TR. Each "
            "slice's time series was phase-shifted so that all slices now represent "
            f"the same instant ({ref_time:.3f} s into the TR)."
        ),
        "limitations": [
            "Niarb cannot read the true slice timing from a bare NIfTI, so it assumes "
            "the slice order you selected.",
            "If your acquisition was multiband or used a non-standard order, choose "
            "'custom' and paste the timings — otherwise this step moves the data the "
            "wrong way.",
        ],
    }
