"""File routes: upload, NIfTI metadata, and raw NIfTI serving.
"""
from __future__ import annotations

import uuid
from pathlib import Path

from fastapi import APIRouter, HTTPException, UploadFile, File
from fastapi.responses import FileResponse

from reproducibility import outputs as _out
from reproducibility.snippets import snippet_for
from api.core import (
    UPLOAD_DIR,
    _path_allowed,
    record_data_op,
)

router = APIRouter()

# ===== File Upload =====

@router.post("/upload")
async def upload_file(file: UploadFile = File(...)):
    """Upload a NIfTI or DICOM file."""
    file_id = str(uuid.uuid4())
    # Sanitize filename to prevent path traversal
    raw_name = file.filename or f"{file_id}.nii"
    safe_name = Path(raw_name).name  # strip directory components
    filepath = UPLOAD_DIR / f"{file_id}_{safe_name}"

    with open(filepath, "wb") as f:
        content = await file.read()
        f.write(content)

    # Detect format
    fmt = "nifti"
    if safe_name.endswith(".dcm") or safe_name.endswith(".dicom"):
        fmt = "dicom"

    _p = {"format": fmt, "filename": safe_name,
          "_primary_path": str(filepath)}
    record_data_op(
        kind="upload_file",
        label=f"Uploaded {safe_name}",
        params=_p,
        inputs=[],
        outputs=[str(filepath)],
        why="User-provided dataset added to the workspace.",
        outputs_rich=[_out.table("File added", [
            ["name", safe_name], ["format", fmt], ["stored at", str(filepath)],
            ["size", f"{filepath.stat().st_size / 1e6:.1f} MB"],
        ])],
        code=snippet_for("upload_file", str(filepath), _p),
    )

    return {"id": file_id, "path": str(filepath), "format": fmt}


@router.get("/file/info")
async def file_info(path: str):
    """Get NIfTI file metadata."""
    import nibabel as nib

    # Validate path is inside an allowed root (uploads / results / samples /
    # registered user output folders).
    resolved = _path_allowed(path)

    try:
        img = nib.load(str(resolved))
        header = img.header
        # Cast numpy scalars (np.int*/np.float32 from get_zooms/shape) to
        # native Python types — FastAPI's JSON serializer raises
        # "Object of type float32 is not JSON serializable" otherwise (500).
        return {
            "format": "nifti",
            "shape": [int(s) for s in img.shape],
            "voxel_size": [float(z) for z in header.get_zooms()],
            "description": str(header.get("descrip", "")),
        }
    except Exception as e:
        raise HTTPException(status_code=400, detail="Failed to read NIfTI file")


@router.get("/file/nifti")
async def serve_nifti_file(path: str):
    """Serve any allowed NIfTI file directly (for NiiVue overlay loading).

    Used to overlay statistical maps (e.g. seed-correlation F-maps) and
    user-supplied volumes (FSL/MRIcron outputs) on the brain. Guarded by the
    same allow-list as every other read."""
    resolved = _path_allowed(path)
    if not resolved.exists():
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(str(resolved), media_type="application/octet-stream",
                        filename=resolved.name)
