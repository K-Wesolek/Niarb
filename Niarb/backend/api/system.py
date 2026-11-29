"""System routes: health, native folder/file pickers,
and the bundled MNI152 template.
"""
from __future__ import annotations

import asyncio
import json
import os
import subprocess
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from api.core import (
    logger,
    DATA_DIR,
    _register_output_root,
    _path_allowed,
)

router = APIRouter()

# ===== Health Check =====

@router.get("/health")
async def health_check():
    """Is the analysis engine up? Niarb needs nothing outside itself, so
    there is nothing else to report (no FSL/SPM/GPU detection: Niarb uses none
    of them)."""
    import platform

    return {
        "status": "ok",
        "python_version": platform.python_version(),
        "version": os.environ.get("NIARB_VERSION", "1.0.0"),
    }


# ===== Utilities =====

@router.post("/open-folder")
async def open_folder(config: dict):
    """Show a folder — or a file, selected — in the system file manager.

    Only paths Niarb may read (its data folder, open projects, loaded files).
    """
    import platform
    from urllib.parse import quote

    folder_path = config.get("path", "")
    if not folder_path:
        raise HTTPException(status_code=400, detail="path required")
    resolved = Path(folder_path).resolve()
    if not (resolved.is_relative_to(DATA_DIR.resolve())):
        _path_allowed(str(resolved))
    if not resolved.exists():
        resolved = resolved.parent
        if not resolved.exists():
            raise HTTPException(status_code=404, detail="Folder not found")

    def _show() -> bool:
        system = platform.system()
        if system == "Linux":
            if resolved.is_file():
                # freedesktop FileManager1.ShowItems: Files, Nemo, Dolphin, Caja…
                uri = "file://" + quote(str(resolved))
                try:
                    r = subprocess.run(
                        ["gdbus", "call", "--session", "--dest", "org.freedesktop.FileManager1",
                         "--object-path", "/org/freedesktop/FileManager1",
                         "--method", "org.freedesktop.FileManager1.ShowItems", f"['{uri}']", ""],
                        capture_output=True, timeout=5)
                    if r.returncode == 0:
                        return True
                except Exception:
                    pass
                target = resolved.parent
            else:
                target = resolved
            subprocess.Popen(["xdg-open", str(target)])
            return True
        if system == "Darwin":
            subprocess.Popen(["open", "-R", str(resolved)] if resolved.is_file() else ["open", str(resolved)])
            return True
        if system == "Windows":
            subprocess.Popen(["explorer", f"/select,{resolved}"] if resolved.is_file() else ["explorer", str(resolved)])
            return True
        return False

    try:
        ok = await asyncio.to_thread(_show)
        return {"opened": ok, "path": str(resolved)}
    except Exception as e:
        logger.error(f"Failed to open folder: {e}")
        return {"opened": False, "path": str(resolved), "message": str(e)}


@router.post("/open-file")
async def open_file(config: dict):
    """Open a report Niarb wrote (HTML/PDF/Markdown/PNG) with the system's
    default application — the browser for an HTML report."""
    import platform

    p = Path(str((config or {}).get("path", ""))).resolve()
    if not p.is_relative_to(DATA_DIR.resolve()):
        _path_allowed(str(p))
    if not p.is_file() or p.suffix.lower() not in {".html", ".pdf", ".md", ".png", ".ipynb", ".py"}:
        raise HTTPException(status_code=400, detail="Only reports and figures Niarb wrote can be opened.")
    opener = {"Linux": ["xdg-open"], "Darwin": ["open"]}.get(platform.system())
    if not opener:
        return {"opened": False, "path": str(p)}
    subprocess.Popen([*opener, str(p)])
    return {"opened": True, "path": str(p)}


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


@router.post("/pick-files")
async def pick_files():
    """Native multi-file chooser for scans. Files are opened in place: their
    folders become readable, nothing is copied."""
    import platform

    def _run() -> list[str]:
        try:
            if platform.system() == "Linux":
                proc = subprocess.run(
                    ["zenity", "--file-selection", "--multiple", "--separator=\n",
                     "--title=Open scans (NIfTI)",
                     "--file-filter=NIfTI | *.nii *.nii.gz", "--file-filter=All files | *"],
                    capture_output=True, text=True, timeout=600)
                if proc.returncode == 0:
                    return [ln for ln in proc.stdout.splitlines() if ln.strip()]
            elif platform.system() == "Darwin":
                proc = subprocess.run(
                    ["osascript", "-e",
                     'set fs to choose file with prompt "Open scans" with multiple selections allowed\n'
                     'set out to ""\nrepeat with f in fs\nset out to out & POSIX path of f & linefeed\n'
                     'end repeat\nreturn out'], capture_output=True, text=True, timeout=600)
                if proc.returncode == 0:
                    return [ln for ln in proc.stdout.splitlines() if ln.strip()]
        except FileNotFoundError:
            logger.info("pick-files: no native dialog binary available")
        except Exception as e:
            logger.warning(f"pick-files failed: {e}")
        return []

    paths = await asyncio.to_thread(_run)
    out = []
    for pth in paths:
        r = Path(pth).resolve()
        if r.is_file() and r.name.endswith((".nii", ".nii.gz")):
            _register_output_root(r)  # the file itself, not its whole folder
            out.append(str(r))
    return {"picked": bool(out), "paths": out}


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
        # Whitelist the chosen file only (not its folder) so /file/nifti can serve it.
        _register_output_root(resolved)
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
    # dcm2niix
    "github.com",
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
