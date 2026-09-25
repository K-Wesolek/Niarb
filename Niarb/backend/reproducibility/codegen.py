"""
Codegen: turn a recorded Session into faithful, self-contained artifacts.

Outputs
-------
- to_markdown(session) -> str        : lab-notebook style methods log
- to_notebook(session) -> dict       : valid nbformat v4 JSON
- to_script(session)   -> str        : standalone, compile()-able .py
- to_shell(session)    -> str        : thin venv+pip runner for the .py

The per-kind code emitters mirror the EXACT algorithms/params/formulas the
real pipelines use (backend/pipelines/*.py + backend/atlas/manager.py), so a
researcher can rerun the analysis OUTSIDE the app with only standard libs
(numpy / nibabel / scipy / nilearn / scikit-learn).

UI-only actions never produce code — only Markdown narrative.
"""
from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from typing import Optional

from .session import Session, Action
from . import outputs as _outputs

# ---------------------------------------------------------------------------
# Environment capture
# ---------------------------------------------------------------------------

_LIBS = ["numpy", "nibabel", "scipy", "nilearn", "scikit-learn"]


def _env_info() -> dict:
    import platform

    info = {"python": platform.python_version()}
    try:
        from importlib import metadata as importlib_metadata

        for lib in _LIBS:
            try:
                info[lib] = importlib_metadata.version(lib)
            except Exception:
                info[lib] = "unknown"
    except Exception:
        pass
    return info


# ---------------------------------------------------------------------------
# PATHS handling — logical name -> real file path used by the app
# ---------------------------------------------------------------------------

def _collect_paths(session: Session) -> dict:
    """Map a stable logical name to every real input/output path seen.

    The generated code refers to PATHS["in_3"] etc. so paths are declared
    once in the preamble and the per-step code stays readable.
    """
    paths: dict[str, str] = {}
    seen: dict[str, str] = {}
    counter = 0
    for a in session.actions:
        if a.category != "data_op":
            continue
        candidates = list(a.inputs) + list(a.outputs)
        # Also surface real filesystem paths recorded in params (e.g. the
        # resolved bundled AAL atlas path) so PATHS documents every file.
        for key in ("atlas_path",):
            v = a.params.get(key)
            if v:
                candidates.append(v)
        for p in candidates:
            if not isinstance(p, str) or not p:
                continue
            if p in seen:
                continue
            counter += 1
            name = f"p{counter}"
            seen[p] = name
            paths[name] = p
    return paths, seen


def _pkey(seen: dict, p: str) -> str:
    """Python expression referencing PATHS for a given real path."""
    if isinstance(p, str) and p in seen:
        return f'PATHS["{seen[p]}"]'
    return repr(p)


# ---------------------------------------------------------------------------
# Preamble
# ---------------------------------------------------------------------------

def _preamble(session: Session, seen: dict, paths: dict) -> str:
    lines = [
        '"""',
        f"Auto-generated reproduction script for Niarb session {session.session_id}.",
        "Faithfully reproduces the recorded data operations using standard libs.",
        '"""',
        "import os",
        "import numpy as np",
        "import nibabel as nib",
        "",
        "# Niarb's own preprocessing implementations are called directly, so this",
        "# script reproduces the SAME algorithms the app ran (not a copy that can",
        "# drift). Point this at your checkout if you move it.",
        "#",
        "# The recorded path below is where the backend lived when the session ran.",
        "# In the AppImage that is a mount point that disappears on exit, so the",
        "# env var wins: run the script through the app's own interpreter with",
        "#     ./Niarb-x86_64.AppImage --python this_script.py",
        "# (NIARB_BACKEND_DIR is exported there) or set NIARB_BACKEND_DIR to a",
        "# Niarb checkout's backend/ directory.",
        f"NIARB_BACKEND = os.environ.get('NIARB_BACKEND_DIR') or {_BACKEND_DIR!r}",
        "",
        "# Logical name -> the exact file path the app used. Edit these to point",
        "# at your own copies of the data if you move the files.",
        "PATHS = {",
    ]
    for name, real in paths.items():
        lines.append(f"    {name!r}: {real!r},")
    lines.append("}")
    lines.append("")
    lines.append("# Outputs are written next to this script unless changed.")
    lines.append("OUTPUT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), 'niarb_repro_out')) \\")
    lines.append("    if '__file__' in globals() else os.path.abspath('niarb_repro_out')")
    lines.append("os.makedirs(OUTPUT_DIR, exist_ok=True)")
    lines.append("")
    lines.append("RESULTS = {}  # collects each step's result for inspection")
    lines.append("")
    return "\n".join(lines)


