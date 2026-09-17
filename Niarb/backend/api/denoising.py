"""
Denoising routes (docs/repolish/SPEC-DENOISING.md §8).

Four endpoints, deliberately shaped like the preprocessing ones so the
frontend reuses the same polling and QC machinery:

    GET  /denoising/applicable?path=<nifti>
    POST /denoising/run            -> {"task_id"} | 422 {"error", "message"}
    GET  /denoising/status/{id}
    GET  /denoising/qc/{id}        -> QCResult + "outliers" (SPEC §7.1)

The §3.2 guards (no usable TR, too few volumes, a low-pass above Nyquist) are
checked **synchronously, before the task is created**, so the user gets an
actionable 422 with a plain-language message instead of a background failure.
"""
from __future__ import annotations

import asyncio
import uuid
from pathlib import Path

from fastapi import APIRouter, HTTPException

from reproducibility import outputs as _out
from api.core import (
    logger,
    tasks,
    RESULTS_DIR,
    PLOTS_DIR,
    _analysis_semaphore,
    broadcast_progress,
    _register_output_root,
    _path_allowed,
    record_data_op,
)

router = APIRouter()


def _guard(exc) -> HTTPException:
    """A DenoisingRequestError becomes a 422 carrying its code and message."""
    return HTTPException(status_code=422, detail=exc.payload())


@router.get("/denoising/applicable")
async def denoising_applicable(path: str):
    """What the Denoising tab may offer for this file — and why not when it may not.

    Reports the resolved TR and where it came from, whether the run is long
    enough to band-pass, the Nyquist limit, and which confound regressors have
    the sidecars they need (so the UI greys the rest out **with a reason**).
    """
    from pipelines.denoising import applicable

    resolved = _path_allowed(path)
    try:
        return await asyncio.to_thread(applicable, str(resolved))
    except Exception as exc:  # pragma: no cover - defensive
        logger.error("denoising/applicable failed for %s: %s", path, exc, exc_info=True)
        raise HTTPException(status_code=400, detail="Could not inspect this file")


@router.post("/denoising/run")
async def run_denoising(config: dict):
    """Start a denoising run. 422 for the guards, 200 + task_id otherwise."""
    from pipelines.denoising import (
        DenoisingRequestError,
        DEFAULTS,
        check_bandpass,
        resolve_tr,
    )
    from preprocessing_meta.detect import detect_modality

    file_path = str(config.get("file_path") or "").strip()
    if not file_path:
        raise HTTPException(status_code=400, detail="file_path is required")
    resolved = _path_allowed(file_path)

    det = detect_modality(str(resolved))
    if not det.get("is_4d"):
        raise HTTPException(status_code=422, detail={
            "error": "not_4d",
            "message": (
                "Denoising works on a 4D fMRI time series. This image has no time "
                "dimension, so there is no signal over time to filter or scrub."
            ),
        })
    n_t = int(det.get("n_timepoints", 1))

    bp = {**DEFAULTS["bandpass"], **(config.get("bandpass") or {})}
    ol = {**DEFAULTS["outliers"], **(config.get("outliers") or {})}
    cf = {**DEFAULTS["confounds"], **(config.get("confounds") or {})}

    # --- the §3.2 guards, up front, so the user can fix the request.
    try:
        if bp.get("enabled"):
            tr, _src = resolve_tr(str(resolved), config.get("tr_s"))
            check_bandpass(
                float(bp["low_hz"]) if bp.get("low_hz") else None,
                float(bp["high_hz"]) if bp.get("high_hz") else None,
                tr, n_t,
            )
        elif config.get("tr_s") is not None:
            resolve_tr(str(resolved), config.get("tr_s"))
    except DenoisingRequestError as exc:
        raise _guard(exc)

    output_dir = config.get("output_dir")
    if output_dir:
        out_base = Path(output_dir).resolve()
    else:
        out_base = RESULTS_DIR / "denoising"
    out_base.mkdir(parents=True, exist_ok=True)
    _register_output_root(out_base)

    task_id = str(uuid.uuid4())
    tasks[task_id] = {
        "type": "denoising",
        "status": "running",
        "progress": 0.0,
        "message": "Queued…",
        "config": config,
        "input": str(resolved),
        "output_dir": str(out_base),
        "sidecars": [],
    }
    asyncio.create_task(_run_denoising(task_id, str(resolved), out_base, {
        "tr_s": config.get("tr_s"),
        "bandpass": bp,
        "outliers": ol,
        "confounds": cf,
        "qc": bool(config.get("qc", True)),
        "mask_path": config.get("mask_path"),
        "motion_tsv": config.get("motion_tsv"),
        "seg_paths": config.get("seg_paths"),
    }))
    return {"task_id": task_id}


