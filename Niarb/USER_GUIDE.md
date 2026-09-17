# Niarb — User Guide

How to operate the app, stage by stage. This guide covers **basic** and **advanced** features.
For architecture and APIs, see [TECHNICAL.md](TECHNICAL.md).

Niarb is a **linear‑but‑revisitable workflow**. You can always go back to an earlier stage; the
navigation sidebar lets you jump between stages. Everything you do is recorded (see *Dashboard &
Export*).

---

## 0. Before you start

- **Backend running?** The science runs in a local Python server (`http://localhost:8645`). The top
  of the app shows a connection status. If it says *backend not connected*, start it (see the
  README quick start). Bundled sample datasets and atlases work fully **offline**.
- **A note on data.** Your original files are **never modified**. Every preprocessing step writes a
  **new** file into the output folder you choose.

---

## 1. Setup — load and assign files

**Basic**
- **Load files:** drag & drop `.nii` / `.nii.gz` (or DICOM), or click *Browse Files*.
- **Try a sample:** use a bundled dataset (a structural T1 and a resting‑state fMRI) to explore
  without your own data.
- **Modality auto‑detect:** Niarb decides *structural (3D)* vs *fMRI (4D)* from the image
  dimensions. You can override the assignment.

**Advanced**
- **Folder upload:** select a whole folder; subfolder names become **group labels**.
- **Group assignment:** assign subjects to groups manually, from a **TSV/CSV** mapping, from
  subfolder names, or auto‑detected from filename patterns.

---

## 2. Preprocessing — make the data cleaner (and see it happen)

**Choose an output folder first.** Type a path or click **Choose…** (native folder picker). Leave it
empty to use the default managed folder (`~/niarb-output/preprocessed`). All outputs land there;
originals stay put.

### Two modes

- **Step‑by‑step:** pick one step, run it, and inspect the result. The output becomes a new file you
  can feed into the next step. File names accumulate flags so the pipeline is legible on disk, e.g.
  `sub → sub_nr (denoised) → sub_nr_sm (smoothed)`.
- **Automatic:** run the recommended standard pipeline for the modality in one go, then scrub
  through how the volume evolved, step by step.

### The steps

Steps are **gated by modality**. 4D‑only operations (slice timing, motion correction, temporal
filtering, denoising) are disabled on 3D structural data and shown as **skipped, with a reason** —
never silently faked.

| Step | Flag | Applies to | What it does |
|------|------|-----------|--------------|
| Quality Check | `qc` | both | Measures SNR, motion, artifacts (doesn't change data). |
| Bias Field Correction | `bf` | both (esp. structural) | Removes low‑frequency intensity inhomogeneity. |
| Slice Timing | `stc` | fMRI | Aligns slices acquired at different times within a TR. |
| Motion Correction | `mc` | fMRI | Realigns volumes across time (center‑of‑mass). |
| **Denoising** | `nr` | fMRI | Confound regression (detrend + CompCor‑style components). |
| Spatial Smoothing | `sm` | both | Gaussian blur to raise SNR. |
| Temporal Filtering | `tf` | fMRI | Band‑pass to remove drift & physiological noise. |
| Skull Stripping | `bet` | both | Removes non‑brain tissue. |
| Tissue Segmentation | `seg` | both (structural) | K‑means CSF / gray / white matter. |
| Normalization | `norm` | both | Resample into MNI152 space. |
| Registration | `reg` | both | Align to a reference template. |
| Distortion Correction | `dc` | needs a fieldmap | Skipped with a reason when no fieldmap is present. |

### For every step you get

- A **before/after preview** and a short **"what should have happened"** note.
- **Metrics** proving the data changed (e.g. denoising reports the temporal‑variance reduction).
- A **live progress bar with ETA** while it runs; a dismissable summary card when it's done.

Every output file is openable in the Visualization viewer.

---

## 3. Visualization — the core

Open any file — raw, preprocessed, or intermediate.

**Basic**
- **2D viewer** (NiiVue) with orthogonal slices and a movable crosshair; **3D** rendering.
- **BOLD signal chart** for 4D data: the time series at the crosshair, with a play button to
  animate timepoints.
- **Colormaps** and overlay opacity in the controls panel.

**Advanced**
- **Atlases:** toggle an atlas overlay and pick from **AAL, AICHA, NatBrainLab, Harvard‑Oxford,
  Destrieux**. The atlas **colors each region** on the brain, and a panel shows **which region the
  crosshair is currently on**.
- **Load an external overlay** from disk (e.g. an FSL/MRIcron statistical map) — the **Layers**
  button opens a native file picker.
- **Multi‑panel comparison** (up to 4 files side by side).

---

## 4. Analysis — functional connectivity & statistics

Analysis is the **Visualization page plus a Functional Connectivity panel** (shown under the viewer
for 4D data). It is **descriptive/inferential statistics — no machine learning required**.

### Pick a voxel

Two ways, interchangeable:
- **Click the brain** — the crosshair (and its coordinates) update live.
- **Type coordinates** — enter x / y / z and press **Go**; the crosshair jumps there.

### Seed → voxel correlation (an "F" map)

1. Set the **seed** (from the crosshair).
2. Click **Compute F‑map**. Niarb correlates the seed's BOLD time series with **every** voxel
   (Pearson r), and reports: voxels kept, peak r, peak F, and the r range — each with a
   plain‑language explanation.
3. Click **Show F‑map on brain** to overlay it. **Warm = positive correlation, cool = negative
   (anticorrelated).** A legend explains the colors.
4. **Drag the threshold slider** — the map updates **live** (FSLeyes‑style): only voxels correlated
   at |r| ≥ threshold stay visible; the rest are transparent, so you see the map *on the brain*, not
   a tinted background.

> **Tip:** on **unpreprocessed** data, a strong global signal makes almost everything correlate, so
> the map looks like a big blob. **Run Denoising first**, and/or **raise the threshold**, to get a
> focal, meaningful map.

### Voxel ↔ voxel

Capture **Voxel A** and **Voxel B** from the crosshair, then **Compare**. You get:
- both **BOLD time series** on one shared intensity axis (directly comparable), and
- their **Pearson r** — near ±1 means they rise and fall together (functional connectivity).

An info panel explains **what Pearson correlation is and what it means for the scan**.

---

## 5. Dashboard & Export

- As you work, a **Results dashboard** records preprocessing stats, QC, statistical maps and plots.
- In parallel, a **reproducible notebook** is written and can be exported as **`.py` / `.ipynb` /
  `.sh` / `.md`**, plus an **HTML** results overview.
- The dashboard is **block‑editable** — reorder or delete items (e.g. a plot you ran twice).

The intent: leave with **clean, reproducibly‑prepared data** and a script you can run yourself or
carry into a downstream analysis pipeline.

---

## Troubleshooting

| Symptom | Likely cause / fix |
|---------|--------------------|
| "Failed to load atlas" | Backend not running, or running on an interpreter without `nibabel`/`nilearn`. Restart the backend with the correct Python. |
| F‑map overlay looks like a big colored blob | Data isn't denoised (global signal) — run **Denoising** and/or raise the **threshold**. |
| Preprocessing seems stuck | Check the progress bar / ETA; the backend runs steps in a worker thread. Very large 4D files take time. |
| Charts show black text in dark mode | Fixed in recent versions; refresh the app. |
| Desktop window won't launch | Use the browser at `http://localhost:5173` (the frontend has no hard desktop dependency). |
