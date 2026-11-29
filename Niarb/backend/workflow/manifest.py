"""
The pipeline manifest — ``<working folder>/niarb_pipeline.json``.

One JSON file is the single source of truth for a wizard pipeline: which
files were assigned, every run of every step (parameters, input/output
hashes, software versions, metrics, verdict, the user's attestation, skip
and override reasons), and which run currently provides each artifact.

State is DERIVED on read (:func:`view`): a step is *stale* when an artifact
it consumed is now provided by a different run — so re-running upstream
never deletes anything, it only changes what "current" means.

Layout of the working folder (CLAUDE.md §4.2):
    <work>/input/            copies of the original files (originals untouched)
    <work>/output/anat/      structural outputs
    <work>/output/func/      functional + denoising outputs
    <work>/output/qc/<step>/ inspection images and QC figures
    <work>/niarb_pipeline.json
"""
from __future__ import annotations

import copy
import hashlib
import json
import os
import platform
import re
import shutil
import sys
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path

from workflow.graph import (ARTIFACT_LABELS, BY_ID, DEFAULT_PARAMS, PRODUCER, STEPS)

MANIFEST_NAME = "niarb_pipeline.json"
SCHEMA = 1

__all__ = ["create", "load", "save", "view", "sha256", "software_versions",
           "resolve_input", "requirements", "artifact_path", "now"]


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def sha256(path: str | Path, chunk: int = 1 << 20) -> str | None:
    p = Path(path)
    if not p.is_file():
        return None
    h = hashlib.sha256()
    with open(p, "rb") as fh:
        while True:
            b = fh.read(chunk)
            if not b:
                break
            h.update(b)
    return h.hexdigest()


_VERSIONS: dict | None = None


def software_versions() -> dict:
    global _VERSIONS
    if _VERSIONS is None:
        import importlib

        v = {"python": platform.python_version(), "platform": platform.platform(terse=True)}
        for name in ("numpy", "scipy", "nibabel", "nilearn", "sklearn", "matplotlib"):
            try:
                v[name] = getattr(importlib.import_module(name), "__version__", "unknown")
            except Exception:  # pragma: no cover
                v[name] = "unavailable"
        v["niarb"] = os.environ.get("NIARB_VERSION", "1.0.0")
        _VERSIONS = v
    return dict(_VERSIONS)


def _path(work_dir) -> Path:
    return Path(work_dir) / MANIFEST_NAME


def load(work_dir) -> dict:
    p = _path(work_dir)
    if not p.exists():
        raise FileNotFoundError(f"No Niarb pipeline in {work_dir}")
    return json.loads(p.read_text())


def save(work_dir, m: dict) -> None:
    p = _path(work_dir)
    tmp = p.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(m, indent=2, default=str))
    os.replace(tmp, p)


_UPLOAD_PREFIX = re.compile(r"^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|\d{1,3})_")


def clean_name(name: str) -> str:
    """The file's own name, without the workspace copy prefix (UUID or ``n_``)."""
    return _UPLOAD_PREFIX.sub("", name, count=1) or name


def _copy_in(src: str, dest_dir: Path) -> str:
    src_p = Path(src).resolve()
    if src_p.parent == dest_dir.resolve():
        return str(src_p)
    name = clean_name(src_p.name)
    dest = dest_dir / name
    n = 1
    while dest.exists() and dest.stat().st_size != src_p.stat().st_size:
        n += 1
        dest = dest_dir / f"{n}_{name}"
    if not dest.exists():
        shutil.copy2(src_p, dest)
    try:
        os.chmod(dest, 0o444)  # the input copy is read-only by intent
    except OSError:  # pragma: no cover
        pass
    return str(dest)


