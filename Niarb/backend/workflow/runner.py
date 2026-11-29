"""
Run one wizard step: resolve its inputs and dependencies from the manifest,
execute it, check its quality, render its inspection images, hash what went in
and out, update the manifest and record everything to the notebook.

The step functions themselves are the ordinary pipeline steps
(``pipelines.preprocessing.run_preprocessing_pipeline`` and
``pipelines.denoising.run``) — the wizard adds orchestration and provenance,
never a second implementation.
"""
from __future__ import annotations

import copy
import logging
import shutil
import time
import uuid
from pathlib import Path

from workflow import manifest as MF
from workflow.graph import ARTIFACT_LABELS, BY_ID, DEFAULT_PARAMS, DENOISE_STEPS, FUNCTIONS
from workflow.compare import render_compare

logger = logging.getLogger("neurovis.workflow")

__all__ = ["resolve", "execute", "detect_preview"]


def _art(m, name):
    return MF.artifact_path(m, name)


def _is_mni_bold(m: dict, input_artifact: str | None) -> bool:
    if input_artifact == "bold_mni":
        return True
    if input_artifact == "bold_sm":
        f4 = m.get("steps", {}).get("f4") or {}
        return "bold_mni" in (f4.get("consumed") or {})
    return False


def resolve(m: dict, sid: str, *, params: dict | None = None, input_override: str | None = None,
            fallback: str | None = None) -> dict:
    """Everything a run of ``sid`` needs, or an explanation of what is missing.

    Returns ``{input, input_artifact, off_path, params, consumed, extras, out_dir,
    reference, blocked}``.
    """
    step = BY_ID[sid]
    work = Path(m["work_dir"])
    p = {**copy.deepcopy(DEFAULT_PARAMS.get(sid, {})), **(m.get("params", {}).get(sid) or {}),
         **(params or {})}
    inp, inp_art, off = MF.resolve_input(m, sid, input_override)
    consumed = {}
    if inp_art:
        consumed[inp_art] = m["artifacts"][inp_art]["run_id"]
    fallback = fallback or (m.get("fallbacks") or {}).get(sid)
    extras: dict = {}
    reference = None
    blocked = []

    def use(name, key=None, target=None):
        path = _art(m, name)
        if path:
            consumed[name] = m["artifacts"][name]["run_id"]
            if key is not None:
                (target if target is not None else p)[key] = path
        return path

    lane_dir = "anat" if step["lane"] == "structural" else "func"
    out_dir = work / "output" / lane_dir

    if sid in ("s2", "s3", "s4"):
        mask = use("t1_mask") if sid != "s2" else None
        if mask:
            extras["mask"] = mask
            p.setdefault("mask_path", mask)
    if sid == "s1":
        pass
    if sid == "s3":
        use("xfm_t1_mni_init", "transform_path")
    if sid == "s4":
        use("xfm_t1_mni_init", "init_transform_path")
        segs = {}
        for t in ("gm", "wm", "csf"):
            use(f"seg_{t}", t, segs)
        if segs:
            p["seg_paths"] = segs
        reference = "template"
    if sid == "f2":
        t1b = use("t1_brain")
        if t1b:
            p["fixed_path"] = t1b
            reference = t1b
            # With the T1's white-matter map, coregistration refines on the
            # grey/white boundary (BBR); without it, mutual information only.
            use("seg_wm", "wm_seg_path")
        elif fallback == "template":
            p["fixed_path"] = "template"
            reference = "template"
        else:
            blocked.append("t1_brain")
    if sid == "f3":
        f2 = m.get("steps", {}).get("f2") or {}
        f2_template = (f2.get("resolved_params") or {}).get("fixed_path") == "template"
        xfm = use("xfm_t1_mni", "transform_path")
        if xfm and not f2_template:
            p["mode"] = "transform"
            use("xfm_bold_t1")
        elif f2_template or fallback == "reslice":
            p["mode"] = "reslice"
            p.pop("transform_path", None)
        else:
            blocked.append("xfm_t1_mni")
        reference = "template"
    if sid in ("f1", "f2", "f3", "f4") or step["lane"] == "denoising":
        mt = use("motion_tsv") if sid != "f1" else None
        if mt:
            extras["motion_tsv"] = mt
    if step["step"] in DENOISE_STEPS:
        p = _denoise_config(m, sid, params, input_override, consumed)
        if p.get("_source") is None:
            blocked.append(step["input"][-1])

    if inp is None:
        blocked.insert(0, step["input"][0])
    return {"input": inp, "input_artifact": inp_art, "off_path": off, "params": p,
            "consumed": consumed, "extras": extras, "out_dir": out_dir,
            "reference": reference, "blocked": blocked, "fallback": fallback}


