"""System routes: health, the progress WebSocket, native folder/file pickers,
and the bundled MNI152 template.
"""
from __future__ import annotations

import asyncio
import json
import os
import subprocess
from pathlib import Path

from fastapi import APIRouter, HTTPException, WebSocket, WebSocketDisconnect
from fastapi.responses import FileResponse

from api.core import (
    logger,
    DATA_DIR,
    ws_connections,
    broadcast_progress,
    _register_output_root,
)

router = APIRouter()

# ===== WebSocket =====

@router.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await websocket.accept()
    ws_connections.append(websocket)
    try:
        while True:
            await websocket.receive_text()
    except WebSocketDisconnect:
        if websocket in ws_connections:
            ws_connections.remove(websocket)
    except Exception:
        if websocket in ws_connections:
            ws_connections.remove(websocket)


async def broadcast_progress(task_id: str, step: str, progress: float, message: str):
    """Send progress update to all connected WebSocket clients."""
    data = json.dumps({
        "type": "progress",
        "taskId": task_id,
        "step": step,
        "progress": progress,
        "message": message,
    })
    dead: list[WebSocket] = []
    for ws in ws_connections:
        try:
            await ws.send_text(data)
        except Exception:
            dead.append(ws)
    for ws in dead:
        if ws in ws_connections:
            ws_connections.remove(ws)


# ===== Health Check =====

@router.get("/health")
async def health_check():
    """Check backend health and available tools."""
    import platform

    # Check FSL
    fsl_available = os.path.exists(os.environ.get("FSLDIR", "/usr/local/fsl"))

    # Check SPM (via MATLAB or standalone)
    spm_available = False
    try:
        import nipype.interfaces.spm as spm
        spm_available = True
    except Exception:
        pass

    # Check GPU
    gpu_available = False
    try:
        import torch
        gpu_available = torch.cuda.is_available()
    except Exception:
        pass

    return {
        "status": "ok",
        "python_version": platform.python_version(),
        "fsl_available": fsl_available,
        "spm_available": spm_available,
        "gpu_available": gpu_available,
    }


# ===== Utilities =====

@router.post("/open-folder")
async def open_folder(config: dict):
    """Open a folder in the system file manager."""
    import subprocess
    import platform

    folder_path = config.get("path", "")
    if not folder_path:
        raise HTTPException(status_code=400, detail="path required")

    resolved = Path(folder_path).resolve()
    # Only allow opening folders inside our data directory
    if not str(resolved).startswith(str(DATA_DIR.resolve())):
        raise HTTPException(status_code=403, detail="Access denied: path outside data directory")

    if not resolved.exists():
        # Try parent directory if the path is a file
        resolved = resolved.parent
        if not resolved.exists():
            raise HTTPException(status_code=404, detail="Folder not found")

    try:
        system = platform.system()
        if system == "Linux":
            subprocess.Popen(["xdg-open", str(resolved)])
        elif system == "Darwin":
            subprocess.Popen(["open", str(resolved)])
        elif system == "Windows":
            subprocess.Popen(["explorer", str(resolved)])
        else:
            return {"opened": False, "path": str(resolved), "message": "Unsupported platform"}
        return {"opened": True, "path": str(resolved)}
    except Exception as e:
        logger.error(f"Failed to open folder: {e}")
        return {"opened": False, "path": str(resolved), "message": str(e)}


