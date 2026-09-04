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
from typing import Optional

from .session import Session, Action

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


def _emit_spatial_smoothing(a: Action, seen: dict, idx: int, in_p: str, out_p: str) -> str:
    fwhm = float(a.params.get("fwhm", 6))
    return f"""# spatial_smoothing — scipy.ndimage.gaussian_filter
# sigma derived from FWHM and voxel size exactly as preprocessing.py.
from scipy.ndimage import gaussian_filter
_img = nib.load({_pkey(seen, in_p)})
_data = _img.get_fdata().astype(np.float32)
_affine = _img.affine
fwhm = {fwhm!r}
voxel_sizes = np.abs(np.diag(_affine)[:3])
voxel_sizes[voxel_sizes == 0] = 1
sigma = (fwhm / 2.355) / voxel_sizes
if _data.ndim == 4:
    _sm = np.zeros_like(_data)
    for _t in range(_data.shape[3]):
        _sm[:, :, :, _t] = gaussian_filter(_data[:, :, :, _t], sigma=sigma)
else:
    _sm = gaussian_filter(_data, sigma=sigma)
_out = {out_p}
nib.save(nib.Nifti1Image(_sm.astype(np.float32), _affine, _img.header), _out)
print('spatial_smoothing -> ', _out)
RESULTS['step{idx}'] = {{'output_path': _out}}"""


def _emit_normalization(a: Action, seen: dict, idx: int, in_p: str, out_p: str) -> str:
    # Faithful: nilearn resample_to_img onto the bundled MNI152 2mm template.
    return f"""# normalization — resample to MNI152 2mm via nilearn.image.resample_to_img
from nilearn.image import resample_to_img
try:
    from nilearn.datasets import load_mni152_template as _mni
    _template = _mni(resolution=2)
except Exception as _e:
    raise SystemExit('MNI152 template unavailable offline: %s' % _e)
_img = nib.load({_pkey(seen, in_p)})
_data = _img.get_fdata().astype(np.float32)
_affine = _img.affine
if _data.ndim == 4:
    _src = nib.Nifti1Image(_data.mean(axis=3), _affine)
else:
    _src = nib.Nifti1Image(_data, _affine)
_res = resample_to_img(_src, _template, interpolation="linear")
_out = {out_p}
nib.save(_res, _out)
print('normalization -> ', _out)
RESULTS['step{idx}'] = {{'output_path': _out}}"""


def _emit_skull_stripping(a: Action, seen: dict, idx: int, in_p: str, out_p: str) -> str:
    return f"""# skull_stripping — threshold + morphology (mirrors preprocessing._skull_stripping)
from scipy.ndimage import binary_fill_holes, binary_erosion, binary_dilation, gaussian_filter
_img = nib.load({_pkey(seen, in_p)})
_data = _img.get_fdata().astype(np.float32)
_affine = _img.affine
_vol = _data[:, :, :, 0] if _data.ndim == 4 else _data.copy()
_sm = gaussian_filter(_vol, sigma=2)
if _sm.max() == 0:
    _brain = _vol
else:
    _thr = np.percentile(_sm[_sm > 0], 25)
    _mask = _sm > _thr
    _mask = binary_fill_holes(_mask)
    _mask = binary_erosion(_mask, iterations=2)
    _mask = binary_dilation(_mask, iterations=2)
    _brain = _vol * _mask
_out = {out_p}
nib.save(nib.Nifti1Image(_brain.astype(np.float32), _affine, _img.header), _out)
print('skull_stripping -> ', _out)
RESULTS['step{idx}'] = {{'output_path': _out}}"""


