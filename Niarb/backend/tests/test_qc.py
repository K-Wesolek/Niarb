"""
Phase 1b — the preprocessing quality checks (docs/repolish/SPEC-QC.md §8).

Everything here runs offline on the bundled samples. The point of these tests
is not that a QC "returns something": it is that

  * a QC exists exactly where it is meaningful and nowhere else;
  * every declared plot really renders to a non-trivial PNG (the regression
    that would have caught the historical ``plot_matrix`` failure);
  * the numbers are JSON-native and the interpretation quotes them;
  * a broken QC degrades to ``status="failed"`` instead of raising;
  * FD comes from the ONE shared implementation, not a second copy.
"""
import asyncio
import importlib
import json
import shutil
import sys
from pathlib import Path

import numpy as np
import pytest

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

import qc as qc_mod  # noqa: E402
from qc import QC_REGISTRY, NO_QC_REASONS, has_qc, qc_meta, run_qc  # noqa: E402
from qc import metrics as qc_metrics  # noqa: E402
from data.sample_generator import ensure_samples, get_sample  # noqa: E402
from pipelines.preprocessing import run_preprocessing_pipeline  # noqa: E402
from preprocessing_meta.registry import STEP_SPECS  # noqa: E402

PNG_SIG = b"\x89PNG\r\n\x1a\n"
MIN_PNG_BYTES = 5 * 1024

#: input sample + parameters for each registered step, so the fixture can
#: produce a real before/after pair to check.
STEP_INPUTS = {
    "quality_check": ("rest", {}),
    "bias_field_correction": ("t1", {}),
    "skull_stripping": ("t1", {}),
    "slice_timing": ("rest", {}),
    "motion_correction": ("rest", {}),
    "coregistration": ("t1", {"fixed_path": "template"}),
    "tissue_segmentation": ("t1", {}),
    "normalization": ("rest", {"mode": "reslice", "target_resolution_mm": 6}),
    "spatial_smoothing": ("rest", {"fwhm": 6}),
    # The Denoising tab hands its own detection over in extras; run
    # standalone here, the QC recomputes it with the same detector.
    "denoising": ("rest", {}),
}


@pytest.fixture(scope="module", autouse=True)
def _samples_ready():
    ensure_samples()


def _sample(name: str) -> str:
    s = get_sample("sample_t1" if name == "t1" else "sample_rest_fmri")
    assert s is not None and Path(s["path"]).exists()
    return s["path"]


@pytest.fixture(scope="module")
def qc_runs(tmp_path_factory):
    """Run every registered step for real, then its QC. -> {step: (result, step_result)}."""
    out_dir = tmp_path_factory.mktemp("qc_outputs")
    plots_dir = tmp_path_factory.mktemp("qc_plots")
    results = {}
    for step, (sample, params) in STEP_INPUTS.items():
        src = _sample(sample)
        step_result = run_preprocessing_pipeline(src, step, params, out_dir, False)
        extras = {"step_params": params, "step_metrics": step_result.get("metrics", {})}
        for sc in step_result.get("sidecars", []):
            kind, path = sc.get("kind"), sc.get("path")
            if kind == "motion_params":
                extras["motion_tsv"] = path
            elif kind == "brain_mask":
                extras["mask"] = path
            elif kind == "bias_field":
                extras["field"] = path
        qc_result = run_qc(
            step, src, step_result.get("output_path"),
            task_id="test-task", extras=extras, plots_dir=plots_dir,
        )
        results[step] = (qc_result, step_result)
    return results


# ===== registry =====

WIZARD_DENOISE_QCS = {"denoise_confounds", "denoise_bandpass", "denoise_scrub"}


def test_registry_matches_step_specs():
    for step_id in set(QC_REGISTRY) - WIZARD_DENOISE_QCS:
        assert step_id in STEP_SPECS, f"{step_id} has QC but is not a real step"
    # SPEC-QC §4.2: these must NOT have a QC, and each must explain itself.
    for step_id in ("distortion_correction", "registration", "temporal_filtering"):
        assert step_id not in QC_REGISTRY
        assert NO_QC_REASONS.get(step_id), f"no reason given for {step_id}"
    assert set(QC_REGISTRY) - WIZARD_DENOISE_QCS == set(STEP_INPUTS), "a registered QC is untested"


