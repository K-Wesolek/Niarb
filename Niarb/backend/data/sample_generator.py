"""
Bundled sample dataset generator.

Builds two small, offline example datasets so the app works with zero user
data:

  (A) structural T1  -> backend/data/samples/sample_t1.nii.gz
  (B) 4D resting fMRI -> backend/data/samples/sample_rest_4d.nii.gz

No real small resting-state dataset is obtainable offline here, so the 4D
fMRI is *synthesised on the real AAL 2mm MNI grid*: each AAL region gets its
own structured low-frequency BOLD-like signal plus noise, and several region
groups share latent signals so functional connectivity is non-trivial and
scientifically interpretable (not random). The structural T1 is derived from
the bundled MNI152 template.

Files are generated lazily on first request and then reused (idempotent).
"""
from __future__ import annotations

import logging
from pathlib import Path

import numpy as np
import nibabel as nib

logger = logging.getLogger("neurovis.samples")

SAMPLES_DIR = Path(__file__).parent / "samples"
ATLASES_DIR = Path(__file__).parent / "atlases"
TEMPLATES_DIR = Path(__file__).parent / "templates"

SAMPLE_T1 = SAMPLES_DIR / "sample_t1.nii.gz"
SAMPLE_REST = SAMPLES_DIR / "sample_rest_4d.nii.gz"

REST_TIMEPOINTS = 36


def _aal_img():
    return nib.load(str(ATLASES_DIR / "aal.nii.gz"))


def _build_t1() -> Path:
    """Structural T1 derived (downsampled) from the bundled MNI152 template."""
    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    mni = nib.load(str(TEMPLATES_DIR / "mni152_2mm.nii.gz"))
    data = np.asarray(mni.dataobj, dtype=np.float32)
    # Downsample by 2x to keep it tiny while remaining a real anatomical image
    ds = data[::2, ::2, ::2]
    affine = mni.affine.copy()
    affine[:3, :3] *= 2.0
    # Scale to typical T1 intensity range
    ds = (ds / (ds.max() or 1.0) * 1000.0).astype(np.float32)
    img = nib.Nifti1Image(ds, affine)
    img.header.set_xyzt_units("mm")
    nib.save(img, str(SAMPLE_T1))
    logger.info("Generated sample T1 %s shape=%s", SAMPLE_T1, ds.shape)
    return SAMPLE_T1


def _region_timeseries(n_regions: int, n_t: int, seed: int,
                        effect: float = 0.0) -> np.ndarray:
    """Generate (n_t x n_regions) structured BOLD-like signals.

    A handful of latent networks drive correlated low-frequency activity
    across region clusters so connectivity is meaningful. ``effect`` shifts
    a subset of regions' signal power (used to create separable groups).
    """
    rng = np.random.RandomState(seed)
    t = np.linspace(0, 2 * np.pi * 6, n_t)
    n_networks = 5
    latents = np.stack([
        np.sin(t * (0.5 + 0.3 * k) + rng.uniform(0, np.pi))
        for k in range(n_networks)
    ], axis=1)  # (n_t x n_networks)

    ts = np.zeros((n_t, n_regions), dtype=np.float32)
    for r in range(n_regions):
        net = r % n_networks
        loading = 0.8 + 0.2 * rng.rand()
        sig = latents[:, net] * loading
        # Effect: boost a contiguous subset of regions for one group
        if effect and (r % n_networks == 0):
            sig = sig * (1.0 + effect)
        noise = rng.randn(n_t) * 0.5
        ts[:, r] = sig + noise
    return ts


def _build_rest_4d() -> Path:
    """4D resting fMRI synthesised on the real AAL 2mm MNI grid."""
    SAMPLES_DIR.mkdir(parents=True, exist_ok=True)
    aal = _aal_img()
    # Spatially downsample the AAL label grid 3x (2mm -> 6mm) so the bundled
    # 4D file stays a few MB. NiftiLabelsMasker resamples the atlas to this
    # data grid (resampling_target="data"), so real AAL parcellation is
    # still recovered for connectivity.
    labels = np.asarray(aal.dataobj)[::3, ::3, ::3]
    affine = aal.affine.copy()
    affine[:3, :3] *= 3.0
    values = sorted(int(v) for v in np.unique(labels) if v != 0)
    n_regions = len(values)
    n_t = REST_TIMEPOINTS

    ts = _region_timeseries(n_regions, n_t, seed=42)

    shape = labels.shape
    vol = np.zeros((*shape, n_t), dtype=np.float32)
    baseline = 800.0
    for i, v in enumerate(values):
        mask = labels == v
        # region BOLD = baseline + scaled structured signal
        vol[mask, :] = baseline + ts[:, i] * 30.0
    # Add mild background noise inside the brain only
    brain = labels != 0
    vol[brain, :] += np.random.RandomState(7).randn(*vol[brain, :].shape) * 5.0

    # Store as int16 to keep the bundled file small (a few MB)
    vol_i16 = np.clip(vol, 0, 32767).astype(np.int16)
    img = nib.Nifti1Image(vol_i16, affine)
    img.header.set_xyzt_units("mm", "sec")
    img.header["pixdim"][4] = 2.0  # TR = 2s
    nib.save(img, str(SAMPLE_REST))
    logger.info("Generated sample 4D rest %s shape=%s", SAMPLE_REST, vol_i16.shape)
    return SAMPLE_REST


