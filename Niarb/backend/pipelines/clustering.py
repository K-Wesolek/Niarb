"""
Clustering pipelines: K-Means, Hierarchical Clustering
"""
import logging
from typing import Optional

import numpy as np
import nibabel as nib
from sklearn.preprocessing import StandardScaler
from sklearn.metrics import silhouette_score

logger = logging.getLogger("neurovis.clustering")


def run_clustering(
    algorithm: str,
    parameters: dict,
    dataset_files: list[str],
) -> dict:
    """Run clustering analysis."""
    logger.info(f"Running {algorithm} clustering on {len(dataset_files)} files")

    from scipy.ndimage import zoom

    MAX_FEATURES = 5000

    # Load data
    X = []
    for path in dataset_files:
        try:
            img = nib.load(path)
            data = img.get_fdata()
            if data.ndim == 4:
                vol3d = data.mean(axis=3)
            else:
                vol3d = data

            # Downsample to manageable size
            total = vol3d.size
            if total > MAX_FEATURES:
                factor = (MAX_FEATURES / total) ** (1.0 / 3.0)
                vol3d = zoom(vol3d, factor, order=1)

            X.append(vol3d.flatten())
        except Exception as e:
            logger.warning(f"Failed to load {path}: {e}")

    if len(X) == 0:
        raise ValueError("No data could be loaded. Check that files are valid NIfTI format.")

    if len(X) < 2:
        raise ValueError(
            f"Clustering requires at least 2 files, but only {len(X)} loaded. "
            "Please upload more files from the Upload page."
        )

    # Ensure same feature length
    min_len = min(len(x) for x in X)
    X = [x[:min_len] for x in X]

    X = np.array(X)
    scaler = StandardScaler()
    X_scaled = scaler.fit_transform(X)
    X_scaled = np.nan_to_num(X_scaled, nan=0.0, posinf=0.0, neginf=0.0)

    n_clusters = int(parameters.get("n_clusters", 3))
    n_clusters = max(2, min(n_clusters, len(X) - 1))

    if algorithm == "kmeans":
        from sklearn.cluster import KMeans

        model = KMeans(n_clusters=n_clusters, random_state=42, n_init=10)
        labels = model.fit_predict(X_scaled)
        inertia = model.inertia_

    elif algorithm == "hierarchical":
        from sklearn.cluster import AgglomerativeClustering

        linkage = parameters.get("linkage", "ward")
        model = AgglomerativeClustering(n_clusters=n_clusters, linkage=linkage)
        labels = model.fit_predict(X_scaled)
        inertia = None

    else:
        raise ValueError(f"Unknown clustering algorithm: {algorithm}")

    # Metrics
    sil_score = silhouette_score(X_scaled, labels) if len(np.unique(labels)) > 1 else 0

    # Cluster sizes
    unique, counts = np.unique(labels, return_counts=True)
    cluster_sizes = {f"Cluster {k}": int(v) for k, v in zip(unique, counts)}

    summary = (
        f"{algorithm.replace('_', ' ').title()} found {n_clusters} clusters "
        f"with a silhouette score of {sil_score:.3f}. "
    )
    if sil_score > 0.5:
        summary += "The clusters are well-separated, suggesting distinct brain patterns."
    elif sil_score > 0.25:
        summary += "The clusters show moderate separation."
    else:
        summary += "The clusters have weak separation. The data may not have clear groupings, or try different number of clusters."

    # PCA for 2D visualization
    reduced_2d = []
    try:
        from sklearn.decomposition import PCA
        pca = PCA(n_components=min(2, X_scaled.shape[1]))
        reduced_2d = pca.fit_transform(X_scaled).tolist()
    except Exception:
        pass

    result = {
        "metrics": {
            "silhouetteScore": sil_score,
        },
        "clusterLabels": labels.tolist(),
        "reducedDimensions": reduced_2d,
        "summary": summary,
    }

    # Generate plots
    try:
        from pipelines.plotting import generate_clustering_plots
        result["plots"] = generate_clustering_plots(result)
    except Exception as e:
        logger.warning(f"Clustering plot generation failed: {e}")

    return result
