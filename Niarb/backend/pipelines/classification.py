"""
Classification pipelines: SVM, Random Forest, Logistic Regression, CNN
"""
import logging
from typing import Callable, Optional

import numpy as np
import nibabel as nib
from sklearn.model_selection import cross_val_predict, StratifiedKFold
from sklearn.metrics import (
    accuracy_score,
    precision_score,
    recall_score,
    f1_score,
    roc_auc_score,
    roc_curve,
    confusion_matrix,
)
from sklearn.preprocessing import StandardScaler

logger = logging.getLogger("neurovis.classification")

# Maximum number of features after downsampling
MAX_FEATURES = 5000


def _downsample_volume(data: np.ndarray, max_features: int = MAX_FEATURES) -> np.ndarray:
    """Downsample a 3D volume so the flattened vector has at most max_features elements."""
    from scipy.ndimage import zoom

    total = data.size
    if total <= max_features:
        return data.flatten()

    factor = (max_features / total) ** (1.0 / 3.0)
    downsampled = zoom(data, factor, order=1)
    return downsampled.flatten()


def load_dataset(file_paths: list[str], groups: Optional[list[str]] = None, labels: Optional[list[int]] = None):
    """Load NIfTI files and prepare feature matrix.

    Args:
        file_paths: Paths to NIfTI files
        groups: Two group names [group_a, group_b] for display purposes
        labels: Per-file integer labels (0 or 1). If None, files are split evenly.
    """
    X = []
    y = []

    for i, path in enumerate(file_paths):
        try:
            img = nib.load(path)
            data = img.get_fdata()

            # Downsample to manageable feature vector (use mean for 4D)
            if data.ndim == 4:
                vol3d = data.mean(axis=3)
            else:
                vol3d = data

            features = _downsample_volume(vol3d)
            X.append(features)

            # Use explicit labels if provided, otherwise split evenly
            if labels and i < len(labels):
                y.append(labels[i])
            elif groups and len(groups) == 2:
                y.append(0 if i < len(file_paths) // 2 else 1)
            else:
                y.append(i % 2)

        except Exception as e:
            logger.warning(f"Failed to load {path}: {e}")

    if len(X) == 0:
        return np.array([]), np.array([])

    # Ensure all feature vectors have the same length (pad/truncate to min length)
    min_len = min(len(x) for x in X)
    X = [x[:min_len] for x in X]

    return np.array(X), np.array(y)


def run_classification(
    algorithm: str,
    parameters: dict,
    dataset_files: list[str],
    groups: Optional[list[str]],
    progress_callback: Callable,
) -> dict:
    """Run classification analysis."""
    logger.info(f"Running {algorithm} classification on {len(dataset_files)} files")

    # Guard on input count before attempting to load — classification is
    # impossible with fewer than 2 inputs regardless of file validity, and
    # this gives a clearer message than a generic load failure.
    if len(dataset_files) < 2:
        raise ValueError(
            f"Classification requires at least 2 files, but only "
            f"{len(dataset_files)} provided. Please upload more files "
            "from the Upload page."
        )

    X, y = load_dataset(dataset_files, groups)

    if len(X) == 0:
        raise ValueError("No data could be loaded. Check that files are valid NIfTI format.")

    if len(X) < 2:
        raise ValueError(
            f"Classification requires at least 2 files, but only {len(X)} loaded successfully. "
            "Please upload more files from the Upload page."
        )

    if len(np.unique(y)) < 2:
        raise ValueError(
            "Need at least 2 different groups for classification. "
            "Assign different group labels to your files on the Upload page."
        )

    # Scale features (handle zero-variance columns)
    scaler = StandardScaler()
    X_scaled = scaler.fit_transform(X)
    # Replace NaN from zero-variance columns with 0
    X_scaled = np.nan_to_num(X_scaled, nan=0.0, posinf=0.0, neginf=0.0)

    n_folds = int(parameters.get("cross_validation", 5))
    # Limit folds to min class count (StratifiedKFold requirement)
    min_class_count = min(np.bincount(y))
    n_folds = max(2, min(n_folds, len(X), min_class_count))
    cv = StratifiedKFold(n_splits=n_folds, shuffle=True, random_state=42)

    # Build classifier
    if algorithm == "svm":
        from sklearn.svm import SVC
        clf = SVC(
            kernel=parameters.get("kernel", "rbf"),
            C=float(parameters.get("C", 1.0)),
            probability=True,
            random_state=42,
        )
    elif algorithm == "random_forest":
        from sklearn.ensemble import RandomForestClassifier
        clf = RandomForestClassifier(
            n_estimators=int(parameters.get("n_estimators", 100)),
            max_depth=int(parameters.get("max_depth", 10)),
            random_state=42,
            n_jobs=-1,
        )
    elif algorithm == "logistic_regression":
        from sklearn.linear_model import LogisticRegression
        clf = LogisticRegression(
            penalty=parameters.get("penalty", "l2"),
            C=float(parameters.get("C", 1.0)),
            max_iter=1000,
            random_state=42,
        )
    elif algorithm == "cnn":
        return _run_cnn_classification(X_scaled, y, parameters)
    else:
        raise ValueError(f"Unknown classification algorithm: {algorithm}")

    # Cross-validated predictions using the classifier's native .predict
    # (default method). Deriving y_pred from predict_proba().argmax() is
    # inconsistent with .predict for SVC(probability=True) (Platt scaling is
    # fitted independently of the decision function) and can invert the
    # predicted labels — producing accuracy ~0 even when cvScores are perfect.
    y_pred = cross_val_predict(clf, X_scaled, y, cv=cv)

    # Fit on full data for feature importance
    clf.fit(X_scaled, y)

    # Metrics — now consistent with cross_val_score / cvScores
    accuracy = accuracy_score(y, y_pred)
    precision = precision_score(y, y_pred, average="weighted", zero_division=0)
    recall = recall_score(y, y_pred, average="weighted", zero_division=0)
    f1 = f1_score(y, y_pred, average="weighted", zero_division=0)

    # ROC (binary only) — compute probabilities separately, ONLY for the
    # ROC curve. Kept independent from y_pred so the inversion bug cannot
    # affect the reported accuracy/precision/recall/F1.
    auc_roc = None
    roc_data = None
    if len(np.unique(y)) == 2:
        try:
            y_prob = cross_val_predict(
                clf, X_scaled, y, cv=cv, method="predict_proba"
            )
            if y_prob.ndim == 2 and y_prob.shape[1] >= 2:
                auc_roc = roc_auc_score(y, y_prob[:, 1])
                fpr, tpr, thresholds = roc_curve(y, y_prob[:, 1])
                roc_data = {
                    "fpr": fpr.tolist(),
                    "tpr": tpr.tolist(),
                    "thresholds": thresholds.tolist(),
                }
        except Exception as e:
            logger.warning(f"ROC/probability computation skipped: {e}")

    # Confusion matrix
    cm = confusion_matrix(y, y_pred).tolist()

    # Feature importance
    feature_importance = _get_feature_importance(clf, algorithm, X_scaled.shape[1])

    # Generate summary
    summary = _generate_summary(algorithm, accuracy, feature_importance, groups)

    # Cross-validation per-fold scores for plotting
    from sklearn.model_selection import cross_val_score
    try:
        cv_scores = cross_val_score(clf, X_scaled, y, cv=cv, scoring="accuracy").tolist()
    except Exception:
        cv_scores = []

    result = {
        "metrics": {
            "accuracy": accuracy,
            "precision": precision,
            "recall": recall,
            "f1Score": f1,
        },
        "confusionMatrix": cm,
        "featureImportance": feature_importance[:20],
        "cvScores": cv_scores,
        "summary": summary,
    }

    if auc_roc is not None:
        result["metrics"]["aucRoc"] = auc_roc
    if roc_data is not None:
        result["rocCurve"] = roc_data

    # Generate plots
    try:
        from pipelines.plotting import generate_classification_plots
        result["plots"] = generate_classification_plots(result)
    except Exception as e:
        logger.warning(f"Plot generation failed: {e}")

    return result


def _get_feature_importance(clf, algorithm: str, n_features: int) -> list[dict]:
    """Extract feature importance from classifier."""
    importances = np.zeros(n_features)

    if algorithm == "random_forest":
        importances = clf.feature_importances_
    elif algorithm == "logistic_regression":
        importances = np.abs(clf.coef_).mean(axis=0)
    elif algorithm == "svm":
        if hasattr(clf, "coef_"):
            importances = np.abs(clf.coef_).mean(axis=0)
        else:
            # Non-linear kernel - feature importance not directly available
            logger.info("Feature importance not available for non-linear SVM kernels")
            return []

    # Map to brain regions (simplified - just use top indices)
    top_indices = np.argsort(importances)[::-1][:20]
    max_imp = importances.max() if importances.max() > 0 else 1

    result = []
    for idx in top_indices:
        result.append({
            "region": f"Voxel cluster {idx}",
            "importance": float(importances[idx] / max_imp),
        })

    return result


def _generate_summary(algorithm: str, accuracy: float, feature_importance: list, groups: Optional[list]) -> str:
    """Generate plain-language summary of results."""
    algo_names = {
        "svm": "Support Vector Machine",
        "random_forest": "Random Forest",
        "logistic_regression": "Logistic Regression",
        "cnn": "Convolutional Neural Network",
    }

    name = algo_names.get(algorithm, algorithm)
    group_text = f"'{groups[0]}' vs '{groups[1]}'" if groups else "the two groups"

    summary = f"The {name} classifier achieved {accuracy*100:.1f}% accuracy distinguishing between {group_text}. "

    if accuracy > 0.8:
        summary += "This suggests strong distinguishable brain patterns between the groups. "
    elif accuracy > 0.6:
        summary += "This suggests moderate differences in brain patterns between the groups. "
    else:
        summary += "The groups show limited distinguishable brain patterns. Consider different features or preprocessing. "

    if feature_importance:
        top = feature_importance[0]
        summary += f"The most discriminative brain region was '{top['region']}' (importance: {top['importance']:.1%})."

    return summary


def _run_cnn_classification(X: np.ndarray, y: np.ndarray, parameters: dict) -> dict:
    """CNN classification using PyTorch."""
    try:
        import torch
        import torch.nn as nn
        from torch.utils.data import DataLoader, TensorDataset
        from sklearn.model_selection import train_test_split

        epochs = int(parameters.get("epochs", 50))
        batch_size = int(parameters.get("batch_size", 16))
        lr = float(parameters.get("learning_rate", 0.001))

        # Split data
        X_train, X_test, y_train, y_test = train_test_split(
            X, y, test_size=0.2, stratify=y, random_state=42
        )

        # Create tensors
        X_train_t = torch.FloatTensor(X_train).unsqueeze(1)  # Add channel dim
        y_train_t = torch.LongTensor(y_train)
        X_test_t = torch.FloatTensor(X_test).unsqueeze(1)
        y_test_t = torch.LongTensor(y_test)

        n_features = X.shape[1]
        n_classes = len(np.unique(y))

        # Simple 1D CNN
        class BrainCNN(nn.Module):
            def __init__(self):
                super().__init__()
                self.conv = nn.Sequential(
                    nn.Conv1d(1, 32, kernel_size=5, padding=2),
                    nn.ReLU(),
                    nn.AdaptiveAvgPool1d(256),
                    nn.Conv1d(32, 64, kernel_size=3, padding=1),
                    nn.ReLU(),
                    nn.AdaptiveAvgPool1d(64),
                )
                self.fc = nn.Sequential(
                    nn.Linear(64 * 64, 128),
                    nn.ReLU(),
                    nn.Dropout(0.5),
                    nn.Linear(128, n_classes),
                )

            def forward(self, x):
                x = self.conv(x)
                x = x.view(x.size(0), -1)
                return self.fc(x)

        model = BrainCNN()
        criterion = nn.CrossEntropyLoss()
        optimizer = torch.optim.Adam(model.parameters(), lr=lr)

        dataset = TensorDataset(X_train_t, y_train_t)
        loader = DataLoader(dataset, batch_size=batch_size, shuffle=True)

        # Train
        model.train()
        for epoch in range(epochs):
            for batch_X, batch_y in loader:
                optimizer.zero_grad()
                output = model(batch_X)
                loss = criterion(output, batch_y)
                loss.backward()
                optimizer.step()

        # Evaluate
        model.eval()
        with torch.no_grad():
            test_output = model(X_test_t)
            y_pred = test_output.argmax(dim=1).numpy()
            y_prob = torch.softmax(test_output, dim=1).numpy()

        accuracy = accuracy_score(y_test, y_pred)
        precision = precision_score(y_test, y_pred, average="weighted", zero_division=0)
        recall = recall_score(y_test, y_pred, average="weighted", zero_division=0)
        f1 = f1_score(y_test, y_pred, average="weighted", zero_division=0)
        cm = confusion_matrix(y_test, y_pred).tolist()

        result = {
            "metrics": {
                "accuracy": accuracy,
                "precision": precision,
                "recall": recall,
                "f1Score": f1,
            },
            "confusionMatrix": cm,
            "summary": f"CNN achieved {accuracy*100:.1f}% accuracy after {epochs} epochs of training.",
            "featureImportance": [],
        }

        if n_classes == 2:
            auc = roc_auc_score(y_test, y_prob[:, 1])
            fpr, tpr, thresholds = roc_curve(y_test, y_prob[:, 1])
            result["metrics"]["aucRoc"] = auc
            result["rocCurve"] = {
                "fpr": fpr.tolist(),
                "tpr": tpr.tolist(),
                "thresholds": thresholds.tolist(),
            }

        try:
            from pipelines.plotting import generate_classification_plots
            result["plots"] = generate_classification_plots(result)
        except Exception as e:
            logger.warning(f"CNN plot generation failed: {e}")

        return result

    except ImportError:
        raise ValueError("PyTorch is required for CNN classification. Install with: pip install torch")
