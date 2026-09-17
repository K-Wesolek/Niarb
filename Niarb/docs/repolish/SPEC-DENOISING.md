# SPEC-DENOISING — Niarb (Area 2)

Research agent, 2026-09-04. Scope is exactly what the user asked for and nothing more:
**band-pass filtering + simple outlier detection + removal of those outliers + a quality check that
explains WHY a given spike was thrown out.** The elaborate aCompCor/ICA/global-signal design in
RESEARCH.md §2 is **withdrawn**; the one confound-regression capability that already exists and is
tested stays available as an *option*, so nothing is lost.

All numbers measured under `Niarb/.venv` (nilearn 0.12.1, scipy 1.14.1, numpy 2.2.6).

---

## 1. Where the code lives

New module `backend/pipelines/denoising.py`, new router `backend/api/denoising.py`.

Moved in **verbatim** (nothing lost):
* `_denoising` (`backend/pipelines/preprocessing.py:369-433`) → `confound_regression()` — the
  `high_variance_confounds` + `clean_img` path, still reachable, still covered by
  `backend/tests/test_pipelines.py`. It becomes the optional `confounds.compcor_n` switch below.
* `_temporal_filtering` (`preprocessing.py:313-366`) → replaced by `bandpass()`, and its **silent
  identity fallback at `:360-362` is deleted** (CLAUDE.md §2.1 violation).

The old step ids `denoising` and `temporal_filtering` stay in `STEP_SPECS` so recorded sessions
replay, but they delegate to the new module (see SPEC-PREPROCESSING §4).

---

## 2. One call does everything, in the right order

`nilearn.signal.clean` in 0.12.1 already implements the scientifically correct sequence, and its
source proves it (`.venv/.../nilearn/signal.py`, `_handle_scrubbed_volumes` / `_censor_signals`):

1. detrend,
2. **cubic-spline interpolation over the censored frames** (`_interpolate_volumes`),
3. Butterworth band-pass of **signals and confounds with the same filter** (Lindquist et al. 2018,
   so the regressors stay orthogonal to the data),
4. **censor** the flagged frames (`_censor_signals`) — *after* filtering,
5. regress the confounds (QR),
6. standardise.

**This settles the "filter first or scrub first?" question.** Interpolate → filter → censor is the
Power et al. (2014) recommendation: censoring before filtering makes the sample non-uniform and
smears the artefact across the whole run through the filter; filtering the raw spiky data spreads
the spike into its neighbours. nilearn does the right thing, so **Niarb must not hand-roll this**.

Canonical call (operate on the masked 2-D array — see the timing note):

```python
from nilearn.masking import compute_epi_mask, apply_mask, unmask
from nilearn.signal import clean

mask   = nib.load(mask_path) if mask_path else compute_epi_mask(img)   # 0.063 s on the sample
Y      = apply_mask(img, mask)                    # (n_t, n_vox) — 0.16 s
Ycl    = clean(
    Y,
    detrend=True,
    standardize=False,                            # keep BOLD units; the viewer shows real values
    sample_mask=keep_idx,                         # np.ndarray of KEPT frame indices, or None
    confounds=confound_matrix,                    # (n_t, k) or None
    standardize_confounds=True,
    filter="butterworth",
    low_pass=0.10, high_pass=0.01, t_r=tr,
    extrapolate=False,                            # do not extrapolate leading/trailing censored frames
)
out = unmask(Ycl, mask)
out.header.set_zooms(tuple(img.header.get_zooms()[:3]) + (tr,))   # MANDATORY, see the defect below
```

**Defect to work around (measured):** `nilearn.masking.unmask` returns an image whose
`pixdim[4]` is **1.0**, i.e. the TR is lost. Always restore it before saving, and assert it in a
test. (`resample_img`/`resample_to_img`, by contrast, do preserve the TR.)

**Performance (measured on the 31×37×31×36 sample):**
| call | time |
|---|---|
| `apply_mask` | 0.161 s |
| `signal.clean` band-pass on (36, 2913) | **1.573 s** |
| `clean_img(img, ..., mask_img=mask)` | 1.700 s |
| `clean_img(img, ...)` **without a mask** | **14.394 s** |

