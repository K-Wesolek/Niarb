"""
Shared backend state and helpers.

Everything the routers in ``api/`` need in common lives here: the output
directory layout, the task registry, the read
allow-list, and the defensively-imported reproducibility / preprocessing
metadata helpers. ``server.py`` builds the FastAPI app and mounts the
routers; it deliberately owns no state of its own.
"""
import os
import sys
import json
import uuid
import asyncio
import logging
from pathlib import Path
from typing import Optional

from fastapi import HTTPException

# Reproducibility recording (WP2). Imported defensively so a packaging
# problem here can never take down the API.
try:
    from reproducibility.recorder import record_data_op, record_ui
    from reproducibility.session import get_current_session, reset_session
    from reproducibility import codegen as _repro_codegen
except Exception:  # pragma: no cover - defensive
    try:
        from backend.reproducibility.recorder import record_data_op, record_ui  # type: ignore
        from backend.reproducibility.session import get_current_session, reset_session  # type: ignore
        from backend.reproducibility import codegen as _repro_codegen  # type: ignore
    except Exception:
        record_data_op = record_ui = lambda *a, **k: None  # type: ignore
        get_current_session = reset_session = lambda *a, **k: None  # type: ignore
        _repro_codegen = None  # type: ignore


# WP3 preprocessing metadata: modality detection, step applicability
# registry, and before/after preview. Imported defensively so a packaging
# problem here can never take down the API (mirrors the WP2 pattern above).
try:
    from preprocessing_meta.detect import detect_modality as _detect_modality
    from preprocessing_meta.registry import (
        applicable_steps as _applicable_steps,
        recommended_pipeline as _recommended_pipeline,
        step_status as _step_status,
        STEP_SPECS as _STEP_SPECS,
    )
    from preprocessing_meta.preview import make_before_after as _make_before_after
except Exception:  # pragma: no cover - defensive
    try:
        from backend.preprocessing_meta.detect import detect_modality as _detect_modality  # type: ignore
        from backend.preprocessing_meta.registry import (  # type: ignore
            applicable_steps as _applicable_steps,
            recommended_pipeline as _recommended_pipeline,
            step_status as _step_status,
            STEP_SPECS as _STEP_SPECS,
        )
        from backend.preprocessing_meta.preview import make_before_after as _make_before_after  # type: ignore
    except Exception:
        _detect_modality = lambda *a, **k: {"modality": "unknown", "notes": "preprocessing_meta unavailable"}  # type: ignore
        _applicable_steps = lambda *a, **k: []  # type: ignore
        _recommended_pipeline = lambda *a, **k: []  # type: ignore
        _step_status = lambda *a, **k: "allowed"  # type: ignore
        _STEP_SPECS = {}  # type: ignore
        _make_before_after = lambda *a, **k: None  # type: ignore


def _resolved_atlas_path(atlas_id: str = "aal") -> str:
    """Best-effort: the real bundled parcellation path for ``atlas_id`` (offline).

    Recorded into connectivity/ROI/BOLD actions so the generated standalone
    script reuses the exact atlas the app used, with no network.
    """
    try:
        from atlas.manager import get_atlas_nifti_path, ATLAS_CACHE_DIR
        p = get_atlas_nifti_path(str(atlas_id or "aal"), ATLAS_CACHE_DIR)
        return str(p) if p else ""
    except Exception:
        return ""


def _resolved_aal_path() -> str:
    """Best-effort: the real bundled AAL parcellation path (offline).

    Recorded into connectivity/bold actions so the generated standalone
    script can faithfully reuse the exact atlas the app used, fully offline.
    """
    try:
        from atlas.manager import get_atlas_nifti_path, ATLAS_CACHE_DIR
        p = get_atlas_nifti_path("aal", ATLAS_CACHE_DIR)
        return str(p) if p else ""
    except Exception:
        return ""

# Configure logging
logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("neurovis")

# Data directories — use visible folder in home directory
DATA_DIR = Path(os.environ.get("NIARB_DATA_DIR", Path.home() / "niarb-output"))
UPLOAD_DIR = DATA_DIR / "uploads"
RESULTS_DIR = DATA_DIR / "preprocessed"
EXPORT_DIR = DATA_DIR / "exports"
PLOTS_DIR = DATA_DIR / "plots"

