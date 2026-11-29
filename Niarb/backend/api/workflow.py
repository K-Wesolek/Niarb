"""Wizard pipeline routes (docs/wizard/WIZARD-UX-SPEC.md §10).

    POST /workflow/init            set up a working folder (input/ + output/)
    GET  /workflow/state           the derived pipeline view
    POST /workflow/params          save a step's settings (no run)
    POST /workflow/run             run one step (returns task_id)
    GET  /workflow/task/{task_id}  progress of a run
    POST /workflow/skip            skip a step with a reason (recorded)
    POST /workflow/attest          the user's visual check (recorded)
    POST /workflow/acknowledge     continue past a warn/fail with a reason (recorded)
    POST /workflow/fallback        choose an explicit fallback for a blocked step
    POST /workflow/detect-preview  D3: what the scrubbing thresholds would flag
    GET  /workflow/image           a PNG from the working folder
    GET  /workflow/recent          recently used working folders
"""
from __future__ import annotations

import asyncio
import json
import uuid
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from api.core import (
    DATA_DIR,
    PLOTS_DIR,
    _analysis_semaphore,
    _path_allowed,
    _register_output_root,
    check_project_folder,
    logger,
    tasks,
)
from workflow import manifest as MF
from workflow import runner as RUN
from workflow.graph import BY_ID, DEFAULT_PARAMS

router = APIRouter()

_RECENT = DATA_DIR / "recent_pipelines.json"


def _remember(work_dir: str) -> None:
    try:
        items = json.loads(_RECENT.read_text()) if _RECENT.exists() else []
    except Exception:
        items = []
    items = [work_dir] + [w for w in items if w != work_dir]
    _RECENT.write_text(json.dumps(items[:8]))


def _open(work_dir: str) -> dict:
    if not work_dir:
        raise HTTPException(400, "work_dir is required")
    wd = str(Path(work_dir).expanduser().resolve())
    try:
        m = MF.load(wd)
    except FileNotFoundError:
        raise HTTPException(404, f"No Niarb pipeline in {wd}")
    _register_output_root(Path(wd))
    _bind_session(wd)
    return m


def _bind_session(wd: str) -> None:
    """The open project owns the notebook (one session per working folder)."""
    try:
        from reproducibility.session import open_project_session

        open_project_session(wd)
    except Exception as exc:  # pragma: no cover - recording must not break the wizard
        logger.error("Could not open the project's session: %s", exc)


def _step(sid: str) -> dict:
    if sid not in BY_ID:
        raise HTTPException(400, f"Unknown wizard step '{sid}'")
    return BY_ID[sid]


@router.post("/workflow/init")
async def workflow_init(body: dict):
    work_dir = str(body.get("work_dir") or "").strip()
    if not work_dir:
        raise HTTPException(400, "Choose a working folder first.")
    t1, bold = body.get("t1_path") or None, body.get("bold_path") or None
    if not t1 and not bold:
        raise HTTPException(400, "Assign at least a T1 or a BOLD run.")
    for p in (t1, bold):
        if p:
            _path_allowed(p)
            if not Path(p).exists():
                raise HTTPException(404, f"File not found: {p}")
    wd = check_project_folder(Path(work_dir))
    m = await asyncio.to_thread(MF.create, wd, t1=t1, bold=bold,
                                subject=str(body.get("subject") or ""))
    _register_output_root(wd)
    _bind_session(str(wd))
    _remember(str(wd))
    RUN.record_event(
        "pipeline_setup", "Pipeline set up",
        f"Working folder {wd}. Originals copied (read-only) into input/: "
        + ", ".join(f"{k} = {Path(v['path']).name} (sha256 {str(v['sha256'])[:12]}…)"
                    for k, v in m.get("originals", {}).items())
        + ". Outputs go to output/anat and output/func.",
        {"work_dir": str(wd), "originals": m.get("originals", {}),
         "software": m.get("software", {})})
    return MF.view(m)


@router.get("/workflow/state")
async def workflow_state(work_dir: str):
    return MF.view(_open(work_dir))


