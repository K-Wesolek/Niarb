# 03 · Preprocessing

Everything here is **pure Python** — `nibabel`, `numpy`, `scipy`, `nilearn`,
`scikit-learn`. No FSL, SPM, ANTs, AFNI or any other external binary is called, and no
network access occurs. That is a deliberate constraint: Niarb must run from a single
bundled environment on a student laptop.

Code map:

| File | Contents |
|---|---|
| `backend/preprocessing_meta/detect.py` | modality detection from the NIfTI header alone |
| `backend/preprocessing_meta/registry.py` | `STEP_SPECS` — the single source of truth for steps, statuses, defaults |
| `backend/preprocessing_meta/preview.py` | before/after slice rendering + `metrics_delta` |
| `backend/preprocessing_meta/mask_preview.py` | interactive brain-mask preview |
| `backend/pipelines/preprocessing.py` | the dispatcher, the quality-check step, suffix naming |
| `backend/pipelines/_base.py` | `StepNotApplicableError`, `save_nifti`, `save_volume`, `assert_changed`, `brain_mask_for`, `jsonable` |
| `backend/pipelines/_geometry.py` | rigid/affine geometry, resampling, LK design matrix, NMI, framewise displacement |
| `backend/pipelines/steps_spatial.py` | bias field, brain extraction, smoothing, tissue segmentation |
| `backend/pipelines/steps_align.py` | realignment, coregistration, normalisation |
| `backend/pipelines/steps_temporal.py` | slice-timing correction |

## 3.1 Modality detection

`detect_modality(file_path)` reads only the nibabel header (never the voxel array):

| Condition | Result |
|---|---|
| `ndim == 4` and `shape[3] > 1` | `fmri_4d` |
| 3D, or 4D with a single volume | `structural` (with a note) |
| unreadable header | `unknown` + note |

For 4D it resolves the TR from `get_zooms()[3]`, falling back to `header["pixdim"][4]`,
and finally to `DEFAULT_TR_S = 2.0` **with an explicit note** — a note that the denoising
module then treats as "no usable TR" and refuses to band-pass on (see `04`).
Every returned scalar is cast to a native Python `int`/`float`.

## 3.2 The step registry

`registry.py::STEP_SPECS` maps a step id to `{id, label, applies_to, requires_4d,
status_for{structural, fmri_4d}, reason_not_applicable, default_params, why, order_hint,
moved_to?, hidden?}`.

| order | id | label | structural | fmri_4d | default params |
|---|---|---|---|---|---|
| 0 | `quality_check` | Quality Check | recommended | recommended | — |
| 10 | `bias_field_correction` | Bias Field Correction | recommended | allowed | `sigma_mm=40.0`, `save_field=True` |
| 20 | `slice_timing` | Slice Timing Correction | **not applicable** | recommended | `slice_order="interleaved"`, `ref_slice="middle"` |
| 30 | `motion_correction` | Realign & Unwarp (head motion) | **not applicable** | recommended | `reference_volume="mean"`, `smoothing_sigma_vox=1.0`, `interpolation_order=3` |
| 40 | `skull_stripping` | Brain Extraction | recommended | recommended | — |
| 60 | `temporal_filtering` | Temporal Filtering | **not applicable** | allowed *(moved_to denoising_tab)* | `highpass_cutoff=128` |
| 65 | `denoising` | Denoising | **not applicable** | allowed *(moved_to denoising_tab)* | `method="confound_regression"`, `n_confounds=5` |
| 70 | `tissue_segmentation` | Tissue Segmentation | recommended | allowed | `n_classes=3`, `use_priors=True` |
| 80 | `distortion_correction` | Distortion Correction | allowed | allowed | — |
| 85 | `coregistration` | Coregistration | allowed | recommended | `fixed_path="template"`, `dof=6`, `bins=32`, `resample_output=False` |
| 90 | `normalization` | Spatial Normalization | recommended | recommended | `mode=""` (auto), `target_resolution_mm=0` (auto) |
| 95 | `spatial_smoothing` | Spatial Smoothing | allowed | recommended | `fwhm=6` |
| 100 | `registration` | Registration (**retired**, hidden) | not applicable | not applicable | — |

Derived recommended pipelines (`recommended_pipeline(modality)`, ordered by `order_hint`):

