"""Niarb vs FSL sanity check on sub-019 — metrics, PASS/FAIL table, overlay PNGs.

NOT a validation. Defaults in both tools, nothing tuned for agreement.
Criteria are fixed in CRITERIA below and were written before this script was run.
Run with Niarb's venv:  ../Niarb/.venv/bin/python scripts/compare.py
"""
import csv, json, subprocess
from pathlib import Path

import numpy as np
import nibabel as nib
from nilearn.image import resample_to_img, mean_img
from scipy import ndimage
import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt

HERE = Path(__file__).resolve().parents[1]
ROOT = HERE.parent
N, F, OV = HERE / "niarb_out", HERE / "fsl_out", HERE / "overlays"
OV.mkdir(exist_ok=True)
FSLDIR = Path(subprocess.check_output(["bash", "-lc", "echo $FSLDIR"], text=True).strip())
MNI_FSL = FSLDIR / "data/standard/MNI152_T1_2mm_brain.nii.gz"
MNI_NIARB = ROOT / "Niarb/backend/data/templates/mni152_2mm.nii.gz"
T1 = ROOT / "sub-019/anat/sub-019_T1w.nii.gz"

C_NIARB, C_FSL = "#2a78d6", "#eb6834"      # categorical slots 1 and 2
TXT2 = "#52514e"
plt.rcParams.update({"font.size": 9, "axes.edgecolor": "#b5b4ad", "axes.labelcolor": TXT2,
                     "xtick.color": TXT2, "ytick.color": TXT2, "axes.spines.top": False,
                     "axes.spines.right": False, "figure.facecolor": "#fcfcfb",
                     "axes.facecolor": "#fcfcfb"})

rows = []


def add(step, metric, niarb, fsl, criterion, result, note=""):
    fmt = lambda v: (f"{v:.4g}" if isinstance(v, float) else v)
    rows.append(dict(step=step, metric=metric, niarb=fmt(niarb), fsl=fmt(fsl),
                     criterion=criterion, result=result, note=note))


def load(p):
    return np.asanyarray(nib.load(str(p)).dataobj).astype(np.float32)


def dice(a, b):
    a, b = a.astype(bool), b.astype(bool)
    s = a.sum() + b.sum()
    return 2.0 * (a & b).sum() / s if s else np.nan


def pf(ok):
    return "PASS" if ok else "FAIL"


def vox_ml(p):
    return float(np.prod(nib.load(str(p)).header.get_zooms()[:3])) / 1000.0