@router.get("/workflow/recent")
async def workflow_recent():
    try:
        items = json.loads(_RECENT.read_text()) if _RECENT.exists() else []
    except Exception:
        items = []
    out = []
    for w in items:
        f = Path(w) / MF.MANIFEST_NAME
        if not f.exists():
            continue
        try:
            m = json.loads(f.read_text())
            v = MF.view(m)
            out.append({"work_dir": w, "name": Path(w).name, "subject": m.get("subject", ""),
                        "created": m.get("created"), "modified": f.stat().st_mtime,
                        "progress": v["progress"], "summary": v["summary"],
                        "has_t1": "t1" in m.get("artifacts", {}),
                        "has_bold": "bold" in m.get("artifacts", {})})
        except Exception:
            continue
    return {"recent": [o["work_dir"] for o in out], "projects": out}


@router.post("/workflow/close")
async def workflow_close():
    """Close the open project. Its notebook stays in its folder."""
    from reproducibility.session import detach_session

    detach_session()
    return {"ok": True}


@router.post("/workflow/open")
async def workflow_open(body: dict):
    """Open an existing project folder (one that has niarb_pipeline.json)."""
    wd = str(body.get("work_dir") or "").strip()
    m = _open(wd)
    _remember(m["work_dir"])
    return MF.view(m)


@router.post("/workflow/params")
async def workflow_params(body: dict):
    m = _open(body.get("work_dir", ""))
    sid = str(body.get("step") or "")
    _step(sid)
    m.setdefault("params", {})[sid] = dict(body.get("params") or {})
    MF.save(m["work_dir"], m)
    return MF.view(m)


@router.post("/workflow/fallback")
async def workflow_fallback(body: dict):
    m = _open(body.get("work_dir", ""))
    sid = str(body.get("step") or "")
    _step(sid)
    fb = body.get("fallback")
    m.setdefault("fallbacks", {})
    if fb:
        m["fallbacks"][sid] = str(fb)
    else:
        m["fallbacks"].pop(sid, None)
    MF.save(m["work_dir"], m)
    RUN.record_event("pipeline_fallback", f"{sid.upper()} · fallback chosen",
                     f"{BY_ID[sid]['title']}: fallback '{fb}' chosen by the user.",
                     {"step": sid, "fallback": fb})
    return MF.view(m)


@router.post("/workflow/run")
async def workflow_run(body: dict):
    m = _open(body.get("work_dir", ""))
    sid = str(body.get("step") or "")
    step = _step(sid)
    if (m.get("running") or {}).get("step"):
        running = m["running"]
        t = tasks.get(running.get("task_id") or "")
        if t and t.get("status") == "running":
            raise HTTPException(409, f"Another step is running ({running['step'].upper()}).")
    params = body.get("params")
    if params is not None:
        m.setdefault("params", {})[sid] = dict(params)
    r = RUN.resolve(m, sid, params=params, input_override=body.get("input_path"),
                    fallback=body.get("fallback"))
    if r["blocked"]:
        raise HTTPException(422, {"error": "blocked", "missing": r["blocked"]})
    if body.get("input_path"):
        _path_allowed(body["input_path"])
    task_id = str(uuid.uuid4())
    tasks[task_id] = {"type": "workflow", "status": "running", "progress": 0.0,
                      "message": "Queued…", "step": sid, "work_dir": m["work_dir"]}
    m["running"] = {"step": sid, "task_id": task_id, "started": MF.now()}
    MF.save(m["work_dir"], m)
    asyncio.create_task(_run(task_id, m["work_dir"], sid, params, body.get("input_path"),
                             body.get("fallback")))
    return {"task_id": task_id}


async def _run(task_id, work_dir, sid, params, input_override, fallback):
    task = tasks[task_id]
    async with _analysis_semaphore:
        try:
            record = await asyncio.to_thread(
                RUN.execute, work_dir, sid, task=task, task_id=task_id, params=params,
                input_override=input_override, fallback=fallback, plots_root=PLOTS_DIR)
            task.update(status="completed", progress=1.0, message="Done", record=record)
        except Exception as exc:
            logger.error("Wizard step %s failed: %s", sid, exc, exc_info=True)
            reason = getattr(exc, "reason", None) or str(exc)
            skipped = exc.__class__.__name__ == "StepNotApplicableError"
            try:
                m = MF.load(work_dir)
                m["running"] = None
                m.setdefault("steps", {})[sid] = {
                    "step_id": sid, "status": "skipped" if skipped else "failed",
                    "error": reason, "finished": MF.now(),
                    **({"skip": {"reason_code": "not_applicable", "text": reason}} if skipped else {}),
                }
                MF.save(work_dir, m)
            except Exception:  # pragma: no cover
                pass
            RUN.record_event("pipeline_step_" + ("skipped" if skipped else "failed"),
                             f"{sid.upper()} · {BY_ID[sid]['title']} — "
                             + ("not run" if skipped else "failed"),
                             reason, {"step": sid})
            task.update(status="failed", progress=1.0, message=reason, error=reason,
                        skipped=skipped)


