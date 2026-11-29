"""Wizard pipeline (workflow/*): graph, manifest, dependencies, staleness, verdicts.

The full real-data walk (T1 + BOLD from ds000003 through S0…D4 and a seed map)
takes several minutes, so it runs only with ``NIARB_E2E=1``; the rest of this
file is fast and always runs.
"""
from __future__ import annotations

import os
import time
from pathlib import Path

import numpy as np
import nibabel as nib
import pytest

BACKEND = Path(__file__).resolve().parent.parent
REAL = BACKEND / "data" / "samples" / "real"


@pytest.fixture
def api(tmp_path, monkeypatch):
    """The workflow router's handlers, called directly (no HTTP client needed)."""
    monkeypatch.setenv("NIARB_DATA_DIR", str(tmp_path / "data"))
    import importlib
    import server

    importlib.reload(server)
    from api import workflow as W
    from api import session as S

    W.session_events = S.session_events
    return W


def run(coro):
    import asyncio

    return asyncio.run(coro)


async def _run_and_wait(W, wd, sid, params=None, timeout=900):
    import asyncio

    body = {"work_dir": wd, "step": sid}
    if params is not None:
        body["params"] = params
    task_id = (await W.workflow_run(body))["task_id"]
    t0 = time.time()
    while time.time() - t0 < timeout:
        t = await W.workflow_task(task_id)
        if t["status"] in ("completed", "failed"):
            return t
        await asyncio.sleep(0.5)
    raise TimeoutError(sid)


def _by_id(view):
    return {s["id"]: s for s in view["steps"]}


# ----------------------------------------------------------------- fast tests

def test_thresholds_verdict_contains_value_threshold_source():
    from qc.thresholds import evaluate

    v = evaluate("motion_correction", {"mean_fd_mm": 0.31, "n_volumes": 100,
                                       "n_vols_fd_gt_0p2": 10, "max_fd_mm": 1.0})
    assert v["level"] == "warn"
    assert "0.310 mm" in v["headline"] and "0.250 mm" in v["headline"]
    assert "Parkes" in v["headline"]
    # the stringent >20 % rule can only warn, never fail on its own
    v2 = evaluate("motion_correction", {"mean_fd_mm": 0.1, "n_volumes": 100,
                                        "n_vols_fd_gt_0p2": 90, "max_fd_mm": 1.0})
    assert v2["level"] == "warn"


def test_visual_steps_flag_review():
    from qc.thresholds import evaluate

    v = evaluate("skull_stripping", {"brain_volume_ml": 1400.0, "n_components_ge_1ml": 1,
                                     "holes_pct": 0.0})
    assert v["level"] == "pass" and v["needs_visual_check"]


def test_init_copies_originals_and_locks_dependencies(api, tmp_path):
    wd = tmp_path / "work"
    st = _by_id(run(api.workflow_init({
        "work_dir": str(wd), "t1_path": str(REAL / "raw_T1w.nii.gz"),
        "bold_path": str(REAL / "raw_bold.nii.gz")})))
    assert (wd / "input" / "raw_T1w.nii.gz").exists()
    assert (wd / "output" / "anat").is_dir() and (wd / "output" / "func").is_dir()
    assert st["s1"]["state"] == "ready"
    # coregistration needs the brain-extracted T1: locked, with a fallback offered
    assert st["f2"]["state"] == "locked"
    assert any(b.get("fallback") == "template" for b in st["f2"]["blocked_by"])
    # functional normalisation reuses the T1 transform: locked until S4
    assert st["f3"]["state"] == "locked"
    # original untouched: same bytes as the source
    assert (wd / "input" / "raw_T1w.nii.gz").stat().st_size == (REAL / "raw_T1w.nii.gz").stat().st_size


def test_skip_requires_reason_and_is_recorded(api, tmp_path):
    from fastapi import HTTPException

    wd = tmp_path / "w2"
    run(api.workflow_init({"work_dir": str(wd), "t1_path": str(REAL / "raw_T1w.nii.gz")}))
    with pytest.raises(HTTPException):
        run(api.workflow_skip({"work_dir": str(wd), "step": "s1"}))
    st = _by_id(run(api.workflow_skip({"work_dir": str(wd), "step": "s1",
                                       "reason_code": "done_elsewhere",
                                       "text": "Bias corrected in SPM"})))
    assert st["s1"]["state"] == "skipped"
    # S2 now runs on the raw T1 (soft requirement)
    assert st["s2"]["state"] == "ready"
    from reproducibility.session import get_current_session

    labels = " ".join(a.label for a in get_current_session().actions)
    assert "skipped" in labels


def test_project_owns_its_notebook(api, tmp_path):
    """One session per working folder: closing and reopening restores it."""
    from reproducibility.session import get_current_session, write_snapshot

    wd = tmp_path / "proj"
    run(api.workflow_init({"work_dir": str(wd), "t1_path": str(REAL / "raw_T1w.nii.gz")}))
    s = get_current_session()
    assert s.home == str(wd.resolve())
    assert (wd / "niarb_session.json").exists()
    n = len(s.actions)
    assert n >= 1  # the set-up is recorded
    run(api.workflow_close())
    assert get_current_session().home is None
    view = run(api.workflow_open({"work_dir": str(wd)}))
    assert view["work_dir"] == str(wd.resolve())
    s2 = get_current_session()
    assert s2.home == str(wd.resolve()) and len(s2.actions) == n
    out = write_snapshot(s2)
    html = (out / "report.html").read_text()
    assert "Methods" in html and "Pipeline" in html and "<script" not in html


