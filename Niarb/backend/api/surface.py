"""Surface routes: per-vertex atlas labels on the bundled fsaverage5 mesh.

The Edu 3D Brain page paints a cortical surface with an atlas parcellation.
Doing that honestly means sampling the atlas *volume* at the surface vertices
(``nilearn.surface.vol_to_surf``) rather than guessing a region from the
nearest parcel centroid -- the old ``mesh_generator._label_vertices`` did the
latter and happily assigned a label to a vertex 20 mm from any parcel, which is
why it claimed ~95 % of the cortex was labelled when the honest figure for Yeo
is ~81 %.

What is measured and what is not:

* ``labels`` -- measured. One atlas value per vertex, 0 where the atlas has
  nothing there (medial wall, subcortex). ``unlabelled_pct`` reports how much
  of the surface that is, and the client must render those vertices grey
  instead of pretending they belong somewhere.
* ``nodes``/``centroids`` -- measured. The centre of mass of each parcel,
  computed **per hemisphere**, in MNI millimetres. Bilateral atlases (Yeo,
  Harvard-Oxford cortical) put one label on both sides, so a whole-brain
  centroid lands near the midline and is useless as a connectome node
  (SPEC-VIZ §3.2). Splitting by hemisphere first is what makes these usable.
* the fsaverage5 surface itself is FreeSurfer's average brain in MNI305, while
  the atlases are MNI152. The two differ by a small affine, so parcel borders
  on this surface are approximate. ``caveat`` says so in the response, and the
  UI shows it.
"""
from __future__ import annotations

import asyncio
from functools import lru_cache

from fastapi import APIRouter, HTTPException

from api.core import logger

router = APIRouter()

HEMIS = ("left", "right", "both")

#: Sampling parameters. ``radius=3.0`` with a single sample is the nearest
#: voxel within 3 mm of the vertex -- no smearing, no mode over a sphere that
#: would invent a border where the atlas has none. Measured on the bundled
#: assets: 18.8 % of Yeo vertices unlabelled, which is the medial wall.
_SAMPLE_RADIUS = 3.0
_N_SAMPLES = 1

_CAVEAT = (
    "The surface is fsaverage5 (FreeSurfer's average brain, ~10 000 vertices "
    "per hemisphere), not your participant's cortex. Atlas colours are sampled "
    "from the MNI volume onto that surface, and fsaverage (MNI305) and MNI152 "
    "differ by a small affine, so parcel borders here are approximate — use the "
    "2D viewer when you need the exact voxel."
)


def _sample_hemi(atlas_path: str, hemi: str):
    """Per-vertex atlas value for one hemisphere of fsaverage5."""
    import numpy as np
    import nibabel as nib
    from nilearn.surface import vol_to_surf

    from atlas.offline_assets import load_fsaverage5_pial

    surfaces = load_fsaverage5_pial()
    if surfaces is None:
        raise RuntimeError(
            "The bundled fsaverage5 pial surfaces are missing under "
            "backend/data/surfaces/. Niarb never downloads them at runtime, so "
            "the surface cannot be labelled."
        )

    coords, faces = surfaces[hemi]
    img = nib.load(str(atlas_path))
    tex = vol_to_surf(
        img,
        (coords, faces),
        interpolation="nearest_most_frequent",
        radius=_SAMPLE_RADIUS,
        n_samples=_N_SAMPLES,
    )
    return np.nan_to_num(tex).astype(np.int32)


def _hemi_centroids(atlas_path: str, side: str) -> dict[int, list[float]]:
    """Centre of mass of every parcel, restricted to one hemisphere.

    ``side`` is ``"left"`` (world x < 0) or ``"right"`` (world x >= 0). The
    restriction is the whole point: without it a bilateral parcel's centroid
    sits on the midline (measured for Yeo Visual: [2.6, -75.4, 4.0]) and is not
    a place any node belongs.
    """
    import numpy as np
    import nibabel as nib

    img = nib.load(str(atlas_path))
    data = np.asarray(img.dataobj).astype(np.int32)
    if data.ndim > 3:
        data = data[..., 0]
    aff = img.affine

    i, j, k = np.indices(data.shape)
    world_x = aff[0, 0] * i + aff[0, 1] * j + aff[0, 2] * k + aff[0, 3]
    in_side = world_x < 0 if side == "left" else world_x >= 0

    out: dict[int, list[float]] = {}
    values = np.unique(data[(data > 0) & in_side])
    for v in values:
        idx = np.argwhere((data == v) & in_side)
        if idx.size == 0:
            continue
        world = aff[:3, :3] @ idx.mean(axis=0) + aff[:3, 3]
        out[int(v)] = [round(float(c), 1) for c in world]
    return out


