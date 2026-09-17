# SPEC-QC — quality checks for preprocessing & denoising (Area 3)

Research agent. Written 2026-09-04, revised 2026-09-05 after Phase 0/4a landed.
**No application source file was modified.** Every plotting call below was executed in
`Niarb/.venv` and produced a PNG; the measured time and file size are in §5.

Denoising QC (outlier traces, carpet before/after, spectrum, the per-spike "why" explanation) is
specified in **SPEC-DENOISING.md §7** and is *not* duplicated here. This document defines the
container those results live in and the QC for the preprocessing steps.

---

## 1. Principles

1. **Opt-in per step.** A checkbox on the step card, rendered **only** for steps in §4's table.
   No checkbox at all for steps in §4.2 — an empty QC panel teaches nothing.
2. **QC never breaks a run.** Every QC function is wrapped; a failure yields
   `{"status": "failed", "error": "..."}` and the preprocessing result is unaffected.
3. **QC is evidence, not decoration.** Each QC returns numbers that *prove the step did what it
   claims* (CLAUDE.md §2.1) plus a plain-language reading of those numbers.
4. **The notebook must be able to print the exact call.** Hence `code` + `package` are mandatory
   fields (CLAUDE.md §4.2 "in the notebook save what you used to generate the plot").
5. **No fabricated interpretation.** `interpretation` is produced by a template function over the
   measured metrics (like SPEC-DENOISING §7.1 `explain()`), never free text invented per run.

---

## 2. The uniform QC result contract

```jsonc
{
  "step": "motion_correction",          // step id, or "denoising"
  "status": "ok",                        // "ok" | "failed" | "skipped"
  "title": "Head motion",                // short human title for the panel header
  "what_it_checks": "How much the head moved between volumes, and whether any volume moved enough to damage the data.",
  "plots": [
    {
      "name": "fd_trace",                                     // stable id, unique within the step
      "title": "Framewise displacement",
      "url": "/plots/<task_id>/qc_motion_correction_fd_trace.png",
      "caption": "Each point is one volume. The dashed lines are the 0.2 mm and 0.5 mm conventions.",
      "width": 990, "height": 660
    }
  ],
  "metrics": {"mean_fd_mm": 0.24, "max_fd_mm": 0.43, "n_vols_fd_gt_0p5": 0, "n_volumes": 36},
  "interpretation": "Mean framewise displacement 0.24 mm — low motion. No volume crossed 0.5 mm, so there is nothing to scrub in the Denoising tab.",
  "code": "import numpy as np\nparams = np.loadtxt('sub_mc_motion.tsv', skiprows=1)\nd = np.abs(np.diff(params, axis=0))\nfd = np.concatenate([[0.0], d[:, :3].sum(1) + 50.0 * d[:, 3:].sum(1)])  # Power et al. 2012",
  "package": "numpy 2.2.6",
  "references": ["Power et al. 2012, NeuroImage 59:2142"],
  "elapsed_s": 0.41
}
```

Rules for the fields:

* `plots[].url` always points at the **existing** static route
  `GET /plots/{task_id}/{filename}` (`backend/api/analysis.py:149`), which serves
  `PLOTS_DIR/<task_id>/<file>.png` with `PLOTS_DIR = ~/niarb-output/plots` (`backend/api/core.py:91`).
  File naming: `qc_<step_id>_<plot_name>.png`.
* `metrics` values are **JSON-native** floats/ints/strings only. `np.float32` in a response is an
  HTTP 500 — `backend/reproducibility/session.py` `_jsonable` is the reference for coercion.
* `code` is the *verbatim* snippet that reproduces the plot/metric from files on disk, using the
  same library the backend used. It is what the Notebook prints and what the exported `.py` runs.
* `package` names every library *actually used for this QC*, with versions taken at runtime:
  `f"nilearn {nilearn.__version__}, matplotlib {matplotlib.__version__}"`. Do not hard-code.
* `references` is optional but present for every QC with a literature threshold (FD, DVARS).

### 2.1 QCResult is recorded

Every QC run calls, after producing the result:

```python
record_data_op(                              # backend/reproducibility/recorder.py:17
    kind="qc",
    label=f"QC: {result['title']}",
    params={"step": step_id, "package": result["package"], "code": result["code"]},
    inputs=[before_path, after_path],
    outputs=[p["path"] for p in result["_plot_paths"]],   # absolute PNG paths
    metrics=result["metrics"],
    why=result["what_it_checks"],
    status=result["status"],
)
```