def _emit_motion_correction(a: Action, seen: dict, idx: int, in_p: str, out_p: str) -> str:
    ref = a.params.get("reference_volume", "mean")
    return f"""# motion_correction — center-of-mass realignment (mirrors preprocessing._motion_correction)
from scipy.ndimage import shift as _ndshift, center_of_mass
_img = nib.load({_pkey(seen, in_p)})
_data = _img.get_fdata().astype(np.float32)
_affine = _img.affine
if _data.ndim != 4:
    _corrected = _data
else:
    _ref_type = {ref!r}
    if _ref_type == "mean":
        _reference = _data.mean(axis=3)
    elif _ref_type == "first":
        _reference = _data[:, :, :, 0]
    else:
        _reference = _data[:, :, :, _data.shape[3] // 2]
    _ref_mask = _reference > _reference.mean()
    if not _ref_mask.any():
        _corrected = _data
    else:
        _com_ref = np.array(center_of_mass(_ref_mask.astype(np.float32)))
        _corrected = np.zeros_like(_data)
        for _t in range(_data.shape[3]):
            _v = _data[:, :, :, _t]
            _vm = _v > _v.mean()
            if _vm.any():
                _disp = _com_ref - np.array(center_of_mass(_vm.astype(np.float32)))
            else:
                _disp = np.zeros(3)
            _corrected[:, :, :, _t] = _ndshift(_v, _disp, order=1)
_out = {out_p}
nib.save(nib.Nifti1Image(_corrected.astype(np.float32), _affine, _img.header), _out)
print('motion_correction -> ', _out)
RESULTS['step{idx}'] = {{'output_path': _out}}"""


def _emit_temporal_filtering(a: Action, seen: dict, idx: int, in_p: str, out_p: str) -> str:
    hp = float(a.params.get("highpass_cutoff", 128))
    return f"""# temporal_filtering — butter/sosfiltfilt high-pass (mirrors preprocessing._temporal_filtering)
from scipy.signal import butter, sosfiltfilt
_img = nib.load({_pkey(seen, in_p)})
_data = _img.get_fdata().astype(np.float32)
_affine = _img.affine
_header = _img.header
if _data.ndim != 4:
    _filtered = _data
else:
    _zooms = _header.get_zooms()
    _tr = float(_zooms[3]) if len(_zooms) > 3 else 2.0
    if _tr <= 0:
        _tr = 2.0
    _fs = 1.0 / _tr
    _highpass_cutoff = {hp!r}
    _low_freq = 1.0 / _highpass_cutoff
    _nt = _data.shape[3]
    if _nt < 10:
        _filtered = _data
    else:
        _nyq = _fs / 2.0
        _order = min(3, _nt // 4)
        _sos = butter(_order, _low_freq / _nyq, btype='high', output='sos')
        _nx, _ny, _nz, _ = _data.shape
        _flat = _data.reshape(-1, _nt)
        _std = _flat.std(axis=1)
        _active = _std > 0
        _ff = _flat.copy()
        if _active.any():
            _padlen = min(3 * max(_order, 1), _nt - 1)
            _ff[_active] = sosfiltfilt(_sos, _flat[_active], axis=1, padlen=_padlen)
        _filtered = _ff.reshape(_nx, _ny, _nz, _nt)
_out = {out_p}
nib.save(nib.Nifti1Image(_filtered.astype(np.float32), _affine, _header), _out)
print('temporal_filtering -> ', _out)
RESULTS['step{idx}'] = {{'output_path': _out}}"""


def _emit_bias_field_correction(a: Action, seen: dict, idx: int, in_p: str, out_p: str) -> str:
    return f"""# bias_field_correction — low-frequency Gaussian estimation (mirrors preprocessing._bias_field_correction)
from scipy.ndimage import gaussian_filter
_img = nib.load({_pkey(seen, in_p)})
_data = _img.get_fdata().astype(np.float32)
_affine = _img.affine
_vol = _data[:, :, :, 0] if _data.ndim == 4 else _data.copy()
if _vol.max() == 0:
    _corrected = _vol
else:
    _mask = _vol > np.percentile(_vol[_vol > 0], 10)
    _bias = gaussian_filter(_vol.astype(np.float64), sigma=30)
    _bias[_bias == 0] = 1
    _median = np.median(_bias[_mask]) if _mask.any() else 1
    _corrected = _vol / _bias * _median
_out = {out_p}
nib.save(nib.Nifti1Image(_corrected.astype(np.float32), _affine, _img.header), _out)
print('bias_field_correction -> ', _out)
RESULTS['step{idx}'] = {{'output_path': _out}}"""


