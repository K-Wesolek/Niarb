"""
Niarb Backend Server
FastAPI server providing preprocessing, ML analysis, atlas management, and export functionality.
"""
import os
import sys
import json
import uuid
import asyncio
import logging
from pathlib import Path
from typing import Optional

import uvicorn
from fastapi import FastAPI, UploadFile, File, WebSocket, WebSocketDisconnect, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, Response, PlainTextResponse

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

app = FastAPI(title="Niarb Backend", version="1.0.0")

# CORS for Electrobun webview
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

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

# WebSocket connections
ws_connections: list[WebSocket] = []


# ===== Path validation =====

def _validate_path(path: str, allowed_dir: Path) -> Path:
    """Validate that path is inside allowed directory. Prevents path traversal."""
    resolved = Path(path).resolve()
    if not str(resolved).startswith(str(allowed_dir.resolve())):
        raise HTTPException(status_code=403, detail="Access denied: path outside allowed directory")
    return resolved


# Bundled offline samples live under backend/data/samples.
_SAMPLES_ROOT = (Path(__file__).parent / "data" / "samples").resolve()

# User-chosen preprocessing output folders, registered at run time so their
# outputs stay inspectable in the viewer/preview without widening the guard
# for everyone. Reset when the module is (re)loaded.
_extra_output_roots: set[str] = set()


def _register_output_root(directory: Path) -> None:
    """Whitelist a user-chosen output directory for subsequent reads."""
    _extra_output_roots.add(str(Path(directory).resolve()))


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
    if any(str(resolved).startswith(r) for r in _allowed_roots()):
        return resolved
    raise HTTPException(status_code=403, detail="Access denied: path outside allowed directories")


# ===== WebSocket =====

@app.websocket("/ws")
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

@app.get("/health")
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


# ===== File Upload =====

@app.post("/upload")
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

    record_data_op(
        kind="upload_file",
        label=f"Uploaded {safe_name}",
        params={"format": fmt, "filename": safe_name},
        inputs=[],
        outputs=[str(filepath)],
        why="User-provided dataset added to the workspace.",
    )

    return {"id": file_id, "path": str(filepath), "format": fmt}


@app.get("/file/info")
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


@app.get("/file/nifti")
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


# ===== Preprocessing =====

@app.post("/preprocessing/run")
async def run_preprocessing(config: dict):
    """Start preprocessing pipeline. Supports single file or batch (file_paths list)."""
    task_id = str(uuid.uuid4())
    tasks[task_id] = {
        "type": "preprocessing",
        "status": "running",
        "config": config,
        "steps": [],
    }

    asyncio.create_task(_run_preprocessing(task_id, config))
    return {"task_id": task_id}