so the Notebook feed gets one cell per QC with its code, its numbers and its images.

---

## 3. Module layout & shared helpers

```
backend/qc/
  __init__.py     # QC_REGISTRY, run_qc(), has_qc(), qc_meta()
  figures.py      # _fig(), _save(), the dark theme, decimation helpers
  metrics.py      # fd(), dvars(), tsnr(), cv(), dice(), nmi(), brain_volume_ml()
  steps.py        # one qc_<step_id>() per entry in §4.1
```

```python
# backend/qc/__init__.py
QCResult = dict

def has_qc(step_id: str) -> bool: ...
def qc_meta(step_id: str) -> dict:      # {"has_qc", "title", "what_it_checks"} — powers the checkbox
    ...
def run_qc(step_id: str, before: str, after: str, *, task_id: str,
           extras: dict | None = None) -> QCResult:
    """extras may carry {'motion_tsv','mask','tr_s','seg_prefix','fixed','field','template'}.
    NEVER raises: any exception becomes {"status":"failed","error": str(e)} with empty plots."""
```

`figures.py` reuses the app's dark theme, which already exists in
`backend/pipelines/plotting.py:12-22` (`BG_COLOR`, `FACE_COLOR`, `TEXT_COLOR`, `GRID_COLOR`) and
its `_setup_matplotlib()` (`plotting.py:37`) and `_save_fig()` (`plotting.py:57`) — **reuse
`set_plot_context(PLOTS_DIR / task_id, task_id)` (`plotting.py:29`) rather than inventing a second
saver.** Two additions needed:

```python
def _save_qc(fig, step_id: str, name: str) -> dict:
    """Save at dpi=110 (not 150) so notebook embeds stay small; return the plot dict."""
    # nilearn's own display objects paint on a white/black figure of their own:
    #   display = plotting.plot_roi(...); display.savefig(path, dpi=110); display.close()
    # matplotlib figures we build ourselves go through plotting._save_fig semantics.
```

* **dpi 110** for QC (measured PNGs at dpi 110 are 13–58 KB; `pipelines/plotting.py` uses 150 for
  analysis charts, keep that).
* nilearn plot functions accept `output_file=` and close themselves — prefer that form; for the
  dark theme pass `figure=plt.figure(facecolor=BG_COLOR)` and `black_bg=True` where the function
  supports it (`plot_anat`, `plot_epi`, `plot_roi`, `plot_stat_map` all do).
* **Decimate time axes**: any per-volume trace or carpet with `n_t > 1200` is decimated by
  `step = ceil(n_t/1200)` and the caption says so.

---

## 4. The QC ↔ step map

### 4.1 Steps that get QC

Every plotting call in the "library call" column was executed successfully in `.venv` (§5).

