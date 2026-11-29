"""
Preprocessing dispatch — pure Python (nibabel, scipy, nilearn, scikit-learn).
No external tools (FSL, SPM, ANTs) required, no network at runtime.

The individual steps live in sibling modules:

    _base.py            StepNotApplicableError, assert_changed, brain_mask_for
    _geometry.py        rigid/affine geometry, NMI, framewise displacement
    steps_spatial.py    bias field, brain extraction, smoothing, segmentation
    steps_align.py      motion correction, coregistration, normalization
    steps_temporal.py   slice timing

Every step returns the extended contract (SPEC-PREPROCESSING §2.0)::

    {output_path, metrics, sidecars[], changed{}, note, limitations[]}

``changed`` is added here, by the dispatcher, for every step that writes a
volume — it is the machine-checkable proof that the step was not a no-op.
"""
from __future__ import annotations

import logging
from pathlib import Path

import numpy as np
import nibabel as nib

from pipelines._base import (  # noqa: F401  (re-exported for callers)
    StepNotApplicableError,
    assert_changed,
    brain_mask_for,
    jsonable,
    save_nifti,
)
from pipelines._geometry import framewise_displacement, load_motion_tsv  # noqa: F401
from pipelines import steps_align, steps_spatial, steps_temporal

logger = logging.getLogger("neurovis.preprocessing")

# A3: short cumulative flag suffixes. Because the output name derives from the
# INPUT file name, chaining steps accumulates flags on disk and makes the
# pipeline legible/reusable, e.g. sub -> sub_stc -> sub_stc_mc.
STEP_SUFFIX = {
    "spatial_smoothing": "sm",
    "normalization": "norm",
    "skull_stripping": "bet",
    "motion_correction": "mc",
    "temporal_filtering": "tf",
    "denoising": "nr",
    "bias_field_correction": "bf",
    "tissue_segmentation": "seg",
    "slice_timing": "stc",
    "distortion_correction": "dc",
    "coregistration": "coreg",
    "registration": "reg",
}

# Kept under the old name so existing imports keep working.
step_suffix = STEP_SUFFIX


# ===== 2.1 quality check (report only — never writes a volume) =====

def run_quality_check(file_path: str) -> dict:
    """Assess data quality. Reports numbers; never modifies or writes data."""
    img = nib.load(file_path)
    data = np.asarray(img.dataobj, dtype=np.float32)
    zooms = [float(z) for z in img.header.get_zooms()]

    motion_params = []
    if data.ndim == 4:
        for t in range(1, data.shape[3]):
            diff = np.abs(data[:, :, :, t] - data[:, :, :, t - 1]).mean()
            motion_params.append(float(diff))

    ref = data.mean(axis=-1) if data.ndim == 4 else data
    if ref.max() > 0:
        brain_mask = ref > np.percentile(ref[ref > 0], 10)
    else:
        brain_mask = ref > 0
    signal = float(data[brain_mask].mean()) if brain_mask.any() else 0.0
    noise = float(data[~brain_mask].std()) if (~brain_mask).any() else 1.0
    snr = float(signal / noise) if noise > 0 else 0.0

    tsnr_median = None
    dvars_median = None
    n_vols_global_outlier = 0
    n_timepoints = int(data.shape[3]) if data.ndim == 4 else 1
    tr_s = float(zooms[3]) if len(zooms) > 3 and zooms[3] > 0 else None

    artifacts = []
    if data.ndim == 4 and brain_mask.any():
        ts = data[brain_mask]                       # (n_vox, n_t)
        sd = ts.std(axis=1)
        good = sd > 0
        if good.any():
            tsnr_median = float(np.median(ts[good].mean(axis=1) / sd[good]))
        if ts.shape[1] > 1:
            d = np.diff(ts, axis=1)
            dvars = np.sqrt((d ** 2).mean(axis=0))
            dvars_median = float(np.median(dvars))
        global_signal = data.mean(axis=(0, 1, 2))
        gs_std = float(global_signal.std())
        gs_mean = float(global_signal.mean())
        if gs_std > 0:
            outliers = np.where(np.abs(global_signal - gs_mean) > 3 * gs_std)[0]
            n_vols_global_outlier = int(len(outliers))
            if n_vols_global_outlier:
                artifacts.append(f"{n_vols_global_outlier} volume(s) with unusual global signal")
    if snr < 10:
        artifacts.append("Low signal-to-noise ratio detected")

    recommendations = []
    if motion_params and max(motion_params) > 1.0:
        recommendations.append("Motion correction recommended")
    if snr < 20:
        recommendations.append("Spatial smoothing recommended")
    if not recommendations:
        recommendations.append("Data quality looks good")

    return {
        "motion_params": motion_params[:100],
        "snr": snr,
        "snr_note": (
            "signal = mean inside a 10th-percentile brain mask, noise = SD outside "
            "it. This is a rough proxy, not an fBIRN SNR."
        ),
        "tsnr_median": tsnr_median,
        "dvars_median": dvars_median,
        "n_vols_global_outlier": n_vols_global_outlier,
        "voxel_size_mm": [round(z, 3) for z in zooms[:3]],
        "n_timepoints": n_timepoints,
        "tr_s": tr_s,
        "artifacts": artifacts,
        "recommendations": recommendations,
    }


