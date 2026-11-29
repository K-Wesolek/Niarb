"""
Denoising for 4D fMRI (docs/repolish/SPEC-DENOISING.md).

Scope, exactly: **band-pass filtering + simple signal-outlier detection +
removal of those outliers + the numbers a quality check needs to explain WHY a
given frame was thrown out.** Confound regression — the capability that already
existed in ``pipelines.preprocessing._denoising`` — is preserved here as an
option (``confound_regression`` and the ``confounds`` block of :func:`run`);
nothing that worked before was dropped.

Everything runs through ONE ``nilearn.signal.clean`` call, because nilearn
0.12.1 already implements the scientifically correct order (SPEC §2):

    detrend -> cubic-spline interpolation over censored frames -> Butterworth
    band-pass of signals AND confounds with the same filter (Lindquist et al.
    2018) -> censor the flagged frames -> regress the confounds -> standardise.

Interpolate -> filter -> censor is the Power et al. (2014) recommendation.
Censoring before filtering makes the sample non-uniform; filtering raw spiky
data smears the spike into its neighbours. Niarb must not hand-roll this.

Two defects in the surrounding libraries are guarded here rather than
worked around silently:

* ``nilearn.masking.unmask`` returns an image whose ``pixdim[4]`` is 1.0 — the
  TR is lost. Every output is written through ``save_nifti`` with the source
  header, and :func:`_assert_timepoints` proves the time axis survived.
* ``nilearn.signal.clean`` **warns and returns the data unfiltered** when the
  low-pass sits above Nyquist. That is exactly the silent no-op CLAUDE.md §2.1
  forbids, so :func:`check_bandpass` refuses the request before it is made.

There is no ``except: data.copy()`` anywhere in this module and there never
may be: a step that cannot run is an explicit, reasoned refusal.
"""
from __future__ import annotations

import logging
from pathlib import Path

import numpy as np
import nibabel as nib

from pipelines._base import StepNotApplicableError, jsonable, save_nifti
from pipelines._geometry import framewise_displacement, load_motion_tsv

logger = logging.getLogger("neurovis.denoising")

__all__ = [
    "DenoisingRequestError",
    "DEFAULTS",
    "MIN_TIMEPOINTS_FOR_BANDPASS",
    "resolve_tr",
    "check_bandpass",
    "detect_outliers",
    "explain",
    "build_confounds",
    "confound_regression",
    "applicable",
    "run",
]

#: ``scipy.signal.filtfilt`` pads a 5th-order SOS Butterworth by 33 samples,
#: so a run of 33 frames or fewer cannot be filtered at all. Measured: 6, 8,
#: 12 and 20 frames raise; 36 frames work.
FILTFILT_PADLEN = 33
MIN_TIMEPOINTS_FOR_BANDPASS = FILTFILT_PADLEN + 1

#: TRs outside this range are not believable as a repetition time.
TR_MIN_S = 0.2
TR_MAX_S = 10.0

#: Defaults, all user-adjustable from the UI (SPEC §3.3 / §4).
DEFAULTS = {
    "bandpass": {"enabled": True, "low_hz": 0.01, "high_hz": 0.10, "detrend": True},
    "outliers": {
        "enabled": True,
        "fd_thresh_mm": 0.5,
        "std_dvars_thresh": 1.5,
        "gs_z_thresh": None,          # off by default
        "contiguous": [0, 0],
        "policy": "censor",
    },
    "confounds": {
        "compcor_n": 0,
        "motion": False,
        "motion_derivatives": False,
        "wm_csf": False,
        "global_signal": False,
    },
}

#: A censored run must keep at least this many frames, and at least this
#: fraction of them, or Niarb refuses to scrub (SPEC §5).
MIN_KEPT_FRAMES = 20
MIN_KEPT_FRACTION = 0.5


class DenoisingRequestError(Exception):
    """A request that cannot be honoured — surfaced as HTTP 422 with a code.

    ``code`` is one of ``tr_required``, ``too_short``, ``nyquist``,
    ``band_order``, ``not_4d``. The message is written for a student, not for
    a stack trace.
    """

    def __init__(self, code: str, message: str, **extra):
        self.code = code
        self.message = message
        self.extra = extra
        super().__init__(message)

    def payload(self) -> dict:
        return {"error": self.code, "message": self.message, **self.extra}


# ===== TR resolution (SPEC §3.1) =====

def resolve_tr(file_path: str, user_tr=None) -> tuple[float, str]:
    """The TR this filter will use, and where it came from.

    Order: the user's typed value always wins; then the NIfTI header (via
    ``preprocessing_meta.detect``, the one implementation); then nothing —
    a filter is meaningless without a TR, so we refuse rather than assume the
    2.0 s reporting default.

    Returns ``(tr_s, source)`` with source in ``{"user", "header", "pixdim"}``.
    """
    if user_tr is not None and str(user_tr).strip() != "":
        try:
            tr = float(user_tr)
        except (TypeError, ValueError):
            raise DenoisingRequestError(
                "tr_required",
                f"'{user_tr}' is not a number. Type the TR from your scanner "
                f"protocol in seconds, e.g. 2.0.",
            )
        if not (TR_MIN_S <= tr <= TR_MAX_S):
            raise DenoisingRequestError(
                "tr_required",
                f"A TR of {tr:g} s is outside the plausible range "
                f"{TR_MIN_S}–{TR_MAX_S} s. Check your scanner protocol.",
            )
        return tr, "user"

    from preprocessing_meta.detect import detect_modality

    det = detect_modality(str(file_path))
    tr = det.get("tr_s")
    notes = det.get("notes", "") or ""
    if tr is None or "assuming default TR" in notes:
        pixdim = "unreadable"
        try:
            pixdim = f"{float(nib.load(str(file_path)).header['pixdim'][4]):g}"
        except Exception:  # pragma: no cover - defensive
            pass
        raise DenoisingRequestError(
            "tr_required",
            f"This file's header carries no usable TR (pixdim[4]={pixdim}). "
            f"Band-pass filtering is meaningless without it — type the TR from "
            f"your scanner protocol.",
        )
    tr = float(tr)
    if not (TR_MIN_S <= tr <= TR_MAX_S):
        raise DenoisingRequestError(
            "tr_required",
            f"The header says TR = {tr:g} s, which is outside the plausible "
            f"range {TR_MIN_S}–{TR_MAX_S} s. Type the real TR from your "
            f"scanner protocol.",
        )
    return tr, ("pixdim" if "pixdim[4]" in notes else "header")