def _emit_tissue_segmentation(a: Action, seen: dict, idx: int, in_p: str, out_p: str) -> str:
    n_classes = int(a.params.get("n_classes", 3))
    return f"""# tissue_segmentation — KMeans on brain voxels (mirrors preprocessing._tissue_segmentation)
from sklearn.cluster import KMeans
_img = nib.load({_pkey(seen, in_p)})
_data = _img.get_fdata().astype(np.float32)
_affine = _img.affine
_vol = _data[:, :, :, 0] if _data.ndim == 4 else _data.copy()
_seg = np.zeros_like(_vol, dtype=np.float32)
if _vol.max() != 0:
    _mask = _vol > np.percentile(_vol[_vol > 0], 5)
    _bv = _vol[_mask].reshape(-1, 1)
    _n = {n_classes!r}
    _km = KMeans(n_clusters=_n, n_init=10, random_state=42)
    _labels = _km.fit_predict(_bv)
    _means = [_bv[_labels == i].mean() for i in range(_n)]
    _order = np.argsort(_means)
    _remapped = np.zeros_like(_labels)
    for _new, _old in enumerate(_order):
        _remapped[_labels == _old] = _new + 1
    _seg[_mask] = _remapped.astype(np.float32)
_out = {out_p}
nib.save(nib.Nifti1Image(_seg.astype(np.float32), _affine, _img.header), _out)
print('tissue_segmentation -> ', _out)
RESULTS['step{idx}'] = {{'output_path': _out}}"""


def _emit_slice_timing(a: Action, seen: dict, idx: int, in_p: str, out_p: str) -> str:
    order = a.params.get("slice_order", "interleaved")
    return f"""# slice_timing — interpolation-based correction (mirrors preprocessing._slice_timing_correction)
_img = nib.load({_pkey(seen, in_p)})
_data = _img.get_fdata().astype(np.float32)
_affine = _img.affine
_header = _img.header
if _data.ndim != 4:
    _corrected = _data
else:
    _n_slices = _data.shape[2]
    _n_volumes = _data.shape[3]
    _zooms = _header.get_zooms()
    _tr = float(_zooms[3]) if len(_zooms) > 3 else 2.0
    if _tr <= 0:
        _tr = 2.0
    _order = {order!r}
    if _order == "interleaved":
        _slice_times = np.zeros(_n_slices)
        _odd = np.arange(0, _n_slices, 2)
        _even = np.arange(1, _n_slices, 2)
        _all_s = np.concatenate([_odd, _even])
        for _i, _s in enumerate(_all_s):
            if _s < _n_slices:
                _slice_times[_s] = _i * _tr / _n_slices
    elif _order == "sequential_up":
        _slice_times = np.arange(_n_slices) * _tr / _n_slices
    else:
        _slice_times = np.arange(_n_slices)[::-1] * _tr / _n_slices
    _corrected = _data.copy()
    _ref_time = _slice_times.mean()
    _tp = np.arange(_n_volumes) * _tr
    for _s in range(_n_slices):
        _shifted = _tp + _slice_times[_s] - _ref_time
        _sl = _data[:, :, _s, :]
        _nx, _ny, _nt = _sl.shape
        _flat = _sl.reshape(-1, _nt)
        _active = np.any(_flat != 0, axis=1)
        if _active.any():
            for _vi in np.where(_active)[0]:
                _corrected[_vi // _ny, _vi % _ny, _s, :] = np.interp(_tp, _shifted, _flat[_vi])
_out = {out_p}
nib.save(nib.Nifti1Image(_corrected.astype(np.float32), _affine, _header), _out)
print('slice_timing -> ', _out)
RESULTS['step{idx}'] = {{'output_path': _out}}"""


_PASSTHROUGH_STEPS = {"quality_check", "distortion_correction", "registration"}


