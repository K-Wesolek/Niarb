# Niarb — Technical Documentation

Architecture, data flow, API surface, dependencies, and design decisions.
For product/user‑facing docs see [README.md](../README.md) and [USER_GUIDE.md](USER_GUIDE.md).

---

## 1. Architecture overview

Niarb is a **desktop app = native webview shell + local web app + local scientific server**.

```
┌─────────────────────────────────────────────────────────────┐
│  Electrobun desktop shell (native window + webview)          │
│  ┌───────────────────────────────────────────────────────┐  │
│  │  React + TypeScript frontend  (src/mainview)           │  │
│  │  - NiiVue (2D/3D neuro viewer), Three.js (3D surface)  │  │
│  │  - Recharts (charts), Zustand (state), Tailwind (UI)   │  │
│  │  - services/api.ts  ← the single HTTP/WS client        │  │
│  └───────────────────────────┬───────────────────────────┘  │
└──────────────────────────────┼──────────────────────────────┘
                               │ HTTP + WebSocket (localhost:8645)
┌──────────────────────────────┴──────────────────────────────┐
│  Python FastAPI backend  (backend/)                          │
│  - api/ route handlers · pipelines/ (compute)                │
│  - preprocessing_meta/ (modality gating + previews)          │
│  - atlas/ (5 bundled atlases) · reproducibility/ (notebook)  │
│  - nibabel · nilearn · numpy · scipy · scikit‑learn          │
│  - bundled data/ : samples, atlases, MNI152 template         │
└──────────────────────────────────────────────────────────────┘
```

**Boundary rule:** the frontend owns `src/`, the backend owns `backend/`, and **`services/api.ts`
is the single client** through which they talk. Ports: backend `8645`, Vite dev server `5173`.

---

## 2. Repository structure

```
neurovis (copy)/
├── src/mainview/
│   ├── components/
│   │   ├── upload/          # Stage 1: Setup — load & assign files
│   │   ├── preprocessing/   # Stage 2: step-by-step + auto pipeline, before/after
│   │   ├── visualization/   # Stage 3 (MVP): 2D/3D viewer, atlases, ROI, FC panel
│   │   ├── analysis/        # Stage 4: analysis wizard (see §7 on scope)
│   │   ├── dashboard/       # Stage 5: live results overview
│   │   ├── notebook/        # reproducible notebook/script export
│   │   ├── export/          # HTML results export
│   │   ├── layout/          # sidebar, navigation, page layout
│   │   └── common/          # shared UI (tooltips, tables)
│   ├── services/
│   │   ├── api.ts           # single frontend↔backend client
│   │   └── niftiLoader.ts   # in-browser NIfTI parsing + timeseries extraction
│   └── stores/              # Zustand stores (app state, provenance)
└── backend/
    ├── server.py            # FastAPI entrypoint + all routes
    ├── api/                 # route helpers (export, …)
    ├── pipelines/           # preprocessing.py, voxel_analysis.py, connectivity.py,
    │                        # classification.py, clustering.py, dimensionality.py, plotting.py
    ├── preprocessing_meta/  # detect.py, registry.py (STEP_SPECS), preview.py
    ├── atlas/               # manager.py (5 atlases), offline_assets.py, mesh_generator.py
    ├── reproducibility/     # session recording → notebook/script
    ├── data/                # samples/, atlases/, templates/ (all bundled, offline)
    └── tests/               # pytest (offline)
```

---

## 3. Data flow (a typical session)

1. **Upload** → `POST /upload` stores the file under `~/niarb-output/uploads`; the frontend also
   caches the raw bytes and parses the NIfTI in‑browser (`niftiLoader`) for instant display.
2. **Modality** → `GET /preprocessing/applicable?path=…` returns the detected modality and the list
   of steps with per‑modality status (`recommended` / `allowed` / `not_applicable`).
3. **Preprocessing** → `POST /preprocessing/run` starts a task; the frontend **polls**
   `GET /preprocessing/status/{task_id}` (with a re‑entrancy guard) and receives per‑step status,
   metrics, and `has_preview`. `GET /preprocessing/preview/{task_id}/{step_id}` returns before/after
   PNGs + `metrics_delta`. Outputs land in the chosen folder with cumulative flag names.
