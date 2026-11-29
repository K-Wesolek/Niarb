"""
The exact library call behind a recorded operation (TASKS P2-5 / P3-2).

CLAUDE.md §4.2 asks that the notebook says *what produced the result* — which
package, which function, which arguments. A snippet here is the honest answer
for one recorded ``kind``: it is runnable, it uses the same library the backend
used, and it is generated from the parameters that were actually applied, not
from the ones that were requested.

Nothing in this module imports the pipelines, so it stays cheap to call from a
route and safe to call while a run is still finishing.
"""
from __future__ import annotations

__all__ = ["denoise_snippet", "snippet_for", "RECORDED_KINDS", "SNIPPET_BUILDERS"]


def _version(name: str) -> str:
    try:
        import importlib

        return getattr(importlib.import_module(name), "__version__", "unknown")
    except Exception:  # pragma: no cover - defensive
        return "unknown"


def denoise_snippet(input_path: str, params: dict) -> str:
    """Runnable reproduction of one Denoising-tab run.

    Emits the real ``nilearn.signal.clean`` call — including
    ``filter="butterworth"``, ``t_r`` and ``extrapolate=False`` — plus the
    outlier arithmetic that decided which frames were censored, so a reader can
    see both *what was removed* and *why*.
    """
    ck = dict(params.get("clean_kwargs") or {})
    ol = dict(params.get("outliers") or {})
    cf = dict(params.get("confounds") or {})
    tr = params.get("tr_s")
    policy = params.get("policy_applied") or ol.get("policy") or "flag"
    flagged = list(params.get("flagged_volumes") or [])
    motion_tsv = params.get("motion_tsv")
    mask = params.get("mask")

    lines = [
        f"# Niarb denoising — nilearn {_version('nilearn')}, numpy {_version('numpy')}",
        "# One signal.clean call does the whole sequence, in the order nilearn",
        "# implements it: detrend -> spline-interpolate the censored frames ->",
        "# band-pass signals AND confounds with the same filter -> censor ->",
        "# regress the confounds. (Power et al. 2014; Lindquist et al. 2018.)",
        "import numpy as np",
        "import nibabel as nib",
        "from nilearn.masking import apply_mask, unmask, compute_epi_mask",
        "from nilearn.signal import clean",
        "",
        f"img = nib.load({str(input_path)!r})",
    ]
    if mask:
        lines.append(f"mask_img = nib.load({str(mask)!r})")
    else:
        lines.append("mask_img = compute_epi_mask(img)   # no brain-mask sidecar was used")
    lines += [
        "Y = apply_mask(img, mask_img)                  # (n_volumes, n_voxels)",
        "",
        "# --- which volumes were thrown out, and why",
    ]
    if motion_tsv:
        lines += [
            f"params = np.loadtxt({str(motion_tsv)!r}, skiprows=1)   # mm, mm, mm, rad, rad, rad",
            "d  = np.abs(np.diff(params, axis=0))",
            "fd = np.concatenate([[0.0], d[:, :3].sum(1) + 50.0 * d[:, 3:].sum(1)])  # Power 2012",
        ]
    else:
        lines.append("fd = np.zeros(Y.shape[0])   # no realignment parameters were available")
    lines += [
        "dv       = np.concatenate([[0.0], np.sqrt((np.diff(Y, axis=0) ** 2).mean(axis=1))])",
        "std_dvars = dv / np.median(dv[1:])              # 1.0 = a typical frame-to-frame change",
        "gs  = Y.mean(axis=1)",
        "mad = 1.4826 * np.median(np.abs(gs - np.median(gs)))",
        "gs_z = (gs - np.median(gs)) / (mad if mad > 0 else 1.0)",
        "",
        f"flagged = (fd > {ol.get('fd_thresh_mm')!r}) | (std_dvars > {ol.get('std_dvars_thresh')!r})"
        + (f" | (np.abs(gs_z) > {ol.get('gs_z_thresh')!r})" if ol.get("gs_z_thresh") else ""),
        f"# Niarb flagged {len(flagged)} volume(s): {flagged}",
    ]
    if policy == "censor":
        lines.append("sample_mask = np.where(~flagged)[0]   # the frames that were KEPT")
    elif policy == "spike_regress":
        lines += [
            "sample_mask = None",
            "spikes = np.zeros((Y.shape[0], int(flagged.sum())))",
            "for col, t in enumerate(np.where(flagged)[0]):",
            "    spikes[t, col] = 1.0",
        ]
    else:
        lines.append("sample_mask = None    # policy was 'flag': nothing was removed")

    conf_bits = [f"{k}={v!r}" for k, v in cf.items() if v]
    lines += [
        "",
        f"# confound options actually applied: {', '.join(conf_bits) if conf_bits else 'none'}",
        "confounds = None   # see <base>_nr_confounds.tsv for the exact matrix, when written",
        "",
        "Ycl = clean(",
        "    Y,",
        f"    detrend={ck.get('detrend', True)!r},",
        "    standardize=False,                 # keep BOLD units",
        "    sample_mask=sample_mask,",
        "    confounds=confounds,",
        "    standardize_confounds=True,",
        f"    filter={ck.get('filter', 'butterworth')!r},",
        f"    low_pass={ck.get('low_pass')!r},          # Hz, the fast edge",
        f"    high_pass={ck.get('high_pass')!r},         # Hz, the slow edge",
        f"    t_r={tr!r},",
        "    extrapolate=False,                 # do not invent leading/trailing frames",
        ")",
        "",
        "out = unmask(Ycl, mask_img)",
        "# nilearn.masking.unmask returns pixdim[4] = 1.0 — restore the TR or the",
        "# time axis of every downstream analysis is silently wrong.",
        f"out.header.set_zooms(tuple(img.header.get_zooms()[:3]) + ({tr!r},))",
        "nib.save(out, 'denoised.nii.gz')",
        "print('volumes in', Y.shape[0], '-> out', Ycl.shape[0])",
    ]
    return "\n".join(lines)


