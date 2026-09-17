# SPEC-PREPROCESSING — Niarb (Area 1)

Research agent, 2026-09-04. **Nothing here was implemented; no app source file was modified.**
Every number below was measured by running code in this repo. Every claim about existing code
carries a `file:line`.

---

## 0. Ground truth (do not re-derive)

| Fact | Evidence |
|---|---|
| The supported interpreter is `Niarb/.venv/bin/python` (CPython 3.10.12, clean venv, `include-system-site-packages = false`) | `.venv/pyvenv.cfg` |
| Pinned stack: numpy 2.2.6, scipy 1.14.1, nibabel 5.3.2, **nilearn 0.12.1**, scikit-learn 1.7.2, scikit-image 0.25.2, matplotlib 3.9.2, pandas 2.2.3 | `backend/requirements.txt`; `.venv/lib/python3.10/site-packages/*.dist-info` |
| `nipype` and `torch` are **out** of the pinned set | `backend/requirements.txt` (they were in the old file, now removed) |
| In the clean `.venv`, `nilearn.plotting.plot_matrix` **works** (0.24 s, 14.1 KB PNG). It only failed on the system interpreter because `/usr/lib/python3/dist-packages` shadows `mpl_toolkits`. **This overturns RESEARCH.md §0.1.** | probe `p12_plots.py` run under both interpreters |
| `backend/server.py` is now 121 lines; routes live in `backend/api/{preprocessing,atlas,analysis,session,files,samples,system,export}.py` | `wc -l`, `grep -n "@router\."` |
| Bundled samples: `sample_rest_4d.nii.gz` = (31,37,31,36), 6 mm, TR 2.0 s (`pixdim[4]=2`); `sample_t1.nii.gz` = (50,59,48), 4 mm | measured with nibabel |
| Bundled template `backend/data/templates/mni152_2mm.nii.gz` = (99,117,95), 2 mm, RAS (+2, origin −98/−134/−72) | measured |
| nilearn ships MNI152 T1/GM/WM templates **inside the package** (`nilearn/datasets/data/mni_icbm152_{t1,gm,wm}_tal_nlin_sym_09a_converted.nii.gz`, 5.1 MB total) → `load_mni152_gm_template()` is **offline-safe** (0.80 s first call) | `nilearn.datasets._utils.PACKAGE_DIRECTORY`; measured |

**Rule for every step below (CLAUDE.md §2.1):** a step either changes the data and reports a
metric that proves it, or raises `StepNotApplicableError` (`backend/pipelines/preprocessing.py:14-25`)
and is recorded as `skipped` with a reason. There is exactly one silent identity fallback left in
the codebase and it must go: `backend/pipelines/preprocessing.py:360-362`
(`except Exception: filtered = data.copy()`).

---

## 1. Step → implementation table (the decision summary)

| # | step id | today | target implementation | changes data? proof metric | measured |
|---|---|---|---|---|---|
| 1 | `quality_check` | numpy SNR, no output file (`preprocessing.py:28-69`, returns the **input** path at `:128`) | keep as a *report only*; add tSNR, DVARS, global signal. Never writes a volume; never claims `output_path` | n/a — reports only, `status="report"` | tSNR map 0.003 s |
| 2 | `bias_field_correction` | `gaussian_filter(sigma=30)` on `data[...,0]`, drops 4D (`:436-455`) | log-domain masked low-pass (§2.2) | `cv_in_mask_before/after`, `field_range` | 0.039 s (T1); r = 0.968 vs injected field, CV 0.254→0.200 |
| 3 | `brain_extraction` (rename of `skull_stripping`, id kept) | hand-rolled percentile + morphology (`:231-257`) | `nilearn.masking.compute_brain_mask` (T1) / `compute_epi_mask` (EPI) (§2.3) | `brain_volume_ml`, `brain_fraction`, `voxels_zeroed` | 0.45 s T1 (25 286 vox), 0.063 s EPI (2 913 vox) |
| 4 | `slice_timing` | per-voxel `np.interp` Python loop (`:544-545`) | vectorised FFT phase shift with mirror padding (§2.4) | `max_shift_s`, `mean_abs_change`, `pct_voxels_changed` | 0.035 s (sample); **0.80 s** for 64×64×36×200; exact on a synthetic sine (residual 0.0) |
| 5 | `motion_correction` = **realign + unwarp** | centre-of-mass translation heuristic, no motion parameters (`:260-310`) | **rigid-6 Gauss–Newton** (§2.5) + `*_motion.tsv` + FD | `mean_fd_mm`, `max_fd_mm`, `n_vols_fd_gt_0p5` | **0.025 s/vol** on the sample, **0.057–0.13 s/vol** on a 50×59×48 phantom; recovery r = 0.999, trans RMS err **0.044 mm** |
| 6 | `tissue_segmentation` | KMeans on raw intensities (`:458-495`) | `sklearn.mixture.GaussianMixture(3)` + MNI tissue priors for class naming (§2.6) | `gm_ml/wm_ml/csf_ml`, `gm_fraction` | GMM 0.139 s (25 k vox); 0.61 s fitting 150 k + predicting 1.5 M |
| 7 | `coregistration` **(new)** | absent (`registration` id just calls `_normalization`, `:172-173`) | rigid-6 + **normalised mutual information**, Powell (§2.7) | `nmi_before/after`, `translation_mm`, `rotation_deg` | 2.9 s baseline / 6.7 s from a 4 mm perturbation; recovered (−3.85, 3.27, −1.81) vs truth (−4, 3, −2) |
| 8 | `normalization` | `resample_to_img` on `data.mean(axis=3)` — **destroys 4D** (`:219-220`) | staged 6→9→12-DOF affine to MNI + reslice, 4D preserved (§2.8) | `nmi_with_template_before/after`, `corr_with_template`, `n_timepoints_in==out` | 12-DOF staged 50 s at 4 mm; corr 0.34→0.95; reslice-only 4D 0.43 s (4 mm) / 3.44 s (2 mm) |
| 9 | `spatial_smoothing` | `scipy.ndimage.gaussian_filter` per frame (`:188-206`) — correct | `nilearn.image.smooth_img(img, fwhm)` (§2.9) | `intensity_std_before/after`, `mean_abs_diff` | 0.036 s 4D; std 314.9→298.0, mean|Δ| 14.8 |
| 10 | `distortion_correction` | honest explicit skip without a fieldmap (`:157-170`) | **keep exactly as is** | n/a | — |
| 11 | `temporal_filtering` | high-pass only + **silent identity fallback** (`:360-362`) | **moves to Denoising** as band-pass; keep the step id as a thin alias (§4) | see SPEC-DENOISING | — |
| 12 | `denoising` | `high_variance_confounds` + `clean_img` (`:369-433`) — genuine, tested | **moves to Denoising** as the *confound-regression* option; nothing is lost (§4) | see SPEC-DENOISING | — |
| 13 | `registration` | duplicate of `_normalization` (`:172-173`) | **retire the id in favour of `coregistration`**, keeping a back-compat alias (§4) | — | — |

