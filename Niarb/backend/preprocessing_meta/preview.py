"""
Before/after preview rendering (WP3 STEP 4).

Renders a representative mid-axial slice of the *input* and the *output* of
a single executed preprocessing step as small base64 PNGs so the frontend
can show a left/right comparison. Plus a step-relevant ``metrics_delta``.

Fully offline: matplotlib Agg backend only, reuses the dark theme from
``pipelines.plotting``. Never raises into the caller — on any failure it
returns ``None`` so preview generation can never break a real run.
"""
from __future__ import annotations

import base64
import io
import logging

import numpy as np
import nibabel as nib

logger = logging.getLogger("neurovis.preprocessing_meta.preview")

# Cap the rendered image so the JSON payload stays small.
_MAX_PX = 256
_FIG_DPI = 72


def _representative_slice(data: np.ndarray) -> tuple[np.ndarray, int, int]:
    """Return (2D slice, slice_axis, slice_index).

    For 4D data we take the mean over time (consistent, robust) then the
    mid-axial (z) slice; for 3D the mid-axial slice directly. Axis 2 (z)
    is used as the slice axis throughout for consistency.
    """
    if data.ndim == 4:
        vol = data.mean(axis=3)
    else:
        vol = data
    if vol.ndim != 3:
        # Degenerate (2D / 1D) — squeeze to something plottable.
        vol = np.atleast_2d(np.squeeze(vol))
        return vol, 0, 0
    z = vol.shape[2] // 2
    return vol[:, :, z], 2, int(z)


def _slice_to_png_b64(sl: np.ndarray) -> str:
    """Render a 2D slice to a small dark-themed base64 PNG (no axes)."""
    # Import here so importing this module never forces matplotlib.
    from pipelines.plotting import _setup_matplotlib, BG_COLOR

    plt = _setup_matplotlib()

    arr = np.asarray(sl, dtype=np.float64)
    # Robust intensity windowing to keep contrast sane across steps.
    finite = arr[np.isfinite(arr)]
    if finite.size and finite.max() > finite.min():
        lo = np.percentile(finite, 1.0)
        hi = np.percentile(finite, 99.0)
        if hi <= lo:
            lo, hi = float(finite.min()), float(finite.max())
    else:
        lo, hi = 0.0, 1.0

    # Orient like radiological convention (rot90) for a natural view.
    disp = np.rot90(arr)
    h, w = disp.shape
    longest = max(h, w, 1)
    scale = min(1.0, _MAX_PX / longest)
    fig_w = max(1.0, (w * scale) / _FIG_DPI)
    fig_h = max(1.0, (h * scale) / _FIG_DPI)

    fig = plt.figure(figsize=(fig_w, fig_h), dpi=_FIG_DPI)
    fig.patch.set_facecolor(BG_COLOR)
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set_facecolor(BG_COLOR)
    ax.imshow(disp, cmap="gray", vmin=lo, vmax=hi, aspect="equal",
              interpolation="nearest")
    ax.axis("off")

    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=_FIG_DPI, facecolor=BG_COLOR,
                bbox_inches="tight", pad_inches=0)
    plt.close(fig)
    buf.seek(0)
    return "data:image/png;base64," + base64.b64encode(buf.read()).decode("ascii")


def _metrics_delta(step_id: str, before: np.ndarray, after: np.ndarray) -> dict:
    """Compute a small, step-relevant before/after metric summary.

    Native python floats only (JSON-safe; no np.float32 leakage)."""
    def _stats(a: np.ndarray) -> dict:
        f = a[np.isfinite(a)]
        if f.size == 0:
            return {"min": 0.0, "max": 0.0, "mean": 0.0, "std": 0.0}
        return {
            "min": float(np.min(f)),
            "max": float(np.max(f)),
            "mean": float(np.mean(f)),
            "std": float(np.std(f)),
        }

    delta: dict = {}
    try:
        if step_id == "spatial_smoothing":
            delta["intensity_std_before"] = float(np.nanstd(before))
            delta["intensity_std_after"] = float(np.nanstd(after))
            delta["std_reduction_pct"] = (
                float((1 - np.nanstd(after) / np.nanstd(before)) * 100)
                if np.nanstd(before) > 0 else 0.0
            )
        elif step_id == "skull_stripping":
            def _brain_pct(a: np.ndarray) -> float:
                v = a[..., 0] if a.ndim == 4 else a
                pos = v[v > 0]
                if pos.size == 0:
                    return 0.0
                thr = np.percentile(pos, 10)
                return float((v > thr).sum() / v.size * 100)
            delta["brain_voxels_pct_before"] = _brain_pct(before)
            delta["brain_voxels_pct_after"] = _brain_pct(after)
        elif step_id == "motion_correction":
            # Mean frame-to-frame absolute change (proxy for residual motion).
            def _mean_disp(a: np.ndarray) -> float:
                if a.ndim != 4 or a.shape[3] < 2:
                    return 0.0
                return float(np.mean(np.abs(np.diff(a, axis=3))))
            delta["mean_frame_diff_before"] = _mean_disp(before)
            delta["mean_frame_diff_after"] = _mean_disp(after)
        elif step_id == "temporal_filtering":
            def _temporal_std(a: np.ndarray) -> float:
                if a.ndim != 4:
                    return 0.0
                return float(np.mean(np.nanstd(a, axis=3)))
            delta["temporal_std_before"] = _temporal_std(before)
            delta["temporal_std_after"] = _temporal_std(after)
        # Always include a generic fallback summary too.
        delta["before"] = _stats(before)
        delta["after"] = _stats(after)
    except Exception as e:  # pragma: no cover - defensive
        logger.warning("metrics_delta failed for %s: %s", step_id, e)
        delta = {"before": _stats(before), "after": _stats(after)}
    return delta


def make_before_after(input_path: str, output_path: str, step_id: str):
    """Render before/after preview for one executed step.

    Returns::

        {
          "before_png": "data:image/png;base64,...",
          "after_png":  "data:image/png;base64,...",
          "slice_axis": int,
          "slice_index": int,
          "metrics_delta": {...}
        }

    or ``None`` on any failure (preview is best-effort and must never break
    a real run).
    """
    try:
        before = nib.load(str(input_path)).get_fdata()
        after = nib.load(str(output_path)).get_fdata()
    except Exception as e:
        logger.warning("make_before_after: could not load images: %s", e)
        return None

    try:
        b_slice, axis, idx = _representative_slice(before)
        a_slice, _, _ = _representative_slice(after)
        before_png = _slice_to_png_b64(b_slice)
        after_png = _slice_to_png_b64(a_slice)
        metrics = _metrics_delta(step_id, before, after)
    except Exception as e:
        logger.warning("make_before_after: render failed for %s: %s",
                        step_id, e)
        return None

    return {
        "before_png": before_png,
        "after_png": after_png,
        "slice_axis": int(axis),
        "slice_index": int(idx),
        "metrics_delta": metrics,
    }