async def _run_preprocessing(task_id: str, config: dict):
    """Execute preprocessing pipeline steps, chaining outputs."""
    from pipelines.preprocessing import (
        run_preprocessing_pipeline,
        StepNotApplicableError,
    )

    steps = config.get("steps", [])
    parameters = config.get("parameters", {})

    # Support both single file and batch mode
    file_paths = config.get("file_paths", [])
    if not file_paths:
        single = config.get("file_path", "")
        if single:
            file_paths = [single]

    if not file_paths:
        tasks[task_id]["status"] = "failed"
        tasks[task_id]["steps"] = [{"step": "init", "status": "failed", "progress": 0, "message": "No files provided"}]
        return

    # A3: honor a user-chosen output folder. When provided, every output lands
    # there (flat for a single file; per-file subdirs for a batch) instead of
    # the default RESULTS_DIR/<task_id>. The folder is whitelisted so its files
    # stay inspectable in the viewer/preview. Original inputs are never touched.
    output_dir = config.get("output_dir")
    if output_dir:
        out_base = Path(output_dir).resolve()
        out_base.mkdir(parents=True, exist_ok=True)
        _register_output_root(out_base)
        flat_output = len(file_paths) == 1
    else:
        out_base = RESULTS_DIR / task_id
        flat_output = False

    total_work = len(steps) * len(file_paths)
    step_results = []
    had_failure = False
    work_done = 0

    # WP3: detect modality of each input ONCE up front so the gate can
    # decide per-file which steps are applicable. Stored on the task so
    # the frontend can surface it (additive — does not change existing keys).
    modality_by_file: dict[int, dict] = {}
    for fi, fp in enumerate(file_paths):
        try:
            modality_by_file[fi] = _detect_modality(fp)
        except Exception:  # pragma: no cover - defensive
            modality_by_file[fi] = {"modality": "unknown", "notes": ""}
    tasks[task_id]["modalities"] = {
        Path(fp).name: modality_by_file[fi]
        for fi, fp in enumerate(file_paths)
    }
    # WP3: per (task) preview store, keyed by step result key.
    tasks[task_id].setdefault("previews", {})

    # Per-file reproducibility capture: ordered executed steps, the resolved
    # per-step params actually passed to the pipeline, the ordered output
    # paths it produced, AND the steps that were hard-gated (skipped) with
    # their reason — so the generated script and narrative are faithful.
    repro_by_file: dict[int, dict] = {}

    async with _analysis_semaphore:
        for fi, file_path in enumerate(file_paths):
            # Chain: output of step N becomes input to step N+1
            current_input = file_path
            file_label = Path(file_path).name
            modality_info = modality_by_file.get(fi, {"modality": "unknown"})
            modality = modality_info.get("modality", "unknown")
            repro_by_file[fi] = {
                "input": file_path,
                "modality": modality,
                "steps": [],
                "step_params": {},
                "outputs": [],
                "metrics": {},
                "skipped": [],
            }

            # Determine which requested steps remain after the gate so we
            # know which one is genuinely the LAST executed step (the final
            # output must keep the _preprocessed.nii.gz name).
            gated = []
            for step in steps:
                status = _step_status(step, modality)
                gated.append((step, status))
            last_runnable_idx = -1
            for idx, (_s, _st) in enumerate(gated):
                if _st != "not_applicable":
                    last_runnable_idx = idx

            for si, step in enumerate(steps):
                work_done += 1
                progress = work_done / total_work

                step_key = f"{step}" if len(file_paths) == 1 else f"{step} [{file_label}]"
                status = gated[si][1]

                # ---- HARD GATE: never silently no-op a non-applicable step.
                if status == "not_applicable":
                    spec = _STEP_SPECS.get(step, {})
                    reason = spec.get("reason_not_applicable") or (
                        f"Step '{step}' is not applicable to {modality} data."
                    )
                    skipped_result = {
                        "step": step_key,
                        "status": "skipped",
                        "progress": 1.0,
                        "message": f"{step} skipped: not applicable to {modality} data",
                        "skip_reason": reason,
                        "has_preview": False,
                    }
                    step_results.append(skipped_result)
                    tasks[task_id]["steps"] = list(step_results)
                    repro_by_file[fi]["skipped"].append(
                        {"step": step, "reason": reason, "modality": modality}
                    )
                    logger.info(
                        "Gated preprocessing step %s for %s (modality=%s): %s",
                        step, file_label, modality, reason,
                    )
                    await broadcast_progress(
                        task_id, step, progress,
                        f"{step} skipped (not applicable to {modality})",
                    )
                    continue

                step_result = {
                    "step": step_key,
                    "status": "running",
                    "progress": 0.1,
                    "message": f"Running {step} on {file_label}...",
                    "has_preview": False,
                }
                step_results.append(step_result)
                tasks[task_id]["steps"] = list(step_results)

                await broadcast_progress(
                    task_id, step, progress, f"Running {step} on {file_label}..."
                )

                # Update progress to show activity while step runs
                async def _update_step_progress():
                    """Gradually increase progress while step is running."""
                    p = 0.15
                    while step_result["status"] == "running" and p < 0.9:
                        await asyncio.sleep(1.5)
                        if step_result["status"] != "running":
                            break
                        p = min(p + 0.08, 0.9)
                        step_result["progress"] = p
                        tasks[task_id]["steps"] = list(step_results)

                progress_task = asyncio.create_task(_update_step_progress())

                step_input = current_input
                try:
                    step_out_dir = out_base if flat_output else out_base / f"file_{fi}"
                    result = await asyncio.to_thread(
                        run_preprocessing_pipeline,
                        current_input,
                        step,
                        parameters.get(step, {}),
                        step_out_dir,
                        is_last_step=(si == last_runnable_idx),
                    )

                    step_result["status"] = "completed"
                    step_result["progress"] = 1.0
                    step_result["message"] = f"{step} completed"
                    progress_task.cancel()
                    step_result["output_path"] = result.get("output_path", "")
                    step_result["metrics"] = result.get("metrics", {})

                    # Reproducibility: record the exact resolved step + params
                    # + produced output path for faithful regeneration.
                    rf = repro_by_file[fi]
                    rf["steps"].append(step)
                    rf["step_params"][step] = parameters.get(step, {})
                    rf["outputs"].append(result.get("output_path", ""))
                    if result.get("metrics"):
                        rf["metrics"][step] = result.get("metrics", {})

                    # Chain: use output as next input
                    out = result.get("output_path", "")

                    # WP3: before/after preview for this executed step.
                    # Best-effort — never breaks the run. Skip the no-op
                    # quality_check (its output == input, nothing to compare).
                    if (
                        step != "quality_check"
                        and out
                        and Path(out).exists()
                        and Path(step_input).exists()
                    ):
                        try:
                            preview = await asyncio.to_thread(
                                _make_before_after, step_input, out, step
                            )
                        except Exception:  # pragma: no cover - defensive
                            preview = None
                        if preview:
                            tasks[task_id]["previews"][step_key] = preview
                            step_result["has_preview"] = True

                    if out and Path(out).exists():
                        current_input = out

                except StepNotApplicableError as sna:
                    # Defensive double-gate: registry already skips these,
                    # but if the pipeline itself rejects a step, record it
                    # as an explicit skip (NOT a silent no-op, NOT a failure).
                    progress_task.cancel()
                    step_result["status"] = "skipped"
                    step_result["progress"] = 1.0
                    step_result["message"] = f"{step} skipped: {sna.reason}"
                    step_result["skip_reason"] = sna.reason
                    step_result["has_preview"] = False
                    step_result.pop("output_path", None)
                    repro_by_file[fi]["skipped"].append(
                        {"step": step, "reason": sna.reason, "modality": modality}
                    )
                    logger.info(
                        "Pipeline-gated step %s for %s: %s",
                        step, file_label, sna.reason,
                    )
                    # Keep going with remaining valid steps.
                    continue

                except Exception as e:
                    progress_task.cancel()
                    step_result["status"] = "failed"
                    step_result["progress"] = 1.0
                    step_result["message"] = str(e)
                    had_failure = True
                    logger.error(f"Preprocessing step {step} failed for {file_label}: {e}", exc_info=True)
                    break  # Skip remaining steps for this file

    tasks[task_id]["status"] = "failed" if had_failure else "completed"
    msg = "Preprocessing completed with errors" if had_failure else "Preprocessing complete"

    # Record one reproducible action per file that had any resolved activity
    # (executed OR hard-gated steps). The record faithfully reflects the
    # GATE: skipped steps are listed with their human reason so the
    # generated narrative/script never claims a no-op step ran (WP3 STEP 3).
    for fi, rf in repro_by_file.items():
        if not rf["steps"] and not rf["skipped"]:
            continue
        if rf["steps"]:
            chain = " -> ".join(rf["steps"])
            label = f"Preprocessing chain: {chain}"
        else:
            label = "Preprocessing (all requested steps skipped)"
        skipped = rf["skipped"]
        why = "Preprocessing pipeline executed on the dataset."
        if skipped:
            sk = "; ".join(
                f"{s['step']} (not applicable to {s['modality']})"
                for s in skipped
            )
            why += f" Hard-gated/skipped: {sk}."
        if had_failure:
            rec_status = "partial"
        elif skipped and not rf["steps"]:
            rec_status = "skipped"
        elif skipped:
            rec_status = "partial"
        else:
            rec_status = "ok"
        record_data_op(
            kind="preprocess",
            label=label,
            params={
                "steps": rf["steps"],
                "step_params": rf["step_params"],
                "modality": rf.get("modality", "unknown"),
                "skipped_steps": skipped,
            },
            inputs=[rf["input"]],
            outputs=[o for o in rf["outputs"] if o],
            metrics=rf["metrics"],
            why=why,
            status=rec_status,
        )

    await broadcast_progress(task_id, "all", 1.0, msg)


