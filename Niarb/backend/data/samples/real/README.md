# Bundled real datasets

`raw_T1w.nii.gz`, `raw_bold.nii.gz` and `clean_bold_mni.nii.gz` come from
OpenNeuro **ds000003 "Rhyme judgment"** (Xue, G. & Poldrack, R. A.), subject
`sub-01`, released under the **Public Domain Dedication and License (PDDL 1.0)**.
Per the dataset's community norms we acknowledge the OpenfMRI project and NSF
Grant OCI-1131441 (R. Poldrack, PI).

`mni152_brain_2mm.nii.gz` is the skull-stripped MNI152 template shipped with
nilearn (copy of `backend/data/templates/mni152_2mm.nii.gz`).

How each file was derived is scripted in `backend/data/build_real_samples.py`.