def create(work_dir, *, t1: str | None, bold: str | None, subject: str = "") -> dict:
    work = Path(work_dir).resolve()
    for d in ("input", "output/anat", "output/func", "output/qc"):
        (work / d).mkdir(parents=True, exist_ok=True)
    try:
        m = load(work)
    except FileNotFoundError:
        m = {"schema": SCHEMA, "id": uuid.uuid4().hex[:12], "created": now(),
             "work_dir": str(work), "subject": subject, "originals": {}, "artifacts": {},
             "steps": {}, "history": [], "params": {}, "events": []}
    m["work_dir"] = str(work)
    for key, src in (("t1", t1), ("bold", bold)):
        if not src:
            continue
        copy_path = _copy_in(src, work / "input")
        digest = sha256(copy_path)
        prev = m["artifacts"].get(key)
        if prev and prev.get("sha256") == digest:
            continue
        m["originals"][key] = {"path": str(Path(src).resolve()), "sha256": digest}
        m["artifacts"][key] = {"path": copy_path, "sha256": digest, "run_id": f"input-{key}",
                               "step": "start", "created": now()}
    m["software"] = software_versions()
    save(work, m)
    return m


# ---------------------------------------------------------------- resolution

def artifact_path(m: dict, name: str) -> str | None:
    a = m.get("artifacts", {}).get(name)
    if a and a.get("path") and Path(a["path"]).exists():
        return a["path"]
    return None


def params_for(m: dict, sid: str) -> dict:
    return {**copy.deepcopy(DEFAULT_PARAMS.get(sid, {})), **(m.get("params", {}).get(sid) or {})}


def resolve_input(m: dict, sid: str, override: str | None = None) -> tuple[str | None, str | None, bool]:
    """(path, artifact name, off_path) for the step's main input."""
    if override:
        return override, None, True
    for name in BY_ID[sid]["input"]:
        p = artifact_path(m, name)
        if p:
            return p, name, False
    return None, None, False


def requirements(m: dict, sid: str) -> list[dict]:
    """Every requirement of ``sid`` with whether it is met and how to meet it."""
    step = BY_ID[sid]
    out = []
    first_input = step["input"][0]
    inp, used, _ = resolve_input(m, sid)
    out.append({
        "artifact": used or first_input,
        "label": ARTIFACT_LABELS.get(used or first_input, used or first_input),
        "role": "input",
        "hard": True,
        "met": inp is not None,
        "preferred": first_input,
        "preferred_met": used == first_input,
        "producer": PRODUCER.get(first_input),
        "why": "",
    })
    for req in step["requires"]:
        met = artifact_path(m, req["artifact"]) is not None
        out.append({**req, "label": ARTIFACT_LABELS.get(req["artifact"], req["artifact"]),
                    "role": "dependency", "met": met,
                    "producer": PRODUCER.get(req["artifact"])})
    return out


# ---------------------------------------------------------------- derived view

