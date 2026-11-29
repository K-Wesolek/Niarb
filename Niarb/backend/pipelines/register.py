"""
Affine registration engine — pure numpy/scipy, no ANTs/FSL.

One routine, :func:`affine_register`, serves every alignment the wizard needs:

* T1 (with skull)  -> MNI152 brain   : template-guided brain extraction (initial fit)
* T1 brain         -> MNI152 brain   : spatial normalisation (12 DOF)
* mean EPI         -> T1 brain       : coregistration (6 DOF, mutual information)

Conventions (a CONTRACT shared by the steps, the transform sidecars and the
functional normalisation that reuses the structural transform):

* A transform file ``*_xfm.txt`` stores a 4x4 **forward world matrix** ``F``
  that maps a point in the MOVING image's world (mm) onto the FIXED image's
  world: ``x_fixed = F @ x_moving``. This is the same direction as the old
  ``coregistration`` sidecar, so previously written files stay valid.
* Resampling pulls back: the moving image is sampled at ``inv(F) @ x_fixed``.

Method (after Jenkinson & Smith 2001, FLIRT; and the multi-resolution scheme
every modern tool uses):

1. Coarse-to-fine pyramid (default 8 -> 4 -> 2 mm), the fixed image sampled
   only inside its (dilated) mask, the moving image Gaussian-smoothed to match
   the level.
2. A global initial search over translations/pitch at the coarsest level, so
   a full-head scan whose centre of mass sits in the neck still finds the
   brain (FLIRT does the same).
3. Powell optimisation of the cost with DOF staged 6 -> 9 -> 12.
4. Cost: negative Pearson correlation for same-contrast pairs (T1 -> T1
   template), negative normalised mutual information for cross-contrast pairs
   (EPI -> T1).
"""
from __future__ import annotations

import logging
from dataclasses import dataclass

import numpy as np
import nibabel as nib
from scipy import ndimage
from scipy.optimize import minimize

logger = logging.getLogger("neurovis.register")

__all__ = [
    "affine_register",
    "RegistrationResult",
    "params_to_pullback",
    "resample_to_grid",
    "apply_forward_to_header",
    "load_xfm",
    "save_xfm",
    "iso_grid",
    "mean3d",
]

# Parameter vector: t(3) mm, r(3) rad, log-scale(3), shear(3).
_STEP = np.array([4.0, 4.0, 4.0, 0.05, 0.05, 0.05, 0.03, 0.03, 0.03, 0.03, 0.03, 0.03])


@dataclass
class RegistrationResult:
    forward: np.ndarray          # moving world -> fixed world
    params: np.ndarray           # 12 parameters of the pull-back
    dof: int
    cost: str
    similarity_before: float     # the initialisation, at the finest level
    similarity_after: float
    similarity_start: float      # raw headers (identity), at the finest level
    n_evals: int
    levels: tuple

    def as_metrics(self) -> dict:
        return {
            "dof": int(self.dof),
            "cost_function": self.cost,
            "similarity_raw_headers": round(float(self.similarity_start), 4),
            "similarity_after": round(float(self.similarity_after), 4),
            "n_cost_evals": int(self.n_evals),
            "pyramid_mm": list(self.levels),
        }


# ----------------------------------------------------------------------------
# geometry helpers
# ----------------------------------------------------------------------------

def _rot(rx, ry, rz) -> np.ndarray:
    cx, sx = np.cos(rx), np.sin(rx)
    cy, sy = np.cos(ry), np.sin(ry)
    cz, sz = np.cos(rz), np.sin(rz)
    return (
        np.array([[cz, -sz, 0], [sz, cz, 0], [0, 0, 1.0]])
        @ np.array([[cy, 0, sy], [0, 1.0, 0], [-sy, 0, cy]])
        @ np.array([[1.0, 0, 0], [0, cx, -sx], [0, sx, cx]])
    )


