"""
WP4 atlas spatial-correctness + real-label regression tests.

Fully offline: every assertion uses only the bundled atlas .nii.gz / .txt
files under backend/data/atlases (no network). The three MRIcroGL atlases
(aal, aicha, natbrainlab) are always bundled and are asserted strictly.
The two nilearn atlases (harvard_oxford, destrieux) are only asserted when
their offline cache resolves (they are not bundled in the repo) — mirroring
the bundled-only offline contract used by test_golden_paths.py.

Covers:
  A1  valid non-identity MNI affine + plausible world bbox (all atlases)
  A3  /atlas/{id}/affine is JSON-safe and describes the real grid
  A4  MNI coordinate -> region round-trips in real MNI space
  B4  real (non-placeholder) AICHA & NatBrainLab labels, count == volume
"""
import json
import sys
from pathlib import Path

import numpy as np
import nibabel as nib
import pytest

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from atlas.manager import (  # noqa: E402
    ATLAS_CACHE_DIR,
    ATLAS_REGISTRY,
    _get_mricrogl_atlas_path,
    get_atlas_affine,
    get_atlas_label_map,
    get_atlas_nifti_path,
    get_atlas_regions,
    get_region_at_coordinate,
)

BUNDLED = ("aal", "aicha", "natbrainlab")          # always present in repo
NILEARN = ("harvard_oxford", "destrieux")          # offline-cache only
ALL_ATLASES = BUNDLED + NILEARN

# Rough MNI152 world envelope (generous neighbour tolerance).
MNI_X = (-95, 95)
MNI_Y = (-130, 90)
MNI_Z = (-75, 110)


def _resolve(atlas_id):
    """Resolve atlas .nii.gz path; None if a nilearn atlas has no offline cache."""
    src = ATLAS_REGISTRY[atlas_id]["source"]
    if src == "mricrogl":
        return _get_mricrogl_atlas_path(atlas_id)
    return get_atlas_nifti_path(atlas_id, ATLAS_CACHE_DIR)


def _atlas_param(atlas_id):
    if atlas_id in BUNDLED:
        return atlas_id
    if _resolve(atlas_id) is None:
        return pytest.param(
            atlas_id,
            marks=pytest.mark.skip(reason=f"{atlas_id}: no offline cache (not bundled)"),
        )
    return atlas_id


# ----------------------------- A1 -----------------------------

@pytest.mark.parametrize("atlas_id", [_atlas_param(a) for a in ALL_ATLASES])
def test_a1_valid_non_identity_mni_affine(atlas_id):
    path = _resolve(atlas_id)
    assert path, f"{atlas_id}: atlas not resolvable offline"
    img = nib.load(str(path))
    aff = np.asarray(img.affine, dtype=np.float64)
    shape = img.shape[:3]

    # Not identity, not degenerate.
    assert not np.allclose(aff, np.eye(4)), f"{atlas_id}: identity affine (broken header)"
    det = abs(np.linalg.det(aff[:3, :3]))
    assert det > 1e-6, f"{atlas_id}: degenerate affine det={det}"

    # World bounding box roughly MNI.
    corners = []
    for i in (0, shape[0] - 1):
        for j in (0, shape[1] - 1):
            for k in (0, shape[2] - 1):
                corners.append((aff @ np.array([i, j, k, 1.0]))[:3])
    corners = np.asarray(corners)
    bmin, bmax = corners.min(axis=0), corners.max(axis=0)
    assert bmin[0] >= MNI_X[0] - 15 and bmax[0] <= MNI_X[1] + 15, f"{atlas_id}: X bbox {bmin[0]}..{bmax[0]}"
    assert bmin[1] >= MNI_Y[0] - 15 and bmax[1] <= MNI_Y[1] + 15, f"{atlas_id}: Y bbox {bmin[1]}..{bmax[1]}"
    assert bmin[2] >= MNI_Z[0] - 15 and bmax[2] <= MNI_Z[1] + 15, f"{atlas_id}: Z bbox {bmin[2]}..{bmax[2]}"
    # Plausible brain extent (whole-head coverage in X and Y).
    assert (bmax[0] - bmin[0]) > 100, f"{atlas_id}: X extent too small"
    assert (bmax[1] - bmin[1]) > 100, f"{atlas_id}: Y extent too small"


