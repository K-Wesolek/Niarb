"""
Offline asset loader — serves bundled standard-space templates and cortical
surfaces shipped under backend/data/ so the app works with no network access.

Bundled assets:
  - backend/data/templates/mni152_2mm.nii.gz  (nilearn MNI152 2mm template)
  - backend/data/surfaces/fsaverage5_pial_{left,right}.gii.gz  (fsaverage5 pial)

All loaders prefer the bundled copy and only fall back to nilearn (which may
need a network/cache) if the bundled file is missing.
"""
import logging
from pathlib import Path

logger = logging.getLogger("neurovis.atlas.offline")

_DATA_DIR = Path(__file__).parent.parent / "data"
TEMPLATES_DIR = _DATA_DIR / "templates"
SURFACES_DIR = _DATA_DIR / "surfaces"

MNI152_2MM_PATH = TEMPLATES_DIR / "mni152_2mm.nii.gz"
FSAVERAGE5_PIAL = {
    "left": SURFACES_DIR / "fsaverage5_pial_left.gii.gz",
    "right": SURFACES_DIR / "fsaverage5_pial_right.gii.gz",
}


def get_mni152_template_path() -> str | None:
    """Path to the bundled MNI152 2mm template, or None if unavailable."""
    if MNI152_2MM_PATH.exists() and MNI152_2MM_PATH.stat().st_size > 0:
        return str(MNI152_2MM_PATH)
    return None


def load_mni152_template(resolution: int = 2):
    """Load the MNI152 template as a nibabel image.

    Prefers the bundled 2mm copy; falls back to nilearn.datasets only if the
    bundled file is missing (may require network/cache).
    """
    import nibabel as nib

    path = get_mni152_template_path()
    if path is not None:
        return nib.load(path)

    logger.warning(
        "Bundled MNI152 template missing at %s; falling back to nilearn "
        "(may require network).", MNI152_2MM_PATH
    )
    from nilearn.datasets import load_mni152_template as _nilearn_mni
    return _nilearn_mni(resolution=resolution)


def get_fsaverage5_pial_paths() -> dict | None:
    """Return {'left': path, 'right': path} for bundled fsaverage5 pial GIFTI.

    Returns None if either hemisphere is missing.
    """
    left = FSAVERAGE5_PIAL["left"]
    right = FSAVERAGE5_PIAL["right"]
    if (
        left.exists() and left.stat().st_size > 0
        and right.exists() and right.stat().st_size > 0
    ):
        return {"left": str(left), "right": str(right)}
    return None


def load_fsaverage5_pial():
    """Load fsaverage5 pial surface as ({'left':(verts,faces)}, ...) per hemi.

    Returns dict: {'left': (coords, faces), 'right': (coords, faces)} as numpy
    arrays, or None if the bundled surfaces are unavailable.
    """
    import numpy as np
    import nibabel as nib

    paths = get_fsaverage5_pial_paths()
    if paths is None:
        return None

    out = {}
    for side, p in paths.items():
        g = nib.load(p)
        coords = np.asarray(g.darrays[0].data, dtype=np.float32)
        faces = np.asarray(g.darrays[1].data, dtype=np.int64)
        out[side] = (coords, faces)
    return out
