"""
QC verdicts — one table of thresholds, one function that applies it.

Every verdict states the number, the threshold and where the threshold comes
from (docs/wizard/WIZARD-UX-SPEC.md §6, §10.1). ``basis`` is "L" when the cut-off
is taken from the literature and "H" when it is a Niarb heuristic; the UI must
label the latter as such.

Rule kinds
----------
* ``min``   — higher is better: pass if v >= pass, warn if v >= warn, else fail
* ``max``   — lower is better:  pass if v <= pass, warn if v <= warn, else fail
* ``range`` — pass inside ``pass`` [lo, hi], warn inside ``warn`` [lo, hi], else fail
* ``true``  — pass if truthy, else ``fail_level`` (default fail)

A rule may set ``worst`` to "warn" so it can never produce a fail on its own
(used for stringent criteria that many studies relax, e.g. Parkes 2018's
">20 % of volumes above 0.2 mm").
"""
from __future__ import annotations

import math

__all__ = ["RULES", "VISUAL_STEPS", "evaluate", "public_table", "derived_metrics"]

PARKES = "Parkes et al., 2018"

#: Steps whose final answer is a picture: the numbers inform, the user decides.
VISUAL_STEPS = {"skull_stripping", "normalization", "coregistration", "tissue_segmentation"}