Never call `clean_img` without `mask_img`. Prefer `apply_mask` + `signal.clean` + `unmask`, because
the same masked array is what the outlier detector and the QC plots already need.

---

## 3. Band-pass

### 3.1 TR resolution (exact order)

1. `parameters["tr_s"]` if the user typed one (UI field, pre-filled) — always wins.
2. `nibabel` header: `img.header.get_zooms()[3]`, falling back to `float(header["pixdim"][4])`.
   `backend/preprocessing_meta/detect.py:83-98` already implements exactly this and reports where
   the value came from in `notes` — reuse `detect_modality(path)["tr_s"]`, do not re-derive.
3. If neither yields a value in the plausible range **0.2 s ≤ TR ≤ 10 s**: do **not** silently
   assume 2.0 s for a filtering operation. Return HTTP 422 from `/denoising/run` with
   `{"error": "tr_required", "message": "This file's header carries no usable TR (pixdim[4]=…). Band-pass
   filtering is meaningless without it — type the TR from your scanner protocol."}` and let the UI
   focus the TR field. (`detect.py`'s 2.0 s default is fine for *reporting*; it is not fine as the
   basis of a filter.)

`detect.py:26` `DEFAULT_TR_S = 2.0` must therefore never reach `bandpass()`; pass `tr_source`
(`"user" | "header" | "pixdim"`) through to the metrics and the notebook.

### 3.2 Guards (all measured; nilearn does NOT protect you)

| condition | nilearn 0.12.1 behaviour | what Niarb must do |
|---|---|---|
| `low_pass >= 0.5/TR` (above Nyquist) | **warns and returns the data unfiltered** — a silent no-op | raise `StepNotApplicableError`: *"A 0.60 Hz low-pass is impossible at TR 2 s: the fastest frequency this data can represent is 0.25 Hz (Nyquist). Lower the cut-off."* |
| `high_pass >= low_pass` | `ValueError` | catch, re-raise with the plain-language message |
| `n_timepoints <= 33` | `ValueError: The length of the input vector x must be greater than padlen, which is 33` (filtfilt padding for the order-5 SOS filter) | explicit skip: *"Band-pass needs more than 33 volumes (this run has N). Butterworth filtering needs padding room; with a run this short, filtering would invent data."* Measured: 6/8/12/20 frames fail, 36 frames work. |
| `high_pass < 1/(n*TR)` | filters, but the requested frequency is not resolvable | run it, and warn: *"Your run is N×TR = X s long, so the lowest frequency it can resolve is 1/X = f Hz. A high-pass below that removes the mean and little else."* (36 frames × 2 s → 0.0139 Hz, above the usual 0.01 Hz request.) |

### 3.3 Defaults and filter description

* `low_pass = 0.10 Hz`, `high_pass = 0.01 Hz`, `detrend = True`.
  (Standard resting-state band; Biswal et al. 1995; used by CONN and fMRIPrep-style pipelines.)
* Filter: nilearn `butterworth`, **order 5, zero-phase (`scipy.signal.filtfilt` on SOS)** — no phase
  distortion, effective order 10. Report it verbatim in the notebook.
* Edge behaviour: `filtfilt` pads by `padlen=33`; the first/last ~15 frames are still the least
  trustworthy. Say so in the QC note rather than pretending otherwise.

**Measured proof it works** (0.25 Hz and 0.05 Hz sinusoids injected into the sample, TR 2 s,
band 0.01–0.10 Hz): power at 0.25 Hz **−98.9 %**; power at 0.05 Hz **kept at 101.6 %**.

---

## 4. Outlier detection — three simple measures

All computed on the masked array `Y` (n_t × n_vox) plus the motion TSV from realignment
(SPEC-PREPROCESSING §2.5).

