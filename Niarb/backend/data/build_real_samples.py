"""
Build the bundled *real* sample datasets (run once by a developer, offline).

Source: OpenNeuro ds000003 "Rhyme judgment" (Xue & Poldrack), sub-01 — released
under the Public Domain Dedication and License (PDDL 1.0), so it may be
redistributed inside Niarb. Both the raw BIDS files and the fMRIPrep
derivatives of the SAME subject are used, so a student can compare a raw scan
against a cleaned one of the same brain.

Outputs (backend/data/samples/real/):

  raw_T1w.nii.gz          raw anatomical T1 with skull, neck and bias field —
                          for practising preprocessing (brain extraction, bias
                          field correction, normalisation).
  raw_bold.nii.gz         raw 4D BOLD, native space, first 120 volumes —
                          for practising fMRI preprocessing (motion correction,
                          slice timing, denoising).
  clean_bold_mni.nii.gz   the same run after fMRIPrep (MNI152NLin2009cAsym),
                          resampled to 4 mm, masked to the brain and denoised
                          with nilearn.image.clean_img (6 motion parameters +
                          WM + CSF, linear detrend, 0.008 Hz high-pass); the
                          voxel mean is added back so intensities stay
                          BOLD-like. For visualisation and connectivity.

  mni152_brain_2mm.nii.gz the bundled skull-stripped MNI152 template
                          (templates/mni152_2mm.nii.gz), copied here so every
                          sample lives under the served samples root.

Usage:
    .venv/bin/python backend/data/build_real_samples.py /path/to/ds000003
"""
from __future__ import annotations

import sys
from pathlib import Path

import numpy as np
import nibabel as nib
import pandas as pd

OUT = Path(__file__).parent / "samples" / "real"
N_VOLUMES = 120
TR = 2.0


def main(bids_root: Path) -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    sub = bids_root / "sub-01"
    prep = bids_root / "derivatives" / "fmriprep" / "sub-01"

    # 1. raw T1 — copied byte-for-byte, it is already small.
    t1 = nib.load(str(sub / "anat" / "sub-01_T1w.nii.gz"))
    nib.save(t1, str(OUT / "raw_T1w.nii.gz"))

    # 2. raw BOLD — first N volumes, header (TR, orientation) untouched.
    bold = nib.load(str(sub / "func" / "sub-01_task-rhymejudgment_bold.nii.gz"))
    raw = bold.slicer[..., :N_VOLUMES]
    raw.header.set_xyzt_units("mm", "sec")
    raw.header["pixdim"][4] = TR
    nib.save(raw, str(OUT / "raw_bold.nii.gz"))

    # 3. cleaned BOLD — fMRIPrep output, then nilearn denoising.
    from nilearn.image import clean_img, math_img, mean_img, resample_img

    func = prep / "func"
    pre = nib.load(str(func / "sub-01_task-rhymejudgment_space-MNI152NLin2009cAsym_desc-preproc_bold.nii.gz"))
    pre = pre.slicer[..., :N_VOLUMES]
    target = np.diag([4.0, 4.0, 4.0, 1.0])
    target[:3, 3] = pre.affine[:3, 3]
    pre4 = resample_img(pre, target_affine=target, interpolation="continuous",
                        force_resample=True, copy_header=True)
    mask = nib.load(str(func / "sub-01_task-rhymejudgment_space-MNI152NLin2009cAsym_desc-brain_mask.nii.gz"))
    mask4 = resample_img(mask, target_affine=pre4.affine, target_shape=pre4.shape[:3],
                         interpolation="nearest", force_resample=True, copy_header=True)
    mask4 = math_img("img > 0.5", img=mask4)

    conf = pd.read_csv(func / "sub-01_task-rhymejudgment_desc-confounds_regressors.tsv", sep="\t")
    cols = ["trans_x", "trans_y", "trans_z", "rot_x", "rot_y", "rot_z", "white_matter", "csf"]
    confounds = conf[cols].iloc[:N_VOLUMES].fillna(0.0).to_numpy()

    mean = mean_img(pre4, copy_header=True)
    cleaned = clean_img(pre4, detrend=True, standardize=False, confounds=confounds,
                        high_pass=0.008, t_r=TR, mask_img=mask4)
    data = cleaned.get_fdata(dtype=np.float32) + mean.get_fdata(dtype=np.float32)[..., None]
    data *= np.asarray(mask4.dataobj, dtype=np.float32)[..., None]
    out = nib.Nifti1Image(data.astype(np.float32), pre4.affine)
    out.header.set_xyzt_units("mm", "sec")
    out.header["pixdim"][4] = TR
    out.set_data_dtype(np.int16)  # nibabel picks scl_slope, keeps the file small
    nib.save(out, str(OUT / "clean_bold_mni.nii.gz"))

    import shutil

    shutil.copyfile(Path(__file__).parent / "templates" / "mni152_2mm.nii.gz",
                    OUT / "mni152_brain_2mm.nii.gz")

    for p in sorted(OUT.glob("*.nii.gz")):
        img = nib.load(str(p))
        print(f"{p.name}: shape={img.shape} size={p.stat().st_size / 1e6:.1f} MB")


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    main(Path(sys.argv[1]))
