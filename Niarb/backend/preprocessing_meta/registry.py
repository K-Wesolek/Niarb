"""
Step applicability registry (WP3 STEP 2).

ONE source of truth describing every preprocessing step implemented in
``backend/pipelines/preprocessing.py`` and how it relates to each modality.

NOTE on step ids: the dispatch in preprocessing.py uses the id
``slice_timing`` (NOT ``slice_timing_correction``); the frontend type union
(`src/mainview/types/index.ts`) also uses ``slice_timing``. We therefore use
``slice_timing`` as the canonical id so the gate matches the real dispatch.

Status vocabulary per modality:
  * "recommended"     - part of a sensible default pipeline for this modality
  * "allowed"         - works and is meaningful, but not in the default chain
  * "not_applicable"  - makes no sense / is a silent no-op for this modality;
                        the run path HARD-GATES these (explicit skip + reason)

``default_params`` mirrors the defaults inside preprocessing.py exactly so a
caller can pre-fill the UI without re-deriving them.
"""
from __future__ import annotations

import copy

STRUCTURAL = "structural"
FMRI_4D = "fmri_4d"

RECOMMENDED = "recommended"
ALLOWED = "allowed"
NOT_APPLICABLE = "not_applicable"

# Reason text reused for the three 4D-only steps when run on structural data.
_4D_ONLY_REASON = (
    "Requires 4D time-series data; structural (3D) images have no time "
    "dimension, so this step would be a silent no-op."
)

# Single source of truth. order_hint orders the recommended pipeline.
STEP_SPECS: dict[str, dict] = {
    "quality_check": {
        "id": "quality_check",
        "label": "Quality Check",
        "applies_to": [STRUCTURAL, FMRI_4D],
        "requires_4d": False,
        "status_for": {STRUCTURAL: RECOMMENDED, FMRI_4D: RECOMMENDED},
        "reason_not_applicable": "",
        "default_params": {},
        "why": "Assess SNR and artifacts before committing to a pipeline.",
        "order_hint": 0,
    },
    "bias_field_correction": {
        "id": "bias_field_correction",
        "label": "Bias Field Correction",
        "applies_to": [STRUCTURAL, FMRI_4D],
        "requires_4d": False,
        "status_for": {STRUCTURAL: RECOMMENDED, FMRI_4D: ALLOWED},
        "reason_not_applicable": "",
        "default_params": {"sigma_mm": 40.0, "save_field": True},
        "why": "Removes low-frequency intensity inhomogeneity; most impactful "
               "on structural images.",
        "order_hint": 10,
    },
    "slice_timing": {
        "id": "slice_timing",
        "label": "Slice Timing Correction",
        "applies_to": [FMRI_4D],
        "requires_4d": True,
        "status_for": {STRUCTURAL: NOT_APPLICABLE, FMRI_4D: RECOMMENDED},
        "reason_not_applicable": _4D_ONLY_REASON,
        "default_params": {"slice_order": "interleaved", "ref_slice": "middle"},
        "why": "Aligns slices acquired at different times within each TR.",
        "order_hint": 20,
    },
    "motion_correction": {
        "id": "motion_correction",
        "label": "Realign & Unwarp (head motion)",
        "applies_to": [FMRI_4D],
        "requires_4d": True,
        "status_for": {STRUCTURAL: NOT_APPLICABLE, FMRI_4D: RECOMMENDED},
        "reason_not_applicable": _4D_ONLY_REASON,
        "default_params": {
            "reference_volume": "mean",
            "smoothing_sigma_vox": 1.0,
            "interpolation_order": 3,
        },
        "why": "Realigns volumes across time to correct head motion, and writes "
               "the six motion parameters plus framewise displacement that the "
               "quality checks and the denoising tab both read.",
        "order_hint": 30,
    },
    "skull_stripping": {
        "id": "skull_stripping",
        "label": "Brain Extraction",
        "applies_to": [STRUCTURAL, FMRI_4D],
        "requires_4d": False,
        "status_for": {STRUCTURAL: RECOMMENDED, FMRI_4D: RECOMMENDED},
        "reason_not_applicable": "",
        "default_params": {},
        "why": "Removes non-brain tissue and saves the brain mask as a sidecar; "
               "a prerequisite for many analyses.",
        "order_hint": 40,
    },
    "spatial_smoothing": {
        "id": "spatial_smoothing",
        "label": "Spatial Smoothing",
        "applies_to": [STRUCTURAL, FMRI_4D],
        "requires_4d": False,
        "status_for": {STRUCTURAL: ALLOWED, FMRI_4D: RECOMMENDED},
        "reason_not_applicable": "",
        "default_params": {"fwhm": 6},
        "why": "Increases SNR and inter-subject overlap; standard for fMRI. Runs "
               "after normalization so the kernel is defined in template space.",
        "order_hint": 95,
    },
    "temporal_filtering": {
        "id": "temporal_filtering",
        "label": "Temporal Filtering",
        "applies_to": [FMRI_4D],
        "requires_4d": True,
        "status_for": {STRUCTURAL: NOT_APPLICABLE, FMRI_4D: ALLOWED},
        "reason_not_applicable": _4D_ONLY_REASON,
        "default_params": {"highpass_cutoff": 128},
        "why": "Removes scanner drift / physiological noise from the BOLD "
               "time series.",
        "order_hint": 60,
        "moved_to": "denoising_tab",
    },
    "denoising": {
        "id": "denoising",
        "label": "Denoising",
        "applies_to": [FMRI_4D],
        "requires_4d": True,
        "status_for": {STRUCTURAL: NOT_APPLICABLE, FMRI_4D: ALLOWED},
        "reason_not_applicable": _4D_ONLY_REASON,
        "default_params": {"method": "confound_regression", "n_confounds": 5},
        "why": "Removes nuisance variance (drift + high-variance confound "
               "components) from the BOLD time series so connectivity reflects "
               "signal, not noise.",
        "order_hint": 65,
        "moved_to": "denoising_tab",
    },
    "tissue_segmentation": {
        "id": "tissue_segmentation",
        "label": "Tissue Segmentation",
        "applies_to": [STRUCTURAL, FMRI_4D],
        "requires_4d": False,
        "status_for": {STRUCTURAL: RECOMMENDED, FMRI_4D: ALLOWED},
        "reason_not_applicable": "",
        "default_params": {"n_classes": 3, "use_priors": True},
        "why": "Segments CSF / gray / white matter; meaningful on structural "
               "anatomy.",
        "order_hint": 70,
    },
    "coregistration": {
        "id": "coregistration",
        "label": "Coregistration",
        "applies_to": [STRUCTURAL, FMRI_4D],
        "requires_4d": False,
        "status_for": {STRUCTURAL: ALLOWED, FMRI_4D: RECOMMENDED},
        "reason_not_applicable": "",
        "default_params": {"fixed_path": "template", "dof": 6, "bins": 32,
                           "resample_output": False},
        "why": "Aligns the functional run to the participant's own structural scan "
               "(or to the template) so that anatomy, atlases and results share "
               "one space.",
        "order_hint": 85,
    },
    "distortion_correction": {
        "id": "distortion_correction",
        "label": "Distortion Correction",
        "applies_to": [STRUCTURAL, FMRI_4D],
        "requires_4d": False,
        "status_for": {STRUCTURAL: ALLOWED, FMRI_4D: ALLOWED},
        "reason_not_applicable": "",
        "default_params": {},
        "why": "Corrects EPI geometric distortion (requires a fieldmap to be "
               "effective).",
        "order_hint": 80,
    },
    "normalization": {
        "id": "normalization",
        "label": "Spatial Normalization",
        "applies_to": [STRUCTURAL, FMRI_4D],
        "requires_4d": False,
        "status_for": {STRUCTURAL: RECOMMENDED, FMRI_4D: RECOMMENDED},
        "reason_not_applicable": "",
        "default_params": {"mode": "", "target_resolution_mm": 0},
        "why": "Resamples into MNI152 space for group / atlas analyses. 4D runs "
               "default to a pure reslice (which keeps the whole time series); "
               "structural scans default to a 12-parameter affine fit.",
        "order_hint": 90,
    },
    # Retired: this id used to be a literal alias of `normalization`, which made
    # it a fake step. Kept so that old recorded sessions replay as an honest skip
    # instead of secretly running normalisation. Use `coregistration` (align to
    # another scan) or `normalization` (align to MNI152) instead.
    "registration": {
        "id": "registration",
        "label": "Registration (retired)",
        "applies_to": [],
        "requires_4d": False,
        "status_for": {STRUCTURAL: NOT_APPLICABLE, FMRI_4D: NOT_APPLICABLE},
        "reason_not_applicable": (
            "Replaced by the explicit Coregistration (align to another scan) and "
            "Normalization (align to MNI152) steps, which say plainly what they "
            "align to."
        ),
        "default_params": {},
        "why": "Aligns the image to a reference space. Superseded — pick "
               "Coregistration or Normalization instead.",
        "order_hint": 100,
        "hidden": True,
    },
}