@app.get("/preprocessing/applicable")
async def preprocessing_applicable(path: str):
    """WP3: report modality + which steps apply to a given input file.

    Returns {modality, detection:{...}, steps:[{id,label,status,reason,
    default_params,why}], recommended_pipeline:[...]}.
    """
    # Validate path against the same dirs the run/quality endpoints allow
    # (uploads / results / bundled samples / registered user output folders).
    resolved = _path_allowed(path)

    detection = _detect_modality(str(resolved))
    modality = detection.get("modality", "unknown")
    return {
        "modality": modality,
        "detection": detection,
        "steps": _applicable_steps(modality),
        "recommended_pipeline": _recommended_pipeline(modality),
    }


@app.get("/preprocessing/status/{task_id}")
async def preprocessing_status(task_id: str):
    """Get preprocessing task status.

    Additive WP3 fields (existing keys/behavior unchanged): each step entry
    may carry status "skipped" plus skip_reason and has_preview; the
    response also gains a per-file modalities map.
    """
    task = tasks.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    return {
        "status": task["status"],
        "steps": task.get("steps", []),
        "modalities": task.get("modalities", {}),
    }


@app.get("/preprocessing/preview/{task_id}/{step_id}")
async def preprocessing_preview(task_id: str, step_id: str):
    """WP3: before/after preview payload for one executed step.

    404 if the task or that step's preview is absent (e.g. it was skipped
    or is the no-op quality_check).
    """
    task = tasks.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    previews = task.get("previews", {})
    preview = previews.get(step_id)
    if preview is None:
        # Tolerate the batch-mode "step [file.nii]" key form too.
        for k, v in previews.items():
            if k == step_id or k.split(" [")[0] == step_id:
                preview = v
                break
    if preview is None:
        raise HTTPException(
            status_code=404,
            detail="No preview for this step (skipped or not generated)",
        )
    return preview