def params_to_pullback(p, center) -> np.ndarray:
    """12 params -> 4x4 pull-back (fixed world -> moving world) about ``center``."""
    p = np.asarray(p, dtype=np.float64)
    if p.size < 12:
        p = np.concatenate([p, np.zeros(12 - p.size)])
    A = _rot(*p[3:6])
    S = np.diag(np.exp(p[6:9]))
    K = np.eye(3)
    K[0, 1], K[0, 2], K[1, 2] = p[9], p[10], p[11]
    L = A @ S @ K
    c = np.asarray(center, dtype=np.float64)
    M = np.eye(4)
    M[:3, :3] = L
    M[:3, 3] = c + p[:3] - L @ c
    return M


def mean3d(img):
    data = np.asarray(img.dataobj, dtype=np.float32)
    if data.ndim == 4:
        data = data.mean(axis=3)
    return nib.Nifti1Image(data, img.affine)


def iso_grid(img, mm: float):
    """(shape, affine) of an isotropic ``mm`` grid covering ``img``'s field of view."""
    shape = np.array(img.shape[:3])
    aff = np.asarray(img.affine, dtype=np.float64)
    corners = np.array([[i, j, k, 1] for i in (0, shape[0] - 1)
                        for j in (0, shape[1] - 1) for k in (0, shape[2] - 1)], float)
    world = corners @ aff.T
    lo, hi = world[:, :3].min(0), world[:, :3].max(0)
    n = np.maximum(1, np.ceil((hi - lo) / mm).astype(int) + 1)
    new = np.eye(4)
    new[:3, :3] = np.diag([mm, mm, mm])
    new[:3, 3] = lo
    return tuple(int(v) for v in n), new


def resample_to_grid(data: np.ndarray, src_affine, shape, dst_affine,
                     pullback: np.ndarray | None = None, order: int = 1,
                     cval: float = 0.0) -> np.ndarray:
    """Sample ``data`` (3D) on the grid (shape, dst_affine).

    ``pullback`` maps destination-world to source-world (``inv(forward)``);
    None means both share one world.
    """
    P = np.eye(4) if pullback is None else np.asarray(pullback, dtype=np.float64)
    v2v = np.linalg.inv(np.asarray(src_affine, dtype=np.float64)) @ P @ np.asarray(dst_affine, dtype=np.float64)
    return ndimage.affine_transform(
        np.asarray(data, dtype=np.float32), v2v[:3, :3], offset=v2v[:3, 3],
        output_shape=tuple(int(s) for s in shape), order=order, mode="constant", cval=cval,
    )


def apply_forward_to_header(img, forward: np.ndarray):
    """Move an image into the fixed world by rewriting its affine only."""
    return np.asarray(forward, dtype=np.float64) @ np.asarray(img.affine, dtype=np.float64)


def save_xfm(path, forward: np.ndarray, *, moving: str, fixed: str, note: str = "") -> str:
    header = (
        "Niarb forward world transform (4x4, mm). x_fixed = M @ x_moving.\n"
        f"moving: {moving}\nfixed: {fixed}\n{note}".rstrip()
    )
    np.savetxt(str(path), np.asarray(forward, dtype=np.float64), fmt="%.8f", header=header)
    return str(path)


def load_xfm(path) -> np.ndarray:
    M = np.loadtxt(str(path), comments="#")
    if M.shape != (4, 4):
        raise ValueError(f"{path} is not a 4x4 transform (got {M.shape}).")
    return M


# ----------------------------------------------------------------------------
# cost functions
# ----------------------------------------------------------------------------

def _corr(a: np.ndarray, b: np.ndarray) -> float:
    a = a - a.mean()
    b = b - b.mean()
    den = np.sqrt((a * a).sum() * (b * b).sum())
    return float((a * b).sum() / den) if den > 0 else 0.0


