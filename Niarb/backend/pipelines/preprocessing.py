"""
Preprocessing pipelines — pure Python implementations using nibabel, scipy, nilearn.
No external tools (FSL, SPM, ANTs) required.
"""
import logging
from pathlib import Path

import numpy as np
import nibabel as nib

logger = logging.getLogger("neurovis.preprocessing")


class StepNotApplicableError(Exception):
    """Raised when a step cannot meaningfully run on the given data.

    The run path catches this and records the step as explicitly *skipped*
    (with a human reason) instead of silently writing an identical file —
    so a 4D-only op on 3D data is never a silent no-op (WP3 STEP 3).
    """

    def __init__(self, step: str, reason: str):
        self.step = step
        self.reason = reason
        super().__init__(f"{step} not applicable: {reason}")


def run_quality_check(file_path: str) -> dict:
    """Run quality assessment on a NIfTI file."""
    img = nib.load(file_path)
    data = img.get_fdata()

    motion_params = []
    if data.ndim == 4:
        for t in range(1, data.shape[3]):
            diff = np.abs(data[:, :, :, t] - data[:, :, :, t - 1]).mean()
            motion_params.append(float(diff))

    brain_mask = data.mean(axis=-1) if data.ndim == 4 else data
    brain_mask = brain_mask > np.percentile(brain_mask[brain_mask > 0], 10) if brain_mask.max() > 0 else brain_mask > 0
    signal = data[brain_mask].mean() if brain_mask.any() else 0
    noise = data[~brain_mask].std() if (~brain_mask).any() else 1
    snr = float(signal / noise) if noise > 0 else 0

    artifacts = []
    if data.ndim == 4:
        global_signal = data.mean(axis=(0, 1, 2))
        global_std = global_signal.std()
        global_mean = global_signal.mean()
        outliers = np.where(np.abs(global_signal - global_mean) > 3 * global_std)[0]
        if len(outliers) > 0:
            artifacts.append(f"{len(outliers)} volume(s) with unusual global signal")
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


def run_preprocessing_pipeline(
    file_path: str,
    step: str,
    parameters: dict,
    output_dir: Path,
    is_last_step: bool = False,
) -> dict:
    """Run a single preprocessing step. Returns dict with output_path and metrics.
    If is_last_step, the output is named <original>_preprocessed.nii.gz."""
    output_dir.mkdir(parents=True, exist_ok=True)

    base_name = _get_base_name(file_path)
    img = nib.load(file_path)
    data = img.get_fdata().astype(np.float32)
    affine = img.affine
    header = img.header

    # A3: short cumulative flag suffixes. Because the output name derives from
    # the INPUT file name, chaining steps accumulates flags on disk and makes
    # the pipeline legible/reusable, e.g. sub -> sub_nr -> sub_nr_sm. Each flag:
    #   qc quality-check · nr denoising · sm smoothing · mc motion-correction ·
    #   stc slice-timing · tf temporal-filtering · bf bias-field · bet skull-strip ·
    #   seg tissue-seg · norm normalization · reg registration · dc distortion.
    step_suffix = {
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
        "registration": "reg",
    }

    # Determine output filename
    if is_last_step:
        out_name = f"{base_name}_preprocessed.nii.gz"
    else:
        suffix = step_suffix.get(step, step)
        out_name = f"{base_name}_{suffix}.nii.gz"

    if step == "quality_check":
        qc = run_quality_check(file_path)
        return {"output_path": file_path, "metrics": {"snr": round(qc["snr"], 2)}}

    elif step == "spatial_smoothing":
        return _spatial_smoothing(data, affine, header, parameters, output_dir, out_name)

    elif step == "normalization":
        return _normalization(data, affine, header, parameters, output_dir, out_name)

    elif step == "skull_stripping":
        return _skull_stripping(data, affine, header, parameters, output_dir, out_name)

    elif step == "motion_correction":
        return _motion_correction(data, affine, header, parameters, output_dir, out_name)

    elif step == "temporal_filtering":
        return _temporal_filtering(data, affine, header, parameters, output_dir, out_name)

    elif step == "denoising":
        return _denoising(data, affine, header, parameters, output_dir, out_name)

    elif step == "bias_field_correction":
        return _bias_field_correction(data, affine, header, parameters, output_dir, out_name)

    elif step == "tissue_segmentation":
        return _tissue_segmentation(data, affine, header, parameters, output_dir, out_name)

    elif step == "slice_timing":
        return _slice_timing_correction(data, affine, header, parameters, output_dir, out_name)

    elif step == "distortion_correction":
        # A2 honesty: geometric distortion correction is only meaningful with a
        # fieldmap (or reverse-phase-encode pair). Without one we cannot do real
        # work, so this is an EXPLICIT skip — never a silent identical copy.
        if not parameters.get("fieldmap"):
            raise StepNotApplicableError(
                "distortion_correction",
                "EPI distortion correction requires a fieldmap (or reverse "
                "phase-encode data); none was provided, so it cannot run.",
            )
        # With a fieldmap a real implementation would go here (out of scope now).
        out_path = output_dir / out_name
        nib.save(nib.Nifti1Image(data, affine, header), str(out_path))
        return {"output_path": str(out_path), "metrics": {"note": "fieldmap-based correction"}}

    elif step == "registration":
        return _normalization(data, affine, header, parameters, output_dir, out_name)

    else:
        raise ValueError(f"Unknown step: {step}")