async def _run_denoising(task_id: str, file_path: str, out_dir: Path, cfg: dict):
    """Execute the run, then (optionally) its quality check. Records both."""
    from pipelines import denoising as D
    from pipelines.denoising import DenoisingRequestError
    from qc import record_qc as _record_qc, run_qc as _run_qc
    from reproducibility.snippets import denoise_snippet

    task = tasks[task_id]
    loop = asyncio.get_running_loop()

    def _progress(fraction: float, message: str) -> None:
        task["progress"] = max(0.0, min(1.0, float(fraction)))
        task["message"] = message
        try:
            asyncio.run_coroutine_threadsafe(
                broadcast_progress(task_id, "denoising", float(fraction), message), loop
            )
        except Exception:  # pragma: no cover - loop closing
            pass

    # Fall back to the sidecars sitting next to the input when the caller did
    # not name them explicitly — that is where preprocessing wrote them.
    probe = await asyncio.to_thread(D.applicable, file_path)
    motion_tsv = cfg.get("motion_tsv") or probe.get("motion_tsv")
    mask_path = cfg.get("mask_path") or probe.get("brain_mask")
    seg_paths = cfg.get("seg_paths") or probe.get("segmentation")

    async with _analysis_semaphore:
        try:
            result = await asyncio.to_thread(
                D.run, file_path, out_dir,
                tr_s=cfg.get("tr_s"),
                bandpass=cfg.get("bandpass"),
                outliers=cfg.get("outliers"),
                confounds=cfg.get("confounds"),
                mask_path=mask_path,
                motion_tsv=motion_tsv,
                seg_paths=seg_paths,
                progress_cb=_progress,
            )
        except DenoisingRequestError as exc:
            task.update({
                "status": "failed", "progress": 1.0,
                "message": exc.message, "error": exc.payload(),
            })
            await broadcast_progress(task_id, "denoising", 1.0, exc.message)
            return
        except Exception as exc:
            logger.error("Denoising failed for %s: %s", file_path, exc, exc_info=True)
            task.update({"status": "failed", "progress": 1.0, "message": str(exc)})
            await broadcast_progress(task_id, "denoising", 1.0, str(exc))
            return

        detection = result.pop("detection", None)
        mask_img = result.pop("mask_img", None)
        clean_kwargs = result.pop("clean_kwargs", {})

        # The task stays "running" until the quality check has finished, so a
        # client that polls until "completed" and then fetches /denoising/qc
        # can never lose the race and see a 404 for a QC that is on its way.
        task.update({
            "status": "running",
            "progress": 0.95,
            "message": "Running the quality check…",
            "result": result,
            "sidecars": result.get("sidecars", []),
            "run_status": result.get("status", "ok"),
            "qc_status": "pending" if cfg.get("qc", True) else "skipped",
        })

        # ---- the quality check that explains WHY each frame went (SPEC §7)
        if cfg.get("qc", True):
            extras = {
                "detection": detection,
                "mask_img": mask_img,
                "mask": mask_path,
                "tr_s": result["metrics"].get("tr_s"),
                "band_hz": result["metrics"].get("band_hz"),
                "policy": result["metrics"].get("policy"),
                "motion_tsv": motion_tsv,
                "run_metrics": result.get("metrics", {}),
                "kept_frames": result.get("kept_frames"),
            }
            qc_result = await asyncio.to_thread(
                _run_qc, "denoising", file_path, result.get("output_path"),
                task_id=task_id, extras=extras,
            )
            qc_result["outliers"] = result.get("outliers", [])
            task["qc"] = qc_result
            task["qc_status"] = qc_result.get("status", "failed")
            _record_qc(qc_result, "denoising", file_path, result.get("output_path"))

        # ---- reproducibility: the full request AND the runnable snippet
        params = {
            "tr_s": result["metrics"].get("tr_s"),
            "tr_source": result["metrics"].get("tr_source"),
            "bandpass": cfg.get("bandpass"),
            "outliers": cfg.get("outliers"),
            "confounds": cfg.get("confounds"),
            "policy_applied": result["metrics"].get("policy"),
            "clean_kwargs": clean_kwargs,
            "motion_tsv": motion_tsv,
            "mask": mask_path,
            "n_flagged": result["metrics"].get("n_flagged"),
            "flagged_volumes": [o["volume"] for o in result.get("outliers", [])],
            "warnings": result.get("warnings", []),
        }
        params["code"] = denoise_snippet(file_path, params)

        # P3-1: the notebook prints the denoising QC figures and the numbers
        # that prove the run did something, not just the call that made it.
        _rich = []
        _qc = task.get("qc") or {}
        for pl in (_qc.get("plots") or []):
            _rich.append(_out.image(
                str(PLOTS_DIR / str(task_id) / f"{pl.get('name', '')}.png"),
                caption=pl.get("caption") or pl.get("title", ""),
                url=pl.get("url"),
            ))
        _tbl = _out.metrics_table(result.get("metrics"), "Measured by the run")
        if _tbl:
            _rich.append(_tbl)
        _ch = result.get("changed") or {}
        if _ch:
            _rich.append(_out.text(
                (f"{_ch.get('metric')} = {_ch.get('value')} — "
                 + ("the output is IDENTICAL to the input, so nothing was "
                    "denoised." if _ch.get("identical") else
                    "the data genuinely changed.")),
                "Proof the data changed",
            ))
        if result.get("note"):
            _rich.append(_out.text(result["note"], "What this run did"))
        if result.get("refusal"):
            _rich.append(_out.text(result["refusal"], "Niarb refused"))
        for w in result.get("warnings", []):
            _rich.append(_out.text(str(w), "Warning"))

        record_data_op(
            kind="denoise",
            label=(
                "Denoising: band-pass "
                f"{result['metrics'].get('band_hz')} Hz, "
                f"{result['metrics'].get('n_flagged')} outlier volume(s) "
                f"[{result['metrics'].get('policy')}]"
            ),
            params=params,
            inputs=[file_path],
            outputs=[result.get("output_path", "")]
                    + [s["path"] for s in result.get("sidecars", [])],
            metrics=result.get("metrics", {}),
            why=(
                "Removed the frequencies resting-state connectivity does not use "
                "and dealt with the volumes motion or a scanner spike corrupted."
            ),
            status=result.get("status", "ok"),
            outputs_rich=_rich,
            code=params["code"],
        )

        # Only now is the run genuinely finished: file written, quality check
        # rendered, and the operation recorded for the notebook.
        task.update({"status": "completed", "progress": 1.0,
                     "message": "Denoising complete."})

    await broadcast_progress(task_id, "denoising", 1.0, "Denoising complete.")


