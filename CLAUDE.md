# CLAUDE.md — Niarb

---

## 1. What Niarb is

**Niarb** is a desktop neuroimaging application for loading, preprocessing, analyzing, and
visualizing fMRI/MRI data. It serves neuroscience **students and younger researchers** as both:

- an **educational tool** — explore brain regions, networks, connectivity, and *watch what each
  processing step actually does to the data*; and
- a **scientific analysis platform** — real preprocessing, statistical/correlation maps, functional
  connectivity, all reproducible.

**Mission:** lower the barrier to entry for fMRI analysis with a clean, modern, guided UX — the
opposite of heavy CLI tools (FSL, AFNI). Niarb does **not** try to replace FSL. It tries to make the
*process of refining and understanding the data* legible to someone learning it.

**Quality bar:** treat this as a product raising $1M. Every screen must be clear, uncluttered, and
intentional. UX excellence is a first-class requirement, not a finishing touch.

### Core value / MVP
The **interactive 3D + 2D brain visualization is the MVP and the heart of the app.** It works both as
an educational atlas (regions, networks) and as a scientific results overlay (BOLD strength,
connectivity, statistical / effect-size / correlation maps). Everything else feeds into or reads out
of the viewer.

---

## 2. Non-negotiable behaviors

1. **The preprocessing must actually run and change the data. Denoising must actually denoise.**
   No silent identity-copy no-ops. If a step cannot apply to a modality, it is *gated and marked
   `skipped` with a reason* — never faked. Every claim of "done" for a processing step requires
   evidence (before/after metrics differ) per `superpowers:verification-before-completion`.
2. **Original files are never mutated.** The source file stays where the user has it on disk. Every
   step writes a **new** file into the user-chosen output folder, tagged with a suffix flag.
3. **Everything the user does is reproducible.** Data operations are recorded to a session and
   rendered as a runnable notebook/script (`backend/reproducibility`, `/session/*`), and mirrored
   live into the notebook Results dashboard.
4. **Offline-first.** The app must work with no network. Atlases, samples, and models are bundled;
   never depend on a live download at runtime.
5. **Educational honesty.** Every processing/analysis step carries a short plain-language note of
   *what should have happened*, and the UI lets the user confirm it *did* (visual before/after).

---

## 3. Architecture
you may change architecture when needed and prompted so
```
neurovis (copy)/
├── src/mainview/
│   ├── components/
│   │   ├── upload/          # Setup: load & assign files to the workflow
│   │   ├── preprocessing/   # Step-by-step + auto pipeline, before/after preview
│   │   ├── visualization/   # MVP: 2D/3D viewer, panels, atlas, ROI
│   │   ├── analysis/        # Viewer + connectivity/stat panel
│   │   ├── dashboard/       # Live results overview (recorded steps)
│   │   ├── notebook/        # Reproducible notebook/script export
│   │   ├── export/          # Results export (HTML / building blocks)
│   │   ├── layout/          # Sidebar, navigation
│   │   └── common/
│   └── services/api.ts      # Single frontend↔backend client
└── backend/
    ├── server.py            # FastAPI entrypoint
    ├── api/                 # Route handlers
    ├── pipelines/           # Preprocessing execution
    ├── preprocessing_meta/  # detect.py, registry.py (STEP_SPECS), preview.py
    ├── atlas/               # Harvard-Oxford + AICHA/NatBrainLab labels & affine
    ├── reproducibility/     # Session recording → notebook/script
    ├── data/                # Bundled samples
    ├── utils/
    └── tests/               # pytest (offline)
```

**Stack:** Electrobun shell · React + Three.js (react-three-fiber) + NiiVue for 2D · Tailwind ·
FastAPI + nibabel/nilearn/numpy/scipy backend. Frontend tests: vitest. Backend tests: pytest.

you may change the stack when needed and adjust it to the needs of the project, if something new is required
---

## 4. The five workflow stages (product spec)

The app is a linear-but-revisitable workflow: **Setup → Preprocessing → Visualization → Analysis/Notebook →
Export.** Analysis is Visualization + an extra panel. Dashboard records everything as it
happens. + 3d brain visualiser educational + additional neurosci knowledge base

### 4.1 Setup (`upload/`)
- Load MRI/fMRI files and **assign them to the workflow**.
- **Auto-detect modality** (structural MRI vs fMRI 4D) — by dimensionality/size; user can override
  the assignment.
- Bundled sample datasets available offline for instant try-out.

### 4.2 Preprocessing (`preprocessing/`) — *make this excellent*
- **Choose an working folder - create subdirs there, input, output.** All preprocessed outputs are saved there in output; originals untouched sits in input folder.
- **Two modes:**
  - **Step-by-step:** user runs steps in *their own order*, one at a time. After each step, show the
    **input vs output side-by-side (as an inspectable GIF/before-after)** plus a short note of what
    the step *should* have done. The output becomes a new file the user can feed into the next step.
  - **Automatic:** run the recommended standard pipeline for MRI/fMRI in one go, then let the user
    scrub **step-by-step through how the output evolved**, each stage annotated.
- **Modality gating** (already backed by `STEP_SPECS`): 4D-only ops (motion correction, temporal
  filtering, slice timing) are disabled/`skipped` on 3D structural data, with the reason shown.
