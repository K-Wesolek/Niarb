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


def plot_confusion_matrix(cm: list[list], labels: list[str] | None = None, name: str = "confusion_matrix") -> str:
    """Generate confusion matrix heatmap."""
    plt = _setup_matplotlib()
    cm_arr = np.array(cm)
    n = cm_arr.shape[0]
    if labels is None:
        labels = [f"Class {i}" for i in range(n)]

    fig, ax = plt.subplots(figsize=(5, 4))
    im = ax.imshow(cm_arr, cmap="Blues", aspect="auto")

    # Annotate cells
    for i in range(n):
        for j in range(n):
            val = cm_arr[i, j]
            color = "white" if val > cm_arr.max() / 2 else TEXT_COLOR
            ax.text(j, i, str(int(val)), ha="center", va="center",
                    color=color, fontsize=12, fontweight="bold")

    ax.set_xticks(range(n))
    ax.set_yticks(range(n))
    ax.set_xticklabels(labels[:n], fontsize=9)
    ax.set_yticklabels(labels[:n], fontsize=9)
    ax.set_xlabel("Predicted", fontsize=11)
    ax.set_ylabel("True", fontsize=11)
    ax.set_title("Confusion Matrix", fontsize=13, fontweight="bold", pad=10)
    fig.colorbar(im, ax=ax, shrink=0.8)
    return _save_fig(fig, name)


def plot_roc_curve(fpr: list, tpr: list, auc_score: float, name: str = "roc_curve") -> str:
    """Generate ROC curve plot."""
    plt = _setup_matplotlib()
    fig, ax = plt.subplots(figsize=(5, 4))

    ax.plot(fpr, tpr, color=ACCENT, linewidth=2.5, label=f"ROC (AUC = {auc_score:.3f})")
    ax.plot([0, 1], [0, 1], color=GRID_COLOR, linestyle="--", linewidth=1, alpha=0.7)
    ax.fill_between(fpr, tpr, alpha=0.15, color=ACCENT)

    ax.set_xlim([0, 1])
    ax.set_ylim([0, 1.02])
    ax.set_xlabel("False Positive Rate", fontsize=11)
    ax.set_ylabel("True Positive Rate", fontsize=11)
    ax.set_title("ROC Curve", fontsize=13, fontweight="bold", pad=10)
    ax.legend(loc="lower right", fontsize=10, facecolor=FACE_COLOR, edgecolor=GRID_COLOR)
    ax.grid(True, alpha=0.2)
    return _save_fig(fig, name)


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


def plot_metrics_summary(metrics: dict, name: str = "metrics_summary") -> str:
    """Generate bar chart summary of classification metrics."""
    plt = _setup_matplotlib()
    display_metrics = {}
    label_map = {
        "accuracy": "Accuracy", "precision": "Precision", "recall": "Recall",
        "f1Score": "F1 Score", "aucRoc": "AUC-ROC",
    }
    for key, label in label_map.items():
        if key in metrics and metrics[key] is not None:
            display_metrics[label] = metrics[key]

    if not display_metrics:
        return ""

    fig, ax = plt.subplots(figsize=(5, 3.5))
    names = list(display_metrics.keys())
    vals = list(display_metrics.values())

    bars = ax.bar(range(len(names)), vals, color=COLORS[:len(names)],
                  edgecolor="none", width=0.6)

    for bar, val in zip(bars, vals):
        ax.text(bar.get_x() + bar.get_width() / 2, bar.get_height() + 0.02,
                f"{val:.3f}", ha="center", va="bottom", fontsize=10,
                fontweight="bold", color=TEXT_COLOR)

    ax.set_xticks(range(len(names)))
    ax.set_xticklabels(names, fontsize=9)
    ax.set_ylim(0, 1.15)
    ax.set_ylabel("Score", fontsize=11)
    ax.set_title("Classification Performance", fontsize=13, fontweight="bold", pad=10)
    ax.grid(True, axis="y", alpha=0.2)
    return _save_fig(fig, name)