# ---------------------------------------------------------------------------
# Per-kind faithful code emitters
# ---------------------------------------------------------------------------
# Each emitter returns Python source (a string) that, given PATHS, reproduces
# exactly what the corresponding pipeline function does. They intentionally
# mirror backend/pipelines/*.py line for line on the numeric core.

def _out_path(step_idx: int, suffix: str) -> str:
    return f'os.path.join(OUTPUT_DIR, "step{step_idx}_{suffix}.nii.gz")'


def _emit_load_sample(a: Action, seen: dict, idx: int) -> str:
    src = a.outputs[0] if a.outputs else (a.inputs[0] if a.inputs else "")
    return (
        f"# Load the dataset that was loaded in the app.\n"
        f"_img = nib.load({_pkey(seen, src)})\n"
        f"print('Loaded', {_pkey(seen, src)}, 'shape=', _img.shape)\n"
        f"RESULTS['step{idx}'] = {{'path': {_pkey(seen, src)}, 'shape': list(_img.shape)}}"
    )


def _emit_upload_file(a: Action, seen: dict, idx: int) -> str:
    src = a.outputs[0] if a.outputs else (a.inputs[0] if a.inputs else "")
    return (
        f"# A file was uploaded into the app; point PATHS at your own copy.\n"
        f"_img = nib.load({_pkey(seen, src)})\n"
        f"print('Uploaded file', {_pkey(seen, src)}, 'shape=', _img.shape)\n"
        f"RESULTS['step{idx}'] = {{'path': {_pkey(seen, src)}, 'shape': list(_img.shape)}}"
    )


# ---------------------------------------------------------------------------
# Preprocessing steps
# ---------------------------------------------------------------------------
# Phase 1a: every preprocessing step is emitted as a call into Niarb's OWN
# pipeline instead of a hand-copied reimplementation.
#
# Why: the previous emitters mirrored preprocessing.py "line for line on the
# numeric core". The moment an algorithm changed (rigid-6 realignment replacing
# the centre-of-mass heuristic, the FFT slice-timing shift replacing np.interp,
# 4D-preserving normalization replacing the mean-collapse bug) the generated
# script silently reproduced a DIFFERENT analysis from the one the user ran.
# That is a reproducibility lie, and CLAUDE.md §2.3 forbids it. Calling the real
# function is faithful by construction and can never drift.
#
# The generated script stays runnable offline: it only needs this checkout on
# sys.path, and the path is written into the script so it is obvious and
# editable.

_BACKEND_DIR = str(Path(__file__).resolve().parent.parent)


def _emit_preprocess_step(step: str, a: Action, seen: dict, idx: int,
                          in_p: str, out_p: str) -> str:
    """Emit a faithful call to the same function the app ran."""
    params = dict(a.params or {})
    return f"""# {step} — runs Niarb's own implementation, so this reproduces exactly
# what the app did (see backend/pipelines/preprocessing.py).
import sys as _sys
if NIARB_BACKEND not in _sys.path:
    _sys.path.insert(0, NIARB_BACKEND)
from pipelines.preprocessing import run_preprocessing_pipeline as _run_step
from pipelines.preprocessing import StepNotApplicableError as _StepSkipped
import pathlib as _pathlib
try:
    _res = _run_step({_pkey(seen, in_p)}, {step!r}, {params!r},
                     _pathlib.Path(OUTPUT_DIR))
    _out = _res.get('output_path', {_pkey(seen, in_p)})
    print({step!r}, '->', _out)
    print('   metrics:', _res.get('metrics'))
    if _res.get('changed'):
        print('   proof the data changed:', _res['changed'])
    for _sc in _res.get('sidecars', []):
        print('   sidecar:', _sc['kind'], _sc['path'])
    RESULTS['step{idx}'] = _res
except _StepSkipped as _skip:
    # Honest skip — the app records these too, and never fakes an output.
    _out = {_pkey(seen, in_p)}
    print({step!r}, 'SKIPPED:', _skip.reason)
    RESULTS['step{idx}'] = {{'skipped': True, 'reason': _skip.reason}}"""


_CHAIN_SENTINEL = "__NIARB_CHAIN_INPUT__"