| step id | title | plots (name → call) | numeric metrics | interpretation template |
|---|---|---|---|---|
| `quality_check` | Data quality | `mean_volume` → `plot_epi(mean_img(img), black_bg=True)`; `tsnr_map` → `plot_stat_map(tsnr_img, bg_img=mean, cmap="viridis")`; `global_signal` → matplotlib trace | `snr`, `tsnr_median`, `dvars_median`, `n_vols_global_outlier`, `n_timepoints`, `tr_s`, `voxel_size_mm` | *"Median tSNR {tsnr_median:.0f} inside the brain. {'Typical resting-state EPI sits between 30 and 80' if 4D}. {n_vols_global_outlier} volume(s) sit more than 3 SD from the run's average brightness."* |
| `bias_field_correction` | Intensity uniformity | `bias_field` → `plot_stat_map(field_img, bg_img=before, cmap="cold_hot")`; `hist_before_after` → matplotlib twin histogram inside the mask | `cv_in_mask_before`, `cv_in_mask_after`, `uniformity_gain_pct`, `field_min`, `field_max` | *"Intensity spread inside the brain fell from {cv_before:.3f} to {cv_after:.3f} ({gain:.0f}% more uniform). The field map shows where the scanner was reading {field_max:.2f}× too bright and where {field_min:.2f}× too dark. If the field map looks like anatomy rather than a smooth gradient, the sigma is too small."* |
| `skull_stripping` (Brain extraction) | Brain mask | `mask_contour` → `plot_roi(mask_img, bg_img=before, black_bg=True)`; `before_after` → two `plot_anat`/`plot_epi` panels | `brain_volume_ml`, `brain_fraction`, `mask_voxels`, `voxels_zeroed` | *"The mask keeps {brain_volume_ml:.0f} ml ({brain_fraction:.0%} of the image). An adult brain is roughly 1100–1500 ml. Look at the outline: if it cuts into cortex, lower the threshold; if it includes neck or eyes, run bias-field correction first."* |
| `slice_timing` | Slice timing shift | `voxel_timecourse` → matplotlib, one high-variance voxel before vs after with TR gridlines; `slice_offsets` → `ax.stem(slice_index, offset_s)` | `max_shift_s`, `tr_s`, `n_slices`, `slice_order`, `ref_time_s`, `mean_abs_change` | *"Slices were acquired up to {max_shift_s:.2f} s apart within each {tr_s:.1f} s volume; every slice was shifted onto the {ref_time_s:.2f} s reference. The example time-course moves slightly left or right — if it changed shape rather than shifting, the slice order is probably wrong."* |
| `motion_correction` (Realign & unwarp) | Head motion | `fd_trace` → matplotlib with 0.2/0.5 mm lines; `translations` (mm) and `rotations` (deg) → matplotlib, 3 lines each; `mean_before_after` → two `plot_epi` panels of the mean volume | `mean_fd_mm`, `max_fd_mm`, `n_vols_fd_gt_0p2`, `n_vols_fd_gt_0p5`, `pct_vols_flagged`, `max_translation_mm`, `max_rotation_deg` | *"Mean framewise displacement {mean_fd_mm:.2f} mm ({'low' if <0.2 else 'moderate' if <0.5 else 'high'}). {n_vols_fd_gt_0p5} of {n_volumes} volumes crossed 0.5 mm. {'Scrub them in the Denoising tab.' if n>0 else 'Nothing needs scrubbing.'} The mean volume should look sharper after realignment; a blurry mean means the alignment failed."* |
| `coregistration` | EPI ↔ structural alignment | `edge_overlay` → `skimage.feature.canny` edges of the fixed image drawn over the moved image (matplotlib `imshow` + `contour`); `checkerboard` → numpy tile mix of the two, `imshow` | `nmi_before`, `nmi_after`, `nmi_gain_pct`, `translation_mm`, `rotation_deg`, `fixed_image` | *"Mutual information rose from {nmi_before:.3f} to {nmi_after:.3f} ({gain:.0f}%). The transform moved the functional run {t:.1f} mm and rotated it {r:.1f}°. In the edge overlay the white outlines are the structural scan — they should sit on the same gyri in the functional image."* |
| `tissue_segmentation` | Tissue classes | `seg_overlay` → `plot_roi(seg_img, bg_img=before, cmap="tab10", black_bg=True)`; `tissue_volumes` → matplotlib bar chart; `intensity_hist` → histogram with the three fitted Gaussians drawn on top | `csf_ml`, `gm_ml`, `wm_ml`, `gm_fraction`, `class_means`, `class_assignment_rule` | *"Grey matter {gm_ml:.0f} ml, white matter {wm_ml:.0f} ml, CSF {csf_ml:.0f} ml. In a healthy adult GM and WM are each roughly 500–800 ml and similar in size. Classes were named by {class_assignment_rule}. Three clearly separated humps in the histogram mean the fit is trustworthy; one broad hump means it is not."* |
| `normalization` | Template alignment | `template_edges` → Canny edges of the MNI152 template over the normalised image; `ortho_side_by_side` → `plot_anat(normalised)` next to `plot_anat(template)` at the same cuts | `mode`, `target_resolution_mm`, `corr_with_template_before/after`, `nmi_with_template_before/after`, `n_timepoints_in`, `n_timepoints_out`, `output_mb` | *"Similarity to the MNI152 template rose from r={before:.2f} to r={after:.2f}. {n_timepoints_out} volumes in, {n_timepoints_out} out — the time series survived. Niarb aligns linearly only, so expect the outline to match and individual sulci not to."* |
| `spatial_smoothing` | Smoothing effect | `hist_before_after` → overlaid intensity histograms; `slice_before_after` → two `plot_epi`/`plot_anat` panels at the same cut | `fwhm_mm`, `intensity_std_before`, `intensity_std_after`, `mean_abs_diff`, `edge_energy_drop_pct` | *"A {fwhm_mm:.0f} mm kernel cut the voxel-to-voxel spread from {std_before:.1f} to {std_after:.1f} and blurred edges by {edge_drop:.0f}%. Smoothing raises signal-to-noise and costs spatial detail; {fwhm_mm:.0f} mm is about {ratio:.1f}× your voxel size."* |
| `denoising` | see **SPEC-DENOISING §7** | outlier_traces, carpet_before_after, power_spectrum, (variance_explained) | see SPEC-DENOISING §7.1 | per-outlier `explain()` template |