@app.post("/preprocessing/clear-cache")
async def clear_preprocessing_cache():
    """Delete all preprocessed files to free disk space."""
    import shutil

    deleted = 0
    freed = 0
    if RESULTS_DIR.exists():
        for item in RESULTS_DIR.iterdir():
            try:
                if item.is_dir():
                    size = sum(f.stat().st_size for f in item.rglob('*') if f.is_file())
                    freed += size
                    shutil.rmtree(item)
                    deleted += 1
                elif item.is_file():
                    freed += item.stat().st_size
                    item.unlink()
                    deleted += 1
            except Exception as e:
                logger.warning(f"Could not delete {item}: {e}")

    return {
        "deleted_count": deleted,
        "freed_mb": round(freed / (1024 * 1024), 1),
    }


@app.get("/preprocessing/quality")
async def quality_check(path: str):
    """Run quality check on a NIfTI file."""
    from pipelines.preprocessing import run_quality_check

    # Validate path (uploads / results / samples / registered output folders).
    resolved = _path_allowed(path)

    try:
        result = await asyncio.to_thread(run_quality_check, str(resolved))
        return result
    except Exception as e:
        raise HTTPException(status_code=400, detail="Quality check failed")


# ===== Analysis =====

@app.post("/analysis/run")
async def run_analysis(config: dict):
    """Start ML analysis pipeline."""
    task_id = str(uuid.uuid4())
    tasks[task_id] = {
        "type": "analysis",
        "status": "running",
        "progress": 0,
        "message": "Initializing...",
        "config": config,
        "results": None,
    }

    asyncio.create_task(_run_analysis(task_id, config))

    return {"task_id": task_id}


async def _run_analysis(task_id: str, config: dict):
    """Execute ML analysis."""
    goal = config.get("goal", "")
    algorithm = config.get("algorithm", "")
    parameters = config.get("parameters", {})
    dataset_files = config.get("dataset_files", [])
    groups = config.get("groups")

    async with _analysis_semaphore:
        try:
            await broadcast_progress(task_id, "loading", 0.1, "Loading data...")
            tasks[task_id]["progress"] = 0.1
            tasks[task_id]["message"] = "Loading data..."

            # Set up plot output directory for this analysis
            try:
                from pipelines.plotting import set_plot_context
                plot_dir = PLOTS_DIR / task_id
                set_plot_context(plot_dir, task_id)
            except Exception:
                pass

            # Import the appropriate pipeline
            if algorithm in ("svm", "random_forest", "logistic_regression", "cnn"):
                from pipelines.classification import run_classification
                result = await asyncio.to_thread(
                    run_classification,
                    algorithm, parameters, dataset_files, groups,
                    lambda p, m: None,  # progress callback placeholder
                )
            elif algorithm in ("kmeans", "hierarchical"):
                from pipelines.clustering import run_clustering
                result = await asyncio.to_thread(
                    run_clustering,
                    algorithm, parameters, dataset_files,
                )
            elif algorithm in ("pca", "ica", "tsne"):
                from pipelines.dimensionality import run_dimensionality_reduction
                result = await asyncio.to_thread(
                    run_dimensionality_reduction,
                    algorithm, parameters, dataset_files,
                )
            elif algorithm in ("correlation", "graph_measures"):
                from pipelines.connectivity import run_connectivity_analysis
                result = await asyncio.to_thread(
                    run_connectivity_analysis,
                    algorithm, parameters, dataset_files,
                )
            else:
                raise ValueError(f"Unknown algorithm: {algorithm}")

            tasks[task_id]["status"] = "completed"
            tasks[task_id]["progress"] = 1.0
            tasks[task_id]["message"] = "Analysis complete"
            tasks[task_id]["results"] = result

            # Reproducibility: record the analysis with resolved params,
            # dataset files, and a compact metrics summary (numpy scalars are
            # cast to native types inside the recorder/session — no float32
            # JSON 500).
            _metrics = result.get("metrics", {}) if isinstance(result, dict) else {}
            record_data_op(
                kind="analysis",
                label=f"Analysis: {algorithm} ({goal or 'unspecified goal'})",
                params={
                    "goal": goal,
                    "algorithm": algorithm,
                    "parameters": parameters,
                    "dataset_files": dataset_files,
                    "groups": groups,
                    "labels": config.get("labels"),
                    "atlas_path": _resolved_aal_path()
                    if algorithm in ("correlation", "graph_measures") else "",
                },
                inputs=list(dataset_files),
                outputs=[],
                metrics=_metrics,
                why=f"Ran {algorithm} to address: {goal}" if goal else
                    f"Ran {algorithm} analysis.",
            )

            await broadcast_progress(task_id, "complete", 1.0, "Analysis complete!")

        except Exception as e:
            tasks[task_id]["status"] = "failed"
            tasks[task_id]["message"] = str(e)
            logger.error(f"Analysis failed: {e}", exc_info=True)
            await broadcast_progress(task_id, "error", 0, f"Failed: {str(e)}")