def _emit_preprocess(a: Action, seen: dict, idx: int) -> str:
    """A preprocess action carries an ORDERED step list + per-step params.

    params schema (set by server.py wiring):
      {"steps": ["motion_correction", ...],
       "step_params": {"spatial_smoothing": {"fwhm": 6}, ...}}
    inputs[0]  = original file path
    outputs    = ordered list of per-step output paths (last = *_preprocessed)
    """
    steps = list(a.params.get("steps", []))
    step_params = a.params.get("step_params", {}) or {}
    in0 = a.inputs[0] if a.inputs else ""
    outs = list(a.outputs)

    blocks = [
        f"# Preprocessing chain ({len(steps)} step(s)) faithfully reproduced.",
        f"# Original input: {in0}",
        f"_current = {_pkey(seen, in0)}",
    ]
    # Make the sentinel resolvable in PATHS so _pkey produces PATHS[...] and
    # we can deterministically swap it for the chained _current variable.
    chain_seen = dict(seen)
    chain_seen[_CHAIN_SENTINEL] = "__chain__"
    for si, step in enumerate(steps):
        sub = Action(
            id="", ordinal=0, timestamp="", kind=step, category="data_op",
            label=step, params=step_params.get(step, {}) or {},
        )
        # Use the recorded real output path if available, else a temp path.
        if si < len(outs) and isinstance(outs[si], str) and outs[si]:
            out_expr = _pkey(seen, outs[si])
        else:
            out_expr = _out_path(idx, f"{si}_{step}")
        code = _emit_preprocess_step(
            step, sub, chain_seen, idx, _CHAIN_SENTINEL, out_expr
        )
        # The emitter refers to its input as PATHS["__chain__"]; rewire that
        # token to the chained _current variable so step N feeds step N+1.
        code = code.replace('nib.load(PATHS["__chain__"])', "nib.load(_current)")
        code = code.replace('PATHS["__chain__"]', "_current")
        blocks.append(f"# --- chain step {si + 1}/{len(steps)}: {step} ---")
        blocks.append(code)
        blocks.append("_current = _out  # chain: output feeds next step")
    blocks.append(f"RESULTS['step{idx}'] = {{'final_output': _current}}")
    return "\n".join(blocks)


def _emit_connectivity(a: Action, seen: dict, idx: int) -> str:
    """correlation / partial_correlation / covariance + threshold.

    Mirrors connectivity._extract_roi_timeseries (NiftiLabelsMasker on the
    bundled AAL, standardize=True, resampling_target="data") and
    connectivity._run_correlation.
    """
    method = a.params.get("method", "correlation")
    threshold = float(a.params.get("threshold", 0.3))
    files = [p for p in a.inputs if isinstance(p, str) and p]
    files_expr = "[" + ", ".join(_pkey(seen, f) for f in files) + "]"
    # The app resolves AAL from its bundled offline parcellation. Wiring
    # records that real path so the standalone script is faithful AND runs
    # offline; nilearn fetch is only a last-resort fallback.
    aal_path = a.params.get("atlas_path", "")
    aal_expr = _pkey(seen, aal_path) if aal_path else '""'
    return f"""# Functional connectivity — NiftiLabelsMasker on AAL + {method} + threshold
# (mirrors pipelines/connectivity.py _extract_roi_timeseries + _run_correlation)
from nilearn.maskers import NiftiLabelsMasker
_aal_path = {aal_expr}
if _aal_path and os.path.exists(_aal_path):
    _atlas_img = _aal_path  # bundled offline AAL parcellation (faithful)
else:
    try:
        from nilearn.datasets import fetch_atlas_aal as _fetch_aal
        _atlas_img = _fetch_aal().maps
    except Exception as _e:
        raise SystemExit('AAL atlas unavailable offline: %s' % _e)
_dataset_files = {files_expr}
_method = {method!r}
_threshold = {threshold!r}
_all = []
for _path in _dataset_files:
    _img = nib.load(_path)
    if _img.ndim != 4:
        raise SystemExit('Connectivity requires 4D fMRI, got %dD' % _img.ndim)
    _masker = NiftiLabelsMasker(labels_img=_atlas_img, standardize=True,
                                resampling_target="data")
    _ts = _masker.fit_transform(_path)
    if _method == "correlation":
        _m = np.corrcoef(_ts.T)
    elif _method == "partial_correlation":
        from sklearn.covariance import GraphicalLassoCV
        try:
            _model = GraphicalLassoCV().fit(_ts)
            _prec = _model.precision_
            _d = np.sqrt(np.diag(_prec))
            _m = -_prec / np.outer(_d, _d)
            np.fill_diagonal(_m, 1)
        except Exception:
            _m = np.corrcoef(_ts.T)
    elif _method == "covariance":
        _m = np.cov(_ts.T)
    else:
        _m = np.corrcoef(_ts.T)
    _all.append(np.nan_to_num(_m))
_mean_matrix = np.mean(_all, axis=0)
_thresholded = _mean_matrix.copy()
_thresholded[np.abs(_thresholded) < _threshold] = 0
_n_regions = _mean_matrix.shape[0]
_n_connections = np.count_nonzero(_thresholded) // 2
print('connectivity matrix shape =', _mean_matrix.shape,
      '| connections >', _threshold, '=', _n_connections)
np.save(os.path.join(OUTPUT_DIR, 'step{idx}_connectivity_matrix.npy'), _mean_matrix)
RESULTS['step{idx}'] = {{'connectivityMatrix': _mean_matrix,
                         'n_regions': int(_n_regions),
                         'n_connections': int(_n_connections)}}"""