* **structural** → `quality_check → bias_field_correction → skull_stripping →
  tissue_segmentation → normalization`
* **fmri_4d** → `quality_check → slice_timing → motion_correction → skull_stripping →
  coregistration → normalization → spatial_smoothing`

`step_status()` **fails closed**: an unknown step id or unknown modality returns
`not_applicable`, so the gate can never run something it does not recognise.

The three 4D-only steps share one reason string: *"Requires 4D time-series data; structural
(3D) images have no time dimension, so this step would be a silent no-op."*

`registration` is retained only so that previously recorded sessions replay as an honest
skip instead of secretly running normalisation; it used to be a literal alias of
`normalization`, which made it a fake step.

## 3.3 The step contract

Every step returns:

```python
{
  "output_path": str,        # absent (and "report": True) for measurement-only steps
  "metrics": {...},          # scalars the UI renders in one row
  "sidecars": [{"kind": ..., "path": ...}],
  "changed": {"metric": ..., "value": float, "identical": False},   # added by the dispatcher
  "note": str,               # plain-language "what this actually did"
  "limitations": [str, ...]  # what this implementation is NOT
}
```

`changed` is the machine-checkable proof of non-triviality, computed by
`assert_changed(before, after, step, affine_before, affine_after)`:

| Situation | Reported metric |
|---|---|
| same grid, voxels differ | `mean_abs_diff` |
| same grid, voxels identical, affine moved | `affine_change_l1` |
| different grid | `grid_change_l1` (‖Δshape‖₁ + ‖Δaffine‖₁) |
| same grid, identical voxels, identical affine | **`RuntimeError`** — refuses to report success |

All volume writers force **float32** with `scl_slope=1`, `scl_inter=0`
(`_base.py::save_nifti`); steps that resample onto a new grid use `save_volume`, which
derives zooms from the new affine and restores `pixdim[4]` for 4D data.

## 3.4 Output naming

`STEP_SUFFIX` appends one short flag per applied step, derived from the **input** file name,
so chaining makes the pipeline legible on disk:

```
sub-01_bold → sub-01_bold_stc → sub-01_bold_stc_mc → sub-01_bold_stc_mc_bet_preprocessed
```

| step | flag | | step | flag |
|---|---|---|---|---|
| `slice_timing` | `_stc` | | `bias_field_correction` | `_bf` |
| `motion_correction` | `_mc` | | `tissue_segmentation` | `_seg` |
| `skull_stripping` | `_bet` | | `coregistration` | `_coreg` |
| `spatial_smoothing` | `_sm` | | `normalization` | `_norm` |
| `temporal_filtering` | `_tf` | | `distortion_correction` | `_dc` |
| `denoising` | `_nr` | | `registration` | `_reg` (retired) |

The final executed step additionally appends `_preprocessed`; it never replaces the step's
own flag. Sidecars follow `<base>_<flag>_<artefact>` (`_bf_field.nii.gz`, `_bet_mask.nii.gz`,
`_mc_motion.tsv`, `_seg_{gm,wm,csf}.nii.gz`, `_coreg_xfm.txt`, `_norm_xfm.txt`,
`_nr_outliers.tsv`, `_nr_confounds.tsv`, `_nr_kept_frames.tsv`).

Because flags stack, the denoising module walks a name backwards one flag at a time when it
looks for a sidecar (`denoising._sidecar`), so `sub_stc_mc_bet_preprocessed` still finds
`sub_stc_mc_motion.tsv`.

## 3.5 Brain masking (shared primitive)

`_base.py::brain_mask_for(img, modality, return_method)`:

1. 4D fMRI → `nilearn.masking.compute_epi_mask`; 3D → `compute_brain_mask(mean_img,
   mask_type="whole-brain")`.
2. **Plausibility test**: accept only if the mask covers 2 %–90 % of the image.
   nilearn warps an MNI template into the image, so on a phantom or an oddly oriented scan
   it can return ~2 % coverage.
3. Otherwise fall back to a data-driven estimator (`_fallback_mask`): Gaussian σ=1 voxel,
   threshold at the 40th percentile of positive voxels, binary closing (2 it.), fill holes,
   binary opening (1 it.).
4. The estimator actually used is reported as `mask_estimator ∈ {nilearn_epi,
   nilearn_whole_brain, nilearn_gm, manual_box_threshold, intensity_threshold_fallback}`
   (possibly `+manual_bounds`).