def _done(m: dict, sid: str) -> dict | None:
    rec = (m.get("steps") or {}).get(sid)
    return rec if rec and rec.get("status") == "done" else None


_NO_CONFOUNDS = {"motion": False, "motion_derivatives": False, "wm_csf": False,
                 "compcor_n": 0, "global_signal": False}


def _denoise_config(m: dict, sid: str, params: dict | None, input_override: str | None,
                    consumed: dict) -> dict:
    """Cumulative options for one denoising step.

    D1 = detrend + confounds; D2 = D1's confounds (if D1 was run) + band-pass;
    D3 = D1 + D2 (whichever were run) + scrubbing. Earlier steps contribute the
    settings they were RUN with, not whatever the form says now.
    """
    stage = {"d1": 1, "d2": 2, "d3": 3}[sid]
    saved = m.get("params") or {}

    def cur(d):
        return {**DEFAULT_PARAMS[d], **(saved.get(d) or {}), **((params or {}) if d == sid else {})}

    def ran_with(d, key):
        rec = _done(m, d)
        if not rec:
            return None
        rp = rec.get("resolved_params") or {}
        return rp.get(key) if isinstance(rp.get(key), dict) else None

    src, src_art, _off = MF.resolve_input(m, "d1", input_override)
    if src_art:
        consumed[src_art] = m["artifacts"][src_art]["run_id"]

    if stage == 1:
        confounds = cur("d1")
    else:
        confounds = ran_with("d1", "confounds") or dict(_NO_CONFOUNDS)
    if stage == 2:
        bandpass = cur("d2")
    elif stage == 3:
        bandpass = ran_with("d2", "bandpass") or {**cur("d2"), "enabled": False}
    else:
        bandpass = {**cur("d2"), "enabled": False}
    outliers = cur("d3") if stage == 3 else {**cur("d3"), "policy": "flag"}

    cfg = {"confounds": {k: v for k, v in confounds.items()
                         if k in DEFAULT_PARAMS["d1"]},
           "bandpass": {k: v for k, v in bandpass.items() if k in DEFAULT_PARAMS["d2"]},
           "outliers": {k: v for k, v in outliers.items() if k in DEFAULT_PARAMS["d3"]},
           "_source": src, "_source_artifact": src_art, "stage": stage}

    mni = _is_mni_bold(m, src_art)
    seg = {}
    if mni:
        mk = _art(m, "mask_mni")
        if mk:
            consumed["mask_mni"] = m["artifacts"]["mask_mni"]["run_id"]
            cfg["mask_path"] = mk
        for t in ("wm", "csf"):
            pth = _art(m, f"seg_{t}_mni")
            if pth:
                consumed[f"seg_{t}_mni"] = m["artifacts"][f"seg_{t}_mni"]["run_id"]
                seg[t] = pth
    if seg:
        cfg["seg_paths"] = seg
    cfg["motion_tsv"] = _art(m, "motion_tsv")
    notes = []
    if cfg["confounds"].get("wm_csf") and not seg:
        cfg["confounds"]["wm_csf"] = False
        notes.append("WM/CSF regressors need the tissue maps in the run's space; they exist "
                     "only once both paths reach MNI space, so they were left out.")
    if not cfg["motion_tsv"]:
        cfg["confounds"]["motion"] = False
        cfg["confounds"]["motion_derivatives"] = False
    cfg["notes"] = notes

    parts = []
    c = cfg["confounds"]
    if any(bool(c.get(k)) for k in ("motion", "motion_derivatives", "wm_csf", "global_signal")) \
            or int(c.get("compcor_n") or 0) > 0:
        parts.append("cr")
    if cfg["bandpass"].get("enabled"):
        parts.append("bp")
    o = cfg["outliers"]
    if stage == 3 and o.get("enabled") and o.get("policy") in ("censor", "spike_regress"):
        parts.append("sc")
    cfg["suffix"] = "_".join(parts)
    own = {1: "cr", 2: "bp", 3: "sc"}[stage]
    if own not in parts:
        cfg["nothing_to_do"] = {
            1: "No regressor is available or ticked (motion parameters need F1, WM/CSF "
               "signals need S3 + S4 and the run in MNI space). Tick one, or skip this step.",
            2: "The band-pass filter is switched off, so this step would not change the data. "
               "Switch it on, or skip this step.",
            3: "Scrubbing is off or set to 'only flag', so no volume would be removed. Choose "
               "'remove' or 'one regressor each', or skip this step.",
        }[stage]
    if "tr_s" in (params or {}):
        cfg["tr_s"] = params["tr_s"]
    return cfg