```python
# 1. Framewise displacement (needs <base>_mc_motion.tsv)
params = np.loadtxt(motion_tsv, skiprows=1)                 # (n_t, 6): mm, mm, mm, rad, rad, rad
d  = np.abs(np.diff(params, axis=0))
fd = np.concatenate([[0.0], d[:, :3].sum(1) + 50.0 * d[:, 3:].sum(1)])

# 2. DVARS and its robust standardisation
dv      = np.concatenate([[0.0], np.sqrt((np.diff(Y, axis=0) ** 2).mean(axis=1))])
std_dv  = dv / np.median(dv[1:])                            # 1.0 = a typical frame-to-frame change

# 3. Global-signal robust z
gs  = Y.mean(axis=1)
mad = 1.4826 * np.median(np.abs(gs - np.median(gs)))
gz  = (gs - np.median(gs)) / (mad if mad > 0 else 1.0)
```

### Thresholds (defaults, all user-adjustable)

| measure | default | citation |
|---|---|---|
| FD | **> 0.5 mm** | Power et al. 2012 (NeuroImage 59:2142) proposed 0.5 mm; Power et al. 2014 (NeuroImage 84:320) uses 0.2–0.5 mm; fMRIPrep's `--fd-spike-threshold` default is 0.5 mm |
| std-DVARS | **> 1.5** | Power et al. 2014; fMRIPrep's `--dvars-spike-threshold` default is 1.5 |
| global-signal robust z | **> 3** (off by default) | the standard 3-MAD convention; offered because it catches whole-brain intensity jumps that neither FD nor DVARS sees |

A frame is flagged when **any enabled measure** crosses its threshold (`OR`, not `AND` — a spike is
a spike whichever detector saw it).

Optional (default **off**, because the user asked for "simple"): `contiguous = [1, 2]` — also censor
1 frame before and 2 after each flagged frame (Power et al. 2014). Expose it as a single checkbox
"also drop the neighbouring frames (Power 2014)" with the explanation that BOLD lags motion.

**Measured on the bundled sample with two injected spikes (t=10 at 2.5σ, t=23 at 1.2σ):**
4 of 36 frames flagged — t=10 (FD 0.71 mm, std-DVARS 10.75, gz 48.1), t=11 (std-DVARS 10.39),
t=23 (std-DVARS 5.39, gz 23.7), t=24 (std-DVARS 5.25). Without injected spikes the clean sample
gives std-DVARS max 1.18, i.e. **no false positives at threshold 1.5**.

Note for the educational copy: DVARS at frame *t* compares *t* with *t−1*, so **one bad frame
always shows up as two high DVARS values** (t and t+1). The QC must explain this, otherwise
students think two frames were corrupted.

`<base>_nr_outliers.tsv` (written always, even in `flag` mode):

```
volume	t_seconds	fd_mm	std_dvars	gs_z	flagged	reason
0	0.0	0.0000	0.000	0.00	0	
10	20.0	0.7100	10.752	48.10	1	FD>0.5;stdDVARS>1.5;GSz>3
```

---

## 5. "Removal" — what it means, concretely

Three policies, one dropdown, `policy` in the request:

| policy | what happens | when to use | what it costs |
|---|---|---|---|
| `flag` (default for runs < 60 frames) | nothing is removed; the TSV + QC report the frames | short runs, first look | nothing removed → artefacts remain in the data |
| `censor` (**default** when ≥ 60 frames and < 30 % flagged) | `sample_mask = np.where(~flagged)[0]` passed to `signal.clean` → interpolate-filter-censor; the written NIfTI has **fewer volumes** | the standard scrubbing recipe for connectivity | breaks the 1:1 mapping to acquisition time; task GLMs need the kept-frame list |
| `spike_regress` | one column per flagged frame (1 at that frame, 0 elsewhere) appended to `confounds` — the frame stays in the file but contributes nothing | when you must keep the run length (task designs) | costs one degree of freedom per flagged frame |

* **Censoring is real removal.** Measured round-trip: 36 frames in, 4 censored → output `(36, 2913)`
  → `(32, 2913)` → NIfTI `(31, 37, 31, 32)`. Edge frames are handled correctly with
  `extrapolate=False` (censoring t=0 and t=35 gave 34 frames).
* Always write `<base>_nr_kept_frames.tsv` (one column, the kept original indices) next to a
  censored output, and put `n_volumes_in`/`n_volumes_out` in the metrics. Never let a shortened
  series leave the backend without that file.