def _nmi(a: np.ndarray, b: np.ndarray, bins: int = 32) -> float:
    """Studholme normalised mutual information on pre-binned integer arrays."""
    joint = np.bincount(a * bins + b, minlength=bins * bins).astype(np.float64)
    total = joint.sum()
    if total <= 0:
        return 0.0
    p = joint / total
    pa = p.reshape(bins, bins).sum(1)
    pb = p.reshape(bins, bins).sum(0)

    def H(q):
        q = q[q > 0]
        return -(q * np.log(q)).sum()

    Hab = H(p)
    return float((H(pa) + H(pb)) / Hab) if Hab > 0 else 0.0


def _binned(values: np.ndarray, lo: float, hi: float, bins: int) -> np.ndarray:
    x = (values - lo) / max(hi - lo, 1e-9)
    return np.clip((x * bins).astype(np.int64), 0, bins - 1)


# ----------------------------------------------------------------------------
# the registration
# ----------------------------------------------------------------------------

class _Level:
    """Everything one pyramid level needs, precomputed once."""

    #: Above this many fixed-image samples a level is randomly thinned. The cost
    #: is an average, so 80k samples estimate it as well as 900k do, 10x faster.
    MAX_POINTS = 80_000

    def __init__(self, fixed_img, fixed_mask, moving_img, mm, cost, bins):
        f_shape, f_aff = iso_grid(fixed_img, mm)
        fdat = np.asarray(fixed_img.dataobj, dtype=np.float32)
        f_zoom = np.abs(np.asarray(fixed_img.header.get_zooms()[:3], dtype=float))
        f_sig = [max(0.0, (mm / z) / 2.355) for z in f_zoom]
        fsm = ndimage.gaussian_filter(fdat, f_sig) if max(f_sig) > 0.3 else fdat
        fixed_l = resample_to_grid(fsm, fixed_img.affine, f_shape, f_aff)
        if fixed_mask is not None:
            m = resample_to_grid(fixed_mask.astype(np.float32), fixed_img.affine,
                                 f_shape, f_aff, order=1) > 0.5
            m = ndimage.binary_dilation(m, iterations=1)
        else:
            m = fixed_l > np.percentile(fixed_l[fixed_l > 0], 10) if (fixed_l > 0).any() else fixed_l > 0
        idx = np.array(np.nonzero(m), dtype=np.float64)
        fvals = fixed_l[m].astype(np.float64)
        if idx.shape[1] > self.MAX_POINTS:
            keep = np.sort(np.random.default_rng(0).choice(idx.shape[1], self.MAX_POINTS, replace=False))
            idx, fvals = idx[:, keep], fvals[keep]
        self.world = (f_aff[:3, :3] @ idx + f_aff[:3, 3:4])            # (3, n)
        self.world_h = np.vstack([self.world, np.ones((1, self.world.shape[1]))])
        self.fvals = fvals

        mdat = np.asarray(moving_img.dataobj, dtype=np.float32)
        m_zoom = np.abs(np.asarray(moving_img.header.get_zooms()[:3], dtype=float))
        m_sig = [max(0.0, (mm / z) / 2.355) for z in m_zoom]
        self.moving = ndimage.gaussian_filter(mdat, m_sig) if max(m_sig) > 0.3 else mdat
        self.m_inv = np.linalg.inv(np.asarray(moving_img.affine, dtype=np.float64))
        self.cost = cost
        self.bins = bins
        if cost == "nmi":
            pos_f = self.fvals[self.fvals > 0]
            self.f_lo, self.f_hi = (np.percentile(pos_f, [1, 99]) if pos_f.size else (0.0, 1.0))
            self.fbin = _binned(self.fvals, self.f_lo, self.f_hi, bins)
            pos_m = self.moving[self.moving > 0]
            self.m_lo, self.m_hi = (np.percentile(pos_m, [1, 99]) if pos_m.size else (0.0, 1.0))

    def sample(self, pullback: np.ndarray, with_valid: bool = False):
        vox = (self.m_inv @ pullback @ self.world_h)[:3]
        vals = ndimage.map_coordinates(self.moving, vox, order=1, mode="constant", cval=0.0)
        if not with_valid:
            return vals
        hi = np.asarray(self.moving.shape, dtype=np.float64)[:, None] - 1.0
        valid = np.all((vox >= 0.0) & (vox <= hi), axis=0)
        return vals, valid

    def similarity(self, pullback: np.ndarray) -> float:
        mv, valid = self.sample(pullback, with_valid=True)
        # Only points that fall inside the moving image's field of view count.
        # An EPI run covers a slab of the head; scoring the rest of the T1 as
        # "matches zero" rewards pushing the brain out of the slab.
        if valid.sum() < 0.2 * valid.size:
            return -1.0
        if self.cost == "nmi":
            return _nmi(self.fbin[valid], _binned(mv[valid], self.m_lo, self.m_hi, self.bins),
                        self.bins)
        return _corr(self.fvals[valid], mv[valid])