def plot_cross_validation(cv_scores: list[float], metric_name: str = "Accuracy", name: str = "cross_validation") -> str:
    """Generate cross-validation scores plot with mean/std."""
    plt = _setup_matplotlib()
    fig, ax = plt.subplots(figsize=(5, 3.5))

    folds = range(1, len(cv_scores) + 1)
    ax.bar(folds, cv_scores, color=ACCENT, edgecolor="none", width=0.5, alpha=0.8)

    mean = np.mean(cv_scores)
    std = np.std(cv_scores)
    ax.axhline(y=mean, color="#f59e0b", linewidth=2, linestyle="--",
               label=f"Mean: {mean:.3f} ± {std:.3f}")
    ax.fill_between([0.5, len(cv_scores) + 0.5], mean - std, mean + std,
                    alpha=0.1, color="#f59e0b")

    ax.set_xticks(list(folds))
    ax.set_xticklabels([f"Fold {i}" for i in folds], fontsize=9)
    ax.set_ylabel(metric_name, fontsize=11)
    ax.set_title(f"Cross-Validation {metric_name}", fontsize=13, fontweight="bold", pad=10)
    ax.legend(facecolor=FACE_COLOR, edgecolor=GRID_COLOR, fontsize=9)
    ax.grid(True, axis="y", alpha=0.2)
    return _save_fig(fig, name)


def plot_cluster_distribution(labels: list[int], name: str = "cluster_distribution") -> str:
    """Generate cluster distribution bar chart."""
    plt = _setup_matplotlib()
    labels_arr = np.array(labels)
    unique, counts = np.unique(labels_arr, return_counts=True)

    fig, ax = plt.subplots(figsize=(5, 3.5))
    ax.bar(range(len(unique)), counts, color=COLORS[:len(unique)],
           edgecolor="none", width=0.6)

    for i, (u, c) in enumerate(zip(unique, counts)):
        ax.text(i, c + 0.3, str(c), ha="center", va="bottom",
                fontsize=10, fontweight="bold", color=TEXT_COLOR)

    ax.set_xticks(range(len(unique)))
    ax.set_xticklabels([f"Cluster {u}" for u in unique], fontsize=9)
    ax.set_ylabel("Number of Samples", fontsize=11)
    ax.set_title("Cluster Distribution", fontsize=13, fontweight="bold", pad=10)
    ax.grid(True, axis="y", alpha=0.2)
    return _save_fig(fig, name)


def plot_scatter_2d(data: list[list], labels: list[int] | None = None,
                    title: str = "2D Projection", axis_prefix: str = "Dim",
                    name: str = "scatter_2d") -> str:
    """Generate 2D scatter plot for dimensionality reduction or clustering."""
    plt = _setup_matplotlib()
    arr = np.array(data)
    if arr.shape[1] < 2:
        return ""

    fig, ax = plt.subplots(figsize=(5.5, 4.5))

    if labels is not None:
        unique_labels = sorted(set(labels))
        for i, label in enumerate(unique_labels):
            mask = np.array(labels) == label
            ax.scatter(arr[mask, 0], arr[mask, 1],
                      c=COLORS[i % len(COLORS)], s=60, alpha=0.8,
                      edgecolors="white", linewidths=0.5,
                      label=f"Group {label}", zorder=3)
        ax.legend(facecolor=FACE_COLOR, edgecolor=GRID_COLOR, fontsize=9)
    else:
        ax.scatter(arr[:, 0], arr[:, 1], c=ACCENT, s=60, alpha=0.8,
                  edgecolors="white", linewidths=0.5, zorder=3)
        # Label each point
        for i in range(min(len(arr), 30)):
            ax.annotate(f"S{i+1}", (arr[i, 0], arr[i, 1]),
                       fontsize=7, color=TEXT_COLOR, alpha=0.7,
                       textcoords="offset points", xytext=(5, 5))

    ax.set_xlabel(f"{axis_prefix} 1", fontsize=11)
    ax.set_ylabel(f"{axis_prefix} 2", fontsize=11)
    ax.set_title(title, fontsize=13, fontweight="bold", pad=10)
    ax.grid(True, alpha=0.2)
    return _save_fig(fig, name)