* **Refuse to destroy a run**: if `policy == "censor"` and either `len(keep) < 20` or
  `len(keep) < 0.5 * n_t`, do not censor. Return the run in `flag` mode with
  `status="partial"` and the message *"N of M volumes would be dropped — less than half the run
  survives. Niarb refused to scrub; look at the QC and consider excluding this participant."*
  (The bundled 36-frame sample is exactly the case that motivates this guard.)
* Honest caveats to show, always:
  * *"Censoring changes the sampling of your time series. Correlations computed afterwards are
    still valid, but spectral measures (ALFF, coherence) are not — those need evenly spaced data."*
  * *"Scrubbing does not undo motion; it removes the frames motion ruined. If half the run is
    flagged, the answer is not more scrubbing."*

---

## 6. Optional confound regression (the existing capability, preserved)

`confounds` block in the request, all optional, **all off by default** except `compcor_n=0`:

| key | source | notes |
|---|---|---|
| `compcor_n` (int, default 0) | `nilearn.image.high_variance_confounds(img, n_confounds=n)` — the code already in `preprocessing.py:410` | CompCor-style; 5 was the old default |
| `motion` (bool) | the 6 columns of `<base>_mc_motion.tsv` | |
| `motion_derivatives` (bool) | `np.vstack([[0]*6, np.diff(params, axis=0)])` | |
| `wm_csf` (bool) | mean signal inside `<base>_seg_wm.nii.gz` / `_seg_csf.nii.gz` > 0.9 | needs tissue segmentation; grey it out with a reason when absent |
| `global_signal` (bool) | `Y.mean(1)` | **off by default**, with the standard warning that it introduces negative correlations (Murphy et al. 2009) |

They are columns of one matrix passed as `confounds=` to the same `signal.clean` call — never a
second pass. Write `<base>_nr_confounds.tsv` with a header naming every column.

---

## 7. The QC that explains WHY a frame was thrown out (the centrepiece)

### 7.1 Data contract

`GET /denoising/qc/{task_id}` returns the standard `QCResult` (SPEC-QC §2) with one extra key:

```json
{
  "step": "denoising",
  "plots": [ {"name": "outlier_traces", "...": "..."},
             {"name": "carpet_before_after", "...": "..."},
             {"name": "power_spectrum", "...": "..."} ],
  "metrics": {"n_volumes": 200, "n_flagged": 7, "pct_flagged": 3.5,
              "mean_fd_mm": 0.14, "max_fd_mm": 0.71, "max_std_dvars": 10.75,
              "policy": "censor", "n_volumes_out": 193,
              "band_hz": [0.01, 0.1], "tr_s": 2.0, "tr_source": "header",
              "variance_reduction_pct": 41.3, "dof_lost": 7,
              "tsnr_before": 32.6, "tsnr_after": 48.9},
  "outliers": [
     {"volume": 10, "t_seconds": 20.0,
      "measures": {"fd_mm": {"value": 0.71, "threshold": 0.5, "crossed": true,  "over_by_pct": 42},
                   "std_dvars": {"value": 10.75, "threshold": 1.5, "crossed": true, "over_by_pct": 617},
                   "gs_z": {"value": 48.1, "threshold": 3.0, "crossed": true, "over_by_pct": 1503}},
      "primary": "std_dvars",
      "explanation": "Volume 10 (20.0 s): the head moved 0.71 mm between volume 9 and volume 10 — 42% over the 0.5 mm limit — and the image changed 10.8× more than a typical volume-to-volume change (std-DVARS 10.75 vs the 1.5 limit). Both detectors agree this frame is corrupted, so it was removed.",
      "action": "censored"},
     {"volume": 11, "...": "...",
      "explanation": "Volume 11 (22.0 s): DVARS compares each volume with the one before it, so the bad volume 10 also makes volume 11 look extreme (std-DVARS 10.39). Head motion at volume 11 was only 0.09 mm, so this is the echo of the previous spike, not new motion.",
      "action": "censored"}
  ]
}
```

`explanation` is generated by a **template function**, not by an LLM and not hand-written per case:

