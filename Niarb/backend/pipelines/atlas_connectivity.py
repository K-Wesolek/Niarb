"""Region x region functional connectivity over an atlas parcellation.

One 4D scan, one bundled atlas, one honest matrix. Every parcel that the
resampling drops is named in ``dropped_regions`` rather than quietly shrinking
the matrix -- ``NiftiLabelsMasker(resampling_target="data")`` silently discards
parcels that fall outside the functional grid, and a student who is not told
that will read a 5x5 matrix as if it were the 7x7 they asked for.

Bilateral atlases (Harvard-Oxford cortical, Yeo) put one label on both
hemispheres, so a "region" time series averages left and right together.
``split_hemispheres`` rebuilds the label image with odd values on the left and
even on the right so the two sides are separate nodes.
"""
from __future__ import annotations

import csv
import logging
from pathlib import Path

import numpy as np

logger = logging.getLogger("neurovis")

#: Connectivity kinds nilearn's ``ConnectivityMeasure`` accepts for a single
#: subject. ``tangent`` is deliberately absent: it estimates a group mean first
#: and raises on a one-subject list, so offering it would be a dead button.
SUPPORTED_KINDS = ("correlation", "partial correlation", "covariance", "precision")

#: Kinds nilearn knows but Niarb refuses, with the reason the user gets.
REJECTED_KINDS = {
    "tangent": (
        "The 'tangent' connectivity kind describes how one subject differs from "
        "a group average, so it needs several subjects' time series at once. "
        "Niarb runs one scan at a time here — use correlation, partial "
        "correlation, covariance or precision."
    ),
}


class AtlasConnectivityError(ValueError):
    """A request that cannot be honoured, with a plain-language reason."""


def split_label_image_by_hemisphere(atlas_path: str, out_path: str | Path) -> Path:
    """Write an L/R-split copy of a label volume.

    Left-hemisphere voxels (world x < 0) take ``2*v - 1`` (odd), right-hemisphere
    voxels take ``2*v`` (even), so ``Visual`` (1) becomes ``Visual (L)`` = 1 and
    ``Visual (R)`` = 2. The geometry is untouched -- only the values change.
    """
    import nibabel as nib

    img = nib.load(str(atlas_path))
    data = np.asarray(img.dataobj).astype(np.int32)
    aff = img.affine
    i, j, k = np.indices(data.shape[:3])
    world_x = aff[0, 0] * i + aff[0, 1] * j + aff[0, 2] * k + aff[0, 3]
    left = world_x < 0
    nonzero = data > 0

    out = np.zeros_like(data)
    out[nonzero & left] = data[nonzero & left] * 2 - 1
    out[nonzero & ~left] = data[nonzero & ~left] * 2

    out_path = Path(out_path)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    nib.save(nib.Nifti1Image(out, img.affine, img.header), str(out_path))
    return out_path


def split_label_names(labels: list[dict]) -> list[dict]:
    """The label list that matches :func:`split_label_image_by_hemisphere`."""
    out: list[dict] = []
    for lab in sorted(labels, key=lambda d: int(d["index"])):
        v = int(lab["index"])
        if v <= 0:
            continue
        colour = list(lab.get("color") or [255, 255, 255])
        out.append({"index": v * 2 - 1, "name": f"{lab['name']} (L)", "color": colour})
        out.append({"index": v * 2, "name": f"{lab['name']} (R)", "color": colour})
    return out


def _region_centroids(atlas_path: str, values: list[int]) -> dict[str, list[float]]:
    """MNI-mm centre of mass of each parcel, in the atlas's own grid."""
    import nibabel as nib

    img = nib.load(str(atlas_path))
    data = np.asarray(img.dataobj)
    aff = img.affine
    out: dict[str, list[float]] = {}
    for v in values:
        idx = np.argwhere(data == v)
        if idx.size == 0:
            continue
        mean_ijk = idx.mean(axis=0)
        world = aff[:3, :3] @ mean_ijk + aff[:3, 3]
        out[str(int(v))] = [round(float(c), 1) for c in world]
    return out


