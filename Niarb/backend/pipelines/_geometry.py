"""
Geometry helpers shared by the alignment steps (Phase 1a).

Everything here is pure numpy/scipy: rigid/affine parameter <-> matrix
conversion, world-space resampling, the inverse-compositional Lucas-Kanade
design matrix used by realignment, a normalised-mutual-information cost for
coregistration, and the framewise-displacement definition of Power et al.
(2012, NeuroImage 59:2142).

Conventions (these are a CONTRACT — the motion .tsv sidecar, the QC module and
the denoising outlier detector all depend on them):

  * translations are millimetres in world axes (x = right, y = anterior,
    z = superior);
  * rotations are radians, right-handed, composed R = Rz @ Ry @ Rx;
  * the rotation is applied about the volume centre, not the world origin;
  * a parameter vector describes the transform that maps a moving volume onto
    the reference (i.e. the correction that was applied).
"""
from __future__ import annotations

import numpy as np
from scipy import ndimage

__all__ = [
    "realignment_mask",
    "rigid_matrix",
    "params_to_matrix",
    "world_transform",
    "resample_rigid",
    "build_design",
    "estimate_rigid6",
    "nmi",
    "warp_to_fixed",
    "framewise_displacement",
    "load_motion_tsv",
    "MOTION_TSV_COLUMNS",
]

#: Column order of ``<base>_mc_motion.tsv`` — fixed, and the same order SPM and
#: FSL print their realignment parameters in.
MOTION_TSV_COLUMNS = ["trans_x", "trans_y", "trans_z", "rot_x", "rot_y", "rot_z"]


def rigid_matrix(p) -> np.ndarray:
    """p = [tx,ty,tz (mm), rx,ry,rz (rad)] -> 4x4 world transform, R = Rz@Ry@Rx."""
    tx, ty, tz, rx, ry, rz = [float(v) for v in p]
    cx, sx = np.cos(rx), np.sin(rx)
    cy, sy = np.cos(ry), np.sin(ry)
    cz, sz = np.cos(rz), np.sin(rz)
    R = (
        np.array([[cz, -sz, 0.0], [sz, cz, 0.0], [0.0, 0.0, 1.0]])
        @ np.array([[cy, 0.0, sy], [0.0, 1.0, 0.0], [-sy, 0.0, cy]])
        @ np.array([[1.0, 0.0, 0.0], [0.0, cx, -sx], [0.0, sx, cx]])
    )
    M = np.eye(4)
    M[:3, :3] = R
    M[:3, 3] = [tx, ty, tz]
    return M


def params_to_matrix(p, dof: int = 6) -> np.ndarray:
    """6 / 9 / 12 parameter affine.

    6  -> rigid (3 translations + 3 rotations)
    9  -> rigid + 3 anisotropic scales
    12 -> rigid + scales + 3 shears
    """
    p = np.asarray(p, dtype=np.float64).ravel()
    M = rigid_matrix(p[:6])
    if dof <= 6:
        return M
    S = np.eye(4)
    scales = 1.0 + p[6:9] if len(p) >= 9 else np.ones(3)
    S[0, 0], S[1, 1], S[2, 2] = scales
    if dof >= 12 and len(p) >= 12:
        K = np.eye(4)
        K[0, 1], K[0, 2], K[1, 2] = p[9], p[10], p[11]
        S = S @ K
    out = M.copy()
    out[:3, :3] = M[:3, :3] @ S[:3, :3]
    return out


def world_transform(affine: np.ndarray, p, center_vox) -> np.ndarray:
    """Rigid transform about the volume centre expressed in world mm."""
    c = affine @ np.append(np.asarray(center_vox, dtype=np.float64), 1.0)
    T = np.eye(4)
    T[:3, 3] = c[:3]
    Ti = np.eye(4)
    Ti[:3, 3] = -c[:3]
    return T @ rigid_matrix(p) @ Ti


def resample_rigid(vol, affine, p, center_vox, order: int = 1,
                   mode: str = "constant") -> np.ndarray:
    """Resample ``vol`` under the rigid world transform described by ``p``.

    ``mode="nearest"`` repeats the edge voxel instead of padding with zeros.
    Realignment needs that: EPI runs often have brain in the first and last
    slice, and zero padding there would both bias the motion estimate and put
    artificial drop-outs into the time series.
    """
    W = world_transform(affine, p, center_vox)
    v2v = np.linalg.inv(affine) @ np.linalg.inv(W) @ affine
    return ndimage.affine_transform(
        vol, v2v[:3, :3], offset=v2v[:3, 3], order=order,
        mode=mode, cval=0.0,
    )


def realignment_mask(ref: np.ndarray, margin: int = 1) -> np.ndarray:
    """Voxels that carry head-motion information in an EPI reference.

    The head (largest connected component above a quarter of the robust
    maximum, holes filled, grown by one voxel so the brain edge — where the
    gradients are — is inside), minus a thin border of the field of view.
    EPI background is low-level noise and ghosting, not zero; including it
    makes the rotation estimates follow noise.
    """
    ref = np.asarray(ref, dtype=np.float64)
    hi = np.percentile(ref[np.isfinite(ref)], 98)
    mask = ndimage.binary_fill_holes(ref > 0.25 * hi)
    lab, n = ndimage.label(mask)
    if n > 1:
        mask = lab == (int(np.argmax(np.bincount(lab.ravel())[1:])) + 1)
    mask = ndimage.binary_dilation(mask, iterations=1)
    if margin > 0:
        inner = np.zeros(ref.shape, dtype=bool)
        inner[tuple(slice(margin, max(margin + 1, n_ - margin)) for n_ in ref.shape)] = True
        mask &= inner
    return mask