# ===== Band-pass guards (SPEC §3.2) =====

def check_bandpass(low_hz: float, high_hz: float, tr_s: float, n_t: int) -> list[str]:
    """Refuse an impossible band-pass; warn about an unresolvable one.

    ``low_hz`` is the HIGH-pass edge (the slow end kept) and ``high_hz`` the
    LOW-pass edge, matching the API request body. Raises
    ``DenoisingRequestError`` for the three conditions nilearn does NOT protect
    you from, and returns the honest warnings for the ones it merely survives.
    """
    warnings: list[str] = []
    nyquist = 0.5 / float(tr_s)

    if n_t <= FILTFILT_PADLEN:
        raise DenoisingRequestError(
            "too_short",
            f"Band-pass needs more than {FILTFILT_PADLEN} volumes (this run has "
            f"{n_t}). Butterworth filtering pads the signal by "
            f"{FILTFILT_PADLEN} samples at each end; with a run this short, "
            f"filtering would invent data rather than clean it.",
            n_timepoints=int(n_t),
            min_timepoints=MIN_TIMEPOINTS_FOR_BANDPASS,
        )

    if high_hz is not None and high_hz >= nyquist:
        raise DenoisingRequestError(
            "nyquist",
            f"A {high_hz:g} Hz low-pass is impossible at TR {tr_s:g} s: the "
            f"fastest frequency this data can represent is {nyquist:.3f} Hz "
            f"(Nyquist). Lower the cut-off.",
            nyquist_hz=round(nyquist, 4),
        )

    if low_hz is not None and high_hz is not None and low_hz >= high_hz:
        raise DenoisingRequestError(
            "band_order",
            f"The high-pass edge ({low_hz:g} Hz) must be below the low-pass "
            f"edge ({high_hz:g} Hz), otherwise the band keeps nothing.",
        )

    if low_hz:
        run_s = n_t * float(tr_s)
        resolvable = 1.0 / run_s
        if low_hz < resolvable:
            warnings.append(
                f"Your run is {n_t}×{tr_s:g} s = {run_s:.0f} s long, so the "
                f"lowest frequency it can resolve is 1/{run_s:.0f} = "
                f"{resolvable:.4f} Hz. A {low_hz:g} Hz high-pass below that "
                f"removes the mean and little else."
            )
    warnings.append(
        f"Zero-phase filtering pads the ends by {FILTFILT_PADLEN} samples, so "
        f"the first and last ~15 volumes remain the least trustworthy part of "
        f"the run."
    )
    return warnings


# ===== Outlier detection (SPEC §4) =====

def detect_outliers(
    Y: np.ndarray,
    *,
    tr_s: float,
    motion_params: np.ndarray | None = None,
    fd_thresh_mm: float | None = 0.5,
    std_dvars_thresh: float | None = 1.5,
    gs_z_thresh: float | None = None,
    contiguous=(0, 0),
) -> dict:
    """Flag frames three ways: head motion, image change, brightness jump.

    ``Y`` is the masked ``(n_t, n_vox)`` array. A frame is flagged when **any
    enabled measure** crosses its threshold — a spike is a spike whichever
    detector saw it. Returns every per-volume trace so the QC can draw them and
    explain them without recomputing anything.
    """
    Y = np.asarray(Y, dtype=np.float64)
    n_t = int(Y.shape[0])

    # 1. Framewise displacement — only if realignment left its sidecar.
    if motion_params is not None:
        params = np.asarray(motion_params, dtype=np.float64)
        if params.shape[0] != n_t:
            raise ValueError(
                f"The motion file has {params.shape[0]} rows but the time "
                f"series has {n_t} volumes. They must describe the same run."
            )
        fd = framewise_displacement(params, radius_mm=50.0)
        fd_available = True
    else:
        fd = np.zeros(n_t)
        fd_available = False

    # 2. DVARS, and its robust standardisation (1.0 = a typical frame change).
    if n_t >= 2:
        dv = np.concatenate([[0.0], np.sqrt((np.diff(Y, axis=0) ** 2).mean(axis=1))])
        med = float(np.median(dv[1:]))
        std_dv = dv / med if med > 0 else np.zeros_like(dv)
    else:
        dv = np.zeros(n_t)
        std_dv = np.zeros(n_t)

    # 3. Global signal, robustly z-scored (MAD, not SD — a spike inflates SD).
    gs = Y.mean(axis=1)
    gs_med = float(np.median(gs))
    mad = 1.4826 * float(np.median(np.abs(gs - gs_med)))
    gs_z = (gs - gs_med) / (mad if mad > 0 else 1.0)

    enabled = {
        "fd_mm": bool(fd_available and fd_thresh_mm is not None),
        "std_dvars": bool(std_dvars_thresh is not None),
        "gs_z": bool(gs_z_thresh is not None),
    }
    thresholds = {
        "fd_mm": float(fd_thresh_mm) if fd_thresh_mm is not None else None,
        "std_dvars": float(std_dvars_thresh) if std_dvars_thresh is not None else None,
        "gs_z": float(gs_z_thresh) if gs_z_thresh is not None else None,
    }
    traces = {"fd_mm": fd, "std_dvars": std_dv, "gs_z": np.abs(gs_z)}
    signed = {"fd_mm": fd, "std_dvars": std_dv, "gs_z": gs_z}

    crossed = {
        key: (traces[key] > thresholds[key]) if enabled[key] else np.zeros(n_t, bool)
        for key in traces
    }
    flagged = crossed["fd_mm"] | crossed["std_dvars"] | crossed["gs_z"]
    direct = flagged.copy()

    # Optional Power et al. (2014) padding: BOLD lags motion, so the frames
    # around a spike are suspect too.
    before, after = (int(contiguous[0]), int(contiguous[1])) if contiguous else (0, 0)
    if before or after:
        padded = flagged.copy()
        for t in np.where(direct)[0]:
            padded[max(0, t - before): min(n_t, t + after + 1)] = True
        flagged = padded

    reasons = []
    for t in range(n_t):
        bits = []
        if crossed["fd_mm"][t]:
            bits.append(f"FD>{thresholds['fd_mm']:g}")
        if crossed["std_dvars"][t]:
            bits.append(f"stdDVARS>{thresholds['std_dvars']:g}")
        if crossed["gs_z"][t]:
            bits.append(f"GSz>{thresholds['gs_z']:g}")
        if not bits and flagged[t]:
            bits.append("neighbour_of_flagged")
        reasons.append(";".join(bits))

    return {
        "n_timepoints": n_t,
        "tr_s": float(tr_s),
        "t_seconds": (np.arange(n_t) * float(tr_s)),
        "fd_mm": fd,
        "fd_available": fd_available,
        "dvars": dv,
        "std_dvars": std_dv,
        "gs_z": gs_z,
        "abs_gs_z": np.abs(gs_z),
        "signed": signed,
        "crossed": crossed,
        "flagged": flagged,
        "flagged_directly": direct,
        "enabled": enabled,
        "thresholds": thresholds,
        "reasons": reasons,
        "n_flagged": int(flagged.sum()),
    }


