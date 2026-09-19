# 02 · Backend API reference

FastAPI application, `backend/server.py`, title `Niarb Backend`, version `1.0.0`.
Base URL `http://localhost:8645` (`NIARB_PORT` overrides the port).
CORS is fully open (`allow_origins=["*"]`) because the only clients are the local webview
and the local Vite dev server.

`server.py` mounts eleven routers and re-exports their handlers by name so the test suite
can call them directly, without HTTP. Reloading `server` cascades a reload of
`api.core` + every router, so `NIARB_DATA_DIR` can be re-pointed inside a test.

```
api.system  api.files  api.preprocessing  api.denoising  api.qc  api.analysis
api.samples  api.atlas  api.surface  api.export_routes  api.session
```

## 2.1 Path-safety model

`api/core.py::_path_allowed(path) -> Path` is **the single read gate**. A path is resolved
and must start with one of:

| Root | Source |
|---|---|
| `DATA_DIR/uploads` | uploaded files and loaded samples |
| `DATA_DIR/preprocessed` | pipeline outputs, `analysis/`, `roi/` |
| `backend/data/samples` | bundled sample datasets |
| any registered output root | user-chosen preprocessing/denoising output folders, added by `_register_output_root()` at run time |

Anything else → **HTTP 403** `"Access denied: path outside allowed directories"`.
Registered roots are module-level state and reset when the module reloads.
Uploads additionally strip directory components from the client-supplied filename
(`Path(raw_name).name`) before storing as `<uuid>_<name>`.

## 2.2 System & files

| Method | Path | Body / query | Response |
|---|---|---|---|
| `GET` | `/health` | — | `{status, python_version, fsl_available, spm_available, gpu_available}` — FSL is probed via `$FSLDIR`, SPM via an optional `nipype.interfaces.spm` import, GPU via an optional `torch` import. None of the three is required; all three are reported as `false` in the stock install. |
| `WS` | `/ws` | — | progress frames `{type:"progress", taskId, step, progress, message}` |
| `POST` | `/upload` | multipart `file` | `{id, path, format}`; records a `upload_file` action |
| `GET` | `/file/info` | `?path=` | `{format, shape[], voxel_size[], description}` (all native JSON scalars) |
| `GET` | `/file/nifti` | `?path=` | the raw NIfTI bytes (`application/octet-stream`) — this is how NiiVue loads every server-side volume |
| `POST` | `/pick-folder` | — | native folder dialog → `{path}` (desktop only) |
| `POST` | `/pick-file` | — | native file dialog → `{path}` |
| `POST` | `/open-folder` | `{path}` | opens the OS file manager |
| `POST` | `/open-url` | `{url}` | opens an external link in the system browser (allow-listed schemes) |
| `GET` | `/template/mni152` | — | the bundled MNI152 2 mm NIfTI |
| `GET` | `/template/mni152/info` | — | shape, zooms, affine of that template |

## 2.3 Samples

| Method | Path | Response |
|---|---|---|
| `GET` | `/samples/list` | `[{id, name, modality, path, description, featured, stage, use_for}]` |
| `POST` | `/samples/load/{sample_id}` | copies the bundled sample into `uploads/` and answers with the `/upload` contract `{id, path, format}`; records a `load_sample` action |
| `POST` | `/samples/fetch-richer` | opt-in helper for the bundled *development_fmri* multi-subject set |

`stage ∈ {raw, clean, synthetic}` and `use_for ∈ {preprocessing, visualization, overlay,
testing}` tell the Setup page which sample to recommend for which lesson.

## 2.4 Preprocessing

### `GET /preprocessing/applicable?path=`
```jsonc
{
  "modality": "fmri_4d",                 // structural | fmri_4d | unknown
  "detection": { "modality", "is_4d", "n_timepoints", "shape", "voxel_size",
                 "tr_s", "notes" },
  "steps": [ { "id", "label", "status",  // recommended | allowed | not_applicable
               "reason",                 // non-empty only when not_applicable
               "default_params", "why", "order_hint", "moved_to", "hidden" } ],
  "recommended_pipeline": ["quality_check", "slice_timing", ...]
}
```

### `POST /preprocessing/run`
```jsonc
{
  "file_path": "…",            // or "file_paths": ["…", "…"] for batch
  "steps": ["quality_check", "motion_correction", "normalization"],
  "parameters": { "motion_correction": { "reference_volume": "mean" } },
  "qc_steps": ["motion_correction"],   // opt-in quality checks
  "output_dir": "/home/u/study/output" // optional; registered + whitelisted
}
```
→ `{task_id}`. Execution is asynchronous; steps are chained per file.
Single file + explicit `output_dir` ⇒ flat output; batch ⇒ `output_dir/file_<i>/`.
Without `output_dir` ⇒ `DATA_DIR/preprocessed/<task_id>/`.