```python
def explain(volume, t_s, m, policy, prev_flagged):
    parts = []
    if m["fd_mm"]["crossed"]:
        parts.append(f"the head moved {m['fd_mm']['value']:.2f} mm between volume {volume-1} and "
                     f"volume {volume} — {m['fd_mm']['over_by_pct']:.0f}% over the "
                     f"{m['fd_mm']['threshold']} mm limit")
    if m["std_dvars"]["crossed"]:
        parts.append(f"the image changed {m['std_dvars']['value']:.1f}x more than a typical "
                     f"volume-to-volume change (std-DVARS {m['std_dvars']['value']:.2f} vs the "
                     f"{m['std_dvars']['threshold']} limit)")
    if m["gs_z"]["crossed"]:
        parts.append(f"the whole-brain average intensity jumped {m['gs_z']['value']:.1f} robust "
                     f"standard deviations away from the run's usual level")
    tail = {"censor": "so it was removed from the time series",
            "spike_regress": "so a regressor was added that cancels this frame's contribution",
            "flag": "so it was flagged — nothing was removed, because you chose 'flag only'"}[policy]
    echo = ("  DVARS compares each volume with the one before it, so part of this is the echo of "
            f"the spike at volume {volume-1}." if prev_flagged and not m["fd_mm"]["crossed"] else "")
    return f"Volume {volume} ({t_s:.1f} s): " + "; and ".join(parts) + f", {tail}.{echo}"
```

### 7.2 The plots

1. **`outlier_traces`** — the money plot. Three stacked, x-shared matplotlib panels
   (`plt.subplots(3, 1, figsize=(9, 6), sharex=True)`), one per enabled measure:
   FD (mm), std-DVARS, global-signal z. Each panel: the trace (`lw=1.2`), a dashed threshold line
   (`ax.axhline(thr, ls="--")`), and `ax.axvspan(t-0.5, t+0.5, alpha=0.25)` for every flagged
   volume; annotate the worst 3 with `ax.annotate(f"vol {t}", ...)`. X label "volume", secondary
   x-axis in seconds. **Measured: 0.35 s, 54.1 KB PNG.**
2. **`carpet_before_after`** — two stacked `nilearn.plotting.plot_carpet(img, mask_img=mask,
   t_r=tr)` panels, before and after; draw the same flagged-frame shading over both so the student
   sees the stripe disappear. **Measured: `plot_carpet` 0.28 s, 58.1 KB.** Decimate to ≤1200 frames.
3. **`power_spectrum`** — mean over brain voxels of `np.abs(np.fft.rfft(Y, axis=0))**2`,
   before vs after, log-y, with the pass band shaded (`axvspan(high_pass, low_pass, alpha=.15)`).
   This is the plot that proves the band-pass did what it says.
4. *(only when confounds were used)* **`variance_explained`** — per-voxel R² of the confound model,
   shown with `nilearn.plotting.plot_stat_map` (0.87 s, 17.6 KB).

### 7.3 The wording the UI shows next to them

* Above the outlier panel: *"Every volume is checked three ways: how far the head moved (FD), how
  much the image changed from one volume to the next (DVARS), and whether the whole brain got
  suddenly brighter or darker. A volume is thrown out when any of these crosses its line."*
* Under the carpet plot: *"Each row is a voxel, each column a volume. Vertical stripes are moments
  when the whole brain changed at once — that is what motion looks like. After denoising the
  stripes at the removed volumes are gone and the background drift is flatter."*
* Under the spectrum: *"The band-pass keeps only the slow fluctuations that resting-state
  connectivity is built on. Everything left of the shaded band is scanner drift; everything right
  of it is mostly breathing, heartbeat and noise — at TR 2 s they are aliased and cannot be
  separated properly, which is why we discard them rather than model them."*

---

## 8. API