# ----------------------------- A3 -----------------------------

@pytest.mark.parametrize("atlas_id", [_atlas_param(a) for a in ALL_ATLASES])
def test_a3_get_atlas_affine_payload_json_safe(atlas_id):
    meta = get_atlas_affine(atlas_id)
    assert meta is not None, f"{atlas_id}: get_atlas_affine returned None"
    need = {"affine", "shape", "voxel_size", "sform_code", "qform_code", "world_bbox"}
    assert need <= set(meta), f"{atlas_id}: missing {need - set(meta)}"

    # Native JSON types only (numpy float32 caused a 500 in WP1).
    json.dumps(meta)
    aff = meta["affine"]
    assert len(aff) == 4 and all(len(r) == 4 for r in aff)
    assert all(isinstance(v, float) for row in aff for v in row), f"{atlas_id}: affine not native float"
    assert isinstance(meta["sform_code"], int)
    assert isinstance(meta["qform_code"], int)
    assert all(isinstance(v, float) for v in meta["voxel_size"])
    wb = meta["world_bbox"]
    assert set(wb) == {"min", "max"}
    assert all(isinstance(v, float) for v in wb["min"] + wb["max"])
    # Affine must match a non-identity grid.
    assert not np.allclose(np.asarray(aff), np.eye(4)), f"{atlas_id}: identity affine"


@pytest.mark.parametrize("atlas_id", list(BUNDLED))
def test_a3_nifti_and_affine_agree_on_the_grid(atlas_id):
    """The viewer loads /atlas/{id}/nifti and reads geometry from /affine.

    The old JSON ``/atlas/{id}/volume`` path is retired (TASKS P4b-7), so what
    matters now is that the served file and the advertised affine describe the
    same grid -- otherwise an overlay would land in the wrong place."""
    path = get_atlas_nifti_path(atlas_id, ATLAS_CACHE_DIR)
    assert path and Path(path).exists(), f"{atlas_id}: no servable NIfTI"
    img = nib.load(str(path))
    meta = get_atlas_affine(atlas_id)
    assert meta is not None
    assert meta["shape"] == [int(v) for v in img.shape[:3]], f"{atlas_id}: shape mismatch"
    assert np.allclose(np.asarray(meta["affine"]), img.affine), f"{atlas_id}: affine mismatch"
    json.dumps(meta)


# ----------------------------- A4 -----------------------------

def test_a4_aal_known_mni_coordinates():
    """Well-known MNI coords -> anatomically correct AAL region (hemisphere
    strict, structure allows immediate sensori-motor/limbic neighbours)."""
    r1 = get_region_at_coordinate("aal", -38, -22, 54)
    assert r1 is not None
    assert r1["region_name"].endswith("_L")
    assert any(s in r1["region_name"] for s in ("Precentral", "Postcentral")), r1

    r2 = get_region_at_coordinate("aal", 26, -22, -14)
    assert r2 is not None
    assert r2["region_name"].endswith("_R")
    assert any(s in r2["region_name"] for s in ("Hippocampus", "ParaHippocampal")), r2

    r3 = get_region_at_coordinate("aal", -8, -92, 2)
    assert r3 is not None
    assert r3["region_name"].endswith("_L")
    assert any(s in r3["region_name"] for s in ("Calcarine", "Lingual", "Occipital", "Cuneus")), r3

    # Out-of-brain -> nothing.
    assert get_region_at_coordinate("aal", 200, 200, 200) is None