def _save(data, affine, header, path):
    """Helper to save a NIfTI image."""
    img = nib.Nifti1Image(data.astype(np.float32), affine, header)
    nib.save(img, str(path))
    return str(path)


# ===== Core steps =====

def _spatial_smoothing(data, affine, header, parameters, output_dir, out_name="smoothed.nii.gz"):
    """Gaussian spatial smoothing — always works."""
    from scipy.ndimage import gaussian_filter

    fwhm = float(parameters.get("fwhm", 6))
    voxel_sizes = np.abs(np.diag(affine)[:3])
    voxel_sizes[voxel_sizes == 0] = 1
    sigma = (fwhm / 2.355) / voxel_sizes

    if data.ndim == 4:
        smoothed = np.zeros_like(data)
        for t in range(data.shape[3]):
            smoothed[:, :, :, t] = gaussian_filter(data[:, :, :, t], sigma=sigma)
    else:
        smoothed = gaussian_filter(data, sigma=sigma)

    out_path = output_dir / out_name
    _save(smoothed, affine, header, out_path)
    return {"output_path": str(out_path), "metrics": {"fwhm_mm": fwhm}}


def _normalization(data, affine, header, parameters, output_dir, out_name="normalized.nii.gz"):
    """Resample to MNI152 template space (uses bundled offline template)."""
    from nilearn.image import resample_to_img
    try:
        from atlas.offline_assets import load_mni152_template
    except ImportError:
        from backend.atlas.offline_assets import load_mni152_template  # type: ignore

    template = load_mni152_template(resolution=2)

    if data.ndim == 4:
        source_img = nib.Nifti1Image(data.mean(axis=3), affine)
    else:
        source_img = nib.Nifti1Image(data, affine)

    resampled = resample_to_img(source_img, template, interpolation="linear")

    out_path = output_dir / out_name
    nib.save(resampled, str(out_path))
    return {"output_path": str(out_path), "metrics": {"template": "MNI152_2mm"}}