def _emit_preprocess_step(step: str, a: Action, seen: dict, idx: int,
                          in_p: str, out_p: str) -> str:
    if step == "spatial_smoothing":
        return _emit_spatial_smoothing(a, seen, idx, in_p, out_p)
    if step == "normalization":
        return _emit_normalization(a, seen, idx, in_p, out_p)
    if step == "registration":
        # registration mirrors _normalization in the pipeline
        return _emit_normalization(a, seen, idx, in_p, out_p)
    if step == "skull_stripping":
        return _emit_skull_stripping(a, seen, idx, in_p, out_p)
    if step == "motion_correction":
        return _emit_motion_correction(a, seen, idx, in_p, out_p)
    if step == "temporal_filtering":
        return _emit_temporal_filtering(a, seen, idx, in_p, out_p)
    if step == "bias_field_correction":
        return _emit_bias_field_correction(a, seen, idx, in_p, out_p)
    if step == "tissue_segmentation":
        return _emit_tissue_segmentation(a, seen, idx, in_p, out_p)
    if step == "slice_timing":
        return _emit_slice_timing(a, seen, idx, in_p, out_p)
    # quality_check / distortion_correction: pipeline copies input through
    return (
        f"# {step} — passthrough in the app pipeline (no numeric transform)\n"
        f"_img = nib.load({_pkey(seen, in_p)})\n"
        f"_out = {out_p}\n"
        f"nib.save(_img, _out)\n"
        f"print({step!r}, '(passthrough) -> ', _out)\n"
        f"RESULTS['step{idx}'] = {{'output_path': _out}}"
    )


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
        # Sub-emitters read nib.load(PATHS["__chain__"]); rewire that single
        # token to the chained _current variable so step N feeds step N+1.
        code = code.replace('nib.load(PATHS["__chain__"])', "nib.load(_current)")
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


