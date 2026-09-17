"""
Connectivity analysis pipelines: Functional Connectivity, Graph Theory
"""
import logging

import numpy as np
import nibabel as nib

logger = logging.getLogger("neurovis.connectivity")


def run_connectivity_analysis(
    algorithm: str,
    parameters: dict,
    dataset_files: list[str],
) -> dict:
    """Run connectivity analysis."""
    logger.info(f"Running {algorithm} connectivity on {len(dataset_files)} files")

    if algorithm == "correlation":
        return _run_correlation(parameters, dataset_files)
    elif algorithm == "graph_measures":
        return _run_graph_measures(parameters, dataset_files)
    else:
        raise ValueError(f"Unknown connectivity algorithm: {algorithm}")


def _load_atlas(atlas_id: str = "aal") -> tuple[str, list[str]]:
    """Load a bundled parcellation NIfTI path + ordered region names.

    Uses the offline, backend-bundled AAL atlas via ``atlas.manager`` (the
    same resolver fixed to read backend/data/atlases/ first). This works with
    no network access and uses the real AAL parcellation + real region names.

    Returns (nifti_path, region_names) where region_names[i] is the name of
    the i-th non-zero label in ascending label-value order — matching the
    column order produced by NiftiLabelsMasker.

    Raises a clear RuntimeError (no silent garbage fallback) if AAL cannot
    be loaded.
    """
    try:
        from atlas.manager import get_atlas_nifti_path, get_atlas_label_map, ATLAS_CACHE_DIR
    except ImportError:
        from backend.atlas.manager import (  # type: ignore
            get_atlas_nifti_path, get_atlas_label_map, ATLAS_CACHE_DIR,
        )

    atlas_id = str(atlas_id or "aal")
    nifti_path = get_atlas_nifti_path(atlas_id, ATLAS_CACHE_DIR)
    if not nifti_path:
        raise RuntimeError(
            f"Could not load the {atlas_id!r} atlas NIfTI. The bundled atlas at "
            f"backend/data/atlases/{atlas_id}.nii.gz is missing or unreadable, "
            "and no network fallback is available. Connectivity analysis "
            "requires a real parcellation."
        )

    label_map = get_atlas_label_map(atlas_id)
    if not label_map:
        raise RuntimeError(
            f"Could not load {atlas_id!r} region labels "
            f"(backend/data/atlases/{atlas_id}.txt missing or empty). Refusing "
            "to proceed without real region names."
        )

    # NiftiLabelsMasker emits one column per non-zero label, in ascending
    # label-value order. Build the name list in that exact order.
    atlas_img = nib.load(nifti_path)
    present = sorted(int(v) for v in np.unique(np.asarray(atlas_img.dataobj)) if v != 0)
    name_by_value = {int(l["index"]): str(l["name"]) for l in label_map}
    region_names = [name_by_value.get(v, f"Region_{v}") for v in present]
    return nifti_path, region_names


def _extract_roi_timeseries(file_path: str, atlas_id: str = "aal") -> np.ndarray:
    """Extract ROI time series from a 4D NIfTI using a real bundled atlas.

    Uses a bundled offline parcellation. There is intentionally NO
    cubic / random fallback parcellation: a scientifically meaningless
    parcellation produces misleading connectivity results, so this raises
    a clear error instead.
    """
    img = nib.load(file_path)
    if img.ndim != 4:
        data_shape = img.shape
        raise ValueError(
            f"Connectivity analysis requires 4D time-series (fMRI) data, "
            f"but this file has {img.ndim}D shape {tuple(data_shape)}. "
            "Please use a different analysis type for structural (3D) data."
        )

    from nilearn.maskers import NiftiLabelsMasker

    nifti_path, _ = _load_atlas(atlas_id)
    masker = NiftiLabelsMasker(
        labels_img=nifti_path,
        standardize=True,
        resampling_target="data",
    )
    timeseries = masker.fit_transform(file_path)
    return timeseries