RULES: dict[str, list[dict]] = {
    "quality_check": [
        {"metric": "run_duration_min", "label": "Run length", "unit": "min", "kind": "min",
         "pass": 5.0, "warn": 4.0, "source": "Van Dijk et al., 2010; " + PARKES, "basis": "L",
         "only_4d": True,
         "cause": "Short runs give noisy connectivity estimates; after scrubbing even less "
                  "will be left."},
        {"metric": "tsnr_median", "label": "Median temporal SNR", "unit": "", "kind": "min",
         "pass": 40.0, "warn": 20.0, "source": "after Murphy et al., 2007", "basis": "H",
         "only_4d": True,
         "cause": "tSNR depends on field strength and voxel size; low values mean small "
                  "effects may be lost in noise."},
        {"metric": "pct_global_outlier", "label": "Volumes with unusual global signal",
         "unit": "%", "kind": "max", "pass": 2.0, "warn": 10.0, "source": "Niarb heuristic",
         "basis": "H", "only_4d": True,
         "cause": "Sudden whole-brain intensity jumps are usually motion or scanner spikes."},
        {"metric": "max_voxel_mm", "label": "Largest voxel dimension", "unit": "mm",
         "kind": "max", "pass": 1.2, "warn": 2.0, "source": "Niarb heuristic", "basis": "H",
         "only_3d": True,
         "cause": "Coarse anatomical voxels make segmentation and normalisation less precise."},
    ],
    "bias_field_correction": [
        {"metric": "uniformity_gain_pct", "label": "White-matter uniformity gain",
         "unit": "%", "kind": "min", "pass": 1.0, "warn": -1.0,
         "source": "Vovk et al., 2007 (CV within tissue)", "basis": "L",
         "cause": "If the image became less uniform the correction probably flattened real "
                  "anatomy — try a smoother field (40–60 mm)."},
        {"metric": "field_ratio", "label": "Field range in the brain (99th / 1st pct)",
         "unit": "×", "kind": "max", "pass": 1.8, "warn": 2.5,
         "source": "typical 1.5–3 T head coils, Niarb heuristic", "basis": "H",
         "cause": "A very strong field is either a strongly shaded scan or a field that "
                  "picked up anatomy — look at the field map."},
    ],
    "skull_stripping": [
        {"metric": "brain_volume_ml", "label": "Brain volume", "unit": "ml", "kind": "range",
         "pass": [1000.0, 1800.0], "warn": [800.0, 2200.0],
         "source": "adult intracranial range, Niarb heuristic", "basis": "H", "only_3d": True,
         "cause": "Too large usually means dura, eyes or neck were kept; too small means "
                  "cortex was cut away. Children and atrophy shift this range."},
        {"metric": "n_components_ge_1ml", "label": "Separate pieces ≥ 1 ml", "unit": "",
         "kind": "max", "pass": 1, "warn": 2, "source": "Niarb heuristic", "basis": "H",
         "cause": "More than one piece means bits of skull or eyes were kept."},
        {"metric": "holes_pct", "label": "Holes inside the mask", "unit": "%", "kind": "max",
         "pass": 0.5, "warn": 2.0, "source": "Niarb heuristic", "basis": "H",
         "cause": "Holes appear where dark tissue (ventricles, dark cortex) was excluded — "
                  "bias-field correction first usually helps."},
    ],
    "tissue_segmentation": [
        {"metric": "class_order_ok", "label": "Class order CSF < GM < WM on T1", "unit": "",
         "kind": "true", "source": "T1 contrast", "basis": "L",
         "cause": "The classes are swapped — denoising would take noise from grey matter. "
                  "Run bias-field correction first, then re-run."},
        {"metric": "gm_fraction", "label": "Grey-matter fraction", "unit": "", "kind": "range",
         "pass": [0.40, 0.60], "warn": [0.30, 0.70], "source": "adult tissue fractions",
         "basis": "L", "cause": "Grey matter dominates when CSF or white matter were absorbed "
                                "into it."},
        {"metric": "wm_fraction", "label": "White-matter fraction", "unit": "", "kind": "range",
         "pass": [0.28, 0.45], "warn": [0.20, 0.55], "source": "adult tissue fractions",
         "basis": "L"},
        {"metric": "csf_fraction", "label": "CSF fraction", "unit": "", "kind": "range",
         "pass": [0.05, 0.30], "warn": [0.02, 0.40], "source": "adult tissue fractions",
         "basis": "L", "cause": "Very little CSF means the ventricles were labelled as grey "
                                "matter; a lot means the brain mask kept non-brain."},
        {"metric": "wm_eroded_voxels", "label": "Core white-matter voxels (for WM regressor)",
         "unit": "", "kind": "min", "pass": 500, "warn": 100,
         "source": "Behzadi et al., 2007 (CompCor needs a usable eroded mask)", "basis": "H"},
    ],
    "normalization": [
        {"metric": "dice_with_mni_mask_after", "label": "Overlap with the MNI brain (Dice)",
         "unit": "", "kind": "min", "pass": 0.93, "warn": 0.88, "only_3d": True,
         "source": "Niarb heuristic", "basis": "H",
         "cause": "The brain outline does not follow the template — check the overlay; a "
                  "poor brain mask upstream is the usual cause."},
        {"metric": "dice_with_mni_mask_after", "label": "Overlap with the MNI brain (Dice)",
         "unit": "", "kind": "min", "pass": 0.88, "warn": 0.80, "only_4d": True,
         "source": "Niarb heuristic (EPI dropout lowers Dice)", "basis": "H",
         "cause": "The run does not sit on the template — check coregistration first."},
        {"metric": "corr_gain", "label": "Change in similarity to the template", "unit": "",
         "kind": "min", "pass": 0.0, "warn": -0.02, "source": "Studholme et al., 1999 (NMI)",
         "basis": "L", "skip_if": {"mode": "reslice"},
         "cause": "The image looks LESS like the template than before — the fit went wrong."},
        {"metric": "timepoints_preserved", "label": "Volumes in = volumes out", "unit": "",
         "kind": "true", "source": "integrity", "basis": "L", "only_4d": True},
    ],
    "motion_correction": [
        {"metric": "mean_fd_mm", "label": "Mean framewise displacement", "unit": "mm",
         "kind": "max", "pass": 0.25, "warn": 0.55, "source": PARKES + " (stringent / lenient)",
         "basis": "L",
         "cause": "Much of this run was acquired while the head moved; many studies would "
                  "exclude it — if you continue, say so in your methods."},
        {"metric": "pct_fd_gt_0p2", "label": "Volumes with FD > 0.2 mm", "unit": "%",
         "kind": "max", "pass": 20.0, "warn": 20.0, "worst": "warn",
         "source": PARKES + " (stringent criterion)", "basis": "L",
         "cause": "Above the stringent 20 % criterion; scrubbing will matter for this run."},
        {"metric": "max_fd_mm", "label": "Largest single movement (FD)", "unit": "mm",
         "kind": "max", "pass": 3.0, "warn": 5.0, "source": PARKES + " (any FD > 5 mm)",
         "basis": "L"},
        {"metric": "max_rotation_deg", "label": "Largest rotation", "unit": "°", "kind": "max",
         "pass": 2.0, "warn": 4.0, "source": "Niarb heuristic", "basis": "H"},
    ],
    "coregistration": [
        {"metric": "bbr_cost_after", "label": "Boundary cost (BBR)", "unit": "",
         "kind": "max", "pass": 0.6, "warn": 0.8,
         "source": "Greve & Fischl, 2009; FSL epi_reg guidance (> 0.6: check)", "basis": "L",
         "cause": "The run's grey/white boundary does not sit on the T1's — look at the "
                  "edge overlay; strong EPI distortion or a poor white-matter map both do this."},
        {"metric": "nmi_gain_pct", "label": "Mutual-information gain", "unit": "%",
         "kind": "min", "pass": 0.0, "warn": -1.0, "source": "Studholme et al., 1999", "basis": "L",
         "skip_if": {"coreg_method": "bbr"},
         "cause": "The alignment did not improve the match — check that the reference is "
                  "the same person's brain-extracted T1."},
    ],
    "spatial_smoothing": [
        {"metric": "kernel_to_voxel", "label": "Kernel / voxel size", "unit": "×",
         "kind": "range", "pass": [1.0, 3.0], "warn": [0.5, 4.0],
         "source": "Poldrack et al., 2011 (2–3× voxel rule of thumb)", "basis": "L",
         "cause": "A kernel much wider than the voxels starts to merge neighbouring regions."},
        {"metric": "smoothness_ratio", "label": "Measured / expected smoothness", "unit": "×",
         "kind": "range", "pass": [0.75, 1.25], "warn": [0.5, 1.5],
         "source": "Forman et al., 1995 (smoothness estimate)", "basis": "L",
         "cause": "The data did not get as smooth as the kernel predicts — check the input."},
    ],
    "denoising": [
        {"metric": "pct_flagged", "label": "Volumes scrubbed", "unit": "%", "kind": "max",
         "pass": 20.0, "warn": 50.0, "source": PARKES, "basis": "L",
         "cause": "Much of the run was corrupted; the answer is not more scrubbing."},
        {"metric": "clean_minutes", "label": "Clean data remaining", "unit": "min",
         "kind": "min", "pass": 5.0, "warn": 4.0, "source": PARKES + "; Van Dijk et al., 2010",
         "basis": "L",
         "cause": "Less than 4–5 minutes of clean data gives unstable connectivity estimates."},
        {"metric": "tdof_remaining", "label": "Temporal degrees of freedom left", "unit": "",
         "kind": "min", "pass": 50.0, "warn": 30.0,
         "source": "Pruim et al., 2015 (tDOF loss); cut-offs Niarb heuristic", "basis": "H",
         "cause": "Band-pass, regressors and scrubbing each spend degrees of freedom; few "
                  "remain for estimating correlations."},
        {"metric": "variance_reduction_pct", "label": "Variance removed", "unit": "%",
         "kind": "range", "pass": [20.0, 80.0], "warn": [10.0, 90.0],
         "source": "Morfini et al., 2023 (over-denoising); Niarb heuristic", "basis": "H",
         "cause": "Denoising can be too strong as easily as too weak."},
        {"metric": "fc_mean_after", "label": "Mean voxel-to-voxel correlation after",
         "unit": "r", "kind": "range", "pass": [-0.05, 0.25], "warn": [-0.15, 0.40],
         "source": "Morfini et al., 2023; Murphy et al., 2009", "basis": "L",
         "cause": "Far above zero = residual global noise; below zero = artificial "
                  "anticorrelation (typical after global signal regression)."},
    ],
}