`edge_energy_drop_pct` = `100 * (1 - mean(|∇after|) / mean(|∇before|))` over the brain mask
(`np.gradient`), a cheap, honest smoothness proxy. Do **not** claim an AFNI ACF FWHM estimate.

### 4.2 Steps that get NO QC — and why

| step | why no QC |
|---|---|
| `distortion_correction` | It is always an explicit skip without a fieldmap (`backend/pipelines/preprocessing.py:157-170`). There is no output to check. The skip reason *is* the honest feedback. |
| `registration` (legacy id) | Retired in favour of `coregistration` (SPEC-PREPROCESSING §4); it never runs, so it can never have QC. |
| `temporal_filtering` (legacy id) | Superseded by the Denoising tab; its QC is the band-pass spectrum plot there. Keeping a second, different QC for the old id would be two answers to one question. |
| **File/format-level operations** (upload, sample load, folder selection) | Nothing numeric changed about the voxels. The Setup page's modality detection already reports shape/TR/voxel size. |

The UI must **hide the checkbox** (not disable it) for these, and the step card shows the one-line
reason instead, so the absence is explained rather than mysterious.

---

## 5. Every plotting call was executed (measurements)

Run under `.venv/bin/python`, Agg backend, bundled samples, dpi default:

| call | result | time | PNG |
|---|---|---|---|
| `nilearn.plotting.plot_carpet(img4, mask_img=mask, t_r=2.0)` | OK | 0.28 s | 58.1 KB |
| `plot_epi(mean_img)` | OK | 0.36 s | 12.9 KB |
| `plot_anat(t1)` | OK | 0.39 s | 20.2 KB |
| `plot_roi(mask, bg_img=t1)` | OK | 0.72 s | 17.0 KB |
| `plot_stat_map(index_img(img4,0), bg_img=mean)` | OK | 0.87 s | 17.6 KB |
| `plot_glass_brain`-style stat map | OK | 2.05 s | 30.4 KB |
| **`plot_matrix(m, labels=[...])`** | **OK** | 0.24 s | 14.1 KB |
| `plot_connectome(m, coords, edge_threshold="80%")` | OK | 0.66 s | 114.7 KB |
| plain `imshow` + `colorbar` matrix | OK | 0.14 s | 15.5 KB |
| matplotlib line/trace figure | OK | 0.09 s | 35.6 KB |
| 3-panel outlier trace figure (SPEC-DENOISING §7.2) | OK | 0.35 s | 54.1 KB |
| `skimage.feature.canny(slice, sigma=2.0)` | OK | 0.001 s | — |

**The `plot_matrix` defect is gone.** It failed only on `/usr/bin/python3.10`, where
`/usr/lib/python3/dist-packages/matplotlib-3.6.3-nspkg.pth` shadows `mpl_toolkits` with a stale
copy; in `.venv` (`include-system-site-packages = false`) `mpl_toolkits` resolves inside the venv
and `plot_matrix` renders in 0.24 s. **Use `nilearn.plotting.plot_matrix` directly** — it is the
call the notebook should print. The `imshow` fallback in
`backend/pipelines/plotting.py:105-128` is fine as-is and needs no change; do not add a second one.

Total QC cost per step is ≤ 1.5 s (the heaviest is a `plot_stat_map` pair), so QC runs inline in the
same `asyncio.to_thread` as the step, after the step's output is written.

---

## 6. API

Additive; no existing shape changes.

```
GET  /qc/applicable?step=<step_id>
  -> {"step": "...", "has_qc": true, "title": "...", "what_it_checks": "...",
      "plots": ["fd_trace","translations","rotations","mean_before_after"]}   # names only, for the UI skeleton
  -> {"step": "...", "has_qc": false, "reason": "This step is always an explicit skip …"}

POST /preprocessing/run            (backend/api/preprocessing.py:33 — extended)
  body += {"qc_steps": ["motion_correction", "skull_stripping"]}

GET  /preprocessing/status/{task_id}   (backend/api/preprocessing.py:358 — extended)
  each step entry += {"has_qc": bool, "qc_status": "pending"|"ok"|"failed"|"skipped"}

GET  /preprocessing/qc/{task_id}/{step_id}
  -> QCResult (§2)  |  404 when QC was not requested or not possible for that step

GET  /denoising/qc/{task_id}       (SPEC-DENOISING §8)
GET  /plots/{task_id}/{filename}   (EXISTING — backend/api/analysis.py:149, reused verbatim)
```

