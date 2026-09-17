"""
WP3 tests — modality-aware preprocessing: detection, applicability
registry, HARD GATING (no silent no-ops), before/after preview, and
faithful WP2 recording of skipped steps.

Fully offline: only the bundled samples under backend/data/samples are
used (no atlas/template fetch, no network). Endpoints are validated by
invoking the FastAPI handlers directly (httpx is not in the venv).
"""
import asyncio
import base64
import importlib
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from data.sample_generator import ensure_samples, get_sample  # noqa: E402
from preprocessing_meta.detect import detect_modality  # noqa: E402
from preprocessing_meta.registry import (  # noqa: E402
    applicable_steps,
    recommended_pipeline,
    STEP_SPECS,
)
from preprocessing_meta.preview import make_before_after  # noqa: E402
from pipelines.preprocessing import run_preprocessing_pipeline  # noqa: E402

PNG_SIG = b"\x89PNG\r\n\x1a\n"


@pytest.fixture(scope="module", autouse=True)
def _samples_ready():
    ensure_samples()


def _t1_path() -> str:
    s = get_sample("sample_t1")
    assert s is not None and Path(s["path"]).exists()
    return s["path"]


def _rest_path() -> str:
    s = get_sample("sample_rest_fmri")
    assert s is not None and Path(s["path"]).exists()
    return s["path"]


# ===== STEP 1: modality detection =====

def test_detect_modality_structural_and_4d():
    t1 = detect_modality(_t1_path())
    assert t1["modality"] == "structural"
    assert t1["is_4d"] is False
    assert t1["n_timepoints"] == 1
    assert t1["tr_s"] is None
    assert len(t1["shape"]) == 3

    rest = detect_modality(_rest_path())
    assert rest["modality"] == "fmri_4d"
    assert rest["is_4d"] is True
    assert rest["n_timepoints"] > 1
    assert rest["tr_s"] and rest["tr_s"] > 0
    assert len(rest["shape"]) == 4

    # Native JSON types only (no np.float32 — WP1 500 regression guard).
    for d in (t1, rest):
        for v in d["voxel_size"]:
            assert type(v) is float
        for v in d["shape"]:
            assert type(v) is int
        import json

        json.dumps(d)


def test_detect_modality_unreadable_is_unknown():
    d = detect_modality(str(BACKEND_DIR / "data" / "samples" / "nope.nii.gz"))
    assert d["modality"] == "unknown"
    assert d["notes"]


# ===== STEP 2: applicability registry =====

def test_registry_4d_only_steps_gated_for_structural():
    struct = {s["id"]: s for s in applicable_steps("structural")}
    fmri = {s["id"]: s for s in applicable_steps("fmri_4d")}

    for sid in ("motion_correction", "temporal_filtering", "slice_timing"):
        assert struct[sid]["status"] == "not_applicable", sid
        assert struct[sid]["reason"], f"empty reason for {sid}"
        assert fmri[sid]["status"] in ("recommended", "allowed"), sid
        assert fmri[sid]["reason"] == ""


def test_registry_covers_every_implemented_step():
    # Every id the registry knows must be dispatchable by the pipeline.
    src = (BACKEND_DIR / "pipelines" / "preprocessing.py").read_text()
    for sid in STEP_SPECS:
        assert f'step == "{sid}"' in src or sid == "quality_check", sid
    # default_params must be JSON-safe and dict
    for sid, spec in STEP_SPECS.items():
        assert isinstance(spec["default_params"], dict)
        assert spec["why"]


def test_recommended_pipelines_sane():
    struct = recommended_pipeline("structural")
    fmri = recommended_pipeline("fmri_4d")
    assert struct[0] == "quality_check"
    assert fmri[0] == "quality_check"
    # No 4D-only step recommended for structural.
    for bad in ("motion_correction", "temporal_filtering", "slice_timing"):
        assert bad not in struct
    for good in ("motion_correction", "slice_timing"):
        assert good in fmri

    # Band-pass and confound regression moved to the Denoising tab, which
    # resolves the TR and enforces the Nyquist / run-length guards this path
    # has no idea about. They stay runnable here (ALLOWED, nothing lost) but
    # must not be recommended, or the user gets the unguarded duplicate.
    for moved in ("temporal_filtering", "denoising"):
        assert moved not in fmri, f"{moved} belongs to the Denoising tab now"
        assert STEP_SPECS[moved]["status_for"]["fmri_4d"] == "allowed"
        assert STEP_SPECS[moved]["moved_to"] == "denoising_tab"


