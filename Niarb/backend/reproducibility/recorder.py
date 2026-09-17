"""
Recorder helpers.

These wrappers append actions to the current session. They MUST NEVER raise
into the caller — recording is a side effect and must not break a real
operation. Every public function is fully wrapped in try/except and only
logs on failure.
"""
from __future__ import annotations

import logging
from typing import Optional

logger = logging.getLogger("neurovis.reproducibility.recorder")


def record_data_op(
    kind: str,
    label: str,
    params: Optional[dict] = None,
    inputs: Optional[list] = None,
    outputs: Optional[list] = None,
    metrics: Optional[dict] = None,
    why: Optional[str] = None,
    status: str = "ok",
    outputs_rich: Optional[list] = None,
    code: Optional[str] = None,
):
    """Record a data operation (gets faithful reproduction code generated).

    ``outputs_rich`` are the REAL results to print in the notebook (figures,
    measured-value tables, printed lines — see reproducibility/outputs.py) and
    ``code`` is the exact library call that produced them (see
    reproducibility/snippets.py).

    Returns the created Action on success, or None on any failure. Never
    raises.
    """
    try:
        from .session import get_current_session

        session = get_current_session()
        return session.append(
            kind=str(kind),
            category="data_op",
            label=str(label),
            params=params or {},
            inputs=inputs or [],
            outputs=outputs or [],
            metrics=metrics or {},
            why=why,
            status=status,
            outputs_rich=outputs_rich or [],
            code=code or "",
        )
    except Exception as e:  # pragma: no cover - defensive
        logger.error("record_data_op failed (ignored): %s", e, exc_info=True)
        return None


def record_ui(
    kind: str,
    label: str,
    params: Optional[dict] = None,
    why: Optional[str] = None,
):
    """Record a UI-only action (Markdown narrative only, never code).

    Returns the created Action on success, or None on any failure. Never
    raises.
    """
    try:
        from .session import get_current_session

        session = get_current_session()
        return session.append(
            kind=str(kind),
            category="ui",
            label=str(label),
            params=params or {},
            why=why,
        )
    except Exception as e:  # pragma: no cover - defensive
        logger.error("record_ui failed (ignored): %s", e, exc_info=True)
        return None