@pytest.mark.parametrize("qc_id,opts,plots", [
    ("denoise_confounds", {"bandpass": {"enabled": False}, "outliers": {"policy": "flag"},
                           "confounds": {"global_signal": True}},
     ["carpet_before_after", "fc_distribution"]),
    ("denoise_bandpass", {"outliers": {"policy": "flag"}},
     ["power_spectrum", "carpet_before_after"]),
    ("denoise_scrub", {"outliers": {"policy": "censor", "std_dvars_thresh": 1.2}},
     ["outlier_traces", "carpet_before_after", "fc_distribution"]),
])
def test_denoise_stage_qcs(tmp_path, qc_id, opts, plots):
    """Each wizard denoising step gets its own, focused quality check."""
    from pipelines import denoising as D

    src = _sample("rest")
    res = D.run(src, tmp_path, suffix=qc_id, **opts)
    extras = {"detection": res["detection"], "mask_img": res["mask_img"],
              "tr_s": res["metrics"]["tr_s"], "band_hz": res["metrics"]["band_hz"],
              "policy": res["metrics"]["policy"], "run_metrics": res["metrics"]}
    q = run_qc(qc_id, src, res["output_path"], task_id="t", extras=extras,
               plots_dir=tmp_path / "plots")
    assert q["status"] == "ok", q.get("error")
    assert [p["name"] for p in q["plots"]] == plots
    assert q["verdict"]["level"] in ("pass", "warn", "fail")
    assert q["interpretation"].strip()


def test_qc_applicable_endpoint(tmp_path, monkeypatch):
    monkeypatch.setenv("NIARB_DATA_DIR", str(tmp_path))
    import server as server_mod

    importlib.reload(server_mod)

    off = asyncio.run(server_mod.qc_applicable(step="distortion_correction"))
    assert off["has_qc"] is False
    assert off["reason"].strip()

    on = asyncio.run(server_mod.qc_applicable(step="motion_correction"))
    assert on["has_qc"] is True
    assert on["title"] and on["what_it_checks"]
    assert "fd_trace" in on["plots"]

    every = asyncio.run(server_mod.qc_applicable())
    ids = {s["step"] for s in every["steps"]}
    assert set(STEP_SPECS) <= ids
    json.dumps(every)


def test_qc_meta_unknown_step_explains_itself():
    meta = qc_meta("no_such_step")
    assert meta["has_qc"] is False and meta["reason"].strip()
    assert has_qc("no_such_step") is False


# ===== the result contract =====

REQUIRED_KEYS = {
    "step", "status", "title", "what_it_checks", "plots", "metrics",
    "interpretation", "code", "package", "references", "elapsed_s",
    # pass / warn / fail against qc/thresholds.py (docs/wizard/WIZARD-UX-SPEC.md §10.1)
    "verdict",
}


def test_qc_result_contract(qc_runs):
    for step, (result, _step_result) in qc_runs.items():
        assert result["status"] == "ok", (step, result.get("error"))
        missing = REQUIRED_KEYS - set(result)
        assert not missing, f"{step} missing {missing}"
        extra = {k for k in result if k not in REQUIRED_KEYS and not k.startswith("_")}
        assert not extra, f"{step} returned undocumented keys {extra}"
        assert result["step"] == step
        assert result["title"] and result["what_it_checks"]
        assert result["code"].strip(), f"{step} has no reproducible code"
        assert result["package"].strip(), f"{step} names no package"
        assert any(ch.isdigit() for ch in result["package"]), (
            f"{step} package string has no version: {result['package']}"
        )
        assert result["plots"], f"{step} produced no plots"
        assert isinstance(result["elapsed_s"], float)


def test_qc_metrics_are_json_native(qc_runs):
    for step, (result, _s) in qc_runs.items():
        json.dumps(result)  # catches a leaked np.float32 (HTTP 500 in FastAPI)
        for key, value in result["metrics"].items():
            assert not isinstance(value, np.generic), f"{step}.{key} is numpy"


def test_every_qc_plot_renders(qc_runs):
    """Each declared plot exists, is a real PNG and is not a stub file."""
    for step, (result, _s) in qc_runs.items():
        declared = set(QC_REGISTRY[step]["plots"])
        produced = {p["name"] for p in result["plots"]}
        assert produced <= declared, f"{step} produced undeclared plots {produced - declared}"
        for path, plot in zip(result["_plot_paths"], result["plots"]):
            p = Path(path)
            assert p.exists(), f"{step}/{plot['name']} was never written"
            size = p.stat().st_size
            assert size > MIN_PNG_BYTES, f"{step}/{plot['name']} is only {size} bytes"
            with open(p, "rb") as fh:
                assert fh.read(8) == PNG_SIG, f"{step}/{plot['name']} is not a PNG"
            assert plot["url"].startswith("/plots/test-task/qc_")
            assert plot["caption"].strip() and plot["title"].strip()
            assert plot["width"] > 100 and plot["height"] > 100