### Libraries considered and rejected

* **nipype** — every realign/coreg/normalise interface it exposes is a *wrapper around an external
  binary* (FSL `mcflirt`/`flirt`, SPM/MATLAB, AFNI `3dvolreg`, ANTs). Its pure-Python parts
  (`nipype.algorithms.confounds.FramewiseDisplacement`, `ComputeDVARS`) are 30 lines of numpy each
  that we already implement, and it drags in a plugin/interface discovery layer that PyInstaller
  handles badly. **Recommendation: remove from `requirements.txt`** (already done) and do not
  reintroduce.
* **dipy** (`dipy.align.imaffine.AffineRegistration`) — would give a better-tested MI affine
  registration, but adds ~120 MB of Cython extensions and its own data-fetch layer, for a job our
  50-line Powell/NMI stage does adequately (validated §2.7/§2.8). **No.**
* **ANTsPy / SimpleITK** — the only way to get *non-linear* normalisation and true N4. ANTsPy is
  ~600 MB with platform-specific binaries; SimpleITK ~120 MB. Both are hostile to a frozen bundle.
  **No** — and the UI must say plainly that Niarb does linear normalisation only (§2.8).
* **torch/tensorflow** (learned brain extraction, e.g. SynthStrip/HD-BET) — ≥800 MB + model
  weights. **No.**
* **skimage.registration.phase_cross_correlation** — the "fast 3-DOF" mode from RESEARCH.md §1.2.
  Now **unnecessary**: the rigid-6 Gauss–Newton estimator is 0.025–0.13 s/volume, i.e. in the same
  order as the 3-DOF path, and produces real rotations. **Drop the two-mode design.**

---

## 2. Per-step specification

All steps live in `backend/pipelines/`. Split `preprocessing.py` (549 lines) into:

```
backend/pipelines/
  preprocessing.py        # dispatch + _get_base_name + suffix map + StepNotApplicableError (keep the public API)
  _geometry.py            # rigid/affine parameter <-> matrix helpers, resamplers, build_design (§2.5)
  steps_spatial.py        # brain_extraction, bias_field, smoothing, segmentation
  steps_align.py          # motion_correction, coregistration, normalization
  steps_temporal.py       # slice_timing
  denoising.py            # band-pass + outliers + confounds  (SPEC-DENOISING)
```

`run_preprocessing_pipeline(file_path, step, parameters, output_dir, is_last_step)` keeps its
signature (`preprocessing.py:82-88`) — `backend/api/preprocessing.py:207-214` calls it positionally.

### 2.0 Return contract (extended, additive)

```python
{
  "output_path": str,                  # the new volume; ABSENT for report-only steps
  "metrics": {...},                    # JSON-native scalars only (np.float32 in a response = HTTP 500)
  "sidecars": [                        # NEW — extra artefacts the UI/denoising/QC consume
      {"kind": "motion_params", "path": ".../sub_mc_motion.tsv"},
      {"kind": "brain_mask",    "path": ".../sub_bet_mask.nii.gz"},
      {"kind": "tissue_prob",   "path": ".../sub_seg_gm.nii.gz", "tissue": "gm"},
      {"kind": "transform",     "path": ".../sub_coreg_xfm.txt"}
  ],
  "changed": {"metric": "mean_abs_diff", "value": 14.78, "identical": False},   # NEW — the no-op proof
  "note": "plain-language what-should-have-happened",                          # NEW — educational honesty
  "limitations": ["..."],                                                      # NEW — what this step cannot do
}
```

`backend/api/preprocessing.py:220-231` must copy `sidecars`, `changed`, `note`, `limitations` onto
`step_result` and into `repro_by_file` so they reach `record_data_op` (`:318-332`) and the notebook.

**`changed` is mandatory for every step that writes a volume.** Compute it in the dispatcher, not
in each step, with a shared helper:

```python
def assert_changed(before: np.ndarray, after: np.ndarray, step: str) -> dict:
    """Proof that a step did something. Never returns identical=True silently."""
    if before.shape == after.shape:
        identical = bool(np.array_equal(before, after))
        mad = float(np.abs(after.astype(np.float64) - before.astype(np.float64)).mean())
    else:
        identical, mad = False, float("nan")
    if identical:
        raise RuntimeError(
            f"{step} produced a byte-identical volume — refusing to report success. "
            f"This is a bug or the parameters are a no-op (e.g. fwhm=0)."
        )
    return {"metric": "mean_abs_diff", "value": mad, "identical": identical}
```

