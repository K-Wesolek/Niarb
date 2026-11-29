"""
Input/output inspection images for the wizard's Result section.

Every image of one step is rendered on ONE display grid with ONE set of cuts,
so the frames line up pixel for pixel: flicking between them is then a real
alignment check ("switching quickly between two overlaid images … reveals
whether the same structures occupy the same places", Nieto-Castanon 2025).

Returned images (PNG paths), any of which may be missing:
  before     the step's input
  after      the step's output
  reference  what the output should line up with (T1 for coregistration,
             MNI152 for normalisation)
  outline    the output with the reference's edges, the mask contour, or the
             tissue classes drawn on top
"""
from __future__ import annotations

import logging
from pathlib import Path

import numpy as np
import nibabel as nib
from scipy import ndimage

logger = logging.getLogger("neurovis.workflow.compare")

__all__ = ["render_compare"]

BG = "#0b0d12"


def _mean3(img, summary: str = "mean") -> nib.Nifti1Image:
    """One 3D picture of a (possibly 4D) image.

    ``summary="tsd"`` is the temporal standard deviation — the noise map. It
    is what changes when a run is realigned or denoised (the mean barely moves),
    so those steps show it instead of the mean.
    """
    d = np.asarray(img.dataobj, dtype=np.float32)
    if d.ndim == 4:
        d = d.std(axis=3) if summary == "tsd" else d.mean(axis=3)
    return nib.Nifti1Image(d, img.affine)


def _on_grid(img, grid_img, order=1, summary: str = "mean") -> np.ndarray:
    """``img`` sampled on ``grid_img``'s voxels through world coordinates."""
    from pipelines.register import resample_to_grid

    src = _mean3(img, summary)
    return resample_to_grid(np.asarray(src.dataobj, dtype=np.float32), src.affine,
                            grid_img.shape[:3], grid_img.affine, order=order)


def _canonical_grid(img):
    c = nib.as_closest_canonical(_mean3(img))
    return nib.Nifti1Image(np.asarray(c.dataobj, dtype=np.float32), c.affine)


def _window(vol: np.ndarray):
    pos = vol[np.isfinite(vol) & (vol > 0)]
    if pos.size < 10:
        pos = vol[np.isfinite(vol)]
    if pos.size == 0:
        return 0.0, 1.0
    lo, hi = np.percentile(pos, [1, 99.5])
    return float(lo), float(hi if hi > lo else lo + 1)


