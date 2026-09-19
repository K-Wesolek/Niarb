# 05 · Quality control

`backend/qc/` — `__init__.py` (registry + runner, 342 LOC), `steps.py` (the ten checks,
1 582 LOC), `metrics.py` (128 LOC), `figures.py` (133 LOC).
Design spec: `docs/repolish/SPEC-QC.md`.

## 5.1 What a quality check is, in Niarb

A quality check is **opt-in per step**, runs *after* the step wrote its output, and answers
exactly one question with pictures and numbers: **did this step do what it claims?**

Three properties make it usable as evidence rather than decoration:

1. It reports what the step *actually produced*, reading the step's own sidecars
   (motion `.tsv`, brain mask, bias field, tissue maps, transform) rather than re-deriving
   them — so the check and the step can never disagree.
2. It returns the **exact library call** (`code`) and the **package versions**
   (`package`) that produced each figure, plus literature `references`. Both are recorded
   into the reproducibility session, so the notebook can reprint the check.
3. It **can never fail the step**: `run_qc()` catches every exception and returns
   `status="failed"` with the error text and an interpretation saying the preprocessing
   itself is unaffected.

## 5.2 Result contract

```jsonc
{
  "step": "motion_correction",
  "status": "ok" | "failed" | "skipped",
  "title": "Head motion",
  "what_it_checks": "How much the head moved between volumes, and whether any volume …",
  "plots": [ { "name", "title", "url", "caption", "width", "height", "size_bytes" } ],
  "metrics": { … },
  "interpretation": "Mean framewise displacement 0.18 mm (low), peaking at …",
  "code": "import numpy as np\nparams = np.loadtxt('…_mc_motion.tsv', skiprows=1)…",
  "package": "numpy 2.2.6, nibabel 5.3.2, nilearn 0.12.1, matplotlib 3.9.2",
  "references": ["Power et al. 2012, NeuroImage 59:2142"],
  "elapsed_s": 1.83,
  "_plot_paths": ["/home/…/plots/<task>/qc_motion_correction_fd_trace.png", …]
}
```

`_plot_paths` is internal (absolute paths for the recorder); the HTTP payload strips the
on-disk `path` from each plot and keeps the served `url`.

## 5.3 The registry

`QC_REGISTRY` maps a step id to `{title, what_it_checks, plots[], run}`. `steps.py` is
imported lazily on first use, because matplotlib is heavy.

| Step | Title | Figures |
|---|---|---|
| `quality_check` | Data quality | `mean_volume`, `tsnr_map`, `global_signal`, `intensity_histogram` |
| `bias_field_correction` | Intensity uniformity | `bias_field`, `hist_before_after` |
| `skull_stripping` | Brain mask | `mask_contour`, `before_after` |
| `slice_timing` | Slice timing shift | `voxel_timecourse`, `slice_offsets` |
| `motion_correction` | Head motion | `fd_trace`, `translations`, `rotations`, `mean_before_after` |
| `coregistration` | Alignment to the reference scan | `edge_overlay`, `checkerboard` |
| `tissue_segmentation` | Tissue classes | `seg_overlay`, `tissue_volumes`, `intensity_hist` |
| `normalization` | Template alignment | `template_edges`, `ortho_side_by_side` |
| `spatial_smoothing` | Smoothing effect | `hist_before_after`, `slice_before_after` |
| `denoising` | Why each volume was kept or thrown out | `outlier_traces`, `carpet_before_after`, `power_spectrum`, `variance_explained` |

### Steps that deliberately have **no** check

`NO_QC_REASONS` gives the UI a reason to display instead of a dead checkbox — an empty QC
panel teaches nothing:

| Step | Reason |
|---|---|
| `distortion_correction` | without a fieldmap the step is always an explicit skip, so there is no output to check; the skip reason *is* the feedback |
| `temporal_filtering` | filtering moved to the Denoising tab, where the band-pass spectrum plot is its check; a second, different check here would be two answers to one question |
| `registration` | retired step id; it never runs, so it can never produce anything to check |

## 5.4 Metric definitions (`qc/metrics.py`)

The module deliberately **re-exports** `framewise_displacement`, `load_motion_tsv`,
`MOTION_TSV_COLUMNS` and `nmi` from `pipelines._geometry` — there is exactly one FD
definition and one motion-file reader in the codebase.