def _step_state(m: dict, sid: str) -> dict:
    step = BY_ID[sid]
    rec = m.get("steps", {}).get(sid)
    running = m.get("running") or {}
    params = params_for(m, sid)
    reqs = requirements(m, sid)
    fallback = (m.get("fallbacks") or {}).get(sid)
    has_bold = "bold" in m.get("artifacts", {})
    has_t1 = "t1" in m.get("artifacts", {})

    view = {"id": sid, "lane": step["lane"], "step": step["step"], "title": step["title"],
            "visual": bool(step.get("visual")), "config_only": bool(step.get("config_only")),
            "report_only": bool(step.get("report_only")), "params": params,
            "requirements": reqs, "fallback": fallback, "record": rec}

    if step["lane"] == "structural" and not has_t1:
        view.update(state="not_applicable", reason="No T1 was assigned to this pipeline.")
        return view
    if step["lane"] in ("functional", "denoising") and not has_bold:
        view.update(state="not_applicable", reason="No functional (BOLD) run was assigned.")
        return view

    if running.get("step") == sid:
        view.update(state="running", task_id=running.get("task_id"))
        return view

    blocked = [r for r in reqs if r["hard"] and not r["met"]
               and not (r.get("fallback") and fallback == r.get("fallback"))]
    if rec:
        status = rec.get("status")
        if status == "done":
            stale_by = []
            for art, run_id in (rec.get("consumed") or {}).items():
                cur = m.get("artifacts", {}).get(art)
                if cur and cur.get("run_id") != run_id:
                    stale_by.append({"artifact": art, "label": ARTIFACT_LABELS.get(art, art),
                                     "step": cur.get("step")})
            # Denoising steps build on every earlier denoising step: one that was
            # re-run (or run for the first time) after this one makes it stale.
            if step["lane"] == "denoising":
                for prev in ("d1", "d2"):
                    if prev >= sid:
                        break
                    prec = (m.get("steps") or {}).get(prev) or {}
                    if prec.get("status") == "done" and str(prec.get("finished", "")) > str(rec.get("finished", "")):
                        art = next(iter(BY_ID[prev]["produces"]))
                        if not any(x["artifact"] == art for x in stale_by):
                            stale_by.append({"artifact": art, "label": ARTIFACT_LABELS.get(art, art),
                                             "step": prev})
            verdict = rec.get("verdict", "none")
            if step.get("visual") and rec.get("needs_visual_check"):
                att = rec.get("attestation") or {}
                if not att:
                    verdict = "review" if verdict in ("pass", "none") else verdict
                elif att.get("answer") == "mismatch":
                    verdict = "fail"
            view.update(state="stale" if stale_by else "done", verdict=verdict,
                        stale_by=stale_by)
            return view
        if status == "skipped":
            view.update(state="skipped", reason=rec.get("skip", {}).get("text", ""))
            return view
        if status == "failed":
            view.update(state="failed", error=rec.get("error", ""))
            return view
    view["state"] = "locked" if blocked else "ready"
    if blocked:
        view["blocked_by"] = blocked
    return view


def _methods(m: dict) -> str:
    try:
        from workflow.methods import methods_text

        return methods_text(m)
    except Exception:  # pragma: no cover - a paragraph must never break the view
        return ""


def view(m: dict) -> dict:
    steps = [_step_state(m, s["id"]) for s in STEPS]
    by = {s["id"]: s for s in steps}
    # the next thing to do: the first ready/stale/locked-with-fix step in canonical order
    nxt = None
    for s in steps:
        if s["state"] in ("ready", "stale", "configured", "locked") and not s["config_only"]:
            nxt = s["id"]
            break
    done = sum(1 for s in steps if s["state"] == "done" and not s["config_only"])
    total = sum(1 for s in steps if s["state"] != "not_applicable" and not s["config_only"])
    summary = {"pass": 0, "warn": 0, "fail": 0, "review": 0, "skipped": 0, "stale": 0}
    for s in steps:
        if s["config_only"]:
            continue
        if s["state"] == "done":
            summary[s.get("verdict", "none")] = summary.get(s.get("verdict", "none"), 0) + 1
        elif s["state"] in ("skipped", "stale"):
            summary[s["state"]] += 1
    artifacts = {}
    for name, a in (m.get("artifacts") or {}).items():
        artifacts[name] = {**a, "label": ARTIFACT_LABELS.get(name, name),
                           "exists": bool(a.get("path") and Path(a["path"]).exists())}
    return {
        "id": m.get("id"), "work_dir": m.get("work_dir"), "created": m.get("created"),
        "subject": m.get("subject", ""), "originals": m.get("originals", {}),
        "artifacts": artifacts, "steps": steps, "next": nxt,
        "progress": {"done": done, "total": total}, "summary": summary,
        "running": m.get("running"), "software": m.get("software", software_versions()),
        "history_count": len(m.get("history", [])),
        "methods": _methods(m),
        "lane_complete": {
            "structural": all(by[s]["state"] in ("done", "skipped") for s in ("s1", "s2", "s3", "s4"))
            if "t1" in m.get("artifacts", {}) else False,
            "functional": all(by[s]["state"] in ("done", "skipped") for s in ("f1", "f2", "f3", "f4"))
            if "bold" in m.get("artifacts", {}) else False,
            "denoising": all(by[s]["state"] in ("done", "skipped") for s in ("d1", "d2", "d3"))
            and any(by[s]["state"] == "done" for s in ("d1", "d2", "d3")),
        },
    }
