"""
Template-guided structural processing: the MNI152 template as prior knowledge.

Why this module exists
----------------------
nilearn's ``compute_brain_mask(mask_type="whole-brain")`` resamples the MNI
brain mask onto the image *without aligning it first*. On a raw scanner T1,
whose world coordinates are not MNI coordinates, that mask lands wherever the
header puts it — measured on ds000003 sub-01: 1 743 ml "brain", i.e. skull and
neck included, and a segmentation with 566 ml of "CSF".

The fix is the one FSL, SPM and ANTs all use in some form: first estimate an
affine transform from the head to the MNI152 template, then carry the
template's brain mask and tissue priors back into the participant's space.

* :func:`head_to_mni`      — 12-DOF affine, full head -> MNI brain (cached).
* :func:`template_brain_mask` — the MNI brain mask warped to native space,
  refined with the image's own intensities.
* :func:`warp_tissue_priors` — MNI GM/WM/CSF prior maps in native space.
* :func:`prior_em_segmentation` — Gaussian-mixture EM whose class weights are
  the spatial priors (the core idea of SPM's unified segmentation, without
  its non-linear deformation), followed by a light spatial regularisation.
"""
from __future__ import annotations

import logging
from pathlib import Path

import numpy as np
import nibabel as nib
from scipy import ndimage

from pipelines.register import affine_register, resample_to_grid

logger = logging.getLogger("neurovis.template")

__all__ = [
    "mni_brain",
    "mni_brain_mask",
    "head_to_mni",
    "template_brain_mask",
    "warp_tissue_priors",
    "prior_em_segmentation",
    "dice",
]

_CACHE: dict = {}


def mni_brain():
    try:
        from atlas.offline_assets import load_mni152_template
    except ImportError:  # pragma: no cover
        from backend.atlas.offline_assets import load_mni152_template  # type: ignore
    return load_mni152_template(resolution=2)


def mni_brain_mask() -> np.ndarray:
    tpl = mni_brain()
    return np.asarray(tpl.dataobj, dtype=np.float32) > 0


def dice(a: np.ndarray, b: np.ndarray) -> float:
    a = np.asarray(a, dtype=bool)
    b = np.asarray(b, dtype=bool)
    den = a.sum() + b.sum()
    return float(2.0 * (a & b).sum() / den) if den else 0.0


def _key(img) -> tuple:
    fn = img.get_filename()
    if fn and Path(fn).exists():
        st = Path(fn).stat()
        return (str(fn), st.st_mtime_ns, st.st_size)
    d = np.asarray(img.dataobj, dtype=np.float32)
    return (tuple(img.shape), float(d[::7, ::7, ::7].sum()), tuple(np.round(img.affine, 4).ravel()))


def head_to_mni(img, progress=None):
    """Affine (12 DOF) from a full-head T1 to the MNI152 brain template.

    The cost is evaluated only inside the template's brain mask, so the skull,
    scalp and neck of the participant — which the template does not have —
    fall outside it once the brain is found. A coarse global search over
    position and pitch keeps the neck from pulling the fit down (FLIRT's
    approach). Cached per file: the mask preview and the step share one fit.
    """
    key = ("head", _key(img))
    if key in _CACHE:
        return _CACHE[key]
    tpl = mni_brain()
    res = affine_register(img, tpl, fixed_mask=mni_brain_mask(), dof=12, cost="corr",
                          levels=(8.0, 4.0), progress=progress)
    if len(_CACHE) > 8:
        _CACHE.pop(next(iter(_CACHE)))
    _CACHE[key] = res
    return res


def template_brain_mask(img, *, threshold: float = 0.5, refine: bool = True,
                        progress=None):
    """MNI brain mask carried into ``img``'s space, then refined on intensity.

    Returns ``(mask, registration_result, info)``. ``threshold`` is the level at
    which the (linearly interpolated, hence fractional) template mask is cut:
    lower keeps more tissue, higher less.
    """
    reg = head_to_mni(img, progress=progress)
    tpl = mni_brain()
    tmask = mni_brain_mask().astype(np.float32)
    # pull-back from native world to MNI world == the forward transform
    prob = resample_to_grid(tmask, tpl.affine, img.shape[:3], img.affine,
                            pullback=reg.forward, order=1)
    prob = ndimage.gaussian_filter(prob, 0.7)
    mask = prob >= float(threshold)
    info = {"template_threshold": float(threshold), "refined": False}
    if refine and mask.any():
        data = np.asarray(img.dataobj, dtype=np.float32)
        ref = data.mean(axis=3) if data.ndim == 4 else data
        sm = ndimage.gaussian_filter(ref, 1.0)
        inside = sm[mask]
        med = float(np.median(inside[inside > 0])) if (inside > 0).any() else 0.0
        # Air and the dark gap of the skull are far below CSF; 12 % of the
        # median in-brain intensity removes them without touching sulcal CSF.
        low = 0.12 * med
        refined = mask & (sm > low)
        refined = ndimage.binary_opening(refined, iterations=1)
        lab, n = ndimage.label(refined)
        if n > 1:
            sizes = np.bincount(lab.ravel())
            sizes[0] = 0
            refined = lab == int(sizes.argmax())
        refined = ndimage.binary_fill_holes(ndimage.binary_closing(refined, iterations=2))
        if refined.sum() > 0.6 * mask.sum():
            mask = refined & (prob > 0.05)
            info.update({"refined": True, "intensity_floor": round(low, 3)})
    return mask, reg, info


