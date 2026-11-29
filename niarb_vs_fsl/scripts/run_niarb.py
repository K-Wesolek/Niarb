"""Run Niarb preprocessing on sub-019 with DEFAULT parameters (registry STEP_SPECS).

T1 chain  : bias_field_correction -> skull_stripping -> tissue_segmentation -> normalization
BOLD chain: motion_correction (on raw BOLD, same input as mcflirt) -> spatial_smoothing (fwhm 6)
            + outlier detection (denoising.detect_outliers defaults: FD>0.5 mm, stdDVARS>1.5)
"""
import json, sys, time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "Niarb" / "backend"))

import numpy as np, nibabel as nib
from pipelines.preprocessing import run_preprocessing_pipeline
from preprocessing_meta.registry import STEP_SPECS
from pipelines import denoising as dn
from pipelines._geometry import load_motion_tsv

OUT = ROOT / "niarb_vs_fsl" / "niarb_out"
T1 = ROOT / "sub-019/anat/sub-019_T1w.nii.gz"
BOLD = ROOT / "sub-019/func/sub-019_task-rest_bold.nii.gz"
which = sys.argv[1] if len(sys.argv) > 1 else "all"
log = {}

def step(name, inp, key):
    t = time.time()
    params = dict(STEP_SPECS[name]["default_params"])
    r = run_preprocessing_pipeline(str(inp), name, params, OUT)
    r["_seconds"] = round(time.time() - t, 1)
    r["_params"] = params
    log[key] = r
    print(f"[{key}] {r['_seconds']} s -> {r.get('output_path')}", flush=True)
    return r.get("output_path")

if which in ("all", "t1"):
    bf = step("bias_field_correction", T1, "t1_bias")
    bet = step("skull_stripping", bf, "t1_bet")
    step("tissue_segmentation", bet, "t1_seg")
    step("normalization", bet, "t1_norm")

if which in ("all", "bold"):
    mc = step("motion_correction", BOLD, "bold_mc")
    step("spatial_smoothing", mc, "bold_sm")
    # outlier detection exactly as the Denoising tab does it (defaults)
    img = nib.load(mc)
    data = np.asarray(img.dataobj, dtype=np.float32)
    from pipelines._base import brain_mask_for
    mask = brain_mask_for(img, "fmri_4d")
    Y = data[mask].T
    motion = load_motion_tsv(str(OUT / "sub-019_task-rest_bold_mc_motion.tsv"))
    ol = dn.DEFAULTS["outliers"]
    det = dn.detect_outliers(Y, tr_s=2.0, motion_params=motion,
                             fd_thresh_mm=ol["fd_thresh_mm"],
                             std_dvars_thresh=ol["std_dvars_thresh"],
                             gs_z_thresh=ol["gs_z_thresh"])
    dn.write_outlier_tsv(det, OUT / "sub-019_task-rest_bold_outliers.tsv")
    log["bold_outliers"] = {"n_flagged": int(np.sum(det["flagged"])),
                            "thresholds": {"fd_mm": ol["fd_thresh_mm"], "std_dvars": ol["std_dvars_thresh"]}}
    print("[outliers]", log["bold_outliers"], flush=True)

(OUT / f"niarb_log_{which}.json").write_text(json.dumps(log, indent=2, default=str))
