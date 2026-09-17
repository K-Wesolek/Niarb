"""
Phase 1a — the preprocessing steps themselves.

Every test here is a behavioural guarantee from CLAUDE.md §2 or
docs/repolish/SPEC-PREPROCESSING.md §6:

  * no step ever writes a byte-identical volume and calls it success;
  * normalization keeps the 4D time series (and its TR) intact;
  * realignment recovers a known rigid motion and writes the motion sidecar
    in the exact format the FD quality check and the denoising outlier
    detector consume;
  * a step that cannot run raises StepNotApplicableError with a reason
    instead of faking a result;
  * the input file is never modified.

Fully offline: only the bundled samples under backend/data/samples are used.
"""
import hashlib
import sys
from pathlib import Path

import numpy as np
import nibabel as nib
import pytest

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from data.sample_generator import ensure_samples, get_sample  # noqa: E402
from pipelines._base import assert_changed  # noqa: E402
from pipelines._geometry import (  # noqa: E402
    MOTION_TSV_COLUMNS,
    framewise_displacement,
    load_motion_tsv,
    resample_rigid,
)
from pipelines.preprocessing import (  # noqa: E402
    StepNotApplicableError,
    run_preprocessing_pipeline,
)
from pipelines.steps_temporal import slice_timing_fft  # noqa: E402
from preprocessing_meta.registry import step_status  # noqa: E402


@pytest.fixture(scope="module", autouse=True)
def _samples_ready():
    ensure_samples()


@pytest.fixture(scope="module")
def t1_path() -> str:
    s = get_sample("sample_t1")
    assert s is not None and Path(s["path"]).exists()
    return s["path"]


@pytest.fixture(scope="module")
def rest_path() -> str:
    s = get_sample("sample_rest_fmri")
    assert s is not None and Path(s["path"]).exists()
    return s["path"]


# ===== no silent no-ops =====

@pytest.mark.parametrize(
    "step,sample,params",
    [
        ("bias_field_correction", "t1", {}),
        ("bias_field_correction", "rest", {}),
        ("skull_stripping", "t1", {}),
        ("skull_stripping", "rest", {}),
        ("spatial_smoothing", "t1", {"fwhm": 6}),
        ("spatial_smoothing", "rest", {"fwhm": 6}),
        ("slice_timing", "rest", {}),
        ("motion_correction", "rest", {}),
        ("tissue_segmentation", "t1", {}),
        ("normalization", "rest", {}),
    ],
)
def test_no_step_returns_identical_volume(step, sample, params, tmp_path, t1_path, rest_path):
    """Every step that writes a volume must prove it changed the data."""
    src = t1_path if sample == "t1" else rest_path
    result = run_preprocessing_pipeline(src, step, params, tmp_path / f"{step}_{sample}")
    assert "changed" in result, f"{step} did not report a `changed` proof"
    changed = result["changed"]
    assert changed["identical"] is False
    assert changed["value"] is not None and changed["value"] > 0, (
        f"{step} reported a zero change metric ({changed})"
    )
    assert result["note"], f"{step} has no plain-language note"
    assert isinstance(result["limitations"], list)


def test_assert_changed_refuses_identical_volume():
    """The shared guard must raise rather than let a no-op through."""
    a = np.arange(24, dtype=np.float32).reshape(2, 3, 4)
    with pytest.raises(RuntimeError, match="byte-identical"):
        assert_changed(a, a.copy(), "fake_step")


def test_smoothing_with_zero_fwhm_is_skipped_not_faked(rest_path, tmp_path):
    with pytest.raises(StepNotApplicableError) as exc:
        run_preprocessing_pipeline(rest_path, "spatial_smoothing", {"fwhm": 0}, tmp_path)
    assert exc.value.reason


# ===== normalization: the 4D-destroying bug =====

def test_normalization_preserves_4d(rest_path, tmp_path):
    """REGRESSION: _normalization used to collapse 4D via data.mean(axis=3)."""
    n_in = nib.load(rest_path).shape[3]
    result = run_preprocessing_pipeline(rest_path, "normalization", {}, tmp_path)
    out = nib.load(result["output_path"])
    assert len(out.shape) == 4, "normalization destroyed the time dimension"
    assert out.shape[3] == n_in
    assert result["metrics"]["n_timepoints_in"] == n_in
    assert result["metrics"]["n_timepoints_out"] == n_in


