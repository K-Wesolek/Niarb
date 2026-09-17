"""Atlas correctness: bundled, offline, and label/value consistent.

Every bundled atlas must satisfy three invariants:

1. It loads with the network completely unreachable (offline-first).
2. Its label indices are exactly the non-zero voxel values in its volume --
   no half-named parcels, no phantom regions.
3. The ``region_count`` advertised by the registry is the truth.

Plus the two atlases the product actually promises -- Harvard-Oxford (with an
adjustable segmentation threshold) and Yeo networks -- get dedicated checks.
"""
import socket
import sys
from pathlib import Path

import numpy as np
import nibabel as nib
import pytest

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from atlas import manager  # noqa: E402
from atlas.manager import (  # noqa: E402
    ATLAS_REGISTRY,
    BUNDLED_ATLAS_DIR,
    get_atlas_affine,
    get_atlas_label_map,
    get_atlas_nifti_path,
    get_available_atlases,
)

ATLAS_IDS = sorted(ATLAS_REGISTRY)


@pytest.fixture()
def no_network(monkeypatch):
    """Make every outbound socket raise, so a hidden fetch cannot pass."""

    def _boom(*args, **kwargs):
        raise AssertionError("network access attempted -- offline-first violated")

    monkeypatch.setattr(socket, "socket", _boom)
    monkeypatch.setattr(socket, "create_connection", _boom)
    get_atlas_label_map.cache_clear()
    yield
    get_atlas_label_map.cache_clear()


def _volume_values(atlas_id: str) -> set[int]:
    path = get_atlas_nifti_path(atlas_id, manager.ATLAS_CACHE_DIR)
    assert path, f"{atlas_id}: no bundled NIfTI"
    data = np.asarray(nib.load(str(path)).dataobj)
    return {int(v) for v in np.unique(data) if int(v) != 0}


@pytest.mark.parametrize("atlas_id", ATLAS_IDS)
def test_atlas_is_bundled(atlas_id):
    assert (BUNDLED_ATLAS_DIR / f"{atlas_id}.nii.gz").exists(), (
        f"{atlas_id} is not bundled -- it would need a network fetch"
    )


@pytest.mark.parametrize("atlas_id", ATLAS_IDS)
def test_labels_load_offline(atlas_id, no_network):
    labels = get_atlas_label_map(atlas_id)
    assert labels, f"{atlas_id}: no labels offline"


@pytest.mark.parametrize("atlas_id", ATLAS_IDS)
def test_label_indices_match_volume_values(atlas_id):
    values = _volume_values(atlas_id)
    indices = {lbl["index"] for lbl in get_atlas_label_map(atlas_id)}
    assert indices == values, (
        f"{atlas_id}: labels {sorted(indices - values)[:5]} have no voxels; "
        f"voxel values {sorted(values - indices)[:5]} have no label"
    )


@pytest.mark.parametrize("atlas_id", ATLAS_IDS)
def test_region_count_is_truthful(atlas_id):
    assert ATLAS_REGISTRY[atlas_id]["region_count"] == len(_volume_values(atlas_id))


@pytest.mark.parametrize("atlas_id", ATLAS_IDS)
def test_every_label_has_a_distinct_colour(atlas_id):
    """The frontend builds its NiiVue LUT from these colours."""
    labels = get_atlas_label_map(atlas_id)
    colours = [tuple(lbl["color"]) for lbl in labels]
    assert len(colours) == len(labels), f"{atlas_id}: a label has no colour"
    for c in colours:
        assert len(c) == 3 and all(0 <= v <= 255 for v in c), c
    assert len(set(colours)) == len(colours), f"{atlas_id}: duplicate colours"


@pytest.mark.parametrize("atlas_id", ATLAS_IDS)
def test_registry_listing_matches_labels(atlas_id):
    listed = {a["id"]: a for a in get_available_atlases()}
    assert listed[atlas_id]["region_count"] == len(get_atlas_label_map(atlas_id))


@pytest.mark.parametrize("atlas_id", ATLAS_IDS)
def test_atlas_is_on_a_valid_mni_grid(atlas_id):
    meta = get_atlas_affine(atlas_id)
    assert meta, f"{atlas_id}: no spatial metadata"
    assert meta["sform_code"] or meta["qform_code"], f"{atlas_id}: no valid affine code"
    assert len(meta["shape"]) == 3


# ===== Yeo networks =====

YEO_7_EXPECTED = [
    "Visual", "Somatomotor", "Dorsal Attention", "Ventral Attention",
    "Limbic", "Frontoparietal", "Default",
]


def test_yeo_7_has_canonical_names_and_colours(no_network):
    labels = get_atlas_label_map("yeo_7")
    assert [l["name"] for l in labels] == YEO_7_EXPECTED
    # Canonical Yeo purple for the visual network.
    assert tuple(labels[0]["color"]) == (120, 18, 134)


def test_yeo_17_has_seventeen_networks(no_network):
    labels = get_atlas_label_map("yeo_17")
    assert len(labels) == 17
    assert [l["index"] for l in labels] == list(range(1, 18))


@pytest.mark.parametrize("atlas_id", ["yeo_7", "yeo_17"])
def test_yeo_shares_the_harvard_oxford_grid(atlas_id):
    yeo = get_atlas_affine(atlas_id)
    ho = get_atlas_affine("harvard_oxford")
    assert yeo["shape"] == ho["shape"]
    assert np.allclose(yeo["affine"], ho["affine"])


# ===== Harvard-Oxford adjustable threshold =====

def test_probabilistic_harvard_oxford_is_bundled():
    path = BUNDLED_ATLAS_DIR / "harvard_oxford_prob.nii.gz"
    assert path.exists()
    img = nib.load(str(path))
    assert img.ndim == 4 and img.shape[3] == 48


@pytest.mark.parametrize("threshold", [10, 25, 50, 75])
def test_threshold_produces_a_label_volume(threshold, no_network):
    path = manager.get_atlas_nifti_path("harvard_oxford", manager.ATLAS_CACHE_DIR,
                                        threshold=threshold)
    assert path
    data = np.asarray(nib.load(str(path)).dataobj)
    assert data.ndim == 3
    values = {int(v) for v in np.unique(data) if int(v) != 0}
    assert values and max(values) <= 48


def test_higher_threshold_is_stricter(no_network):
    def n_labelled(thr):
        p = manager.get_atlas_nifti_path("harvard_oxford", manager.ATLAS_CACHE_DIR,
                                         threshold=thr)
        return int((np.asarray(nib.load(str(p)).dataobj) > 0).sum())

    counts = [n_labelled(t) for t in (10, 25, 50, 75)]
    assert counts == sorted(counts, reverse=True), counts
    assert counts[0] > counts[-1]


def test_threshold_25_reproduces_the_bundled_maxprob_parcellation(no_network):
    """FSL's cort-maxprob-thr25 is argmax over the prob maps at 25 % --
    if our thresholding agrees exactly, the pipeline is right."""
    derived = np.asarray(nib.load(str(
        manager.get_atlas_nifti_path("harvard_oxford", manager.ATLAS_CACHE_DIR,
                                     threshold=25)
    )).dataobj)
    bundled = np.asarray(nib.load(str(BUNDLED_ATLAS_DIR / "harvard_oxford.nii.gz")).dataobj)
    assert np.array_equal(derived.astype("int16"), bundled.astype("int16"))