def plot_explained_variance(ratios: list[float], name: str = "explained_variance") -> str:
    """Generate explained variance ratio plot (PCA)."""
    plt = _setup_matplotlib()
    fig, ax = plt.subplots(figsize=(5, 3.5))

    n = len(ratios)
    cumulative = np.cumsum(ratios)

    ax.bar(range(1, n + 1), ratios, color=ACCENT, edgecolor="none",
           width=0.5, alpha=0.8, label="Individual")
    ax.plot(range(1, n + 1), cumulative, color="#f59e0b", marker="o",
            linewidth=2, markersize=6, label="Cumulative")

    ax.set_xticks(range(1, n + 1))
    ax.set_xticklabels([f"PC{i}" for i in range(1, n + 1)], fontsize=9)
    ax.set_ylabel("Explained Variance Ratio", fontsize=11)
    ax.set_title("Explained Variance", fontsize=13, fontweight="bold", pad=10)
    ax.set_ylim(0, 1.1)
    ax.legend(facecolor=FACE_COLOR, edgecolor=GRID_COLOR, fontsize=9)
    ax.grid(True, axis="y", alpha=0.2)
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


def generate_classification_plots(result: dict) -> dict[str, str]:
    """Generate all relevant plots for a classification result."""
    plots = {}
    try:
        if result.get("metrics"):
            p = plot_metrics_summary(result["metrics"])
            if p:
                plots["metrics_summary"] = p

        if result.get("confusionMatrix"):
            plots["confusion_matrix"] = plot_confusion_matrix(result["confusionMatrix"])

        if result.get("rocCurve") and result.get("metrics", {}).get("aucRoc"):
            rc = result["rocCurve"]
            plots["roc_curve"] = plot_roc_curve(rc["fpr"], rc["tpr"], result["metrics"]["aucRoc"])

        if result.get("featureImportance"):
            p = plot_feature_importance(result["featureImportance"])
            if p:
                plots["feature_importance"] = p

        if result.get("cvScores"):
            p = plot_cross_validation(result["cvScores"])
            if p:
                plots["cross_validation"] = p

    except Exception as e:
        logger.error(f"Classification plot generation failed: {e}", exc_info=True)
    return plots


def generate_clustering_plots(result: dict) -> dict[str, str]:
    """Generate all relevant plots for a clustering result."""
    plots = {}
    try:
        if result.get("clusterLabels"):
            plots["cluster_distribution"] = plot_cluster_distribution(result["clusterLabels"])

        if result.get("reducedDimensions"):
            plots["scatter_2d"] = plot_scatter_2d(
                result["reducedDimensions"],
                labels=result.get("clusterLabels"),
                title="Cluster Visualization (PCA)",
                axis_prefix="PC",
            )
    except Exception as e:
        logger.error(f"Clustering plot generation failed: {e}", exc_info=True)
    return plots


def generate_dimensionality_plots(result: dict, algorithm: str) -> dict[str, str]:
    """Generate plots for dimensionality reduction results."""
    plots = {}
    try:
        if result.get("reducedDimensions"):
            title_map = {"pca": "PCA Projection", "ica": "ICA Components", "tsne": "t-SNE Embedding"}
            prefix_map = {"pca": "PC", "ica": "IC", "tsne": "t-SNE"}
            plots["scatter_2d"] = plot_scatter_2d(
                result["reducedDimensions"],
                title=title_map.get(algorithm, "2D Projection"),
                axis_prefix=prefix_map.get(algorithm, "Dim"),
            )

        if result.get("explainedVarianceRatio"):
            plots["explained_variance"] = plot_explained_variance(result["explainedVarianceRatio"])

        if result.get("featureImportance"):
            p = plot_feature_importance(result["featureImportance"])
            if p:
                plots["feature_importance"] = p

    except Exception as e:
        logger.error(f"Dimensionality plot generation failed: {e}", exc_info=True)
    return plots


def generate_connectivity_plots(result: dict) -> dict[str, str]:
    """Generate plots for connectivity analysis results."""
    plots = {}
    try:
        if result.get("connectivityMatrix"):
            plots["connectivity_matrix"] = plot_connectivity_matrix(result["connectivityMatrix"])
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