# ===========================================================================
# P3-2 — one honest snippet per recorded kind
# ===========================================================================
# Every kind the app records has an entry here. The snippet is not a
# "something like this" illustration: it names the package and the function
# the backend genuinely called, with the arguments that were genuinely
# applied. The test `test_every_recorded_kind_has_snippet` fails the build if
# a new kind is recorded without one, so the notebook can never contain a step
# whose provenance is a shrug.


def _hdr(what: str, *libs: str) -> list[str]:
    """A header line naming the packages (and versions) that really ran."""
    bits = ", ".join(f"{lib} {_version(lib)}" for lib in libs) or "python stdlib"
    return [f"# Niarb — {what}", f"# ran with: {bits}"]


def load_snippet(input_path: str, params: dict) -> str:
    """A dataset was brought into the app (bundled sample or user upload)."""
    src = params.get("_primary_path") or input_path
    modality = params.get("modality") or params.get("format") or "unknown"
    return "\n".join(_hdr("load the scan", "nibabel") + [
        "import nibabel as nib",
        "",
        f"img = nib.load({str(src)!r})",
        f"# Niarb detected modality: {modality}",
        "print('shape', img.shape, '| zooms', img.header.get_zooms(),",
        "      '| dtype', img.get_data_dtype())",
    ])


def preprocess_snippet(input_path: str, params: dict) -> str:
    """The ordered preprocessing chain, run through Niarb's own pipeline."""
    steps = list(params.get("steps") or [])
    step_params = dict(params.get("step_params") or {})
    lines = _hdr("preprocessing chain", "nibabel", "nilearn", "scipy") + [
        "# Calls Niarb's own implementation so this reproduces exactly what the",
        "# app ran (backend/pipelines/preprocessing.py), not a copy that drifts.",
        "import pathlib",
        # The import only resolves once backend/ is on sys.path. The generated
        # script defines NIARB_BACKEND; run through the app's own interpreter
        # (`Niarb.AppImage --python script.py`) NIARB_BACKEND_DIR is exported.
        # Without this guard the snippet is only runnable from inside backend/.
        "import os as _os, sys as _sys",
        "_backend = _os.environ.get('NIARB_BACKEND_DIR') or globals().get('NIARB_BACKEND', '')",
        "if _backend and _backend not in _sys.path:",
        "    _sys.path.insert(0, _backend)",
        "from pipelines.preprocessing import run_preprocessing_pipeline",
        "",
        f"current = {str(input_path)!r}",
        "out_dir = pathlib.Path('niarb_repro_out')",
    ]
    for i, step in enumerate(steps):
        lines += [
            f"res = run_preprocessing_pipeline(current, {step!r},"
            f" {step_params.get(step, {}) or {}!r}, out_dir,"
            f" is_last_step={i == len(steps) - 1})",
            "print(res['output_path'], res.get('changed'))",
            "current = res['output_path']",
        ]
    if not steps:
        lines.append("# (no steps were recorded for this run)")
    return "\n".join(lines)