def _centroid(img, frac: float = 0.3) -> np.ndarray:
    d = np.asarray(img.dataobj, dtype=np.float32)
    if d.ndim == 4:
        d = d.mean(axis=3)
    pos = d[d > 0]
    if pos.size == 0:
        return np.asarray(img.affine)[:3, 3]
    thr = np.percentile(pos, 100 * frac)
    idx = np.array(np.nonzero(d > thr), dtype=np.float64)
    w = d[d > thr].astype(np.float64)
    c = (idx * w).sum(1) / w.sum()
    return (np.asarray(img.affine) @ np.append(c, 1.0))[:3]


def affine_register(moving_img, fixed_img, *, fixed_mask: np.ndarray | None = None,
                    dof: int = 12, cost: str = "corr", levels=(8.0, 4.0, 2.0),
                    init_forward: np.ndarray | None = None, search: bool = True,
                    bins: int = 32, progress=None) -> RegistrationResult:
    """Estimate the affine that maps ``moving_img`` onto ``fixed_img``.

    Returns a :class:`RegistrationResult` whose ``forward`` matrix follows the
    module convention (moving world -> fixed world).
    """
    tick = progress or (lambda f, m: None)
    moving_img = mean3d(moving_img)
    fixed_img = mean3d(fixed_img)
    dof = int(dof)
    if dof not in (6, 7, 9, 12):
        raise ValueError("dof must be 6, 7, 9 or 12")

    center = _centroid(fixed_img)
    n_evals = {"n": 0}

    # Levels are built lazily and cached: a 2 mm level on a 1 mm T1 costs a
    # second of smoothing, so it is only paid when that level is reached.
    cache: dict[float, _Level] = {}

    def level(mm):
        if mm not in cache:
            cache[mm] = _Level(fixed_img, fixed_mask, moving_img, mm, cost, bins)
        return cache[mm]

    def pull_from(p, base):
        return base @ params_to_pullback(p, center)

    # Base pull-back: either the caller's initial forward, or a centroid match.
    if init_forward is not None:
        base = np.linalg.inv(np.asarray(init_forward, dtype=np.float64))
    else:
        shift = _centroid(moving_img) - center
        base = np.eye(4)
        base[:3, 3] = shift

    coarse = level(levels[0])
    sim_init = coarse.similarity(base)
    tick(0.05, "Initial alignment of the centres")

    # ---- global initial search (translation along z/y and pitch)
    if search and init_forward is None:
        best = (sim_init, np.zeros(12))
        for dz in (-30.0, -20.0, -10.0, 0.0, 10.0, 20.0):
            for dy in (-15.0, 0.0, 15.0):
                for pitch in (-0.2, 0.0, 0.2):
                    p = np.zeros(12)
                    p[1], p[2], p[3] = dy, dz, pitch
                    s = coarse.similarity(pull_from(p, base))
                    n_evals["n"] += 1
                    if s > best[0]:
                        best = (s, p)
        p0 = best[1]
        tick(0.12, "Searched for the best starting position")
    else:
        p0 = np.zeros(12)

    stages = {6: [6], 7: [6, 7], 9: [6, 9], 12: [6, 9, 12]}[dof]
    p = p0.copy()
    total = len(levels) * len(stages)
    done = 0
    for mm in levels:
        lv = level(mm)
        for d in stages:
            free = list(range(d)) if d != 7 else list(range(6)) + [6]

            def cost_fn(x, free=free, lv=lv):
                q = p.copy()
                q[free] = x
                if d == 7:  # one isotropic scale
                    q[7] = q[8] = q[6]
                n_evals["n"] += 1
                return -lv.similarity(pull_from(q, base))

            res = minimize(cost_fn, p[free], method="Powell",
                           options={"xtol": 1e-3, "ftol": 1e-5, "maxiter": 6,
                                    "direc": np.diag(_STEP[free] * (mm / levels[0]) ** 0.5)})
            p[free] = res.x
            if d == 7:
                p[7] = p[8] = p[6]
            done += 1
            tick(0.12 + 0.83 * done / total, f"Fitting {d} parameters at {mm:g} mm")

    fine = level(levels[-1])
    sim_start = fine.similarity(np.eye(4))
    sim_before = fine.similarity(base)
    pull = pull_from(p, base)
    sim_after = fine.similarity(pull)
    if sim_after < sim_before:
        # Never hand back something worse than the starting point.
        logger.info("registration did not beat its initialisation (%.4f < %.4f)",
                    sim_after, sim_before)
        pull, sim_after = base, sim_before

    return RegistrationResult(
        forward=np.linalg.inv(pull),
        params=p,
        dof=dof,
        cost=cost,
        similarity_before=float(sim_before),
        similarity_after=float(sim_after),
        similarity_start=float(sim_start),
        n_evals=int(n_evals["n"]),
        levels=tuple(float(x) for x in levels),
    )