@router.post("/pick-folder")
async def pick_folder():
    """Open a native directory chooser and return the selected absolute path.

    Desktop-only convenience so the user can pick an output folder with a click
    instead of typing a path. Best-effort per platform; returns
    {picked: false} when no dialog is available or the user cancels — the UI
    then falls back to the manual text field."""
    import subprocess
    import platform

    system = platform.system()

    def _run() -> str | None:
        try:
            if system == "Linux":
                # zenity is the most common GTK dialog on Linux desktops.
                proc = subprocess.run(
                    ["zenity", "--file-selection", "--directory",
                     "--title=Choose output folder"],
                    capture_output=True, text=True, timeout=300,
                )
                if proc.returncode == 0:
                    return proc.stdout.strip() or None
            elif system == "Darwin":
                proc = subprocess.run(
                    ["osascript", "-e",
                     'POSIX path of (choose folder with prompt "Choose output folder")'],
                    capture_output=True, text=True, timeout=300,
                )
                if proc.returncode == 0:
                    return proc.stdout.strip() or None
            elif system == "Windows":
                ps = (
                    "Add-Type -AssemblyName System.Windows.Forms;"
                    "$d = New-Object System.Windows.Forms.FolderBrowserDialog;"
                    "if($d.ShowDialog() -eq 'OK'){$d.SelectedPath}"
                )
                proc = subprocess.run(
                    ["powershell", "-NoProfile", "-Command", ps],
                    capture_output=True, text=True, timeout=300,
                )
                if proc.returncode == 0:
                    return proc.stdout.strip() or None
        except FileNotFoundError:
            logger.info("pick-folder: no native dialog binary available")
        except Exception as e:
            logger.warning(f"pick-folder failed: {e}")
        return None

    path = await asyncio.to_thread(_run)
    if path:
        return {"picked": True, "path": str(Path(path).resolve())}
    return {"picked": False}


@router.post("/pick-file")
async def pick_file():
    """Open a native file chooser and return the selected NIfTI path.

    Lets the user load an overlay from any file on disk (e.g. an FSL/MRIcron
    statistical map). The chosen file's folder is registered as readable so
    /file/nifti can serve it. Returns {picked: false} on cancel / no dialog."""
    import subprocess
    import platform

    system = platform.system()

    def _run() -> str | None:
        try:
            if system == "Linux":
                proc = subprocess.run(
                    ["zenity", "--file-selection",
                     "--title=Choose a NIfTI file to overlay",
                     "--file-filter=NIfTI | *.nii *.nii.gz",
                     "--file-filter=All files | *"],
                    capture_output=True, text=True, timeout=300,
                )
                if proc.returncode == 0:
                    return proc.stdout.strip() or None
            elif system == "Darwin":
                proc = subprocess.run(
                    ["osascript", "-e",
                     'POSIX path of (choose file with prompt "Choose a NIfTI file to overlay")'],
                    capture_output=True, text=True, timeout=300,
                )
                if proc.returncode == 0:
                    return proc.stdout.strip() or None
            elif system == "Windows":
                ps = (
                    "Add-Type -AssemblyName System.Windows.Forms;"
                    "$d = New-Object System.Windows.Forms.OpenFileDialog;"
                    "$d.Filter = 'NIfTI (*.nii;*.nii.gz)|*.nii;*.nii.gz|All files (*.*)|*.*';"
                    "if($d.ShowDialog() -eq 'OK'){$d.FileName}"
                )
                proc = subprocess.run(
                    ["powershell", "-NoProfile", "-Command", ps],
                    capture_output=True, text=True, timeout=300,
                )
                if proc.returncode == 0:
                    return proc.stdout.strip() or None
        except FileNotFoundError:
            logger.info("pick-file: no native dialog binary available")
        except Exception as e:
            logger.warning(f"pick-file failed: {e}")
        return None

    path = await asyncio.to_thread(_run)
    if path:
        resolved = Path(path).resolve()
        # Whitelist the containing folder so /file/nifti can serve it.
        _register_output_root(resolved.parent)
        return {"picked": True, "path": str(resolved)}
    return {"picked": False}


# ===== Bundled anatomical template =====

#: The MNI152 2 mm template that ships with Niarb. Offline-first: this file is
#: committed, never fetched. It is the reference anatomy the overlay manager
#: offers as a base layer so a user can see where a map actually sits.
_TEMPLATES_ROOT = (Path(__file__).parent.parent / "data" / "templates").resolve()
_MNI152_2MM = _TEMPLATES_ROOT / "mni152_2mm.nii.gz"