def _cuts(vol: np.ndarray, zooms=(1.0, 1.0, 1.0)):
    m = vol > (np.percentile(vol[vol > 0], 30) if (vol > 0).any() else 0)
    if not m.any():
        return [s // 2 for s in vol.shape]
    cuts = [int(round(c)) for c in ndimage.center_of_mass(m)]
    # A full-head scan (> 180 mm top to bottom) includes the neck, which drags
    # the centre of mass down to the eyes. The brain fills the upper part of
    # the head, so cut there instead (canonical RAS grid: z = superior).
    zs = np.where(m.any(axis=(0, 1)))[0]
    if zs.size and (zs[-1] - zs[0]) * float(zooms[2]) > 180:
        cuts[2] = int(zs[0] + 0.62 * (zs[-1] - zs[0]))
        ys = np.where(m[:, :, cuts[2]].any(axis=0))[0]
        if ys.size:
            cuts[1] = int((ys[0] + ys[-1]) / 2)
    return cuts


def _render(path: Path, vol, zooms, cuts, window, *, contour=None, edges=None,
            labels=None, title=""):
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt
    from matplotlib.colors import ListedColormap

    i, j, k = cuts
    sl = [
        (vol[i, :, :].T, zooms[2] / zooms[1], (slice(None), i)),
        (vol[:, j, :].T, zooms[2] / zooms[0], (j,)),
        (vol[:, :, k].T, zooms[1] / zooms[0], (k,)),
    ]
    extra = []
    for arr in (contour, edges, labels):
        if arr is None:
            extra.append(None)
            continue
        extra.append([arr[i, :, :].T, arr[:, j, :].T, arr[:, :, k].T])

    fig, axes = plt.subplots(1, 3, figsize=(10.5, 3.7), facecolor=BG)
    lo, hi = window
    seg_cmap = ListedColormap([(0, 0, 0, 0), (0.25, 0.55, 1.0, 0.55),
                               (0.95, 0.35, 0.35, 0.55), (0.35, 0.9, 0.45, 0.55)])
    for n, (ax, (img2d, aspect, _)) in enumerate(zip(axes, sl)):
        ax.imshow(img2d, cmap="gray", origin="lower", vmin=lo, vmax=hi, aspect=aspect,
                  interpolation="nearest")
        if extra[2] is not None:
            ax.imshow(extra[2][n], cmap=seg_cmap, vmin=0, vmax=3, origin="lower",
                      aspect=aspect, interpolation="nearest")
        if extra[0] is not None and extra[0][n].any():
            ax.contour(extra[0][n].astype(float), levels=[0.5], colors=["#ff4d4d"],
                       linewidths=1.0, origin="lower")
        if extra[1] is not None and extra[1][n].any():
            ax.contour(extra[1][n].astype(float), levels=[0.5], colors=["#22d3ee"],
                       linewidths=0.8, origin="lower")
        ax.set_facecolor(BG)
        ax.axis("off")
    fig.subplots_adjust(left=0.01, right=0.99, top=0.99, bottom=0.01, wspace=0.02)
    fig.savefig(str(path), dpi=100, facecolor=BG)
    plt.close(fig)
    return str(path)


def _edges(vol: np.ndarray) -> np.ndarray:
    """Tissue edges of a reference image (brain outline + ventricles/WM border)."""
    pos = vol[vol > 0]
    if pos.size == 0:
        return np.zeros(vol.shape, dtype=bool)
    sm = ndimage.gaussian_filter(vol, 1.0)
    brain = sm > np.percentile(pos, 5)
    wm = sm > np.percentile(pos, 65)
    out = brain ^ ndimage.binary_erosion(brain)
    out |= wm ^ ndimage.binary_erosion(wm)
    return out


def render_compare(step_id: str, before: str | None, after: str | None, out_dir, *,
                   reference: str | None = None, mask: str | None = None,
                   labels: str | None = None, summary: str = "mean") -> dict:
    """Render the Result images for one wizard step. Never raises.

    ``summary`` picks the 3D picture of a 4D run: ``mean`` or ``tsd``
    (temporal standard deviation, shown with ONE window for before and after so
    less noise is visibly darker).
    """
    out_dir = Path(out_dir)
    out_dir.mkdir(parents=True, exist_ok=True)
    res: dict = {}
    try:
        if not after or not Path(after).exists():
            return res
        after_img = nib.load(str(after))
        grid_src = nib.load(str(reference)) if reference and Path(reference).exists() else after_img
        if labels:
            grid_src = nib.load(str(before)) if before else after_img
        grid = _canonical_grid(grid_src)
        zooms = [float(z) for z in grid.header.get_zooms()[:3]]

        a = _on_grid(after_img, grid, order=0 if labels else 1, summary=summary)
        b = (_on_grid(nib.load(str(before)), grid, summary=summary)
             if before and Path(before).exists() else None)
        res["summary"] = summary
        ref = _on_grid(nib.load(str(reference)), grid) if reference and Path(reference).exists() else None
        base_for_cuts = ref if ref is not None else (b if (labels and b is not None) else a)
        cuts = _cuts(base_for_cuts, zooms)
        res["cuts_voxel"] = cuts

        if labels and b is not None:
            win = _window(b)
            res["before"] = _render(out_dir / "before.png", b, zooms, cuts, win)
            res["after"] = _render(out_dir / "after.png", b, zooms, cuts, win,
                                   labels=np.round(a).astype(int))
            res["outline"] = res["after"]
            return res

        # Same-contrast steps share the input's window: a brightness change is
        # then visible as a brightness change, not hidden by re-windowing.
        win_b = _window(b) if b is not None else _window(a)
        same_contrast = step_id not in ("normalization", "coregistration")
        win_a = win_b if (same_contrast and b is not None) else _window(a)
        if b is not None:
            res["before"] = _render(out_dir / "before.png", b, zooms, cuts, win_b)
        res["after"] = _render(out_dir / "after.png", a, zooms, cuts, win_a)
        if ref is not None:
            res["reference"] = _render(out_dir / "reference.png", ref, zooms, cuts, _window(ref))
            res["outline"] = _render(out_dir / "outline.png", a, zooms, cuts, win_a,
                                     edges=_edges(ref))
        elif mask and Path(mask).exists() and b is not None:
            m = _on_grid(nib.load(str(mask)), grid, order=0) > 0.5
            res["outline"] = _render(out_dir / "outline.png", b, zooms, cuts, win_b, contour=m)
    except Exception as exc:  # pragma: no cover - a picture must never break a run
        logger.warning("compare render failed for %s: %s", step_id, exc, exc_info=True)
        res["error"] = str(exc)
    return res
