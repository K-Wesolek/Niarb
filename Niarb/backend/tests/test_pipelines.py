"""
Comprehensive test suite for Niarb backend pipelines.

Tests cover:
- Preprocessing steps (smoothing, skull stripping, motion correction, etc.)
- Classification pipeline (SVM, Random Forest)
- Dimensionality reduction (PCA, t-SNE)
- Clustering (K-Means)
- Connectivity analysis
- Atlas management
- Export generation

Run with: pytest backend/tests/ -v
"""
import sys
import os
import tempfile
import json
from pathlib import Path

import numpy as np
import nibabel as nib
import pytest

# Add backend directory to path
BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

# ===== Test Fixtures =====


@pytest.fixture
def temp_dir(tmp_path):
    """Temporary directory for test outputs."""
    return tmp_path


@pytest.fixture
def synthetic_3d_volume():
    """Create a synthetic 3D brain-like volume for testing."""
    shape = (64, 64, 64)
    # Create a sphere of signal in noise
    data = np.random.randn(*shape).astype(np.float32) * 10
    cx, cy, cz = 32, 32, 32
    r = 20
    x, y, z = np.ogrid[:shape[0], :shape[1], :shape[2]]
    mask = ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) < r ** 2
    data[mask] += 100  # Add strong signal in sphere
    data = np.clip(data, 0, None)
    
    affine = np.eye(4) * 3  # 3mm isotropic
    affine[3, 3] = 1
    img = nib.Nifti1Image(data, affine)
    
    with tempfile.NamedTemporaryFile(suffix='.nii.gz', delete=False) as f:
        nib.save(img, f.name)
        yield f.name
    os.unlink(f.name)


@pytest.fixture
def synthetic_4d_volume():
    """Create a synthetic 4D fMRI-like volume."""
    shape = (32, 32, 32, 20)
    data = np.random.randn(*shape).astype(np.float32) * 5
    # Add a signal that varies over time
    cx, cy, cz = 16, 16, 16
    x, y, z = np.ogrid[:shape[0], :shape[1], :shape[2]]
    mask = ((x - cx) ** 2 + (y - cy) ** 2 + (z - cz) ** 2) < 8 ** 2
    
    for t in range(shape[3]):
        data[mask, t] += 50 + 10 * np.sin(t * 0.5)  # Oscillating signal
    
    affine = np.eye(4) * 4
    affine[3, 3] = 1
    img = nib.Nifti1Image(data, affine)
    
    with tempfile.NamedTemporaryFile(suffix='.nii.gz', delete=False) as f:
        nib.save(img, f.name)
        yield f.name
    os.unlink(f.name)


@pytest.fixture
def two_group_files():
    """Create synthetic files for two-group classification."""
    files = []
    for group in range(2):
        for _ in range(5):  # 5 subjects per group
            shape = (32, 32, 32)
            data = np.random.randn(*shape).astype(np.float32) * 10
            # Add group-specific signal
            if group == 0:
                data[:16, :, :] += 20
            else:
                data[16:, :, :] += 20
            
            affine = np.eye(4) * 4
            affine[3, 3] = 1
            img = nib.Nifti1Image(data, affine)
            
            f = tempfile.NamedTemporaryFile(suffix='.nii.gz', delete=False)
            nib.save(img, f.name)
            files.append(f.name)
    return files


# ===== Preprocessing Tests =====

class TestQualityCheck:
    """Tests for quality check functionality."""
    
    def test_qc_3d_volume(self, synthetic_3d_volume):
        from pipelines.preprocessing import run_quality_check
        
        result = run_quality_check(synthetic_3d_volume)
        
        assert "snr" in result
        assert "artifacts" in result
        assert "recommendations" in result
        assert isinstance(result["snr"], float)
        assert result["snr"] > 0
        assert isinstance(result["artifacts"], list)
        assert isinstance(result["recommendations"], list)
    
    def test_qc_4d_volume(self, synthetic_4d_volume):
        from pipelines.preprocessing import run_quality_check
        
        result = run_quality_check(synthetic_4d_volume)
        
        assert "motion_params" in result
        assert len(result["motion_params"]) > 0
        assert isinstance(result["motion_params"][0], float)