def _measure_block(det: dict, t: int) -> dict:
    """The three measures for one volume, each with its threshold verdict."""
    #: the trace each measure is COMPARED against (global signal is judged on
    #: its absolute z, but reported signed, so a dip reads as a dip).
    magnitude_of = {"fd_mm": "fd_mm", "std_dvars": "std_dvars", "gs_z": "abs_gs_z"}
    out = {}
    for key in ("fd_mm", "std_dvars", "gs_z"):
        thr = det["thresholds"][key]
        value = float(det["signed"][key][t])
        magnitude = float(det[magnitude_of[key]][t])
        crossed = bool(det["crossed"][key][t])
        over = None
        if thr:
            over = round(100.0 * (magnitude - thr) / thr, 1)
        out[key] = {
            "value": round(value, 4),
            "threshold": thr,
            "enabled": bool(det["enabled"][key]),
            "crossed": crossed,
            "over_by_pct": over if crossed else None,
        }
    return out


def explain(volume: int, t_s: float, m: dict, policy: str, prev_flagged: bool,
            policy_forced: bool = False) -> str:
    """The plain-language 'why was this frame thrown out' sentence (SPEC §7.1).

    A template over the measured numbers — never free text invented per run,
    never an LLM. Every clause names a value AND the line it crossed.
    """
    parts = []
    if m["fd_mm"]["crossed"]:
        parts.append(
            f"the head moved {m['fd_mm']['value']:.2f} mm between volume "
            f"{volume - 1} and volume {volume} — {m['fd_mm']['over_by_pct']:.0f}% "
            f"over the {m['fd_mm']['threshold']:g} mm limit"
        )
    if m["std_dvars"]["crossed"]:
        parts.append(
            f"the image changed {m['std_dvars']['value']:.1f}x more than a typical "
            f"volume-to-volume change (std-DVARS {m['std_dvars']['value']:.2f} vs "
            f"the {m['std_dvars']['threshold']:g} limit)"
        )
    if m["gs_z"]["crossed"]:
        parts.append(
            f"the whole-brain average intensity jumped {m['gs_z']['value']:.1f} "
            f"robust standard deviations away from the run's usual level "
            f"(limit {m['gs_z']['threshold']:g})"
        )
    if not parts:
        parts.append(
            f"no measure crossed its own line at this volume, but volume "
            f"{volume - 1} did and you asked for its neighbours to go too "
            f"(BOLD lags motion by a few seconds)"
        )
    # "flag" reaches here two ways: the user picked it, or the scrubbing guard
    # downgraded censoring. Saying "you chose" in the second case would credit the
    # user with a decision Niarb made for them.
    flag_tail = (
        "so it was flagged — but nothing was removed, because censoring would have "
        "left too little of the run and Niarb refused to scrub"
        if policy_forced else
        "so it was flagged — nothing was removed, because you chose 'flag only'"
    )
    tail = {
        "censor": "so it was removed from the time series",
        "spike_regress": "so a regressor was added that cancels this frame's contribution",
        "flag": flag_tail,
    }.get(policy, "so it was flagged")
    echo = ""
    if prev_flagged and not m["fd_mm"]["crossed"] and m["std_dvars"]["crossed"]:
        echo = (
            f"  DVARS compares each volume with the one before it, so part of "
            f"this is the echo of the spike at volume {volume - 1}, not new motion."
        )
    return f"Volume {volume} ({t_s:.1f} s): " + "; and ".join(parts) + f", {tail}.{echo}"


def outlier_report(det: dict, policy: str, policy_forced: bool = False) -> list[dict]:
    """One entry per flagged volume: measures, primary detector, explanation.

    ``policy_forced`` marks a "flag" that the scrubbing guard imposed rather than
    one the user picked, so the wording does not misattribute the decision.
    """
    action = {"censor": "censored", "spike_regress": "spike-regressed",
              "flag": "flagged only (scrubbing refused)" if policy_forced else "flagged only",
              }.get(policy, "flagged only")
    entries = []
    flagged = np.where(det["flagged"])[0]
    for t in flagged:
        m = _measure_block(det, int(t))
        crossed = [(k, v) for k, v in m.items() if v["crossed"]]
        primary = max(crossed, key=lambda kv: kv[1]["over_by_pct"] or 0.0)[0] if crossed else None
        entries.append({
            "volume": int(t),
            "t_seconds": round(float(det["t_seconds"][t]), 3),
            "measures": m,
            "primary": primary,
            "explanation": explain(
                int(t), float(det["t_seconds"][t]), m, policy,
                prev_flagged=bool(t > 0 and det["flagged"][t - 1]),
                policy_forced=policy_forced,
            ),
            "action": action,
        })
    return entries


