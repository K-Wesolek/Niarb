"""
Phase 3 P3-3 — the golden session: everything meaningful the user does lands
in the notebook, with real outputs and a real library call.

Drives the real route handlers (the repo's convention — no httpx, so this
stays runnable in the frozen offline environment) against the bundled sample:

    load a bundled sample
      -> preprocess it
      -> activate an atlas
      -> define two ROIs
      -> correlate them
      -> compute an atlas connectivity matrix
      -> extract per-region BOLD
      -> a seed -> voxel map

and asserts the recorded session, and the .ipynb / .md / .py generated from
it, carry those steps WITH their outputs.

The Edu 3D Brain is deliberately absent from that list (TASKS P5-4): browsing
an educational brain is not a data operation and must not enter a reproducible
record.
"""
import asyncio
import importlib
import json
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from data.sample_generator import ensure_samples, get_sample  # noqa: E402


@pytest.fixture(scope="module", autouse=True)
def _samples_ready():
    ensure_samples()


@pytest.fixture()
def srv(tmp_path, monkeypatch):
    """A freshly reloaded server on a private NIARB_DATA_DIR + fresh session."""
    monkeypatch.setenv("NIARB_DATA_DIR", str(tmp_path))
    import reproducibility.session as sess_mod

    importlib.reload(sess_mod)
    import server as server_mod

    importlib.reload(server_mod)
    sess_mod.reset_session()
    return server_mod


# ---------------------------------------------------------------------------
# helpers
# ---------------------------------------------------------------------------

def _events(srv) -> list[dict]:
    return asyncio.run(srv.session_events())


def _kinds(srv) -> list[str]:
    return [e["kind"] for e in _events(srv)]


def _shape(path: str) -> tuple:
    import nibabel as nib

    return nib.load(path).shape


def _active_voxel(path: str) -> list[int]:
    """The voxel with the most temporal variance — a seed that has signal.

    The geometric centre of a synthetic phantom can be background; seeding
    there fails by design ("Seed voxel has no signal"), which is correct
    behaviour but not what this test is about.
    """
    import nibabel as nib
    import numpy as np

    data = np.asarray(nib.load(path).dataobj)
    var = data.var(axis=3)
    return [int(v) for v in np.unravel_index(int(np.argmax(var)), var.shape)]


async def _await_task(srv, task_id: str, expect: str = "completed",
                      timeout_s: float = 300.0):
    for _ in range(int(timeout_s / 0.05)):
        await asyncio.sleep(0.05)
        status = srv.tasks[task_id]["status"]
        if status in ("completed", "failed"):
            assert status == expect, srv.tasks[task_id].get("message")
            return srv.tasks[task_id]
    raise AssertionError(f"task {task_id} did not finish within {timeout_s}s")


# ---------------------------------------------------------------------------
# the golden session
# ---------------------------------------------------------------------------

