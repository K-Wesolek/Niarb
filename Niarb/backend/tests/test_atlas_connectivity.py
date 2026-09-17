"""Region x region connectivity over an atlas (TASKS P4b-5) + the bundled
MNI152 template route (P4b-6).

Fully offline: the bundled 4D sample and the bundled Yeo / Harvard-Oxford
parcellations only. The route handlers are called directly (async), because
the repo ships no httpx and a test dependency is not worth a new package.
"""
import asyncio
import csv
import sys
from pathlib import Path

import nibabel as nib
import numpy as np
import pytest
from fastapi import HTTPException

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from api.analysis import analysis_atlas_connectivity  # noqa: E402
from api.system import get_mni152_template, get_mni152_template_info  # noqa: E402
from atlas.manager import get_atlas_label_map, get_atlas_nifti_path  # noqa: E402
from data.sample_generator import ensure_samples, get_sample  # noqa: E402
from pipelines.atlas_connectivity import (  # noqa: E402
    AtlasConnectivityError,
    atlas_connectivity,
    honesty_note,
    split_label_image_by_hemisphere,
    split_label_names,
)


@pytest.fixture(scope="module", autouse=True)
def _samples_ready():
    ensure_samples()


@pytest.fixture(scope="module")
def func_path() -> str:
    rest = get_sample("sample_rest_fmri")
    assert rest is not None and Path(rest["path"]).exists()
    return str(rest["path"])


def _run(coro):
    return asyncio.run(coro)


# ----------------------------- the engine -----------------------------

def test_atlas_connectivity_shape(func_path, tmp_path):
    """Yeo-7 gives a symmetric 7x7 with a unit diagonal and keeps all 7."""
    atlas = get_atlas_nifti_path("yeo_7")
    result = atlas_connectivity(
        file_path=func_path, atlas_path=atlas,
        atlas_labels=get_atlas_label_map("yeo_7"), atlas_id="yeo_7",
        work_dir=tmp_path,
    )
    m = result.pop("_matrix_array")
    assert m.shape == (7, 7)
    assert np.allclose(m, m.T), "a correlation matrix must be symmetric"
    assert np.allclose(np.diag(m), 1.0)
    assert result["n_regions_total"] == 7
    assert result["n_regions_retained"] == 7
    assert result["dropped_regions"] == []
    assert result["labels"][0] == "Visual"
    assert result["n_timepoints"] == nib.load(func_path).shape[3]


def test_atlas_connectivity_split_hemispheres(func_path, tmp_path):
    """Splitting a bilateral atlas doubles the nodes and lateralises them."""
    atlas = get_atlas_nifti_path("yeo_7")
    result = atlas_connectivity(
        file_path=func_path, atlas_path=atlas,
        atlas_labels=get_atlas_label_map("yeo_7"), atlas_id="yeo_7",
        split_hemispheres=True, work_dir=tmp_path,
    )
    m = result.pop("_matrix_array")
    assert m.shape == (14, 14)
    assert result["labels"][:2] == ["Visual (L)", "Visual (R)"]
    assert all(n.endswith("(L)") or n.endswith("(R)") for n in result["labels"])

    # The whole point of splitting: nodes stop sitting on the midline.
    lefts = [c for v, c in result["centroids"].items() if int(v) % 2 == 1]
    rights = [c for v, c in result["centroids"].items() if int(v) % 2 == 0]
    assert all(c[0] < 0 for c in lefts), f"left nodes not on the left: {lefts}"
    assert all(c[0] > 0 for c in rights), f"right nodes not on the right: {rights}"


def test_unsplit_bilateral_centroids_sit_on_the_midline(func_path, tmp_path):
    """The trap split_hemispheres exists to avoid, asserted so it stays true."""
    atlas = get_atlas_nifti_path("yeo_7")
    result = atlas_connectivity(
        file_path=func_path, atlas_path=atlas,
        atlas_labels=get_atlas_label_map("yeo_7"), atlas_id="yeo_7",
        work_dir=tmp_path,
    )
    result.pop("_matrix_array")
    visual = result["centroids"]["1"]
    assert abs(visual[0]) < 8, (
        "Yeo Visual is bilateral, so its unsplit centroid must land near x=0 — "
        f"got {visual}. If this ever moves, the atlas stopped being bilateral."
    )


