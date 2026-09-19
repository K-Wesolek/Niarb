# 11 · Testing & verification

Both suites were executed against the working tree documented here.

| Suite | Runner | Result | Wall time |
|---|---|---|---|
| Backend | `pytest` (Python 3.10, `Niarb/.venv`) | **287 passed**, 0 failed, 239 warnings | 145 s |
| Frontend | `vitest` (jsdom) | **111 passed** in 12 files | 4.9 s |

Commands:

```bash
.venv/bin/python -m pytest backend/tests -q      # 287 passed in 145.32s
bun run test                                     # 111 passed (12 files) in 4.89s
```

Both run **completely offline**: every fixture is either synthetic or a bundled sample.

## 11.1 What the backend suite proves

Niarb's tests are deliberately written as *behavioural guarantees*, not coverage. The
docstring of each module states the guarantee it holds.

| Module | Tests | Guarantee |
|---|---|---|
| `test_preprocessing_steps.py` | 24 | No step ever writes a byte-identical volume and calls it success; normalisation keeps the 4D time series **and its TR** intact; realignment **recovers a known injected rigid motion** and writes the motion sidecar in the exact format the FD quality check and the denoising outlier detector consume; a step that cannot run raises `StepNotApplicableError` with a reason instead of faking a result; **the input file is never modified** |
| `test_denoising.py` | 28 | The band-pass really removes out-of-band power and really keeps in-band power ("a filter that quietly does nothing is the worst kind of bug"); an impossible request is a reasoned 422 and never a guess (no assumed TR, no filtering of a run too short to filter, no low-pass above Nyquist — where nilearn merely warns and returns the data unfiltered); an **injected spike is found** and the reason is explained in words naming the measure and the threshold; censoring really shortens the file, and Niarb refuses to censor a run into uselessness |
| `test_qc.py` | 18 | A QC exists exactly where it is meaningful and nowhere else; every declared plot really renders to a **non-trivial PNG** (the regression that would have caught the historical `plot_matrix` failure); the numbers are JSON-native and the interpretation quotes them; a broken QC degrades to `status="failed"` instead of raising; FD comes from the **one** shared implementation, not a second copy |
| `test_pipelines.py` | 26 | Cross-cutting pipeline behaviour: smoothing, brain extraction, motion correction, connectivity, atlas management, export; includes `test_denoising_changes_data` and `test_denoising_reduces_temporal_variance` |
| `test_preprocessing_wp3.py` | 10 | Modality detection and the applicability registry: gating, reasons, defaults, recommended pipelines |
| `test_atlas_offline.py` | 14 | Every atlas loads with **no network**, and its labels and voxel values are mutually consistent |
| `test_atlas_spatial.py` | 8 | Atlas affine/geometry metadata, threshold-derived label volumes, region-at-coordinate |
| `test_atlas_connectivity.py` | 18 | Region × region matrices, rejected `kind`s, hemisphere splitting, and the dropped-region bookkeeping |
| `test_surface_labels.py` | 14 | `vol_to_surf` sampling, per-hemisphere centroids, unlabelled-fraction reporting |
| `test_voxel_analysis.py` | 5 | Seed correlation (including the NaN background and the float32 write), pairwise r, out-of-bounds and 3D refusals |
| `test_reproducibility.py` | 9 | Session append/persist/edit semantics and code generation |
| `test_golden_session.py` | 5 | "Everything meaningful the user does lands in the notebook, with real outputs and a real library call" — drives the **real route handlers** through load sample → preprocess → activate atlas → define two ROIs → correlate them → atlas connectivity matrix → per-region BOLD |
| `test_golden_paths.py` | 3 | End-to-end golden paths on bundled samples with the network unreachable: 4D fMRI → motion correction → smoothing → temporal filtering → correlation connectivity, asserting a **real AAL matrix with real region names and no fallback parcellation** |
| `test_notebook_outputs.py` | 10 | Rich outputs render, including the honest message when a referenced figure has disappeared |
| `test_setup_preprocessing_polish.py` | 13 | Real bundled datasets, dense AAL labels, brain-mask preview with a manual region, honest cancellation, and **no navigation in the notebook** |
| `test_open_url.py` | 7 | The Resources tab's outbound-link route and its scheme guard |

Note that `test_pipelines.py`'s module docstring still mentions classification, PCA/t-SNE and
clustering — those pipelines were removed when ML went out of scope, and the docstring is
stale; the collected tests in that file cover preprocessing, connectivity, atlas and export
only.

## 11.2 What the frontend suite proves

| File | Cases | Focus |
|---|---|---|
| `app.test.ts` | 21 | store behaviour, file lifecycle, notifications, page switching |
| `overlayStore.test.ts` | 17 | the layer model: ordering, base replacement, per-panel isolation, URL resolution |
| `setupPolish.test.ts` | 16 | Setup page behaviour with real samples and persisted state |
| `edu3d.test.ts` | 16 | the educational brain — **including a spy asserting that it records nothing** |
| `denoising.test.ts` | 9 | typed 422 handling and the outlier explanation rendering |
| `visualizePage.test.ts` | 9 | panel wiring, crosshair linking, file selection |
| `atlasColorMap.test.ts` | 6 | label → NiiVue `ColorMap` conversion for sparse parcellations |
| `pipeline.test.ts` | 5 | the derived workflow-stage state machine |
| `notebook.test.ts` | 5 | session feed ordering and export actions |
| `applyTheme.test.ts` / `appStoreTheme.test.ts` | 3 / 2 | theme tokens applied to `<html>`, persisted |
| `qcPanel.test.ts` | 2 | QC panel rendering incl. the "no QC, here's why" state |

## 11.3 Verification philosophy

The project rule is that **no processing step may be called "working" without before/after
evidence**. This appears in three layers:

1. **In the code** — `assert_changed`, `_assert_timepoints`, the TR re-read, the scrubbing
   guard, the identity-transform refusals.
2. **In the payload** — every step returns `changed {metric, value}` and its metrics; the
   user sees the evidence, not a green tick.
3. **In the tests** — synthetic data with a *known* answer (an injected rigid motion, an
   injected spike, a synthesised out-of-band oscillation), so the test can assert the
   pipeline recovered it, rather than merely asserting "returns something".

## 11.4 Known warning classes (non-fatal)

* A nilearn `DeprecationWarning` for `standardize='zscore'` inside the legacy
  `confound_regression` path (`clean_img`); the current denoising path already uses
  `zscore_sample` where standardisation is applied.
* A `UserWarning` from `NiftiLabelsMasker` listing labels dropped when the atlas is resampled
  onto a low-resolution synthetic fixture — this is the exact behaviour that
  `atlas_connectivity` surfaces to the user as `regions_lost_in_resampling`.

## 11.5 What is *not* covered

* No GUI end-to-end (Playwright-style) tests; the desktop shell is exercised manually.
* No performance/benchmark suite; timings quoted in this documentation are single-run
  observations on the development machine.
* No multi-platform CI matrix; the app has been developed and run on Linux
  (Pop!\_OS / kernel 7.1.5).
