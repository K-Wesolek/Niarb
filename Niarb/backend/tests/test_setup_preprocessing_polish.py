"""
2026-09-17 polish: real bundled datasets, dense AAL labels, brain-mask preview
with a manual region, honest cancellation, and no navigation in the notebook.
"""
import asyncio
import importlib
import sys
from pathlib import Path

import nibabel as nib
import numpy as np
import pytest

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from data.sample_generator import ensure_samples, get_sample, list_samples  # noqa: E402


@pytest.fixture(scope="module", autouse=True)
def _samples_ready():
    ensure_samples()


@pytest.fixture()
def srv(tmp_path, monkeypatch):
    monkeypatch.setenv("NIARB_DATA_DIR", str(tmp_path))
    import reproducibility.session as sess_mod

    importlib.reload(sess_mod)
    import server as server_mod

    importlib.reload(server_mod)
    sess_mod.reset_session()
    return server_mod


# ----------------------------------------------------------------- datasets

def test_four_real_datasets_are_bundled_and_labelled():
    featured = [s for s in list_samples() if s.get("featured")]
    ids = [s["id"] for s in featured]
    assert ids == ["mni152_brain", "raw_t1", "raw_bold", "clean_bold"]
    by_id = {s["id"]: s for s in featured}
    assert by_id["raw_t1"]["stage"] == "raw" and by_id["raw_bold"]["stage"] == "raw"
    assert by_id["clean_bold"]["stage"] == "clean" and by_id["mni152_brain"]["stage"] == "clean"
    for s in featured:
        img = nib.load(s["path"])
        assert Path(s["path"]).stat().st_size > 0
        expected_4d = s["modality"] == "fmri_4d"
        assert (img.ndim == 4) == expected_4d, s["id"]


def test_raw_t1_really_has_a_skull_and_clean_template_does_not():
    raw = nib.load(get_sample("raw_t1")["path"])
    clean = nib.load(get_sample("mni152_brain")["path"])
    raw_nonzero = float((np.asarray(raw.dataobj) > 0).mean())
    clean_nonzero = float((np.asarray(clean.dataobj) > 0).mean())
    # The skull-stripped template keeps only the brain; the raw head scan
    # has signal (skull, scalp, noise) over most of its field of view.
    assert clean_nonzero < 0.35 < raw_nonzero


def test_sample_load_route_copies_a_real_dataset(srv):
    loaded = asyncio.run(srv.samples_load("clean_bold"))
    assert Path(loaded["path"]).exists()
    assert nib.load(loaded["path"]).shape[-1] == 120


# ----------------------------------------------------------------- AAL

def test_aal_uses_dense_label_values_the_viewer_can_render():
    from atlas.manager import get_atlas_label_map

    img = nib.load(str(BACKEND_DIR / "data" / "atlases" / "aal.nii.gz"))
    data = np.asarray(img.dataobj)
    assert data.dtype == np.uint8
    values = set(int(v) for v in np.unique(data)) - {0}
    labels = get_atlas_label_map("aal")
    assert [l["index"] for l in labels] == list(range(1, 117))
    assert values <= {l["index"] for l in labels}
    assert labels[0]["name"] == "Precentral_L"


# ----------------------------------------------------------------- brain mask

@pytest.fixture(scope="module")
def raw_t1():
    return nib.load(get_sample("raw_t1")["path"])


def test_manual_bounds_only_ever_shrink_the_automatic_mask(raw_t1):
    from pipelines.steps_spatial import estimate_brain_mask

    auto, _, _ = estimate_brain_mask(raw_t1, {})
    boxed, method, _ = estimate_brain_mask(raw_t1, {"bounds": [0.1, 0.9, 0.1, 0.9, 0.4, 1.0]})
    assert method.endswith("+manual_bounds")
    assert boxed.sum() < auto.sum()
    assert not (boxed & ~auto).any()