@router.get("/denoising/status/{task_id}")
async def denoising_status(task_id: str):
    """Progress while it runs; the full result (and the honest refusal) after."""
    task = tasks.get(task_id)
    if not task or task.get("type") != "denoising":
        raise HTTPException(status_code=404, detail="Task not found")
    result = task.get("result", {}) or {}
    return {
        "status": task.get("status"),
        "progress": task.get("progress", 0.0),
        "message": task.get("message", ""),
        "error": task.get("error"),
        "run_status": task.get("run_status"),
        "output_path": result.get("output_path"),
        "sidecars": result.get("sidecars", []),
        "metrics": result.get("metrics", {}),
        "changed": result.get("changed"),
        "note": result.get("note", ""),
        "limitations": result.get("limitations", []),
        "warnings": result.get("warnings", []),
        "refusal": result.get("refusal"),
        "n_outliers": len(result.get("outliers", [])),
        "kept_frames": result.get("kept_frames"),
        "has_qc": bool(task.get("qc")),
        "qc_status": task.get("qc_status", "skipped"),
    }


@router.get("/denoising/qc/{task_id}")
async def denoising_qc(task_id: str):
    """The QCResult plus the per-frame ``outliers`` explanations (SPEC §7.1)."""
    task = tasks.get(task_id)
    if not task or task.get("type") != "denoising":
        raise HTTPException(status_code=404, detail="Task not found")
    qc_result = task.get("qc")
    if qc_result is None:
        raise HTTPException(
            status_code=404,
            detail="No quality check for this run (not requested, or still running)",
        )
    return {k: v for k, v in qc_result.items() if not k.startswith("_")}