def test_golden_session_records_every_meaningful_step(srv, tmp_path):
    async def _go():
        # ---- 1. load a bundled sample (offline) ---------------------------
        loaded = await srv.samples_load("sample_rest_fmri")
        scan = loaded["path"]

        # ---- 2. preprocess it ---------------------------------------------
        out_dir = tmp_path / "work" / "output"
        started = await srv.run_preprocessing({
            "file_paths": [scan],
            "output_dir": str(out_dir),
            "steps": ["spatial_smoothing"],
            "parameters": {"spatial_smoothing": {"fwhm": 6}},
            "qc_steps": ["spatial_smoothing"],
        })
        await _await_task(srv, started["task_id"])

        # ---- 3. activate an atlas -----------------------------------------
        await srv.get_atlas_nifti_file("aal", None)
        # the SAME atlas at the SAME threshold again must not be recorded twice
        await srv.get_atlas_nifti_file("aal", None)

        # ---- 4 + 5. two ROIs, and the correlation between them ------------
        shape = _shape(scan)
        rois = []
        for name, ijk in (
            ("PCC-ish", (shape[0] // 3, shape[1] // 3, shape[2] // 2)),
            ("mPFC-ish", (2 * shape[0] // 3, 2 * shape[1] // 3, shape[2] // 2)),
        ):
            roi = await srv.analysis_define_roi({
                "file_path": scan, "source": "sphere", "name": name,
                "center_ijk": [int(v) for v in ijk], "radius_mm": 8,
            })
            assert roi["n_voxels"] > 0
            assert Path(roi["mask_path"]).is_file()
            rois.append(roi)

        r2r = await srv.analysis_roi_to_roi({"file_path": scan, "rois": rois})
        assert set(r2r["names"]) == {"PCC-ish", "mPFC-ish"}
        assert -1.0 <= r2r["pairs"][0]["r"] <= 1.0

        # ---- 6. atlas connectivity matrix ---------------------------------
        started = await srv.run_analysis({
            "goal": "find_regions",
            "algorithm": "correlation",
            "parameters": {"method": "correlation", "threshold": 0.3, "atlas": "aal"},
            "dataset_files": [scan],
        })
        await _await_task(srv, started["task_id"])

        # ---- 7. per-region BOLD -------------------------------------------
        await srv.extract_bold_values({"file_path": scan, "atlas_id": "aal"})

        # ---- 8. seed -> voxel map -----------------------------------------
        await srv.analysis_seed_correlation({
            "file_path": scan,
            "seed": _active_voxel(scan),
            "threshold": 0.3,
        })

    asyncio.run(_go())

    # ===== what the notebook now holds =====================================
    kinds = _kinds(srv)
    for expected in ("load_sample", "preprocess", "atlas_activated", "roi_defined",
                     "roi_to_roi", "connectivity_matrix", "bold_extract",
                     "seed_correlation", "qc"):
        assert expected in kinds, f"{expected!r} was never recorded: {kinds}"

    assert kinds.count("atlas_activated") == 1, (
        "the same atlas at the same threshold was recorded twice"
    )
    assert kinds.count("roi_defined") == 2

    # Every data op explains itself with a real call and shows real results.
    events = _events(srv)
    for e in events:
        if e["category"] != "data_op":
            continue
        assert e["code"].strip(), f"{e['kind']} recorded no code"
        assert e["outputs_rich"], f"{e['kind']} recorded no outputs to print"

    # The connectivity run carries its matrix figure and names the library.
    conn = next(e for e in events if e["kind"] == "connectivity_matrix")
    images = [o for o in conn["outputs_rich"] if o["type"] == "image"]
    assert images, "the connectivity matrix produced no figure"
    assert any(Path(o["path"]).is_file() for o in images), (
        "the recorded figure path does not exist on disk"
    )
    assert "NiftiLabelsMasker" in conn["code"]
    assert conn["metrics"]["n_regions"] > 0

    # The ROI-to-ROI run carries the measured r values.
    r2r = next(e for e in events if e["kind"] == "roi_to_roi")
    assert any(o["type"] == "table" for o in r2r["outputs_rich"])
    assert any(k.startswith("r[") for k in r2r["metrics"])

    # The atlas activation names the atlas and how many labels it carries.
    atlas = next(e for e in events if e["kind"] == "atlas_activated")
    assert atlas["metrics"]["n_labels"] > 0
    assert atlas["params"]["atlas_id"] == "aal"

    # ===== and the exported artifacts print them ===========================
    notebook = json.loads(asyncio.run(srv.session_notebook()).body.decode())
    code_cells = [c for c in notebook["cells"] if c["cell_type"] == "code"]
    with_outputs = [c for c in code_cells if c["outputs"]]
    assert len(with_outputs) >= 6, (
        f"only {len(with_outputs)} of {len(code_cells)} cells carry outputs"
    )
    assert any("image/png" in json.dumps(c["outputs"]) for c in with_outputs), (
        "no figure was embedded in the notebook"
    )

    md = asyncio.run(srv.session_log_md()).body.decode()
    assert "**What ran (exact call):**" in md
    assert "**Output:**" in md

    script = asyncio.run(srv.session_script_py()).body.decode()
    compile(script, "<generated>", "exec")


def test_edu_3d_brain_is_not_recorded(srv):
    """Browsing the educational brain is not a data operation (TASKS P5-4)."""
    before = len(_events(srv))
    try:
        asyncio.run(srv.get_brain_mesh("aal"))
    except Exception:
        pass  # mesh generation may be unavailable; the point is what it records
    assert len(_events(srv)) == before, (
        "the educational 3D brain leaked into the reproducible record"
    )


def test_block_editing_changes_the_generated_notebook(srv):
    asyncio.run(srv.samples_load("sample_rest_fmri"))
    asyncio.run(srv.samples_load("sample_t1"))

    events = _events(srv)
    assert len(events) == 2
    victim, keeper = events[0], events[1]

    md_before = asyncio.run(srv.session_log_md()).body.decode()
    assert victim["label"] in md_before

    res = asyncio.run(srv.session_delete_event(victim["id"]))
    assert res["action_count"] == 1

    md_after = asyncio.run(srv.session_log_md()).body.decode()
    assert victim["label"] not in md_after
    assert keeper["label"] in md_after
    assert "1 recorded block(s) hidden by the user" in md_after

    # Nothing was destroyed.
    removed = asyncio.run(srv.session_removed_events())
    assert [a["id"] for a in removed] == [victim["id"]]

    # Deleting something that is not there is an error, not a silent success.
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as exc:
        asyncio.run(srv.session_delete_event("not-a-real-id"))
    assert exc.value.status_code == 404


def test_reorder_endpoint_rejects_a_partial_list(srv):
    from fastapi import HTTPException

    asyncio.run(srv.samples_load("sample_rest_fmri"))
    asyncio.run(srv.samples_load("sample_t1"))
    ids = [e["id"] for e in _events(srv)]

    with pytest.raises(HTTPException) as exc:
        asyncio.run(srv.session_reorder_events({"ids": ids[:1]}))
    assert exc.value.status_code == 400

    res = asyncio.run(srv.session_reorder_events({"ids": list(reversed(ids))}))
    assert res["order"] == list(reversed(ids))
    assert [e["id"] for e in _events(srv)] == list(reversed(ids))


def test_removed_algorithm_fails_loudly_and_records_nothing(srv):
    """ML is out of scope: a removed algorithm must fail, not silently pass."""
    rest = get_sample("sample_rest_fmri")

    async def _go():
        started = await srv.run_analysis({
            "goal": "predict_outcome",
            "algorithm": "pca",
            "parameters": {},
            "dataset_files": [rest["path"]],
        })
        return await _await_task(srv, started["task_id"], expect="failed")

    task = asyncio.run(_go())
    assert "Unknown algorithm: pca" in task["message"]
    assert "connectivity_matrix" not in _kinds(srv)
    assert "analysis" not in _kinds(srv)