@app.get("/analysis/status/{task_id}")
async def analysis_status(task_id: str):
    """Get analysis task status. Includes results when completed."""
    task = tasks.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    resp = {
        "status": task["status"],
        "progress": task.get("progress", 0),
        "message": task.get("message", ""),
    }
    # Embed results directly so frontend doesn't need a separate fetch
    if task["status"] == "completed" and task.get("results"):
        resp["results"] = task["results"]
    return resp


@app.get("/analysis/results/{task_id}")
async def analysis_results(task_id: str):
    """Get analysis results."""
    task = tasks.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    if task["status"] != "completed":
        raise HTTPException(status_code=400, detail="Analysis not completed")
    return task.get("results", {})


@app.get("/plots/{task_id}/{filename}")
async def serve_plot(task_id: str, filename: str):
    """Serve a saved plot image file."""
    # Sanitize filename
    if ".." in filename or "/" in filename:
        raise HTTPException(status_code=400, detail="Invalid filename")
    filepath = PLOTS_DIR / task_id / filename
    if not filepath.exists():
        raise HTTPException(status_code=404, detail="Plot not found")
    return FileResponse(str(filepath), media_type="image/png")


# ===== Bundled Sample Datasets =====

@app.get("/samples/list")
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


@app.post("/samples/load/{sample_id}")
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
    record_data_op(
        kind="load_sample",
        label=f"Loaded bundled sample '{sample_id}'",
        params={"sample_id": sample_id,
                "modality": sample.get("modality", "nifti")},
        inputs=[],
        outputs=[str(dest)],
        why="Bundled offline sample dataset loaded into the workspace.",
    )
    return {"id": file_id, "path": str(dest), "format": "nifti"}


@app.post("/samples/fetch-richer")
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
        target = Path(__file__).parent / "data" / "samples" / "richer"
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


# ===== Atlas =====

@app.get("/atlas/list")
async def list_atlases():
    """List available brain atlases."""
    from atlas.manager import get_available_atlases
    return get_available_atlases()


@app.get("/atlas/{atlas_id}/regions")
async def get_atlas_regions(atlas_id: str):
    """Get regions for a specific atlas."""
    from atlas.manager import get_atlas_regions
    regions = get_atlas_regions(atlas_id)
    if regions is None:
        raise HTTPException(status_code=404, detail="Atlas not found")
    return regions