class TestSpatialSmoothing:
    """Tests for spatial smoothing."""
    
    def test_smoothing_preserves_shape(self, synthetic_3d_volume, temp_dir):
        from pipelines.preprocessing import run_preprocessing_pipeline
        
        result = run_preprocessing_pipeline(
            synthetic_3d_volume,
            "spatial_smoothing",
            {"fwhm": 6},
            temp_dir,
        )
        
        assert "output_path" in result
        assert Path(result["output_path"]).exists()
        
        # Verify output shape matches input
        orig_img = nib.load(synthetic_3d_volume)
        out_img = nib.load(result["output_path"])
        assert orig_img.shape == out_img.shape
    
    def test_smoothing_metrics(self, synthetic_3d_volume, temp_dir):
        from pipelines.preprocessing import run_preprocessing_pipeline
        
        result = run_preprocessing_pipeline(
            synthetic_3d_volume,
            "spatial_smoothing",
            {"fwhm": 8},
            temp_dir,
        )
        
        assert "metrics" in result
        assert result["metrics"]["fwhm_mm"] == 8


class TestSkullStripping:
    """Tests for brain extraction."""
    
    def test_skull_stripping_produces_output(self, synthetic_3d_volume, temp_dir):
        from pipelines.preprocessing import run_preprocessing_pipeline
        
        result = run_preprocessing_pipeline(
            synthetic_3d_volume,
            "skull_stripping",
            {},
            temp_dir,
        )
        
        assert "output_path" in result
        assert Path(result["output_path"]).exists()
        assert "metrics" in result
    
    def test_skull_stripping_reduces_volume(self, synthetic_3d_volume, temp_dir):
        from pipelines.preprocessing import run_preprocessing_pipeline
        
        result = run_preprocessing_pipeline(
            synthetic_3d_volume,
            "skull_stripping",
            {},
            temp_dir,
        )
        
        orig_img = nib.load(synthetic_3d_volume)
        out_img = nib.load(result["output_path"])
        
        orig_nonzero = np.count_nonzero(orig_img.get_fdata())
        out_nonzero = np.count_nonzero(out_img.get_fdata())
        
        # Skull stripping should reduce or maintain (not increase) non-zero voxels
        assert out_nonzero <= orig_nonzero


class TestMotionCorrection:
    """Tests for motion correction."""
    
    def test_motion_correction_3d_rejected(self, synthetic_3d_volume, temp_dir):
        # WP3: motion correction on 3D data must be an EXPLICIT skip
        # (raises StepNotApplicableError), never a silent identical copy.
        import pytest

        from pipelines.preprocessing import (
            run_preprocessing_pipeline,
            StepNotApplicableError,
        )

        with pytest.raises(StepNotApplicableError):
            run_preprocessing_pipeline(
                synthetic_3d_volume,
                "motion_correction",
                {"reference_volume": "mean"},
                temp_dir,
            )
        # No silent no-op file was written.
        from pathlib import Path

        assert not list(Path(temp_dir).glob("*.nii.gz"))


class TestTemporalFiltering:
    """Tests for temporal filtering."""
    
    def test_temporal_filtering_3d_rejected(self, synthetic_3d_volume, temp_dir):
        # WP3: temporal filtering on 3D data must be an EXPLICIT skip
        # (raises StepNotApplicableError), never a silent identical copy.
        import pytest

        from pipelines.preprocessing import (
            run_preprocessing_pipeline,
            StepNotApplicableError,
        )

        with pytest.raises(StepNotApplicableError):
            run_preprocessing_pipeline(
                synthetic_3d_volume,
                "temporal_filtering",
                {"highpass_cutoff": 128},
                temp_dir,
            )
        from pathlib import Path

        assert not list(Path(temp_dir).glob("*.nii.gz"))
    
    def test_temporal_filtering_4d(self, synthetic_4d_volume, temp_dir):
        from pipelines.preprocessing import run_preprocessing_pipeline
        
        result = run_preprocessing_pipeline(
            synthetic_4d_volume,
            "temporal_filtering",
            {"highpass_cutoff": 128},
            temp_dir,
        )
        
        assert "output_path" in result
        assert Path(result["output_path"]).exists()
        assert result["metrics"]["highpass_cutoff_s"] == 128