def step_status(step_id: str, modality: str) -> str:
    """Return the status ("recommended"|"allowed"|"not_applicable") of a
    step for a modality. Unknown step or unknown modality -> "not_applicable"
    (fail closed: the gate must never silently run an unrecognized step)."""
    spec = STEP_SPECS.get(step_id)
    if spec is None:
        return NOT_APPLICABLE
    return spec["status_for"].get(modality, NOT_APPLICABLE)


def applicable_steps(modality: str) -> list[dict]:
    """List every known step with its resolved status for ``modality``.

    Ordered by ``order_hint`` so the UI can render them in pipeline order.
    Each entry: {id, label, status, reason, default_params, why}.
    ``reason`` is non-empty only when status == "not_applicable".
    """
    out: list[dict] = []
    for spec in sorted(STEP_SPECS.values(), key=lambda s: s["order_hint"]):
        status = spec["status_for"].get(modality, NOT_APPLICABLE)
        reason = spec["reason_not_applicable"] if status == NOT_APPLICABLE else ""
        out.append(
            {
                "id": spec["id"],
                "label": spec["label"],
                "status": status,
                "reason": reason,
                "default_params": copy.deepcopy(spec["default_params"]),
                "why": spec["why"],
                "order_hint": spec["order_hint"],
                "moved_to": spec.get("moved_to", ""),
                "hidden": bool(spec.get("hidden", False)),
            }
        )
    return out


def recommended_pipeline(modality: str) -> list[str]:
    """Ordered list of step ids that are "recommended" for ``modality``.

    Structural -> quality_check, bias_field_correction, skull_stripping,
                   tissue_segmentation, normalization
    fmri_4d    -> quality_check, slice_timing, motion_correction,
                   skull_stripping, coregistration, normalization,
                   spatial_smoothing
    (order follows order_hint).

    ``temporal_filtering`` and ``denoising`` are marked ``moved_to =
    "denoising_tab"``. Now that the tab exists they are ALLOWED, not RECOMMENDED:
    still runnable here so nothing a user relied on disappears, but the Denoising
    tab is where band-pass belongs -- it resolves the TR, enforces Nyquist and
    run-length guards, and explains which frames it threw out. Neither of those
    protections exists on this path.
    """
    steps = [
        spec["id"]
        for spec in sorted(STEP_SPECS.values(), key=lambda s: s["order_hint"])
        if spec["status_for"].get(modality) == RECOMMENDED
    ]
    return steps