# ===== STEP 3: hard gating in the pipeline itself =====

def test_pipeline_raises_step_not_applicable_on_3d(tmp_path):
    from pipelines.preprocessing import StepNotApplicableError

    for step in ("motion_correction", "temporal_filtering", "slice_timing"):
        with pytest.raises(StepNotApplicableError):
            run_preprocessing_pipeline(_t1_path(), step, {}, tmp_path)
    # Critically: NO identical-copy file was silently written.
    assert not list(tmp_path.glob("*.nii.gz"))


# ===== STEP 4: before/after preview =====

def test_preview_valid_pngs_and_delta(tmp_path):
    rest = _rest_path()
    res = run_preprocessing_pipeline(
        rest, "spatial_smoothing", {"fwhm": 6}, tmp_path
    )
    out = res["output_path"]
    assert Path(out).exists()

    pv = make_before_after(rest, out, "spatial_smoothing")
    assert pv is not None
    for key in ("before_png", "after_png"):
        assert pv[key].startswith("data:image/png;base64,")
        raw = base64.b64decode(pv[key].split(",", 1)[1])
        assert raw[:8] == PNG_SIG, f"{key} not a PNG"
        assert len(raw) < 200_000, f"{key} too large for payload"
    assert pv["slice_axis"] == 2
    assert isinstance(pv["slice_index"], int)
    md = pv["metrics_delta"]
    assert "intensity_std_before" in md and "intensity_std_after" in md
    # Smoothing reduces intensity std.
    assert md["intensity_std_after"] <= md["intensity_std_before"]
    import json

    json.dumps(pv)


# ===== STEP 3 + 5 + WP2: end-to-end gating via the server handlers =====

@pytest.fixture()
def _server(tmp_path, monkeypatch):
    """Fresh server module with an isolated NIARB_DATA_DIR (also isolates
    the WP2 reproducibility session, which lives under that dir)."""
    monkeypatch.setenv("NIARB_DATA_DIR", str(tmp_path))
    import reproducibility.session as sess_mod

    importlib.reload(sess_mod)
    import server as server_mod

    importlib.reload(server_mod)
    return server_mod


def _run_task(server_mod, cfg):
    async def _go():
        r = await server_mod.run_preprocessing(cfg)
        tid = r["task_id"]
        for _ in range(600):
            await asyncio.sleep(0.05)
            if server_mod.tasks[tid]["status"] in ("completed", "failed"):
                break
        return tid, await server_mod.preprocessing_status(tid)

    return asyncio.run(_go())


def test_gating_skips_4d_steps_on_structural_no_silent_copy(_server):
    server_mod = _server
    import shutil

    up = server_mod.UPLOAD_DIR / "sample_t1.nii.gz"
    up.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy(_t1_path(), up)

    cfg = {
        "file_path": str(up),
        "steps": ["motion_correction", "temporal_filtering", "skull_stripping"],
        "parameters": {},
    }
    tid, st = _run_task(server_mod, cfg)
    assert st["status"] == "completed"

    by = {s["step"]: s for s in st["steps"]}
    for sid in ("motion_correction", "temporal_filtering"):
        assert by[sid]["status"] == "skipped", by[sid]
        assert by[sid]["skip_reason"], f"empty skip_reason for {sid}"
        assert by[sid]["has_preview"] is False
    assert by["skull_stripping"]["status"] == "completed"

    # Additive modality info present.
    assert "sample_t1.nii.gz" in st["modalities"]
    assert st["modalities"]["sample_t1.nii.gz"]["modality"] == "structural"

    # NO silent identical copy for skipped steps.
    rd = server_mod.RESULTS_DIR / tid
    files = [p.name for p in rd.rglob("*.nii.gz")] if rd.exists() else []
    assert not any("_mc" in f for f in files), files
    assert not any("_filtered" in f for f in files), files
    assert any(("brain" in f) or ("preprocessed" in f) for f in files), files

    # ----- WP2: the recording must FAITHFULLY reflect the skip -----
    from reproducibility.session import get_current_session

    sess = get_current_session()
    preps = [a for a in sess.actions if a.kind == "preprocess"]
    assert preps, "no preprocess action recorded"
    act = preps[-1]
    skipped_ids = {s["step"] for s in act.params.get("skipped_steps", [])}
    assert {"motion_correction", "temporal_filtering"} <= skipped_ids
    assert act.params.get("steps") == ["skull_stripping"]
    assert act.params.get("modality") == "structural"
    assert "skipped" in (act.why or "").lower()
    assert act.status in ("partial", "skipped", "ok")


