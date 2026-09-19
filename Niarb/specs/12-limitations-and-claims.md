# 12 · Limitations, and what may honestly be claimed

This chapter exists so that a paper written from `specs/` cannot overclaim. Most of the
statements below are quoted or paraphrased from the `limitations[]` arrays the implementation
itself returns to the user — the software already tells its users these things, and the paper
should say them too.

## 12.1 Claims that are supported

1. **A complete MRI/fMRI preprocessing, denoising, QC, connectivity and visualisation
   workflow implemented entirely in Python**, with no FSL/SPM/AFNI/ANTs binary and no
   network access at runtime.
2. **Procedural honesty as an enforced software property**, not a stylistic choice: a step
   that cannot meaningfully run is refused with a machine-readable reason; a step that claims
   success is proven to have changed the data; a time axis or a TR can never silently change;
   an impossible band-pass is refused before it is attempted. Each of these is a code path
   with a test (see `11`).
3. **Reproducibility by construction**: every data operation is recorded with the parameters
   actually applied, the measured results, the figures, and the exact library call, and the
   session renders to a runnable notebook/script that re-executes the same operations outside
   the app.
4. **Per-decision explainability in the denoising stage**: for every discarded volume, the
   measured value of each detector, the threshold it crossed, by how much, and a templated
   plain-language sentence — generated from numbers, never from a language model.
5. **Adjustable probabilistic parcellation with measured consequences**: the Harvard-Oxford
   threshold slider rebuilds the label volume from the probability maps (reproducing FSL's
   `cort-maxprob-thr25` at 25 %) and the API *measures* how many regions survive at any
   threshold rather than assuming.
6. **Honest connectivity bookkeeping**: regions missing from a matrix are reported, split by
   the two distinct causes (absent from the thresholded atlas vs lost when parcels were put
   on the functional grid).

## 12.2 Method-level limitations (as implemented)

| Method | Limitation |
|---|---|
| Bias-field correction | Log-domain low-pass (N3-style) approximation, **not ITK N4**. Removes smooth shading only; σ = 40 mm assumes the field is much smoother than the anatomy and can flatten genuinely smooth anatomical contrast. |
| Brain extraction | nilearn threshold-plus-morphology estimate, **not FSL BET's deformable surface model**. Dura and neck can survive on a full-head T1; the mask outline must be inspected. |
| Slice timing | A bare NIfTI does not carry true slice timings, so the chosen order is an **assumption**. Multiband or non-standard orders require pasting explicit timings, otherwise the step moves the data the wrong way. |
| Realignment | 6-parameter rigid-body only. Niarb's "Realign & Unwarp" performs **the realign half only** — true unwarping needs a fieldmap (or reverse-phase-encode pair), and SPM's Unwarp additionally models the movement-by-susceptibility interaction, which Niarb does not implement. |
| Coregistration | Rigid 6-DOF, mutual information. Corrects position and orientation only; does **not** correct EPI distortion; fails if the two images are of different brains or if one is skull-stripped and the other is not. By default only the header is updated (SPM-style), so no resolution is lost. |
| Normalisation | **Linear only** (at most a 12-parameter affine). SPM unified segmentation, FSL FNIRT and ANTs SyN additionally warp non-linearly, which is what makes small structures line up across people. The images are intended for atlas lookup and teaching, **not for publication-grade group statistics**. |
| Tissue segmentation | Intensity-only 3-class GMM, with an MNI prior used **only to name the classes**. No spatial smoothness term, no bias model of its own. Noisier than SPM unified segmentation or FSL FAST: adequate for WM/CSF regressors and for seeing the classes, not for morphometry. |
| Distortion correction | **Not implemented.** The step always refuses, with a pointer to FSL `topup`/`fugue` or SPM FieldMap. |
| Smoothing | Trades spatial resolution for SNR; smoothing beyond roughly twice the voxel size merges neighbouring regions. |
| Temporal filtering (legacy step) | High-pass only; physiological noise above the BOLD band is untouched. Filtering after confound regression can reintroduce noise. |
| Denoising / censoring | Censoring changes the sampling of the time series: correlations remain valid, but **spectral measures (ALFF, coherence) are not** — those need evenly spaced data. Scrubbing does not undo motion; it removes the frames motion ruined. DVARS at *t* compares *t* with *t−1*, so one bad volume always produces two high DVARS values. Zero-phase filtering pads the ends, so the first and last ~15 volumes are the least trustworthy. Global signal regression mathematically forces some correlations negative (Murphy et al. 2009). |
| tSNR after denoising | Detrending removes the mean, so the reported `tsnr_after` divides the **original** mean by the **cleaned** SD. This is documented in the payload (`tsnr_note`) and must be described that way in a paper — it is not a conventional tSNR. |
| QC "SNR" | Mean inside a 10th-percentile brain mask ÷ SD outside it — a rough proxy, explicitly **not an fBIRN SNR**. |
| QC `edge_energy` | Mean gradient magnitude, a cheap smoothness proxy; explicitly **not** an AFNI ACF FWHM estimate. |
| Surface labelling | fsaverage5 (MNI305) painted with MNI152 atlases; the two spaces differ by a small affine, so **parcel borders on the surface are approximate**. ~18.8 % of Yeo vertices are unlabelled (the medial wall) and are rendered grey rather than assigned. |
| Seed correlation | Descriptive Pearson *r* and a derived `F = r²(n−2)/(1−r²)`. **No multiple-comparison correction, no correction for temporal autocorrelation, no cluster inference.** |
| Legacy `pipelines/connectivity.py` | `significantRegions[].pValue` values are hard-coded **placeholders** (0.05 / 0.01) and must never be reported as statistics. Use the `atlas_connectivity` path instead. |
| Native space | Seed correlation runs in the image's native voxel space; MNI normalisation is optional and only needed for atlas or cross-subject comparisons. |