_FC_AFTER = {"metric": "fc_mean_after", "label": "Mean voxel-to-voxel correlation after",
             "unit": "r", "kind": "range", "pass": [-0.05, 0.25], "warn": [-0.15, 0.40],
             "source": "Morfini et al., 2023; Murphy et al., 2009", "basis": "L",
             "cause": "Far above zero = residual global noise; below zero = artificial "
                      "anticorrelation (typical after global signal regression)."}
_TDOF = {"metric": "tdof_remaining", "label": "Temporal degrees of freedom left", "unit": "",
         "kind": "min", "pass": 50.0, "warn": 30.0,
         "source": "Pruim et al., 2015 (tDOF loss); cut-offs Niarb heuristic", "basis": "H",
         "cause": "Band-pass, regressors and scrubbing each spend degrees of freedom; few "
                  "remain for estimating correlations."}
RULES["denoise_confounds"] = [_FC_AFTER, _TDOF]
RULES["denoise_bandpass"] = [_TDOF, _FC_AFTER]
RULES["denoise_scrub"] = [r for r in RULES["denoising"] if r["metric"] != "variance_reduction_pct"]
# Variance removed depends mostly on how much slow drift the run had; it is
# reported, but it is not a pass/fail criterion.
RULES["denoising"] = [r for r in RULES["denoising"] if r["metric"] != "variance_reduction_pct"]


