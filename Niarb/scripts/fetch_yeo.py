#!/usr/bin/env python3
"""Dev-time only: bundle the Yeo 2011 7- and 17-network parcellations.

Run by hand, with network access:

    .venv/bin/python scripts/fetch_yeo.py

Writes into ``backend/data/atlases/``:

    yeo_7.nii.gz  / yeo_7.txt
    yeo_17.nii.gz / yeo_17.txt

Both volumes are resampled (nearest neighbour) onto the bundled
Harvard-Oxford 2 mm MNI152 grid so every bundled atlas shares one grid.
The label files are ``index<TAB>name<TAB>#RRGGBB``; the colours come from
nilearn's Yeo look-up table, i.e. the canonical Yeo palette.

The running app never executes this script -- Niarb is offline at runtime.
"""
from __future__ import annotations

import pathlib
import sys

import nibabel as nib
import numpy as np
from nilearn import datasets
from nilearn.image import resample_to_img

ROOT = pathlib.Path(__file__).resolve().parent.parent
OUT = ROOT / "backend" / "data" / "atlases"
GRID = OUT / "harvard_oxford.nii.gz"
DOWNLOAD_DIR = pathlib.Path("/tmp/niarb_yeo_download")

# Canonical network names. Yeo et al. (2011), J Neurophysiol 106:1125-1165.
# The 17-network names follow the CBIG / Schaefer convention.
YEO_7_NAMES = [
    "Visual",
    "Somatomotor",
    "Dorsal Attention",
    "Ventral Attention",
    "Limbic",
    "Frontoparietal",
    "Default",
]

YEO_17_NAMES = [
    "Visual Central",
    "Visual Peripheral",
    "Somatomotor A",
    "Somatomotor B",
    "Dorsal Attention A",
    "Dorsal Attention B",
    "Salience / Ventral Attention A",
    "Salience / Ventral Attention B",
    "Limbic B (OFC)",
    "Limbic A (Temporal Pole)",
    "Control C",
    "Control A",
    "Control B",
    "Temporal Parietal",
    "Default D (Auditory)",
    "Default C",
    "Default A",
]


def _hex_to_rgb(value: str) -> tuple[int, int, int]:
    value = value.lstrip("#")
    return tuple(int(value[i:i + 2], 16) for i in (0, 2, 4))  # type: ignore[return-value]


def bundle(n_networks: int, names: list[str]) -> None:
    out_stem = f"yeo_{n_networks}"
    atlas = datasets.fetch_atlas_yeo_2011(
        data_dir=str(DOWNLOAD_DIR), n_networks=n_networks, thickness="thick", verbose=1
    )

    src = nib.load(str(atlas["maps"]))
    arr = np.asarray(src.dataobj).squeeze().astype("int16")
    src3 = nib.Nifti1Image(arr, src.affine)

    grid = nib.load(str(GRID))
    out = resample_to_img(
        src3, grid, interpolation="nearest", force_resample=True, copy_header=True
    )
    data = np.asarray(out.dataobj).astype("uint8")
    nib.save(nib.Nifti1Image(data, out.affine), str(OUT / f"{out_stem}.nii.gz"))

    present = sorted(int(v) for v in np.unique(data) if v != 0)
    if present != list(range(1, n_networks + 1)):
        raise SystemExit(
            f"{out_stem}: expected labels 1..{n_networks} after resampling, got {present}"
        )

    lut = atlas["lut"]
    lines = []
    for idx, name in enumerate(names, start=1):
        row = lut[lut["index"] == idx]
        colour = str(row["color"].iloc[0]) if len(row) else "#808080"
        lines.append(f"{idx}\t{name}\t{colour.lower()}")
    (OUT / f"{out_stem}.txt").write_text("\n".join(lines) + "\n", encoding="utf-8")

    print(
        f"{out_stem}: shape={data.shape} labels={len(present)} "
        f"size={(OUT / f'{out_stem}.nii.gz').stat().st_size / 1024:.0f} KB"
    )
    for line in lines:
        idx, name, colour = line.split("\t")
        print(f"   {idx:>2}  {name:<32s} {colour} {_hex_to_rgb(colour)}")


def main() -> int:
    if not GRID.exists():
        raise SystemExit(f"missing reference grid {GRID}")
    OUT.mkdir(parents=True, exist_ok=True)
    bundle(7, YEO_7_NAMES)
    bundle(17, YEO_17_NAMES)
    return 0


if __name__ == "__main__":
    sys.exit(main())