# ----------------------------------------------------------------------------
# boundary-based registration (EPI -> T1)
# ----------------------------------------------------------------------------

@dataclass
class BBRResult:
    forward: np.ndarray
    cost_start: float     # at the starting transform
    cost_after: float
    n_points: int
    n_evals: int


def _bbr_points(wm_img, max_points: int = 20000, offset_mm: float = 2.0):
    """Points just inside and just outside the white-matter surface (world mm)."""
    W = np.asarray(wm_img.dataobj, dtype=np.float32)
    zooms = np.abs(np.asarray(wm_img.header.get_zooms()[:3], dtype=np.float64))
    Ws = ndimage.gaussian_filter(W, 1.0 / np.maximum(zooms, 1e-3))
    inside = Ws > 0.5
    bnd = inside & ~ndimage.binary_erosion(inside)
    idx = np.array(np.nonzero(bnd))
    if idx.shape[1] < 500:
        raise ValueError("The white-matter map has almost no boundary to align to.")
    g = np.array(np.gradient(Ws))[:, idx[0], idx[1], idx[2]]
    A = np.asarray(wm_img.affine, dtype=np.float64)
    gw = np.linalg.inv(A[:3, :3]).T @ g
    mag = np.linalg.norm(gw, axis=0)
    keep = mag > np.percentile(mag, 10)
    idx, gw, mag = idx[:, keep], gw[:, keep], mag[keep]
    if idx.shape[1] > max_points:
        pick = np.random.default_rng(0).choice(idx.shape[1], max_points, replace=False)
        idx, gw, mag = idx[:, pick], gw[:, pick], mag[pick]
    n = gw / mag                                   # points INTO white matter
    pw = A[:3, :3] @ idx + A[:3, 3:4]
    ones = np.ones((1, pw.shape[1]))
    return (np.vstack([pw + offset_mm * n, ones]), np.vstack([pw - offset_mm * n, ones]),
            pw.mean(axis=1))