### 2.1 `quality_check` — report only

Keep `run_quality_check` (`preprocessing.py:28-69`) but:

* return `{"metrics": {...}, "report": True}` and **no `output_path`** — today it returns the input
  path (`:128`), which makes the chain look like it produced a file. The dispatcher must mark the
  step `status="report"`, and `api/preprocessing.py:254-255` must not treat it as the new
  `current_input` (it already effectively does because the path is unchanged, but the intent must
  be explicit).
* add: `tsnr_median` (mean/std over time inside the brain mask), `dvars_median`,
  `n_vols_global_outlier`, `voxel_size_mm`, `n_timepoints`, `tr_s`.
* keep the existing crude SNR but **label it**: `"snr_note": "signal = mean inside a 10th-percentile
  brain mask, noise = SD outside it. This is a rough proxy, not an fBIRN SNR."`

### 2.2 `bias_field_correction`

```python
def bias_field_correction(img, *, sigma_mm=40.0, mask=None):
    """Log-domain low-pass bias estimation restricted to the brain mask.
    4D: estimate the field on the mean volume, divide EVERY frame by the same field."""
    from scipy.ndimage import gaussian_filter
    data = np.asarray(img.dataobj, dtype=np.float32)
    zooms = img.header.get_zooms()[:3]
    ref = data.mean(axis=3) if data.ndim == 4 else data
    if mask is None:
        mask = brain_mask_for(img)                    # §2.3, whole-brain
    pos = (ref > 0) & mask
    if pos.sum() < 100:
        raise StepNotApplicableError("bias_field_correction",
            "Fewer than 100 positive in-brain voxels; nothing to estimate a bias field from.")
    logv = np.zeros_like(ref, dtype=np.float64); logv[pos] = np.log(ref[pos])
    w = pos.astype(np.float64)
    sig = [sigma_mm / float(z) for z in zooms]        # sigma_mm -> voxels, anisotropy-aware
    num = gaussian_filter(logv * w, sig)
    den = gaussian_filter(w, sig); den[den < 1e-6] = 1e-6
    logbias = num / den
    logbias -= np.median(logbias[pos])                # keep global intensity scale
    field = np.exp(logbias).astype(np.float32)
    out = data / field[..., None] if data.ndim == 4 else data / field
    return out, field
```

* params: `sigma_mm` (default **40**; UI slider 20–60), `save_field` (default `True`).
* sidecar: `<base>_bf_field.nii.gz` (the estimated multiplicative field) — QC plots it.
* metrics: `cv_in_mask_before`, `cv_in_mask_after`, `uniformity_gain_pct = 100*(1 - cv_after/cv_before)`,
  `field_min`, `field_max`.
* **measured** (T1 sample with an injected field `1 + 0.45x + 0.3y² − 0.2z`): 0.039 s,
  CV 0.2541 → 0.2004 (true un-biased CV 0.1724), `corr(estimated field, true field) = 0.968`.
* honest note: *"This is a low-pass (N3-style) approximation, not ITK N4. It removes smooth
  intensity shading; it will not fix sharp intensity artefacts, and on an image with genuinely
  large smooth anatomy contrast it can flatten real signal. Sigma 40 mm assumes the bias is much
  smoother than the anatomy."*
* 4D: **works now** (today it silently keeps only frame 0, `:440`).

### 2.3 `brain_extraction` (step id stays `skull_stripping`, label becomes "Brain extraction")

```python
from nilearn.masking import compute_brain_mask, compute_epi_mask
def brain_mask_for(img, modality):
    if modality == "fmri_4d":
        return compute_epi_mask(img)                                  # 0.063 s
    return compute_brain_mask(img, mask_type="whole-brain")           # 0.45 s
```

* Apply: `out = data * mask[..., None]` (4D) or `data * mask`.
* Outputs: `<base>_bet.nii.gz` **plus sidecar** `<base>_bet_mask.nii.gz` (uint8) — the overlay
  manager, the denoising masker and every QC call reuse it, so it must be written once here.
* params: `mask_type` (`"whole-brain"` | `"gm"` | `"epi"`, default resolved from modality),
  `dilate_voxels` (default 0), `apply` (default `True`; `False` writes only the mask).
* metrics: `brain_volume_ml = mask.sum() * prod(zooms)/1000`, `brain_fraction`,
  `voxels_zeroed`, `mask_voxels`.
* **measured**: T1 → 25 286 mask voxels (17.9 % of the FOV); EPI → 2 913 voxels; `mask_type="gm"`
  → 1 366 voxels.
* honest note: *"nilearn's mask is a threshold-plus-morphology estimate, not FSL BET's deformable
  surface model. Expect some dura/neck to survive on a full-head T1, and check the mask outline in
  the QC plot before trusting downstream volumes."*