## 3.6 Step-by-step specification

### 3.6.1 `quality_check` — measurement only, writes nothing

`run_quality_check(file_path)` returns `motion_params[:100]` (mean |Δ| between consecutive
volumes — a *proxy*, not realignment), `snr`, `tsnr_median`, `dvars_median`,
`n_vols_global_outlier`, `voxel_size_mm`, `n_timepoints`, `tr_s`, `artifacts[]`,
`recommendations[]`.

* SNR = mean inside a 10th-percentile brain mask ÷ SD outside it. The response carries an
  explicit `snr_note` saying this is a rough proxy and **not** an fBIRN SNR.
* tSNR = median over in-brain voxels of mean/SD over time.
* DVARS = RMS of the volume-to-volume intensity change; the median is reported.
* Global-signal outliers = volumes further than 3 SD from the run's mean global signal.
* The step returns `report: True` and no `output_path` — it is a measurement, and writing an
  identical copy would be exactly the no-op the project forbids.

### 3.6.2 `bias_field_correction` — log-domain N3-style low-pass

`steps_spatial.bias_field_correction`.

1. Reference = mean volume for 4D, the volume itself for 3D.
2. Mask = `brain_mask_for(img)` ∩ positive voxels; refuse if < 100 such voxels.
3. Work in the log domain: `log v` inside the mask, then a **weighted** Gaussian low-pass —
   `gaussian_filter(log v · w, σ) / gaussian_filter(w, σ)` with `σ = sigma_mm / zoom` per
   axis — so voxels outside the mask do not drag the estimate.
4. Median-centre the log bias, exponentiate → multiplicative field; divide it out.
5. **4D handling**: the field is estimated on the *mean* volume and the *same* field is
   divided out of every frame, so the time series survives. (An earlier implementation kept
   frame 0 only and discarded the rest.)

Metrics: `sigma_mm`, `cv_in_mask_before`, `cv_in_mask_after`, `uniformity_gain_pct`
(= 100·(1 − CV_after/CV_before)), `field_min`, `field_max`, `mask_voxels`.
Sidecar: `<base>_bf_field.nii.gz` when `save_field`.
Refusals: `sigma_mm ≤ 0`; fewer than 100 in-brain positive voxels.
Stated limitations: low-pass approximation, **not** ITK N4; will not fix sharp artefacts;
σ = 40 mm assumes the field is much smoother than the anatomy.

### 3.6.3 `skull_stripping` (Brain Extraction)

`estimate_brain_mask(img, parameters)` is shared by the step **and** by
`POST /preprocessing/mask-preview`, so what the user tuned in the preview is exactly what
gets applied.

Parameters:

| name | meaning |
|---|---|
| `mask_type` | `''` (auto: `epi` for 4D, `whole-brain` for 3D), `whole-brain`, `epi`, `gm`, `manual` |
| `bounds` | `[x0,x1,y0,y1,z0,z1]` as fractions of the image's **RAS world** bounding box, so the same box means the same part of the head whatever the file's orientation |
| `ellipsoid` | manual mode: inscribed ellipsoid instead of a box |
| `intensity_pct` | manual mode: percentile threshold inside the box |
| `erode_voxels`, `dilate_voxels` | morphological adjustment |
| `apply` | `False` ⇒ estimate the mask only (returns `report: True`, the mask sidecar is the whole output) |

Manual masking: Gaussian σ=1, percentile threshold inside the box, binary opening, **largest
connected component** (`scipy.ndimage.label`), closing + fill holes, re-intersected with the box.

Refusal: a mask covering < 2 % of the image raises `StepNotApplicableError` with advice
(preview and adjust the box, run bias-field correction first, or check that this is a brain
scan).

Metrics: `mask_type`, `mask_estimator`, `mask_voxels`, `brain_volume_ml`, `brain_fraction`,
`voxels_zeroed`, `dilate_voxels`, `manual_bounds`, `applied`.
Sidecar: `<base>_bet_mask.nii.gz` (uint8) — reused by the viewer, the denoising tab and every
quality check, so there is exactly one brain definition per file.
Limitations stated: threshold+morphology, **not** FSL BET's deformable surface model; dura
and neck can survive on a full-head T1.

### 3.6.4 `slice_timing` — Fourier phase shift