def test_atlas_connectivity_reports_dropped(func_path, tmp_path):
    """A parcel with no voxels is NAMED, not silently dropped from the matrix."""
    atlas = get_atlas_nifti_path("yeo_7")
    img = nib.load(atlas)
    data = np.asarray(img.dataobj).astype(np.int32)
    data[data == 5] = 0                      # erase Limbic entirely
    holed = tmp_path / "yeo_7_no_limbic.nii.gz"
    nib.save(nib.Nifti1Image(data, img.affine, img.header), str(holed))

    result = atlas_connectivity(
        file_path=func_path, atlas_path=str(holed),
        atlas_labels=get_atlas_label_map("yeo_7"), atlas_id="yeo_7",
        work_dir=tmp_path,
    )
    result.pop("_matrix_array")
    assert result["n_regions_total"] == 7
    assert result["n_regions_retained"] == 6
    assert result["dropped_regions"] == ["Limbic"]
    assert "Limbic" not in result["labels"]
    note = honesty_note(result)
    assert "6 of 7" in note and "Limbic" in note
    # The two reasons a region can be missing are reported separately: this
    # parcel is absent from the atlas volume, not lost in resampling.
    assert result["regions_absent_from_atlas"] == ["Limbic"]
    assert result["regions_lost_in_resampling"] == []
    assert "no voxels in the atlas itself" in note


def test_tangent_kind_rejected(func_path, tmp_path):
    """'tangent' needs a group of subjects — say so, never fake a matrix."""
    atlas = get_atlas_nifti_path("yeo_7")
    with pytest.raises(AtlasConnectivityError) as exc:
        atlas_connectivity(
            file_path=func_path, atlas_path=atlas,
            atlas_labels=get_atlas_label_map("yeo_7"), atlas_id="yeo_7",
            kind="tangent", work_dir=tmp_path,
        )
    msg = str(exc.value).lower()
    assert "several subjects" in msg or "group" in msg
    assert "correlation" in msg          # tells the user what to use instead


@pytest.mark.parametrize("kind", ["correlation", "partial correlation",
                                  "covariance", "precision"])
def test_supported_kinds_all_finite(func_path, tmp_path, kind):
    atlas = get_atlas_nifti_path("yeo_7")
    result = atlas_connectivity(
        file_path=func_path, atlas_path=atlas,
        atlas_labels=get_atlas_label_map("yeo_7"), atlas_id="yeo_7",
        kind=kind, work_dir=tmp_path,
    )
    m = result.pop("_matrix_array")
    assert np.all(np.isfinite(m)), f"{kind} produced non-finite values"


def test_3d_input_refused(tmp_path):
    """A structural scan has no time axis — refuse, do not invent one."""
    t1 = get_sample("sample_t1")
    assert t1 is not None
    with pytest.raises(AtlasConnectivityError) as exc:
        atlas_connectivity(
            file_path=str(t1["path"]), atlas_path=get_atlas_nifti_path("yeo_7"),
            atlas_labels=get_atlas_label_map("yeo_7"), atlas_id="yeo_7",
            work_dir=tmp_path,
        )
    assert "4D" in str(exc.value)


def test_split_label_image_values(tmp_path):
    """Odd = left, even = right, and every original parcel survives."""
    atlas = get_atlas_nifti_path("yeo_7")
    out = split_label_image_by_hemisphere(atlas, tmp_path / "split.nii.gz")
    img = nib.load(str(out))
    data = np.asarray(img.dataobj)
    values = sorted(int(v) for v in np.unique(data) if v != 0)
    assert values == list(range(1, 15))

    aff = img.affine
    i, j, k = np.indices(data.shape)
    x = aff[0, 0] * i + aff[0, 1] * j + aff[0, 2] * k + aff[0, 3]
    odd = (data > 0) & (data % 2 == 1)
    even = (data > 0) & (data % 2 == 0)
    assert (x[odd] < 0).all(), "odd labels must be left-hemisphere"
    assert (x[even] >= 0).all(), "even labels must be right-hemisphere"

    names = split_label_names(get_atlas_label_map("yeo_7"))
    assert len(names) == 14
    assert names[0] == {"index": 1, "name": "Visual (L)",
                        "color": names[0]["color"]}


# ----------------------------- the route -----------------------------

def test_route_writes_png_and_csv_and_records(func_path):
    """The endpoint returns a matrix, real files on disk, and a session entry."""
    from reproducibility.session import get_current_session, reset_session

    reset_session()
    payload = _run(analysis_atlas_connectivity({
        "file_path": func_path, "atlas_id": "yeo_7", "kind": "correlation",
    }))

    assert len(payload["matrix"]) == payload["n_regions_retained"] == 7
    assert payload["plot_url"].startswith("/plots/")
    assert payload["csv_url"].endswith(".csv")
    assert payload["note"]

    from api.core import PLOTS_DIR
    png = PLOTS_DIR / payload["task_id"] / "atlas_connectivity.png"
    csv_path = PLOTS_DIR / payload["task_id"] / "atlas_connectivity.csv"
    assert png.exists() and png.stat().st_size > 1000, "PNG must not be empty"
    assert png.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n", "not a real PNG"
    assert csv_path.exists()

    rows = list(csv.reader(csv_path.open()))
    assert rows[0][1:] == payload["labels"]
    assert len(rows) == 8                     # header + 7 regions

    session = get_current_session()
    recorded = [a for a in session.actions if a.kind == "connectivity_matrix"]
    assert len(recorded) == 1, "the run must land in the notebook exactly once"
    action = recorded[0]
    assert action.params["atlas_id"] == "yeo_7"
    assert action.params["n_regions_retained"] == 7
    # The snippet must be the code that actually ran, not the old corrcoef one.
    assert "NiftiLabelsMasker" in action.code
    assert "ConnectivityMeasure" in action.code
    assert "zscore_sample" in action.code
    assert any(o.get("type") == "image" for o in (action.outputs_rich or []))


