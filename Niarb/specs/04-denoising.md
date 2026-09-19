# 04 · Denoising

`backend/pipelines/denoising.py` (1 124 LOC) + `backend/api/denoising.py` (348 LOC).
Design spec: `docs/repolish/SPEC-DENOISING.md`.

**Scope, exactly:** band-pass filtering, simple signal-outlier detection, removal of those
outliers, confound regression, and the numbers needed to explain *why* a given frame was
thrown out.

## 4.1 The central design decision: one `signal.clean` call

Everything runs through a single `nilearn.signal.clean` invocation, because nilearn 0.12.1
already implements the scientifically correct order:

```
detrend
  → cubic-spline interpolation over censored frames
  → Butterworth band-pass of signals AND confounds with the same filter
  → censor the flagged frames
  → regress the confounds
  → (optionally) standardise
```

Two properties matter here:

* **interpolate → filter → censor** is the Power et al. (2014) recommendation. Censoring
  before filtering makes the sample non-uniform; filtering raw spiky data smears the spike
  into its neighbours.
* **Filtering the confounds with the same filter as the signal** is Lindquist et al. (2018):
  regressing an unfiltered confound out of filtered data reintroduces the frequencies the
  filter just removed.

Every requested regressor therefore becomes a column of **one** confound matrix handed to
that single call — never a second cleaning pass.

Call signature actually used:

```python
clean(Y,
      detrend=bool(bandpass.detrend),   # default True
      standardize=False,                # keep BOLD units; the viewer shows real values
      sample_mask=keep_idx_or_None,     # censoring
      confounds=conf_matrix_or_None,
      standardize_confounds=True,
      filter="butterworth" | False,
      low_pass=high_hz, high_pass=low_hz,
      t_r=tr, extrapolate=False)
```

Note the deliberate naming inversion at the API boundary: the request body's `low_hz` is
the **high-pass edge** (slow end kept) and `high_hz` the **low-pass edge**.

## 4.2 Defaults

```python
DEFAULTS = {
  "bandpass": {"enabled": True, "low_hz": 0.01, "high_hz": 0.10, "detrend": True},
  "outliers": {"enabled": True, "fd_thresh_mm": 0.5, "std_dvars_thresh": 1.5,
               "gs_z_thresh": None, "contiguous": [0, 0], "policy": "censor"},
  "confounds": {"compcor_n": 0, "motion": False, "motion_derivatives": False,
                "wm_csf": False, "global_signal": False},
}
```
0.01–0.10 Hz is the conventional resting-state band. The default policy is chosen by run
length: `censor` when `n_t ≥ 60`, otherwise `flag`.

## 4.3 TR resolution

`resolve_tr(file_path, user_tr)` → `(tr_s, source ∈ {user, header, pixdim})`.

Order of precedence: the user's typed value → the NIfTI header (via the single
`detect_modality` implementation) → **refusal**. Niarb will not assume 2.0 s for filtering,
because a band-pass against a wrong TR is silently wrong in a way nothing downstream reveals.
Plausibility window: `TR_MIN_S = 0.2`, `TR_MAX_S = 10.0`; outside it, the request is refused
with the measured value quoted back.

## 4.4 Band-pass guards (`check_bandpass`)

`scipy.signal.filtfilt` pads a 5th-order SOS Butterworth by 33 samples, so:

```python
FILTFILT_PADLEN = 33
MIN_TIMEPOINTS_FOR_BANDPASS = 34
```

| Condition | Code | Behaviour |
|---|---|---|
| `n_t ≤ 33` | `too_short` | **refuse** — "with a run this short, filtering would invent data rather than clean it" |
| `high_hz ≥ 0.5/TR` | `nyquist` | **refuse**, quoting the Nyquist frequency |
| `low_hz ≥ high_hz` | `band_order` | **refuse** — the band would keep nothing |
| `low_hz < 1/(n_t·TR)` | — | **warn**: below the lowest resolvable frequency, a high-pass "removes the mean and little else" |
| always | — | **warn**: zero-phase padding leaves the first and last ~15 volumes the least trustworthy part of the run |

The `nyquist` guard exists because `nilearn.signal.clean` **warns and returns the data
unfiltered** when the low-pass sits above Nyquist — precisely the silent no-op the project
forbids. Niarb refuses the request before it is made.