def derived_metrics(step: str, m: dict) -> dict:
    """Metrics the rules need that the steps report only implicitly."""
    out = dict(m)

    def num(k):
        v = out.get(k)
        return float(v) if isinstance(v, (int, float)) and not isinstance(v, bool) else None

    vs = out.get("voxel_size_mm")
    if isinstance(vs, (list, tuple)) and vs:
        out.setdefault("max_voxel_mm", float(max(abs(float(v)) for v in vs[:3])))
    if num("n_timepoints") and num("tr_s"):
        out.setdefault("run_duration_min", round(num("n_timepoints") * num("tr_s") / 60.0, 2))
    if num("n_vols_global_outlier") is not None and num("n_timepoints"):
        out.setdefault("pct_global_outlier",
                       round(100.0 * num("n_vols_global_outlier") / num("n_timepoints"), 2))
    if num("field_max") and num("field_min") and num("field_min") > 0:
        out.setdefault("field_ratio", round(num("field_max") / num("field_min"), 3))
    if num("n_vols_fd_gt_0p2") is not None and num("n_volumes"):
        out.setdefault("pct_fd_gt_0p2", round(100.0 * num("n_vols_fd_gt_0p2") / num("n_volumes"), 2))
    if num("corr_with_template_after") is not None and num("corr_with_template_before") is not None:
        out.setdefault("corr_gain", round(num("corr_with_template_after")
                                          - num("corr_with_template_before"), 4))
    if num("n_timepoints_in") is not None and num("n_timepoints_out") is not None:
        out.setdefault("timepoints_preserved",
                       int(num("n_timepoints_in")) == int(num("n_timepoints_out")))
    if num("fwhm_mm") and isinstance(out.get("voxel_size_mm"), (list, tuple)):
        out.setdefault("kernel_to_voxel",
                       round(num("fwhm_mm") / max(float(v) for v in out["voxel_size_mm"][:3]), 2))
    return out


def _is_4d(m: dict) -> bool:
    for k in ("n_timepoints", "n_timepoints_in", "n_volumes"):
        v = m.get(k)
        if isinstance(v, (int, float)) and not isinstance(v, bool):
            return v > 1
    return False


def _fmt(v, unit: str) -> str:
    if isinstance(v, bool):
        return "yes" if v else "no"
    if isinstance(v, float):
        if unit == "%":
            s = f"{v:.1f}"
        elif abs(v) >= 100:
            s = f"{v:,.0f}".replace(",", " ")
        elif abs(v) >= 1:
            s = f"{v:.2f}"
        else:
            s = f"{v:.3f}"
    else:
        s = str(v)
    if not unit or unit in ("×",):
        return s + (unit or "")
    return f"{s} {unit}" if unit not in ("%", "°") else f"{s}{unit}"


