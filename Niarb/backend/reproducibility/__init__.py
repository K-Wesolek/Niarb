"""
Niarb reproducibility package.

Auto-records every meaningful backend operation into an ordered session and
generates a clean Markdown lab-notebook log, a runnable Jupyter notebook, a
standalone Python script (+ a thin .sh runner) that faithfully reproduce the
data operations using standard libraries (nibabel/scipy/nilearn/sklearn).
"""
from .session import (
    Action,
    Session,
    get_current_session,
    reset_session,
    sessions_dir,
)
from .recorder import record_data_op, record_ui

__all__ = [
    "Action",
    "Session",
    "get_current_session",
    "reset_session",
    "sessions_dir",
    "record_data_op",
    "record_ui",
]