All four refusals are raised as `DenoisingRequestError(code, message, **extra)` and surfaced
as **HTTP 422** with the code, so the UI can focus the offending field.

## 4.5 Outlier detection (`detect_outliers`)

Input is the masked `(n_t, n_vox)` array. Three measures, evaluated per volume:

| Measure | Definition | Default threshold |
|---|---|---|
| `fd_mm` | framewise displacement, Power et al. 2012, radius 50 mm, read from `<base>_mc_motion.tsv` via the single shared loader | 0.5 mm |
| `std_dvars` | `DVARS[t] = RMS_vox(Y[t] − Y[t−1])`, divided by its own **median** over `t ≥ 1` ⇒ 1.0 = a typical frame-to-frame change | 1.5 |
| `gs_z` | global signal `Y[t].mean()`, robustly z-scored with the **MAD** (`1.4826·median|gs − median gs|`) rather than the SD, because a spike inflates the SD | off by default |

A frame is flagged when **any enabled measure** crosses its threshold. Optional
`contiguous = [before, after]` padding marks the neighbours of a flagged frame too
(Power et al. 2014: BOLD lags motion by a few seconds); padded frames get the reason
`neighbour_of_flagged`.

If no motion `.tsv` is available, FD is absent, `fd_available = False`, and a warning states
that volumes were judged by DVARS (and optionally global signal) alone. A motion file whose
row count does not match `n_t` is rejected with a message saying it belongs to a different
file.

The detector returns every per-volume trace (`fd_mm`, `dvars`, `std_dvars`, `gs_z`,
`abs_gs_z`, `t_seconds`, `crossed{}`, `flagged`, `flagged_directly`, `reasons[]`), so the
quality check draws exactly what the run decided on and cannot disagree with it.

## 4.6 Removal policies

| `policy` | Effect |
|---|---|
| `censor` | flagged frames are dropped via `sample_mask`; `<base>_nr_kept_frames.tsv` lists the survivors |
| `spike_regress` | one 0/1 regressor per flagged frame is appended to the confound matrix |
| `flag` | nothing is removed; the frames are reported |

**Scrubbing guard**: censoring is refused when fewer than `MIN_KEPT_FRAMES = 20` frames or
fewer than `MIN_KEPT_FRACTION = 0.5` of the run would survive. The policy is downgraded to
`flag`, `status` becomes `"partial"`, and a `refusal` string is returned:
*"…less than half the run survives. Niarb refused to scrub; look at the quality check and
consider excluding this participant."*
The per-volume explanations then say the scrub was **refused**, not that the user chose
"flag only" — crediting the user with a decision Niarb made for them would be dishonest.

## 4.7 Confound regressors (`build_confounds`)

| Option | Columns | Requirement |
|---|---|---|
| `compcor_n` | `compcor_00 … compcor_NN` from `nilearn.image.high_variance_confounds` | clamped to `[1, n_t − 2]`, with a note when clamped |
| `motion` | 6 realignment parameters | `<base>_mc_motion.tsv` |
| `motion_derivatives` | their backward differences (first row zero) | same |
| `wm_csf` | mean signal in `p > 0.9` WM and CSF voxels | `<base>_seg_{wm,csf}.nii.gz` on the same grid |
| `global_signal` | in-brain mean per volume | — |
| *(spikes)* | `spike_0000 …` | added automatically in `spike_regress` |

Every missing prerequisite produces a **warning naming the step that would create it**
("run Realign & unwarp first", "run Tissue segmentation first"), and the regressor is simply
not used. Global signal regression carries a mandatory note: it sharpens spatial contrast
but mathematically forces some correlations negative (Murphy et al. 2009).

The matrix is written to `<base>_nr_confounds.tsv` with a header naming every column.

## 4.8 Integrity guards in the run path

| Guard | Why |
|---|---|
| `_assert_timepoints` after `apply_mask`, after `clean`, after `unmask`, after `save_nifti` | `nilearn.masking.unmask` has been observed to change temporal metadata; a silently truncated time series is worse than an error, because every downstream correlation stays plausible and is wrong |
| output written through `save_nifti` with the **source header**, then the file is re-loaded and its `pixdim[4]` compared to the TR used | `unmask` returns `pixdim[4] = 1.0`, i.e. the TR is lost |
| byte-identical output → `RuntimeError` | "Either every option was switched off, or this is a bug" |
| empty mask → `DenoisingRequestError("empty_mask")` | no signal to denoise |
| supplied mask whose shape ≠ data shape | ignored with a warning; a mask is estimated instead |