def bbr_register(moving_img, wm_img, *, init_forward: np.ndarray | None = None,
                 slope: float = 0.5, progress=None) -> BBRResult:
    """Rigid boundary-based registration of a mean EPI to the T1 (Greve & Fischl, 2009).

    On a T2*-weighted EPI grey matter is brighter than white matter. For points
    sampled 2 mm inside and 2 mm outside the white-matter surface (taken from
    the T1's own segmentation), the cost ``mean(1 − tanh(slope·Q))`` with
    ``Q = 100·(I_out − I_in) / mean(I_out, I_in)`` is lowest when that contrast
    is strongest everywhere along the surface — i.e. when the EPI's grey/white
    boundary sits on the T1's. This is the cost FSL's ``epi_reg`` and
    FreeSurfer's ``bbregister`` (used by fMRIPrep) minimise. It ignores the
    rest of the image, so EPI dropout and distortion pull far less than they
    do on whole-image mutual information.
    """
    tick = progress or (lambda f, m: None)
    moving_img = mean3d(moving_img)
    p_in, p_out, center = _bbr_points(wm_img)
    E = ndimage.gaussian_filter(np.asarray(moving_img.dataobj, dtype=np.float32), 0.5)
    Einv = np.linalg.inv(np.asarray(moving_img.affine, dtype=np.float64))
    base = np.linalg.inv(init_forward) if init_forward is not None else np.eye(4)
    n_evals = {"n": 0}

    def cost(p6):
        n_evals["n"] += 1
        pull = base @ params_to_pullback(np.r_[p6, np.zeros(6)], center)
        vi = ndimage.map_coordinates(E, (Einv @ pull @ p_in)[:3], order=1, mode="nearest")
        vo = ndimage.map_coordinates(E, (Einv @ pull @ p_out)[:3], order=1, mode="nearest")
        Q = 100.0 * (vo - vi) / np.maximum(0.5 * (vo + vi), 1e-6)
        return float(np.mean(1.0 - np.tanh(slope * Q)))

    c0 = cost(np.zeros(6))
    tick(0.2, "Aligning the grey/white boundary")
    res = minimize(cost, np.zeros(6), method="Powell",
                   options={"xtol": 1e-3, "ftol": 1e-6, "maxiter": 20,
                            "direc": np.diag([1.0, 1.0, 1.0, 0.02, 0.02, 0.02])})
    tick(1.0, "Boundary alignment done")
    p = res.x if float(res.fun) <= c0 else np.zeros(6)
    pull = base @ params_to_pullback(np.r_[p, np.zeros(6)], center)
    return BBRResult(forward=np.linalg.inv(pull), cost_start=c0,
                     cost_after=float(min(res.fun, c0)), n_points=int(p_in.shape[1]),
                     n_evals=int(n_evals["n"]))


def bbr_cost_at(moving_img, wm_img, forward: np.ndarray, slope: float = 0.5) -> float:
    """The BBR cost of one given transform (no optimisation)."""
    moving_img = mean3d(moving_img)
    p_in, p_out, _c = _bbr_points(wm_img)
    E = ndimage.gaussian_filter(np.asarray(moving_img.dataobj, dtype=np.float32), 0.5)
    Einv = np.linalg.inv(np.asarray(moving_img.affine, dtype=np.float64))
    pull = np.linalg.inv(forward)
    vi = ndimage.map_coordinates(E, (Einv @ pull @ p_in)[:3], order=1, mode="nearest")
    vo = ndimage.map_coordinates(E, (Einv @ pull @ p_out)[:3], order=1, mode="nearest")
    Q = 100.0 * (vo - vi) / np.maximum(0.5 * (vo + vi), 1e-6)
    return float(np.mean(1.0 - np.tanh(slope * Q)))


__all__ += ["bbr_register", "BBRResult", "bbr_cost_at"]