def test_route_rejects_tangent_with_400(func_path):
    with pytest.raises(HTTPException) as exc:
        _run(analysis_atlas_connectivity({
            "file_path": func_path, "atlas_id": "yeo_7", "kind": "tangent",
        }))
    assert exc.value.status_code == 400
    assert "subjects" in str(exc.value.detail)


def test_route_rejects_unknown_atlas(func_path):
    with pytest.raises(HTTPException) as exc:
        _run(analysis_atlas_connectivity({
            "file_path": func_path, "atlas_id": "not_an_atlas",
        }))
    assert exc.value.status_code == 404


def test_route_requires_file_and_atlas():
    for body in ({"atlas_id": "yeo_7"}, {"file_path": "/x.nii.gz"}):
        with pytest.raises(HTTPException) as exc:
            _run(analysis_atlas_connectivity(body))
        assert exc.value.status_code == 400


def test_route_split_hemispheres_doubles_the_matrix(func_path):
    payload = _run(analysis_atlas_connectivity({
        "file_path": func_path, "atlas_id": "yeo_7", "split_hemispheres": True,
    }))
    assert payload["n_regions_retained"] == 14
    assert payload["labels"][0].endswith("(L)")


# ----------------------------- MNI152 template -----------------------------

def test_mni152_template_is_served_and_valid():
    response = _run(get_mni152_template())
    path = Path(response.path)
    assert path.exists() and path.stat().st_size > 10_000
    img = nib.load(str(path))
    assert len(img.shape) == 3
    assert all(abs(z - 2.0) < 0.01 for z in img.header.get_zooms()[:3]), \
        "the bundled template must be the 2 mm one"
    # A real MNI152 grid, not an identity affine.
    assert not np.allclose(img.affine, np.eye(4))


def test_mni152_template_info_describes_itself():
    info = _run(get_mni152_template_info())
    assert info["id"] == "mni152_2mm"
    assert info["voxel_size"] == [2.0, 2.0, 2.0]
    assert info["shape"] == [99, 117, 95]
    assert "not your participant" in info["note"]


# ----------------------------- threshold honesty -----------------------------

def test_threshold_region_count_is_measured_not_assumed():
    """SPEC-VIZ §2.5: the slider must say how much of the atlas is left.

    Measured on the bundled probabilistic Harvard-Oxford: 48/48 at 25 % and
    50 %, but only 37/48 at 75 % — eleven regions stop existing.
    """
    from atlas.manager import count_regions_at_threshold

    at25 = count_regions_at_threshold("harvard_oxford", 25)
    at50 = count_regions_at_threshold("harvard_oxford", 50)
    at75 = count_regions_at_threshold("harvard_oxford", 75)

    assert at25["n_regions_total"] == 48
    assert at25["n_regions_present"] == 48
    assert at50["n_regions_present"] == 48
    assert at75["n_regions_present"] == 37, "the 75 % cliff moved — re-measure it"
    assert len(at75["missing_regions"]) == 11
    # Fewer voxels survive as the bar rises; this is what the slider promises.
    assert at25["n_nonzero_voxels"] > at50["n_nonzero_voxels"] > at75["n_nonzero_voxels"]


def test_threshold_info_route_reports_the_count():
    from api.atlas import get_atlas_threshold_info

    info = _run(get_atlas_threshold_info("harvard_oxford", 75))
    assert info["supports_threshold"] is True
    assert info["n_regions_present"] == 37
    assert info["n_regions_total"] == 48
    assert len(info["missing_regions"]) == 11

    # A fixed parcellation must say plainly that there is nothing to threshold.
    fixed = _run(get_atlas_threshold_info("yeo_7"))
    assert fixed["supports_threshold"] is False
    assert fixed["reason"]
    assert fixed["n_regions_present"] is None


def test_atlas_volume_json_route_is_gone():
    """TASKS P4b-7: the megabyte-JSON path retired with the canvas viewer."""
    import api.atlas as atlas_api
    import atlas.manager as manager

    assert not hasattr(atlas_api, "get_atlas_volume")
    assert not hasattr(manager, "get_atlas_volume_data")
    paths = [r.path for r in atlas_api.router.routes]
    assert "/atlas/{atlas_id}/volume" not in paths
    # What replaced it must still be there.
    assert "/atlas/{atlas_id}/nifti" in paths
    assert "/atlas/{atlas_id}/affine" in paths
