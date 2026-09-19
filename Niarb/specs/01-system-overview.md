# 01 · System overview

## 1.1 What Niarb is

Niarb is an **offline-first desktop application for loading, preprocessing, denoising,
quality-checking, analysing and visualising MRI / fMRI data**, aimed at neuroscience
students and early-career researchers. It has two simultaneous roles:

1. an **educational instrument** — every processing step carries a plain-language statement
   of what it should have done, a before/after visual, and a quality check that measures
   whether it did; and
2. a **working analysis platform** — real preprocessing on real NIfTI volumes, real
   seed-based and atlas-based functional connectivity, and a reproducible notebook that
   re-runs the same operations outside the app.

The distinguishing design commitment, enforced throughout the code, is **procedural
honesty**: a step that cannot meaningfully run is refused with a reason, never silently
turned into an identity copy. This is implemented as a hard invariant
(`StepNotApplicableError`, `assert_changed`, `_assert_timepoints`) rather than a convention
— see §1.6.

## 1.2 Architecture

Niarb is a three-layer local application. No component contacts the network at runtime.

```
┌──────────────────────────────────────────────────────────────────────┐
│ Electrobun desktop shell  (src/bun/index.ts, electrobun.config.ts)   │
│  native window + system webview; can also spawn the Python backend   │
│ ┌──────────────────────────────────────────────────────────────────┐ │
│ │ React 18 + TypeScript SPA  (src/mainview)                        │ │
│ │  · NiiVue 0.68  — WebGL 2D ortho / 3D volume viewer               │ │
│ │  · Three.js + react-three-fiber — educational cortical surface    │ │
│ │  · Recharts — BOLD traces, scatter, distributions                 │ │
│ │  · Zustand (+persist) — app / overlay / UI state                  │ │
│ │  · Tailwind 3 + CSS design tokens — theming (light/dark)          │ │
│ │  · services/api.ts — the ONLY frontend→backend client             │ │
│ └──────────────────────────────────────────────────────────────────┘ │
└───────────────────────────────┬──────────────────────────────────────┘
                                │  HTTP + WebSocket, 127.0.0.1:8645
┌───────────────────────────────┴──────────────────────────────────────┐
│ FastAPI backend  (backend/, Python 3.10, Niarb/.venv)                │
│  api/          11 routers — the HTTP surface                         │
│  pipelines/    the compute: preprocessing, denoising, connectivity,   │
│                ROI, voxel analysis, plotting, geometry                │
│  preprocessing_meta/  modality detection, step registry, previews     │
│  qc/           quality-check registry, metrics, figures               │
│  atlas/        atlas resolution, surface mesh, offline assets         │
│  reproducibility/  session recording → notebook / script / shell / md │
│  data/         bundled atlases, MNI152 template, surfaces, samples    │
│  scientific stack: nibabel · nilearn · numpy · scipy · scikit-learn   │
│                    · scikit-image · matplotlib · pandas               │
└──────────────────────────────────────────────────────────────────────┘
```

**Boundary rule.** The frontend owns `src/`, the backend owns `backend/`, and
`src/mainview/services/api.ts` (1 025 LOC) is the single client through which they
communicate. There is no direct filesystem access from the renderer except for
`File`-object reads the user explicitly initiates.

### Process model

| Process | Started by | Port | Lifetime |
|---|---|---|---|
| FastAPI/uvicorn backend | `./niarb`, `./run.sh`, `run_backend.sh`, or the Electrobun shell itself (`src/bun/index.ts::startPythonBackend`, which health-checks `:8645` first and only starts a backend if none answers) | `NIARB_PORT`, default **8645** | stopped when the launcher exits |
| Electrobun shell + webview | `./niarb` | — | user closes the window → launcher stops the backend |
| Vite dev server (development only) | `bun run hmr` | **5173** (strictPort) | developer session |

`./niarb` loads the **built** bundle (no Vite), which is what makes the window survive
suspend/resume; `./run.sh` is the development launcher (backend + Vite + Electrobun).
Logs go to `~/.niarb/logs/`.

### Concurrency

* Heavy compute is bounded by `asyncio.Semaphore(2)` (`api/core.py::_analysis_semaphore`),
  shared by preprocessing, denoising and analysis tasks.
* Each blocking pipeline call runs in a worker thread via `asyncio.to_thread`, so the event
  loop stays responsive and progress can be broadcast while a step computes.
* Long steps (realignment, coregistration, normalisation, denoising) push **real** progress
  through a `progress_cb(fraction, message)` callback; shorter ones fall back to a synthetic
  ticker that is switched off as soon as real progress arrives
  (`api/preprocessing.py`, `_update_step_progress` / `_step_progress`).
