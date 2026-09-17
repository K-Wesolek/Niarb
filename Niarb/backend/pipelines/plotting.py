"""
Analysis result plotting — generates publication-quality matplotlib charts.
Saves PNGs to a task-specific directory and returns URL paths for the frontend.
"""
import os
from pathlib import Path
import numpy as np
import logging

logger = logging.getLogger("neurovis.plotting")

# Dark theme colors matching the app UI
BG_COLOR = "#111827"
FACE_COLOR = "#1f2937"
TEXT_COLOR = "#e5e7eb"
GRID_COLOR = "#374151"
ACCENT = "#6366f1"
ACCENT2 = "#8b5cf6"
ACCENT3 = "#a855f7"
COLORS = ["#6366f1", "#8b5cf6", "#a855f7", "#ec4899", "#f59e0b",
          "#10b981", "#3b82f6", "#ef4444", "#14b8a6", "#f97316",
          "#84cc16", "#06b6d4", "#e879f9", "#fb923c", "#22d3ee"]

# Plot output directory — set by server.py before pipeline runs
_plot_dir: Path | None = None
_task_id: str = ""


def set_plot_context(plot_dir: Path, task_id: str):
    """Set the output directory and task ID for the current analysis."""
    global _plot_dir, _task_id
    _plot_dir = plot_dir
    _task_id = task_id
    plot_dir.mkdir(parents=True, exist_ok=True)