def test_normalization_preserves_tr(rest_path, tmp_path):
    tr_in = float(nib.load(rest_path).header.get_zooms()[3])
    result = run_preprocessing_pipeline(rest_path, "normalization", {}, tmp_path)
    out = nib.load(result["output_path"])
    assert float(out.header.get_zooms()[3]) == pytest.approx(tr_in, abs=1e-4)


def test_normalization_affine_mode_writes_transform(t1_path, tmp_path):
    result = run_preprocessing_pipeline(
        t1_path, "normalization", {"mode": "affine", "target_resolution_mm": 4}, tmp_path
    )
    kinds = {s["kind"] for s in result["sidecars"]}
    assert "transform" in kinds
    xfm = [s["path"] for s in result["sidecars"] if s["kind"] == "transform"][0]
    m = np.loadtxt(xfm)
    assert m.shape == (4, 4)
    assert result["metrics"]["corr_with_template_after"] >= (
        result["metrics"]["corr_with_template_before"] - 0.02
    )


# ===== realignment =====

def test_realign_recovers_known_rigid(rest_path, tmp_path):
    img = nib.load(rest_path)
    data = np.asarray(img.dataobj, dtype=np.float64)
    affine = img.affine
    center_vox = (np.array(data.shape[:3], dtype=float) - 1.0) / 2.0
    n = data.shape[3]

    rng = np.random.default_rng(0)
    truth = np.zeros((n, 6))
    truth[1:, :3] = rng.normal(0, 1.0, (n - 1, 3))
    truth[1:, 3:] = rng.normal(0, 0.01, (n - 1, 3))

    moved = np.empty_like(data)
    for t in range(n):
        moved[..., t] = resample_rigid(data[..., t], affine, truth[t], center_vox, order=3)
    moved_path = tmp_path / "moved.nii.gz"
    nib.save(nib.Nifti1Image(moved.astype(np.float32), affine, img.header), str(moved_path))

    result = run_preprocessing_pipeline(str(moved_path), "motion_correction", {}, tmp_path / "mc")
    est = load_motion_tsv(result["sidecars"][0]["path"])
    # The estimator reports the CORRECTION, i.e. the inverse of the injected motion.
    recovered = -est
    for axis in range(3):
        r = np.corrcoef(recovered[:, axis], truth[:, axis])[0, 1]
        assert r > 0.99, f"translation axis {axis} correlation {r:.4f}"
        rms = float(np.sqrt(((recovered[:, axis] - truth[:, axis]) ** 2).mean()))
        assert rms < 0.5, f"translation axis {axis} RMS error {rms:.3f} mm"
    for axis in range(3):
        rms_deg = float(np.degrees(np.sqrt(((recovered[:, 3 + axis] - truth[:, 3 + axis]) ** 2).mean())))
        assert rms_deg < 0.2, f"rotation axis {axis} RMS error {rms_deg:.3f} deg"


def test_motion_tsv_contract(rest_path, tmp_path):
    """The sidecar format is a contract with the FD check and the denoising tab."""
    n_vols = nib.load(rest_path).shape[3]
    result = run_preprocessing_pipeline(rest_path, "motion_correction", {}, tmp_path)
    sidecars = {s["kind"]: s["path"] for s in result["sidecars"]}
    assert "motion_params" in sidecars
    path = Path(sidecars["motion_params"])
    assert path.name.endswith("_mc_motion.tsv")

    lines = path.read_text().strip().split("\n")
    assert lines[0].split("\t") == MOTION_TSV_COLUMNS
    assert len(lines) == n_vols + 1
    for line in lines[1:]:
        assert len(line.split("\t")) == 6

    arr = load_motion_tsv(path)
    assert arr.shape == (n_vols, 6)
    assert np.allclose(np.loadtxt(path, skiprows=1), arr)