@app.get("/atlas/{atlas_id}/volume")
async def get_atlas_volume(atlas_id: str):
    """Get atlas volume data for overlay rendering."""
    from atlas.manager import get_atlas_volume_data
    result = await asyncio.to_thread(get_atlas_volume_data, atlas_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Atlas volume not available")
    return result


@app.get("/brain-mesh")
async def get_brain_mesh(atlas: str = "aal"):
    """Get a pre-computed brain surface mesh with atlas region labels."""
    from atlas.mesh_generator import generate_brain_mesh
    try:
        result = await asyncio.to_thread(generate_brain_mesh, atlas)
        return result
    except Exception as e:
        logger.error(f"Brain mesh generation failed: {e}", exc_info=True)
        raise HTTPException(status_code=500, detail="Brain mesh generation failed")


@app.get("/atlas/{atlas_id}/affine")
async def get_atlas_affine_meta(atlas_id: str):
    """Get atlas spatial metadata for affine-correct overlay registration.

    Returns native JSON types only:
    {affine: 4x4, shape, voxel_size, sform_code, qform_code, world_bbox}.
    """
    from atlas.manager import get_atlas_affine

    meta = await asyncio.to_thread(get_atlas_affine, atlas_id)
    if meta is None:
        raise HTTPException(status_code=404, detail="Atlas affine not available")
    return meta


@app.get("/atlas/{atlas_id}/nifti")
async def get_atlas_nifti_file(atlas_id: str):
    """Serve atlas NIfTI file directly for NiiVue overlay loading."""
    from atlas.manager import get_atlas_nifti_path

    atlas_cache = DATA_DIR / "atlases"
    path = await asyncio.to_thread(get_atlas_nifti_path, atlas_id, atlas_cache)
    if path is None:
        raise HTTPException(status_code=404, detail="Atlas not found")
    return FileResponse(path, media_type="application/octet-stream", filename=f"{atlas_id}.nii.gz")


@app.get("/atlas/{atlas_id}/labels")
async def get_atlas_labels(atlas_id: str):
    """Get lightweight atlas label mapping (index to name)."""
    from atlas.manager import get_atlas_label_map

    labels = await asyncio.to_thread(get_atlas_label_map, atlas_id)
    if not labels:
        raise HTTPException(status_code=404, detail="Atlas labels not found")
    return labels


@app.get("/atlas/{atlas_id}/region")
async def get_region_at_coordinate(atlas_id: str, x: float, y: float, z: float):
    """Look up brain region at MNI coordinates."""
    from atlas.manager import get_region_at_coordinate
    result = get_region_at_coordinate(atlas_id, x, y, z)
    if result is None:
        raise HTTPException(status_code=404, detail="No region found at coordinates")
    return result


# ===== BOLD Extraction =====

@app.post("/bold/extract")
async def extract_bold_values(config: dict):
    """Extract mean BOLD activation per ROI from a 4D fMRI file.

    Input: { file_path: str, atlas_id?: str, timepoint?: int }
    Returns: { regions: [{ index, name, value, timeseries }], summary: str }
    """
    file_path = config.get("file_path", "")
    atlas_id = config.get("atlas_id", "aal")
    timepoint = config.get("timepoint")  # None = mean across all timepoints

    if not file_path:
        raise HTTPException(status_code=400, detail="file_path required")

    # Validate path (uploads / results / samples / registered output folders).
    resolved = _path_allowed(file_path)

    try:
        result = await asyncio.to_thread(_extract_bold, str(resolved), atlas_id, timepoint)
        record_data_op(
            kind="bold_extract",
            label=f"Extracted mean BOLD per ROI ({atlas_id})",
            params={"atlas_id": atlas_id, "timepoint": timepoint,
                    "atlas_path": _resolved_aal_path()},
            inputs=[str(resolved)],
            outputs=[],
            metrics={"n_regions": len(result.get("regions", []))},
            why="Per-region BOLD activation extracted for visualization/analysis.",
        )
        return result
    except Exception as e:
        logger.error(f"BOLD extraction failed: {e}", exc_info=True)
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/analysis/seed-correlation")
async def analysis_seed_correlation(config: dict):
    """Seed-to-voxel correlation ("F") map on a single 4D fMRI scan.

    Input: { file_path, seed: [i,j,k], threshold?: float }
    Returns the saved correlation-map NIfTI path (readable by the viewer) plus
    summary stats. ``threshold`` suppresses |r| below it in the saved map."""
    from pipelines.voxel_analysis import seed_voxel_correlation

    file_path = config.get("file_path", "")
    seed = config.get("seed")
    threshold = float(config.get("threshold", 0.0) or 0.0)
    if not file_path or not seed or len(seed) != 3:
        raise HTTPException(status_code=400, detail="file_path and seed [i,j,k] required")

    resolved = _path_allowed(file_path)
    out_dir = RESULTS_DIR / "analysis"
    try:
        result = await asyncio.to_thread(
            seed_voxel_correlation, str(resolved), seed, threshold, out_dir
        )
        record_data_op(
            kind="seed_correlation",
            label=f"Seed→voxel correlation map (seed {result['seed']}, thr {threshold})",
            params={"seed": result["seed"], "threshold": threshold},
            inputs=[str(resolved)],
            outputs=[result["output_path"]],
            metrics={
                "n_voxels_suprathreshold": result["n_voxels_suprathreshold"],
                "r_peak_excluding_seed": result["r_peak_excluding_seed"],
                "f_peak": result["f_peak"],
            },
            why="Voxel-level functional connectivity: how each voxel's BOLD time "
                "series correlates with the chosen seed.",
        )
        return result
    except (ValueError, IndexError) as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"Seed correlation failed: {e}", exc_info=True)
        raise HTTPException(status_code=400, detail=str(e))


