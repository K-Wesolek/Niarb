"""
Dimensionality reduction pipelines: PCA, ICA, t-SNE
"""
import logging

import numpy as np
import nibabel as nib
from sklearn.preprocessing import StandardScaler

logger = logging.getLogger("neurovis.dimensionality")


def run_dimensionality_reduction(
    algorithm: str,
    parameters: dict,
    dataset_files: list[str],
) -> dict:
    """Run dimensionality reduction analysis."""
    logger.info(f"Running {algorithm} on {len(dataset_files)} files")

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

    # Ensure same feature length
    min_len = min(len(x) for x in X)
    X = [x[:min_len] for x in X]

    X = np.array(X)
    scaler = StandardScaler()
    X_scaled = scaler.fit_transform(X)
    X_scaled = np.nan_to_num(X_scaled, nan=0.0, posinf=0.0, neginf=0.0)

    n_components = int(parameters.get("n_components", 10))
    n_components = min(n_components, min(X_scaled.shape))

    if algorithm == "pca":
        from sklearn.decomposition import PCA

        model = PCA(n_components=n_components, random_state=42)
        reduced = model.fit_transform(X_scaled)
        explained_var = model.explained_variance_ratio_

        summary = (
            f"PCA extracted {n_components} components explaining "
            f"{sum(explained_var)*100:.1f}% of total variance. "
            f"The first component alone explains {explained_var[0]*100:.1f}% of variance."
        )

        result = {
            "metrics": {
                "explainedVariance": float(sum(explained_var)),
            },
            "reducedDimensions": reduced.tolist(),
            "explainedVarianceRatio": explained_var.tolist(),
            "featureImportance": [
                {"region": f"PC{i+1}", "importance": float(v)}
                for i, v in enumerate(explained_var)
            ],
            "summary": summary,
        }
        try:
            from pipelines.plotting import generate_dimensionality_plots
            result["plots"] = generate_dimensionality_plots(result, algorithm)
        except Exception as e:
            logger.warning(f"PCA plot generation failed: {e}")
        return result

    elif algorithm == "ica":
        from sklearn.decomposition import FastICA

        model = FastICA(n_components=n_components, random_state=42, max_iter=500)
        reduced = model.fit_transform(X_scaled)

        # Component mixing weights
        mixing = np.abs(model.mixing_).mean(axis=0) if model.mixing_ is not None else np.ones(n_components)
        mixing_normalized = mixing / mixing.sum()

        summary = (
            f"ICA identified {n_components} independent brain components. "
            "Each component represents a potentially distinct brain network or signal source."
        )

        result = {
            "metrics": {},
            "reducedDimensions": reduced.tolist(),
            "featureImportance": [
                {"region": f"IC{i+1}", "importance": float(v)}
                for i, v in enumerate(mixing_normalized)
            ],
            "summary": summary,
        }
        try:
            from pipelines.plotting import generate_dimensionality_plots
            result["plots"] = generate_dimensionality_plots(result, algorithm)
        except Exception as e:
            logger.warning(f"ICA plot generation failed: {e}")
        return result

    elif algorithm == "tsne":
        from sklearn.manifold import TSNE

        if len(X) < 3:
            raise ValueError(
                "t-SNE requires at least 3 files for meaningful results. "
                "Please upload more files or try PCA instead."
            )

        perplexity = min(int(parameters.get("perplexity", 30)), max(1, len(X) - 1))

        # t-SNE always produces 2D
        model = TSNE(n_components=2, perplexity=perplexity, random_state=42)
        reduced = model.fit_transform(X_scaled)

        summary = (
            f"t-SNE projected the data into 2D for visualization "
            f"(perplexity={perplexity}). "
            "Points that are close together represent brain scans with similar patterns."
        )

        result = {
            "metrics": {},
            "reducedDimensions": reduced.tolist(),
            "summary": summary,
        }
        try:
            from pipelines.plotting import generate_dimensionality_plots
            result["plots"] = generate_dimensionality_plots(result, algorithm)
        except Exception as e:
            logger.warning(f"t-SNE plot generation failed: {e}")
        return result

    else:
        raise ValueError(f"Unknown dimensionality reduction algorithm: {algorithm}")
