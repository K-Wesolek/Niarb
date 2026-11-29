"""
Quality checks for preprocessing (SPEC-QC).

A quality check is opt-in per step, runs *after* the step wrote its output, and
answers one question with pictures and numbers: **did this step do what it
claims?** Everything a QC produces — plots, metrics, the library call that made
them — is recorded to the session so the notebook can reprint it.

Public API::

    has_qc(step_id) -> bool
    qc_meta(step_id) -> {"step", "has_qc", "title", "what_it_checks", "plots"}
                        or {"step", "has_qc": False, "reason": "..."}
    run_qc(step_id, before, after, *, task_id, extras=None, plots_dir=None)

``run_qc`` NEVER raises. A QC that fails returns
``{"status": "failed", "error": "...", "plots": []}`` — a broken quality check
must never turn a successful preprocessing step into a failure.
"""
from __future__ import annotations

import logging
import time
from pathlib import Path

from pipelines._base import jsonable

logger = logging.getLogger("neurovis.qc")

QCResult = dict

__all__ = [
    "QCResult",
    "QC_REGISTRY",
    "NO_QC_REASONS",
    "has_qc",
    "qc_meta",
    "run_qc",
    "plots_root",
]


def _lazy(func_name: str):
    """Import ``qc.steps`` only when a QC actually runs (matplotlib is heavy)."""
    def _call(before, after, extras):
        from qc import steps as _steps

        return getattr(_steps, func_name)(before, after, extras)
    return _call


#: step id -> {title, what_it_checks, plots (declared names), run}
QC_REGISTRY: dict[str, dict] = {
    "quality_check": {
        "title": "Data quality",
        "what_it_checks": (
            "What the data looks like before anything is done to it: how stable the "
            "signal is over time, and whether any volume is obviously broken."
        ),
        "plots": ["mean_volume", "tsnr_map", "global_signal", "raw_carpet", "intensity_histogram"],
        "run": _lazy("qc_quality_check"),
    },
    "bias_field_correction": {
        "title": "Intensity uniformity",
        "what_it_checks": (
            "Whether the smooth brightness shading across the image was removed, and "
            "what the estimated field looked like."
        ),
        "plots": ["bias_field", "hist_before_after"],
        "run": _lazy("qc_bias_field_correction"),
    },
    "skull_stripping": {
        "title": "Brain mask",
        "what_it_checks": (
            "Where the brain mask falls: whether it keeps the whole brain and nothing "
            "but the brain."
        ),
        "plots": ["mask_contour", "before_after"],
        "run": _lazy("qc_skull_stripping"),
    },
    "slice_timing": {
        "title": "Slice timing shift",
        "what_it_checks": (
            "How far apart the slices were acquired inside each TR, and whether one "
            "voxel's time course really shifted onto the reference instant."
        ),
        "plots": ["voxel_timecourse", "slice_offsets"],
        "run": _lazy("qc_slice_timing"),
    },
    "motion_correction": {
        "title": "Head motion",
        "what_it_checks": (
            "How much the head moved between volumes, and whether any volume moved "
            "enough to damage the data."
        ),
        "plots": ["fd_trace", "translations", "rotations", "mean_before_after"],
        "run": _lazy("qc_motion_correction"),
    },
    "coregistration": {
        "title": "Alignment to the reference scan",
        "what_it_checks": (
            "Whether this image now sits on top of the image it was aligned to — "
            "measured with mutual information and shown as edges and a checkerboard."
        ),
        "plots": ["edge_overlay", "checkerboard"],
        "run": _lazy("qc_coregistration"),
    },
    "tissue_segmentation": {
        "title": "Tissue classes",
        "what_it_checks": (
            "Whether the CSF / grey-matter / white-matter split is anatomically "
            "plausible and whether the three classes are actually separable."
        ),
        "plots": ["seg_overlay", "tissue_volumes", "intensity_hist"],
        "run": _lazy("qc_tissue_segmentation"),
    },
    "normalization": {
        "title": "Template alignment",
        "what_it_checks": (
            "How closely the image now matches the MNI152 template, and whether the "
            "time series survived the resampling."
        ),
        "plots": ["template_edges", "ortho_side_by_side"],
        "run": _lazy("qc_normalization"),
    },
    "spatial_smoothing": {
        "title": "Smoothing effect",
        "what_it_checks": (
            "How much the kernel narrowed the intensity spread and how much spatial "
            "detail it cost."
        ),
        "plots": ["hist_before_after", "slice_before_after"],
        "run": _lazy("qc_spatial_smoothing"),
    },
    "denoising": {
        "title": "Denoising — why each volume was kept or thrown out",
        "what_it_checks": (
            "Which volumes the outlier detectors flagged and by how much they "
            "crossed their thresholds, whether the artefact stripes really left "
            "the data, and whether the band-pass kept the frequencies it claims."
        ),
        "plots": [
            "outlier_traces",
            "carpet_before_after",
            "power_spectrum",
            "fc_distribution",
            "variance_explained",
        ],
        "run": _lazy("qc_denoising"),
    },
    "denoise_confounds": {
        "title": "Confound regression",
        "what_it_checks": (
            "Whether removing the motion and tissue signals took out the shared noise "
            "that makes every voxel correlate with every other."
        ),
        "plots": ["carpet_before_after", "fc_distribution"],
        "run": _lazy("qc_denoise_confounds"),
    },
    "denoise_bandpass": {
        "title": "Band-pass filter",
        "what_it_checks": "Whether only the chosen frequency band is left in the data.",
        "plots": ["power_spectrum", "carpet_before_after"],
        "run": _lazy("qc_denoise_bandpass"),
    },
    "denoise_scrub": {
        "title": "Scrubbing — why each volume was kept or removed",
        "what_it_checks": (
            "Which volumes the motion and signal-change detectors flagged, and whether "
            "the stripes they caused left the data."
        ),
        "plots": ["outlier_traces", "carpet_before_after", "fc_distribution"],
        "run": _lazy("qc_denoise_scrub"),
    },
}