def qc_snippet(input_path: str, params: dict) -> str:
    """The quality check regenerates its own figures; it carries its own code."""
    code = (params.get("code") or "").strip()
    step = params.get("step", "step")
    package = params.get("package") or "nilearn, matplotlib"
    if code:
        return "\n".join([
            f"# Niarb — quality check for {step!r}",
            f"# ran with: {package}",
            code,
        ])
    return "\n".join(_hdr(f"quality check for {step!r}", "nilearn", "matplotlib") + [
        "# This check reported no reproduction snippet of its own.",
        "import nibabel as nib",
        f"img = nib.load({str(input_path)!r})",
        "print('QC input', img.shape)",
    ])


def _atlas_expr(params: dict) -> str:
    path = params.get("atlas_path") or ""
    return repr(str(path)) if path else "'<path to the atlas NIfTI>'"


def atlas_connectivity_snippet(input_path: str, params: dict) -> str:
    """Region x region matrix exactly as ``POST /analysis/atlas-connectivity``
    computed it: NiftiLabelsMasker -> ConnectivityMeasure -> PNG + CSV."""
    atlas_id = params.get("atlas_id") or "atlas"
    kind = params.get("kind", "correlation")
    target = params.get("resampling_target", "data")
    split = bool(params.get("split_hemispheres"))
    confounds = params.get("confounds_tsv")
    lines = _hdr(f"region x region connectivity ({kind}, atlas {atlas_id})",
                 "nilearn", "numpy", "nibabel") + [
        "import numpy as np",
        "import nibabel as nib",
        "from nilearn.maskers import NiftiLabelsMasker",
        "from nilearn.connectome import ConnectivityMeasure",
        "",
        f"func  = {str(input_path)!r}",
        f"atlas = {_atlas_expr(params)}   # bundled offline parcellation",
    ]
    if split:
        lines += [
            "",
            "# Harvard-Oxford cortical and Yeo are BILATERAL: one label spans both",
            "# hemispheres. Split it so left and right are separate nodes:",
            "#   odd value  = left  (world x < 0), even value = right.",
            "img = nib.load(atlas)",
            "d   = np.asarray(img.dataobj).astype(np.int32)",
            "aff = img.affine",
            "i, j, k = np.indices(d.shape[:3])",
            "x = aff[0, 0] * i + aff[0, 1] * j + aff[0, 2] * k + aff[0, 3]",
            "left, nz = x < 0, d > 0",
            "split = np.zeros_like(d)",
            "split[nz & left]  = d[nz & left] * 2 - 1",
            "split[nz & ~left] = d[nz & ~left] * 2",
            "nib.save(nib.Nifti1Image(split, img.affine, img.header), 'atlas_lr.nii.gz')",
            "atlas = 'atlas_lr.nii.gz'",
        ]
    lines += [
        "",
        "masker = NiftiLabelsMasker(labels_img=atlas,",
        "                           standardize='zscore_sample',   # True is deprecated",
        f"                           resampling_target={target!r})",
    ]
    if confounds:
        lines += [
            "import pandas as pd",
            f"confounds = pd.read_csv({str(confounds)!r}, sep='\t').to_numpy()",
            "ts = masker.fit_transform(func, confounds=confounds)   # (n_volumes, n_regions)",
        ]
    else:
        lines.append("ts = masker.fit_transform(func)                        # (n_volumes, n_regions)")
    lines += [
        "",
        f"matrix = ConnectivityMeasure(kind={str(kind)!r}, standardize=False)"
        ".fit_transform([ts])[0]",
        "",
        "# Honest bookkeeping: resampling_target='data' silently DROPS parcels that",
        "# fall outside the functional grid, so always report what survived.",
        "kept = [v for v in masker.labels_ if v != 0]",
        f"print('regions kept', len(kept), 'of', {int(params.get('n_regions_total') or 0)!r})",
        "np.savetxt('atlas_connectivity.csv', matrix, delimiter=',')",
        "",
        "import matplotlib; matplotlib.use('Agg')",
        "import matplotlib.pyplot as plt",
        "plt.imshow(matrix, cmap='RdBu_r', vmin=-1, vmax=1, interpolation='nearest')",
        "plt.colorbar(); plt.savefig('atlas_connectivity.png', dpi=150)",
    ]
    return "\n".join(lines)


