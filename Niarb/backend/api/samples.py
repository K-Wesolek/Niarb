"""Bundled offline sample dataset routes.
"""
from __future__ import annotations

import asyncio
import shutil
import uuid
from pathlib import Path

from fastapi import APIRouter, HTTPException

from reproducibility import outputs as _out
from reproducibility.snippets import snippet_for
from api.core import (
    logger,
    UPLOAD_DIR,
    record_data_op,
    _SAMPLES_ROOT,
)

router = APIRouter()

# ===== Bundled Sample Datasets =====

@router.get("/samples/list")
async def samples_list():
    """List bundled example datasets so the app works with zero user data.

    Returns a list of {id, name, modality, path, description}. modality is
    one of 'structural' | 'fmri_rest' | 'group'.
    """
    from data.sample_generator import list_samples
    try:
        samples = await asyncio.to_thread(list_samples)
    except Exception as e:
        logger.error(f"Failed to list samples: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Could not prepare sample datasets")
    # Public-facing list (omit internal group file arrays from the summary)
    return [
        {
            "id": s["id"],
            "name": s["name"],
            "modality": s["modality"],
            "path": s["path"],
            "description": s["description"],
        }
        for s in samples
    ]


@router.post("/samples/load/{sample_id}")
async def samples_load(sample_id: str):
    """Load a bundled sample into the upload area.

    Mirrors the /upload contract so the frontend can consume samples exactly
    like an uploaded file. For single-file samples (structural / fmri_rest)
    returns {id, path, format} like /upload. For the 'group' sample returns
    {id, format:'group', files:[{path,label}], groups:[a,b]}.
    """
    import shutil
    from data.sample_generator import get_sample

    sample = await asyncio.to_thread(get_sample, sample_id)
    if sample is None:
        raise HTTPException(status_code=404, detail="Sample not found")

    if sample["modality"] == "group":
        out = []
        for label, key in ((0, "groupA"), (1, "groupB")):
            for src in sorted(sample.get(key, [])):
                file_id = str(uuid.uuid4())
                dest = UPLOAD_DIR / f"{file_id}_{Path(src).name}"
                shutil.copyfile(src, dest)
                out.append({"id": file_id, "path": str(dest), "label": label})
        record_data_op(
            kind="load_sample",
            label=f"Loaded bundled group sample '{sample_id}'",
            params={"sample_id": sample_id, "modality": "group",
                    "groups": ["groupA", "groupB"],
                    "labels": [int(o["label"]) for o in out]},
            inputs=[],
            outputs=[o["path"] for o in out],
            why="Bundled multi-subject 2-class dataset loaded for analysis.",
        )
        return {
            "id": sample_id,
            "format": "group",
            "files": out,
            "groups": ["groupA", "groupB"],
        }

    src = sample["path"]
    file_id = str(uuid.uuid4())
    dest = UPLOAD_DIR / f"{file_id}_{Path(src).name}"
    await asyncio.to_thread(shutil.copyfile, src, dest)
    _p = {"sample_id": sample_id,
          "modality": sample.get("modality", "nifti"),
          "_primary_path": str(dest)}
    record_data_op(
        kind="load_sample",
        label=f"Loaded bundled sample '{sample_id}'",
        params=_p,
        inputs=[],
        outputs=[str(dest)],
        why="Bundled offline sample dataset loaded into the workspace.",
        outputs_rich=[_out.table("Bundled sample loaded", [
            ["sample", sample_id],
            ["modality", sample.get("modality", "nifti")],
            ["description", sample.get("description", "")],
            ["copied to", str(dest)],
        ])],
        code=snippet_for("load_sample", str(dest), _p),
    )
    return {"id": file_id, "path": str(dest), "format": "nifti"}


@router.post("/samples/fetch-richer")
async def samples_fetch_richer(config: dict | None = None):
    """OPTIONAL best-effort: fetch a fuller multi-subject group dataset.

    Uses nilearn to download a richer real dataset (default: development
    fMRI) into the backend data dir. Network-dependent — returns a clear
    status object instead of failing the request when offline.
    """
    config = config or {}
    n_subjects = int(config.get("n_subjects", 5))

    def _fetch():
        from nilearn import datasets as nds
        # Must be the SAME root the sample routes serve from. `Path(__file__).parent`
        # is backend/api/, so it used to download 30 MB into backend/api/data/samples/,
        # where nothing ever reads it -- the same class of regression the server split
        # left behind in _SAMPLES_ROOT.
        target = _SAMPLES_ROOT / "richer"
        target.mkdir(parents=True, exist_ok=True)
        ds = nds.fetch_development_fmri(n_subjects=n_subjects, data_dir=str(target))
        funcs = list(ds.func) if hasattr(ds, "func") else []
        return {
            "status": "ok",
            "dataset": "development_fmri",
            "n_subjects": len(funcs),
            "files": [str(f) for f in funcs],
            "data_dir": str(target),
        }

    try:
        return await asyncio.to_thread(_fetch)
    except Exception as e:
        logger.warning(f"samples/fetch-richer failed (likely offline): {e}")
        return {
            "status": "unavailable",
            "reason": str(e),
            "message": (
                "Could not fetch a richer dataset (network required). The "
                "bundled offline samples from /samples/list remain available."
            ),
        }