# ---------------------------------------------------------------- the run

def _template_path() -> str:
    from atlas.offline_assets import get_mni152_template_path

    return get_mni152_template_path() or ""


def execute(work_dir: str, sid: str, *, task: dict, task_id: str, params: dict | None = None,
            input_override: str | None = None, fallback: str | None = None,
            plots_root: Path) -> dict:
    """Synchronous body of a wizard run (called in a worker thread)."""
    from qc import has_qc, run_qc

    def progress(frac, msg):
        task["progress"] = max(0.0, min(1.0, float(frac)))
        task["message"] = str(msg)

    m = MF.load(work_dir)
    step = BY_ID[sid]
    r = resolve(m, sid, params=params, input_override=input_override, fallback=fallback)
    if r["blocked"]:
        raise ValueError("Missing: " + ", ".join(ARTIFACT_LABELS.get(a, a) for a in r["blocked"]))
    run_id = f"{sid}-{uuid.uuid4().hex[:8]}"
    started = MF.now()
    t0 = time.perf_counter()
    r["out_dir"].mkdir(parents=True, exist_ok=True)
    in_hash = MF.sha256(r["input"])

    # ---- execute
    if step["step"] in DENOISE_STEPS:
        from pipelines import denoising as D
        from pipelines._base import StepNotApplicableError

        cfg = r["params"]
        if cfg.get("nothing_to_do"):
            raise StepNotApplicableError(step["step"], cfg["nothing_to_do"])
        progress(0.02, f"{step['title']}…")
        result = D.run(cfg["_source"], r["out_dir"], tr_s=cfg.get("tr_s"),
                       bandpass=cfg["bandpass"], outliers=cfg["outliers"],
                       confounds=cfg["confounds"], mask_path=cfg.get("mask_path"),
                       motion_tsv=cfg.get("motion_tsv"), seg_paths=cfg.get("seg_paths"),
                       suffix=cfg["suffix"], strict_censor=cfg["stage"] == 3,
                       progress_cb=lambda f, msg: progress(0.05 + 0.75 * f, msg))
        result.setdefault("warnings", [])
        result["warnings"] = list(cfg.get("notes", [])) + list(result["warnings"])
        if cfg["_source"] != r["input"]:
            result["warnings"].insert(0, (
                f"Computed in one pass from {Path(cfg['_source']).name} (the run that entered "
                "denoising) with the settings of every earlier denoising step, so the order "
                "the literature asks for holds. 'Before' in the comparison is the previous "
                "step's output."))
        detection = result.pop("detection", None)
        mask_img = result.pop("mask_img", None)
        clean_kwargs = result.pop("clean_kwargs", {})
        qc_extras = {"detection": detection, "mask_img": mask_img,
                     "tr_s": result["metrics"].get("tr_s"),
                     "band_hz": result["metrics"].get("band_hz"),
                     "policy": result["metrics"].get("policy"),
                     "motion_tsv": cfg.get("motion_tsv"),
                     "run_metrics": result.get("metrics", {}),
                     "kept_frames": result.get("kept_frames"),
                     "stage": {1: "confounds", 2: "bandpass", 3: "scrub"}[cfg["stage"]]}
        qc_id = step["step"]
        backend_params = {k: v for k, v in cfg.items() if not k.startswith("_")
                          and k not in ("notes", "nothing_to_do")}
        backend_params.update({"computed_from": cfg["_source"], "clean_kwargs": clean_kwargs,
                               "tr_s": result["metrics"].get("tr_s"),
                               "policy_applied": result["metrics"].get("policy"),
                               "flagged_volumes": [o["volume"] for o in result.get("outliers", [])],
                               "mask": cfg.get("mask_path")})
    else:
        from pipelines.preprocessing import run_preprocessing_pipeline

        progress(0.02, f"Running {step['title'].lower()}…")
        result = run_preprocessing_pipeline(
            r["input"], step["step"], r["params"], r["out_dir"], is_last_step=False,
            progress_cb=lambda f, msg: progress(0.02 + 0.78 * f, msg))
        qc_extras = dict(r["extras"])
        for sc in result.get("sidecars", []):
            k = sc.get("kind")
            if k == "brain_mask":
                qc_extras["mask"] = sc["path"]
            elif k == "bias_field":
                qc_extras["field"] = sc["path"]
            elif k == "motion_params":
                qc_extras["motion_tsv"] = sc["path"]
        qc_extras["step_params"] = r["params"]
        qc_extras["step_metrics"] = result.get("metrics", {})
        qc_id = step["step"]
        backend_params = r["params"]

    out_path = result.get("output_path")
    progress(0.82, "Checking quality…")
    qc = None
    if has_qc(qc_id):
        qc = run_qc(qc_id, r["input"], out_path or None, task_id=task_id,
                    extras=qc_extras, plots_dir=plots_root / task_id)
        if qc_id == "denoise_scrub":
            qc["outliers"] = result.get("outliers", [])
    progress(0.9, "Rendering the before/after images…")
    qc_dir = Path(work_dir) / "output" / "qc" / sid / run_id
    ref = r["reference"]
    if ref == "template":
        ref = _template_path()
    labels = step["step"] == "tissue_segmentation"
    mask_for_outline = next((s["path"] for s in result.get("sidecars", [])
                             if s.get("kind") == "brain_mask"), None)
    compare = {}
    if out_path:
        tsd = step["step"] in DENOISE_STEPS or step["step"] == "motion_correction"
        compare = render_compare(step["step"], r["input"], out_path, qc_dir,
                                 reference=None if tsd else (ref or None),
                                 mask=mask_for_outline, labels=out_path if labels else None,
                                 summary="tsd" if tsd else "mean")
    # keep a copy of the QC figures next to the data (the app serves /plots)
    if qc:
        for pth in qc.get("_plot_paths", []):
            try:
                qc_dir.mkdir(parents=True, exist_ok=True)
                shutil.copy2(pth, qc_dir / Path(pth).name)
            except OSError:  # pragma: no cover
                pass

    # ---- provenance
    progress(0.95, "Hashing files and recording…")
    produced = {}
    outputs = []
    if out_path:
        outputs.append({"path": out_path, "kind": "main", "sha256": MF.sha256(out_path)})
    for sc in result.get("sidecars", []):
        outputs.append({"path": sc["path"], "kind": sc.get("kind"),
                        "tissue": sc.get("tissue"), "sha256": MF.sha256(sc["path"])})
    for art, spec in step["produces"].items():
        kind, _, tissue = spec.partition(":")
        hit = None
        if kind == "main":
            hit = next((o for o in outputs if o["kind"] == "main"), None)
        else:
            hit = next((o for o in outputs if o["kind"] == kind
                        and (not tissue or o.get("tissue") == tissue)), None)
        if hit:
            produced[art] = hit

    verdict = (qc or {}).get("verdict") or {"level": "none"}
    record = {
        "run_id": run_id, "step_id": sid, "status": "done", "backend_step": step["step"],
        "title": step["title"], "lane": step["lane"],
        "input": {"path": r["input"], "artifact": r["input_artifact"], "sha256": in_hash},
        "off_path": r["off_path"], "fallback": r["fallback"],
        "params": params or m.get("params", {}).get(sid) or {},
        "resolved_params": _jsonable_params(backend_params),
        "params_changed": sorted(k for k, v in (params or {}).items()
                                 if DEFAULT_PARAMS.get(sid, {}).get(k, object()) != v),
        "consumed": r["consumed"], "outputs": outputs, "produced": sorted(produced),
        "metrics": result.get("metrics", {}), "note": result.get("note", ""),
        "limitations": result.get("limitations", []),
        "warnings": result.get("warnings", []), "changed": result.get("changed"),
        "qc": _compact_qc(qc), "verdict": verdict.get("level", "none"),
        "needs_visual_check": bool(verdict.get("needs_visual_check")),
        "compare": compare, "task_id": task_id,
        "function": FUNCTIONS.get(step["step"], ""), "software": MF.software_versions(),
        "started": started, "finished": MF.now(),
        "duration_s": round(time.perf_counter() - t0, 2),
    }
    if step["step"] in DENOISE_STEPS:
        record["outliers"] = result.get("outliers", [])
        record["refusal"] = result.get("refusal")
        record["computed_from"] = cfg["_source"]

    # promote outputs to artifacts unless this was an off-path experiment
    m = MF.load(work_dir)
    if not r["off_path"]:
        for art, o in produced.items():
            m["artifacts"][art] = {"path": o["path"], "sha256": o["sha256"], "run_id": run_id,
                                   "step": sid, "created": record["finished"]}
        m["steps"][sid] = record
        if step["step"] in DENOISE_STEPS and "main" in {o["kind"] for o in outputs}:
            main = next(o for o in outputs if o["kind"] == "main")
            m["artifacts"]["bold_nr"] = {"path": main["path"], "sha256": main["sha256"],
                                         "run_id": run_id, "step": sid,
                                         "created": record["finished"]}
        if sid == "f2" and r["params"].get("fixed_path") == "template":
            m.setdefault("fallbacks", {})["f3"] = "reslice"
    else:
        m.setdefault("off_path", []).append(record)
    m.setdefault("history", []).append({k: record[k] for k in (
        "run_id", "step_id", "status", "verdict", "finished", "off_path", "params_changed")})
    m["running"] = None
    MF.save(work_dir, m)

    _record_to_notebook(record, qc, qc_id)
    progress(1.0, "Done")
    return record


