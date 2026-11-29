"""
The wizard's step graph (docs/wizard/WIZARD-UX-SPEC.md §2.2–2.3).

Two lanes that meet, plus the denoising continuation of the functional lane.
Dependencies are declared on ARTIFACTS (files), not on steps, so a user can
satisfy them with any file and the graph still makes sense.

Each step:
  id            wizard id (s0…s4, f0…f4, d1…d4)
  lane          structural | functional | denoising
  step          backend step id (pipelines.preprocessing / "denoise")
  input         ordered artifact preference for the main input
  requires      [{artifact, hard, fallback?, why}] — besides the input
  produces      {artifact: "main" | sidecar kind [| tissue]}
  visual        the final answer is an overlay the user must look at
"""
from __future__ import annotations

LANES = ("structural", "functional", "denoising")

#: What enters denoising, in order of preference.
DENOISE_IN = ["bold_sm", "bold_mni", "bold_coreg", "bold_mc", "bold"]
DENOISE_STEPS = ("denoise_confounds", "denoise_bandpass", "denoise_scrub")

STEPS: list[dict] = [
    # ---------------- structural ----------------
    {"id": "s0", "lane": "structural", "step": "quality_check", "title": "Check the T1",
     "input": ["t1"], "requires": [], "produces": {}, "report_only": True},
    {"id": "s1", "lane": "structural", "step": "bias_field_correction",
     "title": "Correct the bias field", "input": ["t1"], "requires": [],
     "produces": {"t1_bf": "main", "bias_field": "bias_field"}},
    {"id": "s2", "lane": "structural", "step": "skull_stripping", "title": "Extract the brain",
     "input": ["t1_bf", "t1"], "requires": [],
     "produces": {"t1_brain": "main", "t1_mask": "brain_mask", "xfm_t1_mni_init": "transform_init"},
     "visual": True},
    {"id": "s3", "lane": "structural", "step": "tissue_segmentation", "title": "Segment tissue",
     "input": ["t1_brain"], "requires": [],
     "produces": {"seg_labels": "main", "seg_gm": "tissue_prob:gm", "seg_wm": "tissue_prob:wm",
                  "seg_csf": "tissue_prob:csf"},
     "visual": True},
    {"id": "s4", "lane": "structural", "step": "normalization",
     "title": "Normalise the T1 to MNI space", "input": ["t1_brain"], "requires": [],
     "produces": {"t1_mni": "main", "xfm_t1_mni": "transform", "mask_mni": "brain_mask_mni",
                  "seg_gm_mni": "tissue_prob_mni:gm", "seg_wm_mni": "tissue_prob_mni:wm",
                  "seg_csf_mni": "tissue_prob_mni:csf"},
     "visual": True},
    # ---------------- functional ----------------
    {"id": "f0", "lane": "functional", "step": "quality_check", "title": "Check the BOLD run",
     "input": ["bold"], "requires": [], "produces": {}, "report_only": True},
    {"id": "f1", "lane": "functional", "step": "motion_correction",
     "title": "Correct head motion (realignment)", "input": ["bold"], "requires": [],
     "produces": {"bold_mc": "main", "motion_tsv": "motion_params"}},
    {"id": "f2", "lane": "functional", "step": "coregistration",
     "title": "Align the run to the anatomy", "input": ["bold_mc", "bold"],
     "requires": [{"artifact": "t1_brain", "hard": True, "fallback": "template",
                   "why": "Coregistration aligns the run to the participant's own "
                          "brain-extracted T1."}],
     "produces": {"bold_coreg": "main", "xfm_bold_t1": "transform"}, "visual": True},
    {"id": "f3", "lane": "functional", "step": "normalization",
     "title": "Bring the run into MNI space", "input": ["bold_coreg"],
     "requires": [{"artifact": "xfm_t1_mni", "hard": True, "fallback": "reslice",
                   "why": "The run reuses the T1's transform to MNI — the structural "
                          "path must reach normalisation first."}],
     "produces": {"bold_mni": "main"}, "visual": True},
    {"id": "f4", "lane": "functional", "step": "spatial_smoothing", "title": "Smooth",
     "input": ["bold_mni", "bold_coreg", "bold_mc", "bold"], "requires": [],
     "produces": {"bold_sm": "main"}},
    # ---------------- denoising ----------------
    # Three steps, each run on its own with its own output and quality check.
    # Each is computed in ONE nilearn.signal.clean pass from the run that
    # entered denoising, with the options of every earlier denoising step that
    # was run — so the order the literature asks for (interpolate → filter
    # data and regressors alike → censor → regress; Power et al., 2014;
    # Lindquist et al., 2019) holds whichever steps you run. "Before" in the
    # comparison is the previous step's output.
    {"id": "d1", "lane": "denoising", "step": "denoise_confounds",
     "title": "Regress out confounds", "input": DENOISE_IN, "requires": [],
     "produces": {"bold_cr": "main", "confounds_tsv": "confounds"}},
    {"id": "d2", "lane": "denoising", "step": "denoise_bandpass", "title": "Band-pass filter",
     "input": ["bold_cr", *DENOISE_IN], "requires": [],
     "produces": {"bold_bp": "main"}},
    {"id": "d3", "lane": "denoising", "step": "denoise_scrub",
     "title": "Scrub motion-corrupted volumes",
     "input": ["bold_bp", "bold_cr", *DENOISE_IN], "requires": [],
     "produces": {"bold_sc": "main", "outliers_tsv": "outliers"}},
]

