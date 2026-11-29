"""Reproducibility routes: the recorded session and its notebook/script renderings.
"""
from __future__ import annotations

import json

from fastapi import APIRouter, HTTPException
from fastapi.responses import Response, PlainTextResponse

from api.core import (
    record_ui,
    get_current_session,
    reset_session,
    _repro_codegen,
)

router = APIRouter()

# ===== Reproducibility / Session (WP2) =====

@router.post("/session/action")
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


@router.get("/session/current")
async def session_current():
    """Lightweight summary of the active session."""
    s = get_current_session()
    if s is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    return {
        "session_id": s.session_id,
        "started_at": s.started_at,
        "home": s.home,
        "action_count": len(s.actions),
        "data_op_count": int(s.data_op_count),
        "ui_count": int(s.ui_count),
    }


@router.get("/session/events")
async def session_events():
    """Raw JSON list of recorded actions (numpy already cast to native)."""
    s = get_current_session()
    if s is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    return [a.to_dict() for a in s.actions]


@router.get("/session/log.md")
async def session_log_md():
    """Rendered Markdown lab-notebook log."""
    s = get_current_session()
    if s is None or _repro_codegen is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    md = _repro_codegen.to_markdown(s)
    return PlainTextResponse(md, media_type="text/markdown")


@router.get("/session/notebook.ipynb")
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


@router.get("/session/script.py")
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


@router.get("/session/script.sh")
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


# ===== Block editing (P3-5) =====
#
# The Results Overview is editable on purpose (CLAUDE.md §4.5: "reorder/delete
# items — e.g. a plot done twice by mistake"). These routes mutate the ONE
# recorded session, so the feed, the .md, the .ipynb, the .py and the .sh can
# never disagree about what the report contains. Nothing is destroyed: a
# deleted block moves to ``removed_actions`` and every export states how many
# blocks were hidden and whether the order was changed by hand.

@router.delete("/session/events/{action_id}")
async def session_delete_event(action_id: str):
    """Hide one recorded block from the report."""
    s = get_current_session()
    if s is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    if not s.remove_action(action_id):
        raise HTTPException(status_code=404, detail="No such recorded action")
    return {"ok": True, "action_count": len(s.actions),
            "removed_count": len(s.removed_actions)}


@router.post("/session/events/{action_id}/restore")
async def session_restore_event(action_id: str):
    """Put a hidden block back at the end of the report."""
    s = get_current_session()
    if s is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    if not s.restore_action(action_id):
        raise HTTPException(status_code=404, detail="No such hidden action")
    return {"ok": True, "action_count": len(s.actions),
            "removed_count": len(s.removed_actions)}


@router.get("/session/events/removed")
async def session_removed_events():
    """The blocks the user hid — kept so the record is never falsified."""
    s = get_current_session()
    if s is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    return [a.to_dict() for a in s.removed_actions]


@router.post("/session/events/reorder")
async def session_reorder_events(body: dict):
    """Reorder the visible blocks. Body: { ids: [action_id, ...] }.

    ``ids`` must be a permutation of the visible blocks — a partial list is
    rejected rather than silently dropping steps.
    """
    s = get_current_session()
    if s is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    ids = body.get("ids")
    if not isinstance(ids, list):
        raise HTTPException(status_code=400, detail="ids must be a list of action ids")
    if not s.reorder([str(i) for i in ids]):
        raise HTTPException(
            status_code=400,
            detail=("The id list must contain every visible block exactly once "
                    f"({len(s.actions)} expected, {len(ids)} given)."),
        )
    return {"ok": True, "order": [a.id for a in s.actions]}


@router.post("/session/reset")
async def session_reset():
    """Archive the current session and start a fresh one."""
    s = reset_session()
    if s is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    return {"session_id": s.session_id, "started_at": s.started_at}


# ===== Results report (HTML) =====

@router.get("/session/report.html")
async def session_report_html(sections: str = "pipeline,record,code"):
    """The project's results report as one self-contained HTML file."""
    from reproducibility.report import to_html

    s = get_current_session()
    if s is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    want = {x for x in sections.split(",") if x}
    body = to_html(s, want or None)
    return Response(content=body, media_type="text/html",
                    headers={"Content-Disposition": 'attachment; filename="niarb-report.html"'})


@router.post("/session/report/write")
async def session_report_write(body: dict | None = None):
    """Write the report (and notebook, script, log) into the project folder now.

    Without an open project they go to ``<DATA_DIR>/exports/<date>/``.
    """
    import asyncio
    from datetime import datetime
    from pathlib import Path as _P

    from reproducibility import codegen
    from reproducibility.report import to_html
    from api.core import EXPORT_DIR, _register_output_root

    s = get_current_session()
    if s is None:
        raise HTTPException(status_code=503, detail="Session unavailable")
    want = {x for x in str((body or {}).get("sections") or "pipeline,record,code").split(",") if x}
    out = (_P(s.home) / "report") if s.home else (EXPORT_DIR / datetime.now().strftime("%Y-%m-%d_%H%M"))

    def _write():
        out.mkdir(parents=True, exist_ok=True)
        stamp = datetime.now().strftime("%Y-%m-%d")
        files = {
            "report": out / f"niarb-report-{stamp}.html",
            "notebook": out / "notebook.ipynb",
            "script": out / "script.py",
            "log": out / "log.md",
        }
        files["report"].write_text(to_html(s, want or None), encoding="utf-8")
        files["notebook"].write_text(json.dumps(codegen.to_notebook(s), indent=1,
                                                ensure_ascii=False), encoding="utf-8")
        files["script"].write_text(codegen.to_script(s), encoding="utf-8")
        files["log"].write_text(codegen.to_markdown(s), encoding="utf-8")
        return {k: {"path": str(v), "size": v.stat().st_size} for k, v in files.items()}

    files = await asyncio.to_thread(_write)
    _register_output_root(out)
    return {"folder": str(out), "files": files}
