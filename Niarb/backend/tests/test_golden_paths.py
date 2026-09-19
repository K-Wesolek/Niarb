"""
End-to-end golden-path tests using the bundled offline sample datasets.

These tests must pass with the network fully unreachable for all
golden-path-critical assets (atlases, templates, surfaces, samples).

Golden Path A: bundled 4D fMRI -> preprocessing chain
               (motion_correction -> spatial_smoothing -> temporal_filtering)
               -> correlation connectivity -> assert real AAL matrix +
               real region names, no cubic fallback.
"""
import sys
from pathlib import Path

import numpy as np
import pytest

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from data.sample_generator import ensure_samples, get_sample, list_samples  # noqa: E402
from pipelines.preprocessing import run_preprocessing_pipeline  # noqa: E402
from pipelines.connectivity import run_connectivity_analysis, _load_atlas  # noqa: E402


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
    aal_path, region_names = _load_atlas("aal")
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


def test_samples_offline_metadata():
    """Bundled sample metadata is well-formed and files exist."""
    samples = list_samples()
    ids = {s["id"] for s in samples}
    assert {"sample_t1", "sample_rest_fmri"} <= ids
    for s in samples:
        assert s["modality"] in ("structural", "fmri_rest", "fmri_4d")
        assert Path(s["path"]).exists()


def test_sample_paths_resolve_under_the_served_root():
    """Every route that writes a sample must target the root samples are READ from.

    The server split left `Path(__file__).parent` in place inside `api/`, which
    resolves to backend/api/data/samples -- so /samples/fetch-richer downloaded
    30 MB into a directory nothing ever reads. The same slip broke _SAMPLES_ROOT
    once already, and endpoint-level tests did not catch either, because the
    request still returned 200.
    """
    import api.core as core
    import api.samples as samples_api

    root = core._SAMPLES_ROOT
    assert root.name == "samples" and root.parent.name == "data", root
    assert root.parent.parent.name == "backend", root
    assert root.is_dir(), f"{root} is where samples are served from; it must exist"

    # The bundled samples really are under it (not one directory deeper).
    for s in list_samples():
        assert Path(s["path"]).resolve().is_relative_to(root), s["path"]

    # And the fetch route targets that same root.
    src = Path(samples_api.__file__).read_text()
    assert "_SAMPLES_ROOT / \"richer\"" in src, (
        "fetch-richer must write under _SAMPLES_ROOT, not a path built from "
        "api/__file__"
    )
