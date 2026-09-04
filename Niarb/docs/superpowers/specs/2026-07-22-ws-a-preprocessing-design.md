# WS-A — Preprocessing That Provably Works (Design Spec)

Date: 2026-07-22
Status: Approved (A1–A4)
Guiding constraint from user: **be certain preprocessing actually works; use the
simplest solutions; reuse from existing libraries/software (nilearn, scipy — already deps).**

## Goal

Make Niarb's preprocessing genuinely transform data (no silent no-ops), add a real
**denoising** step, give outputs a coherent cumulative flag-naming scheme reusable as inputs,
and make the step-by-step + automatic UX legible with before/after evidence. Every "works"
claim is backed by a metric proving the data changed and by a pytest.

## Current state (audited 2026-07-22)

- `backend/pipelines/preprocessing.py` — real scipy/nilearn implementations for:
  quality_check, spatial_smoothing, normalization (resample→MNI152), skull_stripping,
  motion_correction (center-of-mass realign), temporal_filtering (butterworth highpass, sos),
  bias_field_correction, tissue_segmentation (k-means), slice_timing. Offline, no FSL/SPM/ANTs.
- `backend/preprocessing_meta/registry.py` — `STEP_SPECS` (11 steps), modality gating
  (`recommended|allowed|not_applicable`), `recommended_pipeline()`, `applicable_steps()`.
- `backend/preprocessing_meta/preview.py` — per-step before/after PNG + `metrics_delta`.
- Hard gating: 4D-only steps raise `StepNotApplicableError` on 3D → recorded as `skipped`.

### Confirmed gaps (what WS-A fixes)

1. **No denoising step exists.** No `_nr` implementation; `temporal_filtering` ≠ denoising.
2. **`distortion_correction` is a silent identity copy** (saves input unchanged with a note) —
   violates the "no silent no-op" rule.
3. **Filename suffixes are per-step and non-cumulative** (`_smoothed`, `_mc`, …; last step
   `_preprocessed`); they don't match the intended `_qc/_sm/_nr…` flag scheme and an output
   isn't obviously re-feedable as the next input.

## A1 — Denoising engine (priority)

Add step id `denoising` (label "Denoising / Confound Regression").

- **Implementation (simplest, reuse nilearn):** `nilearn.image.clean_img` on 4D data with
  regressors assembled from what we already compute:
  - linear + optional polynomial detrend (`detrend=True`),
  - mean signal from WM and CSF masks (derived from `tissue_segmentation` output when
    available; otherwise computed inline via the same k-means used there),
  - motion displacement series from `motion_correction` when available (optional),
  - `standardize` off by default (keep BOLD units), `t_r` from header.
- **aCompCor is out of scope for A1** (user asked for simplest). Leave a clean seam
  (`method` param defaulting to `"confound_regression"`) so aCompCor/ICA can be added later.
- **Modality:** `requires_4d = True`; `not_applicable` for structural (gated like temporal_filtering).
- **Proof it works (non-negotiable):** returned `metrics` include temporal-variance-reduction
  (e.g. mean voxel variance before vs after, % reduction) and it MUST be non-zero on real 4D.
  `metrics_delta` in preview must differ.
- **Test:** pytest loading a 4D sample, running `denoising`, asserting output array ≠ input and
  variance strictly decreased for active voxels.

## A2 — Step honesty

- `distortion_correction`: without a fieldmap it cannot do real work → change its dispatch to
  raise `StepNotApplicableError("distortion_correction", "Requires a fieldmap; none provided.")`
  and set `status_for` appropriately (or keep `allowed` but always skip w/ reason when no
  fieldmap param). Result: it is recorded as `skipped` with a reason, never a silent copy.
- Audit every remaining step's "empty volume / too-few-timepoints" early-return branches: each
  must either genuinely transform or be reported as `skipped`/`note`, never presented as a
  successful transform when it copied input.

## A3 — Cumulative flag naming + output folder

- **Flag map (one suffix per applied step, appended in order):**
  `quality_check→qc, denoising→nr, spatial_smoothing→sm, motion_correction→mc,
  slice_timing→stc, temporal_filtering→tf, bias_field_correction→bf, skull_stripping→bet,
  tissue_segmentation→seg, normalization→norm, registration→reg`.
- **Cumulative naming:** output name derives from the *input* file name + `_<flag>`. Feeding
  `sub_nr.nii.gz` through smoothing yields `sub_nr_sm.nii.gz`. The `_preprocessed` special-case
  for `is_last_step` is dropped in favor of the transparent cumulative chain (final file is just
  the last cumulative name; optionally also copied to `<original>_preprocessed.nii.gz`).
- **Output folder:** the user-chosen output directory is honored end-to-end (already a param;
  ensure the API route + frontend pass it and every output lands there). Original file untouched.
- Any output file is loadable in the viewer and re-selectable as the next step's input.

## A4 — Step-by-step + automatic UX with before/after

- **Manual mode:** user picks any applicable step, in any order, on any (raw or intermediate)
  file; output becomes a new selectable file. Non-applicable steps disabled with reason.
- **Automatic mode:** run `recommended_pipeline(modality)` end-to-end, then let the user scrub
  step-by-step through how the volume evolved.
- **Each step shows:** before/after (extend `preview.py`; side-by-side, and/or a small
  animated toggle) + a short "what should have happened" note sourced from the registry `why`
  field + a confirmation derived from `metrics`/`metrics_delta` that it actually happened.

## Out of scope (later cycles)

aCompCor/ICA denoising; real fieldmap-based distortion correction; multi-file/batch UX polish;
frontend visual redesign beyond wiring the above.

## Verification plan

- New/updated pytest: denoising changes data & reduces variance; distortion_correction is
  skipped w/ reason (not a copy); cumulative naming produces expected filenames; output folder
  honored.
- Full backend suite green offline (`pytest`). Frontend: no new `tsc`/`vitest`/`vite build`
  regressions after wiring.
- Manual golden path: load 4D sample → run denoising → before/after preview shows variance drop.