def _emit_analysis(a: Action, seen: dict, idx: int) -> str:
    algorithm = a.params.get("algorithm", "")
    params = a.params.get("parameters", {}) or {}
    files = [p for p in a.params.get("dataset_files", a.inputs) if isinstance(p, str) and p]
    groups = a.params.get("groups")
    labels = a.params.get("labels")
    files_expr = "[" + ", ".join(_pkey(seen, f) for f in files) + "]"

    if algorithm in ("correlation", "graph_measures"):
        # connectivity-style analysis routed through the connectivity emitter
        conn = Action(
            id="", ordinal=0, timestamp="", kind="connectivity",
            category="data_op", label="connectivity",
            params={"method": params.get("method", "correlation"),
                    "threshold": params.get("threshold", 0.3),
                    "atlas_path": a.params.get("atlas_path", "")},
            inputs=files,
        )
        return _emit_connectivity(conn, seen, idx)

    # Niarb does first-level analysis only; machine-learning kinds were
    # removed from the product, so nothing else has a faithful emitter.
    return (
        f"# Analysis kind {algorithm!r} has no faithful reproduction emitter; "
        f"recorded params: {dict(params)!r}\n"
        f"RESULTS['step{idx}'] = {{'note': 'unsupported analysis kind {algorithm}'}}"
    )


def _emit_bold_extract(a: Action, seen: dict, idx: int) -> str:
    """Mirrors server._extract_bold (NiftiLabelsMasker mean per ROI on AAL)."""
    src = a.inputs[0] if a.inputs else ""
    tp = a.params.get("timepoint")
    aal_path = a.params.get("atlas_path", "")
    aal_expr = _pkey(seen, aal_path) if aal_path else '""'
    return f"""# bold_extract — mean BOLD per AAL ROI (mirrors server._extract_bold)
from nilearn.maskers import NiftiLabelsMasker
_aal_path = {aal_expr}
if _aal_path and os.path.exists(_aal_path):
    _atlas_img = _aal_path  # bundled offline AAL parcellation (faithful)
else:
    try:
        from nilearn.datasets import fetch_atlas_aal as _fetch_aal
        _atlas_img = _fetch_aal().maps
    except Exception as _e:
        raise SystemExit('AAL atlas unavailable offline: %s' % _e)
_img = nib.load({_pkey(seen, src)})
_data = _img.get_fdata()
_timepoint = {tp!r}
if _data.ndim == 3:
    _volume = _data
elif _data.ndim == 4:
    if _timepoint is not None:
        _tp = min(max(0, int(_timepoint)), _data.shape[3] - 1)
        _volume = _data[:, :, :, _tp]
    else:
        _volume = _data.mean(axis=3)
else:
    raise SystemExit('Expected 3D or 4D data')
_masker = NiftiLabelsMasker(labels_img=_atlas_img, standardize=False,
                            resampling_target="data")
_fake_4d = nib.Nifti1Image(_volume[:, :, :, np.newaxis], _img.affine, _img.header)
_region_values = _masker.fit_transform(_fake_4d).flatten()
print('Extracted BOLD for', _region_values.shape[0], 'regions')
RESULTS['step{idx}'] = {{'regionValues': _region_values.tolist()}}"""