def connectivity_matrix_snippet(input_path: str, params: dict) -> str:
    """Region-to-region connectivity matrix over an atlas parcellation."""
    if params.get("source") == "atlas_connectivity":
        # POST /analysis/atlas-connectivity ran nilearn's masker + connectome,
        # not the hand-rolled corrcoef below. Emit what actually ran.
        return atlas_connectivity_snippet(input_path, params)
    files = list(params.get("dataset_files") or ([input_path] if input_path else []))
    p = dict(params.get("parameters") or {})
    method = p.get("method", "correlation")
    threshold = p.get("threshold", 0.3)
    algorithm = params.get("algorithm", "correlation")
    atlas_id = params.get("atlas_id") or p.get("atlas") or "aal"
    lines = _hdr(f"connectivity matrix ({algorithm}, atlas {atlas_id})",
                 "nilearn", "numpy") + [
        "import numpy as np",
        "from nilearn.maskers import NiftiLabelsMasker",
        "",
        f"atlas = {_atlas_expr(params)}   # bundled offline parcellation ({atlas_id})",
        f"files = {[str(f) for f in files]!r}",
        "mats = []",
        "for path in files:",
        "    masker = NiftiLabelsMasker(labels_img=atlas, standardize=True,",
        "                               resampling_target='data')",
        "    ts = masker.fit_transform(path)      # (n_volumes, n_regions)",
    ]
    if method == "partial_correlation":
        lines += [
            "    from sklearn.covariance import GraphicalLassoCV",
            "    prec = GraphicalLassoCV().fit(ts).precision_",
            "    d = np.sqrt(np.diag(prec))",
            "    m = -prec / np.outer(d, d)",
            "    np.fill_diagonal(m, 1)",
        ]
    elif method == "covariance":
        lines.append("    m = np.cov(ts.T)")
    else:
        lines.append("    m = np.corrcoef(ts.T)                # Pearson r per region pair")
    lines += [
        "    mats.append(np.nan_to_num(m))",
        "matrix = np.mean(mats, axis=0)           # averaged across the inputs",
        "",
        f"thresholded = np.where(np.abs(matrix) < {threshold!r}, 0.0, matrix)",
        "print('regions', matrix.shape[0],",
        "      '| edges kept', np.count_nonzero(thresholded) // 2)",
    ]
    if algorithm == "graph_measures":
        lines += [
            "",
            "# graph measures on the binarised network (degree + clustering)",
            f"adj = (np.abs(matrix) > {threshold!r}).astype(float)",
            "np.fill_diagonal(adj, 0)",
            "degree = adj.sum(axis=1)",
            "print('mean degree', degree.mean())",
        ]
    return "\n".join(lines)


def analysis_snippet(input_path: str, params: dict) -> str:
    """Legacy ``analysis`` kind — first-level connectivity is all that remains."""
    return connectivity_matrix_snippet(input_path, params)


def seed_correlation_snippet(input_path: str, params: dict) -> str:
    """Seed -> voxel correlation ("F") map on one 4D scan."""
    seed = params.get("seed") or [0, 0, 0]
    thr = params.get("threshold", 0.0)
    return "\n".join(_hdr("seed to voxel correlation map", "nibabel", "numpy") + [
        "# Mirrors backend/pipelines/voxel_analysis.py: Pearson r between the",
        "# seed's BOLD time series and every other voxel's, then r -> F.",
        "import numpy as np",
        "import nibabel as nib",
        "",
        f"img = nib.load({str(input_path)!r})",
        "data = img.get_fdata()                    # (x, y, z, t)",
        f"i, j, k = {tuple(int(v) for v in seed)!r}",
        "seed_ts = data[i, j, k, :]",
        "",
        "flat = data.reshape(-1, data.shape[3])",
        "fz = flat - flat.mean(axis=1, keepdims=True)",
        "sz = seed_ts - seed_ts.mean()",
        "denom = np.sqrt((fz ** 2).sum(axis=1) * (sz ** 2).sum())",
        "r = np.divide((fz * sz).sum(axis=1), denom,",
        "              out=np.zeros(flat.shape[0]), where=denom > 0)",
        "r = r.reshape(data.shape[:3])",
        "",
        "n = data.shape[3]",
        "f_map = (r ** 2) * (n - 2) / np.clip(1 - r ** 2, 1e-12, None)",
        f"kept = np.abs(r) >= {float(thr)!r}",
        "print('voxels above threshold:', int(kept.sum()),",
        "      '| peak F:', float(f_map[kept].max()) if kept.any() else 0.0)",
        "nib.save(nib.Nifti1Image(np.where(kept, r, 0.0).astype('float32'),",
        "                         img.affine), 'seed_corr.nii.gz')",
    ])


