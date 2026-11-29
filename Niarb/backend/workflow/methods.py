"""
The methods paragraph of a pipeline — built only from what was recorded.

One implementation serves the wizard's report, the HTML report in
``<work>/report/`` and the notebook, so the three can never disagree.
"""
from __future__ import annotations

__all__ = ["methods_text"]


def _num(v, d: int = 2) -> str:
    return f"{float(v):.{d}f}" if isinstance(v, (int, float)) and not isinstance(v, bool) else "—"


def methods_text(m: dict) -> str:
    steps = m.get("steps") or {}

    def rec(sid):
        r = steps.get(sid)
        return r if r and r.get("status") == "done" else None

    def p(sid):
        return (rec(sid) or {}).get("resolved_params") or {}

    def met(sid):
        return (rec(sid) or {}).get("metrics") or {}

    parts = []
    if rec("s1"):
        parts.append("corrected for intensity non-uniformity by alternating a three-class "
                     "intensity model with a Gaussian-smoothed bias estimate "
                     f"(σ = {p('s1').get('sigma_mm', 25)} mm; white-matter intensity spread "
                     f"{_num(met('s1').get('wm_cv_before'), 3)} → {_num(met('s1').get('wm_cv_after'), 3)})")
    if rec("s2"):
        parts.append("skull-stripped by carrying the MNI152 brain mask onto the scan with a "
                     f"12-parameter affine transform (mask level {p('s2').get('template_threshold', 0.5)}; "
                     f"brain volume {_num(met('s2').get('brain_volume_ml'), 0)} ml)")
    if rec("s3"):
        parts.append("segmented into grey matter, white matter and CSF with a three-class "
                     "Gaussian mixture weighted by MNI152 tissue priors")
    if rec("s4"):
        parts.append("and normalised to MNI152 space with a 12-parameter affine transform "
                     f"(Dice with the MNI brain mask {_num(met('s4').get('dice_with_mni_mask_after'))})")
    text = f"The T1-weighted image was {', '.join(parts)}. " if parts else ""

    f = []
    if rec("f1"):
        f.append(f"realigned to the {p('f1').get('reference_volume', 'mean')} volume with a "
                 "rigid-body (6-parameter) transform (mean framewise displacement "
                 f"{_num(met('f1').get('mean_fd_mm'))} mm; Power et al., 2012)")
    if rec("f2"):
        if p("f2").get("fixed_path") == "template":
            f.append("coregistered to the MNI152 template (no T1 available)")
        elif met("f2").get("coreg_method") == "bbr":
            f.append("coregistered to the brain-extracted T1 (6 parameters, header only) by "
                     "mutual information refined with boundary-based registration on the T1 "
                     f"white-matter surface (BBR cost {_num(met('f2').get('bbr_cost_after'), 3)}; "
                     "Greve & Fischl, 2009)")
        else:
            f.append("coregistered to the brain-extracted T1 by maximising normalised mutual "
                     "information (6 parameters, header only)")
    if rec("f3"):
        how = ("applying the T1-to-MNI transform" if met("f3").get("mode") == "transform"
               else "reslicing")
        f.append(f"brought into MNI space by {how} at "
                 f"{p('f3').get('target_resolution_mm', 3)} mm")
    if rec("f4"):
        f.append(f"and smoothed with a {p('f4').get('fwhm', 6)} mm FWHM Gaussian kernel")
    if f:
        text += f"The functional run was {', '.join(f)}. "

    last = next((s for s in ("d3", "d2", "d1") if rec(s)), None)
    if last:
        mm = met(last)
        cols = [c for c in (mm.get("confound_columns") or []) if not str(c).startswith("spike_")]
        band = mm.get("band_hz")
        bits = []
        if cols:
            bits.append(f"{len(cols)} confound regressors ({', '.join(cols)}) were removed")
        if band and band[0] and band[1]:
            bits.append(f"the data and the regressors were band-pass filtered to "
                        f"{band[0]:g}–{band[1]:g} Hz (Butterworth)")
        if rec("d3"):
            o = (p("d3").get("outliers") or {})
            bits.append(f"{mm.get('n_flagged', 0)} of {mm.get('n_volumes')} volumes "
                        f"({mm.get('pct_flagged')}%) with framewise displacement > "
                        f"{o.get('fd_thresh_mm', 0.5)} mm or std-DVARS > "
                        f"{o.get('std_dvars_thresh', 1.5)} were "
                        + ("censored" if mm.get("policy") == "censor" else
                           "modelled with one regressor each"))
        text += ("Denoising was run in nilearn's signal.clean in one pass in the order "
                 "detrend, interpolation over flagged volumes, filtering, censoring, "
                 "regression (Power et al., 2014; Lindquist et al., 2019): "
                 + "; ".join(bits)
                 + f", leaving {mm.get('clean_minutes')} min of data and "
                   f"{mm.get('tdof_remaining')} temporal degrees of freedom. ")

    skipped = [(sid, r) for sid, r in steps.items() if r.get("status") == "skipped"]
    if skipped:
        from workflow.graph import BY_ID

        text += "Skipped by choice: " + "; ".join(
            f"{BY_ID[sid]['title'] if sid in BY_ID else sid} "
            f"({(r.get('skip') or {}).get('text', '')})" for sid, r in skipped) + ". "
    sw = m.get("software") or {}
    text += (f"All steps ran in Niarb {sw.get('niarb', '')} (Python {sw.get('python')}, numpy "
             f"{sw.get('numpy')}, scipy {sw.get('scipy')}, nibabel {sw.get('nibabel')}, nilearn "
             f"{sw.get('nilearn')}, scikit-learn {sw.get('sklearn')}); every input and output "
             "is identified by its SHA-256 hash in niarb_pipeline.json.")
    return text[0].upper() + text[1:] if text else text