def _jsonable_params(p):
    from pipelines._base import jsonable

    return jsonable({k: v for k, v in (p or {}).items() if not str(k).startswith("_")})


def _compact_qc(qc: dict | None) -> dict | None:
    if not qc:
        return None
    return {k: qc.get(k) for k in ("status", "title", "what_it_checks", "plots", "metrics",
                                   "interpretation", "code", "package", "references",
                                   "verdict", "error", "elapsed_s", "outliers")
            if k in qc}


# ---------------------------------------------------------------- notebook

def _record_to_notebook(record: dict, qc: dict | None, qc_id: str) -> None:
    """One notebook entry per wizard run, with everything a methods section needs."""
    try:
        from api.core import record_data_op
        from reproducibility import outputs as _out
        from reproducibility.snippets import snippet_for, denoise_snippet
        from qc import record_qc
    except Exception:  # pragma: no cover
        return
    step = BY_ID[record["step_id"]]
    rich = []
    rich.append(_out.table("Provenance", [
        ["Pipeline step", f"{record['step_id'].upper()} · {record['title']}"],
        ["Implementation", record["function"]],
        ["Input", f"{Path(record['input']['path']).name}  (sha256 {str(record['input']['sha256'])[:12]}…)"],
        *[[f"Output ({o['kind']}{'/' + o['tissue'] if o.get('tissue') else ''})",
           f"{Path(o['path']).name}  (sha256 {str(o['sha256'])[:12]}…)"] for o in record["outputs"]],
        ["Software", ", ".join(f"{k} {v}" for k, v in record["software"].items()
                               if k not in ("platform",))],
        ["Started / duration", f"{record['started']} · {record['duration_s']} s"],
        ["Off-path experiment", "yes — did not replace the pipeline's file" if record["off_path"] else "no"],
        ["Fallback used", record["fallback"] or "none"],
    ], columns=["Field", "Value"]))
    params = record["resolved_params"]
    if step["step"] not in DENOISE_STEPS:
        rich.append(_out.table("Parameters (as run)", [
            [k, str(v), "changed from default" if k in record["params_changed"] else "default"]
            for k, v in params.items()], columns=["Parameter", "Value", ""]))
    for img_key in ("before", "after", "reference", "outline"):
        pth = (record.get("compare") or {}).get(img_key)
        if pth:
            rich.append(_out.image(pth, caption=f"{record['title']} — {img_key}"))
    if record.get("note"):
        rich.append(_out.text(record["note"], "What this step did"))
    for w in record.get("warnings") or []:
        rich.append(_out.text(str(w), "Warning"))
    code = (denoise_snippet(record.get("computed_from") or record["input"]["path"], params)
            if step["step"] in DENOISE_STEPS
            else snippet_for("preprocess", record["input"]["path"],
                             {"steps": [step["step"]], "step_params": {step["step"]: params}}))
    record_data_op(
        kind="denoise" if step["step"] in DENOISE_STEPS else "preprocess",
        label=f"{record['step_id'].upper()} · {record['title']}",
        params={"steps": [step["step"]], "step_params": {step["step"]: params},
                "_wizard": {"run_id": record["run_id"], "lane": record["lane"],
                            "step_id": record["step_id"], "off_path": record["off_path"],
                            "fallback": record["fallback"], "consumed": record["consumed"],
                            "verdict": record["verdict"], "software": record["software"],
                            "input_sha256": record["input"]["sha256"],
                            "outputs": record["outputs"]}},
        inputs=[record["input"]["path"]],
        outputs=[o["path"] for o in record["outputs"]],
        metrics=record["metrics"],
        why=step["title"],
        status="ok",
        outputs_rich=rich,
        code=code,
    )
    if qc:
        record_qc(qc, qc_id, record["input"]["path"],
                  next((o["path"] for o in record["outputs"] if o["kind"] == "main"), None))


