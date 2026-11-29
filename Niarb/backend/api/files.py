"""File routes: upload, NIfTI metadata, and raw NIfTI serving.
"""
from __future__ import annotations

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

def _same_bytes(a: Path, b: Path, chunk: int = 1 << 20) -> bool:
    with open(a, "rb") as fa, open(b, "rb") as fb:
        while True:
            x, y = fa.read(chunk), fb.read(chunk)
            if x != y:
                return False
            if not x:
                return True

def short_copy_name(directory: Path, name: str) -> Path:
    """``<n>_<name>`` with the smallest free ``n`` — short, readable, unique.

    A long UUID prefix used to travel from the copy into every output file
    name (``97755e47-…_sub-019_bold_mc_coreg…``). One number is enough to keep
    two copies of the same name apart.
    """
    n = 1
    while (directory / f"{n}_{name}").exists():
        n += 1
    return directory / f"{n}_{name}"


@router.post("/upload")
async def upload_file(file: UploadFile = File(...)):
    """Copy a NIfTI file chosen in the browser into the workspace.

    The desktop app opens files in place (``/pick-files``); this route is the
    fallback for drag-and-drop, where the browser does not reveal the path.
    """
    raw_name = file.filename or "scan.nii.gz"
    safe_name = Path(raw_name).name  # strip directory components
    if not safe_name.endswith((".nii", ".nii.gz")):
        raise HTTPException(status_code=400,
                            detail="Niarb opens NIfTI files (.nii, .nii.gz). Convert DICOM "
                                   "with dcm2niix first.")
    filepath = short_copy_name(UPLOAD_DIR, safe_name)
    tmp = filepath.with_name(filepath.name + ".part")
    with open(tmp, "wb") as f:
        while True:
            chunk = await file.read(1 << 20)
            if not chunk:
                break
            f.write(chunk)
    # The same file uploaded again is reused instead of copied a second time.
    size = tmp.stat().st_size
    for prev in sorted(UPLOAD_DIR.glob(f"*_{safe_name}")):
        if prev != tmp and prev.stat().st_size == size and _same_bytes(prev, tmp):
            tmp.unlink()
            filepath = prev
            break
    else:
        tmp.rename(filepath)
    file_id = filepath.name
    fmt = "nifti"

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
