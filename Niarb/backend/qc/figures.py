"""
Figure plumbing for the quality checks (SPEC-QC §3).

One saver, one theme, one naming convention. The dark palette and the Agg
setup are reused from ``pipelines.plotting`` so QC figures look like every
other chart in the app; QC saves at dpi 110 (analysis charts stay at 150) so
the notebook can embed a whole panel of them without bloating the page.

Files are written as ``<PLOTS_DIR>/<task_id>/qc_<step_id>_<plot_name>.png``
and served by the EXISTING route ``GET /plots/{task_id}/{filename}``
(``backend/api/analysis.py``).
"""
from __future__ import annotations

import math
from pathlib import Path

import numpy as np

from pipelines.plotting import (  # noqa: F401  (re-exported palette)
    ACCENT,
    ACCENT2,
    ACCENT3,
    BG_COLOR,
    COLORS,
    FACE_COLOR,
    GRID_COLOR,
    TEXT_COLOR,
    _setup_matplotlib,
)

__all__ = [
    "QC_DPI",
    "MAX_TRACE_POINTS",
    "set_qc_context",
    "qc_context",
    "plot_path",
    "plot_url",
    "new_fig",
    "save_fig",
    "decimation_step",
    "window",
    "orient",
]

#: QC images are embedded in the notebook, so they are saved smaller than the
#: analysis charts (which stay at dpi 150 in ``pipelines.plotting``).
QC_DPI = 110

#: Any per-volume trace longer than this is decimated, and the caption says so.
MAX_TRACE_POINTS = 1200

_ctx: dict = {"dir": None, "task_id": ""}


def set_qc_context(plot_dir, task_id: str) -> Path:
    """Point the savers at ``<PLOTS_DIR>/<task_id>``. Returns the directory."""
    p = Path(plot_dir)
    p.mkdir(parents=True, exist_ok=True)
    _ctx["dir"] = p
    _ctx["task_id"] = str(task_id)
    return p


def qc_context() -> tuple[Path | None, str]:
    return _ctx["dir"], _ctx["task_id"]


def plot_path(step_id: str, name: str) -> Path:
    directory = _ctx["dir"]
    if directory is None:
        raise RuntimeError("QC plot context not set — call set_qc_context() first.")
    return Path(directory) / f"qc_{step_id}_{name}.png"


def plot_url(step_id: str, name: str) -> str:
    return f"/plots/{_ctx['task_id']}/qc_{step_id}_{name}.png"


def new_fig(width: float = 9.0, height: float = 6.0):
    """A dark-theme matplotlib figure. Returns ``(plt, fig)``."""
    plt = _setup_matplotlib()
    fig = plt.figure(figsize=(width, height), dpi=QC_DPI, facecolor=BG_COLOR)
    return plt, fig


def save_fig(fig, step_id: str, name: str, title: str, caption: str) -> dict:
    """Write the figure and return the SPEC-QC §2 plot descriptor."""
    import matplotlib.pyplot as plt

    path = plot_path(step_id, name)
    fig.savefig(str(path), format="png", dpi=QC_DPI,
                facecolor=BG_COLOR, edgecolor="none")
    plt.close(fig)
    w, h = fig.get_size_inches()
    return {
        "name": name,
        "title": title,
        "url": plot_url(step_id, name),
        "caption": caption,
        "width": int(round(float(w) * QC_DPI)),
        "height": int(round(float(h) * QC_DPI)),
        "path": str(path),
        "size_bytes": int(path.stat().st_size) if path.exists() else 0,
    }


def decimation_step(n_points: int) -> int:
    """1 when the trace fits, else the stride that brings it under the cap."""
    n = int(n_points)
    if n <= MAX_TRACE_POINTS:
        return 1
    return int(math.ceil(n / MAX_TRACE_POINTS))


def window(values: np.ndarray, lo_pct: float = 1.0, hi_pct: float = 99.0):
    """Robust display window; falls back to min/max on degenerate data."""
    arr = np.asarray(values, dtype=np.float64)
    finite = arr[np.isfinite(arr)]
    if finite.size == 0:
        return 0.0, 1.0
    lo = float(np.percentile(finite, lo_pct))
    hi = float(np.percentile(finite, hi_pct))
    if hi <= lo:
        lo, hi = float(finite.min()), float(finite.max())
    if hi <= lo:
        hi = lo + 1.0
    return lo, hi


def orient(slice_2d: np.ndarray) -> np.ndarray:
    """Rotate a voxel-space slice into a natural viewing orientation."""
    return np.rot90(np.asarray(slice_2d, dtype=np.float64))