* failure gate: if `mask.sum() < 0.02 * mask.size` → `StepNotApplicableError` ("the estimated mask
  covers <2 % of the image; this is almost certainly wrong — try bias-field correction first").

### 2.4 `slice_timing`

Replace the per-voxel loop (`:533-545`) with a **Fourier phase shift, one FFT per slice, mirror
padded**. Sign convention verified against a synthetic sine (residual exactly 0.0):

```python
def slice_timing_fft(data, slice_times_s, tr, ref_time_s):
    """data (x,y,z,t); slice_times_s[k] = acquisition offset of slice k within the TR."""
    nt = data.shape[3]
    out = np.empty_like(data)
    for s in range(data.shape[2]):
        shift = (slice_times_s[s] - ref_time_s) / tr          # in samples; SIGN IS THIS WAY ROUND
        sl = data[:, :, s, :].astype(np.float64)
        pad = np.concatenate([sl[..., ::-1], sl, sl[..., ::-1]], axis=-1)   # mirror pad, kills wrap-around
        n = pad.shape[-1]
        f = np.fft.fftfreq(n)
        F = np.fft.fft(pad, axis=-1) * np.exp(-2j * np.pi * f * shift)
        out[:, :, s, :] = np.real(np.fft.ifft(F, axis=-1))[..., nt:2 * nt]
    return out.astype(np.float32)
```

* params: `slice_order` (`interleaved` | `sequential_up` | `sequential_down` | `custom`),
  `slice_times` (optional explicit list, seconds — wins over `slice_order`),
  `ref_slice` (`"middle"` default → `ref_time = median(slice_times)`; or an int),
  `tr` (override; default from `pixdim[4]`).
* gate: `data.ndim != 4` → `StepNotApplicableError` (already at `:502-507`); also
  `n_slices < 2` → skip with reason.
* metrics: `max_shift_s`, `tr_s`, `n_slices`, `slice_order`, `ref_time_s`, `mean_abs_change`.
* **measured**: sample 0.035 s (mean|Δ| 1.41); **64×64×36×200 → 0.80 s**. The old `np.interp`
  loop is ~0.6 s at the same size, so this is a correctness/clarity win more than a speed win —
  say so, do not claim a 100× speed-up.
* edge effects, measured on a drifting sine shifted by 0.5 samples: no padding → max error 2.00 at
  the ends; **mirror padding → 0.123 at the ends, 0.0014 in the interior**. Mirror padding is
  mandatory.
* honest note: *"Slice timing assumes the slice order you selected. Niarb cannot read the true slice
  timing from a bare NIfTI — if your acquisition was multiband or used a non-standard order, pick
  `custom` and paste the timings, otherwise this step will move your data the wrong way."*

### 2.5 `motion_correction` = **realign + unwarp** (one step; the user's terminology)

This is the centrepiece: it is the only step that produces motion parameters, and both the FD QC
and the denoising outlier detector consume them.

**Algorithm: rigid-6 Gauss–Newton (inverse-compositional Lucas–Kanade), reference gradients
precomputed once.** Verified reference implementation — *the sign conventions below are the ones
that converge; the naive sign diverges (measured: 12 mm mean error)*:

```python
# backend/pipelines/_geometry.py
def rigid_matrix(p):
    """p = [tx,ty,tz (mm), rx,ry,rz (rad)] -> 4x4 world-space transform, R = Rz@Ry@Rx."""
    tx, ty, tz, rx, ry, rz = p
    cx, sx = np.cos(rx), np.sin(rx); cy, sy = np.cos(ry), np.sin(ry); cz, sz = np.cos(rz), np.sin(rz)
    R = (np.array([[cz,-sz,0],[sz,cz,0],[0,0,1]])
         @ np.array([[cy,0,sy],[0,1,0],[-sy,0,cy]])
         @ np.array([[1,0,0],[0,cx,-sx],[0,sx,cx]]))
    M = np.eye(4); M[:3,:3] = R; M[:3,3] = [tx,ty,tz]; return M

def world_transform(affine, p, center_vox):
    c = affine @ np.append(center_vox, 1)
    T = np.eye(4); T[:3,3] = c[:3]; Ti = np.eye(4); Ti[:3,3] = -c[:3]
    return T @ rigid_matrix(p) @ Ti          # rotate about the volume centre, not the world origin

def resample_rigid(vol, affine, p, center_vox, order=1):
    W = world_transform(affine, p, center_vox)
    v2v = np.linalg.inv(affine) @ np.linalg.inv(W) @ affine
    return ndimage.affine_transform(vol, v2v[:3,:3], offset=v2v[:3,3],
                                    order=order, mode="constant", cval=0.0)

def build_design(ref, affine, mask, center_vox):
    """Constant Jacobian from the REFERENCE image gradients (inverse-compositional LK)."""
    A3 = affine[:3,:3]; Ainv = np.linalg.inv(A3)
    gv = np.gradient(ref)                                   # d/di, d/dj, d/dk
    gw = [sum(gv[b] * Ainv[b, a] for b in range(3)) for a in range(3)]   # -> d/dworld
    idx = np.array(np.nonzero(mask))
    world = A3 @ idx + affine[:3, 3:4]
    c = (affine @ np.append(center_vox, 1))[:3]
    x, y, z = world[0]-c[0], world[1]-c[1], world[2]-c[2]
    g = [gw[a][mask] for a in range(3)]
    A = np.stack([g[0], g[1], g[2],
                  -g[1]*z + g[2]*y,
                   g[0]*z - g[2]*x,
                  -g[0]*y + g[1]*x], axis=1)
    return A, np.linalg.solve(A.T @ A + 1e-8*np.eye(6), A.T)

def estimate_rigid6(ref, vol, affine, mask, center_vox, design, n_iter=10, tol=1e-4):
    _, P = design
    p = np.zeros(6)
    for _ in range(n_iter):
        r = (resample_rigid(vol, affine, p, center_vox, order=1) - ref)[mask]
        d = P @ r
        p = p + d                       # PLUS. p = p - d diverges (verified).
        if np.max(np.abs(d[:3])) < tol and np.max(np.abs(d[3:])) < tol/50:
            break
    return p
```

Driver:

1. `ref = data.mean(axis=3)` (param `reference_volume`: `mean` (default) | `first` | `middle`).
2. Smooth reference **and** each volume with `ndimage.gaussian_filter(σ = 1 voxel)` **for estimation
   only** — measured: fewer iterations (4.4 vs 6.7) and better rotation accuracy under noise.
3. `mask = ref_smoothed > percentile(ref_smoothed[ref_smoothed>0], 25)`.
4. `design = build_design(...)` once (0.010–0.018 s).
5. Per volume: `p_t = estimate_rigid6(...)`; broadcast progress every 10 volumes
   (`broadcast_progress`, `api/core.py:154`).
6. Apply with `order=3` on the **unsmoothed** data: `out[..., t] = resample_rigid(data[...,t], affine, p_t, cv, order=3)`.
7. Write `<base>_mc.nii.gz` and the sidecar `<base>_mc_motion.tsv`.

**Motion-parameter file format (the contract FD-QC and the outlier detector both consume):**

```
# path: <output_dir>/<base>_mc_motion.tsv
# tab-separated, one header line, one row per volume, row 0 = reference-relative zero-ish
trans_x	trans_y	trans_z	rot_x	rot_y	rot_z
0.0000	0.0000	0.0000	0.000000	0.000000	0.000000
0.1832	-0.0441	0.0975	0.001204	-0.000337	0.000891
```
* `trans_*` in **millimetres**, world axes, x = right, y = anterior, z = superior.
* `rot_*` in **radians**, right-handed, applied Rz·Ry·Rx about the volume centre.
* Values are the transform that maps volume *t* onto the reference (i.e. the correction applied).
* Column order is fixed and is the same order SPM/FSL print, so students can compare.
* Loader: `np.loadtxt(path, skiprows=1)` → `(n_vols, 6)`. Both the QC module and
  `backend/pipelines/denoising.py` must use one shared `load_motion_tsv(path)` helper.

**Framewise displacement (Power et al. 2012, NeuroImage 59:2142), radius 50 mm:**

```python
def framewise_displacement(params, radius_mm=50.0):
    d = np.abs(np.diff(params, axis=0))
    return np.concatenate([[0.0], d[:, :3].sum(1) + radius_mm * d[:, 3:].sum(1)])
```

**Measured accuracy and speed**

| test | result |
|---|---|
| known rigid motion injected into `sample_rest_4d` (σ 1 mm / 0.01 rad) | per-axis correlation **0.999, 0.999, 1.000**; translation RMS error **0.044 mm**; rotation RMS error **0.057°**; recovered FD mean 5.083 vs true 4.953 |
| 50×59×48 MNI phantom, motion ≤2 mm/1.1° | trans err max **0.28 mm**, rot err max **0.11°**, 0.090 s/vol |
| same, motion ≤5 mm/2.9°, 10 % noise, σ=1 smoothing | trans err max **0.60 mm**, rot err max **0.22°**, 0.097 s/vol |
| bundled sample (35 557 vox/vol), 36 volumes | estimation **0.90 s total (0.025 s/vol)**, application `order=3` **0.53 s** |
| projected real run: 64×64×36, 200 volumes | ≈ **20 s** estimation + **14 s** application |
| Powell/MSD (the RESEARCH.md §1.2 proposal) on the same phantom | **2.50 s/vol** — 44× slower and *less* accurate (0.35 mm) |

**This overturns DECISIONS.md item (e).** Rigid-6 is the default *and* there is no longer any
reason to ship a "fast 3-DOF mode": the 3-DOF path exists only to save time that the Gauss–Newton
estimator does not spend. Recommend deleting `fast_mode` from the design, keeping the progress bar
(a 500-volume run is still ~90 s), and keeping the honest note that FD comes from full 6-DOF.

**"Unwarp" honesty (must appear in the UI copy verbatim in spirit):**
> *Niarb's "realign & unwarp" does the realign half only. True unwarping removes the
> movement-by-susceptibility interaction, and that needs a fieldmap (or a reverse-phase-encode
> pair) to know how the EPI is distorted. Without one, no tool — Niarb, SPM or FSL — can unwarp
> your data; SPM's Unwarp additionally estimates a movement-related distortion model that Niarb
> does not implement. What you get here is 6-parameter rigid-body realignment plus the motion
> parameters and framewise displacement that let you judge how much motion was there.*

Params: `reference_volume` (`mean`|`first`|`middle`), `smoothing_sigma_vox` (1.0),
`max_iterations` (10), `interpolation_order` (3), `mask_percentile` (25).
Metrics: `mean_fd_mm`, `max_fd_mm`, `n_vols_fd_gt_0p2`, `n_vols_fd_gt_0p5`,
`max_translation_mm`, `max_rotation_deg`, `n_volumes`.

### 2.6 `tissue_segmentation` (CSF / GM / WM)

```python
from sklearn.mixture import GaussianMixture
x = vol[mask].reshape(-1, 1).astype(np.float64)
sub = x[::max(1, x.shape[0] // 150_000)]                 # cap the fit at 150k samples
gm = GaussianMixture(n_components=3, covariance_type="full",
                     random_state=0, n_init=1, max_iter=100).fit(sub)
post = gm.predict_proba(x)                                # (n_vox, 3) posteriors
order = np.argsort(gm.means_.ravel())                     # ascending intensity
```

* Class naming: **do not** rely on intensity order alone (it inverts on T2/EPI). Decide with the
  bundled MNI priors, which are offline (`nilearn.datasets.load_mni152_gm_template(resolution=2)`,
  `load_mni152_wm_template`, 0.8 s each, in-package data):
  resample each prior to the image grid once (`resample_to_img(..., force_resample=True,
  copy_header=True)`), then assign the label whose posterior map has the highest mean prior value.
  Fall back to intensity order (CSF<GM<WM) when the image is not roughly MNI-aligned, and say which
  rule was used in `metrics["class_assignment_rule"]`.
* Outputs: `<base>_seg.nii.gz` (uint8 label map 1=CSF, 2=GM, 3=WM) **plus sidecars**
  `<base>_seg_csf.nii.gz`, `<base>_seg_gm.nii.gz`, `<base>_seg_wm.nii.gz` (float32 posterior maps,
  0–1). The denoising tab reads the WM/CSF maps; the overlay manager loads all four.
* params: `n_classes` (3, fixed for the named path), `use_priors` (True), `mask_percentile` (5).
* metrics: `csf_ml`, `gm_ml`, `wm_ml`, `gm_fraction`, `class_means`, `class_assignment_rule`.
* **measured**: GMM 0.139 s on 25 286 voxels; 0.61 s for a 1.5 M-voxel image with a 150 k fit
  subsample. Class means on `sample_t1`: 575.6 / 728.8 / 910.6 with weights 0.106 / 0.584 / 0.309.
* honest note: *"This is intensity-only clustering with a template prior for naming. It has no
  spatial smoothness term and no bias-field model of its own, so run bias-field correction first
  and expect it to be noisier than SPM's unified segmentation or FSL FAST. It is meant to give you
  usable WM/CSF regressors and a picture of tissue classes, not a morphometry-grade segmentation."*
* 4D input: run on the mean volume, write 3D outputs, and record
  `"note": "segmented the mean volume of a 4D series"`.

### 2.7 `coregistration` (new step id `coregistration`)

Aligns a *moving* image to a *fixed* image across modalities (EPI → T1, or T1 → MNI template).

```python
def nmi(a, b, bins=32, mask=None):
    if mask is not None: a, b = a[mask], b[mask]
    h, _, _ = np.histogram2d(a.ravel(), b.ravel(), bins=bins); h /= h.sum()
    ha, hb = h.sum(1), h.sum(0); nz = h > 0
    Hab = -(h[nz]*np.log(h[nz])).sum()
    Ha  = -(ha[ha>0]*np.log(ha[ha>0])).sum(); Hb = -(hb[hb>0]*np.log(hb[hb>0])).sum()
    return (Ha + Hb) / Hab if Hab > 0 else 0.0

def warp_to_fixed(moving, aff_move, fixed_shape, aff_fix, p, dof, center_world, order=1):
    M = params_to_matrix(p, dof)                       # 6 / 9 / 12 params, see _geometry.py
    T = np.eye(4); T[:3,3] = center_world; Ti = np.eye(4); Ti[:3,3] = -center_world
    v2v = np.linalg.inv(aff_move) @ np.linalg.inv(T @ M @ Ti) @ aff_fix
    return ndimage.affine_transform(moving, v2v[:3,:3], offset=v2v[:3,3],
                                    output_shape=fixed_shape, order=order,
                                    mode="constant", cval=0.0)

res = scipy.optimize.minimize(cost, np.zeros(6), method="Powell",
                              options={"xtol": 0.05, "ftol": 1e-4, "maxiter": 15})
# cost(p) = -nmi(smooth(fixed), smooth(warp_to_fixed(moving, ..., p)), 32, fixed_brain_mask)
```

* moving = the mean EPI (4D input reduced with `mean_img`) or the structural; fixed = the
  structural, or the bundled MNI152 template when no structural was assigned.
* **params**: `fixed_path` (required — file assigned in Setup, or `"template"`),
  `dof` (6, fixed for coregistration), `bins` (32), `smoothing_sigma_vox` (1.0),
  `resample_output` (default `True`: write the moving image resampled onto the fixed grid;
  `False`: leave the voxels alone and only compose the transform into the output affine).
* Outputs: `<base>_coreg.nii.gz` (+ 4D handled by applying the single transform to every frame),
  sidecar `<base>_coreg_xfm.txt` — a 4×4 world matrix, `np.savetxt(..., fmt="%.6f")`, loadable by
  `np.loadtxt`.
* metrics: `nmi_before`, `nmi_after`, `nmi_gain_pct`, `translation_mm` (3), `rotation_deg` (3),
  `fixed_image`, `n_cost_evals`.
* **measured** (EPI mean 6 mm → T1 4 mm): one cost evaluation 0.014 s; baseline optimisation
  **2.93 s**, NMI 1.0421 → 1.0458; after injecting a known (4, −3, 2 mm / 1.1°, 0.9°, 0.6°)
  perturbation, **6.68 s** and recovery (−3.85, 3.27, −1.81 mm) — i.e. within 0.35 mm on 6 mm
  voxels. Scale to a 1 mm T1 by evaluating the cost on a 4 mm-downsampled copy of the fixed image
  (`resample_img(fixed, target_affine=np.diag([4,4,4,1]))`, 0.43 s) — do this always; the reported
  transform is grid-independent because it is defined in world mm.
* gate: raise `StepNotApplicableError` when `fixed_path` is missing ("Coregistration needs a second
  image to align to — assign a structural scan in Setup, or choose the MNI152 template").
* honest note: *"Rigid 6-parameter, mutual-information coregistration between two images of the
  same brain. It corrects position and orientation only; it does not correct EPI distortion, and it
  will fail if the two images are of different brains or if one has its skull and the other does
  not — strip both first for the best result."*

### 2.8 `normalization`

Two things the current code conflates. Make them explicit, with `mode` as the parameter:

* `mode="reslice"` (default for 4D fMRI): only resample onto the MNI grid at `target_resolution`.
  **Preserves 4D** — this is the fix for the `data.mean(axis=3)` bug at `preprocessing.py:219-220`.
* `mode="affine"` (default for structural): estimate a staged 6 → 9 → 12-DOF affine to the bundled
  template using the §2.7 machinery, then resample.

```python
tpl = load_mni152_template(resolution=2)                        # backend/atlas/offline_assets.py:35
grid = resample_img(tpl, target_affine=np.diag([r, r, r, 1.0]) with tpl origin,
                    interpolation="linear", force_resample=True, copy_header=True)
out  = resample_to_img(img, grid, interpolation="linear",
                       force_resample=True, copy_header=True)   # 4D-safe
```

* `target_resolution` default: **3 mm for `fmri_4d`, 2 mm for structural** — this matters:
  measured output sizes for a 200-volume run are **84 MB at 2 mm, 29 MB at 3 mm, 12 MB at 4 mm**
  (float32, gz). Show the projected size in the UI before running.
* `resample_img`/`resample_to_img` **keep `pixdim[4]` (TR)** — verified (2.0 s survived a 3 mm
  resample). Assert it in a test anyway.
* **measured**: 4D reslice 0.43 s (4 mm) / 0.89 s (3 mm) / 3.44 s (2 mm) for 36 volumes;
  12-DOF staged affine on a 4 mm grid: 6-DOF stage 8.5 s → 9-DOF 21.7 s → 12-DOF 19.9 s
  (≈50 s total), NMI 1.079 → 1.669, correlation with the target 0.338 → **0.954**, recovered scales
  (0.930, 1.068, 0.976) vs truth (0.926, 1.064, 0.971).
* metrics: `mode`, `template`, `target_resolution_mm`, `n_timepoints_in`, `n_timepoints_out`
  (must be equal — the regression guard), `corr_with_template_before/after`,
  `nmi_with_template_before/after`, `output_mb`.
* sidecar (affine mode): `<base>_norm_xfm.txt`.
* honest note, mandatory: *"Niarb normalises with a linear (12-parameter affine) transform only.
  Real pipelines (SPM's unified segmentation, FSL FNIRT, ANTs SyN) additionally warp the brain
  non-linearly, which is what makes small structures line up across people. Niarb cannot do that
  without shipping ANTs, so use these normalised images for atlas lookups and teaching, not for
  publication-grade group statistics."*

### 2.9 `spatial_smoothing`

```python
from nilearn.image import smooth_img
out = smooth_img(img, fwhm=float(fwhm))     # handles 3D and 4D, keeps affine + header
```
* params: `fwhm` (6.0; reject `fwhm <= 0` with an explicit skip — "FWHM 0 would be a no-op").
* metrics: `fwhm_mm`, `intensity_std_before`, `intensity_std_after`, `mean_abs_diff`.
* **measured**: 0.036 s on the 4D sample; std 314.92 → 298.01; mean |Δ| = 14.78 (≠ 0 ⇒ proof).
* honest note: *"Gaussian smoothing trades spatial resolution for signal-to-noise. A 6 mm FWHM
  kernel makes activation blobs bigger and blurrier; smoothing more than ~2× your voxel size starts
  to merge neighbouring regions."*

### 2.10 `distortion_correction` — unchanged

`preprocessing.py:157-170` already refuses honestly without a fieldmap. Keep the code, keep the
step visible in the UI (it teaches that the step exists), keep it QC-less.

---

## 3. Naming, suffixes, sidecars

Extend `step_suffix` (`preprocessing.py:105-117`) with `"coregistration": "coreg"` and keep the
existing 11. Sidecar naming is derived, never invented per step:

| artefact | name |
|---|---|
| step output | `<base>_<flag>.nii.gz`, final step `<base>_preprocessed.nii.gz` (unchanged, `:120-124`) |
| brain mask | `<base>_bet_mask.nii.gz` |
| bias field | `<base>_bf_field.nii.gz` |
| motion params | `<base>_mc_motion.tsv` |
| tissue maps | `<base>_seg_{csf,gm,wm}.nii.gz`, label map `<base>_seg.nii.gz` |
| transforms | `<base>_{coreg,norm}_xfm.txt` |
| outliers / confounds (Denoising) | `<base>_nr_outliers.tsv`, `<base>_nr_confounds.tsv` |

Originals are never touched — already guaranteed because every step writes into `out_base`
(`api/preprocessing.py:206`). Add `test_input_file_unchanged` (hash before/after a full chain).

---

## 4. Registry changes (`backend/preprocessing_meta/registry.py`)

Add / edit entries in `STEP_SPECS` (`registry.py:39-178`):

```python
"coregistration": {
    "id": "coregistration", "label": "Coregistration",
    "applies_to": [STRUCTURAL, FMRI_4D], "requires_4d": False,
    "status_for": {STRUCTURAL: ALLOWED, FMRI_4D: RECOMMENDED},
    "reason_not_applicable": "",
    "default_params": {"fixed_path": "", "dof": 6, "bins": 32},
    "why": "Aligns the functional run to the participant's own structural scan (or to the "
           "template) so that anatomy, atlases and results share one space.",
    "order_hint": 85,
},
```
* `motion_correction`: label → **"Realign & Unwarp (head motion)"**, default_params
  `{"reference_volume": "mean", "smoothing_sigma_vox": 1.0, "interpolation_order": 3}`.
* `skull_stripping`: label → **"Brain extraction"**.
* `normalization`: default_params `{"mode": "affine", "target_resolution_mm": None}` (None → 3 mm
  for 4D, 2 mm for 3D, resolved in the step).
* `registration`: keep the id for old sessions but set
  `status_for = {STRUCTURAL: NOT_APPLICABLE, FMRI_4D: NOT_APPLICABLE}` and
  `reason_not_applicable = "Replaced by the explicit Coregistration and Normalization steps."`
  → old recorded sessions still replay as an honest skip instead of secretly running normalisation.
* `temporal_filtering` and `denoising`: keep the ids and implementations reachable
  (`preprocessing.py:142-146` dispatch stays) but mark them `"moved_to": "denoising_tab"` and hide
  them from the Preprocessing step list in the UI. **Nothing is lost** — the confound-regression
  code (`preprocessing.py:369-433`) moves verbatim into `backend/pipelines/denoising.py` as the
  `confound_regression` option and keeps its tests (`backend/tests/test_pipelines.py`).

**Recommended pipelines** (`recommended_pipeline`, `registry.py:215-229`) become, by `order_hint`:

* structural: `quality_check → bias_field_correction → skull_stripping → tissue_segmentation → normalization`
* fmri_4d: `quality_check → slice_timing → motion_correction → skull_stripping → coregistration → normalization → spatial_smoothing`
  (denoising is the separate tab that follows).

---

## 5. API changes

Additive only.

```
POST /preprocessing/run                 body += {"qc_steps": ["motion_correction", ...]}   (SPEC-QC)
GET  /preprocessing/status/{task_id}    step entries += sidecars[], changed{}, note, limitations[], has_qc, qc_status
GET  /preprocessing/sidecars/{task_id}  -> {"files": [{"kind","path","step","size_bytes"}]}   NEW
```
`/preprocessing/sidecars` exists so the Visualize overlay manager and the Denoising tab can list
masks / tissue maps / motion files without re-walking the output folder.

---

## 6. Verification plan (`backend/tests/test_preprocessing_steps.py`, pytest, offline)

| test | assertion (expected value measured above) |
|---|---|
| `test_no_step_returns_identical_volume` | for `{bias, bet, smoothing, stc, mc, seg, norm}` on both samples: `changed["identical"] is False` and `changed["value"] > 0` |
| `test_normalization_preserves_4d` | 4D in → `n_timepoints_out == n_timepoints_in == 36`; regression for `preprocessing.py:219-220` |
| `test_normalization_preserves_tr` | output `header.get_zooms()[3] == 2.0` |
| `test_realign_recovers_known_rigid` | inject the p5 truth matrix; per-axis correlation > 0.99, translation RMS < 0.2 mm, rotation RMS < 0.2° |
| `test_motion_tsv_contract` | file exists, 1 header + `n_vols` rows, 6 columns, header exactly `trans_x trans_y trans_z rot_x rot_y rot_z`, `np.loadtxt(skiprows=1).shape == (n, 6)` |
| `test_fd_matches_power_definition` | hand-computed FD on a 3-row fixture equals `framewise_displacement` output; radius 50 |
| `test_slice_timing_exact_on_sine` | 4 slices with known 0/0.5/1.0/1.5 s offsets → max residual < 1e-6 (measured: 0.0) |
| `test_slice_timing_edges_are_padded` | drifting sine, error at the first/last 5 frames < 0.2 (unpadded is 2.0) |
| `test_brain_extraction_writes_mask_sidecar` | `<base>_bet_mask.nii.gz` exists, uint8, `0.02 < fraction < 0.6` |
| `test_segmentation_writes_three_prob_maps` | 3 sidecars, each float32 in [0,1], voxel-wise sum ≈ 1 inside the mask |
| `test_coregistration_recovers_known_offset` | perturb by (4,−3,2 mm) → recovered within 0.6 mm; `nmi_after >= nmi_before` |
| `test_bias_field_reduces_cv` | injected field → `cv_after < cv_before` and `corr(field, truth) > 0.9` (measured 0.968) |
| `test_step_not_applicable_is_skipped_not_faked` | 3D input + `slice_timing`/`motion_correction`/`denoising` → `StepNotApplicableError` with a non-empty reason |
| `test_input_file_unchanged` | sha256 of the input identical after a 5-step chain |
| `test_registration_id_is_gated` | `step_status("registration", "fmri_4d") == "not_applicable"` |

Human check: run the bundled `sample_rest_4d` through
`slice_timing → motion_correction → coregistration → normalization → spatial_smoothing` with the
output folder set; the folder must contain `sample_rest_4d_stc.nii.gz`,
`..._stc_mc.nii.gz`, `..._stc_mc_motion.tsv`, `..._stc_mc_coreg.nii.gz`,
`..._stc_mc_coreg_norm.nii.gz`, `..._preprocessed.nii.gz`, and the FD trace in the QC panel must
match the TSV.

## 7. Performance envelope (measured, so the UI can promise honestly)

| operation | bundled sample (31×37×31×36) | realistic (64×64×36×200) |
|---|---|---|
| brain extraction | 0.06 s | ~0.5 s |
| slice timing (FFT) | 0.035 s | **0.80 s** |
| realign estimate | 0.90 s | ~20 s |
| realign apply (order 3) | 0.53 s | ~14 s |
| smoothing | 0.036 s | ~1 s |
| normalization reslice (3 mm) | 0.89 s | ~5 s |
| normalization 12-DOF affine estimate | — | ~50 s (structural, once) |
| coregistration | 2.9–6.7 s | ~10 s |
| segmentation | 0.14 s | 0.6 s (1.5 M voxels) |

Nothing needs a background queue; keep the existing `asyncio.to_thread` + `_analysis_semaphore(2)`
(`api/core.py:101`) and the per-step progress broadcast, and add a per-volume progress tick inside
realignment (every 10 volumes) because it is the only step above ~5 s.