class TestDenoising:
    """Tests for the denoising / confound-regression step (WS-A / A1)."""

    def test_denoising_3d_rejected(self, synthetic_3d_volume, temp_dir):
        # Denoising is a 4D-only operation: on 3D structural data it must be an
        # EXPLICIT skip (raises StepNotApplicableError), never a silent copy.
        from pipelines.preprocessing import (
            run_preprocessing_pipeline,
            StepNotApplicableError,
        )

        with pytest.raises(StepNotApplicableError):
            run_preprocessing_pipeline(
                synthetic_3d_volume,
                "denoising",
                {},
                temp_dir,
            )
        assert not list(Path(temp_dir).glob("*.nii.gz"))

    def test_denoising_changes_data(self, synthetic_4d_volume, temp_dir):
        # The whole point of A1: denoising MUST actually transform the data,
        # not write an identical file.
        from pipelines.preprocessing import run_preprocessing_pipeline

        result = run_preprocessing_pipeline(
            synthetic_4d_volume,
            "denoising",
            {},
            temp_dir,
        )

        assert Path(result["output_path"]).exists()
        orig = nib.load(synthetic_4d_volume).get_fdata()
        out = nib.load(result["output_path"]).get_fdata()
        assert orig.shape == out.shape
        # Output must differ from input somewhere.
        assert not np.allclose(orig, out)

    def test_denoising_reduces_temporal_variance(self, synthetic_4d_volume, temp_dir):
        # Denoising removes nuisance signal -> temporal variance of active
        # voxels must strictly decrease, and the reported metric must prove it.
        from pipelines.preprocessing import run_preprocessing_pipeline

        result = run_preprocessing_pipeline(
            synthetic_4d_volume,
            "denoising",
            {},
            temp_dir,
        )

        orig = nib.load(synthetic_4d_volume).get_fdata()
        out = nib.load(result["output_path"]).get_fdata()

        active = orig.std(axis=-1) > 0
        var_before = float(orig[active].var(axis=-1).sum())
        var_after = float(out[active].var(axis=-1).sum())
        assert var_after < var_before

        # Metric proves the transform happened.
        assert "metrics" in result
        assert result["metrics"]["variance_reduction_pct"] > 0


class TestDistortionCorrectionHonesty:
    """A2: distortion correction must never silently copy the input.

    Without a fieldmap it cannot do real work, so it must be an EXPLICIT skip
    (StepNotApplicableError), not an identical-file no-op.
    """

    def test_distortion_without_fieldmap_rejected(self, synthetic_3d_volume, temp_dir):
        from pipelines.preprocessing import (
            run_preprocessing_pipeline,
            StepNotApplicableError,
        )

        with pytest.raises(StepNotApplicableError):
            run_preprocessing_pipeline(
                synthetic_3d_volume,
                "distortion_correction",
                {},
                temp_dir,
            )
        assert not list(Path(temp_dir).glob("*.nii.gz"))


class TestNormalization:
    """Tests for MNI normalization."""
    
    def test_normalization_produces_output(self, synthetic_3d_volume, temp_dir):
        from pipelines.preprocessing import run_preprocessing_pipeline
        
        result = run_preprocessing_pipeline(
            synthetic_3d_volume,
            "normalization",
            {},
            temp_dir,
        )
        
        assert "output_path" in result
        assert Path(result["output_path"]).exists()


class TestPreprocessingPipeline:
    """Integration tests for chained preprocessing."""
    
    def test_chained_pipeline(self, synthetic_3d_volume, temp_dir):
        """Run smoothing then skull stripping, chaining outputs."""
        from pipelines.preprocessing import run_preprocessing_pipeline
        
        # Step 1: Smoothing
        result1 = run_preprocessing_pipeline(
            synthetic_3d_volume,
            "spatial_smoothing",
            {"fwhm": 6},
            temp_dir / "step1",
        )
        
        assert Path(result1["output_path"]).exists()
        
        # Step 2: Skull stripping on smoothed output
        result2 = run_preprocessing_pipeline(
            result1["output_path"],
            "skull_stripping",
            {},
            temp_dir / "step2",
            is_last_step=True,
        )
        
        assert Path(result2["output_path"]).exists()
        # Last step output should be named *_preprocessed.nii.gz
        assert "_preprocessed" in Path(result2["output_path"]).name


# ===== Classification Tests =====