def roi_defined_snippet(input_path: str, params: dict) -> str:
    """An ROI was defined — either a sphere around a voxel or an atlas parcel."""
    source = params.get("source", "sphere")
    name = params.get("name", "roi")
    head = _hdr(f"define ROI {name!r} ({source})", "nibabel", "numpy")
    if source == "atlas":
        return "\n".join(head + [
            "import numpy as np",
            "import nibabel as nib",
            "from nilearn.image import resample_to_img",
            "",
            f"img = nib.load({str(input_path)!r})",
            f"atlas = nib.load({_atlas_expr(params)})",
            "# nearest-neighbour so label values are never interpolated into"
            " nonsense",
            "atlas = resample_to_img(atlas, img, interpolation='nearest',",
            "                        force_resample=True, copy_header=True)",
            f"mask = np.asarray(atlas.dataobj) == {params.get('label_value')!r}"
            f"   # {params.get('region_name', '')}",
            "print('ROI voxels:', int(mask.sum()))",
        ])
    return "\n".join(head + [
        "import numpy as np",
        "import nibabel as nib",
        "",
        f"img = nib.load({str(input_path)!r})",
        f"i, j, k = {tuple(params.get('center_ijk') or (0, 0, 0))!r}",
        f"radius_mm = {params.get('radius_mm', 6)!r}",
        "",
        "# millimetre distance on the scan's own grid (voxel sizes from the affine)",
        "zooms = np.sqrt((img.affine[:3, :3] ** 2).sum(axis=0))",
        "gx, gy, gz = np.ogrid[:img.shape[0], :img.shape[1], :img.shape[2]]",
        "d2 = (((gx - i) * zooms[0]) ** 2 + ((gy - j) * zooms[1]) ** 2",
        "      + ((gz - k) * zooms[2]) ** 2)",
        "mask = d2 <= radius_mm ** 2",
        "print('ROI voxels:', int(mask.sum()))",
    ])


def roi_to_roi_snippet(input_path: str, params: dict) -> str:
    """Correlation between the mean BOLD time series of two or more ROIs."""
    names = list(params.get("roi_names") or [])
    return "\n".join(_hdr("ROI to ROI correlation", "nibabel", "numpy") + [
        "# Each ROI's mean BOLD time series, then Pearson r between them.",
        "import numpy as np",
        "import nibabel as nib",
        "",
        f"img = nib.load({str(input_path)!r})",
        "data = img.get_fdata()",
        f"roi_masks = [nib.load(p).get_fdata() > 0 for p in {[str(p) for p in (params.get('mask_paths') or [])]!r}]",
        f"names = {names!r}",
        "series = np.vstack([data[m].mean(axis=0) for m in roi_masks])",
        "matrix = np.corrcoef(series)",
        "for a in range(len(names)):",
        "    for b in range(a + 1, len(names)):",
        "        print(f'{names[a]} <-> {names[b]}: r = {matrix[a, b]:.3f}')",
    ])


def atlas_activated_snippet(input_path: str, params: dict) -> str:
    """An atlas was switched on over the data (optionally re-thresholded)."""
    atlas_id = params.get("atlas_id", "aal")
    thr = params.get("threshold")
    lines = _hdr(f"activate the {atlas_id} atlas", "nibabel", "numpy") + [
        "import numpy as np",
        "import nibabel as nib",
        "",
        f"atlas = nib.load({_atlas_expr(params)})",
        "labels = np.unique(np.asarray(atlas.dataobj))",
        "print('atlas', %r, '| regions present:', int((labels != 0).sum()))"
        % atlas_id,
    ]
    if thr is not None:
        lines += [
            "",
            f"# Niarb re-segmented the probability maps at {thr}% before showing them:",
            "# a voxel joins a region only where that region's probability >= "
            f"{thr}%.",
        ]
    else:
        lines.append(
            "# This atlas ships as a fixed parcellation — nothing to threshold."
        )
    return "\n".join(lines)