def _judge(rule: dict, v) -> tuple[str, str]:
    """(level, comparator text)"""
    unit = rule.get("unit", "")
    kind = rule["kind"]
    if kind == "true":
        ok = bool(v)
        return ("pass" if ok else rule.get("fail_level", "fail")), ("required" if not ok else "as expected")
    v = float(v)
    if kind == "min":
        p, w = float(rule["pass"]), float(rule["warn"])
        lvl = "pass" if v >= p else ("warn" if v >= w else "fail")
        cmp_ = f"expected ≥ {_fmt(p, unit)}"
    elif kind == "max":
        p, w = float(rule["pass"]), float(rule["warn"])
        lvl = "pass" if v <= p else ("warn" if v <= w else "fail")
        cmp_ = f"expected ≤ {_fmt(p, unit)}"
    else:
        (plo, phi), (wlo, whi) = rule["pass"], rule["warn"]
        lvl = "pass" if plo <= v <= phi else ("warn" if wlo <= v <= whi else "fail")
        cmp_ = f"expected {_fmt(float(plo), '')}–{_fmt(float(phi), unit)}"
    if rule.get("worst") == "warn" and lvl == "fail":
        lvl = "warn"
    return lvl, cmp_


_ORDER = {"none": 0, "pass": 1, "warn": 2, "fail": 3}


def evaluate(step: str, metrics: dict) -> dict:
    """Verdict for ``step`` from its merged step + QC metrics.

    Returns ``{level, headline, cause, reasons[], needs_visual_check}``.
    ``level`` is the numeric verdict only; visual steps additionally set
    ``needs_visual_check`` and the UI shows "check the overlay" until the user
    confirms.
    """
    m = derived_metrics(step, metrics or {})
    is4d = _is_4d(m)
    reasons = []
    for rule in RULES.get(step, []):
        if rule.get("only_4d") and not is4d:
            continue
        if rule.get("only_3d") and is4d:
            continue
        skip = rule.get("skip_if") or {}
        if any(m.get(k) == v for k, v in skip.items()):
            continue
        v = m.get(rule["metric"])
        if v is None or (isinstance(v, float) and math.isnan(v)):
            continue
        level, cmp_ = _judge(rule, v)
        reasons.append({
            "metric": rule["metric"],
            "label": rule["label"],
            "value": v,
            "display": _fmt(v, rule.get("unit", "")),
            "unit": rule.get("unit", ""),
            "kind": rule["kind"],
            "pass": rule.get("pass"),
            "warn": rule.get("warn"),
            "expected": cmp_,
            "level": level,
            "source": rule["source"],
            "basis": rule["basis"],
            "cause": rule.get("cause", ""),
        })
    if not reasons:
        return {"level": "none", "headline": "No threshold applies to this step's numbers.",
                "cause": "", "reasons": [], "needs_visual_check": step in VISUAL_STEPS}
    worst = max(reasons, key=lambda r: _ORDER[r["level"]])
    level = worst["level"]
    basis = (" — Niarb heuristic" if worst["basis"] == "H"
             and "heuristic" not in worst["source"].lower() else "")
    if level == "pass":
        headline = "All measured values are within the expected ranges: " + "; ".join(
            f"{r['label'].lower()} {r['display']}" for r in reasons[:3]) + "."
        cause = ""
    else:
        headline = (f"{worst['label']} {worst['display']} ({worst['expected']}; "
                    f"{worst['source']}{basis}).")
        cause = worst.get("cause", "")
    return {
        "level": level,
        "headline": headline,
        "cause": cause,
        "reasons": reasons,
        "needs_visual_check": step in VISUAL_STEPS,
    }


def public_table() -> dict:
    """The thresholds as data, so the UI can draw gauges without duplicating them."""
    return {step: [{k: v for k, v in r.items() if k != "cause"} for r in rules]
            for step, rules in RULES.items()}