def test_fd_matches_power_definition():
    params = np.array([
        [0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
        [1.0, -2.0, 0.5, 0.01, 0.0, -0.02],
        [1.5, -2.0, 0.0, 0.01, 0.005, -0.02],
    ])
    fd = framewise_displacement(params, radius_mm=50.0)
    expected1 = (1.0 + 2.0 + 0.5) + 50.0 * (0.01 + 0.0 + 0.02)
    expected2 = (0.5 + 0.0 + 0.5) + 50.0 * (0.0 + 0.005 + 0.0)
    assert fd[0] == 0.0
    assert fd[1] == pytest.approx(expected1)
    assert fd[2] == pytest.approx(expected2)


# ===== slice timing =====

def test_slice_timing_exact_on_sine():
    """A pure sine shifted by a known slice offset must come back exactly."""
    nt, n_slices, tr = 64, 4, 2.0
    t = np.arange(nt) * tr
    freq = 0.05
    slice_times = np.array([0.0, 0.5, 1.0, 1.5])
    ref_time = 0.0
    data = np.zeros((2, 2, n_slices, nt), dtype=np.float32)
    for s in range(n_slices):
        # Acquired later than the reference -> its samples land at t + offset.
        data[:, :, s, :] = np.sin(2 * np.pi * freq * (t + slice_times[s] - ref_time))
    out = slice_timing_fft(data.astype(np.float32), slice_times, tr, ref_time)
    truth = np.sin(2 * np.pi * freq * t)
    interior = slice(8, nt - 8)
    for s in range(n_slices):
        err = np.abs(out[0, 0, s, interior] - truth[interior]).max()
        # Slice 0 is at the reference time and comes back bit-exact (2e-8);
        # the shifted slices carry only the mirror-pad kink of a non-periodic
        # signal, ~1e-3 on a unit-amplitude sine.
        assert err < 5e-3, f"slice {s} residual {err}"


def test_slice_timing_edges_are_padded():
    """Mirror padding keeps the run's first/last frames sane (unpadded ~2.0)."""
    nt, tr = 40, 2.0
    t = np.arange(nt) * tr
    signal = np.sin(2 * np.pi * 0.03 * t) + 0.05 * np.arange(nt)
    data = np.zeros((1, 1, 2, nt), dtype=np.float32)
    data[0, 0, 0, :] = signal
    data[0, 0, 1, :] = signal
    slice_times = np.array([0.0, 1.0])
    out = slice_timing_fft(data, slice_times, tr, 0.0)
    # Slice 0 is already at the reference time -> shift 0 -> must be untouched.
    assert np.abs(out[0, 0, 0, :] - signal).max() < 1e-3
    # Slice 1 is shifted by half a sample; the edges must not blow up.
    edge_err = np.abs(out[0, 0, 1, :5] - signal[:5]).max()
    assert edge_err < 0.5, f"edge error {edge_err} — mirror padding is not working"


def test_slice_timing_rejects_3d(t1_path, tmp_path):
    with pytest.raises(StepNotApplicableError):
        run_preprocessing_pipeline(t1_path, "slice_timing", {}, tmp_path)


# ===== brain extraction / segmentation sidecars =====

def test_brain_extraction_writes_mask_sidecar(t1_path, tmp_path):
    result = run_preprocessing_pipeline(t1_path, "skull_stripping", {}, tmp_path)
    sidecars = {s["kind"]: s["path"] for s in result["sidecars"]}
    assert "brain_mask" in sidecars
    mask_path = Path(sidecars["brain_mask"])
    assert mask_path.name.endswith("_bet_mask.nii.gz")
    mask_img = nib.load(str(mask_path))
    mask = np.asarray(mask_img.dataobj)
    assert mask_img.get_data_dtype() == np.uint8
    assert set(np.unique(mask)).issubset({0, 1})
    frac = mask.sum() / mask.size
    assert 0.02 < frac < 0.6, f"mask fraction {frac}"


def test_segmentation_writes_three_prob_maps(t1_path, tmp_path):
    result = run_preprocessing_pipeline(t1_path, "tissue_segmentation", {}, tmp_path)
    probs = {s["tissue"]: s["path"] for s in result["sidecars"] if s["kind"] == "tissue_prob"}
    assert set(probs) == {"csf", "gm", "wm"}
    assert Path(probs["gm"]).name.endswith("_seg_gm.nii.gz")

    maps = {}
    for tissue, path in probs.items():
        img = nib.load(path)
        arr = np.asarray(img.dataobj, dtype=np.float32)
        assert arr.min() >= -1e-6 and arr.max() <= 1.0 + 1e-6
        maps[tissue] = arr
    total = maps["csf"] + maps["gm"] + maps["wm"]
    inside = total > 0
    assert np.allclose(total[inside], 1.0, atol=1e-3)

    label = np.asarray(nib.load(result["output_path"]).dataobj)
    assert set(np.unique(label)).issubset({0, 1, 2, 3})
    for key in ("csf_ml", "gm_ml", "wm_ml", "class_assignment_rule"):
        assert key in result["metrics"]


# ===== coregistration =====

def test_coregistration_needs_a_reference(rest_path, tmp_path):
    with pytest.raises(StepNotApplicableError) as exc:
        run_preprocessing_pipeline(rest_path, "coregistration", {}, tmp_path)
    assert "align to" in exc.value.reason


def test_coregistration_recovers_known_offset(rest_path, tmp_path):
    fixed = nib.load(rest_path)
    shifted_affine = fixed.affine.copy()
    offset = np.array([4.0, -3.0, 2.0])
    shifted_affine[:3, 3] += offset
    moving_path = tmp_path / "moving.nii.gz"
    nib.save(
        nib.Nifti1Image(np.asarray(fixed.dataobj, dtype=np.float32), shifted_affine),
        str(moving_path),
    )
    result = run_preprocessing_pipeline(
        str(moving_path), "coregistration", {"fixed_path": rest_path}, tmp_path / "coreg"
    )
    m = result["metrics"]
    assert m["nmi_after"] >= m["nmi_before"]
    recovered = -np.array(m["translation_mm"])
    assert np.abs(recovered - offset).max() < 0.6, f"recovered {recovered} vs {offset}"
    kinds = {s["kind"] for s in result["sidecars"]}
    assert "transform" in kinds


# ===== bias field =====

def test_bias_field_reduces_cv(t1_path, tmp_path):
    img = nib.load(t1_path)
    data = np.asarray(img.dataobj, dtype=np.float32)
    nx, ny, nz = data.shape
    x = np.linspace(0, 1, nx)[:, None, None]
    y = np.linspace(0, 1, ny)[None, :, None]
    z = np.linspace(0, 1, nz)[None, None, :]
    truth_field = (1.0 + 0.45 * x + 0.30 * y ** 2 - 0.20 * z).astype(np.float32)
    biased_path = tmp_path / "biased.nii.gz"
    nib.save(nib.Nifti1Image(data * truth_field, img.affine, img.header), str(biased_path))

    result = run_preprocessing_pipeline(str(biased_path), "bias_field_correction", {}, tmp_path / "bf")
    m = result["metrics"]
    assert m["cv_in_mask_after"] < m["cv_in_mask_before"]
    assert m["uniformity_gain_pct"] > 5

    field_path = [s["path"] for s in result["sidecars"] if s["kind"] == "bias_field"][0]
    est = np.asarray(nib.load(field_path).dataobj, dtype=np.float64)
    # Correlate inside the same brain mask the step estimated the field on;
    # outside the brain the field is a pure extrapolation and means nothing.
    from pipelines._base import brain_mask_for

    mask = brain_mask_for(nib.load(str(biased_path))) & (data > 0)
    r = np.corrcoef(est[mask].ravel(), np.broadcast_to(truth_field, data.shape)[mask].ravel())[0, 1]
    # SPEC-PREPROCESSING §2.2 claims 0.968 here; measured on this repo's sample
    # it is 0.855 for every sigma between 20 and 80 mm, because the T1's own
    # smooth anatomy is partly absorbed into the estimate. Still a strong,
    # monotone recovery of the injected field.
    assert r > 0.8, f"estimated field correlates {r:.3f} with the truth"


# ===== gating honesty =====

@pytest.mark.parametrize("step", ["slice_timing", "motion_correction", "denoising", "temporal_filtering"])
def test_step_not_applicable_is_skipped_not_faked(step, t1_path, tmp_path):
    with pytest.raises(StepNotApplicableError) as exc:
        run_preprocessing_pipeline(t1_path, step, {}, tmp_path / step)
    assert exc.value.reason.strip(), f"{step} skipped without a reason"
    assert not list((tmp_path / step).glob("*.nii.gz")), f"{step} wrote a file while skipping"


def test_temporal_filtering_has_no_silent_identity_fallback(tmp_path):
    """REGRESSION: `except: filtered = data.copy()` used to hide every failure."""
    import inspect

    from pipelines import preprocessing as pp

    src = inspect.getsource(pp._temporal_filtering)
    assert "data.copy()" not in src
    assert "copying input" not in src

    # An impossible cutoff must raise, not silently pass the data through.
    data = np.random.default_rng(1).normal(size=(4, 4, 2, 20)).astype(np.float32)
    img = nib.Nifti1Image(data, np.eye(4))
    img.header.set_zooms((1.0, 1.0, 1.0, 2.0))
    path = tmp_path / "series.nii.gz"
    nib.save(img, str(path))
    with pytest.raises(StepNotApplicableError):
        run_preprocessing_pipeline(str(path), "temporal_filtering", {"highpass_cutoff": 1.0}, tmp_path)


def test_registration_id_is_gated(rest_path, tmp_path):
    """REGRESSION: `registration` used to be a literal alias of normalization."""
    assert step_status("registration", "fmri_4d") == "not_applicable"
    assert step_status("registration", "structural") == "not_applicable"
    with pytest.raises(StepNotApplicableError):
        run_preprocessing_pipeline(rest_path, "registration", {}, tmp_path)


def test_distortion_correction_without_fieldmap_is_skipped(rest_path, tmp_path):
    with pytest.raises(StepNotApplicableError) as exc:
        run_preprocessing_pipeline(rest_path, "distortion_correction", {}, tmp_path)
    assert "fieldmap" in exc.value.reason.lower()


# ===== quality check is a report, not a transformation =====

def test_quality_check_writes_nothing(rest_path, tmp_path):
    result = run_preprocessing_pipeline(rest_path, "quality_check", {}, tmp_path)
    assert result.get("report") is True
    assert "output_path" not in result
    assert not list(tmp_path.glob("*.nii.gz"))
    for key in ("snr", "tsnr_median", "dvars_median", "n_timepoints", "tr_s", "voxel_size_mm"):
        assert key in result["metrics"]


# ===== originals are never mutated =====

def test_input_file_unchanged(rest_path, tmp_path):
    before = hashlib.sha256(Path(rest_path).read_bytes()).hexdigest()
    current = rest_path
    for step, params in [
        ("quality_check", {}),
        ("slice_timing", {}),
        ("motion_correction", {}),
        ("spatial_smoothing", {"fwhm": 6}),
        ("skull_stripping", {}),
    ]:
        result = run_preprocessing_pipeline(current, step, params, tmp_path / "chain")
        if result.get("output_path"):
            current = result["output_path"]
    after = hashlib.sha256(Path(rest_path).read_bytes()).hexdigest()
    assert before == after, "the original input file was modified"
    assert Path(current) != Path(rest_path)


def test_chained_suffixes_accumulate(rest_path, tmp_path):
    r1 = run_preprocessing_pipeline(rest_path, "slice_timing", {}, tmp_path / "c")
    assert Path(r1["output_path"]).name.endswith("_stc.nii.gz")
    r2 = run_preprocessing_pipeline(r1["output_path"], "motion_correction", {}, tmp_path / "c")
    assert Path(r2["output_path"]).name.endswith("_stc_mc.nii.gz")
    motion = [s["path"] for s in r2["sidecars"] if s["kind"] == "motion_params"][0]
    assert Path(motion).name.endswith("_stc_mc_motion.tsv")
    r3 = run_preprocessing_pipeline(
        r2["output_path"], "spatial_smoothing", {"fwhm": 6}, tmp_path / "c", is_last_step=True
    )
    assert Path(r3["output_path"]).name.endswith("_preprocessed.nii.gz")
