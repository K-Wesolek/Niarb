"""Per-vertex atlas labels on the bundled fsaverage5 surface (TASKS P5-1).

Fully offline: the bundled fsaverage5 pial GIFTIs under
``backend/data/surfaces/`` and the bundled atlas volumes under
``backend/data/atlases/``. The route handlers are called directly (async),
matching ``test_atlas_connectivity.py`` -- the repo ships no httpx.
"""
import asyncio
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from api.surface import get_surface_labels, surface_labels  # noqa: E402
from atlas.offline_assets import get_fsaverage5_pial_paths  # noqa: E402


def call(**kwargs):
    return asyncio.run(get_surface_labels(**kwargs))


# ===== The asset this whole feature stands on =====

def test_fsaverage5_is_bundled_not_downloaded():
    """The mesh must be on disk. A download at runtime breaks offline-first."""
    paths = get_fsaverage5_pial_paths()
    assert paths is not None, "fsaverage5 pial surfaces are not bundled"
    for side, p in paths.items():
        assert Path(p).stat().st_size > 10_000, f"{side} surface looks empty"


# ===== Yeo-7 =====

def test_surface_labels_offline():
    """SPEC-VIZ §5: 10 242 labels, values in {0..7}, LUT of 7, ~18.8 % unlabelled."""
    res = call(atlas="yeo_7", hemi="left")

    assert res["mesh"] == "fsaverage5"
    assert res["n_vertices"] == 10242
    assert len(res["labels"]) == 10242
    assert set(res["labels"]) <= set(range(0, 8))
    assert len(res["lut"]) == 7
    assert 15.0 < res["unlabelled_pct"] < 25.0
    # Every one of the seven networks actually reaches the surface.
    assert res["n_regions_on_surface"] == 7


def test_yeo_lut_carries_the_canonical_colours():
    """Visual is RGB(120, 18, 134) in the Yeo colour table — not a generated hue."""
    res = call(atlas="yeo_7", hemi="left")
    by_name = {e["name"]: e["color"] for e in res["lut"]}
    assert by_name["Visual"] == [120, 18, 134]


def test_both_hemispheres_concatenate_left_then_right():
    """`hemi=both` must match the vertex order of GET /brain-mesh (lh then rh)."""
    left = call(atlas="yeo_7", hemi="left")
    right = call(atlas="yeo_7", hemi="right")
    both = call(atlas="yeo_7", hemi="both")

    assert both["n_vertices"] == 20484
    assert both["hemi_order"] == ["left", "right"]
    assert both["labels"][:10242] == left["labels"]
    assert both["labels"][10242:] == right["labels"]


def test_surface_labels_centroids_are_lateralised():
    """SPEC-VIZ §5 + §3.2: no node may sit on the midline.

    A bilateral parcel's whole-brain centroid lands at x ≈ 2.6 mm, which is
    inside neither hemisphere. Splitting first is what makes these usable as
    connectome nodes.
    """
    res = call(atlas="yeo_7", hemi="both")
    assert res["nodes"], "no centroids returned"
    for node in res["nodes"]:
        x = node["coordinates"][0]
        assert abs(x) > 5.0, f"{node['name']} ({node['hemi']}) centroid at x={x}"
        if node["hemi"] == "left":
            assert x < 0, f"left {node['name']} centroid has x={x}"
        else:
            assert x > 0, f"right {node['name']} centroid has x={x}"


def test_visual_centroid_matches_the_measured_value():
    """Yeo-7 Visual splits to L [-22.4, -77.6, 3.6] / R [24.3, -73.4, 4.3]."""
    res = call(atlas="yeo_7", hemi="both")
    by_key = {n["key"]: n for n in res["nodes"]}
    left = by_key["1L"]["coordinates"]
    right = by_key["1R"]["coordinates"]
    assert by_key["1L"]["name"] == "Visual"
    assert left[0] == pytest.approx(-22.4, abs=1.0)
    assert left[1] == pytest.approx(-77.6, abs=1.0)
    assert right[0] == pytest.approx(24.3, abs=1.0)
    assert right[1] == pytest.approx(-73.4, abs=1.0)


def test_centroid_keys_and_nodes_agree():
    res = call(atlas="yeo_7", hemi="both")
    assert set(res["centroids"]) == {n["key"] for n in res["nodes"]}
    for node in res["nodes"]:
        assert res["centroids"][node["key"]] == node["coordinates"]


# ===== Harvard-Oxford =====

def test_harvard_oxford_surface_labels():
    res = call(atlas="harvard_oxford", hemi="left")
    assert res["n_vertices"] == 10242
    assert len(res["lut"]) == 48
    assert max(res["labels"]) <= 48
    assert 10.0 < res["unlabelled_pct"] < 30.0
    # A cortical atlas must cover most of the cortical surface.
    assert res["n_regions_on_surface"] >= 40


# ===== Honesty of the payload =====

def test_response_states_how_it_was_sampled_and_what_is_approximate():
    res = call(atlas="yeo_7", hemi="left")
    assert res["sampling"]["method"] == "nilearn.surface.vol_to_surf"
    assert res["sampling"]["radius_mm"] == 3.0
    assert "fsaverage5" in res["caveat"]
    assert "approximate" in res["caveat"]
    # The unlabelled fraction is reported, not hidden.
    assert res["unlabelled_vertices"] == res["labels"].count(0)


def test_json_safe_native_types_only():
    """numpy scalars in a response are an HTTP 500 (RESEARCH §8.4)."""
    import json

    res = call(atlas="yeo_7", hemi="left")
    json.dumps(res)  # raises TypeError on numpy types
    assert all(type(v) is int for v in res["labels"][:50])
    assert type(res["unlabelled_pct"]) is float


# ===== Refusals =====

def test_unknown_atlas_is_404():
    with pytest.raises(HTTPException) as exc:
        call(atlas="not_an_atlas", hemi="left")
    assert exc.value.status_code == 404


def test_bad_hemi_is_400_with_a_readable_reason():
    with pytest.raises(HTTPException) as exc:
        call(atlas="yeo_7", hemi="middle")
    assert exc.value.status_code == 400
    assert "left" in str(exc.value.detail)


def test_missing_surface_asset_is_reported_not_faked(monkeypatch):
    """If the bundled mesh disappears we say so — we never invent a surface."""
    import api.surface as surface_mod

    surface_labels.cache_clear()
    monkeypatch.setattr(
        "atlas.offline_assets.load_fsaverage5_pial", lambda: None
    )
    with pytest.raises(HTTPException) as exc:
        asyncio.run(surface_mod.get_surface_labels(atlas="yeo_17", hemi="left"))
    assert exc.value.status_code == 503
    assert "bundled" in str(exc.value.detail).lower()
    surface_labels.cache_clear()


# ===== Caching =====

def test_second_call_is_served_from_the_cache():
    surface_labels.cache_clear()
    surface_labels("yeo_17", "left")
    before = surface_labels.cache_info()
    surface_labels("yeo_17", "left")
    after = surface_labels.cache_info()
    assert after.hits == before.hits + 1