@pytest.mark.parametrize("atlas_id", [_atlas_param(a) for a in ("aicha", "natbrainlab", "harvard_oxford", "destrieux")])
def test_a4_inbrain_nonempty_outofbrain_none(atlas_id):
    path = _resolve(atlas_id)
    assert path
    img = nib.load(str(path))
    data = np.asarray(img.dataobj)
    aff = img.affine
    vals = np.unique(data[data != 0])
    assert len(vals) > 0
    hits = 0
    tried = 0
    for L in vals[:8]:
        idx = np.argwhere(data == L)
        c = idx[len(idx) // 2]  # an interior voxel of this label
        w = aff @ np.array([c[0], c[1], c[2], 1.0])
        r = get_region_at_coordinate(atlas_id, float(w[0]), float(w[1]), float(w[2]))
        tried += 1
        if r and r["region_name"] not in (None, "Unknown") and not r["region_name"].startswith("Region "):
            hits += 1
    assert hits >= max(3, tried - 1), f"{atlas_id}: only {hits}/{tried} real in-brain hits"
    assert get_region_at_coordinate(atlas_id, 200.0, 200.0, 200.0) is None


# ----------------------------- B4 -----------------------------

@pytest.mark.parametrize("atlas_id", ["aicha", "natbrainlab"])
def test_b4_real_labels_match_volume(atlas_id):
    path = _resolve(atlas_id)
    assert path
    data = np.asarray(nib.load(str(path)).dataobj)
    vol_vals = sorted(int(v) for v in np.unique(data[data != 0]))

    lm = get_atlas_label_map(atlas_id)
    assert lm, f"{atlas_id}: empty label map"
    # Count == unique nonzero labels in the volume.
    assert len(lm) == len(vol_vals), f"{atlas_id}: {len(lm)} labels vs {len(vol_vals)} volume values"
    # Index set must match the volume's integer labels exactly.
    assert sorted(l["index"] for l in lm) == vol_vals, f"{atlas_id}: label index set != volume values"
    # No placeholder names remain.
    placeholders = [l["name"] for l in lm if "_Region_" in l["name"]]
    assert not placeholders, f"{atlas_id}: placeholder names remain: {placeholders[:5]}"
    # Names look like real anatomy (contain letters, not just an index pattern).
    assert all(any(ch.isalpha() for ch in l["name"]) for l in lm)

    regs = get_atlas_regions(atlas_id)
    assert regs is not None and len(regs) == len(vol_vals)


def test_b4_expected_known_region_names():
    """Spot-check a few authoritative names are present (sanity vs source)."""
    nbl = {l["index"]: l["name"] for l in get_atlas_label_map("natbrainlab")}
    assert nbl[1] == "Anterior_Commissure_Left"
    assert nbl[101] == "Anterior_Commissure_Right"
    assert nbl[16] == "Uncinate_Left"
    assert nbl[116] == "Uncinate_Right"

    aicha = {l["index"]: l["name"] for l in get_atlas_label_map("aicha")}
    assert aicha[1] == "G_Frontal_Sup-1"
    assert aicha[192] == "N_Thalamus-9"
    # AICHA naming convention prefixes (G_ gyrus, S_ sulcus, N_ nucleus).
    assert all(v.split("_")[0] in ("G", "S", "N") for v in aicha.values())


def test_harvard_oxford_fully_offline(monkeypatch):
    """Harvard-Oxford must load from the bundled NIfTI + static labels with NO
    nilearn fetch (offline-first). Blocking the fetcher must not break it."""
    import nilearn.datasets as nd

    def _blocked(*a, **k):
        raise AssertionError("nilearn fetch must NOT be called for harvard_oxford")

    monkeypatch.setattr(nd, "fetch_atlas_harvard_oxford", _blocked)

    labels = get_atlas_label_map("harvard_oxford")
    assert len(labels) == 48
    # Additive: labels now also carry a "color" for the viewer LUT.
    assert labels[0]["index"] == 1 and labels[0]["name"] == "Frontal Pole"
    assert labels[-1]["index"] == 48 and labels[-1]["name"] == "Occipital Pole"
    assert len(labels[0]["color"]) == 3

    # Nifti path + affine both resolve offline.
    path = get_atlas_nifti_path("harvard_oxford", ATLAS_CACHE_DIR)
    assert path and Path(path).exists()
    aff = get_atlas_affine("harvard_oxford")
    assert aff and aff["shape"] == [91, 109, 91]

    # Registry advertises the honest region count.
    assert ATLAS_REGISTRY["harvard_oxford"]["region_count"] == 48