def _setup_matplotlib():
    """Configure matplotlib for non-interactive backend."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    plt.rcParams.update({
        "figure.facecolor": BG_COLOR,
        "axes.facecolor": FACE_COLOR,
        "axes.edgecolor": GRID_COLOR,
        "axes.labelcolor": TEXT_COLOR,
        "text.color": TEXT_COLOR,
        "xtick.color": TEXT_COLOR,
        "ytick.color": TEXT_COLOR,
        "grid.color": GRID_COLOR,
        "grid.alpha": 0.3,
        "font.size": 10,
    })
    return plt


def _save_fig(fig, name: str) -> str:
    """Save figure to PNG and return URL path. Falls back to base64 data URI."""
    import matplotlib.pyplot as plt
    if _plot_dir and _task_id:
        filepath = _plot_dir / f"{name}.png"
        fig.savefig(str(filepath), format="png", dpi=150, bbox_inches="tight",
                    facecolor=fig.get_facecolor(), edgecolor="none")
        plt.close(fig)
        return f"/plots/{_task_id}/{name}.png"
    else:
        # Fallback: base64 data URI (works but makes responses large)
        import io, base64
        buf = io.BytesIO()
        fig.savefig(buf, format="png", dpi=150, bbox_inches="tight",
                    facecolor=fig.get_facecolor(), edgecolor="none")
        buf.seek(0)
        encoded = base64.b64encode(buf.read()).decode("utf-8")
        plt.close(fig)
        return f"data:image/png;base64,{encoded}"


def plot_feature_importance(features: list[dict], top_n: int = 15, name: str = "feature_importance") -> str:
    """Generate horizontal bar chart of feature importances."""
    plt = _setup_matplotlib()
    sorted_f = sorted(features, key=lambda x: x["importance"], reverse=True)[:top_n]
    sorted_f.reverse()  # Bottom to top

    names = [f["region"] for f in sorted_f]
    values = [f["importance"] for f in sorted_f]

    fig, ax = plt.subplots(figsize=(6, max(3, len(names) * 0.35)))
    bars = ax.barh(range(len(names)), values, color=ACCENT, edgecolor="none", height=0.7)

    # Color gradient
    max_val = max(values) if values else 1
    for bar, val in zip(bars, values):
        ratio = val / max_val
        r, g, b = int(99 + 40 * ratio), int(102 - 30 * ratio), int(241)
        bar.set_color(f"#{r:02x}{g:02x}{b:02x}")

    ax.set_yticks(range(len(names)))
    ax.set_yticklabels(names, fontsize=8)
    ax.set_xlabel("Importance", fontsize=11)
    ax.set_title("Feature Importance (Top Regions)", fontsize=13, fontweight="bold", pad=10)
    ax.grid(True, axis="x", alpha=0.2)
    return _save_fig(fig, name)


def plot_connectivity_matrix(matrix: list[list], labels: list[str] | None = None, name: str = "connectivity_matrix") -> str:
    """Generate connectivity matrix heatmap."""
    plt = _setup_matplotlib()
    arr = np.array(matrix)
    n = arr.shape[0]

    fig, ax = plt.subplots(figsize=(7, 6))
    im = ax.imshow(arr, cmap="RdBu_r", aspect="auto", vmin=-1, vmax=1)

    if labels and n <= 30:
        ax.set_xticks(range(n))
        ax.set_yticks(range(n))
        ax.set_xticklabels(labels[:n], fontsize=6, rotation=45, ha="right")
        ax.set_yticklabels(labels[:n], fontsize=6)
    elif n > 30:
        ax.set_xlabel(f"Region index (n={n})", fontsize=10)
        ax.set_ylabel(f"Region index (n={n})", fontsize=10)

    ax.set_title("Functional Connectivity Matrix", fontsize=13, fontweight="bold", pad=10)
    cbar = fig.colorbar(im, ax=ax, shrink=0.8)
    cbar.set_label("Correlation", fontsize=10, color=TEXT_COLOR)
    cbar.ax.tick_params(colors=TEXT_COLOR)
    return _save_fig(fig, name)


def plot_hub_regions(regions: list[dict], top_n: int = 10, name: str = "hub_regions") -> str:
    """Generate hub regions bar chart from significantRegions data."""
    plt = _setup_matplotlib()
    sorted_r = sorted(regions, key=lambda x: x.get("effectSize", 0), reverse=True)[:top_n]
    sorted_r.reverse()

    names = [r.get("regionName", f"Region {r.get('regionId', '?')}") for r in sorted_r]
    values = [r.get("effectSize", 0) for r in sorted_r]

    fig, ax = plt.subplots(figsize=(6, max(3, len(names) * 0.35)))
    bars = ax.barh(range(len(names)), values, color=ACCENT2, edgecolor="none", height=0.7)

    max_val = max(values) if values else 1
    for bar, val in zip(bars, values):
        ratio = val / max_val if max_val > 0 else 0
        r = int(99 + 40 * ratio)
        g = int(102 - 30 * ratio)
        bar.set_color(f"#{r:02x}{g:02x}f1")

    ax.set_yticks(range(len(names)))
    ax.set_yticklabels(names, fontsize=8)
    ax.set_xlabel("Hub Score", fontsize=11)
    ax.set_title("Top Hub Regions", fontsize=13, fontweight="bold", pad=10)
    ax.grid(True, axis="x", alpha=0.2)
    return _save_fig(fig, name)


def plot_degree_distribution(matrix: list[list], threshold: float = 0.3, name: str = "degree_distribution") -> str:
    """Generate degree distribution histogram from connectivity matrix."""
    plt = _setup_matplotlib()
    arr = np.array(matrix)
    binary = (np.abs(arr) > threshold).astype(int)
    np.fill_diagonal(binary, 0)
    degrees = binary.sum(axis=1)

    fig, ax = plt.subplots(figsize=(5, 3.5))
    ax.hist(degrees, bins=max(5, int(np.sqrt(len(degrees)))),
            color=ACCENT, edgecolor=FACE_COLOR, alpha=0.85)
    ax.axvline(x=np.mean(degrees), color="#f59e0b", linewidth=2,
               linestyle="--", label=f"Mean: {np.mean(degrees):.1f}")
    ax.set_xlabel("Degree (# connections)", fontsize=11)
    ax.set_ylabel("Count", fontsize=11)
    ax.set_title("Degree Distribution", fontsize=13, fontweight="bold", pad=10)
    ax.legend(facecolor=FACE_COLOR, edgecolor=GRID_COLOR, fontsize=9)
    ax.grid(True, axis="y", alpha=0.2)
    return _save_fig(fig, name)


def generate_connectivity_plots(result: dict) -> dict[str, str]:
    """Generate plots for connectivity analysis results."""
    plots = {}
    try:
        if result.get("connectivityMatrix"):
            plots["connectivity_matrix"] = plot_connectivity_matrix(
                result["connectivityMatrix"], result.get("regionNames") or None)
            plots["degree_distribution"] = plot_degree_distribution(result["connectivityMatrix"])

        if result.get("significantRegions"):
            plots["hub_regions"] = plot_hub_regions(result["significantRegions"])

        if result.get("featureImportance"):
            p = plot_feature_importance(result["featureImportance"])
            if p:
                plots["feature_importance"] = p

    except Exception as e:
        logger.error(f"Connectivity plot generation failed: {e}", exc_info=True)
    return plots