| Function | Definition |
|---|---|
| `fd(motion_tsv, radius_mm=50)` | Power et al. 2012 framewise displacement in mm |
| `dvars(data, mask)` | `RMS_vox(Δ_t)`, `dvars[0] = 0` |
| `std_dvars(data, mask)` | DVARS ÷ its own median over `t ≥ 1` (unitless; 1.0 = typical) |
| `tsnr(data, mask)` | per-voxel mean/SD over time, 0 where SD = 0 |
| `cv(values)` | coefficient of variation over finite values |
| `global_signal(data, mask)` | mean in-brain intensity per volume |
| `voxel_ml(zooms)`, `brain_volume_ml(mask, zooms)` | volumetry in millilitres |
| `edge_energy(vol, mask)` | mean gradient magnitude — a *cheap smoothness proxy*, explicitly documented as **not** an AFNI ACF FWHM estimate and never to be reported as one |
| `mean_volume(data)` | mean over time for 4D, identity for 3D |

## 5.5 Figure pipeline (`qc/figures.py`)

* One saver, one theme, one naming convention:
  `<PLOTS_DIR>/<task_id>/qc_<step_id>_<plot_name>.png`, served by the existing
  `GET /plots/{task_id}/{filename}` route.
* Dark palette and the Agg backend are reused from `pipelines/plotting.py`, so QC figures
  look like every other chart in the app.
* `QC_DPI = 110` (analysis charts stay at 150) so a whole panel embeds in the notebook
  without bloating it.
* `MAX_TRACE_POINTS = 1200`: any longer per-volume trace is decimated by
  `decimation_step()` **and the caption says so**.
* `window(values, 1, 99)` gives a robust display window with a degenerate-data fallback;
  `orient()` rotates a voxel-space slice into a natural viewing orientation.

## 5.6 Worked examples of what a check reports

**`quality_check`** → metrics include tSNR median, DVARS median, the number of volumes more
than 3 SD from the run's average brightness, and a rough SNR. The interpretation is banded
against literature expectations, e.g. *"Median tSNR 54 inside the brain, inside the 30–80
band typical of resting-state EPI"*, and an unusually **high** tSNR is flagged as suspicious
(heavy smoothing, a phantom, or synthetic data) rather than praised. For a 3D image it
states plainly that tSNR, DVARS and the global-signal trace *do not exist* for it.
References: Power et al. 2012 (DVARS), Friedman & Glover 2006 (fBIRN QA conventions).

**`bias_field_correction`** → CV inside the mask before/after and the uniformity gain. Three
distinct interpretations are possible, including the honest negative one: *"Intensity spread
inside the brain ROSE … The estimated field did not match the real shading; try a different
sigma or skip this step."* Reference: Sled et al. 1998 (N3).

**`motion_correction`** → `n_volumes`, `mean_fd_mm`, `max_fd_mm`, `n_vols_fd_gt_0p2`,
`n_vols_fd_gt_0p5`, `pct_vols_flagged`, `max_translation_mm`, `max_rotation_deg`; banded as
low (< 0.2 mm) / moderate (< 0.5 mm) / high, with an actionable tail pointing at the
Denoising tab. Reference: Power et al. 2012.

**`coregistration`** → NMI before/after plus an edge overlay and a checkerboard.
Reference: Studholme et al. 1999.

**`denoising`** → the outlier traces with their thresholds drawn, a carpet plot before/after,
the power spectrum showing what the band-pass kept, and the variance explained by the
confound matrix — all computed from the arrays the run itself decided on.

## 5.7 Recording into the session

`qc.record_qc()` appends a `kind="qc"` action containing:

* `params`: the step id, the package string, the code snippet, the interpretation, references;
* `outputs_rich`: one `image` record per figure (path + served URL + caption), a
  `metrics_table`, a `text` record for the interpretation, and — when the check failed — a
  `text` record saying so;
* `inputs`: the before and after volumes; `outputs`: the PNG paths;
* `code`: `snippets.snippet_for("qc", …)`.

Like every recorder call it is fully wrapped: a failure to record can never break the check
or the step.

## 5.8 Verified by

`backend/tests/test_qc.py` (18 tests) — including `test_qc_result_contract`, which pins the
result shape, and tests that a deliberately broken check returns `status="failed"` without
propagating.
