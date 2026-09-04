"""
End-to-end golden-path tests using the bundled offline sample datasets.

These tests must pass with the network fully unreachable for all
golden-path-critical assets (atlases, templates, surfaces, samples).

Golden Path A: bundled 4D fMRI -> preprocessing chain
               (motion_correction -> spatial_smoothing -> temporal_filtering)
               -> correlation connectivity -> assert real AAL matrix +
               real region names, no cubic fallback.

Golden Path B: bundled 2-group dataset -> SVM and Random Forest
               classification -> assert SVM accuracy consistent with
               cvScores (the STEP 6 fix) + feature importance / plots.
"""
import sys
from pathlib import Path

import numpy as np
import pytest

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from data.sample_generator import ensure_samples, get_sample, list_samples  # noqa: E402
from pipelines.preprocessing import run_preprocessing_pipeline  # noqa: E402
from pipelines.connectivity import run_connectivity_analysis, _load_aal_atlas  # noqa: E402
from pipelines.classification import run_classification  # noqa: E402


@pytest.fixture(scope="module", autouse=True)
def _samples_ready():
    ensure_samples()


def test_golden_path_a_preprocessing_then_connectivity(tmp_path):
    """4D fMRI -> motion_correction -> smoothing -> filtering -> connectivity."""
    rest = get_sample("sample_rest_fmri")
    assert rest is not None and Path(rest["path"]).exists()

    current = rest["path"]
    out_dir = tmp_path / "prep"
    for step in ("motion_correction", "spatial_smoothing", "temporal_filtering"):
        result = run_preprocessing_pipeline(
            current, step, {}, out_dir, is_last_step=(step == "temporal_filtering")
        )
        assert "output_path" in result, result
        current = result["output_path"]
        assert Path(current).exists(), f"{step} produced no output"

    # Real AAL parcellation must load offline (no cubic / random fallback)
    aal_path, region_names = _load_aal_atlas()
    assert "backend/data/atlases/aal" in aal_path
    assert len(region_names) in (90, 116)
    # Real anatomical names, not "Region N" garbage
    assert "Precentral_L" in region_names

    conn = run_connectivity_analysis(
        "correlation", {"method": "correlation", "threshold": 0.3}, [current]
    )
    matrix = np.array(conn["connectivityMatrix"])
    assert matrix.ndim == 2 and matrix.shape[0] == matrix.shape[1]
    assert matrix.shape[0] in (90, 116), f"Not a real AAL matrix: {matrix.shape}"
    assert matrix.shape[0] == len(region_names)
    # Diagonal of a correlation matrix is ~1
    assert np.allclose(np.diag(matrix), 1.0, atol=1e-6)

    names = [r["regionName"] for r in conn["significantRegions"]]
    assert names, "No significant regions reported"
    assert all(not n.startswith("Region ") for n in names), names


def test_golden_path_b_classification_svm_and_rf(tmp_path):
    """2-group dataset -> SVM + RandomForest, SVM acc consistent w/ cvScores."""
    group = get_sample("sample_group_2class")
    assert group is not None
    files = sorted(group["groupA"]) + sorted(group["groupB"])
    labels = [0] * len(group["groupA"]) + [1] * len(group["groupB"])
    assert len(set(labels)) == 2 and len(files) >= 4

    progress = []
    for algo in ("svm", "random_forest"):
        res = run_classification(
            algo,
            {"cross_validation": 4},
            files,
            ["groupA", "groupB"],
            lambda *a, **k: progress.append(1),
        )
        acc = res["metrics"]["accuracy"]
        cv = res["cvScores"]
        assert cv, f"{algo}: no cvScores"
        cv_mean = float(np.mean(cv))
        # STEP 6: reported accuracy must be consistent with cvScores.
        assert abs(acc - cv_mean) <= 0.2, (
            f"{algo}: accuracy {acc} inconsistent with cvScores mean {cv_mean}"
        )
        assert acc > 0.6, f"{algo}: accuracy too low ({acc})"
        # Plots / feature importance produced
        assert "plots" in res and res["plots"], f"{algo}: no plots"
        if algo == "random_forest":
            assert res["featureImportance"], "RF: no feature importance"


def test_samples_offline_metadata():
    """Bundled sample metadata is well-formed and files exist."""
    samples = list_samples()
    ids = {s["id"] for s in samples}
    assert {"sample_t1", "sample_rest_fmri", "sample_group_2class"} <= ids
    for s in samples:
        assert s["modality"] in ("structural", "fmri_rest", "group")
        assert Path(s["path"]).exists()