#: Steps that deliberately have NO quality check (SPEC-QC §4.2). The UI shows
#: the reason instead of a dead checkbox — an empty QC panel teaches nothing.
NO_QC_REASONS: dict[str, str] = {
    "distortion_correction": (
        "Without a fieldmap this step is always an explicit skip, so there is no "
        "output to check. The skip reason is the honest feedback."
    ),
    "temporal_filtering": (
        "Filtering moves to the Denoising tab, where its quality check is the "
        "band-pass spectrum plot. A second, different check here would be two "
        "answers to one question."
    ),
    "registration": (
        "This step id is retired in favour of Coregistration and Normalization; it "
        "never runs, so it can never produce anything to check."
    ),
}


def plots_root() -> Path:
    """``PLOTS_DIR`` — resolved from the API layer, with an offline fallback."""
    try:
        from api.core import PLOTS_DIR

        return Path(PLOTS_DIR)
    except Exception:  # pragma: no cover - standalone / packaging fallback
        import os

        base = Path(os.environ.get("NIARB_DATA_DIR", Path.home() / "niarb-output"))
        return base / "plots"


def has_qc(step_id: str) -> bool:
    return step_id in QC_REGISTRY


def qc_meta(step_id: str) -> dict:
    """What the UI needs to decide whether to render the QC checkbox."""
    spec = QC_REGISTRY.get(step_id)
    if spec is None:
        return {
            "step": step_id,
            "has_qc": False,
            "reason": NO_QC_REASONS.get(
                step_id,
                "No quality check is defined for this step, so nothing would be "
                "rendered for it.",
            ),
        }
    return {
        "step": step_id,
        "has_qc": True,
        "title": spec["title"],
        "what_it_checks": spec["what_it_checks"],
        "plots": list(spec["plots"]),
    }