def write_outlier_tsv(det: dict, path) -> str:
    """``<base>_nr_outliers.tsv`` — written always, even in ``flag`` mode."""
    lines = ["volume\tt_seconds\tfd_mm\tstd_dvars\tgs_z\tflagged\treason"]
    for t in range(det["n_timepoints"]):
        lines.append(
            f"{t}\t{det['t_seconds'][t]:.3f}\t{det['fd_mm'][t]:.4f}\t"
            f"{det['std_dvars'][t]:.3f}\t{det['gs_z'][t]:.2f}\t"
            f"{int(det['flagged'][t])}\t{det['reasons'][t]}"
        )
    Path(path).write_text("\n".join(lines) + "\n")
    return str(path)


# ===== Confounds (SPEC §6 — the existing capability, preserved) =====

def build_confounds(
    img,
    Y: np.ndarray,
    *,
    options: dict,
    motion_params: np.ndarray | None = None,
    seg_paths: dict | None = None,
    spike_frames: np.ndarray | None = None,
) -> tuple[np.ndarray | None, list[str], list[str]]:
    """Assemble ONE confound matrix. Returns ``(matrix, column_names, notes)``.

    Every requested regressor is a column of the same matrix handed to
    ``signal.clean`` — never a second cleaning pass, which would filter the
    data twice and re-introduce what the first pass removed.
    """
    options = dict(options or {})
    columns: list[np.ndarray] = []
    names: list[str] = []
    notes: list[str] = []
    n_t = int(Y.shape[0])

    compcor_n = int(options.get("compcor_n") or 0)
    if compcor_n > 0:
        from nilearn.image import high_variance_confounds

        n = max(1, min(compcor_n, n_t - 2))
        if n != compcor_n:
            notes.append(
                f"Asked for {compcor_n} CompCor components but a {n_t}-volume run "
                f"can only support {n}; used {n}."
            )
        comps = np.asarray(high_variance_confounds(img, n_confounds=n))
        for i in range(comps.shape[1]):
            columns.append(comps[:, i])
            names.append(f"compcor_{i:02d}")

    if options.get("motion"):
        if motion_params is None:
            notes.append(
                "Motion regressors were requested but no <base>_mc_motion.tsv was "
                "found — run Realign & unwarp first. They were not used."
            )
        else:
            for i, name in enumerate(
                ["trans_x", "trans_y", "trans_z", "rot_x", "rot_y", "rot_z"]
            ):
                columns.append(motion_params[:, i])
                names.append(name)

    if options.get("motion_derivatives"):
        if motion_params is None:
            notes.append(
                "Motion derivatives were requested but no motion file was found; "
                "they were not used."
            )
        else:
            d = np.vstack([np.zeros((1, 6)), np.diff(motion_params, axis=0)])
            for i, name in enumerate(
                ["trans_x", "trans_y", "trans_z", "rot_x", "rot_y", "rot_z"]
            ):
                columns.append(d[:, i])
                names.append(f"{name}_derivative")

    if options.get("wm_csf"):
        got = False
        for tissue in ("wm", "csf"):
            p = (seg_paths or {}).get(tissue)
            if not (p and Path(p).exists()):
                continue
            try:
                prob = np.asarray(nib.load(str(p)).dataobj, dtype=np.float32)
            except Exception as exc:
                notes.append(f"Could not read the {tissue.upper()} map ({exc}).")
                continue
            if tuple(prob.shape[:3]) != tuple(img.shape[:3]):
                # Same space (MNI), different grid: carry the probability map over.
                from nilearn.image import resample_to_img

                src = nib.load(str(p))
                prob = np.asarray(resample_to_img(
                    src, nib.Nifti1Image(np.zeros(img.shape[:3], np.float32), img.affine),
                    interpolation="linear", force_resample=True, copy_header=True,
                ).dataobj, dtype=np.float32)
                notes.append(
                    f"The {tissue.upper()} map was resampled from {src.shape[:3]} onto this "
                    f"run's grid {tuple(img.shape[:3])}."
                )
            data = np.asarray(img.dataobj, dtype=np.float32)
            has_signal = data.mean(axis=3) > 0
            # Erode by one voxel so the regressor is not contaminated by grey
            # matter through partial volume (Behzadi et al., 2007) — unless that
            # would leave too little tissue to average. On coarse EPI grids the
            # probability rarely stays above 0.9, so the cut is relaxed step by
            # step (and the note says which one was used).
            from scipy.ndimage import binary_erosion

            m = None
            for cut in (0.9, 0.8, 0.7):
                cand = (prob > cut) & has_signal
                eroded = binary_erosion(cand, iterations=1)
                if eroded.sum() >= 30:
                    m = eroded
                elif cand.sum() >= 20:
                    m = cand
                if m is not None:
                    if cut < 0.9:
                        notes.append(f"The {tissue.upper()} regressor used p>{cut:g} "
                                     "(too few voxels above 0.9 on this grid).")
                    break
            if m is None:
                notes.append(
                    f"The {tissue.upper()} map has too few voxels above p>0.7 on "
                    f"this run's grid, so it was not used."
                )
                continue
            columns.append(data[m].mean(axis=0).astype(np.float64))
            names.append(f"{tissue}_mean")
            got = True
        if not got:
            notes.append(
                "WM/CSF regressors were requested but no usable tissue "
                "segmentation was found — run Tissue segmentation first."
            )

    if options.get("global_signal"):
        columns.append(Y.mean(axis=1))
        names.append("global_signal")
        notes.append(
            "Global signal regression was used. It sharpens the spatial contrast "
            "of connectivity maps but mathematically forces some correlations "
            "negative (Murphy et al. 2009) — interpret anti-correlations with care."
        )

    if spike_frames is not None and len(spike_frames):
        for t in spike_frames:
            col = np.zeros(n_t)
            col[int(t)] = 1.0
            columns.append(col)
            names.append(f"spike_{int(t):04d}")

    if not columns:
        return None, [], notes
    return np.column_stack(columns), names, notes


def write_confounds_tsv(matrix: np.ndarray, names: list[str], path) -> str:
    """``<base>_nr_confounds.tsv`` — a header naming every column."""
    lines = ["\t".join(names)]
    for row in np.asarray(matrix):
        lines.append("\t".join(f"{v:.6g}" for v in row))
    Path(path).write_text("\n".join(lines) + "\n")
    return str(path)