def _get_base_name(file_path: str) -> str:
    """Extract base name from a NIfTI file path, stripping .nii/.nii.gz."""
    name = Path(file_path).name
    if name.endswith(".nii.gz"):
        return name[:-7]
    if name.endswith(".nii"):
        return name[:-4]
    return name


def _save(data, affine, header, path):
    """Back-compat alias for the shared NIfTI writer."""
    return save_nifti(data, affine, header, path)


# ===== dispatcher =====

def run_preprocessing_pipeline(
    file_path: str,
    step: str,
    parameters: dict,
    output_dir: Path,
    is_last_step: bool = False,
    progress_cb=None,
) -> dict:
    """Run a single preprocessing step.

    Returns ``{output_path, metrics, sidecars, changed, note, limitations}``
    (``output_path`` is absent and ``report`` is True for ``quality_check``).
    If ``is_last_step``, the output name keeps the step flag and appends
    ``_preprocessed`` (``<original>_<flags>_preprocessed.nii.gz``).
    ``progress_cb(fraction, message)`` is called by the long steps.
    """
    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    base_name = _get_base_name(file_path)
    img = nib.load(file_path)
    parameters = dict(parameters or {})

    if step == "quality_check":
        qc = run_quality_check(file_path)
        # Metrics stay scalar so the UI can render them in one row; the full
        # report (including the per-volume motion proxy and the text lists) is
        # returned separately under "quality".
        metrics = {
            "snr": round(float(qc["snr"]), 2),
            "tsnr_median": qc["tsnr_median"],
            "dvars_median": qc["dvars_median"],
            "n_vols_global_outlier": qc["n_vols_global_outlier"],
            "n_timepoints": qc["n_timepoints"],
            "tr_s": qc["tr_s"],
            "voxel_size_mm": qc["voxel_size_mm"],
        }
        return jsonable({
            "report": True,
            "metrics": metrics,
            "quality": qc,
            "sidecars": [],
            "note": (
                "Inspected the data and reported quality numbers. Nothing was "
                "modified and no new file was written — this step is a measurement, "
                "not a transformation."
            ),
            "limitations": [
                "The SNR here is a rough proxy computed from inside/outside a "
                "percentile brain mask, not an fBIRN SNR.",
            ],
        })

    suffix = STEP_SUFFIX.get(step, step)
    # A3: every step appends its own flag, so the filename is a readable record of
    # the pipeline. The final file additionally carries "_preprocessed" as the
    # marker of the pipeline end -- it never replaces the step's own flag.
    out_name = (
        f"{base_name}_{suffix}_preprocessed.nii.gz" if is_last_step
        else f"{base_name}_{suffix}.nii.gz"
    )

    if step == "spatial_smoothing":
        result = steps_spatial.spatial_smoothing(img, parameters, output_dir, out_name, base_name)
    elif step == "bias_field_correction":
        result = steps_spatial.bias_field_correction(img, parameters, output_dir, out_name, base_name)
    elif step == "skull_stripping":
        result = steps_spatial.brain_extraction(
            img, parameters, output_dir, out_name, base_name, progress_cb=progress_cb
        )
    elif step == "tissue_segmentation":
        result = steps_spatial.tissue_segmentation(img, parameters, output_dir, out_name, base_name)
    elif step == "slice_timing":
        result = steps_temporal.slice_timing_correction(img, parameters, output_dir, out_name, base_name)
    elif step == "motion_correction":
        result = steps_align.motion_correction(
            img, parameters, output_dir, out_name, base_name, progress_cb=progress_cb
        )
    elif step == "coregistration":
        result = steps_align.coregistration(
            img, parameters, output_dir, out_name, base_name, progress_cb=progress_cb
        )
    elif step == "normalization":
        result = steps_align.normalization(
            img, parameters, output_dir, out_name, base_name, progress_cb=progress_cb
        )
    elif step == "temporal_filtering":
        result = _temporal_filtering(img, parameters, output_dir, out_name, base_name)
    elif step == "denoising":
        result = _denoising(img, parameters, output_dir, out_name, base_name)
    elif step == "distortion_correction":
        result = _distortion_correction(img, parameters, output_dir, out_name, base_name)
    elif step == "registration":
        raise StepNotApplicableError(
            "registration",
            "The generic 'registration' step has been replaced by the explicit "
            "Coregistration (align to another scan) and Normalization (align to "
            "MNI152) steps, which say plainly what they align to.",
        )
    else:
        raise ValueError(f"Unknown step: {step}")

    # ---- No-op proof. Mandatory for every step that writes a volume.
    out_path = result.get("output_path")
    if out_path and Path(out_path).exists() and "changed" not in result:
        before = np.asarray(img.dataobj, dtype=np.float32)
        out_img = nib.load(out_path)
        after = np.asarray(out_img.dataobj, dtype=np.float32)
        result["changed"] = assert_changed(
            before, after, step,
            affine_before=img.affine, affine_after=out_img.affine,
        )
        del before, after

    if result.get("changed") is None:
        result.pop("changed", None)
    result.setdefault("sidecars", [])
    result.setdefault("note", "")
    result.setdefault("limitations", [])
    return jsonable(result)