@app.post("/analysis/voxel-timeseries")
async def analysis_voxel_timeseries(config: dict):
    """BOLD time series for one or more voxels (for voxel-vs-voxel / intensity
    charts). Input: { file_path, voxels: [[i,j,k], ...] }."""
    from pipelines.voxel_analysis import voxel_timeseries

    file_path = config.get("file_path", "")
    voxels = config.get("voxels")
    if not file_path or not voxels:
        raise HTTPException(status_code=400, detail="file_path and voxels [[i,j,k],...] required")

    resolved = _path_allowed(file_path)
    try:
        return await asyncio.to_thread(voxel_timeseries, str(resolved), voxels)
    except (ValueError, IndexError) as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"Voxel timeseries failed: {e}", exc_info=True)
        raise HTTPException(status_code=400, detail=str(e))


def _extract_bold(file_path: str, atlas_id: str, timepoint: int | None) -> dict:
    """Extract BOLD values per ROI."""
    import nibabel as nib
    import numpy as np

    img = nib.load(file_path)
    data = img.get_fdata()

    if data.ndim == 3:
        # Structural — treat as single-timepoint activation map
        volume = data
    elif data.ndim == 4:
        if timepoint is not None:
            tp = min(max(0, timepoint), data.shape[3] - 1)
            volume = data[:, :, :, tp]
        else:
            volume = data.mean(axis=3)
    else:
        raise ValueError(f"Expected 3D or 4D data, got {data.ndim}D")

    # Try to use atlas for region extraction (bundled offline AAL — no network)
    try:
        from nilearn.maskers import NiftiLabelsMasker
        from atlas.manager import get_atlas_nifti_path, get_atlas_label_map, ATLAS_CACHE_DIR

        aal_path = get_atlas_nifti_path("aal", ATLAS_CACHE_DIR)
        if not aal_path:
            raise RuntimeError("Bundled AAL atlas unavailable")
        aal_label_map = get_atlas_label_map("aal")
        _name_by_value = {int(l["index"]): str(l["name"]) for l in aal_label_map}
        _present = sorted(
            int(v) for v in np.unique(np.asarray(nib.load(aal_path).dataobj)) if v != 0
        )
        atlas_labels = [_name_by_value.get(v, f"Region_{v}") for v in _present]
        masker = NiftiLabelsMasker(
            labels_img=aal_path,
            standardize=False,
            resampling_target="data",
        )

        # For regional mean values, reshape volume to fake 4D
        if volume.ndim == 3:
            fake_4d = nib.Nifti1Image(volume[:, :, :, np.newaxis], img.affine, img.header)
        else:
            fake_4d = nib.Nifti1Image(volume[:, :, :, np.newaxis], img.affine, img.header)

        region_values = masker.fit_transform(fake_4d).flatten()
        labels = [str(l) for l in atlas_labels]

        # Also extract full timeseries if 4D
        full_ts = None
        if data.ndim == 4:
            full_ts = masker.transform(img)  # (timepoints x regions)

        regions = []
        for i, (val, name) in enumerate(zip(region_values, labels)):
            entry = {
                "index": i,
                "name": name,
                "value": float(val),
            }
            if full_ts is not None:
                entry["timeseries"] = full_ts[:, i].tolist()
            regions.append(entry)

        # Normalize values for coloring (0-1 scale)
        vals = np.array([r["value"] for r in regions])
        vmin, vmax = vals.min(), vals.max()
        vrange = vmax - vmin if vmax > vmin else 1.0
        for r in regions:
            r["normalized"] = float((r["value"] - vmin) / vrange)

        summary = (
            f"Extracted BOLD activation from {len(regions)} regions. "
            f"Value range: {vmin:.2f} to {vmax:.2f}. "
        )
        if data.ndim == 4:
            summary += f"Data has {data.shape[3]} timepoints. "

        return {"regions": regions, "summary": summary}

    except Exception as e:
        logger.warning(f"Atlas-based extraction failed: {e}")
        raise ValueError(
            f"Could not extract BOLD values: {e}. "
            "Make sure nilearn is installed and the file is a valid NIfTI."
        )