* Progress reaches the UI two ways: a `WS /ws` broadcast and polling of
  `GET /preprocessing/status/{task_id}`.

### Task registry

`api/core.py::tasks` is an in-process `dict[str, dict]`. A task holds `type`, `status`,
`config`, `steps[]`, `previews{}`, `sidecars[]`, `qc{}`, `modalities{}`. It is **not**
persisted — the durable record is the reproducibility session (see `08-reproducibility.md`),
which is written to disk on every appended action.

## 1.3 Filesystem layout at runtime

`DATA_DIR = $NIARB_DATA_DIR` or `~/niarb-output`:

```
~/niarb-output/
├── uploads/       files POSTed to /upload and loaded samples (copies)
├── preprocessed/  default output root: <task_id>/ , analysis/ , roi/
├── exports/       PDF / HTML / CSV / NIfTI exports
├── plots/         <task_id>/qc_<step>_<plot>.png and analysis charts
└── sessions/      <session_id>.json  (+ archive/ after a reset)
```

Additionally the user may choose an **output folder** per preprocessing run. That folder is
registered at run time into a read allow-list (`_register_output_root`) so its files can be
viewed and previewed, without widening access for everything else.

**Originals are never mutated.** Every step writes a new file; the input stays where the
user has it.

## 1.4 Data flow of a typical session

1. **Setup** — `POST /upload` (or `POST /samples/load/{id}`) copies the file into
   `uploads/`. The frontend simultaneously parses the NIfTI in-browser
   (`services/niftiLoader.ts`, `nifti-reader-js`) for instant display.
2. **Modality detection** — `GET /preprocessing/applicable?path=…` returns the detected
   modality (`structural` | `fmri_4d` | `unknown`), every step's status for that modality
   (`recommended` / `allowed` / `not_applicable` + reason), its default parameters and the
   recommended pipeline order.
3. **Preprocessing** — `POST /preprocessing/run` starts a task. Steps are chained: the
   output of step *N* is the input of step *N+1*, each output gaining a suffix flag
   (`_stc`, `_mc`, `_bet`, …). Non-applicable steps are hard-gated and recorded as
   `skipped` with a reason. Per step the backend returns metrics, a `changed` proof, a
   `note`, `limitations[]`, `sidecars[]`, an optional before/after preview and an optional
   quality check.
4. **Denoising** — `GET /denoising/applicable` reports TR, Nyquist, run length and which
   confound regressors have their sidecars; `POST /denoising/run` performs band-pass,
   outlier detection and censoring/spike-regression/flagging in one `nilearn.signal.clean`
   call; `GET /denoising/qc/{task}` returns the per-volume explanation of every discarded
   frame.
5. **Visualisation** — up to two independent panels, each with a layer stack (base +
   overlays: preprocessed volumes, masks, segmentations, statistical maps, atlases, the
   MNI152 template). Atlases are served from `GET /atlas/{id}/nifti`, labels from
   `/labels`, geometry from `/affine`, region-at-crosshair from `/region`.
6. **Analysis** — seed-to-voxel correlation, voxel time series, ROI definition
   (sphere by voxel/MNI or atlas parcel), ROI-to-ROI correlation, and atlas
   region × region connectivity matrices.
7. **Recording** — every *data operation* is appended to the session
   (`POST /session/action` from the client, `record_data_op` from the backend), with
   params, inputs, outputs, metrics, a `why`, the real figures/tables it produced
   (`outputs_rich`) and the exact library call that produced them (`code`).
8. **Export** — `GET /session/{log.md, notebook.ipynb, script.py, script.sh}` and
   `POST /export/report` (PDF / HTML / CSV / NIfTI).

## 1.5 The five workflow stages as implemented

The sidebar (`components/layout/Sidebar.tsx`) exposes six workflow pages plus two
non-workflow "Learn" pages:

| Page | Component | Role |
|---|---|---|
| Upload | `upload/UploadPage.tsx` | load files/samples, assign modality, choose working folder |
| Preprocessing | `preprocessing/PreprocessingPage.tsx` | step-by-step or automatic pipeline, before/after, QC |
| Denoising | `denoising/DenoisingPage.tsx` | band-pass, outliers, confounds, per-volume explanations |
| Visualize | `visualization/VisualizationPage.tsx` | 1–2 panels, overlays, atlases, ROI, connectivity panels |
| Notebook | `notebook/NotebookPage.tsx` | live reproducible record + exports |
| Export | `export/ExportPage.tsx` | report generation |
| *Learn:* Edu 3D Brain | `edu3d/Edu3DBrainPage.tsx` | cortical surface, networks, connectome — records nothing |
| *Learn:* Resources | `resources/ResourcesPage.tsx` | pointers to FSL, SPM, fMRIPrep, literature |