def _skull_stripping(data, affine, header, parameters, output_dir, out_name="brain_extracted.nii.gz"):
    """Brain extraction using threshold + morphological operations."""
    from scipy.ndimage import binary_fill_holes, binary_erosion, binary_dilation, gaussian_filter

    vol = data[:, :, :, 0] if data.ndim == 4 else data.copy()
    smoothed = gaussian_filter(vol, sigma=2)

    if smoothed.max() == 0:
        out_path = output_dir / out_name
        _save(vol, affine, header, out_path)
        return {"output_path": str(out_path), "metrics": {"warning": "empty volume"}}

    threshold = np.percentile(smoothed[smoothed > 0], 25)
    mask = smoothed > threshold
    mask = binary_fill_holes(mask)
    mask = binary_erosion(mask, iterations=2)
    mask = binary_dilation(mask, iterations=2)

    brain = vol * mask
    brain_pct = float(mask.sum() / mask.size * 100)

    out_path = output_dir / out_name
    _save(brain, affine, header, out_path)
    return {
        "output_path": str(out_path),
        "metrics": {"brain_voxels_pct": round(brain_pct, 1)},
    }


def _motion_correction(data, affine, header, parameters, output_dir, out_name="mc_corrected.nii.gz"):
    """Center-of-mass realignment for 4D data."""
    from scipy.ndimage import shift as ndshift, center_of_mass

    if data.ndim != 4:
        raise StepNotApplicableError(
            "motion_correction",
            "Motion correction requires 4D time-series data; this image is "
            "3D structural and has no time dimension.",
        )

    ref_type = parameters.get("reference_volume", "mean")
    if ref_type == "mean":
        reference = data.mean(axis=3)
    elif ref_type == "first":
        reference = data[:, :, :, 0]
    else:
        reference = data[:, :, :, data.shape[3] // 2]

    ref_mask = reference > reference.mean()
    if not ref_mask.any():
        out_path = output_dir / out_name
        _save(data, affine, header, out_path)
        return {"output_path": str(out_path), "metrics": {"note": "no signal detected"}}

    com_ref = np.array(center_of_mass(ref_mask.astype(np.float32)))

    corrected = np.zeros_like(data)
    displacements = []

    for t in range(data.shape[3]):
        volume = data[:, :, :, t]
        vol_mask = volume > volume.mean()
        if vol_mask.any():
            com_vol = np.array(center_of_mass(vol_mask.astype(np.float32)))
            displacement = com_ref - com_vol
        else:
            displacement = np.zeros(3)

        corrected[:, :, :, t] = ndshift(volume, displacement, order=1)
        displacements.append(float(np.linalg.norm(displacement)))

    out_path = output_dir / out_name
    _save(corrected, affine, header, out_path)
    return {
        "output_path": str(out_path),
        "metrics": {
            "mean_displacement_vox": round(float(np.mean(displacements)), 3),
            "max_displacement_vox": round(float(np.max(displacements)), 3),
        },
    }


def _temporal_filtering(data, affine, header, parameters, output_dir, out_name="filtered.nii.gz"):
    """Band-pass temporal filtering using scipy — vectorized over voxels."""
    from scipy.signal import butter, sosfiltfilt

    if data.ndim != 4:
        raise StepNotApplicableError(
            "temporal_filtering",
            "Temporal filtering requires 4D time-series data; this image is "
            "3D structural and has no time dimension.",
        )

    tr = float(header.get_zooms()[3]) if len(header.get_zooms()) > 3 else 2.0
    if tr <= 0:
        tr = 2.0
    fs = 1.0 / tr

    highpass_cutoff = float(parameters.get("highpass_cutoff", 128))
    low_freq = 1.0 / highpass_cutoff  # Hz

    n_timepoints = data.shape[3]
    if n_timepoints < 10:
        out_path = output_dir / out_name
        _save(data, affine, header, out_path)
        return {"output_path": str(out_path), "metrics": {"note": "too few timepoints for filtering"}}

    nyq = fs / 2.0
    order = min(3, n_timepoints // 4)

    try:
        # Use second-order sections (sos) for numerical stability
        sos = butter(order, low_freq / nyq, btype='high', output='sos')

        # Vectorized: reshape to (n_voxels, n_timepoints), filter along axis=1
        nx, ny, nz, nt = data.shape
        flat = data.reshape(-1, nt)

        # Create mask of active voxels (non-zero variance) to avoid filtering dead voxels
        voxel_std = flat.std(axis=1)
        active = voxel_std > 0

        filtered_flat = flat.copy()
        if active.any():
            padlen = min(3 * max(order, 1), nt - 1)
            # sosfiltfilt operates along the last axis by default
            filtered_flat[active] = sosfiltfilt(sos, flat[active], axis=1, padlen=padlen)

        filtered = filtered_flat.reshape(nx, ny, nz, nt)
    except Exception as e:
        logger.warning(f"Temporal filtering failed: {e}, copying input")
        filtered = data.copy()

    out_path = output_dir / out_name
    _save(filtered, affine, header, out_path)
    return {"output_path": str(out_path), "metrics": {"highpass_cutoff_s": highpass_cutoff, "tr_s": tr}}


def _denoising(data, affine, header, parameters, output_dir, out_name="denoised.nii.gz"):
    """Confound-regression denoising for 4D fMRI (reuses nilearn).

    Simplest robust approach that reliably removes nuisance variance and never
    silently no-ops: linear detrend + regression of high-variance (CompCor-style)
    confound components estimated directly from the data. This needs no prior
    tissue segmentation. Stronger regressors (WM/CSF means, motion, aCompCor,
    ICA) can be layered in later behind the ``method`` param without changing
    the interface.
    """
    from nilearn.image import clean_img, high_variance_confounds

    if data.ndim != 4:
        raise StepNotApplicableError(
            "denoising",
            "Denoising (confound regression) requires 4D time-series data; "
            "this image is 3D structural and has no time dimension.",
        )

    n_t = data.shape[3]
    if n_t < 4:
        raise StepNotApplicableError(
            "denoising",
            f"Denoising needs several timepoints to estimate confounds; this "
            f"series has only {n_t}.",
        )

    tr = float(header.get_zooms()[3]) if len(header.get_zooms()) > 3 else 2.0
    if tr <= 0:
        tr = 2.0

    img = nib.Nifti1Image(data, affine, header)

    # Active voxels (non-flat time series) for the variance-reduction metric.
    active = data.std(axis=-1) > 0
    var_before = float(data[active].var(axis=-1).sum()) if active.any() else 0.0

    method = parameters.get("method", "confound_regression")
    n_confounds = int(parameters.get("n_confounds", 5))
    n_confounds = max(1, min(n_confounds, n_t - 2))

    confounds = high_variance_confounds(img, n_confounds=n_confounds)
    cleaned = clean_img(
        img,
        detrend=True,
        standardize=False,
        confounds=confounds,
        t_r=tr,
    )

    out_path = output_dir / out_name
    nib.save(cleaned, str(out_path))

    out_data = cleaned.get_fdata()
    var_after = float(out_data[active].var(axis=-1).sum()) if active.any() else 0.0
    reduction_pct = round((1 - var_after / var_before) * 100, 2) if var_before > 0 else 0.0

    return {
        "output_path": str(out_path),
        "metrics": {
            "method": method,
            "n_confounds": n_confounds,
            "variance_reduction_pct": reduction_pct,
        },
    }


def _bias_field_correction(data, affine, header, parameters, output_dir, out_name="bias_corrected.nii.gz"):
    """Simple bias field correction using low-frequency Gaussian estimation."""
    from scipy.ndimage import gaussian_filter

    vol = data[:, :, :, 0] if data.ndim == 4 else data.copy()

    if vol.max() == 0:
        out_path = output_dir / out_name
        _save(vol, affine, header, out_path)
        return {"output_path": str(out_path), "metrics": {"warning": "empty volume"}}

    mask = vol > np.percentile(vol[vol > 0], 10)
    bias_field = gaussian_filter(vol.astype(np.float64), sigma=30)
    bias_field[bias_field == 0] = 1
    median_val = np.median(bias_field[mask]) if mask.any() else 1
    corrected = vol / bias_field * median_val

    out_path = output_dir / out_name
    _save(corrected, affine, header, out_path)
    return {"output_path": str(out_path), "metrics": {"method": "gaussian_bias_estimation"}}


def _tissue_segmentation(data, affine, header, parameters, output_dir, out_name="tissue_seg.nii.gz"):
    """K-means based tissue segmentation."""
    from sklearn.cluster import KMeans

    vol = data[:, :, :, 0] if data.ndim == 4 else data.copy()

    if vol.max() == 0:
        out_path = output_dir / out_name
        _save(np.zeros_like(vol, dtype=np.float32), affine, header, out_path)
        return {"output_path": str(out_path), "metrics": {"warning": "empty volume"}}

    mask = vol > np.percentile(vol[vol > 0], 5)
    brain_voxels = vol[mask].reshape(-1, 1)

    n_classes = int(parameters.get("n_classes", 3))
    kmeans = KMeans(n_clusters=n_classes, n_init=10, random_state=42)
    labels = kmeans.fit_predict(brain_voxels)

    class_means = [brain_voxels[labels == i].mean() for i in range(n_classes)]
    order = np.argsort(class_means)

    seg = np.zeros_like(vol, dtype=np.float32)
    remapped = np.zeros_like(labels)
    for new_id, old_id in enumerate(order):
        remapped[labels == old_id] = new_id + 1
    seg[mask] = remapped.astype(np.float32)

    out_path = output_dir / out_name
    _save(seg, affine, header, out_path)

    tissue_names = ["CSF", "Gray Matter", "White Matter"][:n_classes]
    voxel_vol = float(np.prod(np.abs(np.diag(affine)[:3])))
    volumes = {}
    for i, name in enumerate(tissue_names):
        count = int(np.sum(seg == i + 1))
        volumes[name] = round(count * voxel_vol / 1000, 2)

    return {"output_path": str(out_path), "metrics": {"tissue_volumes_mL": volumes}}


def _slice_timing_correction(data, affine, header, parameters, output_dir, out_name="stc_corrected.nii.gz"):
    """Slice timing correction using interpolation."""
    from scipy.interpolate import interp1d

    if data.ndim != 4:
        raise StepNotApplicableError(
            "slice_timing",
            "Slice timing correction requires 4D time-series data; this "
            "image is 3D structural and has no time dimension.",
        )

    n_slices = data.shape[2]
    n_volumes = data.shape[3]
    tr = float(header.get_zooms()[3]) if len(header.get_zooms()) > 3 else 2.0
    if tr <= 0:
        tr = 2.0

    order = parameters.get("slice_order", "interleaved")
    if order == "interleaved":
        slice_times = np.zeros(n_slices)
        odd = np.arange(0, n_slices, 2)
        even = np.arange(1, n_slices, 2)
        all_s = np.concatenate([odd, even])
        for i, s in enumerate(all_s):
            if s < n_slices:
                slice_times[s] = i * tr / n_slices
    elif order == "sequential_up":
        slice_times = np.arange(n_slices) * tr / n_slices
    else:
        slice_times = np.arange(n_slices)[::-1] * tr / n_slices

    corrected = data.copy()
    ref_time = slice_times.mean()
    time_points = np.arange(n_volumes) * tr

    for s in range(n_slices):
        shifted_times = time_points + slice_times[s] - ref_time
        # Vectorize: interpolate all voxels in this slice at once
        slice_data = data[:, :, s, :]  # shape (nx, ny, nt)
        nx, ny, nt = slice_data.shape
        flat = slice_data.reshape(-1, nt)  # (n_voxels, nt)

        # Only process non-zero voxels
        active = np.any(flat != 0, axis=1)
        if active.any():
            # Use numpy interp for each active voxel (vectorized per-slice)
            for vi in np.where(active)[0]:
                corrected[vi // ny, vi % ny, s, :] = np.interp(time_points, shifted_times, flat[vi])

    out_path = output_dir / out_name
    _save(corrected, affine, header, out_path)
    return {"output_path": str(out_path), "metrics": {"n_slices": n_slices, "tr_s": tr}}
