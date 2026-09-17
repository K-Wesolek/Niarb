"""Quality-check routes (SPEC-QC §6).

Additive: nothing here changes an existing response shape. The QC *execution*
lives in ``api/preprocessing.py`` (right after a step wrote its output); these
routes only describe what is checkable and hand back what was produced.
"""
from __future__ import annotations

from fastapi import APIRouter, HTTPException

from api.core import tasks, _STEP_SPECS

router = APIRouter()


def _public(result: dict) -> dict:
    """Strip the internal keys (absolute PNG paths) from a QCResult."""
    return {k: v for k, v in result.items() if not k.startswith("_")}


@router.get("/qc/applicable")
async def qc_applicable(step: str | None = None):
    """Which steps have a genuinely meaningful quality check.

    With ``?step=<id>``: ``{step, has_qc, title, what_it_checks, plots}`` or
    ``{step, has_qc: false, reason}``. Without it: one entry per known step, so
    the UI can render every checkbox from a single call.
    """
    from qc import qc_meta

    if step:
        return qc_meta(step)
    return {"steps": [qc_meta(step_id) for step_id in _STEP_SPECS]}


@router.get("/preprocessing/qc/{task_id}/{step_id}")
async def preprocessing_qc(task_id: str, step_id: str):
    """The QCResult for one executed step (404 when no QC was requested/possible)."""
    task = tasks.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    results = task.get("qc", {})
    result = results.get(step_id)
    if result is None:
        # Tolerate the batch-mode "step [file.nii]" key form too.
        for key, value in results.items():
            if key == step_id or key.split(" [")[0] == step_id:
                result = value
                break
    if result is None:
        raise HTTPException(
            status_code=404,
            detail="No quality check for this step (not requested, or not possible)",
        )
    return _public(result)