def run_qc(step_id: str, before: str, after: str | None, *, task_id: str,
           extras: dict | None = None, plots_dir=None) -> QCResult:
    """Run the quality check for ``step_id``. Never raises.

    ``extras`` may carry ``{'motion_tsv', 'mask', 'field', 'fixed',
    'step_params', 'step_metrics', 'tr_s'}`` — the sidecars the step wrote plus
    the parameters it ran with. The returned dict follows SPEC-QC §2 and adds
    ``_plot_paths`` (absolute PNG paths) for the session recorder.
    """
    from qc import figures as figs

    spec = QC_REGISTRY.get(step_id)
    started = time.perf_counter()
    meta = qc_meta(step_id)
    result: QCResult = {
        "step": step_id,
        "status": "ok",
        "title": meta.get("title", step_id.replace("_", " ").title()),
        "what_it_checks": meta.get("what_it_checks", ""),
        "plots": [],
        "metrics": {},
        "interpretation": "",
        "code": "",
        "package": "",
        "references": [],
        "elapsed_s": 0.0,
        "_plot_paths": [],
    }

    if spec is None:
        result.update({
            "status": "skipped",
            "error": meta.get("reason", ""),
            "interpretation": meta.get("reason", ""),
            "elapsed_s": round(time.perf_counter() - started, 3),
        })
        return result

    try:
        target = plots_dir if plots_dir is not None else plots_root() / str(task_id)
        figs.set_qc_context(target, str(task_id))
        payload = spec["run"](before, after, extras or {})
        plots = payload.get("plots", []) or []
        result.update({
            "plots": [
                {k: v for k, v in p.items() if k not in ("path",)}
                for p in plots
            ],
            "metrics": payload.get("metrics", {}) or {},
            "interpretation": payload.get("interpretation", ""),
            "code": payload.get("code", ""),
            "package": payload.get("package", ""),
            "references": payload.get("references", []) or [],
            "_plot_paths": [p["path"] for p in plots if p.get("path")],
        })
    except Exception as exc:
        logger.warning("QC for %s failed (ignored): %s", step_id, exc, exc_info=True)
        result.update({
            "status": "failed",
            "plots": [],
            "_plot_paths": [],
            "error": str(exc),
            "interpretation": (
                f"The quality check could not be produced: {exc}. The preprocessing "
                "step itself is unaffected — only this check failed."
            ),
        })

    # The verdict reads the step's own numbers AND the QC's re-measurements
    # (the QC wins where both exist: it is the independent evidence).
    try:
        from qc.thresholds import evaluate

        ex = extras or {}
        merged = {**(ex.get("step_metrics") or {}), **(ex.get("run_metrics") or {}),
                  **(result.get("metrics") or {})}
        result["verdict"] = (evaluate(step_id, merged) if result["status"] == "ok"
                             else {"level": "none", "headline": result.get("interpretation", ""),
                                   "cause": "", "reasons": [], "needs_visual_check": False})
    except Exception as exc:  # pragma: no cover - a verdict must never break a QC
        logger.warning("Verdict for %s failed: %s", step_id, exc)
        result["verdict"] = {"level": "none", "headline": "", "cause": "", "reasons": [],
                             "needs_visual_check": False}

    result["elapsed_s"] = round(time.perf_counter() - started, 3)
    return jsonable(result)


def record_qc(result: QCResult, step_id: str, before: str, after: str | None) -> None:
    """Record a QC into the reproducibility session (SPEC-QC §2.1). Never raises."""
    try:
        from api.core import record_data_op
    except Exception:  # pragma: no cover - defensive
        try:
            from reproducibility.recorder import record_data_op  # type: ignore
        except Exception:
            return
    try:
        from reproducibility import outputs as _out
        from reproducibility.snippets import snippet_for
    except Exception:  # pragma: no cover - defensive
        _out = None
        snippet_for = None

    params = {
        "step": step_id,
        "verdict": (result.get("verdict") or {}).get("level"),
        "verdict_headline": (result.get("verdict") or {}).get("headline"),
        "package": result.get("package", ""),
        "code": result.get("code", ""),
        "interpretation": result.get("interpretation", ""),
        "references": result.get("references", []),
    }

    # P3-1: the figures and numbers this check actually produced, so the
    # notebook prints them instead of only describing them.
    rich: list = []
    if _out is not None:
        paths = list(result.get("_plot_paths", []))
        captions = [pl.get("caption") or pl.get("title") or pl.get("name", "")
                    for pl in result.get("plots", [])]
        urls = [pl.get("url", "") for pl in result.get("plots", [])]
        for i, path in enumerate(paths):
            rich.append(_out.image(
                path,
                caption=captions[i] if i < len(captions) else "",
                url=urls[i] if i < len(urls) else None,
            ))
        verdict = result.get("verdict") or {}
        if verdict.get("reasons"):
            rich.append(_out.table(
                "What can be tracked here — verdict per measure",
                [[r["label"], r["display"], r["expected"], r["level"].upper(),
                  r["source"] + (" (Niarb heuristic)" if r["basis"] == "H" else "")]
                 for r in verdict["reasons"]],
                columns=["Measure", "Value", "Expected", "Verdict", "Source"],
            ))
        table = _out.metrics_table(result.get("metrics"), "Measured by this check")
        if table:
            rich.append(table)
        if result.get("interpretation"):
            rich.append(_out.text(result["interpretation"], "Reading of the numbers"))
        if result.get("error"):
            rich.append(_out.text(str(result["error"]), "This check failed"))

    try:
        record_data_op(
            kind="qc",
            label=f"QC: {result.get('title', step_id)}",
            params=params,
            inputs=[p for p in (before, after) if p],
            outputs=list(result.get("_plot_paths", [])),
            metrics=result.get("metrics", {}),
            why=result.get("what_it_checks", ""),
            status=result.get("status", "ok"),
            outputs_rich=rich,
            code=(snippet_for("qc", before, params) if snippet_for else ""),
        )
    except Exception as exc:  # pragma: no cover - defensive
        logger.warning("Recording QC for %s failed (ignored): %s", step_id, exc)