`steps_temporal.slice_timing_correction`.

* Slice orders: `sequential_up`, `sequential_down`, `interleaved` (ascending, odd slices
  first — the default), `interleaved_down`, or explicit `slice_times[]` (`order="custom"`).
* Reference: `"middle"` (median slice time, default), `"first"`, or an integer slice index.
* The shift is applied as a **Fourier phase shift**: each slice's time series is mirror-padded
  (`[reversed | signal | reversed]`) before the FFT so the shift cannot wrap the end of the
  run onto its beginning; `F · exp(−2πi f Δ)` with `Δ = (t_slice − t_ref)/TR`; the middle
  third is taken back.
* Refusals: not 4D; < 2 slices; < 3 timepoints; a `slice_times` array whose length ≠ n slices.
* Metrics: `n_slices`, `tr_s`, `slice_order`, `ref_time_s`, `max_shift_s`, `mean_abs_change`.
* Limitation stated explicitly: a bare NIfTI does not carry the true slice timing, so the
  selected order is an **assumption**; multiband or non-standard orders need `custom`.

### 3.6.5 `motion_correction` — rigid-6 inverse-compositional Gauss–Newton

`steps_align.motion_correction`, using `_geometry.build_design` / `estimate_rigid6` /
`resample_rigid`.

* Reference volume: `mean` (default), `first`, or `middle`; smoothed with σ =
  `smoothing_sigma_vox` (default 1.0) for estimation only.
* Estimation mask: voxels above the `mask_percentile` (default 25) percentile of the
  positive reference; refuse if < 100 voxels survive.
* **Inverse-compositional Lucas–Kanade**: the Jacobian is built once from the *reference*
  gradients transformed into world coordinates
  (`A = [g_x, g_y, g_z, −g_y z + g_z y, g_x z − g_z x, −g_x y + g_y x]`), with a Tikhonov-
  regularised pseudo-inverse `P = (AᵀA + 1e-8 I)⁻¹ Aᵀ`. Per volume, up to
  `max_iterations` (default 10) Gauss–Newton updates `p ← p + P·r`, converging at
  ‖Δt‖∞ < 1e-4 mm and ‖Δθ‖∞ < 2e-6 rad.
* Application: `scipy.ndimage.affine_transform` with `interpolation_order` (default **3**,
  cubic spline), constant zero padding.
* Convention (a documented contract, honoured by QC and the denoising outlier detector):
  translations in mm along world axes, rotations in radians, `R = Rz·Ry·Rx`, rotation about
  the **volume centre**, parameters describe the correction applied.

Sidecar `<base>_mc_motion.tsv` — header `trans_x trans_y trans_z rot_x rot_y rot_z`, the
same column order SPM and FSL print. `load_motion_tsv()` is the single reader and validates
the 6-column shape.

Metrics: `n_volumes`, `reference_volume`, `mean_fd_mm`, `max_fd_mm`, `n_vols_fd_gt_0p2`,
`n_vols_fd_gt_0p5`, `max_translation_mm`, `max_rotation_deg`, `mask_voxels`.

**Framewise displacement** (`_geometry.framewise_displacement`, Power et al. 2012,
NeuroImage 59:2142): `FD[t] = Σ|Δtrans| + 50 mm · Σ|Δrot|`, `FD[0] = 0`. This is *the*
definition in Niarb — QC and denoising import it rather than reimplementing it.

**Honesty note carried in `limitations`**: Niarb's "Realign & Unwarp" performs the realign
half only. True unwarping needs a fieldmap (or reverse-phase-encode pair); SPM's Unwarp
additionally estimates a movement-by-susceptibility model that Niarb does not implement.

### 3.6.6 `coregistration` — rigid-6 mutual-information alignment

`steps_align.coregistration`.

* `fixed_path` is another scan, or the literal `"template"` → the bundled MNI152 2 mm.
* Both images are reduced to a 3D mean; the fixed image is downsampled to 4 mm for the
  cost evaluation.
* Cost = **negative normalised mutual information** (Studholme 1999): `NMI = (H(a)+H(b))/H(a,b)`
  over a `bins`-bin (default 32) joint histogram, restricted to a 20th-percentile mask of
  the smoothed fixed image.