def warp_tissue_priors(target_img, forward: np.ndarray) -> dict:
    """GM / WM / CSF prior probabilities of the MNI152 template in native space.

    ``forward`` maps native world -> MNI world. CSF is what is left of the
    template brain once GM and WM are taken out (nilearn ships no CSF prior).
    """
    from nilearn.datasets import load_mni152_gm_template, load_mni152_wm_template

    shape = target_img.shape[:3]
    out = {}
    for name, loader in (("gm", load_mni152_gm_template), ("wm", load_mni152_wm_template)):
        tpl = loader(resolution=2)
        d = np.asarray(tpl.dataobj, dtype=np.float32)
        if d.max() > 1.5:
            d = d / 255.0
        out[name] = np.clip(resample_to_grid(d, tpl.affine, shape, target_img.affine,
                                             pullback=forward, order=1), 0, 1)
    tpl = mni_brain()
    brain = resample_to_grid(mni_brain_mask().astype(np.float32), tpl.affine, shape,
                             target_img.affine, pullback=forward, order=1)
    out["csf"] = np.clip(np.maximum(brain, 0.0) - out["gm"] - out["wm"], 0, 1)
    return out


def prior_em_segmentation(vol: np.ndarray, mask: np.ndarray, priors: dict, *,
                          n_iter: int = 15, prior_floor: float = 0.05,
                          mrf_sigma: float = 0.8) -> tuple[dict, dict]:
    """Three-class EM with spatial priors. Returns ``(posteriors, info)``.

    posterior_k ∝ prior_k(x) · N(I(x) | μ_k, σ_k). The priors are floored so a
    slightly misaligned template can never forbid a class outright; a small
    Gaussian smoothing of the posteriors between iterations acts as a cheap
    Markov-random-field term (neighbouring voxels tend to share a tissue).
    """
    from sklearn.mixture import GaussianMixture

    names = ("csf", "gm", "wm")
    x = vol[mask].astype(np.float64)
    P = np.stack([np.maximum(priors[n][mask], 0.0) + prior_floor for n in names], axis=1)
    P /= P.sum(1, keepdims=True)
    # Class intensities start from an intensity-only mixture (ordered dark ->
    # bright, the T1 order CSF < GM < WM). Starting from the priors instead lets
    # the broad GM class swallow CSF before the fit has settled.
    stride = max(1, x.size // 150_000)
    gmm = GaussianMixture(3, random_state=0, max_iter=100).fit(x[::stride, None])
    order = np.argsort(gmm.means_.ravel())
    mu = gmm.means_.ravel()[order]
    sd = np.sqrt(gmm.covariances_.ravel()[order])
    shape = vol.shape
    R = P
    for it in range(int(n_iter)):
        # The spatial prior already carries how common each class is at this
        # voxel, so no global mixing weight multiplies it (that double count is
        # what collapses a minority class such as CSF).
        lik = np.exp(-0.5 * ((x[:, None] - mu) / sd) ** 2) / sd
        R = P * lik
        R /= R.sum(1, keepdims=True) + 1e-300
        w = R.sum(0) + 1e-9
        mu = (R * x[:, None]).sum(0) / w
        var = (R * (x[:, None] - mu) ** 2).sum(0) / w
        sd = np.sqrt(np.maximum(var, 1e-6 * (x.var() + 1e-9)))
        mix = w / w.sum()
    if mrf_sigma:
        # One neighbourhood pass (ICM-like): a voxel's class probability is
        # multiplied by how strongly its neighbours hold that class.
        S = np.empty_like(R)
        for k in range(3):
            full = np.zeros(shape, dtype=np.float32)
            full[mask] = R[:, k]
            S[:, k] = ndimage.gaussian_filter(full, mrf_sigma)[mask]
        R = R * S
        R /= R.sum(1, keepdims=True) + 1e-300
    post = {}
    for k, n in enumerate(names):
        full = np.zeros(shape, dtype=np.float32)
        full[mask] = R[:, k].astype(np.float32)
        post[n] = full
    info = {
        "class_means": {n: round(float(mu[k]), 2) for k, n in enumerate(names)},
        "class_sd": {n: round(float(sd[k]), 2) for k, n in enumerate(names)},
        "mixing": {n: round(float(mix[k]), 4) for k, n in enumerate(names)},
        "iterations": int(n_iter),
    }
    return post, info