BY_ID = {s["id"]: s for s in STEPS}

#: Which step makes an artifact — for "one-click fix" buttons.
PRODUCER = {a: s["id"] for s in STEPS for a in s["produces"]}
PRODUCER.update({"t1": "start", "bold": "start"})

ARTIFACT_LABELS = {
    "t1": "T1 (original copy)", "t1_bf": "bias-corrected T1", "t1_brain": "brain-extracted T1",
    "t1_mask": "T1 brain mask", "xfm_t1_mni_init": "initial T1→MNI fit",
    "seg_labels": "tissue label map", "seg_gm": "grey-matter map", "seg_wm": "white-matter map",
    "seg_csf": "CSF map", "t1_mni": "T1 in MNI space", "xfm_t1_mni": "T1→MNI transform",
    "mask_mni": "brain mask in MNI space", "seg_gm_mni": "GM map in MNI space",
    "seg_wm_mni": "WM map in MNI space", "seg_csf_mni": "CSF map in MNI space",
    "bold": "BOLD run (original copy)", "bold_mc": "realigned run",
    "motion_tsv": "motion parameters", "bold_coreg": "coregistered run",
    "xfm_bold_t1": "run→T1 transform", "bold_mni": "run in MNI space",
    "bold_sm": "smoothed run", "bold_cr": "confound-regressed run",
    "bold_bp": "band-passed run", "bold_sc": "scrubbed run",
    "bold_nr": "denoised run (latest denoising step)", "bias_field": "bias field map",
    "outliers_tsv": "outlier table", "confounds_tsv": "confound regressors",
}

#: Wizard-level defaults on top of the registry's (what the wizard asks for
#: explicitly rather than inheriting a legacy default).
DEFAULT_PARAMS: dict[str, dict] = {
    "s1": {"sigma_mm": 25.0},
    "s2": {"mask_type": "template", "template_threshold": 0.5, "dilate_voxels": 0,
           "erode_voxels": 0},
    "s3": {},
    "s4": {"mode": "affine", "target_resolution_mm": 2},
    "f1": {"reference_volume": "mean", "interpolation_order": 3},
    "f2": {"dof": 6, "bins": 32, "resample_output": False},
    "f3": {"mode": "transform", "target_resolution_mm": 3},
    "f4": {"fwhm": 6},
    "d1": {"motion": True, "motion_derivatives": False, "wm_csf": True, "compcor_n": 0,
           "global_signal": False},
    "d2": {"enabled": True, "low_hz": 0.01, "high_hz": 0.1, "detrend": True},
    "d3": {"enabled": True, "fd_thresh_mm": 0.5, "std_dvars_thresh": 1.5, "gs_z_thresh": None,
           "contiguous": [0, 0], "policy": "censor"},
}

#: The implementing call for each step — recorded with every run.
FUNCTIONS = {
    "quality_check": "qc.steps.qc_quality_check (numpy tSNR/DVARS, nilearn.plotting.plot_carpet)",
    "bias_field_correction": "pipelines.steps_spatial.bias_field_correction "
                             "(log-domain Gaussian low-pass, scipy.ndimage)",
    "skull_stripping": "pipelines.steps_spatial.brain_extraction → "
                       "pipelines.template_guided.template_brain_mask "
                       "(12-DOF affine to MNI152, scipy.optimize Powell)",
    "tissue_segmentation": "pipelines.steps_spatial.tissue_segmentation → "
                           "pipelines.template_guided.prior_em_segmentation "
                           "(sklearn GaussianMixture init + prior-weighted EM)",
    "normalization": "pipelines.steps_align.normalization → pipelines.register.affine_register",
    "motion_correction": "pipelines.steps_align.motion_correction "
                         "(rigid-6 inverse-compositional Gauss-Newton)",
    "coregistration": "pipelines.steps_align.coregistration → "
                      "pipelines.register.affine_register(cost='nmi', dof=6)",
    "spatial_smoothing": "nilearn.image.smooth_img",
    "denoise_confounds": "pipelines.denoising.run → nilearn.signal.clean "
                         "(linear detrend + confound regression)",
    "denoise_bandpass": "pipelines.denoising.run → nilearn.signal.clean "
                        "(Butterworth band-pass of data and regressors, one pass)",
    "denoise_scrub": "pipelines.denoising.run → nilearn.signal.clean "
                     "(interpolate → filter → censor → regress, one pass)",
}


def ordered(lane: str | None = None) -> list[dict]:
    return [s for s in STEPS if lane is None or s["lane"] == lane]
