# Niarb

**Desktop fMRI/MRI preprocessing, analysis and visualisation, built for learning.**

Niarb is for neuroscience students and early-career researchers. You load a scan, clean it
step by step, and see what each step did to the data (before/after views, QC plots and a
plain-language note). Then you explore the result in a 2D/3D viewer with atlases, ROIs and
connectivity. Everything you do is recorded as a reproducible notebook.

It does not try to replace FSL. Its job is to make the process easy to follow.

---

## Install (Debian / Ubuntu)

Download `niarb_1.0.0_amd64.deb` from
[Releases](https://github.com/K-Wesolek/Niarb/releases/latest) and install it:

```bash
sudo apt install ./niarb_1.0.0_amd64.deb   # the ./ makes apt also pull in GTK, NSS, ...
niarb                                      # or open "Niarb" from the application menu
```

Python, all libraries, atlases and sample data are bundled, so nothing is downloaded at
runtime. The download is ~265 MB and it takes ~950 MB once installed. Uninstall with
`sudo apt remove niarb`.

## Run from source

```bash
cd Niarb
./niarb              # build if needed, start the backend, open the desktop window
./niarb --install    # optional: add Niarb to the application menu
```

The first-time setup (Python 3.10 venv + `bun install`), the dev mode with hot reload and the
`.deb` / AppImage builds are covered in [`Niarb/README.md`](Niarb/README.md).

---

## What it does

| Stage | |
|---|---|
| **Upload** | Load NIfTI/DICOM files, detect the modality (3D T1 vs 4D BOLD), or open a bundled sample |
| **Preprocessing** | Brain extraction, slice timing, motion correction, segmentation, coregistration, normalisation, smoothing. Step-by-step or automatic, with a QC plot for each step |
| **Denoising** | Band-pass filtering, confound regression, outlier (FD/DVARS) detection with an explanation for each flagged frame |
| **Visualize** | NiiVue 2D + 3D, up to two panels, overlay manager, Harvard-Oxford (adjustable threshold), Yeo, AAL and more; ROI by voxel, circle or parcel |
| **Notebook** | Seed-to-voxel, seed-to-seed and region × region connectivity, correlation/F-maps and plots. It also records every step with the exact library call used |
| **Export** | HTML report; notebook as `.ipynb` / `.py` / `.sh` / `.md` |
| **Edu 3D Brain** | Clickable cortical regions and brain networks for learning |

## Principles

- **Processing is real.** Every step changes the data. A step that does not apply to the
  modality is marked `skipped` with the reason, never faked.
- **Originals are never modified.** Each step writes a new file with a suffix flag:
  `sub-01.nii.gz → sub-01_mc.nii.gz → sub-01_mc_sm.nii.gz`.
- **Reproducible.** The session can be exported as a runnable script or notebook.
- **Offline-first.** Atlases, the MNI152 template, surfaces and samples are bundled.

## Stack

Electrobun / Electron shell · React + Three.js + NiiVue · Tailwind · FastAPI + nibabel /
nilearn / numpy / scipy · tests: pytest (backend) + vitest (frontend)

```bash
cd Niarb
(cd backend && ../.venv/bin/python -m pytest -q)   # backend tests (offline)
bun run test                                       # frontend tests
```

## Repository

```
Niarb/            the application (frontend, backend, packaging, docs)
  README.md       full setup, build and layout
  USER_GUIDE.md   how to use each stage
  TECHNICAL.md    architecture and API
niarb_vs_fsl/     one-subject sanity check of Niarb against FSL (not a validation)
sub-019/          sample BIDS subject (T1w, rest BOLD, DWI, fieldmaps)
CLAUDE.md         product spec
```