def test_bounds_are_in_world_space_not_file_index_space(raw_t1):
    """raw_T1w is stored LAS: its first index axis runs right→left. A box on
    the LEFT half (x 0..0.5 in RAS) must keep voxels with negative world x."""
    from pipelines.steps_spatial import estimate_brain_mask

    left, _, _ = estimate_brain_mask(
        raw_t1, {"mask_type": "manual", "bounds": [0.0, 0.5, 0.0, 1.0, 0.0, 1.0], "ellipsoid": False}
    )
    ijk = np.argwhere(left)
    world_x = nib.affines.apply_affine(raw_t1.affine, ijk[:: max(1, len(ijk) // 2000)])[:, 0]
    assert (world_x < 5).mean() > 0.95


def test_manual_mask_is_a_plausible_brain(raw_t1):
    from pipelines.steps_spatial import estimate_brain_mask

    mask, method, mask_type = estimate_brain_mask(
        raw_t1, {"mask_type": "manual", "bounds": [0.12, 0.88, 0.12, 0.95, 0.35, 0.98]}
    )
    assert method == "manual_box_threshold" and mask_type == "manual"
    voxel_ml = float(np.prod(raw_t1.header.get_zooms()[:3])) / 1000.0
    assert 800 < mask.sum() * voxel_ml < 2200


def test_too_thin_box_is_refused_not_silently_used(raw_t1):
    from pipelines._base import StepNotApplicableError
    from pipelines.steps_spatial import estimate_brain_mask

    with pytest.raises(StepNotApplicableError):
        estimate_brain_mask(raw_t1, {"bounds": [0.5, 0.52, 0, 1, 0, 1]})


def test_mask_preview_writes_nothing(tmp_path, raw_t1):
    from preprocessing_meta.mask_preview import render_mask_preview

    src = tmp_path / "t1.nii.gz"
    nib.save(raw_t1, str(src))
    before = set(tmp_path.iterdir())
    out = render_mask_preview(str(src), {"bounds": [0.1, 0.9, 0.1, 0.9, 0.3, 1.0]})
    assert out["png"].startswith("data:image/png;base64,")
    assert 0 < out["brain_fraction"] < 1
    assert set(tmp_path.iterdir()) == before


def test_brain_extraction_applies_the_previewed_manual_mask(tmp_path, raw_t1):
    from pipelines.preprocessing import run_preprocessing_pipeline

    src = tmp_path / "t1.nii.gz"
    nib.save(raw_t1, str(src))
    params = {"mask_type": "manual", "bounds": [0.12, 0.88, 0.12, 0.95, 0.35, 0.98]}
    result = run_preprocessing_pipeline(str(src), "skull_stripping", params, tmp_path / "out")
    out = np.asarray(nib.load(result["output_path"]).dataobj)
    inp = np.asarray(raw_t1.dataobj)
    assert result["metrics"]["mask_estimator"] == "manual_box_threshold"
    assert not np.array_equal(out, inp)
    assert (out != 0).sum() < (inp != 0).sum()


# ----------------------------------------------------------------- cancel

def test_cancelled_run_skips_every_later_step_with_a_reason(srv, tmp_path):
    async def _go():
        loaded = await srv.samples_load("sample_t1")
        started = await srv.run_preprocessing({
            "file_path": loaded["path"],
            "output_dir": str(tmp_path / "out"),
            "steps": ["spatial_smoothing", "bias_field_correction"],
            "parameters": {"spatial_smoothing": {"fwhm": 6}},
        })
        task_id = started["task_id"]
        from api.preprocessing import cancel_preprocessing

        res = await cancel_preprocessing(task_id)
        assert res["cancelled"] is True
        for _ in range(4000):
            await asyncio.sleep(0.05)
            if srv.tasks[task_id]["status"] != "running":
                break
        return srv.tasks[task_id]

    task = asyncio.run(_go())
    assert task["status"] == "cancelled"
    skipped = [s for s in task["steps"] if s["status"] == "skipped"]
    assert skipped, task["steps"]
    assert all("Cancelled by the user" in s["skip_reason"] for s in skipped)


def test_cancel_unknown_task_is_404(srv):
    from fastapi import HTTPException
    from api.preprocessing import cancel_preprocessing

    with pytest.raises(HTTPException) as exc:
        asyncio.run(cancel_preprocessing("nope"))
    assert exc.value.status_code == 404


# ----------------------------------------------------------------- notebook

def test_navigation_is_never_recorded(srv):
    import reproducibility.session as sess_mod
    from reproducibility.recorder import record_ui

    before = len(sess_mod.get_current_session().actions)
    assert record_ui("page_navigate", "Navigated to visualization") is None
    assert record_ui("navigate", "Switched viewer to 3D") is None
    from api.session import session_record_action

    res = asyncio.run(session_record_action({"kind": "page_navigate", "label": "x"}))
    assert res["ok"] is False
    assert len(sess_mod.get_current_session().actions) == before