* Optimiser: `scipy.optimize.minimize(method="Powell")` with per-parameter initial
  directions (2.0 for translations in mm, 0.02 for rotations/scales/shears) — Powell's unit
  step is meaningless when one parameter is in mm and the next in radians; scaling roughly
  halves the number of cost evaluations.
* **Identity guard**: if the optimum does not beat the zero transform, the identity is kept
  and reported; if the estimated parameters are all zero the step *refuses*
  (`StepNotApplicableError`) rather than writing an unchanged copy.
* `resample_output` defaults to **False**, like SPM: only the header is updated
  (`affine ← world_M · affine`), so no resolution is lost. `True` physically reslices onto
  the reference grid (linear interpolation, per frame for 4D).

Metrics: `fixed_image`, `dof`, `nmi_before`, `nmi_after`, `nmi_gain_pct`, `translation_mm[3]`,
`rotation_deg[3]`, `n_cost_evals`, `resampled_to_fixed_grid`.
Sidecar: `<base>_coreg_xfm.txt` — the 4×4 world matrix.

### 3.6.7 `normalization` — MNI152, reslice or 12-DOF affine

`steps_align.normalization`. Two modes:

| mode | default for | what it does |
|---|---|---|
| `reslice` | 4D fMRI | `nilearn.image.resample_to_img` onto the MNI152 grid, no transform estimated — this is what keeps the entire time series intact |
| `affine` | structural | staged **6 → 9 → 12 DOF** affine estimated against the template by the same Powell/NMI machinery, then applied |

Target grid: the bundled MNI152 2 mm template, resampled to `target_resolution_mm`
(default **3 mm for 4D**, **2 mm for structural**).

**Fair baseline.** Similarity "before" is measured on the *same output grid* with no
transform (a pure reslice), not on the input's own grid — otherwise interpolation would be
confounded with alignment. Reported: `corr_with_template_before/after` and
`nmi_with_template_before/after`, plus the estimation-internal
`estimation_nmi_before/after`.

**Time-axis guard**: if `n_timepoints_in ≠ n_timepoints_out` the step raises rather than
writing a volume that silently destroyed the time series.

Metrics also include `mode`, `template` (`MNI152_2mm`), `target_resolution_mm`, `output_mb`,
`n_cost_evals`. Sidecar in affine mode: `<base>_norm_xfm.txt`.

Limitation stated: **linear only** (≤ 12 parameters). SPM unified segmentation, FSL FNIRT
and ANTs SyN additionally warp non-linearly, which is what makes small structures line up
across people. Niarb's normalised images are intended for atlas lookup and teaching, not
publication-grade group statistics.

### 3.6.8 `tissue_segmentation` — 3-class Gaussian mixture

`steps_spatial.tissue_segmentation`.

* 4D input is reduced to its mean volume (recorded as `segmented:
  "mean_volume_of_4d"`).
* Mask: above the `mask_percentile` (default 5) percentile of positive voxels; refuse if
  < 100 voxels.
* `sklearn.mixture.GaussianMixture(n_components=3, covariance_type="full", random_state=0,
  n_init=1, max_iter=100)` fitted on a strided sample (≤ 150 000 voxels), then
  `predict_proba` on all masked voxels.
* **Class naming**: by default the MNI GM/WM priors (`nilearn.datasets.load_mni152_gm/
  wm_template`, resampled onto the image) decide which component is GM and which is WM
  (`class_assignment_rule = "mni_priors"`); if unavailable, ascending intensity order is
  used (`"intensity_order"`, i.e. CSF < GM < WM on a T1).
* Output: a uint8 label map (1 = CSF, 2 = GM, 3 = WM) plus three probability maps as
  sidecars (`<base>_seg_{csf,gm,wm}.nii.gz`), which the denoising tab reads for WM/CSF
  regressors (thresholded at p > 0.9).

Metrics: `csf_ml`, `gm_ml`, `wm_ml`, `gm_fraction`, `class_means[3]`,
`class_assignment_rule`, `mask_voxels`.
Limitations stated: intensity-only clustering, no spatial smoothness term, no bias model of
its own; noisier than SPM unified segmentation or FSL FAST; adequate for WM/CSF regressors
and for *seeing* the classes, not for morphometry.

### 3.6.9 `spatial_smoothing`