def _emit_export(a: Action, seen: dict, idx: int) -> str:
    fmt = a.params.get("format", "csv")
    return (
        f"# (export) The app generated a {fmt!r} report from the analysis "
        f"results above.\n"
        f"# This is an app-side artifact; the science is fully reproduced by "
        f"the steps above.\n"
        f"print('Export step: format={fmt!r} (no recomputation needed)')"
    )


def _emit_denoise(a: Action, seen: dict, idx: int) -> str:
    """Denoising-tab run: the exact nilearn.signal.clean call that was made.

    The snippet was generated at record time from the parameters that were
    APPLIED (a censoring policy Niarb refused to apply is not reproduced as if
    it had been), so the notebook can never claim a different analysis from the
    one the user ran.
    """
    params = dict(a.params or {})
    code = params.get("code")
    if not code:
        from reproducibility.snippets import denoise_snippet

        code = denoise_snippet(a.inputs[0] if a.inputs else "", params)
    warnings = params.get("warnings") or []
    header = ["# --- Denoising (band-pass + outlier removal) ---"]
    for w in warnings:
        header.append(f"# NOTE: {w}")
    return "\n".join(header + [code, f"RESULTS['step{idx}'] = {{'denoised': True}}"])


def _emit_generic(a: Action, seen: dict, idx: int) -> str:
    return (
        f"# {a.kind}: no specific reproduction emitter. Recorded params:\n"
        f"# {json.dumps(a.params, default=str)[:500]}\n"
        f"print({a.kind!r}, '— recorded, see Markdown log for details')"
    )


_EMITTERS = {
    "load_sample": _emit_load_sample,
    "upload_file": _emit_upload_file,
    "preprocess": _emit_preprocess,
    "denoise": _emit_denoise,
    "connectivity": _emit_connectivity,
    "analysis": _emit_analysis,
    "bold_extract": _emit_bold_extract,
    "export": _emit_export,
}


def _action_source(a: Action, seen: dict, idx: int) -> str:
    """What the cell for this action should contain.

    Precedence: the snippet recorded AT RUN TIME wins, because it was built
    from the parameters that were actually applied (a censoring policy Niarb
    refused to apply is not reproduced as if it had been). Only when a step
    recorded no snippet do we fall back to the per-kind emitter below.
    """
    recorded = (getattr(a, "code", "") or "").strip()
    if recorded:
        return recorded
    return _emit_action_code(a, seen, idx)


def _emit_action_code(a: Action, seen: dict, idx: int) -> str:
    emitter = _EMITTERS.get(a.kind, _emit_generic)
    try:
        return emitter(a, seen, idx)
    except Exception as e:  # never let a single step break artifact generation
        return (
            f"# Failed to emit faithful code for {a.kind!r}: {e}\n"
            f"print('Step {idx} ({a.kind}) could not be auto-reproduced')"
        )


# ---------------------------------------------------------------------------
# UI narrative
# ---------------------------------------------------------------------------

def _is_nav(a: Action) -> bool:
    """Navigation recorded by older sessions — omitted from every export."""
    from .recorder import is_navigation

    return a.category == "ui" and is_navigation(a.kind)


def _ui_narrative(a: Action) -> str:
    p = a.params or {}
    extra = ""
    if p:
        bits = ", ".join(f"{k}={v}" for k, v in p.items())
        extra = f" ({bits})"
    return f"→ {a.label}{extra}"


# ---------------------------------------------------------------------------
# Honesty notes about user block-editing (P3-5)
# ---------------------------------------------------------------------------

def _edit_notes(session: Session) -> list[str]:
    """Say out loud when the visible record is not the whole record.

    The Results Overview is editable on purpose (CLAUDE.md §4.5). A tidied
    report is fine; a tidied report that *looks* complete is not, so every
    export states how many blocks were hidden and whether the order shown is
    the order things happened in.
    """
    notes: list[str] = []
    hidden = list(getattr(session, "removed_actions", []) or [])
    if hidden:
        kinds = ", ".join(sorted({a.kind for a in hidden}))
        notes.append(
            f"> **Note — {len(hidden)} recorded block(s) hidden by the user** "
            f"({kinds}). They were removed from this report, not from the "
            "session file; the full record is still in the session JSON."
        )
    if getattr(session, "user_reordered", False):
        notes.append(
            "> **Note — the blocks were reordered by the user**, so the "
            "sequence below is a chosen presentation order, not the "
            "chronological order in which the steps ran. Each step keeps its "
            "own recorded timestamp."
        )
    return notes