for d in [DATA_DIR, UPLOAD_DIR, RESULTS_DIR, EXPORT_DIR, PLOTS_DIR]:
    d.mkdir(parents=True, exist_ok=True)

# Task tracking
tasks: dict[str, dict] = {}

# Concurrency limiter for heavy compute tasks
_analysis_semaphore = asyncio.Semaphore(2)



# ===== Path validation =====

def analysis_dir() -> Path:
    """Where analyses write their maps: the open project's output/analysis/,
    or the shared results folder when no project is open."""
    try:
        from reproducibility.session import current_home

        home = current_home()
    except Exception:  # pragma: no cover
        home = None
    d = (Path(home) / "output" / "analysis") if home else (RESULTS_DIR / "analysis")
    d.mkdir(parents=True, exist_ok=True)
    return d


def _validate_path(path: str, allowed_dir: Path) -> Path:
    """Validate that path is inside allowed directory. Prevents path traversal."""
    resolved = Path(path).resolve()
    if not resolved.is_relative_to(allowed_dir.resolve()):
        raise HTTPException(status_code=403, detail="Access denied: path outside allowed directory")
    return resolved


# Bundled offline samples live under backend/data/samples.
# NOTE: this module lives in backend/api/, so the bundled samples are one
# directory UP (backend/data/samples). Using Path(__file__).parent here
# pointed at backend/api/data/samples, which does not exist — every
# bundled-sample path was then rejected as "outside allowed directories".
_SAMPLES_ROOT = (Path(__file__).parent.parent / "data" / "samples").resolve()

# User-chosen preprocessing output folders, registered at run time so their
# outputs stay inspectable in the viewer/preview without widening the guard
# for everyone. Reset when the module is (re)loaded.
_extra_output_roots: set[str] = set()
_ROOTS_FILE = DATA_DIR / "allowed_paths.json"
try:
    _extra_output_roots.update(json.loads(_ROOTS_FILE.read_text()) if _ROOTS_FILE.exists() else [])
except Exception:  # pragma: no cover - a corrupt list only costs re-picking files
    pass


def _register_output_root(directory: Path) -> None:
    """Whitelist a user-chosen folder or file for subsequent reads.

    Remembered across restarts (``allowed_paths.json``), so scans the user
    opened yesterday still load after the engine restarts.
    """
    p = str(Path(directory).resolve())
    if p in _extra_output_roots:
        return
    _extra_output_roots.add(p)
    try:
        _ROOTS_FILE.write_text(json.dumps(sorted(_extra_output_roots)[-2000:]))
    except Exception:  # pragma: no cover
        pass


def _allowed_roots() -> list[str]:
    return [
        str(UPLOAD_DIR.resolve()),
        str(RESULTS_DIR.resolve()),
        str(_SAMPLES_ROOT),
        *_extra_output_roots,
    ]


def _path_allowed(path: str) -> Path:
    """Resolve ``path`` and ensure it lives under an allowed root, else 403.

    Allowed roots: uploads, preprocessed results, bundled samples, and any
    user-chosen output folder registered via ``_register_output_root``. This
    is the single source of truth for read access — replaces the duplicated
    inline upload_ok/results_ok checks so registered output folders are
    honored everywhere (file_info, preview, BOLD extraction, …)."""
    resolved = Path(path).resolve()
    # is_relative_to, not startswith: "/home/u/niarb-output-evil" must not pass
    # as a child of "/home/u/niarb-output".
    if any(resolved == Path(r) or resolved.is_relative_to(Path(r)) for r in _allowed_roots()):
        return resolved
    raise HTTPException(status_code=403, detail="Access denied: path outside allowed directories")


def check_project_folder(directory: Path) -> Path:
    """A working folder must be a dedicated folder, never home or a parent of it.

    Registering it makes everything below it readable through the API, so
    ``~`` or ``/`` would expose the whole disk.
    """
    d = Path(directory).expanduser().resolve()
    home = Path.home().resolve()
    if d == Path(d.anchor) or d == home or home.is_relative_to(d):
        raise HTTPException(status_code=400,
                            detail="Choose a dedicated folder for the project (for example "
                                   "~/niarb-projects/sub-01), not your home folder or a folder "
                                   "above it.")
    return d