def test_qc_plots_are_not_blank(qc_runs):
    """A PNG that renders as one flat colour is a failed plot, not a plot."""
    png = pytest.importorskip("matplotlib.image", reason="matplotlib required")
    for step, (result, _s) in qc_runs.items():
        for path, plot in zip(result["_plot_paths"], result["plots"]):
            arr = png.imread(str(path))[..., :3]
            spread = float(arr.max() - arr.min())
            distinct = len(np.unique((arr * 255).astype(np.uint8)))
            assert spread > 0.2, f"{step}/{plot['name']} is a flat canvas"
            assert distinct > 20, f"{step}/{plot['name']} has only {distinct} tones"


def test_interpretation_is_templated(qc_runs):
    for step, (result, _s) in qc_runs.items():
        text = result["interpretation"]
        assert text.strip(), f"{step} has no interpretation"
        assert "{" not in text and "}" not in text, f"{step} leaked a format placeholder"
        assert any(ch.isdigit() for ch in text), f"{step} interpretation quotes no number"


# ===== failure behaviour =====

def test_qc_never_raises(tmp_path):
    empty = tmp_path / "empty.nii.gz"
    empty.write_bytes(b"")
    plots = tmp_path / "plots"

    cases = [
        ("motion_correction", str(empty), str(empty), {}),          # no motion tsv
        ("skull_stripping", str(empty), str(empty), {}),            # no mask sidecar
        ("slice_timing", _sample("t1"), _sample("t1"), {}),         # 3D where 4D is required
        ("spatial_smoothing", str(empty), str(empty), {}),          # unreadable input
        ("coregistration", str(empty), str(empty),
         {"step_params": {"fixed_path": "/nope/missing.nii.gz"}}),  # reference gone
    ]
    for step, before, after, extras in cases:
        result = run_qc(step, before, after, task_id="broken",
                        extras=extras, plots_dir=plots)
        assert result["status"] == "failed", (step, result)
        assert result["plots"] == []
        assert result["error"].strip()
        assert "preprocessing step itself is unaffected" in result["interpretation"]
        json.dumps(result)


def test_qc_for_step_without_qc_is_skipped_not_failed(tmp_path):
    result = run_qc("distortion_correction", "a.nii.gz", "b.nii.gz",
                    task_id="t", plots_dir=tmp_path)
    assert result["status"] == "skipped"
    assert result["plots"] == []
    assert NO_QC_REASONS["distortion_correction"] in result["interpretation"]


# ===== the numbers themselves =====

def test_qc_motion_matches_tsv(tmp_path):
    """FD comes from the shared loader, and equals the hand-computed value."""
    tsv = tmp_path / "sub_mc_motion.tsv"
    tsv.write_text(
        "trans_x\ttrans_y\ttrans_z\trot_x\trot_y\trot_z\n"
        "0.0\t0.0\t0.0\t0.000000\t0.000000\t0.000000\n"
        "0.1\t-0.2\t0.3\t0.001000\t0.000000\t0.000000\n"
        "0.1\t-0.2\t0.3\t0.001000\t0.000000\t0.020000\n"
    )
    fd = qc_metrics.fd(tsv)
    # Power et al. 2012: |dtrans| summed + 50 mm * |drot| summed.
    expected = np.array([
        0.0,
        0.1 + 0.2 + 0.3 + 50.0 * 0.001,
        50.0 * 0.02,
    ])
    assert np.allclose(fd, expected), (fd, expected)
    assert int((fd > 0.5).sum()) == 2
    # And it IS the pipeline's implementation, not a second copy.
    from pipelines._geometry import framewise_displacement, load_motion_tsv

    assert qc_metrics.framewise_displacement is framewise_displacement
    assert qc_metrics.load_motion_tsv is load_motion_tsv


def test_qc_motion_reports_real_fd(qc_runs):
    result, step_result = qc_runs["motion_correction"]
    m = result["metrics"]
    assert m["n_volumes"] == step_result["metrics"]["n_volumes"]
    assert m["mean_fd_mm"] == pytest.approx(step_result["metrics"]["mean_fd_mm"], abs=1e-3)
    assert m["max_fd_mm"] >= m["mean_fd_mm"] >= 0
    assert m["pct_vols_flagged"] == pytest.approx(
        100.0 * m["n_vols_fd_gt_0p5"] / m["n_volumes"], abs=0.01
    )
    assert "framewise displacement" in result["interpretation"].lower()
    assert "Power" in " ".join(result["references"])


