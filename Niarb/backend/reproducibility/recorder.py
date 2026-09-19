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

#: UI events that say where the user clicked, not what they did to the data or
#: which visualisation they built. They never enter the notebook.
NAVIGATION_KINDS = frozenset({
    "navigate", "page_navigate", "tab_switch", "view_mode", "panel_toggle",
    "sidebar_toggle", "scroll", "focus",
})


def is_navigation(kind) -> bool:
    k = str(kind or "").lower()
    return k in NAVIGATION_KINDS or k.endswith("_navigate")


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

    Navigation (``is_navigation``) is dropped: the notebook records choices
    that matter for reproducing data and visualisations, not tab clicks.

    Returns the created Action on success, or None when dropped or on any
    failure. Never raises.
    """
    try:
        if is_navigation(kind):
            return None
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