@router.get("/workflow/task/{task_id}")
async def workflow_task(task_id: str):
    t = tasks.get(task_id)
    if not t:
        raise HTTPException(404, "Unknown task — the engine may have restarted.")
    return {k: v for k, v in t.items() if k != "record"} | {
        "has_record": "record" in t}


@router.post("/workflow/skip")
async def workflow_skip(body: dict):
    m = _open(body.get("work_dir", ""))
    sid = str(body.get("step") or "")
    step = _step(sid)
    text = str(body.get("text") or "").strip()
    code = str(body.get("reason_code") or "other")
    if not text:
        raise HTTPException(400, "Say why this step is skipped — it goes into your notebook.")
    m.setdefault("steps", {})[sid] = {"step_id": sid, "status": "skipped",
                                      "skip": {"reason_code": code, "text": text},
                                      "finished": MF.now()}
    MF.save(m["work_dir"], m)
    RUN.record_event("pipeline_skip", f"{sid.upper()} · {step['title']} — skipped",
                     f"Skipped by the user ({code}): {text}", {"step": sid, "reason_code": code})
    return MF.view(m)


@router.post("/workflow/attest")
async def workflow_attest(body: dict):
    m = _open(body.get("work_dir", ""))
    sid = str(body.get("step") or "")
    step = _step(sid)
    rec = (m.get("steps") or {}).get(sid)
    if not rec or rec.get("status") != "done":
        raise HTTPException(400, "Run the step before confirming its visual check.")
    answer = str(body.get("answer") or "")
    if answer not in ("match", "mismatch"):
        raise HTTPException(400, "answer must be 'match' or 'mismatch'")
    rec["attestation"] = {"by": "user", "answer": answer, "note": body.get("note", ""),
                          "at": MF.now()}
    MF.save(m["work_dir"], m)
    RUN.record_event("pipeline_attest", f"{sid.upper()} · visual check",
                     f"{step['title']}: the user looked at the overlay and judged it "
                     + ("a match." if answer == "match" else "NOT a match.")
                     + (f" Note: {body.get('note')}" if body.get("note") else ""),
                     {"step": sid, "answer": answer, "run_id": rec.get("run_id")})
    return MF.view(m)


@router.post("/workflow/acknowledge")
async def workflow_acknowledge(body: dict):
    m = _open(body.get("work_dir", ""))
    sid = str(body.get("step") or "")
    step = _step(sid)
    rec = (m.get("steps") or {}).get(sid)
    if not rec:
        raise HTTPException(400, "Nothing to acknowledge yet.")
    reason = str(body.get("reason") or "").strip()
    rec["acknowledged"] = {"reason": reason, "at": MF.now(), "verdict": rec.get("verdict")}
    MF.save(m["work_dir"], m)
    RUN.record_event("pipeline_override", f"{sid.upper()} · continued despite {rec.get('verdict')}",
                     f"{step['title']}: the user continued past a '{rec.get('verdict')}' verdict."
                     + (f" Reason: {reason}" if reason else ""),
                     {"step": sid, "verdict": rec.get("verdict"), "reason": reason})
    return MF.view(m)


@router.post("/workflow/detect-preview")
async def workflow_detect_preview(body: dict):
    m = _open(body.get("work_dir", ""))
    # Outliers are judged on the run that ENTERED denoising (unfiltered), the
    # same data scrubbing computes from.
    inp, _art, _off = MF.resolve_input(m, "d1", body.get("input_path"))
    if not inp:
        raise HTTPException(422, "No functional run to scrub yet.")
    try:
        return await asyncio.to_thread(RUN.detect_preview, inp, MF.artifact_path(m, "motion_tsv"),
                                       body.get("outliers") or {})
    except ValueError as exc:
        raise HTTPException(422, str(exc))


@router.get("/workflow/image")
async def workflow_image(path: str):
    p = _path_allowed(path)
    if p.suffix.lower() != ".png" or not p.exists():
        raise HTTPException(404, "Image not found")
    return FileResponse(str(p), media_type="image/png")


@router.get("/workflow/defaults")
async def workflow_defaults():
    from qc.thresholds import public_table

    return {"params": DEFAULT_PARAMS, "thresholds": public_table()}
