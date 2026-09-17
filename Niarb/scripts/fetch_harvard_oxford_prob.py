#!/usr/bin/env python3
"""Dev-time only: bundle the PROBABILISTIC Harvard-Oxford cortical atlas.

Run by hand, with network access:

    .venv/bin/python scripts/fetch_harvard_oxford_prob.py

Writes ``backend/data/atlases/harvard_oxford_prob.nii.gz`` -- a 4D volume,
one probability map (0-100 %) per cortical region, on the same 2 mm MNI152
grid as the bundled maxprob parcellation.

This is what makes the "adjustable segmentation threshold" promise real:
the backend thresholds these maps into a label volume at request time
(``GET /atlas/harvard_oxford/nifti?threshold=NN``), instead of shipping one
frozen thr25 parcellation.

The running app never executes this script -- Niarb is offline at runtime.
"""
from __future__ import annotations

import pathlib
import sys

import nibabel as nib
import numpy as np
from nilearn import datasets

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "backend" / "data" / "atlases"
DOWNLOAD_DIR = pathlib.Path("/tmp/niarb_ho_download")


def main() -> int:
    OUT.mkdir(parents=True, exist_ok=True)
    atlas = datasets.fetch_atlas_harvard_oxford(
        "cort-prob-2mm", data_dir=str(DOWNLOAD_DIR), verbose=1
    )
    img = atlas["maps"] if not isinstance(atlas["maps"], str) else nib.load(atlas["maps"])
    data = np.asarray(img.dataobj)
    if data.ndim != 4:
        raise SystemExit(f"expected a 4D probabilistic atlas, got shape {data.shape}")

    # Probabilities are 0-100 in FSL's files; store them as uint8 so the
    # bundled file stays small (a percentage needs no more precision).
    if data.max() <= 1.0:
        data = data * 100.0
    data = np.clip(np.rint(data), 0, 100).astype("uint8")

    dest = OUT / "harvard_oxford_prob.nii.gz"
    out = nib.Nifti1Image(data, img.affine)
    out.header.set_xyzt_units("mm")
    nib.save(out, str(dest))

    maxprob = data.max(axis=3)
    print(f"harvard_oxford_prob: shape={data.shape} dtype={data.dtype} "
          f"size={dest.stat().st_size / 1024 / 1024:.1f} MB")
    for thr in (0, 10, 25, 50, 75):
        print(f"   threshold {thr:>3}% -> {(maxprob >= max(thr, 1)).sum():>7d} labelled voxels")
    return 0


if __name__ == "__main__":
    sys.exit(main())