class TestClassification:
    """Tests for ML classification pipeline."""
    
    def test_svm_classification(self, two_group_files):
        from pipelines.classification import run_classification
        
        groups = ["group_0", "group_1"]
        result = run_classification(
            "svm",
            {"kernel": "linear", "C": 1.0, "cross_validation": 3},
            two_group_files,
            groups,
            lambda p, m: None,
        )
        
        assert "metrics" in result
        assert "accuracy" in result["metrics"]
        assert "confusionMatrix" in result
        assert "summary" in result
        assert 0 <= result["metrics"]["accuracy"] <= 1
    
    def test_random_forest_classification(self, two_group_files):
        from pipelines.classification import run_classification
        
        result = run_classification(
            "random_forest",
            {"n_estimators": 50, "max_depth": 5, "cross_validation": 3},
            two_group_files,
            ["group_0", "group_1"],
            lambda p, m: None,
        )
        
        assert "metrics" in result
        assert result["metrics"]["accuracy"] >= 0
        assert "featureImportance" in result
    
    def test_classification_insufficient_files(self):
        from pipelines.classification import run_classification
        
        with pytest.raises(ValueError, match="at least 2 files"):
            run_classification(
                "svm",
                {"kernel": "rbf", "C": 1.0},
                ["/fake/path.nii.gz"],
                ["group_0", "group_1"],
                lambda p, m: None,
            )


# ===== Dimensionality Reduction Tests =====

class TestDimensionalityReduction:
    """Tests for PCA, ICA, t-SNE."""
    
    def test_pca(self, two_group_files):
        from pipelines.dimensionality import run_dimensionality_reduction
        
        result = run_dimensionality_reduction(
            "pca",
            {"n_components": 5},
            two_group_files,
        )
        
        assert "metrics" in result
        assert "explainedVarianceRatio" in result
        assert len(result["explainedVarianceRatio"]) == 5
        assert "reducedDimensions" in result
        assert "summary" in result
    
    def test_tsne(self, two_group_files):
        from pipelines.dimensionality import run_dimensionality_reduction
        
        result = run_dimensionality_reduction(
            "tsne",
            {"perplexity": 3},
            two_group_files,
        )
        
        assert "reducedDimensions" in result
        assert len(result["reducedDimensions"]) == len(two_group_files)
        assert len(result["reducedDimensions"][0]) == 2  # t-SNE is 2D
    
    def test_tsne_too_few_files(self, synthetic_3d_volume):
        from pipelines.dimensionality import run_dimensionality_reduction
        
        with pytest.raises(ValueError, match="at least 3 files"):
            run_dimensionality_reduction(
                "tsne",
                {"perplexity": 30},
                [synthetic_3d_volume, synthetic_3d_volume],
            )


# ===== Clustering Tests =====

class TestClustering:
    """Tests for K-Means and hierarchical clustering."""
    
    def test_kmeans(self, two_group_files):
        from pipelines.clustering import run_clustering
        
        result = run_clustering(
            "kmeans",
            {"n_clusters": 2},
            two_group_files,
        )
        
        assert "metrics" in result
        assert "silhouetteScore" in result["metrics"]
        assert "clusterLabels" in result
        assert len(result["clusterLabels"]) == len(two_group_files)
    
    def test_hierarchical(self, two_group_files):
        from pipelines.clustering import run_clustering
        
        result = run_clustering(
            "hierarchical",
            {"n_clusters": 2, "linkage": "ward"},
            two_group_files,
        )
        
        assert "metrics" in result
        assert "clusterLabels" in result


# ===== Connectivity Tests =====

class TestConnectivity:
    """Tests for functional connectivity and graph theory."""
    
    def test_correlation_with_4d(self, synthetic_4d_volume):
        from pipelines.connectivity import run_connectivity_analysis
        
        result = run_connectivity_analysis(
            "correlation",
            {"method": "correlation", "threshold": 0.3},
            [synthetic_4d_volume],
        )
        
        assert "connectivityMatrix" in result
        assert "summary" in result
        assert "significantRegions" in result
    
    def test_correlation_3d_error(self, synthetic_3d_volume):
        from pipelines.connectivity import run_connectivity_analysis
        
        with pytest.raises(ValueError, match="requires 4D"):
            run_connectivity_analysis(
                "correlation",
                {"method": "correlation", "threshold": 0.3},
                [synthetic_3d_volume],
            )


# ===== Atlas Tests =====

