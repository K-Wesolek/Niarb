#!/usr/bin/env bash
# FSL reference, DEFAULT parameters. A failing command is logged and the rest continues.
set -u
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
O=$ROOT/niarb_vs_fsl/fsl_out; mkdir -p $O; cd $O
T1=$ROOT/sub-019/anat/sub-019_T1w.nii.gz
BOLD=$ROOT/sub-019/func/sub-019_task-rest_bold.nii.gz
MNI=$FSLDIR/data/standard/MNI152_T1_2mm_brain
export FSLOUTPUTTYPE=NIFTI_GZ
run(){ echo "+ $*"; local t=$(date +%s); "$@" || echo "!! FAILED ($?): $*"; echo "   ($(( $(date +%s)-t )) s)"; }
{
echo "FSL $(cat $FSLDIR/etc/fslversion)"; echo "AFNI $(3dFWHMx -ver 2>&1 | head -1)"
# T1
run bet $T1 T1_brain -m
run fast -t 1 -B -o T1_fast T1_brain            # -B writes T1_fast_restore (bias-corrected)
run flirt -in T1_brain -ref $MNI -dof 12 -out T1_brain_mni -omat T1_to_mni.mat
# BOLD
run mcflirt -in $BOLD -out bold_mcf -plots -rmsrel -rmsabs
run fsl_motion_outliers -i $BOLD -o fmo_fd_confounds.txt --fd --thresh=0.5 -s fmo_fd.txt -p fmo_fd.png
run fsl_motion_outliers -i $BOLD -o fmo_dvars_confounds.txt --dvars -s fmo_dvars.txt -p fmo_dvars.png
# smoothing: same 6 mm FWHM kernel as Niarb default, applied to the mcflirt output
run fslmaths bold_mcf -s $(python3 -c "print(6/2.3548)") bold_mcf_sm6
} 2>&1