@router.get("/template/mni152")
async def get_mni152_template():
    """Serve the bundled MNI152 2 mm template as a NIfTI for the viewer."""
    if not _MNI152_2MM.exists() or _MNI152_2MM.stat().st_size == 0:
        raise HTTPException(
            status_code=404,
            detail=("The MNI152 template is not bundled with this build "
                    f"(expected at {_MNI152_2MM})."),
        )
    return FileResponse(
        str(_MNI152_2MM),
        media_type="application/octet-stream",
        filename="mni152_2mm.nii.gz",
    )


@router.get("/template/mni152/info")
async def get_mni152_template_info():
    """What the bundled template is, so the UI can say it rather than guess."""
    import nibabel as nib

    if not _MNI152_2MM.exists():
        raise HTTPException(status_code=404, detail="MNI152 template not bundled")

    def _read() -> dict:
        img = nib.load(str(_MNI152_2MM))
        return {
            "id": "mni152_2mm",
            "name": "MNI152 (2 mm)",
            "path": str(_MNI152_2MM),
            "shape": [int(v) for v in img.shape],
            "voxel_size": [round(float(z), 3) for z in img.header.get_zooms()[:3]],
            "space": "MNI152",
            "note": ("The standard MNI152 average anatomy at 2 mm. It is a "
                     "reference brain, not your participant — use it to check "
                     "where a map sits in standard space."),
        }

    return await asyncio.to_thread(_read)


# ===== Outbound links (Resources tab) =====
#
# Niarb is offline-first: it never fetches anything from the internet itself.
# The Resources tab lists the established neuroimaging tools with a link each,
# and this route hands that link to the user's own browser. The app makes no
# request; the browser does, only when the user clicks.
#
# The allow-list is the point. Without it this is an arbitrary-URL launcher,
# and a malicious or mistaken caller could open anything (including file:// or
# a local admin page) in the user's session. Only the documentation homes of
# the tools we actually describe are permitted, https only.

ALLOWED_LINK_HOSTS: frozenset[str] = frozenset({
    # FSL
    "fsl.fmrib.ox.ac.uk",
    # SPM
    "www.fil.ion.ucl.ac.uk",
    # fMRIPrep / nipreps
    "fmriprep.org",
    "www.nipreps.org",
    # CONN
    "web.conn-toolbox.org",
    # MRIcroGL
    "www.nitrc.org",
    # AFNI
    "afni.nimh.nih.gov",
    # The libraries Niarb itself runs on, so the educational copy can cite them
    "nilearn.github.io",
    "nipy.org",
})


@router.post("/open-url")
async def open_url(config: dict):
    """Open an allow-listed documentation URL in the user's own browser.

    Mirrors ``/open-folder``: the backend spawns the platform opener and never
    reads the target itself. Anything outside :data:`ALLOWED_LINK_HOSTS`, or
    any scheme other than https, is refused with the reason.
    """
    import platform
    from urllib.parse import urlparse

    url = (config or {}).get("url", "")
    if not url:
        raise HTTPException(status_code=400, detail="url required")

    parsed = urlparse(url)
    if parsed.scheme != "https":
        raise HTTPException(
            status_code=400,
            detail=f"Only https links can be opened (got '{parsed.scheme or 'no scheme'}').",
        )
    host = (parsed.hostname or "").lower()
    if host not in ALLOWED_LINK_HOSTS:
        raise HTTPException(
            status_code=403,
            detail=(f"'{host or url}' is not on Niarb's link allow-list. "
                    "Only the documentation sites of the tools listed in "
                    "Resources can be opened from the app."),
        )

    try:
        system = platform.system()
        if system == "Linux":
            subprocess.Popen(["xdg-open", url])
        elif system == "Darwin":
            subprocess.Popen(["open", url])
        elif system == "Windows":
            subprocess.Popen(["cmd", "/c", "start", "", url])
        else:
            return {"opened": False, "url": url, "message": "Unsupported platform"}
        return {"opened": True, "url": url}
    except Exception as e:
        logger.error("Failed to open URL: %s", e)
        return {"opened": False, "url": url, "message": str(e)}