def test_qc_brain_extraction_volume(qc_runs):
    result, step_result = qc_runs["skull_stripping"]
    m = result["metrics"]
    assert m["mask_voxels"] == step_result["metrics"]["mask_voxels"]
    assert m["brain_fraction"] == pytest.approx(step_result["metrics"]["brain_fraction"], abs=1e-3)
    assert m["brain_volume_ml"] == pytest.approx(step_result["metrics"]["brain_volume_ml"], rel=1e-3)
    assert 0.02 < m["brain_fraction"] < 0.9
    assert "ml" in result["interpretation"]


def test_qc_smoothing_reports_a_real_blur(qc_runs):
    result, _s = qc_runs["spatial_smoothing"]
    m = result["metrics"]
    assert m["intensity_std_after"] < m["intensity_std_before"]
    assert m["edge_energy_drop_pct"] > 0
    assert m["mean_abs_diff"] > 0
    assert "AFNI" in result["interpretation"] or "smoothness proxy" in result["interpretation"]


def test_qc_normalization_keeps_the_time_series(qc_runs):
    result, _s = qc_runs["normalization"]
    m = result["metrics"]
    assert m["n_timepoints_in"] == m["n_timepoints_out"] > 1
    assert "linear" in result["interpretation"]


def test_qc_quality_check_is_report_only(qc_runs):
    result, step_result = qc_runs["quality_check"]
    assert "output_path" not in step_result
    m = result["metrics"]
    assert m["n_timepoints"] > 1 and m["tr_s"]
    assert m["tsnr_median"] is not None


# ===== plumbing guards =====

def test_plot_matrix_is_available():
    """Guard: a future interpreter change must break CI, not the running app."""
    import matplotlib

    matplotlib.use("Agg")
    from nilearn.plotting import plot_matrix

    ax = plot_matrix(np.eye(3), labels=["a", "b", "c"])
    assert ax is not None


def test_qc_recorded_in_session(tmp_path, monkeypatch):
    """A requested QC lands in the reproducibility session with its PNGs."""
    monkeypatch.setenv("NIARB_DATA_DIR", str(tmp_path))
    import reproducibility.session as sess_mod

    importlib.reload(sess_mod)
    import server as server_mod

    importlib.reload(server_mod)

    up = server_mod.UPLOAD_DIR / "sample_rest_4d.nii.gz"
    up.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy(_sample("rest"), up)

    cfg = {
        "file_path": str(up),
        "steps": ["motion_correction"],
        "parameters": {},
        "qc_steps": ["motion_correction", "distortion_correction"],
    }

    async def _go():
        r = await server_mod.run_preprocessing(cfg)
        tid = r["task_id"]
        for _ in range(1200):
            await asyncio.sleep(0.05)
            if server_mod.tasks[tid]["status"] in ("completed", "failed"):
                break
        status = await server_mod.preprocessing_status(tid)
        qc_payload = await server_mod.preprocessing_qc(tid, "motion_correction")
        return tid, status, qc_payload

    tid, status, qc_payload = asyncio.run(_go())
    assert status["status"] == "completed"
    by = {s["step"]: s for s in status["steps"]}
    assert by["motion_correction"]["has_qc"] is True
    assert by["motion_correction"]["qc_status"] == "ok"

    assert qc_payload["status"] == "ok"
    assert not any(k.startswith("_") for k in qc_payload), "internal keys leaked to the API"
    assert qc_payload["plots"] and qc_payload["metrics"]["n_volumes"] > 1

    from reproducibility.session import get_current_session

    sess = get_current_session()
    qc_actions = [a for a in sess.actions if a.kind == "qc"]
    assert qc_actions, "no qc action recorded"
    act = qc_actions[-1]
    assert act.params.get("step") == "motion_correction"
    assert act.params.get("code", "").strip()
    assert act.params.get("package", "").strip()
    assert act.outputs and all(o.endswith(".png") for o in act.outputs)
    for out in act.outputs:
        assert Path(out).exists()
    assert act.metrics.get("mean_fd_mm") is not None

    # And the un-requestable QC was not invented.
    with pytest.raises(Exception):
        asyncio.run(server_mod.preprocessing_qc(tid, "distortion_correction"))