def record_event(kind: str, label: str, body: str, params: dict) -> None:
    """Skips, attestations and overrides are recorded too (spec §7.1)."""
    try:
        from api.core import record_data_op
        from reproducibility import outputs as _out

        record_data_op(kind=kind, label=label, params=params, why=body, status="ok",
                       outputs_rich=[_out.text(body, label)])
    except Exception:  # pragma: no cover
        pass


# ---------------------------------------------------------------- D3 live preview

def detect_preview(path: str, motion_tsv: str | None, outliers: dict) -> dict:
    """FD / std-DVARS traces and what the chosen thresholds would flag — before running."""
    import numpy as np
    import nibabel as nib
    from pipelines import denoising as D
    from pipelines._base import brain_mask_for, jsonable
    from pipelines._geometry import load_motion_tsv

    img = nib.load(path)
    if len(img.shape) != 4:
        raise ValueError("Scrubbing needs a 4D run.")
    tr, _ = D.resolve_tr(path)
    mask = np.asarray(brain_mask_for(img, modality="fmri_4d"), dtype=bool)
    data = np.asarray(img.dataobj, dtype=np.float32)
    Y = data[mask].T.astype(np.float64)
    params = None
    if motion_tsv and Path(motion_tsv).exists():
        loaded = load_motion_tsv(motion_tsv)
        if loaded.shape[0] == Y.shape[0]:
            params = loaded
    ol = {**D.DEFAULTS["outliers"], **(outliers or {})}
    det = D.detect_outliers(Y, tr_s=tr, motion_params=params,
                            fd_thresh_mm=ol.get("fd_thresh_mm"),
                            std_dvars_thresh=ol.get("std_dvars_thresh"),
                            gs_z_thresh=ol.get("gs_z_thresh"),
                            contiguous=ol.get("contiguous") or (0, 0))
    n_t = int(Y.shape[0])
    flagged = np.where(det["flagged"])[0]
    kept = n_t - len(flagged)
    return jsonable({
        "n_volumes": n_t, "tr_s": tr, "fd_available": bool(det["fd_available"]),
        "fd_mm": np.round(det["fd_mm"], 4), "std_dvars": np.round(det["std_dvars"], 4),
        "gs_z": np.round(det["gs_z"], 4), "thresholds": det["thresholds"],
        "flagged": flagged, "n_flagged": int(len(flagged)),
        "pct_flagged": round(100.0 * len(flagged) / n_t, 2),
        "clean_minutes": round(kept * tr / 60.0, 2),
    })