4. **Visualization** → files are served/loaded into NiiVue; atlas overlays come from
   `GET /atlas/{id}/nifti` + labels/affine; region‑at‑crosshair uses the atlas overlay's value.
5. **Analysis** → `POST /analysis/seed-correlation` computes a whole‑brain r‑map (saved as NIfTI,
   served back via `GET /file/nifti`); `POST /analysis/voxel-timeseries` returns BOLD series.
6. **Reproducibility** → every data operation is recorded via `POST /session/action`; the notebook
   /script are generated on demand from `GET /session/{notebook.ipynb,script.py,script.sh,log.md}`.

---

## 4. API reference (backend, `localhost:8645`)

### Files & system
- `GET  /health` — status + Python version + tool availability.
- `POST /upload` — store an uploaded file.
- `GET  /file/info?path=` — NIfTI shape / voxel size / description.
- `GET  /file/nifti?path=` — serve any **allowed** NIfTI (for overlays).
- `POST /pick-folder` · `POST /pick-file` · `POST /open-folder` — native dialogs (desktop).

### Preprocessing
- `GET  /preprocessing/applicable?path=` — modality + step applicability + recommended pipeline.
- `POST /preprocessing/run` — `{file_path|file_paths, steps, parameters, output_dir?}`.
- `GET  /preprocessing/status/{task_id}` — per‑step status, metrics, `has_preview`.
- `GET  /preprocessing/preview/{task_id}/{step_id}` — before/after PNGs + `metrics_delta`.
- `GET  /preprocessing/quality?path=` · `POST /preprocessing/clear-cache`.

### Atlases
- `GET /atlas/list` · `GET /atlas/{id}/{regions,volume,labels,affine,nifti}` ·
  `GET /atlas/{id}/region?x=&y=&z=` · `GET /brain-mesh`.

### Analysis
- `POST /bold/extract` — mean BOLD per ROI (atlas‑based).
- `POST /analysis/seed-correlation` — `{file_path, seed:[i,j,k], threshold}` → whole‑brain r‑map + stats.
- `POST /analysis/voxel-timeseries` — `{file_path, voxels:[[i,j,k],…]}` → BOLD series + pairwise r.
- `POST /analysis/run` + `GET /analysis/status|results/{task_id}` — the analysis wizard (see §7).

### Reproducibility & export
- `POST /session/action` · `GET /session/current|events` · `POST /session/reset`.
- `GET  /session/{notebook.ipynb,script.py,script.sh,log.md}`.
- `POST /export/report` · `GET /export/download/{filename}` · `GET /plots/{task_id}/{filename}`.
- `WS   /ws` — progress broadcast.

**Path safety:** every read is guarded by a single allow‑list (`_path_allowed`) covering uploads,
results, bundled samples, and any user‑chosen output folder registered at run time. Paths outside
these roots return `403`.

---

## 5. Key subsystems

### 5.1 Preprocessing (`pipelines/preprocessing.py` + `preprocessing_meta/`)
- Pure Python (nibabel/scipy/nilearn), **no external tools** (FSL/SPM/ANTs) required.
- `registry.py::STEP_SPECS` is the **single source of truth** for steps and their per‑modality
  status. `_run_preprocessing` **hard‑gates** non‑applicable steps (raises `StepNotApplicableError`,
  recorded as `skipped` + reason) — no silent identity copies.
- **Denoising** (`_denoising`) uses `nilearn.image.clean_img` + `high_variance_confounds`
  (CompCor‑style) with linear detrend; reports temporal‑variance reduction as evidence.
- Output naming is **cumulative** (each step appends a short flag), derived from the input name.