# ---------------------------------------------------------------------------
# Markdown
# ---------------------------------------------------------------------------

def to_markdown(session: Session) -> str:
    env = _env_info()
    started = session.started_at
    try:
        dt = datetime.fromisoformat(started.replace("Z", "+00:00"))
        when = dt.strftime("%Y-%m-%d %H:%M:%S %Z") or started
    except Exception:
        when = started

    out: list[str] = []
    out.append("# Niarb Lab Notebook — Session Log")
    out.append("")
    out.append(f"**Session ID:** `{session.session_id}`  ")
    out.append(f"**Started:** {when}  ")
    out.append(f"**Actions:** {len(session.actions)} "
               f"({session.data_op_count} data operation(s), "
               f"{session.ui_count} UI action(s))")
    out.append("")
    out.append("**Captured environment:**")
    out.append("")
    out.append(f"- Python {env.get('python', '?')}")
    for lib in _LIBS:
        out.append(f"- {lib} {env.get(lib, 'unknown')}")
    out.append("")
    out.append("This log reads as a reproducible methods section. Data "
               "operations below are mirrored exactly by the generated "
               "Jupyter notebook and standalone Python script.")
    out.append("")
    for line in _edit_notes(session):
        out.append(line)
        out.append("")
    out.append("---")
    out.append("")

    step_no = 0
    for a in session.actions:
        if _is_nav(a):
            continue
        if a.category == "ui":
            out.append(_ui_narrative(a))
            out.append("")
            continue

        step_no += 1
        out.append(f"## Step {step_no}: {a.label}")
        out.append("")
        out.append(f"*kind:* `{a.kind}`  ")
        if a.why:
            out.append(f"*why:* {a.why}  ")
        out.append(f"*recorded:* {a.timestamp}  ")
        out.append(f"*status:* {a.status}")
        out.append("")
        if a.params:
            out.append("**Parameters:**")
            out.append("")
            out.append("```json")
            out.append(json.dumps(a.params, indent=2, default=str))
            out.append("```")
            out.append("")
        if a.inputs or a.outputs:
            ins = ", ".join(f"`{i}`" for i in a.inputs) or "—"
            outs = ", ".join(f"`{o}`" for o in a.outputs) or "—"
            out.append(f"**Inputs → Outputs:** {ins} → {outs}")
            out.append("")
        if a.metrics:
            out.append("**Metrics:**")
            out.append("")
            out.append("```json")
            out.append(json.dumps(a.metrics, indent=2, default=str))
            out.append("```")
            out.append("")
        code = (getattr(a, "code", "") or "").strip()
        if code:
            out.append("**What ran (exact call):**")
            out.append("")
            out.append("```python")
            out.append(code)
            out.append("```")
            out.append("")
        rendered = _outputs.to_markdown_block(getattr(a, "outputs_rich", None))
        if rendered:
            out.append("**Output:**")
            out.append("")
            out.append(rendered)
            out.append("")
        out.append("---")
        out.append("")

    return "\n".join(out)


# ---------------------------------------------------------------------------
# Notebook (nbformat v4 JSON, built directly — no nbformat dependency)
# ---------------------------------------------------------------------------

def _md_cell(text: str) -> dict:
    return {
        "cell_type": "markdown",
        "metadata": {},
        "source": _split_keepends(text),
    }


def _code_cell(src: str, outputs: list | None = None,
               execution_count: int | None = None) -> dict:
    """One notebook code cell.

    ``outputs`` are REAL results the app produced (figures, measured-value
    tables, printed lines) rendered as nbformat outputs — that is what makes
    the exported notebook readable without re-running it. A cell that carries
    outputs also carries an execution count, so Jupyter shows the familiar
    ``In [n]`` / ``Out [n]`` pairing instead of an unrun cell.
    """
    outs = outputs or []
    return {
        "cell_type": "code",
        "execution_count": execution_count if outs else None,
        "metadata": {},
        "outputs": outs,
        "source": _split_keepends(src),
    }


def _split_keepends(text: str) -> list[str]:
    """nbformat stores source as a list of lines with trailing newlines."""
    lines = text.splitlines(keepends=True)
    return lines if lines else [""]


