"""Atlas routes: registry, regions, labels, affine, NIfTI volume and brain mesh.
"""
from __future__ import annotations

import asyncio

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from api.core import (
    logger,
    DATA_DIR,
    record_data_op,
    get_current_session,
)
from reproducibility import outputs as _out
from reproducibility.snippets import snippet_for

router = APIRouter()


def _record_atlas_activation(atlas_id: str, threshold: int | None, path: str) -> None:
    """Record that an atlas was actually put on the data (TASKS P3-3).

    The viewer fetches this file the moment the user switches an atlas on, and
    again whenever they re-segment it at a new threshold — both are real,
    notebook-worthy decisions. Repeated identical fetches (a re-render, a panel
    reopening) are NOT: if the most recent atlas activation already names this
    atlas at this threshold, nothing new happened and nothing is recorded.
    """
    try:
        session = get_current_session()
        if session is not None:
            for a in reversed(session.actions):
                if a.kind != "atlas_activated":
                    continue
                if (a.params.get("atlas_id") == atlas_id
                        and a.params.get("threshold") == threshold):
                    return          # same atlas, same threshold — already recorded
                break               # a different activation is the latest one

        from atlas.manager import ATLAS_REGISTRY, get_atlas_label_map

        info = ATLAS_REGISTRY.get(atlas_id, {}) or {}
        labels = get_atlas_label_map(atlas_id) or []
        params = {
            "atlas_id": atlas_id,
            "threshold": threshold,
            "atlas_path": str(path),
            "atlas_name": info.get("name", atlas_id),
        }
        rows = [
            ["atlas", info.get("name", atlas_id)],
            ["regions with labels", len(labels)],
            ["file", str(path)],
        ]
        if threshold is not None:
            rows.append(["segmentation threshold", f"{threshold}%"])
        record_data_op(
            kind="atlas_activated",
            label=(f"Atlas activated: {info.get('name', atlas_id)}"
                   + (f" at {threshold}%" if threshold is not None else "")),
            params=params,
            inputs=[],
            outputs=[str(path)],
            metrics={"n_labels": len(labels),
                     **({"threshold_pct": int(threshold)} if threshold is not None else {})},
            why=(info.get("description") or
                 "An atlas parcellation was overlaid on the data."),
            outputs_rich=[
                _out.table("Atlas put on the data", rows),
                _out.text(
                    (f"Voxels join a region only where that region's probability "
                     f"is at least {threshold}%, so a higher number gives smaller, "
                     "more confident regions."
                     if threshold is not None else
                     "This atlas ships as a fixed parcellation, so there is no "
                     "segmentation threshold to adjust."),
                    "What the threshold means",
                ),
            ],
            code=snippet_for("atlas_activated", "", params),
        )
    except Exception as exc:  # recording must never break the viewer
        logger.warning("Recording atlas activation failed (ignored): %s", exc)

# ===== Atlas =====

@router.get("/atlas/list")
async def list_atlases():
    """List available brain atlases."""
    from atlas.manager import get_available_atlases
    return get_available_atlases()


@router.get("/atlas/{atlas_id}/threshold-info")
async def get_atlas_threshold_info(atlas_id: str, threshold: int | None = None):
    """Whether this atlas can be re-segmented at a user-chosen threshold, and
    how many of its regions still exist there.

    Only atlases that ship probability maps can honestly be re-thresholded;
    for the rest the answer is a plain no, with the reason.
    """
    from atlas.manager import ATLAS_REGISTRY, atlas_supports_threshold

    info = ATLAS_REGISTRY.get(atlas_id)
    if info is None:
        raise HTTPException(status_code=404, detail="Atlas not found")
    supported = atlas_supports_threshold(atlas_id)
    # How much of the atlas actually survives at the threshold being asked
    # about. Measured from the volume that would be served, not guessed.
    present: dict | None = None
    if supported:
        from atlas.manager import count_regions_at_threshold
        thr = threshold if threshold is not None else int(info.get("default_threshold", 25))
        present = await asyncio.to_thread(count_regions_at_threshold, atlas_id, thr)
    return {
        "atlas_id": atlas_id,
        "supports_threshold": supported,
        "threshold": threshold,
        "n_regions_total": (present or {}).get("n_regions_total"),
        "n_regions_present": (present or {}).get("n_regions_present"),
        "missing_regions": (present or {}).get("missing_regions", []),
        "default_threshold": int(info.get("default_threshold", 25)) if supported else None,
        "min_threshold": 1 if supported else None,
        "max_threshold": 95 if supported else None,
        "reason": None if supported else (
            "This atlas ships as a fixed parcellation, not as probability maps, "
            "so there is nothing to threshold."
        ),
    }