```
GET  /denoising/applicable?path=<nifti>
 -> { "modality": "fmri_4d", "is_4d": true, "n_timepoints": 36,
      "tr_s": 2.0, "tr_source": "header",
      "min_timepoints_for_bandpass": 34,
      "can_bandpass": true, "bandpass_reason": null,
      "nyquist_hz": 0.25,
      "motion_tsv": "/…/sample_rest_4d_mc_motion.tsv" | null,
      "segmentation": {"gm": "…", "wm": "…", "csf": "…"} | null,
      "brain_mask": "…_bet_mask.nii.gz" | null,
      "available_confounds": ["compcor","motion","motion_derivatives","wm_csf","global_signal"] }

POST /denoising/run
 {
   "file_path": "...", "output_dir": "...", "tr_s": null,
   "bandpass":  {"enabled": true, "low_hz": 0.01, "high_hz": 0.10, "detrend": true},
   "outliers":  {"enabled": true, "fd_thresh_mm": 0.5, "std_dvars_thresh": 1.5,
                 "gs_z_thresh": null, "contiguous": [0, 0], "policy": "censor"},
   "confounds": {"compcor_n": 0, "motion": false, "motion_derivatives": false,
                 "wm_csf": false, "global_signal": false},
   "qc": true
 }
 -> {"task_id": "..."}       # 422 {"error":"tr_required"|"too_short"|"nyquist"} for the §3.2 guards

GET  /denoising/status/{task_id} -> {status, progress, message, output_path, sidecars[], metrics, changed}
GET  /denoising/qc/{task_id}     -> QCResult + "outliers" (§7.1)
```

Outputs: `<base>_nr.nii.gz`, `<base>_nr_outliers.tsv`, `<base>_nr_confounds.tsv` (when confounds),
`<base>_nr_kept_frames.tsv` (when censored). Record with
`record_data_op(kind="denoise", …, params=<the full request>, metrics=…, outputs=[…])`
(`backend/reproducibility/recorder.py:17`) so the notebook can regenerate the exact `signal.clean`
call, including `filter="butterworth"`, `t_r`, and `extrapolate=False`.

---

## 9. Verification plan (`backend/tests/test_denoising.py`)

| test | assertion |
|---|---|
| `test_bandpass_removes_out_of_band_power` | 0.25 Hz sine injected → power drops **> 90 %** (measured 98.9 %); 0.05 Hz retained **> 90 %** (measured 101.6 %) |
| `test_bandpass_rejects_above_nyquist` | `low_hz=0.6, tr=2.0` → `StepNotApplicableError`, and the data is **not** written (guards the nilearn silent no-op) |
| `test_bandpass_rejects_short_run` | 20 frames → explicit skip mentioning 33 |
| `test_tr_missing_is_a_422_not_a_guess` | header with `pixdim[4]=0` and no user TR → 422 `tr_required` |
| `test_outliers_flag_injected_spike` | spike at t=10 → flagged, `primary` is `std_dvars`, and t=11 flagged with an "echo" explanation |
| `test_no_false_positives_on_clean_sample` | untouched `sample_rest_4d` → 0 flagged at the default thresholds (measured max std-DVARS 1.18) |
| `test_censoring_shortens_the_series` | 4 censored → output has `n_t - 4` volumes and a kept-frames TSV of the same length |
| `test_censoring_refuses_to_destroy_run` | 60 % flagged → `policy` falls back to `flag`, `status == "partial"`, message contains "refused" |
| `test_output_tr_is_preserved` | output `header.get_zooms()[3] == input TR` — the `unmask` defect regression |
| `test_outlier_tsv_contract` | header `volume t_seconds fd_mm std_dvars gs_z flagged reason`, one row per volume |
| `test_every_outlier_has_an_explanation` | for each entry in `qc["outliers"]`, `explanation` is non-empty, names the volume number, names at least one measure and its threshold |
| `test_denoising_changes_the_data` | `changed["identical"] is False`, `variance_reduction_pct > 0` |
| `test_carpet_and_traces_render` | both PNGs exist and are > 5 KB (measured 58.1 and 54.1 KB) |

Human check: run the sample with an injected spike → the outlier panel shows two shaded frames, the
explanation for the second says it is the echo of the first, the carpet stripe is gone afterwards,
and the notebook prints the exact `nilearn.signal.clean(...)` call with `nilearn 0.12.1`.