@lru_cache(maxsize=8)
def surface_labels(atlas_id: str, hemi: str) -> dict:
    """Per-vertex atlas labels + per-hemisphere parcel centroids.

    Cached like ``generate_brain_mesh``: the geometry never changes and the
    atlas volume never changes, so the sampling is done once per (atlas, hemi).
    """
    import numpy as np

    from atlas.manager import (
        ATLAS_REGISTRY,
        get_atlas_label_map,
        get_atlas_nifti_path,
    )

    info = ATLAS_REGISTRY.get(atlas_id)
    if info is None:
        raise KeyError(atlas_id)

    atlas_path = get_atlas_nifti_path(atlas_id)
    if atlas_path is None:
        raise RuntimeError(
            f"Atlas '{atlas_id}' has no bundled NIfTI volume, so its parcels "
            "cannot be sampled onto the surface."
        )

    sides = ("left", "right") if hemi == "both" else (hemi,)

    per_hemi = [_sample_hemi(atlas_path, s) for s in sides]
    labels = np.concatenate(per_hemi) if len(per_hemi) > 1 else per_hemi[0]

    lut = [
        {
            "index": int(lbl["index"]),
            "name": str(lbl["name"]),
            "color": [int(c) for c in (lbl.get("color") or [200, 200, 200])],
        }
        for lbl in get_atlas_label_map(atlas_id)
        if int(lbl["index"]) > 0
    ]
    names = {e["index"]: e["name"] for e in lut}
    colors = {e["index"]: e["color"] for e in lut}

    nodes: list[dict] = []
    centroids: dict[str, list[float]] = {}
    for side in sides:
        suffix = {"left": "L", "right": "R"}[side]
        for value, coord in sorted(_hemi_centroids(atlas_path, side).items()):
            key = f"{value}{suffix}" if hemi == "both" else str(value)
            centroids[key] = coord
            nodes.append({
                "key": key,
                "index": value,
                "name": names.get(value, f"Region {value}"),
                "hemi": side,
                "coordinates": coord,
                "color": colors.get(value, [200, 200, 200]),
            })

    present = sorted(int(v) for v in np.unique(labels) if int(v) > 0)
    n_vertices = int(labels.size)
    unlabelled = int((labels == 0).sum())

    return {
        "atlas": atlas_id,
        "atlas_name": info.get("name", atlas_id),
        "hemi": hemi,
        "mesh": "fsaverage5",
        "hemi_order": list(sides),
        "n_vertices": n_vertices,
        "labels": [int(v) for v in labels.tolist()],
        "lut": lut,
        "nodes": nodes,
        "centroids": centroids,
        "regions_on_surface": present,
        "n_regions_on_surface": len(present),
        "unlabelled_vertices": unlabelled,
        "unlabelled_pct": round(100.0 * unlabelled / n_vertices, 1) if n_vertices else 0.0,
        "sampling": {
            "method": "nilearn.surface.vol_to_surf",
            "interpolation": "nearest_most_frequent",
            "radius_mm": _SAMPLE_RADIUS,
            "n_samples": _N_SAMPLES,
        },
        "caveat": _CAVEAT,
    }


@router.get("/surface/labels")
async def get_surface_labels(atlas: str = "yeo_7", hemi: str = "both"):
    """Per-vertex atlas labels on the bundled fsaverage5 cortical surface.

    ``hemi=both`` concatenates left then right, which is exactly the vertex
    order ``GET /brain-mesh`` uses, so a client can fetch the 2.1 MB geometry
    once and then swap 30 KB of labels per atlas.
    """
    from atlas.manager import ATLAS_REGISTRY

    if hemi not in HEMIS:
        raise HTTPException(
            status_code=400,
            detail=f"hemi must be one of {', '.join(HEMIS)} (got '{hemi}')",
        )
    if atlas not in ATLAS_REGISTRY:
        raise HTTPException(status_code=404, detail=f"Atlas '{atlas}' not found")

    try:
        return await asyncio.to_thread(surface_labels, atlas, hemi)
    except RuntimeError as exc:
        # Missing bundled asset — say what is missing, never fake a surface.
        logger.error("Surface labelling unavailable: %s", exc)
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except Exception as exc:
        logger.error("Surface labelling failed for %s/%s: %s",
                     atlas, hemi, exc, exc_info=True)
        raise HTTPException(
            status_code=500,
            detail=f"Could not sample '{atlas}' onto the fsaverage5 surface: {exc}",
        ) from exc