## 12.3 Scope limitations

* **Single subject, first level.** There is no group model, no GLM with task regressors, no
  permutation testing, no random-field or FDR machinery.
* **No machine learning.** An earlier version contained an SVM / Random-Forest / CNN /
  PCA / t-SNE / clustering / searchlight wizard; it was removed as off-mission and hard to do
  honestly on a laptop, offline, without group data. The stated alternative is to export
  cleanly preprocessed data plus a runnable notebook into the user's own scikit-learn /
  nilearn / PyTorch pipeline. `backend/server.py` states this in its module docstring.
* **No DICOM conversion.** `/upload` labels `.dcm`/`.dicom` files but the pipelines work on
  NIfTI.
* **No BIDS awareness.** Files are handled individually; BIDS entities are not parsed.
* **No multi-echo, no ICA-based denoising (ICA-AROMA/ME-ICA), no CompCor variants beyond
  `high_variance_confounds`.**
* **Two visualisation panels maximum**, by design.

## 12.4 Engineering limitations

* The task registry is **in-process and non-persistent**; a backend restart loses running
  task state (the *session* survives, because it is written to disk on every action).
* Cancellation is **cooperative**: the step that is executing cannot be killed without
  risking a half-written file, so it finishes and only later steps are skipped — and the UI
  says so.
* Concurrency is capped at two heavy tasks (`Semaphore(2)`); there is no job queue,
  scheduler or multi-user mode.
* CORS is fully open, which is acceptable only because the server binds a local port for a
  local webview. It would need tightening before any networked deployment.
* Read access is allow-listed, but the app is not otherwise hardened: it is a local
  single-user desktop tool, not a service.
* Developed and tested on Linux only.

## 12.5 Positioning against established tools

| | Niarb | FSL / SPM / AFNI | fMRIPrep |
|---|---|---|---|
| Installation | one Python venv + a desktop bundle, offline | large toolboxes, MATLAB for SPM | Docker/Singularity, tens of GB |
| Interface | guided GUI workflow, step-by-step with before/after | CLI (+ some GUIs) | fully automatic, opinionated |
| Registration | linear only (≤ 12 DOF affine) | non-linear (FNIRT, unified segmentation, SyN) | non-linear (ANTs) |
| Distortion correction | refused, not implemented | `topup`/`fugue`, FieldMap | yes |
| Denoising | band-pass + outlier detection/censoring + confounds, with per-frame explanations | available in pieces | confounds computed, denoising left to the user |
| Statistics | descriptive first-level correlation only | full GLM + inference | none (preprocessing only) |
| Explains *why* a frame was dropped | **yes, per volume, in words** | no | reports confounds, no narrative |
| Reproducible artefact | notebook + script + shell + Markdown log, auto-generated | user-written scripts | provenance + reports |
| Intended use | learning, exploration, data preparation | production analysis | production preprocessing |

**The defensible positioning** is therefore: Niarb is not a replacement for FSL/SPM/fMRIPrep
and does not claim to be. Its contribution is (a) making each processing step *legible and
verifiable* to a learner, (b) refusing to fake work, and (c) emitting a reproducible artefact
for every action — while producing genuinely processed data that can be exported into a
conventional pipeline.

## 12.6 Wording suggestions for a paper

* Say "linear (affine) spatial normalisation to MNI152", never "spatial normalisation"
  unqualified.
* Say "realignment (6-parameter rigid body)", never "realign and unwarp".
* Say "descriptive seed-based correlation maps, uncorrected", never "activation maps" or
  "significant".
* Say "N3-style low-pass bias-field correction", never "N4".
* Say "three-class Gaussian-mixture tissue classification", never "segmentation comparable to
  FAST/SPM".
* When reporting tSNR improvements, quote Niarb's definition (original mean ÷ cleaned SD)
  alongside the number.
