"""
Niarb backend server.

This module owns nothing but the FastAPI application: it mounts the routers
that live in ``api/`` and re-exports a handful of names that tests and the
reproducibility layer address by ``server.<name>``. All shared state lives in
``api/core.py``.

Niarb covers preprocessing, denoising, first-level analysis and
visualization. Machine learning is deliberately out of scope.
"""
import importlib
import os
import sys
from pathlib import Path

import uvicorn
from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware

# Make ``backend/`` importable when this file is run directly.
_BACKEND_DIR = Path(__file__).parent
if str(_BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(_BACKEND_DIR))

# ``api.core`` reads NIARB_DATA_DIR at import time and the routers snapshot
# its directories, so a reload of this module must cascade -- otherwise
# ``importlib.reload(server)`` in the tests would keep the previous data dir.
# Order matters: core first, then the routers that import from it.
_API_MODULES = (
    "api.core",
    "api.system",
    "api.files",
    "api.preprocessing",
    "api.denoising",
    "api.qc",
    "api.analysis",
    "api.samples",
    "api.atlas",
    "api.surface",
    "api.session",
    "api.export_routes",
    "api.workflow",
)
for _name in _API_MODULES:
    _mod = sys.modules.get(_name)
    if _mod is not None:
        importlib.reload(_mod)

from api import core  # noqa: E402
from api.core import (  # noqa: E402,F401  (re-exported for tests / callers)
    logger,
    tasks,
    DATA_DIR,
    UPLOAD_DIR,
    RESULTS_DIR,
    EXPORT_DIR,
    PLOTS_DIR,
)
from api import (  # noqa: E402
    analysis as _analysis_api,
    denoising as _denoising_api,
    atlas as _atlas_api,
    export_routes as _export_api,
    files as _files_api,
    preprocessing as _preprocessing_api,
    qc as _qc_api,
    samples as _samples_api,
    session as _session_api,
    surface as _surface_api,
    system as _system_api,
    workflow as _workflow_api,
)

# Handlers addressed directly (not over HTTP) by the test-suite.
from api.preprocessing import (  # noqa: E402,F401
    run_preprocessing,
    preprocessing_status,
    preprocessing_applicable,
    preprocessing_preview,
)
from api.denoising import (  # noqa: E402,F401
    denoising_applicable,
    denoising_qc,
    denoising_status,
    run_denoising,
)
from api.qc import qc_applicable, preprocessing_qc  # noqa: E402,F401
from api.analysis import (  # noqa: E402,F401
    run_analysis,
    analysis_status,
    analysis_results,
    analysis_define_roi,
    analysis_roi_to_roi,
    analysis_seed_correlation,
    extract_bold_values,
)
from api.files import upload_file, file_info, serve_nifti_file  # noqa: E402,F401
from api.atlas import list_atlases, get_atlas_labels, get_atlas_nifti_file  # noqa: E402,F401
from api.samples import samples_list, samples_load  # noqa: E402,F401
from api.session import (  # noqa: E402,F401
    session_events,
    session_log_md,
    session_notebook,
    session_script_py,
    session_delete_event,
    session_restore_event,
    session_removed_events,
    session_reorder_events,
)
from api.qc import qc_applicable as _qc_applicable  # noqa: E402,F401
from api.atlas import get_brain_mesh  # noqa: E402,F401
from api.surface import get_surface_labels  # noqa: E402,F401


app = FastAPI(title="Niarb Backend", version="1.0.0")

# CORS: only Niarb's own front ends may call the engine (code review CR-1).
# The packaged app serves UI and API from one origin and needs none of this;
# the dev server (Vite) and the Electrobun webview (views://) do. Any other web
# page open in the same browser must NOT be able to read files through the API.
_ORIGINS = [
    "http://localhost:5173", "http://127.0.0.1:5173",
    "views://mainview", "null",
]
_extra = os.environ.get("NIARB_CORS_ORIGINS", "").strip()
if _extra:
    _ORIGINS += [o.strip() for o in _extra.split(",") if o.strip()]
app.add_middleware(
    CORSMiddleware,
    allow_origins=_ORIGINS,
    allow_origin_regex=r"^(views|file)://.*$",
    allow_credentials=False,
    allow_methods=["*"],
    allow_headers=["*"],
)

for _router_module in (
    _system_api,
    _files_api,
    _preprocessing_api,
    _denoising_api,
    _qc_api,
    _analysis_api,
    _samples_api,
    _atlas_api,
    _surface_api,
    _export_api,
    _session_api,
    _workflow_api,
):
    app.include_router(_router_module.router)


# ===== Bundled UI (AppImage / any self-contained run) =====
#
# In the packaged app there is no Vite and no Electrobun: the backend serves the
# built frontend itself, so browser and API share one origin and one port. The
# mount is last on purpose -- the API routes above are matched first, and this
# catch-all only sees what they did not claim.
_UI_DIR = os.environ.get("NIARB_UI_DIR", "").strip()
if _UI_DIR:
    _ui_path = Path(_UI_DIR).expanduser().resolve()
    if (_ui_path / "index.html").is_file():
        from fastapi.staticfiles import StaticFiles  # noqa: E402

        app.mount("/", StaticFiles(directory=str(_ui_path), html=True), name="ui")
        logger.info("Serving bundled UI from %s", _ui_path)
    else:
        logger.warning("NIARB_UI_DIR=%s has no index.html -- UI not served", _ui_path)


# ===== Run Server =====

def _exit_with_parent() -> None:
    """Packaged app: stop when the window that started the engine is gone.

    Electron stops the engine on a normal quit; this covers a crash or a kill,
    so no orphaned engine keeps the port and the session file busy.
    """
    raw = os.environ.get("NIARB_PARENT_PID", "").strip()
    if not raw.isdigit():
        return
    import threading
    import time

    ppid = int(raw)

    def watch():
        while True:
            time.sleep(2.0)
            try:
                os.kill(ppid, 0)
            except OSError:
                logger.info("The Niarb window (pid %s) is gone; stopping the engine.", ppid)
                os._exit(0)

    threading.Thread(target=watch, name="parent-watch", daemon=True).start()


if __name__ == "__main__":
    _exit_with_parent()
    port = int(os.environ.get("NIARB_PORT", "8645"))
    # Desktop app: loopback only. A packaged build must not put a filesystem-
    # reading API on the LAN, and binding 0.0.0.0 also trips the firewall
    # prompt on first launch. NIARB_HOST stays as the deliberate opt-out.
    host = os.environ.get("NIARB_HOST", "127.0.0.1")

    # Add backend directory to Python path
    backend_dir = Path(__file__).parent
    if str(backend_dir) not in sys.path:
        sys.path.insert(0, str(backend_dir))

    uvicorn.run(
        "server:app",
        host=host,
        port=port,
        log_level="info",
        reload=False,
    )