class TestAtlasManager:
    """Tests for atlas management."""
    
    def test_list_atlases(self):
        from atlas.manager import get_available_atlases
        
        atlases = get_available_atlases()
        assert len(atlases) >= 3  # At least AAL, AICHA, natbrainlab
        
        aal = next(a for a in atlases if a["id"] == "aal")
        assert aal["region_count"] == 116
    
    def test_aal_regions_exist(self):
        from atlas.manager import AAL_REGIONS
        
        assert len(AAL_REGIONS) > 0
        # Check that all regions have required fields
        for region in AAL_REGIONS:
            assert "id" in region
            assert "name" in region
            assert "coordinates" in region
            assert "hemisphere" in region
            assert "description" in region
            assert len(region["coordinates"]) == 3
    
    def test_aal_region_coordinates_valid(self):
        from atlas.manager import AAL_REGIONS
        
        for region in AAL_REGIONS:
            x, y, z = region["coordinates"]
            # AAL coordinates are in MNI space (roughly -90 to 90, -126 to 90, -72 to 100)
            assert -100 <= x <= 100, f"X coordinate {x} out of range for {region['name']}"
            assert -150 <= y <= 100, f"Y coordinate {y} out of range for {region['name']}"
            assert -100 <= z <= 100, f"Z coordinate {z} out of range for {region['name']}"


# ===== Export Tests =====

class TestExport:
    """Tests for export functionality."""
    
    def test_csv_export(self, temp_dir):
        from api.export import generate_export
        
        mock_results = [{
            "metrics": {"accuracy": 0.85, "precision": 0.83},
            "significantRegions": [
                {"regionId": 1, "regionName": "Test Region", "effectSize": 0.15, "pValue": 0.01, "direction": "increase", "description": "test"}
            ],
            "summary": "Test analysis completed successfully.",
        }]
        
        result = generate_export(
            {"format": "csv", "analysis_ids": ["test"]},
            {"test": {"results": mock_results[0]}},
            temp_dir,
        )
        
        assert "download_url" in result
        assert "filename" in result
        assert (temp_dir / result["filename"]).exists()
    
    def test_html_export(self, temp_dir):
        from api.export import generate_export
        
        mock_results = [{
            "metrics": {"accuracy": 0.85},
            "summary": "Test summary",
        }]
        
        result = generate_export(
            {"format": "html", "analysis_ids": ["test"]},
            {"test": {"results": mock_results[0]}},
            temp_dir,
        )
        
        assert (temp_dir / result["filename"]).exists()
        content = (temp_dir / result["filename"]).read_text()
        assert "Niarb Analysis Results" in content
    
    def test_pdf_export(self, temp_dir):
        from api.export import generate_export
        
        mock_results = [{
            "metrics": {"accuracy": 0.85, "aucRoc": 0.90},
            "significantRegions": [
                {"regionId": 1, "regionName": "Test Region", "effectSize": 0.15, "pValue": 0.01, "direction": "increase", "description": "test"}
            ],
            "summary": "Test analysis completed.",
        }]
        
        result = generate_export(
            {"format": "pdf", "analysis_ids": ["test"], "include_statistics": True, "include_summary": True},
            {"test": {"results": mock_results[0]}},
            temp_dir,
        )
        
        assert "download_url" in result
        assert "filename" in result
        assert (temp_dir / result["filename"]).exists()


# ===== NIfTI Loader Tests =====

class TestNiftiLoader:
    """Tests for NIfTI file loading."""
    
    def test_load_3d_volume(self, synthetic_3d_volume):
        img = nib.load(synthetic_3d_volume)
        data = img.get_fdata()
        
        assert data.ndim == 3
        assert data.shape == (64, 64, 64)
        assert data.dtype == np.float32 or data.dtype == np.float64
    
    def test_load_4d_volume(self, synthetic_4d_volume):
        img = nib.load(synthetic_4d_volume)
        data = img.get_fdata()
        
        assert data.ndim == 4
        assert data.shape[3] == 20  # 20 timepoints
    
    def test_affine_matrix(self, synthetic_3d_volume):
        img = nib.load(synthetic_3d_volume)
        affine = img.affine
        
        assert affine.shape == (4, 4)
        assert affine[3, 3] == 1


# ===== Plotting Tests =====

class TestPlotting:
    """Tests for plot generation."""
    
    def test_confusion_matrix_plot(self, temp_dir):
        from pipelines.plotting import set_plot_context, plot_confusion_matrix
        
        set_plot_context(temp_dir, "test_task")
        cm = [[15, 3], [2, 20]]
        
        url = plot_confusion_matrix(cm, ["Group A", "Group B"])
        
        assert url
        assert ".png" in url
    
    def test_metrics_summary_plot(self, temp_dir):
        from pipelines.plotting import set_plot_context, plot_metrics_summary
        
        set_plot_context(temp_dir, "test_task")
        metrics = {"accuracy": 0.85, "precision": 0.83, "recall": 0.80, "f1Score": 0.82}
        
        url = plot_metrics_summary(metrics)
        
        assert url
        assert ".png" in url
