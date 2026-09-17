#!/usr/bin/env python3
"""Dev-time only: bundle the Destrieux 2009 region names.

Run by hand, with network access:

    .venv/bin/python scripts/fetch_destrieux_labels.py

The parcellation volume (``backend/data/atlases/destrieux.nii.gz``) is already
bundled; only the look-up table was still being fetched from nilearn at
runtime, which broke offline-first on a machine without ``~/nilearn_data``.
This writes ``backend/data/atlases/destrieux.txt`` (``index<TAB>name``) with
exactly the labels that actually occur in the bundled volume, so labels and
voxel values can never drift apart again.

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
VOLUME = OUT / "destrieux.nii.gz"
DOWNLOAD_DIR = pathlib.Path("/tmp/niarb_destrieux_download")


def main() -> int:
    if not VOLUME.exists():
        raise SystemExit(f"missing bundled volume {VOLUME}")

    present = {
        int(v)
        for v in np.unique(np.asarray(nib.load(str(VOLUME)).dataobj))
        if int(v) != 0
    }

    atlas = datasets.fetch_atlas_destrieux_2009(data_dir=str(DOWNLOAD_DIR), verbose=1)
    lut = atlas["lut"]

    lines = []
    for _, row in lut.iterrows():
        idx = int(row["index"])
        name = str(row["name"])
        if idx == 0 or name == "Background":
            continue
        if idx not in present:
            # e.g. the two Medial_wall entries, which carry no voxels.
            print(f"   skipping {idx:>4} {name} -- not present in the volume")
            continue
        lines.append(f"{idx}\t{name}")

    written = {int(line.split('\t')[0]) for line in lines}
    missing = present - written
    if missing:
        raise SystemExit(f"volume has values with no label: {sorted(missing)}")

    (OUT / "destrieux.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"destrieux.txt: {len(lines)} labels, values {min(written)}..{max(written)}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