"Analysis" is not a separate page: it is the Visualize page plus its connectivity/ROI
panels, with results landing in the Notebook — exactly the product decision recorded in
`CLAUDE.md §4.4`.

## 1.6 Enforced invariants (the scientific contract)

These are code-level guarantees, each with a test:

| Invariant | Mechanism | Location |
|---|---|---|
| A step that cannot run is refused, never faked | `StepNotApplicableError(step, reason)` → recorded as `skipped` + reason | `pipelines/_base.py`, `api/preprocessing.py` |
| A step that claims success changed the data | `assert_changed()` raises on a byte-identical output; reports `mean_abs_diff`, `affine_change_l1` or `grid_change_l1` | `pipelines/_base.py:96` |
| Processing never quantises the data | every writer forces `float32`, `scl_slope=1`, `scl_inter=0` | `pipelines/_base.py::save_nifti` |
| The time axis can never silently change | `_assert_timepoints()` after `apply_mask`, `clean`, `unmask`, `save_nifti`; normalisation compares `n_timepoints_in/out` | `pipelines/denoising.py`, `steps_align.py` |
| The written TR is the TR used | after writing, the file's `pixdim[4]` is re-read and compared | `pipelines/denoising.py::run` |
| An impossible band-pass is refused before it runs | `check_bandpass()` raises on `n_t ≤ 33`, low-pass ≥ Nyquist, inverted band | `pipelines/denoising.py:175` |
| Scrubbing cannot destroy a run | refuses to censor below 20 kept frames or below 50 % of the run; downgrades to "flag" and says so | `pipelines/denoising.py` |
| A broken quality check never fails a good step | `run_qc()` catches everything, returns `status="failed"` | `qc/__init__.py` |
| No runtime network access | all atlases/templates/surfaces/samples bundled; the only fetchers are dev-time `scripts/fetch_*.py` | `atlas/manager.py`, `atlas/offline_assets.py` |
| Reads are allow-listed | `_path_allowed()` — uploads, results, bundled samples, registered output roots; anything else → HTTP 403 | `api/core.py:157` |
| Recording never breaks an operation | every recorder call is wrapped; failures are logged only | `reproducibility/recorder.py` |

## 1.7 Repository map

```
Niarb/
├── niarb, run.sh, run_backend.sh   launchers (desktop / dev / backend-only)
├── electrobun.config.ts            desktop shell + bundle copy rules
├── vite.config.ts, vitest.config.ts, tailwind.config.js, tsconfig.json
├── package.json                    JS dependency manifest (see 10-dependencies.md)
├── src/
│   ├── bun/index.ts                Electrobun main process (window, menus)
│   └── mainview/                   React SPA — see 09-frontend.md
├── backend/
│   ├── server.py                   FastAPI app assembly + router mounting
│   ├── requirements.txt            pinned Python dependency set
│   ├── api/                        core.py + 11 routers
│   ├── pipelines/                  compute (preprocessing, denoising, analysis)
│   ├── preprocessing_meta/         detect.py, registry.py, preview.py, mask_preview.py
│   ├── qc/                         __init__.py (registry), steps.py, metrics.py, figures.py
│   ├── atlas/                      manager.py, mesh_generator.py, offline_assets.py
│   ├── reproducibility/            session.py, recorder.py, outputs.py, codegen.py, snippets.py
│   ├── data/                       atlases/, templates/, surfaces/, samples/
│   └── tests/                      17 pytest modules, 287 collected tests
├── scripts/                        dev-time atlas fetchers (never run at runtime)
├── docs/repolish/                  design specs the implementation targets
└── specs/                          ← this documentation set
```

Source size (excluding tests, `node_modules`, `.venv`): **≈19 100 LOC Python**,
**≈16 000 LOC TypeScript/TSX**.

## 1.8 Environment contract

* Exactly **one** supported interpreter: `Niarb/.venv`, Python 3.10, pinned by
  `backend/requirements.txt` with `==` on every package (the pins are the intended input to
  a future standalone-executable build).
* `run_backend.sh` refuses to start if `.venv` is missing or incomplete rather than falling
  back to a system Python. This is not cosmetic: on the development machine,
  `/usr/lib/python3/dist-packages/matplotlib-3.6.3-nspkg.pth` pins `mpl_toolkits` to a stale
  copy and breaks `nilearn.plotting.plot_matrix`.
* Node ≥ 20.19 (`.nvmrc`: 20); `bun` drives both the frontend build and the shell build.