@router.get("/atlas/{atlas_id}/regions")
async def get_atlas_regions(atlas_id: str):
    """Get regions for a specific atlas."""
    from atlas.manager import get_atlas_regions
    regions = get_atlas_regions(atlas_id)
    if regions is None:
        raise HTTPException(status_code=404, detail="Atlas not found")
    return regions


# NOTE: ``GET /atlas/{id}/volume`` is gone (TASKS P4b-7). It shipped the whole
# parcellation as a JSON array of ints -- tens of megabytes -- because the old
# canvas viewer could not read NIfTI. The viewer is NiiVue-only now and loads
# ``/atlas/{id}/nifti`` natively, so the JSON path was pure weight.
# ``/atlas/{id}/affine`` still exposes the spatial metadata a client may need.


@router.get("/brain-mesh")
async def get_brain_mesh(atlas: str = "aal"):
    """Get a pre-computed brain surface mesh with atlas region labels."""
    from atlas.mesh_generator import generate_brain_mesh
    try:
        result = await asyncio.to_thread(generate_brain_mesh, atlas)
        return result
    except Exception as e:
        logger.error(f"Brain mesh generation failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Brain mesh generation failed")


@router.get("/atlas/{atlas_id}/affine")
async def get_atlas_affine_meta(atlas_id: str, threshold: int | None = None):
    """Get atlas spatial metadata for affine-correct overlay registration.

    Returns native JSON types only:
    {affine: 4x4, shape, voxel_size, sform_code, qform_code, world_bbox}.
    """
    from atlas.manager import get_atlas_affine

    meta = await asyncio.to_thread(get_atlas_affine, atlas_id, threshold)
    if meta is None:
        raise HTTPException(status_code=404, detail="Atlas affine not available")
    return meta


@router.get("/atlas/{atlas_id}/nifti")
async def get_atlas_nifti_file(atlas_id: str, threshold: int | None = None):
    """Serve the atlas label volume for NiiVue overlay loading.

    ``threshold`` (percent) re-segments atlases that ship probability maps
    -- Harvard-Oxford -- and is ignored by the fixed parcellations.
    """
    from atlas.manager import get_atlas_nifti_path

    atlas_cache = DATA_DIR / "atlases"
    path = await asyncio.to_thread(get_atlas_nifti_path, atlas_id, atlas_cache, threshold)
    if path is None:
        raise HTTPException(status_code=404, detail="Atlas not found")
    _record_atlas_activation(atlas_id, threshold, str(path))
    suffix = f"_thr{int(threshold)}" if threshold is not None else ""
    return FileResponse(path, media_type="application/octet-stream",
                        filename=f"{atlas_id}{suffix}.nii.gz")


@router.get("/atlas/{atlas_id}/labels")
async def get_atlas_labels(atlas_id: str):
    """Get lightweight atlas label mapping (index to name)."""
    from atlas.manager import get_atlas_label_map

    labels = await asyncio.to_thread(get_atlas_label_map, atlas_id)
    if not labels:
        raise HTTPException(status_code=404, detail="Atlas labels not found")
    return labels


@router.get("/atlas/{atlas_id}/region")
async def get_region_at_coordinate(atlas_id: str, x: float, y: float, z: float,
                                   threshold: int | None = None):
    """Look up brain region at MNI coordinates."""
    from atlas.manager import get_region_at_coordinate
    result = get_region_at_coordinate(atlas_id, x, y, z, threshold)
    if result is None:
        raise HTTPException(status_code=404, detail="No region found at coordinates")
    return result