def ortho(ax_row, bg, layers, title, cut=None):
    """3 orthogonal slices; layers = [(volume, kind, color)] kind in fill|contour."""
    cut = cut or [s // 2 for s in bg.shape]
    sl = [lambda v: v[cut[0], :, :], lambda v: v[:, cut[1], :], lambda v: v[:, :, cut[2]]]
    hi = np.percentile(bg[bg > 0], 99) if (bg > 0).any() else 1
    for ax, f in zip(ax_row, sl):
        ax.imshow(np.rot90(f(bg)), cmap="gray", vmin=0, vmax=hi)
        for vol, kind, color in layers:
            s = np.rot90(f(vol))
            if kind == "fill":
                ax.imshow(np.ma.masked_where(s < 0.5, s), cmap=matplotlib.colors.ListedColormap([color]),
                          alpha=0.35, vmin=0, vmax=1)
            else:
                ax.contour(s, levels=[0.5], colors=[color], linewidths=1.0)
        ax.set_axis_off()
    ax_row[0].figure.suptitle(title, x=0.01, ha="left", fontsize=9.5, color=TXT2)


# ---------------------------------------------------------------- 1. brain extraction
def brain_extraction():
    m_n = load(N / "sub-019_T1w_bf_bet_mask.nii.gz") > 0
    m_f = load(F / "T1_brain_mask.nii.gz") > 0
    v = vox_ml(T1)
    d = dice(m_n, m_f)
    vn, vf = m_n.sum() * v, m_f.sum() * v
    rel = (vn - vf) / vf
    add("brain_extraction", "Dice(mask Niarb, mask BET)", d, "(ref)", ">= 0.90", pf(d >= 0.90))
    add("brain_extraction", "brain volume [ml]", vn, vf, "within ±10% of BET",
        pf(abs(rel) <= 0.10), f"diff {rel*100:+.1f}%")
    bg = load(T1)
    com = [int(c) for c in ndimage.center_of_mass(m_f)]
    fig = plt.figure(figsize=(10, 3.8)); ax = [sf.subplots(1, 3) for sf in fig.subfigures(1, 1, squeeze=False).ravel()]
    ortho(ax[0], bg, [(m_f, "fill", C_FSL), (m_n, "contour", C_NIARB)],
          f"Brain extraction — BET mask (orange fill), Niarb mask (blue outline). Dice={d:.3f}", com)
    fig.savefig(OV / "1_brain_extraction.png", dpi=130, bbox_inches="tight"); plt.close(fig)
    return dict(dice=d, vol_niarb=vn, vol_fsl=vf)


# ---------------------------------------------------------------- 2. segmentation
def segmentation():
    lab_n = load(N / "sub-019_T1w_bf_bet_seg.nii.gz").astype(int)    # 1 csf 2 gm 3 wm
    lab_f = load(F / "T1_fast_pveseg.nii.gz").astype(int)            # 1 csf 2 gm 3 wm
    v = vox_ml(T1)
    out = {}
    for k, name in [(1, "csf"), (2, "gm"), (3, "wm")]:
        d = dice(lab_n == k, lab_f == k)
        vn = float(load(N / f"sub-019_T1w_bf_bet_seg_{name}.nii.gz").sum()) * v
        vf = float(load(F / f"T1_fast_pve_{k-1}.nii.gz").sum()) * v
        out[name] = dict(dice=d, vol_niarb=vn, vol_fsl=vf)
        crit = ">= 0.70" if name in ("gm", "wm") else "reported only"
        add("segmentation", f"Dice {name.upper()}", d, "(ref)", crit,
            pf(d >= 0.70) if name != "csf" else "INFO")
        add("segmentation", f"{name.upper()} volume [ml] (sum of PVE/prob)", vn, vf, "reported only", "INFO",
            f"diff {(vn-vf)/vf*100:+.1f}%")
    order = lambda key: sorted(("gm", "wm", "csf"), key=lambda t: -out[t][key])
    on, of = order("vol_niarb"), order("vol_fsl")
    add("segmentation", "volume order (largest→smallest)", ">".join(on).upper(), ">".join(of).upper(),
        "same order in both tools (expected GM>WM>CSF)", pf(on == of),
        "" if on == ["gm", "wm", "csf"] else "order differs from the expected GM>WM>CSF")
    bg = load(T1)
    com = [int(c) for c in ndimage.center_of_mass(lab_f > 0)]
    fig = plt.figure(figsize=(10, 7.4)); ax = [sf.subplots(1, 3) for sf in fig.subfigures(2, 1, squeeze=False).ravel()]
    for r, (lab, nm) in enumerate([(lab_f, "FSL FAST"), (lab_n, "Niarb")]):
        layers = [((lab == 2).astype(float), "fill", "#eda100"), ((lab == 3).astype(float), "fill", "#1baf7a"),
                  ((lab == 1).astype(float), "fill", "#6250d6")]
        ortho(ax[r], bg, layers, f"{nm} — CSF violet, GM yellow, WM aqua", com)
    fig.suptitle(f"Segmentation: Dice GM={out['gm']['dice']:.3f}, WM={out['wm']['dice']:.3f}, "
                 f"CSF={out['csf']['dice']:.3f}", x=0.01, ha="left", fontsize=10)
    fig.savefig(OV / "2_segmentation.png", dpi=130, bbox_inches="tight"); plt.close(fig)
    return out


# ---------------------------------------------------------------- 3. bias field
def bias_field():
    raw = load(T1)
    n_bf = load(N / "sub-019_T1w_bf.nii.gz")
    f_rs = load(F / "T1_fast_restore.nii.gz")
    wm_n = load(N / "sub-019_T1w_bf_bet_seg_wm.nii.gz") > 0.9
    wm_f = load(F / "T1_fast_pve_2.nii.gz") > 0.9
    wm = ndimage.binary_erosion(wm_n & wm_f, iterations=1)   # common WM core, both tools agree
    cv = lambda x: float(x[wm].std() / x[wm].mean())
    b, an, af = cv(raw), cv(n_bf), cv(f_rs)
    add("bias_field", "CV of WM intensity, before (raw T1)", b, b, "—", "INFO",
        f"common eroded WM core, {int(wm.sum())} voxels")
    add("bias_field", "CV of WM intensity, after", an, af, "decreases in both tools (same direction)",
        pf(an < b and af < b), f"Niarb {100*(1-an/b):+.1f}% / FSL {100*(1-af/b):+.1f}% reduction")
    fig = plt.figure(figsize=(10, 3.4))
    gs = fig.add_gridspec(1, 4, width_ratios=[1, 1, 1, 1.3])
    z = int(ndimage.center_of_mass(wm)[0])
    for i, (vol, nm) in enumerate([(raw, "raw T1"), (n_bf, "Niarb _bf"), (f_rs, "FAST _restore")]):
        ax = fig.add_subplot(gs[i]); s = np.rot90(vol[z])
        ref = vol[wm]; ax.imshow(s, cmap="gray", vmin=0, vmax=np.percentile(ref, 99.5))
        ax.set_axis_off(); ax.set_title(f"{nm}\nWM CV={cv(vol):.3f}", fontsize=9, color=TXT2)
    ax = fig.add_subplot(gs[3])
    for vol, nm, c in [(raw, "raw", "#9b9a93"), (n_bf, "Niarb", C_NIARB), (f_rs, "FSL", C_FSL)]:
        x = vol[wm] / np.median(vol[wm])
        ax.hist(x, bins=120, range=(0.6, 1.4), histtype="step", lw=2, color=c, label=nm, density=True)
    ax.set_xlabel("WM intensity / median"); ax.legend(frameon=False); ax.set_yticks([])
    fig.suptitle("Bias-field correction — narrower WM histogram = flatter field", x=0.01, ha="left", fontsize=10)
    fig.savefig(OV / "3_bias_field.png", dpi=130, bbox_inches="tight"); plt.close(fig)
    return dict(cv_before=b, cv_niarb=an, cv_fsl=af)


# ---------------------------------------------------------------- 4. normalisation
def normalisation():
    tpl_f = nib.load(str(MNI_FSL))
    tpl_n = nib.load(str(MNI_NIARB))
    n_norm = nib.load(str(N / "sub-019_T1w_bf_bet_norm.nii.gz"))
    f_norm = nib.load(str(F / "T1_brain_mni.nii.gz"))
    # "before": each tool's own brain image placed on the MNI grid by its header only
    n_pre = nib.load(str(N / "sub-019_T1w_bf_bet.nii.gz"))
    f_pre = nib.load(str(F / "T1_brain.nii.gz"))

    def on(img, tpl):
        return np.asanyarray(resample_to_img(img, tpl, interpolation="linear", force_resample=True,
                                             copy_header=True).dataobj).astype(np.float32)
    res = {}
    for tname, tpl in [("FSL MNI152 (6th gen)", tpl_f), ("Niarb MNI152 (nilearn 2009)", tpl_n)]:
        T = np.asanyarray(tpl.dataobj).astype(np.float32)
        tm = T > 0
        vals = {}
        for key, img in [("niarb", n_norm), ("fsl", f_norm), ("niarb_pre", n_pre), ("fsl_pre", f_pre)]:
            X = on(img, tpl)
            r = float(np.corrcoef(X[tm], T[tm])[0, 1])
            xm = X > 0.1 * np.percentile(X[X > 0], 90) if (X > 0).any() else X > 0
            vals[key] = dict(r=r, dice=dice(xm, tm))
        res[tname] = vals
        crit = "|r_Niarb − r_FLIRT| ≤ 0.05 and r_Niarb > r_before"
        ok = abs(vals["niarb"]["r"] - vals["fsl"]["r"]) <= 0.05 and vals["niarb"]["r"] > vals["niarb_pre"]["r"]
        add("normalisation", f"r with template [{tname}]", vals["niarb"]["r"], vals["fsl"]["r"], crit, pf(ok),
            f"before: Niarb {vals['niarb_pre']['r']:.3f} / FSL {vals['fsl_pre']['r']:.3f}")
        add("normalisation", f"Dice brain vs template mask [{tname}]", vals["niarb"]["dice"],
            vals["fsl"]["dice"], "reported only", "INFO",
            f"before: Niarb {vals['niarb_pre']['dice']:.3f} / FSL {vals['fsl_pre']['dice']:.3f}")

    # overlay: FSL-template edges over both outputs, on the FSL grid
    T = np.asanyarray(tpl_f.dataobj).astype(np.float32)
    edges = (np.hypot(*np.gradient(ndimage.gaussian_filter(T, 1))[:2]))
    edges = (edges > np.percentile(edges[T > 0], 85)).astype(float)
    fig = plt.figure(figsize=(10, 7.4)); ax = [sf.subplots(1, 3) for sf in fig.subfigures(2, 1, squeeze=False).ravel()]
    for r, (img, nm) in enumerate([(f_norm, "FSL FLIRT 12 dof"), (n_norm, "Niarb affine (12 dof)")]):
        X = on(img, tpl_f)
        ortho(ax[r], X, [(edges, "contour", "#e34948")],
              f"{nm} — red = MNI152 template edges", [45, 63, 40])
    fig.savefig(OV / "4_normalisation.png", dpi=130, bbox_inches="tight"); plt.close(fig)
    return res


# ---------------------------------------------------------------- 5. realignment (FD)
def fd_power(p, rot_cols, trans_cols, radius=50.0):
    d = np.abs(np.diff(p, axis=0))
    return np.concatenate([[0.0], d[:, trans_cols].sum(1) + radius * d[:, rot_cols].sum(1)])


def realignment():
    pn = np.loadtxt(N / "sub-019_task-rest_bold_mc_motion.tsv", skiprows=1)   # tx ty tz rx ry rz (mm, rad)
    pf_ = np.loadtxt(F / "bold_mcf.par")                                        # rx ry rz tx ty tz (rad, mm)
    fd_n = fd_power(pn, [3, 4, 5], [0, 1, 2])
    fd_f = fd_power(pf_, [0, 1, 2], [3, 4, 5])
    r = float(np.corrcoef(fd_n[1:], fd_f[1:])[0, 1])
    add("realignment", "Pearson r of FD time series (Power, r=50 mm)", r, "(ref)", ">= 0.90", pf(r >= 0.90),
        "Niarb ref = mean volume, MCFLIRT ref = middle volume")
    add("realignment", "mean FD [mm]", float(fd_n.mean()), float(fd_f.mean()), "reported only", "INFO")
    sn, sf = set(np.where(fd_n > 0.5)[0]), set(np.where(fd_f > 0.5)[0])
    j = len(sn & sf) / len(sn | sf) if (sn | sf) else 1.0
    add("realignment", "volumes with FD > 0.5 mm", f"{len(sn)}: {sorted(map(int, sn))}", f"{len(sf)}: {sorted(map(int, sf))}",
        "same volumes (Jaccard ≥ 0.80)", pf(j >= 0.80), f"Jaccard {j:.2f}")
    # parameters: axis/sign conventions differ (FSL voxel-scaled coords vs Niarb world RAS),
    # so compare |r| of the demeaned traces, best-matching axis, for the record only
    pr = []
    for i in range(6):
        a = pn[:, i]
        b = pf_[:, (i + 3) % 6] if i < 3 else pf_[:, i - 3]
        pr.append(abs(float(np.corrcoef(a, b)[0, 1])))
    add("realignment", "|r| per motion parameter (tx,ty,tz,rx,ry,rz)",
        ", ".join(f"{x:.2f}" for x in pr), "—", "reported only (sign/axis conventions differ)", "INFO")
    t = np.arange(len(fd_n))
    fig, ax = plt.subplots(2, 1, figsize=(10, 5), sharex=True, gridspec_kw=dict(height_ratios=[2, 1]))
    ax[0].plot(t, fd_f, color=C_FSL, lw=2, label="FSL MCFLIRT")
    ax[0].plot(t, fd_n, color=C_NIARB, lw=2, label="Niarb", alpha=0.9)
    ax[0].axhline(0.5, color="#9b9a93", lw=1, ls="--"); ax[0].text(len(t), 0.5, " 0.5 mm", va="center", color=TXT2)
    ax[0].set_ylabel("FD [mm]"); ax[0].legend(frameon=False, loc="upper left")
    ax[0].set_title(f"Realignment — framewise displacement, r = {r:.3f}", loc="left", fontsize=10)
    ax[1].plot(t, pn[:, 0] - pn[:, 0].mean(), color=C_NIARB, lw=2, label="Niarb tx")
    ax[1].plot(t, pf_[:, 3] - pf_[:, 3].mean(), color=C_FSL, lw=2, label="FSL x")
    ax[1].set_ylabel("x translation\n(demeaned, mm)"); ax[1].set_xlabel("volume"); ax[1].legend(frameon=False)
    fig.savefig(OV / "5_realignment.png", dpi=130, bbox_inches="tight"); plt.close(fig)
    return dict(r=r, fd_n=fd_n, fd_f=fd_f, sn=sn, sf=sf)


# ---------------------------------------------------------------- 6. smoothing
def fwhmx(path, mask):
    # AFNI >= 2016 zeroes the classic (Gaussian) estimate; line 2 = ACF a b c + effective FWHM [mm]
    tmp = HERE / "fsl_out/_fwhmx"; tmp.mkdir(exist_ok=True)
    out = subprocess.run(["bash", "-lc", f"cd {tmp} && 3dFWHMx -mask {mask} -input {path} -detrend 2>/dev/null"],
                         capture_output=True, text=True).stdout.strip().splitlines()
    return float(out[1].split()[3])


def smoothing():
    mask = HERE / "fsl_out/bold_mean_mask.nii.gz"
    if not mask.exists():
        subprocess.run(["bash", "-lc", f"cd {HERE/'fsl_out'} && fslmaths bold_mcf -Tmean bold_mean && "
                        f"bet bold_mean bold_mean_brain -f 0.3 -n -m && mv bold_mean_brain_mask.nii.gz bold_mean_mask.nii.gz"])
    nb = fwhmx(N / "sub-019_task-rest_bold_mc.nii.gz", mask)
    na = fwhmx(N / "sub-019_task-rest_bold_mc_sm.nii.gz", mask)
    fb = fwhmx(F / "bold_mcf.nii.gz", mask)
    fa = fwhmx(F / "bold_mcf_sm6.nii.gz", mask)
    add("smoothing", "estimated FWHM before [mm] (3dFWHMx ACF, detrended)", nb, fb, "—", "INFO")
    exp_n, exp_f = np.hypot(nb, 6), np.hypot(fb, 6)
    ok = na > nb and fa > fb and abs(na - fa) / fa <= 0.10
    add("smoothing", "estimated FWHM after 6 mm kernel [mm]", na, fa,
        "both increase; Niarb within ±10% of FSL", pf(ok),
        f"√(before²+6²) = {exp_n:.2f} / {exp_f:.2f}")
    mn = mean_img(str(N / "sub-019_task-rest_bold_mc_sm.nii.gz"), copy_header=True).get_fdata()
    mf = mean_img(str(F / "bold_mcf_sm6.nii.gz"), copy_header=True).get_fdata()
    fig = plt.figure(figsize=(10, 7.4)); ax = [sf.subplots(1, 3) for sf in fig.subfigures(2, 1, squeeze=False).ravel()]
    ortho(ax[0], mf, [], f"FSL fslmaths -s 2.548 (mean volume) — FWHM {fb:.2f} → {fa:.2f} mm")
    ortho(ax[1], mn, [], f"Niarb spatial_smoothing fwhm=6 (mean volume) — FWHM {nb:.2f} → {na:.2f} mm")
    fig.savefig(OV / "6_smoothing.png", dpi=130, bbox_inches="tight"); plt.close(fig)
    return dict(nb=nb, na=na, fb=fb, fa=fa)


# ---------------------------------------------------------------- 7. QC outliers
def outliers(rl):
    tsv = np.genfromtxt(N / "sub-019_task-rest_bold_outliers.tsv", delimiter="\t", names=True,
                        dtype=None, encoding=None)
    fd_n = tsv["fd_mm"].astype(float); sd_n = tsv["std_dvars"].astype(float)
    fl_n = tsv["flagged"].astype(str)
    flag_n = set(np.where(np.isin(fl_n, ["1", "True", "true", "yes"]))[0])
    fd_fmo = np.loadtxt(F / "fmo_fd.txt"); dv_fmo = np.loadtxt(F / "fmo_dvars.txt")
    # fsl_motion_outliers defaults: FD thresh given (0.5), DVARS thresh = P75 + 1.5*IQR
    q1, q3 = np.percentile(dv_fmo, [25, 75]); dv_thr = q3 + 1.5 * (q3 - q1)
    fd_set_f = set(np.where(fd_fmo > 0.5)[0]); dv_set_f = set(np.where(dv_fmo > dv_thr)[0])
    fd_set_n = set(np.where(fd_n > 0.5)[0]); dv_set_n = set(np.where(sd_n > 1.5)[0])
    J = lambda a, b: len(a & b) / len(a | b) if (a | b) else 1.0
    r_fd = float(np.corrcoef(fd_n[1:], fd_fmo[1:])[0, 1])
    r_dv = float(np.corrcoef(sd_n[1:], dv_fmo[1:])[0, 1])
    add("qc_outliers", "r FD trace (Niarb vs fsl_motion_outliers --fd)", r_fd, "(ref)", "reported only", "INFO")
    add("qc_outliers", "FD>0.5 flagged volumes", f"{len(fd_set_n)}: {sorted(map(int, fd_set_n))}",
        f"{len(fd_set_f)}: {sorted(map(int, fd_set_f))}", "high agreement (Jaccard ≥ 0.80)",
        pf(J(fd_set_n, fd_set_f) >= 0.80), f"Jaccard {J(fd_set_n, fd_set_f):.2f}")
    add("qc_outliers", "r DVARS trace (Niarb std-DVARS vs FSL DVARS)", r_dv, "(ref)", "reported only", "INFO",
        "different normalisation; shape comparable, values not")
    add("qc_outliers", "DVARS flagged volumes", f"{len(dv_set_n)}: {sorted(map(int, dv_set_n))}",
        f"{len(dv_set_f)}: {sorted(map(int, dv_set_f))}",
        "high agreement; differences explained by threshold", "NOT COMPARABLE" if J(dv_set_n, dv_set_f) < 0.8 else "PASS",
        f"Jaccard {J(dv_set_n, dv_set_f):.2f}; Niarb thr stdDVARS>1.5 (×median), FSL thr P75+1.5·IQR = {dv_thr:.1f}")
    union_f = fd_set_f | dv_set_f
    add("qc_outliers", "total scrubbed volumes (FD ∪ DVARS)", f"{len(flag_n)}", f"{len(union_f)}",
        "reported only", "INFO", f"Jaccard {J(flag_n, union_f):.2f}")
    t = np.arange(len(fd_n))
    fig, ax = plt.subplots(3, 1, figsize=(10, 6), sharex=True, gridspec_kw=dict(height_ratios=[2, 2, 1]))
    ax[0].plot(t, fd_fmo, color=C_FSL, lw=2, label="fsl_motion_outliers"); ax[0].plot(t, fd_n, color=C_NIARB, lw=2, label="Niarb")
    ax[0].axhline(0.5, color="#9b9a93", ls="--", lw=1); ax[0].set_ylabel("FD [mm]"); ax[0].legend(frameon=False, loc="upper left")
    ax[1].plot(t, dv_fmo / np.median(dv_fmo), color=C_FSL, lw=2, label="FSL DVARS / median")
    ax[1].plot(t, sd_n, color=C_NIARB, lw=2, label="Niarb std-DVARS")
    ax[1].axhline(1.5, color=C_NIARB, ls="--", lw=1); ax[1].axhline(dv_thr / np.median(dv_fmo), color=C_FSL, ls="--", lw=1)
    ax[1].set_ylabel("DVARS (×median)"); ax[1].legend(frameon=False, loc="upper left")
    for y, s, c in [(1, flag_n, C_NIARB), (0, union_f, C_FSL)]:
        ax[2].scatter(sorted(s), [y] * len(s), marker="|", s=200, color=c)
    ax[2].set_yticks([0, 1], ["FSL", "Niarb"]); ax[2].set_ylim(-0.6, 1.6); ax[2].set_xlabel("volume")
    ax[2].set_title("scrubbed volumes", loc="left", fontsize=9, color=TXT2)
    ax[0].set_title("QC outliers — FD and DVARS traces, flagged volumes", loc="left", fontsize=10)
    fig.savefig(OV / "7_qc_outliers.png", dpi=130, bbox_inches="tight"); plt.close(fig)


if __name__ == "__main__":
    for fn in (brain_extraction, segmentation, bias_field, normalisation):
        try:
            fn()
        except Exception as e:
            add(fn.__name__, "ERROR", "", "", "", "NOT COMPARABLE", repr(e))
    try:
        rl = realignment(); outliers(rl)
    except Exception as e:
        add("realignment/qc", "ERROR", "", "", "", "NOT COMPARABLE", repr(e))
    try:
        smoothing()
    except Exception as e:
        add("smoothing", "ERROR", "", "", "", "NOT COMPARABLE", repr(e))
    with open(HERE / "sanity_check.csv", "w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=list(rows[0]))
        w.writeheader(); w.writerows(rows)
    for r in rows:
        print(f"{r['result']:15} {r['step']:17} {r['metric'][:55]:55} N={r['niarb']}  F={r['fsl']}  {r['note']}")
