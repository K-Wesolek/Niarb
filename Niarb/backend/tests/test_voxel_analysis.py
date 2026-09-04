"""Voxel-level connectivity: seed correlation map (+threshold) and voxel
time-series extraction. Fully offline, synthetic 4D fixtures."""
import sys
from pathlib import Path

import numpy as np
import nibabel as nib
import pytest

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from pipelines.voxel_analysis import (  # noqa: E402
    seed_voxel_correlation,
    voxel_timeseries,
    NotFourDimensional,
)


@pytest.fixture
def corr_4d(tmp_path):
    """4D volume where a cluster shares the seed's signal and another region is
    anticorrelated, over independent noise elsewhere."""
    rng = np.random.default_rng(0)
    nx, ny, nz, nt = 12, 12, 6, 40
    data = rng.standard_normal((nx, ny, nz, nt)).astype(np.float32) * 0.3
    base = np.sin(np.linspace(0, 6 * np.pi, nt)).astype(np.float32)
    # Seed + a correlated cluster near it.
    for (i, j, k) in [(2, 2, 2), (3, 2, 2), (2, 3, 2)]:
        data[i, j, k, :] += 3 * base
    # An anticorrelated region.
    data[8, 8, 3, :] += -3 * base
    # A flat "background" region (constant over time) -> no signal -> NaN in map.
    data[0, 0, 0, :] = 5.0
    img = nib.Nifti1Image(data, np.eye(4))
    p = tmp_path / "corr.nii.gz"
    nib.save(img, str(p))
    return str(p)


def test_seed_correlation_finds_correlated_cluster(corr_4d, tmp_path):
    res = seed_voxel_correlation(corr_4d, [2, 2, 2], threshold=0.0, output_dir=tmp_path)
    assert Path(res["output_path"]).exists()
    rmap = nib.load(res["output_path"]).get_fdata()

    # Seed correlates with itself perfectly.
    assert rmap[2, 2, 2] == pytest.approx(1.0, abs=1e-5)
    # Nearby cluster is strongly positive; the planted region is strongly negative.
    assert rmap[3, 2, 2] > 0.7
    assert rmap[8, 8, 3] < -0.7
    assert res["r_min"] < -0.5


def test_map_keeps_full_brain_r_threshold_only_counts(corr_4d, tmp_path):
    # The saved map is NOT baked with the threshold — it keeps the real r for
    # every brain voxel (background is NaN). The threshold only changes the
    # reported suprathreshold count; the viewer applies it as a display cutoff.
    res_hi = seed_voxel_correlation(corr_4d, [2, 2, 2], threshold=0.8, output_dir=tmp_path)
    res_lo = seed_voxel_correlation(corr_4d, [2, 2, 2], threshold=0.2, output_dir=tmp_path)
    rmap = nib.load(res_hi["output_path"]).get_fdata()

    brain = rmap[~np.isnan(rmap)]
    assert brain.size > 0
    # Weak correlations are STILL present in the map (not zeroed by threshold).
    assert np.any(np.abs(brain) < 0.5)
    # Flat background voxel is transparent (NaN), not colored.
    assert np.isnan(rmap[0, 0, 0])
    # Higher threshold counts fewer suprathreshold voxels.
    assert res_hi["n_voxels_suprathreshold"] < res_lo["n_voxels_suprathreshold"]
    assert res_hi["f_peak"] > 0


def test_seed_correlation_rejects_3d(tmp_path):
    p = tmp_path / "s3d.nii.gz"
    nib.save(nib.Nifti1Image(np.zeros((5, 5, 5), np.float32), np.eye(4)), str(p))
    with pytest.raises(NotFourDimensional):
        seed_voxel_correlation(p, [1, 1, 1])


def test_voxel_timeseries_and_pairwise_r(corr_4d):
    out = voxel_timeseries(corr_4d, [[2, 2, 2], [3, 2, 2], [8, 8, 3]])
    assert out["n_timepoints"] == 40
    assert len(out["series"]) == 3
    assert len(out["series"][0]["values"]) == 40
    # First two are positively correlated.
    assert out["pairwise_r"] > 0.7


def test_voxel_out_of_bounds(corr_4d):
    with pytest.raises(IndexError):
        voxel_timeseries(corr_4d, [[999, 0, 0]])