`nilearn.image.smooth_img(img, fwhm)` (3D and 4D safe), default **FWHM 6 mm**.
`fwhm ≤ 0` is refused — a zero-width kernel would leave the data byte-identical, which is a
no-op, not a processing step. Metrics: `fwhm_mm`, `intensity_std_before/after`,
`mean_abs_diff`. Ordered at `order_hint = 95`, i.e. **after** normalisation, so the kernel is
defined in template space.

### 3.6.10 `temporal_filtering` *(kept reachable; superseded by the Denoising tab)*

Zero-phase Butterworth **high-pass** via `scipy.signal.butter(..., output="sos")` +
`sosfiltfilt`, cutoff expressed as a period in seconds (default 128 s ⇒ 1/128 Hz).
Order = `clip(n_t // 4, 1, 3)`; `padlen = min(3·order, n_t − 1)`; only voxels with non-zero
temporal SD are filtered.
Refusals: not 4D; `highpass_cutoff ≤ 0`; `n_t < 10`; cutoff frequency ≥ Nyquist; all-flat data.
There is deliberately **no identity fallback**.

### 3.6.11 `denoising` *(kept reachable; delegates to the Denoising module)*

The `denoising` step id calls `pipelines.denoising.confound_regression`:
`nilearn.image.high_variance_confounds(n_confounds)` (CompCor-style) +
`clean_img(detrend=True, standardize=False, confounds=…, t_r=TR)`.
`n_confounds` is clamped to `[1, n_t − 2]`. Reports `variance_reduction_pct`, measured as
the drop in summed temporal variance over voxels with non-zero SD, and asserts the time axis
survived. Band-pass, outlier detection and censoring live in the Denoising tab (`04`).

### 3.6.12 `distortion_correction` — an explicit, documented refusal

Always raises `StepNotApplicableError`:

* without a fieldmap, because EPI unwarping is impossible without one;
* with a fieldmap, because fieldmap-based unwarping is **not implemented** — and copying the
  data unchanged while calling it corrected would be a fake step. The message points at FSL
  `topup`/`fugue` and SPM FieldMap.

This is the clearest instance of the project's honesty rule: a menu entry exists (so a
student learns the step exists and why it matters) but it can never silently do nothing.

## 3.7 Run orchestration

`api/preprocessing.py::_run_preprocessing`:

1. Detect the modality of every input **once**, store on the task.
2. Resolve the gate for each requested step, and determine the index of the genuinely last
   runnable step (so `_preprocessed` lands on the real final output).
3. For each file, chain the steps. Per step:
   * cancellation requested → skip with a reason;
   * `status == not_applicable` → **hard gate**: record `skipped` + `reason`, broadcast, continue;
   * otherwise run in a worker thread with a progress callback;
   * on success: attach `metrics`, `sidecars`, `changed`, `note`, `limitations`,
     `report_only`; generate a before/after preview (best-effort, never fatal); run the
     opt-in quality check (also never fatal); chain the output forward;
   * `StepNotApplicableError` raised by the pipeline itself → recorded as an explicit skip,
     **not** a failure, and the remaining steps still run;
   * any other exception → `failed`, and the remaining steps for *that file* are abandoned.
4. Sidecars accumulate across the chain into `qc_extras`, so e.g. a brain mask written early
   is what a later quality check measures inside.
5. Quality checks are *recorded* after the step chain that produced them, so a reader going
   down the notebook meets the step before the check validating it.
6. One reproducibility action is recorded per file, containing executed steps, resolved
   per-step parameters, ordered outputs, metrics, skipped steps with reasons, sidecars,
   `changed` proofs, notes and limitations.

## 3.8 Before/after preview

`preprocessing_meta/preview.py::make_before_after(input, output, step)`:

* takes the mid-axial (z) slice of the input and the output — for 4D the mean over time
  first, so the comparison is stable;
* renders both as small dark-themed base64 PNGs (≤ 256 px, dpi 72, robust 1–99 percentile
  windowing, `np.rot90` for a natural orientation);
* adds a step-relevant `metrics_delta`;
* **never raises**: on any failure it returns `None`, so preview generation can never break a
  real run.

## 3.9 Verified by

`backend/tests/test_preprocessing_steps.py` (24), `test_preprocessing_wp3.py` (10),
`test_pipelines.py` (26), `test_setup_preprocessing_polish.py` (13),
`test_golden_paths.py` (3). Full-suite status at the time of writing: **287 passed**
(see `11-testing-verification.md`).