# ===== steps that will move to the Denoising tab (kept reachable) =====

def _temporal_filtering(img, parameters, output_dir, out_name, base_name):
    """High-pass temporal filtering. Fails loudly — never falls back to a copy."""
    from scipy.signal import butter, sosfiltfilt

    data = np.asarray(img.dataobj, dtype=np.float32)
    if data.ndim != 4:
        raise StepNotApplicableError(
            "temporal_filtering",
            "Temporal filtering requires 4D time-series data; this image is "
            "3D structural and has no time dimension.",
        )

    zooms = img.header.get_zooms()
    tr = float(zooms[3]) if len(zooms) > 3 else 2.0
    if tr <= 0:
        tr = 2.0
    fs = 1.0 / tr

    highpass_cutoff = float(parameters.get("highpass_cutoff", 128))
    if highpass_cutoff <= 0:
        raise StepNotApplicableError(
            "temporal_filtering",
            "The high-pass cutoff must be greater than 0 s.",
        )
    low_freq = 1.0 / highpass_cutoff

    nt = int(data.shape[3])
    if nt < 10:
        raise StepNotApplicableError(
            "temporal_filtering",
            f"Filtering needs at least 10 timepoints to be meaningful; this series "
            f"has {nt}.",
        )

    nyq = fs / 2.0
    if low_freq >= nyq:
        raise StepNotApplicableError(
            "temporal_filtering",
            f"A {highpass_cutoff:g} s high-pass cutoff ({low_freq:.4f} Hz) is at or "
            f"above the Nyquist frequency ({nyq:.4f} Hz) for TR = {tr:g} s.",
        )
    order = max(1, min(3, nt // 4))

    # No silent identity fallback: if the filter cannot be built or applied, the
    # step fails loudly rather than writing back its own input (CLAUDE.md §2.1).
    sos = butter(order, low_freq / nyq, btype="high", output="sos")
    nx, ny, nz, _ = data.shape
    flat = data.reshape(-1, nt)
    voxel_std = flat.std(axis=1)
    active = voxel_std > 0
    if not active.any():
        raise StepNotApplicableError(
            "temporal_filtering",
            "Every voxel time series is flat; there is no temporal variance to filter.",
        )
    filtered_flat = flat.copy()
    padlen = min(3 * max(order, 1), nt - 1)
    filtered_flat[active] = sosfiltfilt(sos, flat[active], axis=1, padlen=padlen).astype(np.float32)
    filtered = filtered_flat.reshape(nx, ny, nz, nt)

    out_path = output_dir / out_name
    save_nifti(filtered, img.affine, img.header, out_path)
    return {
        "output_path": str(out_path),
        "metrics": {
            "highpass_cutoff_s": highpass_cutoff,
            "tr_s": tr,
            "filter_order": int(order),
            "n_active_voxels": int(active.sum()),
        },
        "sidecars": [],
        "note": (
            "Removed slow drift below "
            f"{low_freq:.4f} Hz (a {highpass_cutoff:g} s period) from every voxel "
            "time series with a zero-phase Butterworth high-pass filter."
        ),
        "limitations": [
            "High-pass only — physiological noise above the BOLD band is not touched here.",
            "Filtering after confound regression can reintroduce noise; keep the order "
            "of your denoising steps in mind.",
        ],
    }


def _denoising(img, parameters, output_dir, out_name, base_name):
    """Confound-regression denoising for 4D fMRI.

    The implementation moved to ``pipelines.denoising.confound_regression``
    when the Denoising tab landed (SPEC-DENOISING §1). This id stays reachable
    so recorded sessions replay and nothing that worked before was lost; the
    band-pass, outlier detection and censoring live in the tab, not here.
    """
    from pipelines import denoising as _denoise_mod

    return _denoise_mod.confound_regression(
        img, parameters, output_dir, out_name, base_name
    )


def _distortion_correction(img, parameters, output_dir, out_name, base_name):
    """EPI distortion correction — honest about needing a fieldmap."""
    if not parameters.get("fieldmap"):
        raise StepNotApplicableError(
            "distortion_correction",
            "EPI distortion correction requires a fieldmap (or reverse "
            "phase-encode data); none was provided, so it cannot run.",
        )
    raise StepNotApplicableError(
        "distortion_correction",
        "Fieldmap-based unwarping is not implemented in Niarb yet. Rather than "
        "copy your data unchanged and call it corrected, this step refuses to "
        "run — use FSL topup/fugue or SPM FieldMap for real distortion correction.",
    )