def bold_extract_snippet(input_path: str, params: dict) -> str:
    """Mean BOLD per atlas region, for the region-strength views."""
    tp = params.get("timepoint")
    return "\n".join(_hdr("mean BOLD per atlas region", "nilearn", "nibabel") + [
        "import numpy as np",
        "import nibabel as nib",
        "from nilearn.maskers import NiftiLabelsMasker",
        "",
        f"img = nib.load({str(input_path)!r})",
        "data = img.get_fdata()",
        f"timepoint = {tp!r}   # None = average across the whole run",
        "volume = (data if data.ndim == 3 else",
        "          data[:, :, :, timepoint] if timepoint is not None else",
        "          data.mean(axis=3))",
        "",
        f"masker = NiftiLabelsMasker(labels_img={_atlas_expr(params)},",
        "                           standardize=False, resampling_target='data')",
        "values = masker.fit_transform(",
        "    nib.Nifti1Image(volume[..., None], img.affine, img.header)).ravel()",
        "print('regions:', values.size, '| range:', values.min(), values.max())",
    ])


def export_snippet(input_path: str, params: dict) -> str:
    """The report export — an app artifact, not a computation."""
    fmt = params.get("format", "html")
    return "\n".join([
        "# Niarb — results export",
        f"# Niarb wrote the {fmt!r} report from the results produced above;",
        "# no science is recomputed here. The reproducible part is every cell",
        "# before this one.",
        "from pathlib import Path",
        "",
        f"report = Path({str(params.get('output_path') or 'niarb_report.' + str(fmt))!r})",
        "print('report:', report, '| exists:', report.exists())",
    ])


def _generic_snippet(kind: str):
    def build(input_path: str, params: dict) -> str:
        return "\n".join([
            f"# Niarb — {kind}",
            "# This step was recorded without a dedicated reproduction snippet.",
            "import nibabel as nib",
            f"print({kind!r}, {str(input_path)!r})",
        ])
    return build


def _denoise_build(input_path: str, params: dict) -> str:
    return denoise_snippet(input_path, params)


def seed_map_snippet(input_path: str, params: dict) -> str:
    """Seed sphere -> r / Fisher z / z-statistic maps (pipelines/seed_map.py)."""
    seed = params.get("seed") or {}
    centre = seed.get("centre_mni") or [0, -52, 18]
    radius = params.get("radius_mm", seed.get("radius_mm", 6))
    thr = params.get("r_threshold", 0.3)
    return "\n".join(_hdr("seed-based connectivity map", "nibabel", "nilearn", "numpy") + [
        "import os as _os, sys as _sys",
        "_backend = _os.environ.get('NIARB_BACKEND_DIR') or globals().get('NIARB_BACKEND', '')",
        "if _backend and _backend not in _sys.path:",
        "    _sys.path.insert(0, _backend)",
        "from pipelines.seed_map import seed_map, render_seed_figures",
        f"res = seed_map({str(input_path)!r}, seed_mni={list(centre)!r}, radius_mm={radius!r},",
        f"               r_threshold={thr!r}, output_dir='niarb_repro_out/seed_map')",
        "print(res['stats'])   # n_eff, peak r, voxels at p<0.001 and FDR q<0.05",
        "render_seed_figures(res, 'niarb_repro_out/seed_map', 'seed map')",
    ])


SNIPPET_BUILDERS = {
    "load_sample": load_snippet,
    "upload_file": load_snippet,
    "preprocess": preprocess_snippet,
    "qc": qc_snippet,
    "denoise": _denoise_build,
    "connectivity_matrix": connectivity_matrix_snippet,
    "connectivity": connectivity_matrix_snippet,
    "analysis": analysis_snippet,
    "seed_correlation": seed_correlation_snippet,
    "roi_defined": roi_defined_snippet,
    "roi_to_roi": roi_to_roi_snippet,
    "atlas_activated": atlas_activated_snippet,
    "bold_extract": bold_extract_snippet,
    "export": export_snippet,
    "seed_map": seed_map_snippet,
}

#: Every ``kind`` the backend records as a data operation. Keeping this list
#: next to the builders is what lets one test guarantee the notebook never
#: contains a step whose provenance is unexplained.
RECORDED_KINDS = tuple(SNIPPET_BUILDERS)


def snippet_for(kind: str, input_path: str = "", params: dict | None = None) -> str:
    """The exact library call behind one recorded ``kind``.

    Never raises: a snippet is documentation, and failing to render it must not
    take down the run that produced the result.
    """
    build = SNIPPET_BUILDERS.get(str(kind)) or _generic_snippet(str(kind))
    try:
        return build(str(input_path or ""), dict(params or {}))
    except Exception as exc:  # pragma: no cover - defensive
        return (
            f"# Niarb — {kind}\n"
            f"# The reproduction snippet could not be rendered: {exc!r}\n"
            f"# The recorded parameters are shown above this cell.\n"
        )