def confound_regression(img, parameters: dict, output_dir, out_name: str,
                        base_name: str) -> dict:
    """The pre-Phase-2 denoising step, preserved verbatim in behaviour.

    ``high_variance_confounds`` + ``clean_img`` (detrend, no standardisation).
    ``pipelines.preprocessing._denoising`` delegates here so the old
    ``denoising`` step id keeps working and recorded sessions still replay.
    """
    from nilearn.image import clean_img, high_variance_confounds

    data = np.asarray(img.dataobj, dtype=np.float32)
    if data.ndim != 4:
        raise StepNotApplicableError(
            "denoising",
            "Denoising (confound regression) requires 4D time-series data; "
            "this image is 3D structural and has no time dimension.",
        )
    n_t = int(data.shape[3])
    if n_t < 4:
        raise StepNotApplicableError(
            "denoising",
            f"Denoising needs several timepoints to estimate confounds; this "
            f"series has only {n_t}.",
        )

    zooms = img.header.get_zooms()
    tr = float(zooms[3]) if len(zooms) > 3 else 2.0
    if tr <= 0:
        tr = 2.0

    src = nib.Nifti1Image(data, img.affine, img.header)
    active = data.std(axis=-1) > 0
    var_before = float(data[active].var(axis=-1).sum()) if active.any() else 0.0

    method = parameters.get("method", "confound_regression")
    n_confounds = int(parameters.get("n_confounds", 5))
    n_confounds = max(1, min(n_confounds, n_t - 2))

    confounds = high_variance_confounds(src, n_confounds=n_confounds)
    cleaned = clean_img(src, detrend=True, standardize=False, confounds=confounds, t_r=tr)

    out_path = Path(output_dir) / out_name
    save_nifti(np.asarray(cleaned.dataobj, dtype=np.float32),
               cleaned.affine, img.header, out_path)

    out_data = np.asarray(nib.load(str(out_path)).dataobj, dtype=np.float32)
    _assert_timepoints("confound_regression", n_t, int(out_data.shape[3]))
    var_after = float(out_data[active].var(axis=-1).sum()) if active.any() else 0.0
    reduction_pct = round((1 - var_after / var_before) * 100, 2) if var_before > 0 else 0.0

    return {
        "output_path": str(out_path),
        "metrics": {
            "method": method,
            "n_confounds": n_confounds,
            "variance_reduction_pct": reduction_pct,
        },
        "sidecars": [],
        "note": (
            "Detrended each voxel time series and regressed out the dominant "
            "high-variance (CompCor-style) confound components, so the remaining "
            "signal is less dominated by shared noise."
        ),
        "limitations": [
            "Data-driven confounds only. Band-pass filtering, outlier detection "
            "and frame censoring live in the Denoising tab.",
        ],
    }


# ===== the guard that catches a silently truncated time axis =====

def _assert_timepoints(stage: str, expected: int, got: int) -> None:
    """Raise if a masking round-trip lost (or invented) volumes.

    ``nilearn.masking.unmask`` has been observed to change the temporal
    metadata of the image it rebuilds. A time series that silently loses TRs
    is worse than an error, because every downstream correlation stays
    plausible and is wrong.
    """
    if int(expected) != int(got):
        raise RuntimeError(
            f"{stage}: the time axis changed from {expected} to {got} volumes "
            f"without being asked to. Refusing to write this file — a silently "
            f"truncated time series would corrupt everything computed from it."
        )


# ===== applicability probe (SPEC §8) =====

def _sidecar(base_dir: Path, base_name: str, suffix: str) -> str | None:
    """Find ``<base>_<suffix>`` next to the input, tolerating stacked flags.

    Preprocessing outputs accumulate flags (``sub_stc_mc_bet.nii.gz``), so a
    motion file written for ``sub_stc_mc`` must still be findable from
    ``sub_stc_mc_bet_preprocessed``. We walk the name back one flag at a time.
    """
    stem = base_name
    while stem:
        candidate = base_dir / f"{stem}{suffix}"
        if candidate.exists():
            return str(candidate)
        if "_" not in stem:
            return None
        stem = stem.rsplit("_", 1)[0]
    return None


def base_name_of(file_path) -> str:
    name = Path(file_path).name
    for ext in (".nii.gz", ".nii"):
        if name.endswith(ext):
            return name[: -len(ext)]
    return name


def applicable(file_path: str) -> dict:
    """What the Denoising tab may offer for this file, and why not when it may not."""
    from preprocessing_meta.detect import detect_modality

    det = detect_modality(str(file_path))
    n_t = int(det.get("n_timepoints", 1))
    is_4d = bool(det.get("is_4d"))
    path = Path(file_path)
    base = base_name_of(path)

    tr_s, tr_source, tr_error = None, None, None
    try:
        tr_s, tr_source = resolve_tr(str(file_path))
    except DenoisingRequestError as exc:
        tr_error = exc.message

    can_bandpass = True
    reason = None
    if not is_4d:
        can_bandpass = False
        reason = (
            "Denoising works on a 4D time series. This image has no time "
            "dimension, so there is no signal over time to filter or scrub."
        )
    elif n_t <= FILTFILT_PADLEN:
        can_bandpass = False
        reason = (
            f"Band-pass needs more than {FILTFILT_PADLEN} volumes (this run has "
            f"{n_t}). Outlier detection still works; filtering does not."
        )
    elif tr_s is None:
        can_bandpass = False
        reason = tr_error

    motion_tsv = _sidecar(path.parent, base, "_mc_motion.tsv")
    seg = {
        t: _sidecar(path.parent, base, f"_seg_{t}.nii.gz")
        for t in ("gm", "wm", "csf")
    }
    segmentation = seg if any(seg.values()) else None
    brain_mask = _sidecar(path.parent, base, "_bet_mask.nii.gz")

    available = ["compcor"]
    if motion_tsv:
        available += ["motion", "motion_derivatives"]
    if segmentation and (segmentation.get("wm") or segmentation.get("csf")):
        available.append("wm_csf")
    available.append("global_signal")

    # The default policy depends on the run length (SPEC §5).
    default_policy = "censor" if n_t >= 60 else "flag"

    return jsonable({
        "path": str(file_path),
        "modality": det.get("modality", "unknown"),
        "is_4d": is_4d,
        "n_timepoints": n_t,
        "tr_s": tr_s,
        "tr_source": tr_source,
        "tr_error": tr_error,
        "min_timepoints_for_bandpass": MIN_TIMEPOINTS_FOR_BANDPASS,
        "can_bandpass": can_bandpass,
        "bandpass_reason": reason,
        "nyquist_hz": round(0.5 / tr_s, 4) if tr_s else None,
        "run_duration_s": round(n_t * tr_s, 2) if tr_s else None,
        "lowest_resolvable_hz": round(1.0 / (n_t * tr_s), 5) if tr_s and n_t else None,
        "motion_tsv": motion_tsv,
        "fd_available": bool(motion_tsv),
        "segmentation": segmentation,
        "brain_mask": brain_mask,
        "available_confounds": available,
        "default_policy": default_policy,
        "defaults": DEFAULTS,
    })