def to_notebook(session: Session) -> dict:
    env = _env_info()
    paths, seen = _collect_paths(session)

    title_md = [
        f"# Niarb Session Reproduction — `{session.session_id}`",
        "",
        f"**Started:** {session.started_at}",
        "",
        f"Captured environment: Python {env.get('python','?')}, "
        + ", ".join(f"{l} {env.get(l,'unknown')}" for l in _LIBS),
        "",
        "## How to run",
        "",
        "```bash",
        "python -m venv .venv && source .venv/bin/activate",
        "pip install numpy nibabel scipy nilearn scikit-learn",
        "```",
        "",
        "Then run the cells in order. Edit the `PATHS` dict in the preamble "
        "cell to point at your own copies of the data files.",
        "",
        "Cells below already carry the outputs Niarb produced — figures, "
        "measured values and printed lines — so the notebook is readable "
        "before you re-run a single cell.",
    ]
    for note in _edit_notes(session):
        title_md += ["", note]

    cells = [_md_cell("\n".join(title_md))]
    cells.append(_code_cell(_preamble(session, seen, paths)))

    step_no = 0
    for a in session.actions:
        if _is_nav(a):
            continue
        if a.category == "ui":
            cells.append(_md_cell(f"_{_ui_narrative(a)}_"))
            continue
        step_no += 1
        desc = [f"## Step {step_no}: {a.label}", "", f"`{a.kind}`"]
        if a.why:
            desc += ["", f"**Why:** {a.why}"]
        if a.params:
            desc += ["", "**Parameters:**", "", "```json",
                     json.dumps(a.params, indent=2, default=str), "```"]
        cells.append(_md_cell("\n".join(desc)))
        cells.append(_code_cell(
            _action_source(a, seen, step_no),
            outputs=_outputs.to_nbformat_outputs(getattr(a, "outputs_rich", None)),
            execution_count=step_no,
        ))

    nb = {
        "nbformat": 4,
        "nbformat_minor": 5,
        "metadata": {
            "kernelspec": {
                "display_name": "Python 3",
                "language": "python",
                "name": "python3",
            },
            "language_info": {
                "name": "python",
                "version": env.get("python", "3"),
                "mimetype": "text/x-python",
                "file_extension": ".py",
                "pygments_lexer": "ipython3",
                "nbconvert_exporter": "python",
                "codemirror_mode": {"name": "ipython", "version": 3},
            },
            "niarb_session_id": session.session_id,
        },
        "cells": cells,
    }
    return nb


# ---------------------------------------------------------------------------
# Standalone script
# ---------------------------------------------------------------------------

def to_script(session: Session) -> str:
    paths, seen = _collect_paths(session)
    parts = [_preamble(session, seen, paths)]
    for note in _edit_notes(session):
        parts.append("# " + note.lstrip("> "))
        parts.append("")

    step_no = 0
    for a in session.actions:
        if _is_nav(a):
            continue
        if a.category == "ui":
            parts.append(f"# (UI) {_ui_narrative(a)}")
            parts.append("")
            continue
        step_no += 1
        parts.append(f"# ===== Step {step_no}: {a.label} =====")
        parts.append(f"# kind: {a.kind}")
        if a.why:
            parts.append(f"# why: {a.why}")
        if a.params:
            for ln in json.dumps(a.params, indent=2, default=str).splitlines():
                parts.append(f"# param | {ln}")
        parts.append(_action_source(a, seen, step_no))
        parts.append("")

    parts.append("print('\\nReproduction complete. RESULTS keys:', "
                 "list(RESULTS.keys()))")
    parts.append("")
    return "\n".join(parts)


# ---------------------------------------------------------------------------
# Shell runner
# ---------------------------------------------------------------------------

def to_shell(session: Session) -> str:
    return f"""#!/usr/bin/env bash
# Thin runner for the Niarb reproduction script (session {session.session_id}).
# Creates an isolated venv, installs the standard scientific stack, and runs
# the generated standalone Python script sitting next to this file.
set -euo pipefail

HERE="$(cd "$(dirname "${{BASH_SOURCE[0]}}")" && pwd)"
SCRIPT="${{1:-$HERE/niarb_session_{session.session_id}.py}}"

python3 -m venv "$HERE/.niarb_repro_venv"
# shellcheck disable=SC1091
source "$HERE/.niarb_repro_venv/bin/activate"
pip install --upgrade pip >/dev/null
pip install numpy nibabel scipy nilearn scikit-learn

echo "Running reproduction script: $SCRIPT"
python "$SCRIPT"
"""