def plot_matrix_png(matrix: np.ndarray, names: list[str], out_path: Path,
                    title: str) -> Path:
    """Save the matrix as a PNG in the app's plot style (plain imshow)."""
    import matplotlib
    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    from pipelines.plotting import BG_COLOR, FACE_COLOR, GRID_COLOR, TEXT_COLOR

    n = matrix.shape[0]
    size = max(5.0, min(14.0, 2.6 + 0.28 * n))
    fig, ax = plt.subplots(figsize=(size, size * 0.92), facecolor=BG_COLOR)
    ax.set_facecolor(FACE_COLOR)
    vmax = float(np.nanmax(np.abs(matrix))) if matrix.size else 1.0
    lim = 1.0 if vmax <= 1.0 else vmax
    im = ax.imshow(matrix, cmap="RdBu_r", vmin=-lim, vmax=lim, interpolation="nearest")

    fontsize = 8 if n <= 20 else (6 if n <= 40 else 4.5)
    ax.set_xticks(range(n))
    ax.set_yticks(range(n))
    ax.set_xticklabels(names, fontsize=fontsize, rotation=90, color=TEXT_COLOR)
    ax.set_yticklabels(names, fontsize=fontsize, color=TEXT_COLOR)
    ax.tick_params(length=0)
    for spine in ax.spines.values():
        spine.set_color(GRID_COLOR)
    ax.set_title(title, fontsize=12, fontweight="bold", color=TEXT_COLOR, pad=12)

    cbar = fig.colorbar(im, ax=ax, shrink=0.75)
    cbar.ax.tick_params(colors=TEXT_COLOR, labelsize=8)
    cbar.outline.set_edgecolor(GRID_COLOR)

    out_path.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(str(out_path), format="png", dpi=150, bbox_inches="tight",
                facecolor=BG_COLOR, edgecolor="none")
    plt.close(fig)
    return out_path


def write_matrix_csv(matrix: np.ndarray, names: list[str], out_path: Path) -> Path:
    """The same numbers as a spreadsheet, with a header row and an index column."""
    out_path.parent.mkdir(parents=True, exist_ok=True)
    with open(out_path, "w", newline="", encoding="utf-8") as fh:
        writer = csv.writer(fh)
        writer.writerow(["region", *names])
        for name, row in zip(names, matrix):
            writer.writerow([name, *[f"{float(v):.6f}" for v in row]])
    return out_path