def test_applicable_endpoint_and_preview_endpoint(_server):
    server_mod = _server
    import shutil

    up = server_mod.UPLOAD_DIR / "sample_rest_4d.nii.gz"
    up.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy(_rest_path(), up)

    appl = asyncio.run(server_mod.preprocessing_applicable(path=str(up)))
    assert appl["modality"] == "fmri_4d"
    assert appl["detection"]["is_4d"] is True
    ids = {s["id"] for s in appl["steps"]}
    assert "motion_correction" in ids
    assert appl["recommended_pipeline"][0] == "quality_check"

    # Path traversal guard.
    with pytest.raises(Exception):
        asyncio.run(server_mod.preprocessing_applicable(path="/etc/passwd"))

    cfg = {
        "file_path": str(up),
        "steps": ["spatial_smoothing"],
        "parameters": {"spatial_smoothing": {"fwhm": 6}},
    }
    tid, st = _run_task(server_mod, cfg)
    assert st["status"] == "completed"
    by = {s["step"]: s for s in st["steps"]}
    assert by["spatial_smoothing"]["status"] == "completed"
    assert by["spatial_smoothing"]["has_preview"] is True

    pv = asyncio.run(
        server_mod.preprocessing_preview(task_id=tid, step_id="spatial_smoothing")
    )
    raw = base64.b64decode(pv["before_png"].split(",", 1)[1])
    assert raw[:8] == PNG_SIG

    # Missing preview -> 404.
    with pytest.raises(Exception):
        asyncio.run(
            server_mod.preprocessing_preview(task_id=tid, step_id="does_not_exist")
        )


# ===== A3 part 2: user-chosen output folder honored end-to-end =====

def test_output_dir_honored_and_readable(_server, tmp_path):
    """A run with an explicit output_dir writes outputs THERE (not the default
    RESULTS_DIR), and those files remain inspectable through the guarded
    endpoints (file_info must not 403 on the user's chosen folder)."""
    server_mod = _server
    import shutil

    up = server_mod.UPLOAD_DIR / "sample_rest_4d.nii.gz"
    up.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy(_rest_path(), up)

    outdir = tmp_path / "my_chosen_outputs"  # outside UPLOAD_DIR / RESULTS_DIR

    cfg = {
        "file_path": str(up),
        "output_dir": str(outdir),
        "steps": ["spatial_smoothing"],
        "parameters": {"spatial_smoothing": {"fwhm": 6}},
    }
    tid, st = _run_task(server_mod, cfg)
    assert st["status"] == "completed"

    by = {s["step"]: s for s in st["steps"]}
    outp = by["spatial_smoothing"]["output_path"]
    # Landed under the user's folder...
    assert str(Path(outp).resolve()).startswith(str(outdir.resolve()))
    assert Path(outp).exists()

    # ...and is readable via the guarded endpoint (no 403).
    info = asyncio.run(server_mod.file_info(path=outp))
    assert info["shape"]

    # A path outside every allowed root is still rejected.
    with pytest.raises(Exception):
        asyncio.run(server_mod.file_info(path="/etc/passwd"))