### 5.2 Voxel‑level connectivity (`pipelines/voxel_analysis.py`)
- `seed_voxel_correlation` — vectorized Pearson r of a seed vs every voxel. The saved map keeps the
  **full brain r** (background voxels = `NaN` → transparent); the **threshold is applied in the
  viewer** as `cal_min` (FSLeyes‑style), so the slider is instant and never tints the background.
  Saved as **float32** (not the input's integer dtype — otherwise NaN would cast to 0).
- `voxel_timeseries` — BOLD series for one or more voxels + pairwise r. (The frontend can also
  compute this directly from the parsed volume so its numbers match the small BOLD chart exactly.)

### 5.3 Atlases (`atlas/manager.py`)
Five atlases, all **bundled and offline**:

| Atlas | Regions | Source |
|-------|---------|--------|
| AAL | 116 | bundled `.nii.gz` + labels |
| AICHA | 384 (192 homotopic pairs) | bundled |
| NatBrainLab | 50 | bundled |
| Harvard‑Oxford (cort‑maxprob‑thr25‑2mm) | 48 | bundled `.nii.gz` + **static label list** |
| Destrieux | 148 | nilearn (offline cache) |

Harvard‑Oxford loads its NIfTI and labels **entirely offline** (a fix from an earlier version that
relied on nilearn's network fetcher). NiiVue renders atlases with a per‑region colormap and reports
the region under the crosshair.

### 5.4 Reproducibility (`reproducibility/`)
Every data operation is recorded to a session with inputs/outputs/params/metrics and a `why`. The
session renders to a runnable notebook (`.ipynb`), script (`.py`, `.sh`) and a Markdown log — the
same operations the UI performed, so results are reproducible outside the app.

---

## 6. Dependencies

**Frontend** (`package.json`)
- `react`, `react-dom`, `react-router-dom` — UI framework & routing.
- `@niivue/niivue` — WebGL 2D/3D **neuroimaging** viewer (slices, overlays, crosshair, drawing).
- `three`, `@react-three/fiber`, `@react-three/drei` — 3D brain‑surface rendering.
- `recharts` — charts (time series, scatter, bars).
- `zustand` — lightweight state; `lucide-react` — icons; `nifti-reader-js` — in‑browser NIfTI parse.
- `electrobun` — desktop shell. Build/test: `vite`, `vitest`, `typescript`, `tailwindcss`.

**Backend** (`backend/requirements.txt`)
- `fastapi`, `uvicorn`, `websockets`, `python-multipart` — web server.
- `nibabel` — NIfTI I/O; `nilearn` — neuro utilities (clean_img, maskers, templates, some atlases);
  `numpy`, `scipy`, `scikit-learn` — numerics/ML primitives; `scikit-image` — image ops.
- `matplotlib`, `Pillow` — preview/plot rendering; `reportlab` — PDF export; `pandas` — tabular I/O.
- `nipype` — pipeline interfaces; `torch` — present but heavy (see §7 — a candidate to drop).

> **Environment note:** the backend must run on a Python that actually has these libraries. A common
> failure mode is starting `server.py` with an interpreter missing `nibabel`/`nilearn`, which makes
> atlas/analysis endpoints return `500`. `matplotlib` also depends on a working `kiwisolver` build.

---

## 7. Scope: statistics vs. machine learning

The `analysis/` component currently contains a **full ML wizard** (SVM, Random Forest, CNN, PCA,
t‑SNE, clustering, searchlight). Given Niarb's mission — **exploratory, educational, offline, and a
step *before* downstream analysis** — most of that ML is **off‑mission and hard to do honestly** on
a laptop, offline, without group data.

**Recommended direction** (see the chat discussion accompanying this doc):
- Keep **Analysis = Visualization + a statistics/connectivity panel** (seed/voxel/region
  correlation, connectivity matrices, distribution before/after, thresholding, QC) — **pure
  statistics, no ML**.
- Treat the ML wizard as **experimental/optional** (or remove it) and instead lean on **export**:
  clean, reproducibly‑preprocessed data + a runnable notebook that the user takes into their own
  scikit‑learn / nilearn / PyTorch pipeline elsewhere.
- Consider dropping the heavy `torch` dependency if the ML wizard is de‑scoped, to slim the install.

---

## 8. Testing & verification

- **Backend:** `pytest` (offline) — covers preprocessing gating, denoising (data actually changes),
  atlas offline loading, voxel‑analysis correctness, reproducibility, golden paths.
- **Frontend:** `vitest`; `vite build` and `tsc --noEmit` must not gain new errors.
- **Principle:** no processing step is called "working" without before/after evidence (metrics or a
  test), per the project's verification‑before‑completion rule.

---

## 9. Known constraints

- **Desktop shell** (`bun run dev`) can be fragile depending on the Bun/Electrobun build; the app
  also runs fully in a browser against the local backend.
- **NiiVue overlay rendering** (NaN transparency, `cal_min` thresholding, diverging colormaps) is
  best confirmed visually.
- **Native space:** seed correlation runs in the image's native voxel space; MNI normalization is
  optional and only needed for atlas/group comparisons.