def test_upload_prefix_is_stripped_in_the_project(api, tmp_path):
    import shutil

    src_dir = tmp_path / "uploads"
    src_dir.mkdir()
    src = src_dir / "97755e47-61e0-47f4-8073-a451b03a6dd1_sub-01_T1w.nii.gz"
    shutil.copy(REAL / "raw_T1w.nii.gz", src)
    from api.core import _register_output_root

    _register_output_root(src_dir)
    wd = tmp_path / "p2"
    run(api.workflow_init({"work_dir": str(wd), "t1_path": str(src)}))
    assert (wd / "input" / "sub-01_T1w.nii.gz").exists()


# ----------------------------------------------------------------- the real walk

@pytest.mark.skipif(not os.environ.get("NIARB_E2E"), reason="set NIARB_E2E=1 (takes minutes)")
def test_full_pipeline_real_data(api, tmp_path):
    run(_full_walk(api, str(tmp_path / "sub01")))


async def _full_walk(W, wd):
    from api import analysis as A

    await W.workflow_init({"work_dir": wd, "t1_path": str(REAL / "raw_T1w.nii.gz"),
                           "bold_path": str(REAL / "raw_bold.nii.gz")})
    for sid in ("s0", "s1", "s2", "s3", "s4", "f0", "f1", "f2", "f3", "f4", "d1", "d2", "d3"):
        t = await _run_and_wait(W, wd, sid)
        assert t["status"] == "completed", (sid, t.get("message"))
    st = _by_id(await W.workflow_state(wd))
    for sid in ("s1", "s2", "s3", "s4", "f1", "f2", "f3", "f4", "d1", "d2", "d3"):
        rec = st[sid]["record"]
        assert rec["status"] == "done", sid
        assert rec["qc"] and rec["qc"]["verdict"]["reasons"] is not None, sid
        assert all(o["sha256"] for o in rec["outputs"]), sid
    # the structural lane really worked
    assert 1000 < st["s2"]["record"]["metrics"]["brain_volume_ml"] < 1800
    seg = st["s3"]["record"]["metrics"]
    assert seg["class_order_ok"] and 0.4 < seg["gm_fraction"] < 0.6
    assert st["s4"]["record"]["metrics"]["dice_with_mni_mask_after"] > 0.93
    # the functional lane reused the T1 transform and landed on MNI
    f3 = st["f3"]["record"]["metrics"]
    assert f3["mode"] == "transform" and f3["dice_with_mni_mask_after"] > 0.88
    assert f3["n_timepoints_out"] == 120
    # coregistration refined on the T1's white-matter boundary
    assert st["f2"]["record"]["metrics"]["coreg_method"] == "bbr"
    # denoising, step by step: each step its own file, cumulative options
    d1 = st["d1"]["record"]["metrics"]
    assert "trans_x" in d1["confound_columns"] and "wm_mean" in d1["confound_columns"]
    assert d1["band_hz"] is None
    d2 = st["d2"]["record"]["metrics"]
    assert d2["band_hz"] == [0.01, 0.1] and "trans_x" in d2["confound_columns"]
    names = [Path(st[s]["record"]["outputs"][0]["path"]).name for s in ("d1", "d2", "d3")]
    assert names[0].endswith("_cr.nii.gz") and names[1].endswith("_cr_bp.nii.gz")
    assert names[2].endswith("_cr_bp_sc.nii.gz")
    nr = st["d3"]["record"]["outputs"][0]["path"]
    # the mean is added back: the denoised run still looks like a brain
    mean_nr = np.asarray(nib.load(nr).dataobj, dtype=np.float32).mean(axis=3)
    assert float(np.percentile(mean_nr, 99)) > 100
    # re-running D1 makes D2 and D3 stale
    await _run_and_wait(W, wd, "d1", params={"motion": True, "wm_csf": False})
    st = _by_id(await W.workflow_state(wd))
    assert st["d2"]["state"] == "stale" and st["d3"]["state"] == "stale"
    # the project folder is a complete artefact
    from reproducibility.session import write_snapshot, get_current_session

    out = write_snapshot(get_current_session())
    assert (out / "report.html").exists() and (out / "notebook.ipynb").exists()
    # the seed map on the denoised MNI run (posterior cingulate, DMN hub)
    sm = await A.analysis_seed_map({"file_path": nr, "seed_mni": [0, -52, 26], "radius_mm": 6})
    assert sm["n_seed_voxels"] > 5 and sm["stats"]["r_peak"] > 0.3
    assert Path(sm["maps"]["z"]).exists()
    # staleness: re-running S2 marks everything downstream of the mask stale
    await _run_and_wait(W, wd, "s2", params={"template_threshold": 0.45})
    st = _by_id(await W.workflow_state(wd))
    assert st["s3"]["state"] == "stale" and st["s4"]["state"] == "stale"
    assert st["f2"]["state"] == "stale"