There is **no `except: data.copy()`** anywhere in the module, by explicit policy.

## 4.9 Outputs

* Volume: `<base>_nr.nii.gz` (float32).
* `<base>_nr_outliers.tsv` — written **always**, even in `flag` mode:
  `volume, t_seconds, fd_mm, std_dvars, gs_z, flagged, reason`.
* `<base>_nr_kept_frames.tsv` — only when censoring.
* `<base>_nr_confounds.tsv` — only when regressors were used.

Metrics returned:

| key | meaning |
|---|---|
| `n_volumes`, `n_volumes_out`, `n_flagged`, `pct_flagged` | bookkeeping |
| `mean_fd_mm`, `max_fd_mm` | `None` when no motion file was available |
| `max_std_dvars`, `max_abs_gs_z` | worst frame per detector |
| `policy`, `requested_policy` | differ when the scrubbing guard intervened |
| `band_hz`, `tr_s`, `tr_source`, `detrend` | what was actually applied |
| `n_confound_columns`, `confound_columns[]` | the regressors used, by name |
| `variance_reduction_pct` | `100·(1 − Σvar_after/Σvar_before)` over voxels with non-zero SD |
| `dof_lost` | `n_confound_columns + n_censored_frames` |
| `tsnr_before`, `tsnr_after`, `tsnr_note` | see below |
| `n_brain_voxels` | mask size |

**tSNR caveat, stated in the payload.** Detrending removes the mean by construction, so a
naive "after" tSNR would collapse to ~0 and read as a catastrophe when the filter in fact
worked. Niarb therefore computes `tsnr_after` as *original* mean signal ÷ *cleaned* SD, and
ships the explanation as `tsnr_note` so the number is never read as something it is not.

`changed` proof: `volumes_removed` when censoring, otherwise `mean_abs_diff`.

## 4.10 Per-volume explanations (`explain`)

For each flagged volume the run returns a **templated** sentence over the measured numbers —
never free text, never an LLM — naming the value *and* the line it crossed. Example shape:

> Volume 47 (94.0 s): the head moved 0.83 mm between volume 46 and volume 47 — 66 % over the
> 0.5 mm limit; and the image changed 2.1× more than a typical volume-to-volume change
> (std-DVARS 2.10 vs the 1.5 limit), so it was removed from the time series.

An extra clause is appended when the previous frame was flagged and only DVARS crossed:
*"DVARS compares each volume with the one before it, so part of this is the echo of the
spike at volume N−1, not new motion."*

Each entry carries `{volume, t_seconds, measures{fd_mm, std_dvars, gs_z → {value,
threshold, enabled, crossed, over_by_pct}}, primary, explanation, action}`, where `primary`
is the detector that was exceeded by the largest relative margin.

## 4.11 Applicability probe (`applicable`)

`GET /denoising/applicable` answers, before the user touches a control:
modality, `is_4d`, `n_timepoints`, resolved `tr_s` + `tr_source` (or `tr_error`),
`can_bandpass` + `bandpass_reason`, `nyquist_hz`, `run_duration_s`,
`lowest_resolvable_hz`, `min_timepoints_for_bandpass`, the discovered `motion_tsv`,
`brain_mask` and `segmentation` sidecars, `available_confounds`, `default_policy` and the
full `DEFAULTS` block. The UI greys out unavailable options **with the reason attached**,
rather than offering dead controls.

Sidecar discovery walks the stacked-flag file name backwards one flag at a time
(`_sidecar`), so a file called `sub_stc_mc_bet_preprocessed.nii.gz` still finds
`sub_stc_mc_motion.tsv`.

## 4.12 Denoising quality check

`qc/steps.py::qc_denoising` produces four figures — `outlier_traces`,
`carpet_before_after`, `power_spectrum`, `variance_explained` — from the *same* detection
arrays the run used, plus the per-volume explanations. See `05-quality-control.md`.

## 4.13 Verified by

`backend/tests/test_denoising.py` (28 tests) covers TR resolution and its refusals, each
band-pass guard, the outlier detectors, the scrubbing guard and its "policy_forced" wording,
confound assembly with and without sidecars, the time-axis and TR-preservation guards, and
the no-op refusal.