- **File-naming convention — outputs are tagged with suffix flags** so the pipeline is legible on
  disk and reusable:
  - `_qc` quality control · `_sm` smoothing · `_nr` noise reduction/denoising ·
    (extend as steps are added — one suffix per applied step, appended in order).
- Every output file is openable in the Visualization viewer.
- **Denoising must produce a genuinely denoised volume** (verify metrics_delta ≠ 0).
- **apply quality checks where possible for preprocessing and denoising, eg carpet plot, showing diffs while normalization, showing diffs in brain extraction, etc., also you may add plots for qc.
- in the notebook save what you used to generate the plot, wheter python nilearn or something else, what was used to preprocess

### 4.3 Visualization (`visualization/`) — **MVP**
- Open any file: raw, preprocessed, or intermediate.
- **Multi-panel: up to 2 panels for two participants at once**, default is for one, but you may extend and add second panel for second visualisation and second overlay menu above. each loading a separate file, to compare side-by-side (e.g.
  before vs after preprocessing, or two subjects).
- **2D viewer** (MRIcroGL-style orthogonal slices, NiiVue) **and 3D** rendering.
- **3D correlation/statistical maps** — maps computed for the 2D viewer, translated into a clean 3D
  surface/volume rendering (nilearn-style). nilearn connectome can drive 3D network views.
- **Atlases applied to the data:** probabilistic **Harvard-Oxford** (adjustable segmentation
  threshold — "segment regions more or less") **plus a second atlas** (yeo for networks).
- **ROI selection:** pick an ROI from MNI-space voxels, or **draw a small circle** on a slice to
  define it. Regions can also be defined via atlas parcels.

### 4.4 Analysis (`analysis/`)
> "Analysis" is the **Visualization page + results shown in the notebook section** with an easy interface for connectivity
> and statistics. Same viewer, more power. This requires nice menu for all of those options nearby, panel can be switched off and turned on quickly.

- **Functional connectivity & correlation** on preprocessed (or raw) data:
  - **voxel-to-voxel**, **seed-to-voxel**, **seed-to-seed**, region-to-region.
  - Explain *what each mode is* in plain language in an **info panel** (educational).
- **Correlation / F-maps** for a voxel, a seed, or a cluster/region (region = atlas parcel or
  user-drawn ROI).
- **Threshold control** on voxel selection to reduce noise in the map.
- **Charts:** plot voxel strength vs other voxels; **scatter two voxels' strengths against each
  other**; color-code by correlation (e.g. red = strong, blue = weak, user-configurable).
- **Distribution plots:** voxel-intensity normal distribution **before vs after** preprocessing/
  analysis — show how processing changed the data. Allow to generate connectivity matrix between atlases regions ex yeo atlas made segmentation and you show correlation between regions segmented in connectivity matrix. all plots are saved in results notebook.
- Keep it **visual, educational, standardized, and showing real stats** on the actual voxels. in the notebook save what you used to generate the plot, wheter python nilearn or something else.

### 4.5 Dashboard & Export (`dashboard/`, `notebook/`, `export/`)
- As the user works, the **Results Overview dashboard records live**: preprocessing stats, QC,
  statistical maps, connectivity analyses, plots.
- The **reproducible notebook** is written in parallel (`/session/*`) — runnable `.py/.ipynb/.sh/.md`.
- The dashboard is **editable like building blocks** — reorder/delete items (e.g. a plot done twice
  by mistake).
- **Export** the results overview (HTML) at the end.


---

## 6. What's left to build (roadmap — separated into workstreams)

Prioritized. MVP (Visualization) and "preprocessing/denoising truly works" come first.

- **WS-A · Preprocessing that provably works** — audit each step in `STEP_SPECS` end-to-end;
  guarantee denoising/smoothing/etc. change the data; solidify output-folder + suffix-flag naming;
  step-by-step *and* automatic modes; before/after GIF/side-by-side with the "what should happen" note. add quality check menu, add quality checks where possible.
- **WS-B · Visualization MVP polish** — up-to-2 panels loading independent files; 2D (NiiVue) + 3D edu brain;
  robust file opening (raw/preprocessed/intermediate).
- **WS-C · Atlases & ROI** — probabilistic Harvard-Oxford with adjustable threshold; second atlas yeo networks ;
  ROI by MNI voxel, by drawn circle, and by atlas parcel, add option to add mni152 brain template, add overlay maps where you can add overlays.
- **WS-D · Correlation & connectivity engine** — seed based connectivity / connectivity atlas matrix  / region maps;
  threshold control; F/correlation maps; 3D map + connectome rendering nilearn.
- **WS-E · Dashboard & export** — live recording of every step, block-editable overview, HTML export,
  kept in sync with the reproducible notebook.
-**WS-F 3d brain edu visualiser** - 3d brain with selectable regions or visualisable networks in the brain as connections. 

---

## 7. How to work in this repo

- **Communicate with the user in Polish**, concise and action-first.
- **Offline always.** Never introduce a runtime network dependency.
- **Keep files focused.** When a component/module grows too large, split it — this is the app's
  refactor signal.