_LOAD_FLAT_HELPER = """def _load_flatten_downsample(_path, _max_features=5000):
    \"\"\"Mirror classification/clustering/dimensionality loaders exactly:
    mean over time if 4D, then zoom-downsample so the flat vector has at
    most _max_features elements.\"\"\"
    from scipy.ndimage import zoom
    _img = nib.load(_path)
    _data = _img.get_fdata()
    _vol3d = _data.mean(axis=3) if _data.ndim == 4 else _data
    _total = _vol3d.size
    if _total > _max_features:
        _factor = (_max_features / _total) ** (1.0 / 3.0)
        _vol3d = zoom(_vol3d, _factor, order=1)
    return _vol3d.flatten()"""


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

    header = f"""# Analysis: {algorithm} (mirrors pipelines/{'classification' if algorithm in ('svm','random_forest','logistic_regression','cnn') else 'clustering' if algorithm in ('kmeans','hierarchical') else 'dimensionality'}.py)
{_LOAD_FLAT_HELPER}
_dataset_files = {files_expr}
_groups = {groups!r}
_labels = {labels!r}
_params = {dict(params)!r}
_X = []
_y = []
for _i, _p in enumerate(_dataset_files):
    _X.append(_load_flatten_downsample(_p))
    if _labels and _i < len(_labels):
        _y.append(_labels[_i])
    elif _groups and len(_groups) == 2:
        _y.append(0 if _i < len(_dataset_files) // 2 else 1)
    else:
        _y.append(_i % 2)
_min_len = min(len(_x) for _x in _X)
_X = np.array([_x[:_min_len] for _x in _X])
_y = np.array(_y)
from sklearn.preprocessing import StandardScaler
_X_scaled = StandardScaler().fit_transform(_X)
_X_scaled = np.nan_to_num(_X_scaled, nan=0.0, posinf=0.0, neginf=0.0)"""

    if algorithm in ("svm", "random_forest", "logistic_regression"):
        body = f"""
from sklearn.model_selection import cross_val_predict, StratifiedKFold, cross_val_score
from sklearn.metrics import accuracy_score
_n_folds = int(_params.get("cross_validation", 5))
_min_class = min(np.bincount(_y))
_n_folds = max(2, min(_n_folds, len(_X), _min_class))
_cv = StratifiedKFold(n_splits=_n_folds, shuffle=True, random_state=42)
_algo = {algorithm!r}
if _algo == "svm":
    from sklearn.svm import SVC
    _clf = SVC(kernel=_params.get("kernel", "rbf"),
               C=float(_params.get("C", 1.0)), probability=True, random_state=42)
elif _algo == "random_forest":
    from sklearn.ensemble import RandomForestClassifier
    _clf = RandomForestClassifier(n_estimators=int(_params.get("n_estimators", 100)),
                                  max_depth=int(_params.get("max_depth", 10)),
                                  random_state=42, n_jobs=-1)
else:
    from sklearn.linear_model import LogisticRegression
    _clf = LogisticRegression(penalty=_params.get("penalty", "l2"),
                              C=float(_params.get("C", 1.0)),
                              max_iter=1000, random_state=42)
_y_pred = cross_val_predict(_clf, _X_scaled, _y, cv=_cv)
_clf.fit(_X_scaled, _y)
_acc = accuracy_score(_y, _y_pred)
try:
    _cv_scores = cross_val_score(_clf, _X_scaled, _y, cv=_cv, scoring="accuracy").tolist()
except Exception:
    _cv_scores = []
print('{algorithm} accuracy =', round(float(_acc), 4), '| cv mean =',
      round(float(np.mean(_cv_scores)), 4) if _cv_scores else None)
RESULTS['step{idx}'] = {{'accuracy': float(_acc), 'cvScores': _cv_scores}}"""
        return header + body

    if algorithm in ("kmeans", "hierarchical"):
        body = f"""
from sklearn.metrics import silhouette_score
_n_clusters = int(_params.get("n_clusters", 3))
_n_clusters = max(2, min(_n_clusters, len(_X) - 1))
_algo = {algorithm!r}
if _algo == "kmeans":
    from sklearn.cluster import KMeans
    _model = KMeans(n_clusters=_n_clusters, random_state=42, n_init=10)
    _lab = _model.fit_predict(_X_scaled)
else:
    from sklearn.cluster import AgglomerativeClustering
    _model = AgglomerativeClustering(n_clusters=_n_clusters,
                                     linkage=_params.get("linkage", "ward"))
    _lab = _model.fit_predict(_X_scaled)
_sil = silhouette_score(_X_scaled, _lab) if len(np.unique(_lab)) > 1 else 0
print('{algorithm}: {{}} clusters, silhouette = {{}}'.format(_n_clusters, round(float(_sil), 4)))
RESULTS['step{idx}'] = {{'silhouetteScore': float(_sil),
                         'clusterLabels': _lab.tolist()}}"""
        return header + body

    if algorithm in ("pca", "ica", "tsne"):
        body = f"""
_n_components = int(_params.get("n_components", 10))
_n_components = min(_n_components, min(_X_scaled.shape))
_algo = {algorithm!r}
if _algo == "pca":
    from sklearn.decomposition import PCA
    _model = PCA(n_components=_n_components, random_state=42)
    _red = _model.fit_transform(_X_scaled)
    _evr = _model.explained_variance_ratio_
    print('PCA explained variance =', round(float(sum(_evr)), 4))
    RESULTS['step{idx}'] = {{'explainedVarianceRatio': _evr.tolist(),
                             'reducedDimensions': _red.tolist()}}
elif _algo == "ica":
    from sklearn.decomposition import FastICA
    _model = FastICA(n_components=_n_components, random_state=42, max_iter=500)
    _red = _model.fit_transform(_X_scaled)
    print('ICA components =', _n_components)
    RESULTS['step{idx}'] = {{'reducedDimensions': _red.tolist()}}
else:
    from sklearn.manifold import TSNE
    _perp = min(int(_params.get("perplexity", 30)), max(1, len(_X) - 1))
    _model = TSNE(n_components=2, perplexity=_perp, random_state=42)
    _red = _model.fit_transform(_X_scaled)
    print('t-SNE perplexity =', _perp)
    RESULTS['step{idx}'] = {{'reducedDimensions': _red.tolist()}}"""
        return header + body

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
    "connectivity": _emit_connectivity,
    "analysis": _emit_analysis,
    "bold_extract": _emit_bold_extract,
    "export": _emit_export,
}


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

def _ui_narrative(a: Action) -> str:
    p = a.params or {}
    extra = ""
    if p:
        bits = ", ".join(f"{k}={v}" for k, v in p.items())
        extra = f" ({bits})"
    return f"→ {a.label}{extra}"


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
    out.append("---")
    out.append("")

    step_no = 0
    for a in session.actions:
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


def _code_cell(src: str) -> dict:
    return {
        "cell_type": "code",
        "execution_count": None,
        "metadata": {},
        "outputs": [],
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
    ]

    cells = [_md_cell("\n".join(title_md))]
    cells.append(_code_cell(_preamble(session, seen, paths)))

    step_no = 0
    for a in session.actions:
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
        cells.append(_code_cell(_emit_action_code(a, seen, step_no)))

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

    step_no = 0
    for a in session.actions:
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
        parts.append(_emit_action_code(a, seen, step_no))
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