def build_design(ref, affine, mask, center_vox):
    """Constant Jacobian from the REFERENCE gradients (inverse-compositional LK).

    Returns ``(A, P)`` where ``A`` is the (n_masked, 6) design matrix and ``P``
    its regularised pseudo-inverse, both computed once per run.
    """
    A3 = affine[:3, :3]
    Ainv = np.linalg.inv(A3)
    gv = np.gradient(ref)  # d/di, d/dj, d/dk
    gw = [sum(gv[b] * Ainv[b, a] for b in range(3)) for a in range(3)]  # -> d/dworld
    idx = np.array(np.nonzero(mask), dtype=np.float64)
    world = A3 @ idx + affine[:3, 3:4]
    c = (affine @ np.append(np.asarray(center_vox, dtype=np.float64), 1.0))[:3]
    x, y, z = world[0] - c[0], world[1] - c[1], world[2] - c[2]
    g = [gw[a][mask] for a in range(3)]
    A = np.stack(
        [
            g[0], g[1], g[2],
            -g[1] * z + g[2] * y,
            g[0] * z - g[2] * x,
            -g[0] * y + g[1] * x,
        ],
        axis=1,
    )
    P = np.linalg.solve(A.T @ A + 1e-8 * np.eye(6), A.T)
    return A, P


def estimate_rigid6(ref, vol, affine, mask, center_vox, design,
                    n_iter: int = 30, tol: float = 1e-5) -> np.ndarray:
    """Estimate the 6 rigid parameters mapping ``vol`` onto ``ref``.

    The residual is sampled with edge replication (``mode="nearest"``): zero
    padding at the field-of-view border used to dominate the residual on runs
    with few slices and biased every volume's estimate — the motion traces
    were mostly estimation noise (mean FD 0.54 mm where mcflirt finds 0.23 mm).
    """
    _, P = design
    p = np.zeros(6)
    for _ in range(int(n_iter)):
        r = (resample_rigid(vol, affine, p, center_vox, order=1, mode="nearest") - ref)[mask]
        d = P @ r
        p = p + d  # PLUS — the opposite sign diverges.
        if np.max(np.abs(d[:3])) < tol and np.max(np.abs(d[3:])) < tol / 50.0:
            break
    return p


def nmi(a, b, bins: int = 32, mask=None) -> float:
    """Normalised mutual information (Studholme), higher is better."""
    a = np.asarray(a, dtype=np.float64)
    b = np.asarray(b, dtype=np.float64)
    if mask is not None:
        a, b = a[mask], b[mask]
    a, b = a.ravel(), b.ravel()
    if a.size == 0:
        return 0.0
    h, _, _ = np.histogram2d(a, b, bins=bins)
    total = h.sum()
    if total <= 0:
        return 0.0
    h = h / total
    ha, hb = h.sum(1), h.sum(0)
    nz = h > 0
    Hab = -(h[nz] * np.log(h[nz])).sum()
    Ha = -(ha[ha > 0] * np.log(ha[ha > 0])).sum()
    Hb = -(hb[hb > 0] * np.log(hb[hb > 0])).sum()
    return float((Ha + Hb) / Hab) if Hab > 0 else 0.0


def warp_to_fixed(moving, aff_move, fixed_shape, aff_fix, p, dof,
                  center_world, order: int = 1) -> np.ndarray:
    """Resample ``moving`` onto the ``fixed`` grid under the affine ``p``."""
    M = params_to_matrix(p, dof)
    T = np.eye(4)
    T[:3, 3] = center_world
    Ti = np.eye(4)
    Ti[:3, 3] = -np.asarray(center_world, dtype=np.float64)
    v2v = np.linalg.inv(aff_move) @ np.linalg.inv(T @ M @ Ti) @ aff_fix
    return ndimage.affine_transform(
        moving, v2v[:3, :3], offset=v2v[:3, 3],
        output_shape=tuple(int(s) for s in fixed_shape),
        order=order, mode="constant", cval=0.0,
    )


def framewise_displacement(params, radius_mm: float = 50.0) -> np.ndarray:
    """Power et al. (2012) framewise displacement, in mm. FD[0] == 0."""
    params = np.asarray(params, dtype=np.float64)
    if params.ndim != 2 or params.shape[1] != 6:
        raise ValueError("motion parameters must be (n_volumes, 6)")
    if params.shape[0] < 2:
        return np.zeros(params.shape[0])
    d = np.abs(np.diff(params, axis=0))
    return np.concatenate([[0.0], d[:, :3].sum(1) + float(radius_mm) * d[:, 3:].sum(1)])


def load_motion_tsv(path) -> np.ndarray:
    """Load ``<base>_mc_motion.tsv`` -> (n_volumes, 6) float array.

    The single shared loader: QC (framewise displacement) and the denoising
    outlier detector must both go through this so the format has exactly one
    consumer contract.
    """
    arr = np.loadtxt(str(path), skiprows=1, ndmin=2)
    if arr.ndim != 2 or arr.shape[1] != 6:
        raise ValueError(
            f"{path} is not a Niarb motion file: expected 6 columns "
            f"({', '.join(MOTION_TSV_COLUMNS)}), got shape {arr.shape}."
        )
    return arr