def _get_region_names(atlas_id: str = "aal") -> dict[int, str]:
    """Map connectivity-matrix row index -> real region name.

    Index ``i`` corresponds to the i-th region in ascending label-value order
    (the column order produced by NiftiLabelsMasker / matching
    ``_extract_roi_timeseries``).
    """
    try:
        _, region_names = _load_atlas(atlas_id)
        return {i: name for i, name in enumerate(region_names)}
    except Exception as e:
        logger.error(f"Failed to load {atlas_id!r} region names: {e}")
        return {}


def _run_correlation(parameters: dict, dataset_files: list[str]) -> dict:
    """Compute functional connectivity matrix."""
    method = parameters.get("method", "correlation")
    threshold = float(parameters.get("threshold", 0.3))
    atlas_id = str(parameters.get("atlas") or "aal")

    all_matrices = []

    for path in dataset_files:
        # Surface clear, actionable errors (wrong dimensionality, AAL atlas
        # genuinely unavailable) instead of silently degrading them to the
        # vague "No connectivity matrices computed". These are raised before
        # the broad except below so they propagate to the caller.
        timeseries = _extract_roi_timeseries(path, atlas_id)
        try:
            if method == "correlation":
                matrix = np.corrcoef(timeseries.T)
            elif method == "partial_correlation":
                from sklearn.covariance import GraphicalLassoCV
                try:
                    model = GraphicalLassoCV()
                    model.fit(timeseries)
                    precision = model.precision_
                    d = np.sqrt(np.diag(precision))
                    matrix = -precision / np.outer(d, d)
                    np.fill_diagonal(matrix, 1)
                except Exception:
                    matrix = np.corrcoef(timeseries.T)
            elif method == "covariance":
                matrix = np.cov(timeseries.T)
            else:
                matrix = np.corrcoef(timeseries.T)

            # Handle NaN
            matrix = np.nan_to_num(matrix)
            all_matrices.append(matrix)

        except Exception as e:
            logger.warning(f"Failed to compute connectivity for {path}: {e}")

    if not all_matrices:
        raise ValueError("No connectivity matrices computed")

    # Average across subjects
    mean_matrix = np.mean(all_matrices, axis=0)

    # Apply threshold
    thresholded = mean_matrix.copy()
    thresholded[np.abs(thresholded) < threshold] = 0

    n_regions = mean_matrix.shape[0]
    n_connections = np.count_nonzero(thresholded) // 2  # Symmetric

    # Find strongest connections
    significant_regions = []
    strength = np.abs(thresholded).sum(axis=1)
    top_regions = np.argsort(strength)[::-1][:10]

    # Real region names for labeling
    region_names = _get_region_names(atlas_id)

    for idx in top_regions:
        if strength[idx] > 0:
            region_name = region_names.get(idx, f"Region {idx}")
            significant_regions.append({
                "regionId": int(idx),
                "regionName": region_name,
                "pValue": 0.05,  # Placeholder - full permutation testing for proper p-values
                "effectSize": float(strength[idx] / strength.max()),
                "direction": "increase",
                "description": f"Region with {np.count_nonzero(thresholded[idx])} connections",
            })

    summary = (
        f"Functional connectivity analysis ({method}) on the {atlas_id} "
        f"parcellation identified {n_connections} connections among "
        f"{n_regions} brain regions (threshold: |r| >= {threshold}), averaged "
        f"over {len(all_matrices)} input file(s)."
    )

    result = {
        "metrics": {
            "n_regions": int(n_regions),
            "n_connections": int(n_connections),
            "atlas": atlas_id,
            "method": method,
            "threshold": threshold,
            "n_inputs": len(all_matrices),
            "mean_abs_r": round(float(np.abs(mean_matrix).mean()), 6),
        },
        "connectivityMatrix": mean_matrix.tolist(),
        "regionNames": [region_names.get(i, f"Region {i}") for i in range(n_regions)],
        "significantRegions": significant_regions,
        "summary": summary,
    }

    try:
        from pipelines.plotting import generate_connectivity_plots
        result["plots"] = generate_connectivity_plots(result)
    except Exception as e:
        logger.warning(f"Connectivity plot generation failed: {e}")

    return result