def atlas_connectivity(
    *,
    file_path: str,
    atlas_path: str,
    atlas_labels: list[dict],
    atlas_id: str = "",
    kind: str = "correlation",
    split_hemispheres: bool = False,
    resampling_target: str = "data",
    confounds_tsv: str | None = None,
    work_dir: str | Path | None = None,
) -> dict:
    """Correlate every atlas region's mean BOLD time series with every other.

    Returns the full matrix plus the honest bookkeeping: how many parcels the
    atlas has, how many survived on this scan's grid, and which ones did not.
    """
    import nibabel as nib
    from nilearn.connectome import ConnectivityMeasure
    from nilearn.maskers import NiftiLabelsMasker

    kind = str(kind or "correlation").strip().lower().replace("_", " ")
    if kind in REJECTED_KINDS:
        raise AtlasConnectivityError(REJECTED_KINDS[kind])
    if kind not in SUPPORTED_KINDS:
        raise AtlasConnectivityError(
            f"Unknown connectivity kind {kind!r}. Niarb supports: "
            + ", ".join(SUPPORTED_KINDS) + "."
        )
    if resampling_target not in ("data", "labels"):
        raise AtlasConnectivityError(
            "resampling_target must be 'data' (fast — the atlas is resampled onto "
            "your scan) or 'labels' (slower — your scan is resampled onto the atlas)."
        )

    func = nib.load(str(file_path))
    if len(func.shape) < 4 or func.shape[3] < 3:
        raise AtlasConnectivityError(
            "A connectivity matrix needs a 4D time series. This file has shape "
            f"{tuple(func.shape)}, so there is no signal over time to correlate."
        )
    n_timepoints = int(func.shape[3])

    work_dir = Path(work_dir) if work_dir else Path(atlas_path).parent
    labels_path = str(atlas_path)
    labels = [lab for lab in atlas_labels if int(lab.get("index", 0)) > 0]
    if split_hemispheres:
        split_path = Path(work_dir) / f"{atlas_id or 'atlas'}_lr_split.nii.gz"
        labels_path = str(split_label_image_by_hemisphere(atlas_path, split_path))
        labels = split_label_names(labels)

    labels = sorted(labels, key=lambda d: int(d["index"]))
    values = [int(lab["index"]) for lab in labels]
    name_of = {int(lab["index"]): str(lab["name"]) for lab in labels}
    n_regions_total = len(values)
    if n_regions_total < 2:
        raise AtlasConnectivityError(
            f"The {atlas_id or 'chosen'} atlas has fewer than two labelled regions, "
            "so there is nothing to correlate."
        )

    # NiftiLabelsMasker maps its ``labels`` argument positionally onto the
    # sorted label VALUES it finds, with background first.
    masker = NiftiLabelsMasker(
        labels_img=labels_path,
        labels=["Background", *[name_of[v] for v in values]],
        standardize="zscore_sample",
        resampling_target=resampling_target,
        verbose=0,
    )

    confounds = None
    if confounds_tsv:
        import pandas as pd
        confounds = pd.read_csv(confounds_tsv, sep="\t").to_numpy()

    ts = masker.fit_transform(str(file_path), confounds=confounds)
    if ts.ndim != 2 or ts.shape[1] < 2:
        raise AtlasConnectivityError(
            "After lining the atlas up with this scan, fewer than two regions "
            "still had voxels, so no matrix can be built. Try "
            "resampling_target='labels', or an atlas with larger parcels."
        )

    kept_values = [int(v) for v in getattr(masker, "labels_", []) if int(v) != 0]
    if len(kept_values) != ts.shape[1]:
        # Fall back on the masker's own column naming rather than guessing.
        kept_values = values[: ts.shape[1]]
    kept_names = [name_of.get(v, f"region {v}") for v in kept_values]
    kept_set = set(kept_values)

    # Two different things can remove a region, and telling a student they are
    # the same thing is a lie: a probabilistic atlas thresholded high simply
    # has no voxels for some regions BEFORE any resampling, while others are
    # lost when the parcels are put on the functional grid.
    present_in_atlas = {
        int(v) for v in np.unique(np.asarray(nib.load(labels_path).dataobj)) if int(v) > 0
    }
    absent_in_atlas = [name_of[v] for v in values
                       if v not in present_in_atlas and v not in kept_set]
    lost_in_resampling = [name_of[v] for v in values
                          if v in present_in_atlas and v not in kept_set]
    dropped = [name_of[v] for v in values if v not in kept_set]

    measure = ConnectivityMeasure(kind=kind, standardize=False)
    matrix = np.asarray(measure.fit_transform([ts])[0], dtype=float)
    matrix = np.nan_to_num(matrix, nan=0.0, posinf=0.0, neginf=0.0)
    if kind == "correlation":
        np.fill_diagonal(matrix, 1.0)

    centroids = _region_centroids(labels_path, kept_values)

    return {
        "atlas_id": atlas_id,
        "kind": kind,
        "labels": kept_names,
        "label_values": kept_values,
        "matrix": [[round(float(v), 6) for v in row] for row in matrix],
        "n_regions_total": n_regions_total,
        "n_regions_retained": len(kept_names),
        "dropped_regions": dropped,
        "regions_absent_from_atlas": absent_in_atlas,
        "regions_lost_in_resampling": lost_in_resampling,
        "n_timepoints": n_timepoints,
        "split_hemispheres": bool(split_hemispheres),
        "resampling_target": resampling_target,
        "centroids": centroids,
        "labels_img_path": labels_path,
        "_matrix_array": matrix,
    }


def honesty_note(result: dict) -> str:
    """One or two sentences the UI and the notebook both show. Never optimistic,
    and never blurring the two different reasons a region can be missing."""
    total = result["n_regions_total"]
    kept = result["n_regions_retained"]
    if kept == total:
        return (
            f"All {total} atlas regions had voxels on this scan's grid, so the "
            "matrix covers the whole parcellation."
        )

    absent = result.get("regions_absent_from_atlas") or []
    lost = result.get("regions_lost_in_resampling") or []
    parts = [f"{kept} of {total} atlas regions are in this matrix."]
    if absent:
        shown = ", ".join(absent[:4]) + ("…" if len(absent) > 4 else "")
        parts.append(
            f"{len(absent)} have no voxels in the atlas itself at this "
            f"segmentation threshold ({shown}) — lower the threshold to get them back."
        )
    if lost:
        shown = ", ".join(lost[:4]) + ("…" if len(lost) > 4 else "")
        parts.append(
            f"{len(lost)} were lost when the parcels were put on this scan's grid "
            f"({shown}), which happens when a parcel is smaller than a voxel here — "
            "'labels' resampling keeps more of them, at the cost of speed."
        )
    return " ".join(parts)