# ===== the run (SPEC §2, §5) =====

def run(
    file_path: str,
    output_dir,
    *,
    tr_s=None,
    bandpass: dict | None = None,
    outliers: dict | None = None,
    confounds: dict | None = None,
    mask_path: str | None = None,
    motion_tsv: str | None = None,
    seg_paths: dict | None = None,
    progress_cb=None,
    suffix: str = "nr",
    add_mean: bool = True,
    strict_censor: bool = False,
) -> dict:
    """Band-pass + outlier detection + removal, in one ``signal.clean`` call.

    ``suffix`` tags the output (``<base>_<suffix>.nii.gz``) — the wizard runs
    this once per denoising step with cumulative options (``cr``, ``cr_bp``,
    ``cr_bp_sc``). ``add_mean`` adds each voxel's temporal mean back after
    cleaning, as FSL does after its high-pass filter: detrending removes the
    mean, and a mean-free image looks like noise in a viewer although nothing
    is wrong with it. Correlations are unaffected by a constant.

    Returns ``{output_path, metrics, sidecars, changed, note, limitations,
    warnings, outliers, detection, status}``. ``detection`` holds the raw
    per-volume arrays so the quality check draws exactly what was decided on,
    rather than recomputing and possibly disagreeing with it.
    """
    from nilearn.masking import apply_mask, unmask
    from nilearn.signal import clean

    def _tick(fraction: float, message: str) -> None:
        if progress_cb:
            try:
                progress_cb(float(fraction), str(message))
            except Exception:  # pragma: no cover - never let UI break the run
                pass

    bp = {**DEFAULTS["bandpass"], **(bandpass or {})}
    ol = {**DEFAULTS["outliers"], **(outliers or {})}
    cf = {**DEFAULTS["confounds"], **(confounds or {})}

    output_dir = Path(output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)
    base = base_name_of(file_path)

    _tick(0.02, "Reading the time series…")
    img = nib.load(str(file_path))
    if len(img.shape) != 4 or int(img.shape[3]) < 2:
        raise DenoisingRequestError(
            "not_4d",
            "Denoising works on a 4D fMRI time series. This image has no time "
            "dimension, so there is nothing to filter or scrub.",
        )
    n_t = int(img.shape[3])
    tr, tr_source = resolve_tr(str(file_path), tr_s)

    warnings: list[str] = []
    if bp.get("enabled"):
        warnings += check_bandpass(
            float(bp["low_hz"]) if bp.get("low_hz") else None,
            float(bp["high_hz"]) if bp.get("high_hz") else None,
            tr, n_t,
        )

    # ---- brain mask: the same masked array feeds cleaning, detection and QC.
    _tick(0.10, "Estimating the brain mask…")
    mask_img = None
    if mask_path and Path(mask_path).exists():
        candidate = nib.load(str(mask_path))
        if tuple(candidate.shape[:3]) == tuple(img.shape[:3]):
            mask_img = nib.Nifti1Image(
                np.asarray(candidate.dataobj).astype(np.uint8), candidate.affine
            )
        else:
            # A mask from another grid of the SAME space (e.g. the T1's MNI mask
            # at 2 mm for a 3 mm run) is carried over by nearest-neighbour
            # resampling, and restricted to where this run has signal.
            from nilearn.image import resample_to_img

            res = resample_to_img(candidate, nib.Nifti1Image(
                np.zeros(img.shape[:3], np.uint8), img.affine), interpolation="nearest",
                force_resample=True, copy_header=True)
            m = np.asarray(res.dataobj) > 0
            mean_sig = np.asarray(img.dataobj, dtype=np.float32).mean(axis=3)
            m &= mean_sig > 0.1 * float(np.percentile(mean_sig[m], 90)) if m.any() else m
            if m.sum() > 100:
                mask_img = nib.Nifti1Image(m.astype(np.uint8), img.affine)
                warnings.append(
                    f"The brain mask {Path(mask_path).name} is on a different grid "
                    f"{tuple(candidate.shape[:3])}; it was resampled onto this run's grid "
                    f"{tuple(img.shape[:3])} and limited to voxels with signal."
                )
            else:
                warnings.append(
                    f"The supplied brain mask is {candidate.shape[:3]} but the data is "
                    f"{tuple(img.shape[:3])} and they do not overlap; a mask was "
                    f"estimated from the data instead."
                )
    if mask_img is None:
        from pipelines._base import brain_mask_for

        mask = np.asarray(brain_mask_for(img, modality="fmri_4d"), dtype=np.uint8)
        mask_img = nib.Nifti1Image(mask, img.affine)
    n_vox = int(np.asarray(mask_img.dataobj).sum())
    if n_vox == 0:
        raise DenoisingRequestError(
            "empty_mask",
            "No brain voxels survived the mask, so there is no signal to denoise.",
        )

    _tick(0.20, f"Extracting {n_vox} in-brain time series…")
    Y = np.asarray(apply_mask(img, mask_img), dtype=np.float64)
    _assert_timepoints("apply_mask", n_t, int(Y.shape[0]))

    # ---- motion parameters (the ONE loader, the ONE FD definition).
    motion_params = None
    if motion_tsv and Path(motion_tsv).exists():
        try:
            motion_params = load_motion_tsv(motion_tsv)
        except Exception as exc:
            warnings.append(
                f"The motion file {Path(motion_tsv).name} could not be read ({exc}), "
                f"so framewise displacement is not part of the outlier check."
            )
            motion_params = None
    if motion_params is not None and motion_params.shape[0] != n_t:
        warnings.append(
            f"{Path(motion_tsv).name} describes {motion_params.shape[0]} volumes but "
            f"this run has {n_t}; it belongs to a different file, so FD was not used."
        )
        motion_params = None

    # ---- outlier detection
    _tick(0.35, "Looking for corrupted volumes…")
    if ol.get("enabled"):
        det = detect_outliers(
            Y, tr_s=tr, motion_params=motion_params,
            fd_thresh_mm=ol.get("fd_thresh_mm"),
            std_dvars_thresh=ol.get("std_dvars_thresh"),
            gs_z_thresh=ol.get("gs_z_thresh"),
            contiguous=ol.get("contiguous") or (0, 0),
        )
    else:
        det = detect_outliers(
            Y, tr_s=tr, motion_params=motion_params,
            fd_thresh_mm=None, std_dvars_thresh=None, gs_z_thresh=None,
        )
    if ol.get("enabled") and motion_params is None and ol.get("fd_thresh_mm") is not None:
        warnings.append(
            "No <base>_mc_motion.tsv was found, so framewise displacement could not "
            "be checked. Volumes were judged by DVARS (and global signal, if you "
            "enabled it) alone — run Realign & unwarp first for the full check."
        )

    policy = str(ol.get("policy") or "flag") if ol.get("enabled") else "flag"
    flagged_idx = np.where(det["flagged"])[0]
    keep_idx = np.where(~det["flagged"])[0]
    status = "ok"
    refusal = None

    if policy == "censor" and len(flagged_idx):
        if len(keep_idx) < MIN_KEPT_FRAMES or len(keep_idx) < MIN_KEPT_FRACTION * n_t:
            refusal = (
                f"{len(flagged_idx)} of {n_t} volumes would be dropped — less than "
                f"half the run survives. Niarb refused to scrub; look at the quality "
                f"check and consider excluding this participant."
            )
            if strict_censor:
                raise DenoisingRequestError(
                    "too_many_flagged",
                    refusal + " Loosen the limits (for example FD 0.9 mm, std-DVARS 2.0) "
                    "if you judge the motion acceptable, or skip scrubbing.")
            policy = "flag"
            status = "partial"
            warnings.append(refusal)
    if policy == "censor" and not len(flagged_idx):
        # Nothing to censor is not a refusal — it is a clean run.
        pass

    sample_mask = keep_idx if (policy == "censor" and len(flagged_idx)) else None
    spike_frames = flagged_idx if (policy == "spike_regress" and len(flagged_idx)) else None

    # ---- confounds (one matrix, one pass)
    _tick(0.50, "Assembling the confound matrix…")
    conf_matrix, conf_names, conf_notes = build_confounds(
        img, Y, options=cf, motion_params=motion_params,
        seg_paths=seg_paths, spike_frames=spike_frames,
    )
    warnings += conf_notes

    # ---- ONE clean call: detrend, interpolate, filter, censor, regress
    _tick(0.60, "Filtering and cleaning…")
    low_pass = float(bp["high_hz"]) if (bp.get("enabled") and bp.get("high_hz")) else None
    high_pass = float(bp["low_hz"]) if (bp.get("enabled") and bp.get("low_hz")) else None
    clean_kwargs = dict(
        detrend=bool(bp.get("detrend", True)),
        standardize=False,                 # keep BOLD units; the viewer shows real values
        sample_mask=sample_mask,
        confounds=conf_matrix,
        standardize_confounds=True,
        filter="butterworth" if bp.get("enabled") else False,
        low_pass=low_pass,
        high_pass=high_pass,
        t_r=tr,
        extrapolate=False,
    )
    Ycl = np.asarray(clean(Y, **clean_kwargs), dtype=np.float64)
    kept_rows = np.where(~det["flagged"])[0] if sample_mask is not None else np.arange(n_t)
    voxel_mean = Y[kept_rows].mean(axis=0)

    expected_out = int(len(keep_idx)) if sample_mask is not None else n_t
    _assert_timepoints("signal.clean", expected_out, int(Ycl.shape[0]))

    _tick(0.80, "Rebuilding the volume…")
    Yout = Ycl + voxel_mean[None, :] if add_mean else Ycl
    out_img = unmask(Yout.astype(np.float32), mask_img)
    out_data = np.asarray(out_img.dataobj, dtype=np.float32)
    _assert_timepoints("unmask", expected_out, int(out_data.shape[3]))

    # The unmask TR defect: pixdim[4] comes back as 1.0. Write through the
    # source header so the time step survives, then prove it did.
    out_path = output_dir / f"{base}_{suffix}.nii.gz"
    save_nifti(out_data, img.affine, img.header, out_path)
    written = nib.load(str(out_path))
    written_tr = float(written.header.get_zooms()[3])
    if abs(written_tr - tr) > 1e-4:
        raise RuntimeError(
            f"The written file reports TR = {written_tr:g} s but the run used "
            f"{tr:g} s. Refusing to hand back a file whose time axis lies."
        )
    _assert_timepoints("save_nifti", expected_out, int(written.shape[3]))

    # ---- sidecars
    _tick(0.90, "Writing the outlier report…")
    sidecars = [{
        "kind": "outliers",
        "path": write_outlier_tsv(det, output_dir / f"{base}_{suffix}_outliers.tsv"),
    }]
    if sample_mask is not None:
        kept_path = output_dir / f"{base}_{suffix}_kept_frames.tsv"
        kept_path.write_text(
            "kept_volume\n" + "\n".join(str(int(t)) for t in keep_idx) + "\n"
        )
        sidecars.append({"kind": "kept_frames", "path": str(kept_path)})
    if conf_matrix is not None:
        sidecars.append({
            "kind": "confounds",
            "path": write_confounds_tsv(
                conf_matrix, conf_names, output_dir / f"{base}_{suffix}_confounds.tsv"
            ),
        })

    # ---- metrics: measured, not asserted
    active = Y.std(axis=0) > 0
    var_before = float(Y[:, active].var(axis=0).sum()) if active.any() else 0.0
    var_after = float(Ycl[:, active].var(axis=0).sum()) if active.any() else 0.0
    variance_reduction = (
        round(100.0 * (1.0 - var_after / var_before), 3) if var_before > 0 else 0.0
    )

    # Temporal SNR. Detrending removes the mean by construction, so the
    # "after" tSNR uses the ORIGINAL signal level over the CLEANED noise —
    # otherwise the number would collapse to ~0 and read as a catastrophe
    # when the filter in fact worked. The metric name says so in the UI.
    kept = keep_idx if sample_mask is not None else np.arange(n_t)
    signal_level = np.abs(Y[kept].mean(axis=0))

    def _tsnr(noise_source, signal=None):
        sd = noise_source.std(axis=0)
        good = sd > 0
        if not good.any():
            return 0.0
        sig = signal_level if signal is None else signal
        return float(np.median(sig[good] / sd[good]))

    band_hz = [high_pass, low_pass] if bp.get("enabled") else None
    dof_lost = int(len(conf_names)) + (int(len(flagged_idx)) if sample_mask is not None else 0)
    # Temporal degrees of freedom left (Pruim et al., 2015; Parkes et al., 2018):
    # every regressor and every censored volume costs one, and a band-pass keeps
    # only the fraction 2·TR·(f_hi − f_lo) of the spectrum.
    n_kept = int(out_data.shape[3])
    band_fraction = 1.0
    if bp.get("enabled") and (low_pass or high_pass):
        nyq = 0.5 / tr
        hi = min(float(low_pass or nyq), nyq)
        lo = max(float(high_pass or 0.0), 0.0)
        band_fraction = max(0.0, min(1.0, (hi - lo) / nyq))
    tdof = max(0.0, (n_kept - len(conf_names) - (1 if bp.get("detrend", True) else 0))
               * band_fraction)
    metrics = {
        "n_volumes": n_t,
        "n_volumes_out": int(out_data.shape[3]),
        "n_flagged": int(len(flagged_idx)),
        "pct_flagged": round(100.0 * len(flagged_idx) / n_t, 2),
        "mean_fd_mm": round(float(det["fd_mm"].mean()), 4) if det["fd_available"] else None,
        "max_fd_mm": round(float(det["fd_mm"].max()), 4) if det["fd_available"] else None,
        "max_std_dvars": round(float(det["std_dvars"].max()), 3),
        "max_abs_gs_z": round(float(det["abs_gs_z"].max()), 3),
        "policy": policy,
        "requested_policy": str(ol.get("policy") or "flag"),
        "band_hz": band_hz,
        "tr_s": tr,
        "tr_source": tr_source,
        "detrend": bool(bp.get("detrend", True)),
        "n_confound_columns": int(len(conf_names)),
        "confound_columns": conf_names,
        "variance_reduction_pct": variance_reduction,
        "dof_lost": dof_lost,
        "band_fraction": round(band_fraction, 4),
        "tdof_remaining": round(tdof, 1),
        "clean_minutes": round(n_kept * tr / 60.0, 2),
        "tsnr_before": round(_tsnr(Y), 3),
        "tsnr_after": round(_tsnr(Ycl), 3),
        "tsnr_note": (
            "tSNR = median over brain voxels of (mean signal) / (SD over time). "
            "Detrending removes the mean, so 'after' divides the ORIGINAL mean by "
            "the cleaned SD — the honest comparison of how much noise was removed."
        ),
        "n_brain_voxels": n_vox,
    }

    # ---- proof it was not a no-op
    if sample_mask is not None:
        changed = {
            "metric": "volumes_removed",
            "value": float(n_t - int(out_data.shape[3])),
            "identical": False,
        }
    else:
        before_vol = np.asarray(img.dataobj, dtype=np.float32)
        diff = float(np.abs(out_data.astype(np.float64) - before_vol.astype(np.float64)).mean())
        if diff == 0.0:
            raise RuntimeError(
                "Denoising produced a byte-identical volume — refusing to report "
                "success. Either every option was switched off, or this is a bug."
            )
        changed = {"metric": "mean_abs_diff", "value": diff, "identical": False}
        del before_vol

    report = outlier_report(det, policy, policy_forced=refusal is not None)

    note_bits = []
    if bp.get("enabled"):
        note_bits.append(
            f"Band-passed every in-brain voxel to {high_pass:g}–{low_pass:g} Hz with a "
            f"zero-phase 5th-order Butterworth filter at TR {tr:g} s"
        )
    if len(flagged_idx):
        verb = {"censor": "removed", "spike_regress": "cancelled with one regressor each",
                "flag": "flagged (but kept)"}[policy]
        note_bits.append(f"{len(flagged_idx)} of {n_t} volumes were {verb}")
    else:
        note_bits.append(f"no volume crossed an outlier threshold, so all {n_t} were kept")
    if conf_names:
        note_bits.append(f"{len(conf_names)} confound regressor(s) were removed")
    note = "; ".join(note_bits) + "."

    limitations = [
        "Censoring changes the sampling of your time series. Correlations "
        "computed afterwards are still valid, but spectral measures (ALFF, "
        "coherence) are not — those need evenly spaced data.",
        "Scrubbing does not undo motion; it removes the frames motion ruined. "
        "If half the run is flagged, the answer is not more scrubbing.",
        "DVARS at volume t compares t with t−1, so one bad volume always shows "
        "up as two high DVARS values (t and t+1).",
    ]
    if not det["fd_available"]:
        limitations.append(
            "No realignment parameters were available, so framewise displacement "
            "was not part of this check."
        )

    _tick(1.0, "Denoising complete.")
    return {
        "output_path": str(out_path),
        "status": status,
        "refusal": refusal,
        "metrics": jsonable(metrics),
        "sidecars": sidecars,
        "changed": jsonable(changed),
        "note": note,
        "limitations": limitations,
        "warnings": warnings,
        "outliers": jsonable(report),
        "kept_frames": [int(t) for t in keep_idx] if sample_mask is not None else None,
        "detection": det,          # raw arrays, for the quality check only
        "mask_img": mask_img,      # in-process handoff to the quality check
        "clean_kwargs": {k: v for k, v in clean_kwargs.items()
                         if k not in ("sample_mask", "confounds")},
    }