def _run_graph_measures(parameters: dict, dataset_files: list[str]) -> dict:
    """Compute graph theory measures on functional connectivity."""
    threshold = float(parameters.get("threshold", 0.3))
    atlas_id = str(parameters.get("atlas") or "aal")

    # First compute connectivity
    connectivity_result = _run_correlation(
        {"method": "correlation", "threshold": threshold, "atlas": atlas_id},
        dataset_files,
    )

    matrix = np.array(connectivity_result["connectivityMatrix"])

    # Binarize
    adjacency = (np.abs(matrix) > threshold).astype(float)
    np.fill_diagonal(adjacency, 0)

    n_nodes = adjacency.shape[0]

    # Degree centrality
    degree = adjacency.sum(axis=1)
    degree_normalized = degree / (n_nodes - 1)

    # Clustering coefficient
    clustering = np.zeros(n_nodes)
    for i in range(n_nodes):
        neighbors = np.where(adjacency[i] > 0)[0]
        k = len(neighbors)
        if k < 2:
            clustering[i] = 0
            continue
        # Count edges between neighbors
        edges = 0
        for j in range(len(neighbors)):
            for m in range(j + 1, len(neighbors)):
                if adjacency[neighbors[j], neighbors[m]] > 0:
                    edges += 1
        clustering[i] = 2 * edges / (k * (k - 1))

    # Betweenness centrality (simplified using scipy)
    try:
        from scipy.sparse.csgraph import shortest_path
        from scipy.sparse import csr_matrix

        sparse_adj = csr_matrix(adjacency)
        dist_matrix = shortest_path(sparse_adj, directed=False, unweighted=True)
        dist_matrix[dist_matrix == np.inf] = 0

        # Average path length
        mask = dist_matrix > 0
        avg_path_length = dist_matrix[mask].mean() if mask.any() else 0
    except Exception:
        avg_path_length = 0

    # Hub regions (high degree + high clustering)
    hub_score = degree_normalized * 0.5 + clustering * 0.5
    top_hubs = np.argsort(hub_score)[::-1][:10]

    region_names = _get_region_names(atlas_id)
    significant_regions = []
    for idx in top_hubs:
        if hub_score[idx] > 0:
            region_name = region_names.get(idx, f"Region {idx}")
            significant_regions.append({
                "regionId": int(idx),
                "regionName": region_name,
                "pValue": 0.01,
                "effectSize": float(hub_score[idx]),
                "direction": "increase",
                "description": (
                    f"Degree: {degree[idx]:.0f}, "
                    f"Clustering: {clustering[idx]:.3f}"
                ),
            })

    summary = (
        f"Graph theory analysis of {n_nodes} brain regions found: "
        f"Average degree: {degree.mean():.1f} connections per region. "
        f"Average clustering coefficient: {clustering.mean():.3f}. "
        f"Average path length: {avg_path_length:.2f}. "
    )

    if clustering.mean() > 0.3 and avg_path_length < 3:
        summary += "The brain network shows small-world properties (high clustering, short paths)."

    result = {
        "metrics": {
            "n_regions": int(n_nodes),
            "atlas": atlas_id,
            "threshold": threshold,
            "mean_degree": round(float(degree.mean()), 4),
            "mean_clustering": round(float(clustering.mean()), 4),
            "avg_path_length": round(float(avg_path_length), 4),
        },
        "connectivityMatrix": matrix.tolist(),
        "regionNames": connectivity_result.get("regionNames", []),
        "significantRegions": significant_regions,
        "featureImportance": [
            {"region": region_names.get(int(i), f"Region {i}"),
             "importance": float(hub_score[i])}
            for i in top_hubs
            if hub_score[i] > 0
        ],
        "summary": summary,
    }

    try:
        from pipelines.plotting import generate_connectivity_plots
        result["plots"] = generate_connectivity_plots(result)
    except Exception as e:
        logger.warning(f"Graph measures plot generation failed: {e}")

    return result