# ===== Export =====

@app.post("/export/report")
async def export_report(config: dict):
    """Generate export file."""
    from api.export import generate_export

    try:
        result = await asyncio.to_thread(
            generate_export,
            config,
            tasks,
            EXPORT_DIR,
        )
        record_data_op(
            kind="export",
            label=f"Exported {config.get('format', 'csv')} report",
            params={"format": config.get("format", "csv")},
            inputs=[],
            outputs=[result.get("filename", "")] if isinstance(result, dict) else [],
            why="Generated a shareable report of the analysis results.",
        )
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@app.get("/export/download/{filename}")
async def download_export(filename: str):
    """Download exported file."""
    # Validate path to prevent traversal
    filepath = (EXPORT_DIR / filename).resolve()
    if not str(filepath).startswith(str(EXPORT_DIR.resolve())):
        raise HTTPException(status_code=403, detail="Access denied")
    if not filepath.exists():
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(filepath, filename=filepath.name)


# ===== Reproducibility / Session (WP2) =====

@app.post("/session/action")
async def session_record_action(body: dict):
    """Record a UI-level action. Contract used by the FRONTEND agent.

    Body: { kind: str, label: str, params?: dict, why?: str }
    Returns: { ok: bool, ordinal: int }
    """
    kind = str(body.get("kind", "ui_action"))
    label = str(body.get("label", kind))
    params = body.get("params") or {}
    why = body.get("why")
    action = record_ui(kind=kind, label=label, params=params, why=why)
    if action is None:
        return {"ok": False, "ordinal": 0}
    return {"ok": True, "ordinal": int(action.ordinal)}


@app.get("/session/current")
async def session_current():
    """Lightweight summary of the active session."""
    s = get_current_session()
    if s is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    return {
        "session_id": s.session_id,
        "started_at": s.started_at,
        "action_count": len(s.actions),
        "data_op_count": int(s.data_op_count),
        "ui_count": int(s.ui_count),
    }


@app.get("/session/events")
async def session_events():
    """Raw JSON list of recorded actions (numpy already cast to native)."""
    s = get_current_session()
    if s is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    return [a.to_dict() for a in s.actions]


@app.get("/session/log.md")
async def session_log_md():
    """Rendered Markdown lab-notebook log."""
    s = get_current_session()
    if s is None or _repro_codegen is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    md = _repro_codegen.to_markdown(s)
    return PlainTextResponse(md, media_type="text/markdown")


@app.get("/session/notebook.ipynb")
async def session_notebook():
    """Runnable Jupyter notebook (.ipynb) as a file download."""
    s = get_current_session()
    if s is None or _repro_codegen is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    nb = _repro_codegen.to_notebook(s)
    body = json.dumps(nb, indent=1, ensure_ascii=False)
    fname = f"niarb_session_{s.session_id}.ipynb"
    return Response(
        content=body,
        media_type="application/x-ipynb+json",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@app.get("/session/script.py")
async def session_script_py():
    """Standalone Python reproduction script as a file download."""
    s = get_current_session()
    if s is None or _repro_codegen is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    src = _repro_codegen.to_script(s)
    fname = f"niarb_session_{s.session_id}.py"
    return Response(
        content=src,
        media_type="text/x-python",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@app.get("/session/script.sh")
async def session_script_sh():
    """Thin shell runner for the reproduction script as a file download."""
    s = get_current_session()
    if s is None or _repro_codegen is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    sh = _repro_codegen.to_shell(s)
    fname = f"niarb_session_{s.session_id}.sh"
    return Response(
        content=sh,
        media_type="application/x-sh",
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


@app.post("/session/reset")
async def session_reset():
    """Archive the current session and start a fresh one."""
    s = reset_session()
    if s is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    return {"session_id": s.session_id, "started_at": s.started_at}


# ===== Utilities =====

@app.post("/open-folder")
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


@app.post("/pick-folder")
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


@app.post("/pick-file")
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


# ===== Run Server =====

if __name__ == "__main__":
    port = int(os.environ.get("NIARB_PORT", "8645"))

    # Add backend directory to Python path
    backend_dir = Path(__file__).parent
    if str(backend_dir) not in sys.path:
        sys.path.insert(0, str(backend_dir))

    uvicorn.run(
        "server:app",
        host="0.0.0.0",
        port=port,
        log_level="info",
        reload=False,
    )
