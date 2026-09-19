"""Preprocessing routes: run/status/preview/applicable/quality and the runner.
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
    tasks,
    RESULTS_DIR,
    _analysis_semaphore,
    broadcast_progress,
    _register_output_root,
    _path_allowed,
    record_data_op,
    _detect_modality,
    _applicable_steps,
    _recommended_pipeline,
    _step_status,
    _STEP_SPECS,
    _make_before_after,
)

router = APIRouter()

# ===== Preprocessing =====

@router.post("/preprocessing/run")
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

    from qc import has_qc as _has_qc, record_qc as _record_qc, run_qc as _run_qc

    steps = config.get("steps", [])
    parameters = config.get("parameters", {})
    # Phase 1b: the steps the user ticked "run quality check" for. A step that
    # has no meaningful QC (SPEC-QC §4.2) is ignored here rather than faked.
    qc_steps = {s for s in (config.get("qc_steps") or []) if _has_qc(s)}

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
    # Phase 1a: every artefact a step produced besides its main volume
    # (brain masks, tissue maps, motion parameters, transforms) so the viewer
    # and the denoising tab can find them without re-walking the folder.
    tasks[task_id].setdefault("sidecars", [])
    # Phase 1b: per-step QCResult store, keyed exactly like previews.
    tasks[task_id].setdefault("qc", {})

    # Per-file reproducibility capture: ordered executed steps, the resolved
    # per-step params actually passed to the pipeline, the ordered output
    # paths it produced, AND the steps that were hard-gated (skipped) with
    # their reason — so the generated script and narrative are faithful.
    repro_by_file: dict[int, dict] = {}
    # Quality checks run inside the step loop but are RECORDED after the chain
    # that produced them: a reader going down the notebook must meet the step
    # before the check that validates it. Declared here so it accumulates
    # across every file and exists even when no file was processed.
    pending_qc: list = []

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
                "sidecars": [],
                "changed": {},
                "notes": {},
                "limitations": {},
            }
            # Sidecars accumulate across the chain: a brain mask written by an
            # early step is exactly what a later step's quality check should
            # measure inside.
            qc_extras: dict = {"tr_s": modality_info.get("tr_s")}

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

                # The user cancelled: a running step cannot be interrupted, but
                # nothing after it may start. Recorded as an explicit skip.
                if tasks[task_id].get("cancel_requested"):
                    step_results.append({
                        "step": step_key,
                        "status": "skipped",
                        "progress": 1.0,
                        "message": f"{step} not run: cancelled",
                        "skip_reason": "Cancelled by the user before this step started.",
                        "has_preview": False,
                        "has_qc": _has_qc(step),
                        "qc_status": "skipped",
                    })
                    tasks[task_id]["steps"] = list(step_results)
                    continue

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
                        "has_qc": _has_qc(step),
                        "qc_status": "skipped",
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
                    "has_qc": _has_qc(step),
                    "qc_status": "pending" if step in qc_steps else "skipped",
                }
                step_results.append(step_result)
                tasks[task_id]["steps"] = list(step_results)

                await broadcast_progress(
                    task_id, step, progress, f"Running {step} on {file_label}..."
                )

                # Update progress to show activity while step runs. A step that
                # reports REAL progress (realignment, coregistration,
                # normalization) switches this synthetic ticker off, so a
                # multi-minute run shows honest per-volume progress instead of a
                # frozen bar.
                real_progress = {"on": False}

                async def _update_step_progress():
                    """Gradually increase progress while step is running."""
                    p = 0.15
                    while step_result["status"] == "running" and p < 0.9:
                        await asyncio.sleep(1.5)
                        if step_result["status"] != "running" or real_progress["on"]:
                            break
                        p = min(p + 0.08, 0.9)
                        step_result["progress"] = p
                        tasks[task_id]["steps"] = list(step_results)

                progress_task = asyncio.create_task(_update_step_progress())

                loop = asyncio.get_running_loop()

                def _step_progress(fraction: float, message: str) -> None:
                    """Called from the worker thread by the long-running steps."""
                    real_progress["on"] = True
                    step_result["progress"] = max(0.0, min(1.0, float(fraction)))
                    step_result["message"] = message
                    tasks[task_id]["steps"] = list(step_results)
                    overall = (work_done - 1 + float(fraction)) / total_work
                    try:
                        asyncio.run_coroutine_threadsafe(
                            broadcast_progress(task_id, step, overall, message), loop
                        )
                    except Exception:  # pragma: no cover - loop closing
                        pass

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
                        progress_cb=_step_progress,
                    )

                    step_result["status"] = "completed"
                    step_result["progress"] = 1.0
                    step_result["message"] = f"{step} completed"
                    progress_task.cancel()
                    step_result["output_path"] = result.get("output_path", "")
                    step_result["metrics"] = result.get("metrics", {})
                    # Phase 1a extended contract (SPEC-PREPROCESSING §2.0).
                    step_result["sidecars"] = result.get("sidecars", [])
                    step_result["changed"] = result.get("changed")
                    step_result["note"] = result.get("note", "")
                    step_result["limitations"] = result.get("limitations", [])
                    step_result["report_only"] = bool(result.get("report"))

                    # Reproducibility: record the exact resolved step + params
                    # + produced output path for faithful regeneration.
                    rf = repro_by_file[fi]
                    rf["steps"].append(step)
                    rf["step_params"][step] = parameters.get(step, {})
                    rf["outputs"].append(result.get("output_path", ""))
                    if result.get("metrics"):
                        rf["metrics"][step] = result.get("metrics", {})
                    for sc in result.get("sidecars", []):
                        rf["sidecars"].append({**sc, "step": step})
                        entry = {**sc, "step": step, "file": file_label}
                        try:
                            entry["size_bytes"] = Path(sc["path"]).stat().st_size
                        except OSError:  # pragma: no cover - defensive
                            entry["size_bytes"] = 0
                        tasks[task_id]["sidecars"].append(entry)
                    if result.get("changed"):
                        rf["changed"][step] = result["changed"]
                    if result.get("note"):
                        rf["notes"][step] = result["note"]
                    if result.get("limitations"):
                        rf["limitations"][step] = result["limitations"]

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

                    # ---- Phase 1b: the opt-in quality check (SPEC-QC §6).
                    # Runs in the same worker thread pattern as the step, AFTER
                    # the output exists. It can never fail the step: run_qc
                    # swallows every exception and returns status="failed".
                    for sc in result.get("sidecars", []):
                        kind = sc.get("kind")
                        path = sc.get("path")
                        if kind == "motion_params":
                            qc_extras["motion_tsv"] = path
                        elif kind == "brain_mask":
                            qc_extras["mask"] = path
                        elif kind == "bias_field":
                            qc_extras["field"] = path
                        elif kind == "transform":
                            qc_extras["transform"] = path
                        elif kind == "tissue_prob":
                            qc_extras.setdefault("tissue_probs", {})[sc.get("tissue")] = path
                    if step in qc_steps:
                        extras = dict(qc_extras)
                        extras["step_params"] = parameters.get(step, {})
                        extras["step_metrics"] = result.get("metrics", {})
                        # A step whose mask sidecar is not on this step's own
                        # grid must not be measured through it.
                        qc_result = await asyncio.to_thread(
                            _run_qc, step, step_input, out or None,
                            task_id=task_id, extras=extras,
                        )
                        tasks[task_id]["qc"][step_key] = qc_result
                        step_result["qc_status"] = qc_result.get("status", "failed")
                        pending_qc.append((qc_result, step, step_input, out or None))
                        if qc_result.get("status") == "failed":
                            logger.warning(
                                "Quality check for %s failed (step itself succeeded): %s",
                                step, qc_result.get("error", ""),
                            )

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

    if tasks[task_id].get("cancel_requested"):
        tasks[task_id]["status"] = "cancelled"
        msg = "Preprocessing cancelled"
    else:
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
        _p = {
            "steps": rf["steps"],
            "step_params": rf["step_params"],
            "modality": rf.get("modality", "unknown"),
            "skipped_steps": skipped,
            "sidecars": rf.get("sidecars", []),
            "notes": rf.get("notes", {}),
            "limitations": rf.get("limitations", {}),
            "changed": rf.get("changed", {}),
        }
        # P3-1: print what each step actually did — the proof it changed the
        # data, the note of what it should have done, and every skip reason.
        _rich = []
        _changed_rows = [
            [step, ch.get("metric", ""),
             "unchanged (!)" if ch.get("identical") else f"{ch.get('value')}"]
            for step, ch in (rf.get("changed") or {}).items() if ch
        ]
        if _changed_rows:
            _rich.append(_out.table(
                "Proof each step changed the data", _changed_rows))
        _tbl = _out.metrics_table(rf.get("metrics"), "Measured per step")
        if _tbl:
            _rich.append(_tbl)
        for step, note in (rf.get("notes") or {}).items():
            if note:
                _rich.append(_out.text(str(note), f"{step} — what it did"))
        for sk in skipped:
            _rich.append(_out.text(
                f"{sk.get('step')} was NOT run: not applicable to "
                f"{sk.get('modality')} data.", "Skipped (honestly)"))
        if rf.get("outputs"):
            _rich.append(_out.table(
                "Files written",
                [[Path(o).name, o] for o in rf["outputs"] if o]))
        record_data_op(
            kind="preprocess",
            label=label,
            params=_p,
            inputs=[rf["input"]],
            outputs=[o for o in rf["outputs"] if o],
            metrics=rf["metrics"],
            why=why,
            status=rec_status,
            outputs_rich=_rich,
            code=snippet_for("preprocess", rf["input"], _p),
        )

    # Now the quality checks, so each one follows the step it measured.
    for _qc_res, _qc_step, _qc_in, _qc_out in pending_qc:
        _record_qc(_qc_res, _qc_step, _qc_in, _qc_out)

    await broadcast_progress(task_id, "all", 1.0, msg)


@router.post("/preprocessing/cancel/{task_id}")
async def cancel_preprocessing(task_id: str):
    """Stop a run after the step that is executing now.

    A step runs in a worker thread and cannot be killed mid-computation
    without risking a half-written file, so cancellation is honest about it:
    the current step finishes, every later step is skipped with a reason.
    """
    task = tasks.get(task_id)
    if not task or task.get("type") != "preprocessing":
        raise HTTPException(status_code=404, detail="Task not found")
    if task.get("status") != "running":
        return {"cancelled": False, "status": task.get("status")}
    task["cancel_requested"] = True
    return {"cancelled": True, "status": "cancelling"}


@router.post("/preprocessing/mask-preview")
async def brain_mask_preview(body: dict):
    """Preview the brain mask brain extraction would apply — nothing is written.

    Body: ``{file_path, parameters}`` with the skull_stripping parameters
    (mask_type, bounds, ellipsoid, intensity_pct, dilate_voxels, erode_voxels).
    """
    from pipelines._base import StepNotApplicableError
    from preprocessing_meta.mask_preview import render_mask_preview

    raw_path = body.get("file_path") or ""
    if not raw_path:
        raise HTTPException(status_code=400, detail="file_path is required")
    file_path = _path_allowed(raw_path)
    if not file_path.exists():
        raise HTTPException(status_code=404, detail="File not found")
    try:
        return await asyncio.to_thread(render_mask_preview, str(file_path), body.get("parameters") or {})
    except StepNotApplicableError as e:
        raise HTTPException(status_code=400, detail=e.reason)
    except Exception as e:  # pragma: no cover - defensive
        logger.error("mask preview failed: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=f"Mask preview failed: {e}")


@router.get("/preprocessing/applicable")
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


@router.get("/preprocessing/status/{task_id}")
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
        "sidecars": task.get("sidecars", []),
    }


@router.get("/preprocessing/sidecars/{task_id}")
async def preprocessing_sidecars(task_id: str):
    """Phase 1a: list the extra artefacts a preprocessing run produced.

    Brain masks, bias fields, tissue probability maps, motion parameters and
    transform matrices — everything the overlay manager and the Denoising tab
    need, without re-walking the output folder.
    """
    task = tasks.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    files = [s for s in task.get("sidecars", []) if Path(s.get("path", "")).exists()]
    return {"files": files}


@router.get("/preprocessing/preview/{task_id}/{step_id}")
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


@router.post("/preprocessing/clear-cache")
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


@router.get("/preprocessing/quality")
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