### `GET /preprocessing/status/{task_id}`
```jsonc
{
  "status": "running|completed|failed|cancelled",
  "steps": [ { "step": "motion_correction",           // "step [file.nii]" in batch mode
               "status": "running|completed|skipped|failed",
               "progress": 0.0-1.0, "message": "…",
               "output_path": "…", "metrics": {…},
               "sidecars": [{kind, path}], "changed": {metric, value, identical},
               "note": "…", "limitations": ["…"],
               "report_only": false,
               "skip_reason": "…",                     // only for skipped
               "has_preview": true, "has_qc": true,
               "qc_status": "ok|failed|pending|skipped" } ],
  "modalities": { "sub-01_bold.nii.gz": { … } },
  "sidecars": [ {kind, path, step, file, size_bytes} ]
}
```

### The rest of the preprocessing router

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/preprocessing/cancel/{task_id}` | honest cancellation: the running step finishes, every later step is skipped with the reason "Cancelled by the user before this step started." |
| `POST` | `/preprocessing/mask-preview` | `{file_path, parameters}` → base64 PNG of the brain mask brain extraction *would* apply, plus `brain_fraction`, `brain_volume_ml`, `mask_voxels`, `mask_estimator`. Writes nothing. |
| `GET` | `/preprocessing/sidecars/{task_id}` | every existing sidecar a run produced (masks, bias fields, tissue maps, motion `.tsv`, transforms) |
| `GET` | `/preprocessing/preview/{task_id}/{step_id}` | before/after base64 PNGs + `metrics_delta`; 404 when the step was skipped or is `quality_check` |
| `GET` | `/preprocessing/quality?path=` | standalone quality report (`run_quality_check`) |
| `POST` | `/preprocessing/clear-cache` | wipes `DATA_DIR/preprocessed` → `{deleted_count, freed_mb}` |

## 2.5 Denoising

| Method | Path | Notes |
|---|---|---|
| `GET` | `/denoising/applicable?path=` | TR + its source (`user`/`header`/`pixdim`), `can_bandpass` + reason, `nyquist_hz`, `run_duration_s`, `lowest_resolvable_hz`, `min_timepoints_for_bandpass` (34), located `motion_tsv` / `brain_mask` / `segmentation` sidecars, `available_confounds`, `default_policy`, and the full `DEFAULTS` block |
| `POST` | `/denoising/run` | see below |
| `GET` | `/denoising/status/{task_id}` | `{status, progress, message, result?, error?}` — stays `running` until the QC has finished, so a client polling for `completed` can never 404 on `/denoising/qc` |
| `GET` | `/denoising/qc/{task_id}` | QCResult + `outliers[]` (per flagged volume: measures, primary detector, plain-language explanation, action taken) |

`POST /denoising/run` body:
```jsonc
{
  "file_path": "…",
  "tr_s": 2.0,                                   // optional override; wins over the header
  "bandpass": {"enabled": true, "low_hz": 0.01, "high_hz": 0.10, "detrend": true},
  "outliers": {"enabled": true, "fd_thresh_mm": 0.5, "std_dvars_thresh": 1.5,
               "gs_z_thresh": null, "contiguous": [0,0], "policy": "censor"},
  "confounds": {"compcor_n": 0, "motion": false, "motion_derivatives": false,
                "wm_csf": false, "global_signal": false},
  "qc": true,
  "mask_path": null, "motion_tsv": null, "seg_paths": null,   // auto-discovered if null
  "output_dir": null
}
```

**Error contract.** The guards run *synchronously before the task exists*, so a bad request
returns **HTTP 422** with `{"error": <code>, "message": <plain language>, …}` where code is
one of `not_4d`, `tr_required`, `too_short`, `nyquist`, `band_order`, `empty_mask`.
`src/mainview/services/api.ts` rethrows these as a typed `DenoisingRequestError(code,
message)` so the UI can focus the field that needs fixing.

## 2.6 Quality control

| Method | Path | Response |
|---|---|---|
| `GET` | `/qc/applicable[?step=]` | per-step `{step, has_qc, title, what_it_checks, plots[]}` or `{has_qc:false, reason}` |
| `GET` | `/preprocessing/qc/{task_id}/{step_id}` | the stored `QCResult` for one executed step |
| `GET` | `/plots/{task_id}/{filename}` | serves a generated PNG (defined in `api/analysis.py`, used by QC and analysis alike) |

`QCResult` shape: `{step, status(ok|failed|skipped), title, what_it_checks,
plots:[{name,title,url,caption,width,height,size_bytes}], metrics{}, interpretation,
code, package, references[], elapsed_s}`.

## 2.7 Analysis

| Method | Path | Body → result |
|---|---|---|
| `POST` | `/analysis/seed-correlation` | `{file_path, seed:[i,j,k], threshold?}` → `{output_path, seed, threshold, n_timepoints, n_voxels_suprathreshold, r_max, r_min, r_peak_excluding_seed, f_peak}` |
| `POST` | `/analysis/voxel-timeseries` | `{file_path, voxels:[[i,j,k],…]}` → `{n_timepoints, tr_s, series:[{voxel, values[]}], pairwise_r}` |
| `POST` | `/analysis/roi/define` | `{file_path, source:"sphere"\|"atlas", name?, center_ijk?, center_mni?, radius_mm?(6.0), atlas_id?, label_value?, region_name?}` → the ROI record incl. saved `mask_path`, `n_voxels`, `volume_mm3`, `center_mni`, `n_flat_voxels`, `mean_timeseries[]`, `note` |
| `POST` | `/analysis/roi-to-roi` | `{file_path, rois:[…]}` → `{names, matrix, pairs:[{a,b,r}], n_timepoints, tr_s, series, warnings}` |
| `POST` | `/analysis/atlas-connectivity` | `{file_path, atlas_id, kind, threshold?, split_hemispheres?, resampling_target?, confounds_tsv?}` → matrix + honest bookkeeping (see `06`) |
| `POST` | `/bold/extract` | `{file_path, atlas_id?, timepoint?}` → per-AAL-region mean BOLD (+ full time series for 4D) |
| `POST` | `/analysis/run`, `GET /analysis/status/{id}`, `GET /analysis/results/{id}` | the legacy generic task interface (connectivity / graph measures) |

## 2.8 Atlases & surfaces

| Method | Path | Response |
|---|---|---|
| `GET` | `/atlas/list` | `[{id, name, description, region_count}]` for the 7 registered atlases |
| `GET` | `/atlas/{id}/nifti[?threshold=]` | the label volume; `threshold` (percent) only has an effect on atlases that ship probability maps (Harvard-Oxford) |
| `GET` | `/atlas/{id}/labels` | `[{index, name, color:[r,g,b]}]` — every label carries a unique colour, which the client feeds to NiiVue `setColormapLabel` |
| `GET` | `/atlas/{id}/regions` | richer region records for the UI |
| `GET` | `/atlas/{id}/affine[?threshold=]` | `{affine, shape, voxel_size, sform_code, qform_code, world_bbox}` for client-side registration |
| `GET` | `/atlas/{id}/region?x=&y=&z=[&threshold=]` | region at an MNI coordinate → `{region_id, region_name, description}` |
| `GET` | `/atlas/{id}/threshold-info[?threshold=]` | `{n_regions_total, n_regions_present, missing_regions[], n_nonzero_voxels}` — so the threshold slider can *say* that e.g. 11 of 48 Harvard-Oxford regions vanish at 75 % |
| `GET` | `/brain-mesh[?atlas=]` | fsaverage5 pial mesh: `vertices[]`, `faces[]`, `vertex_regions[]`, `regions[]` (~2.1 MB, cached) |
| `GET` | `/surface/labels?atlas=&hemi=` | per-vertex labels on the same mesh (~30 KB) + `lut`, `nodes`, `centroids`, `regions_on_surface`, `unlabelled_pct`, `sampling{method, interpolation, radius_mm, n_samples}` and a `caveat` string |

## 2.9 Reproducibility session

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/session/action` | client-side recording of a data op or a UI choice |
| `GET` | `/session/current` | `{session_id, started_at, action_count, data_op_count, ui_count}` |
| `GET` | `/session/events` | the ordered action feed the Notebook renders |
| `GET` | `/session/events/removed` | blocks the user hid (never destroyed) |
| `DELETE` | `/session/events/{action_id}` | hide one block |
| `POST` | `/session/events/{action_id}/restore` | put it back |
| `POST` | `/session/events/reorder` | `{ids:[…]}`; must be a permutation, otherwise refused |
| `POST` | `/session/reset` | archive the current session, start a new one |
| `GET` | `/session/log.md` | Markdown lab-notebook log |
| `GET` | `/session/notebook.ipynb` | nbformat v4 notebook with the real outputs embedded |
| `GET` | `/session/script.py` | standalone, `compile()`-able Python script |
| `GET` | `/session/script.sh` | thin venv+pip runner for the `.py` |

## 2.10 Export

| Method | Path | Purpose |
|---|---|---|
| `POST` | `/export/report` | `{format: pdf\|html\|csv\|nifti, analysis_ids[], include*}` → `{filename, path, url}` |
| `GET` | `/export/download/{filename}` | serves the generated artefact from `DATA_DIR/exports` |

PDF generation uses `reportlab`, HTML/CSV are produced in `api/export.py`.

## 2.11 Error conventions

| Status | Meaning in Niarb |
|---|---|
| 400 | malformed request, unreadable NIfTI, out-of-bounds voxel, ROI that cannot be built |
| 403 | path outside the allow-list |
| 404 | unknown task / sample / atlas, or a preview that was never generated |
| 422 | a **scientifically impossible request** with a typed code and a student-readable message (denoising guards) |
| 500 | genuinely unexpected; every route that touches numpy passes its payload through `jsonable()` first, because a stray `np.float32` in a response body is otherwise a 500 |
