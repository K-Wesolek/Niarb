"""
Brain-mask preview — "look before you strip".

Renders the mask brain extraction WOULD apply (same parameters, same code path
via ``steps_spatial.estimate_brain_mask``) over three orthogonal slices, with
the user's manual box drawn on top, so the user can widen, shrink or move the
box before anything is written to disk.
"""
from __future__ import annotations

import base64
import io

import numpy as np
import nibabel as nib


def _canonical(img):
    """RAS-oriented copy, so left is left and up is up in every panel."""
    return nib.as_closest_canonical(img)


def render_mask_preview(file_path: str, parameters: dict) -> dict:
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    from pipelines.steps_spatial import _parse_bounds, estimate_brain_mask

    img = nib.load(str(file_path))
    mask, method, mask_type = estimate_brain_mask(img, parameters)

    mask_img = nib.Nifti1Image(mask.astype(np.uint8), img.affine)
    ras = _canonical(img)
    ras_mask = np.asarray(_canonical(mask_img).dataobj).astype(bool)
    data = np.asarray(ras.dataobj, dtype=np.float32)
    if data.ndim == 4:
        data = data.mean(axis=3)

    bounds = _parse_bounds(parameters.get("bounds")) or (0.0, 1.0, 0.0, 1.0, 0.0, 1.0)
    nx, ny, nz = data.shape
    # Cut through the centre of the box (or of the mask when there is no box).
    if mask.any() and bounds == (0.0, 1.0, 0.0, 1.0, 0.0, 1.0):
        ci, cj, ck = [int(round(c)) for c in np.argwhere(ras_mask).mean(axis=0)]
    else:
        ci = int(round((bounds[0] + bounds[1]) / 2 * (nx - 1)))
        cj = int(round((bounds[2] + bounds[3]) / 2 * (ny - 1)))
        ck = int(round((bounds[4] + bounds[5]) / 2 * (nz - 1)))

    positive = data[data > 0]
    vmax = float(np.percentile(positive, 99)) if positive.size else float(data.max() or 1)

    zooms = ras.header.get_zooms()[:3]
    panels = [
        ("Sagittal", data[ci, :, :].T, ras_mask[ci, :, :].T, (bounds[2], bounds[3], bounds[4], bounds[5]),
         (ny, nz), zooms[2] / zooms[1]),
        ("Coronal", data[:, cj, :].T, ras_mask[:, cj, :].T, (bounds[0], bounds[1], bounds[4], bounds[5]),
         (nx, nz), zooms[2] / zooms[0]),
        ("Axial", data[:, :, ck].T, ras_mask[:, :, ck].T, (bounds[0], bounds[1], bounds[2], bounds[3]),
         (nx, ny), zooms[1] / zooms[0]),
    ]

    dpi = 110
    fig, axes = plt.subplots(1, 3, figsize=(10.5, 3.8), facecolor="#0b0d12", dpi=dpi)
    for ax, (title, sl, ml, box, (w, h), aspect) in zip(axes, panels):
        ax.imshow(sl, cmap="gray", origin="lower", vmin=0, vmax=vmax, aspect=aspect,
                  interpolation="nearest")
        overlay = np.zeros((*ml.shape, 4), dtype=np.float32)
        overlay[ml] = (1.0, 0.25, 0.25, 0.35)
        ax.imshow(overlay, origin="lower", aspect=aspect, interpolation="nearest")
        if ml.any():
            ax.contour(ml.astype(float), levels=[0.5], colors=["#ff4d4d"], linewidths=1.0)
        x0, x1, y0, y1 = box
        ax.plot(
            [x0 * (w - 1), x1 * (w - 1), x1 * (w - 1), x0 * (w - 1), x0 * (w - 1)],
            [y0 * (h - 1), y0 * (h - 1), y1 * (h - 1), y1 * (h - 1), y0 * (h - 1)],
            color="#4dd2ff", linewidth=1.2, linestyle="--",
        )
        ax.set_title(title, color="#e6e8ee", fontsize=10)
        ax.axis("off")
    fig.tight_layout()
    # Where each panel's image sits in the PNG, so the user can draw the box
    # with the mouse: fractions of the PNG (origin top-left), the slice size
    # in voxels, and which two of the six bounds each panel's axes control.
    fig.canvas.draw()
    W, H = fig.canvas.get_width_height()
    axes_bounds = {"Sagittal": ([2, 3], [4, 5]), "Coronal": ([0, 1], [4, 5]), "Axial": ([0, 1], [2, 3])}
    layout = []
    for ax, (title, sl, _ml, _box, (w, h), _aspect) in zip(axes, panels):
        bb = ax.get_window_extent()
        hb, vb = axes_bounds[title]
        layout.append({
            "name": title,
            "box": [float(bb.x0 / W), float(1.0 - bb.y1 / H), float(bb.x1 / W), float(1.0 - bb.y0 / H)],
            "size": [int(w), int(h)],
            "h_bounds": hb, "v_bounds": vb,
        })
    buf = io.BytesIO()
    fig.savefig(buf, format="png", dpi=dpi, facecolor=fig.get_facecolor())
    plt.close(fig)

    zooms_orig = [float(z) if z > 0 else 1.0 for z in img.header.get_zooms()[:3]]
    voxel_ml = float(np.prod(zooms_orig)) / 1000.0
    return {
        "png": "data:image/png;base64," + base64.b64encode(buf.getvalue()).decode("ascii"),
        "brain_fraction": round(float(mask.mean()), 4),
        "brain_volume_ml": round(float(mask.sum()) * voxel_ml, 1),
        "mask_voxels": int(mask.sum()),
        "mask_estimator": method,
        "mask_type": mask_type,
        "shape": [int(v) for v in img.shape],
        "panels": layout,
        "bounds": [float(b) for b in bounds],
    }