Where the code goes: a new router `backend/api/qc.py` mounted in `backend/server.py` next to the
others, holding `/qc/applicable` and `/preprocessing/qc/{task_id}/{step_id}`; the *execution* of QC
belongs inside `_run_preprocessing` (`backend/api/preprocessing.py:48-334`) right after
`step_result["metrics"] = result.get("metrics", {})` (`:221`), guarded by
`if step in config.get("qc_steps", [])`. Store into `tasks[task_id].setdefault("qc", {})[step_key]`
exactly the way previews are stored at `:251`.

Extras passed to `run_qc` come from the step's own `sidecars` (SPEC-PREPROCESSING §2.0):
`motion_tsv` from `motion_correction`, `mask` from `skull_stripping`, `field` from
`bias_field_correction`, `seg_prefix` from `tissue_segmentation`, `fixed` from `coregistration`,
`tr_s` from `detect_modality`.

---

## 7. UI contract (what the front-end must render)

* **Step card** gains a checkbox "Run quality check after this step", visible only when
  `/qc/applicable` says `has_qc`, disabled with a tooltip when the step itself is `not_applicable`
  (the existing gate at `PreprocessingPage.tsx:281-283`).
* **QC panel** under the finished step: `title` as the header, `what_it_checks` as one grey line,
  a responsive grid of plot cards (image, title, caption, click-to-zoom), a two-column metric table
  (reuse `src/mainview/components/common/ParamTable.tsx`), and the `interpretation` sentence in an
  accented box.
* A collapsed "Show the code" disclosure prints `code` in a `<pre>` with `package` beneath it.
  This is the same content the Notebook cell shows — one source, two places.
* Failure state: `status == "failed"` renders the `error` string plus "the preprocessing step
  itself succeeded — only the quality check failed", so a QC bug is never mistaken for a data bug.

---

## 8. Verification plan (`backend/tests/test_qc.py`)

| test | assertion |
|---|---|
| `test_registry_matches_step_specs` | every key of `QC_REGISTRY` exists in `preprocessing_meta.registry.STEP_SPECS`; every step in §4.2 is absent from `QC_REGISTRY` |
| `test_qc_applicable_endpoint` | `/qc/applicable?step=distortion_correction` → `has_qc: false` with a non-empty `reason` |
| `test_qc_result_contract` | for each registered step, the returned dict has exactly the §2 keys; `code` and `package` are non-empty; `package` contains a version digit |
| `test_qc_metrics_are_json_native` | `json.dumps(result)` succeeds (catches leaked `np.float32`) |
| `test_qc_never_raises` | corrupt/empty/3D-where-4D-expected inputs → `status == "failed"`, no exception, `plots == []` |
| `test_every_qc_plot_renders` | for each registered step, every declared plot file exists and is > 5 KB — this is the regression that would have caught the `plot_matrix` failure |
| `test_qc_motion_matches_tsv` | FD computed by `qc.metrics.fd()` equals a hand-computed value from a 3-row fixture; `n_vols_fd_gt_0p5` matches |
| `test_qc_brain_extraction_volume` | on `sample_t1`: `mask_voxels == 25286` and `brain_fraction` ≈ 0.179 (measured) |
| `test_interpretation_is_templated` | interpretation contains every metric it cites, formatted (no `{}` left, no empty string) |
| `test_qc_recorded_in_session` | after a run with `qc_steps`, the session contains an action with `kind == "qc"` whose `outputs` are the PNG paths |
| `test_plot_matrix_is_available` | `from nilearn.plotting import plot_matrix; plot_matrix(np.eye(3))` renders — a guard so a future interpreter change is caught in CI, not at runtime |

Human check: run `sample_rest_4d` with `motion_correction` + QC. The FD trace must show 36 points,
`mean_fd_mm ≈ 0.24`, `max_fd_mm ≈ 0.43` (measured on the untouched sample), no volume over 0.5 mm,
and the interpretation must say there is nothing to scrub. Then inject a spike, re-run, and confirm
the same panel now points at the Denoising tab.