def ensure_samples() -> None:
    """Generate any missing bundled sample files (idempotent)."""
    if not SAMPLE_T1.exists() or SAMPLE_T1.stat().st_size == 0:
        _build_t1()
    if not SAMPLE_REST.exists() or SAMPLE_REST.stat().st_size == 0:
        _build_rest_4d()


REAL_DIR = SAMPLES_DIR / "real"
# A copy of templates/mni152_2mm.nii.gz, kept under the served samples root.
MNI152_BRAIN = REAL_DIR / "mni152_brain_2mm.nii.gz"

#: The four datasets a student meets on the Setup page. Real scans from
#: OpenNeuro ds000003 (PDDL 1.0, rebuilt by build_real_samples.py) plus the
#: bundled skull-stripped MNI152 template. Order = order on screen.
FEATURED_SAMPLES = [
    {
        "id": "mni152_brain",
        "name": "MNI152 brain template (cleaned)",
        "modality": "structural",
        "path": MNI152_BRAIN,
        "stage": "clean",
        "use_for": "overlay",
        "description": (
            "The standard MNI152 2 mm T1 template, already skull-stripped. Add it "
            "as an overlay to see where your scan sits in standard space."
        ),
    },
    {
        "id": "raw_t1",
        "name": "Raw structural T1 (with skull)",
        "modality": "structural",
        "path": REAL_DIR / "raw_T1w.nii.gz",
        "stage": "raw",
        "use_for": "preprocessing",
        "description": (
            "A real, unprocessed T1 anatomical scan (OpenNeuro ds000003, sub-01): "
            "skull, neck and coil shading still in. Practise brain extraction, "
            "bias-field correction and normalisation on it."
        ),
    },
    {
        "id": "raw_bold",
        "name": "Raw fMRI run (4D, not cleaned)",
        "modality": "fmri_4d",
        "path": REAL_DIR / "raw_bold.nii.gz",
        "stage": "raw",
        "use_for": "preprocessing",
        "description": (
            "The same subject's raw BOLD run in scanner space (120 volumes, TR 2 s): "
            "head motion, drifts and noise untouched. Practise motion correction, "
            "slice timing and denoising."
        ),
    },
    {
        "id": "clean_bold",
        "name": "Cleaned fMRI run (4D, MNI space)",
        "modality": "fmri_4d",
        "path": REAL_DIR / "clean_bold_mni.nii.gz",
        "stage": "clean",
        "use_for": "visualization",
        "description": (
            "The same run after fMRIPrep, resampled to 4 mm MNI space and denoised "
            "(motion + WM/CSF regression, detrend, 0.008 Hz high-pass). Ready for "
            "atlases, seed maps and connectivity."
        ),
    },
]


def list_samples() -> list[dict]:
    """Return metadata for the bundled samples (id/name/modality/path/desc).

    ``featured`` samples are the real datasets shown on the Setup page; the two
    tiny synthetic ones stay listed for the test-suite and quick smoke checks.
    """
    ensure_samples()
    featured = [
        {**s, "path": str(s["path"]), "featured": True}
        for s in FEATURED_SAMPLES
        if Path(s["path"]).exists()
    ]
    return featured + [
        {
            "id": "sample_t1",
            "name": "Example structural T1 (MNI152-derived)",
            "modality": "structural",
            "path": str(SAMPLE_T1),
            "featured": False,
            "stage": "synthetic",
            "use_for": "testing",
            "description": (
                "A small downsampled structural T1 anatomical image derived "
                "from the standard MNI152 template. Use for viewing and "
                "structural analysis."
            ),
        },
        {
            "id": "sample_rest_fmri",
            "name": "Example resting-state fMRI (4D)",
            "modality": "fmri_rest",
            "path": str(SAMPLE_REST),
            "featured": False,
            "stage": "synthetic",
            "use_for": "testing",
            "description": (
                f"A short ({REST_TIMEPOINTS}-timepoint) 4D resting-state fMRI "
                "on the real AAL 2mm MNI grid with structured network signals. "
                "Use for preprocessing and functional connectivity."
            ),
        },
    ]


def get_sample(sample_id: str) -> dict | None:
    for s in list_samples():
        if s["id"] == sample_id:
            return s
    return None


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO)
    ensure_samples()
    for s in list_samples():
        print(s["id"], s["modality"], s["path"])
