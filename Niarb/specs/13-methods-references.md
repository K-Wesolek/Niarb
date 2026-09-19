# 13 · Method → citation map

A Methods section written from `specs/` needs one citation per method. This chapter maps
every algorithm Niarb implements, and every asset it bundles, to the work it comes from.

> **Verification note.** Entries marked **[verify]** are the ones whose full bibliographic
> details you should check against the publisher before submission (volume/page/DOI). The
> citations **quoted verbatim in the code** — Power 2012, Power 2014, Lindquist 2018, Murphy
> 2009, Studholme 1999, Sled 1998, Friedman & Glover 2006 — are the ones the implementation
> itself names in its `references` fields and docstrings.

## 13.1 Cited inside the implementation

| Method in Niarb | Where | Citation as written in the code |
|---|---|---|
| Framewise displacement (`FD = Σ\|Δtrans\| + 50 mm·Σ\|Δrot\|`) | `pipelines/_geometry.py`, `qc/steps.py::qc_motion_correction` | Power et al. 2012, *NeuroImage* 59:2142 |
| DVARS | `qc/steps.py::qc_quality_check`, `pipelines/denoising.py` | Power et al. 2012, *NeuroImage* 59:2142 |
| Scrubbing order (interpolate → filter → censor), neighbour padding | `pipelines/denoising.py`, `snippets.denoise_snippet` | Power et al. 2014 |
| Filtering confounds with the same filter as the signal | `pipelines/denoising.py` module docstring, denoise snippet | Lindquist et al. 2018 |
| Global signal regression forces negative correlations | `pipelines/denoising.py::build_confounds` (user-facing note) | Murphy et al. 2009 |
| Normalised mutual information cost | `pipelines/_geometry.py::nmi`, `qc_coregistration` | Studholme et al. 1999, *Pattern Recognition* 32:71 |
| N3-style bias correction | `qc/steps.py::qc_bias_field_correction` | Sled et al. 1998, *IEEE TMI* 17:87 |
| fBIRN QA conventions (tSNR bands) | `qc/steps.py::qc_quality_check` | Friedman & Glover 2006, *JMRI* 23:827 |

## 13.2 Methods implemented, with their standard references

| Method | Implementation | Reference **[verify]** |
|---|---|---|
| Rigid-body realignment by inverse-compositional Lucas–Kanade | `steps_align.motion_correction` + `_geometry.build_design/estimate_rigid6` | Baker & Matthews 2004, *IJCV* 56:221 ("Lucas–Kanade 20 Years On"); the rigid-body motion-correction framing: Friston et al. 1995, *HBM* 3:165 |
| Slice-timing correction by Fourier phase shift | `steps_temporal.slice_timing_fft` | Sladky et al. 2011, *NeuroImage* 58:588 (slice-timing effects); the sinc/Fourier-shift approach as used in SPM |
| Affine registration by Powell optimisation of an MI criterion | `steps_align._estimate_affine` | Powell 1964, *Computer Journal* 7:155 (the optimiser); Maes et al. 1997, *IEEE TMI* 16:187 (MI registration); Studholme 1999 (NMI) |
| Gaussian-mixture tissue classification | `steps_spatial.tissue_segmentation` (`sklearn.mixture.GaussianMixture`) | Dempster et al. 1977 (EM); for the neuroimaging framing: Ashburner & Friston 2005, *NeuroImage* 26:839 (unified segmentation) — cited as the *contrast*, since Niarb does not implement it |
| Gaussian spatial smoothing | `nilearn.image.smooth_img` | standard; see the nilearn citation below |
| Zero-phase Butterworth band-pass | `nilearn.signal.clean(filter="butterworth")`, `scipy.signal.sosfiltfilt` | Butterworth 1930; the resting-state band 0.01–0.10 Hz: Biswal et al. 1995, *MRM* 34:537 |
| CompCor-style high-variance confounds | `nilearn.image.high_variance_confounds` | Behzadi et al. 2007, *NeuroImage* 37:90 |
| Seed-based functional connectivity | `pipelines/voxel_analysis.seed_voxel_correlation` | Biswal et al. 1995, *MRM* 34:537; Fox & Raichle 2007, *Nat Rev Neurosci* 8:700 |
| Partial correlation / precision connectivity | `nilearn.connectome.ConnectivityMeasure` (+ `GraphicalLassoCV`) | Smith et al. 2011, *NeuroImage* 54:875 (network modelling); Friedman et al. 2008, *Biostatistics* 9:432 (graphical lasso) |
| Region × region connectivity over a parcellation | `pipelines/atlas_connectivity.py` | Varoquaux & Craddock 2013, *NeuroImage* 80:405 |
| Graph measures (degree, clustering, path length) | `pipelines/connectivity._run_graph_measures` | Rubinov & Sporns 2010, *NeuroImage* 52:1059 |
| Volume-to-surface sampling | `nilearn.surface.vol_to_surf` | see the nilearn citation |
| Carpet plot | `nilearn.plotting.plot_carpet` in `qc_denoising` | Power 2017, *NeuroImage* 154:150 ("A simple but useful way to assess fMRI scan qualities") |

## 13.3 Atlases and templates

| Asset | Reference **[verify]** |
|---|---|
| AAL (116 regions) | Tzourio-Mazoyer et al. 2002, *NeuroImage* 15:273 |
| AICHA (192 homotopic regions) | Joliot et al. 2015, *J Neurosci Methods* 254:46 |
| Harvard-Oxford cortical | Desikan et al. 2006, *NeuroImage* 31:968 (the parcellation protocol); distributed with FSL (Jenkinson et al. 2012, *NeuroImage* 62:782) |
| Destrieux cortical parcellation (148) | Destrieux et al. 2010, *NeuroImage* 53:1 |
| Yeo 7/17 resting-state networks | Yeo et al. 2011, *J Neurophysiol* 106:1125 |
| NatBrainLab white-matter tracts | Catani & Thiebaut de Schotten 2008, *Cortex* 44:1105 (tract atlas) |
| MNI152 template | Fonov et al. 2011, *NeuroImage* 54:313 |
| fsaverage / fsaverage5 surface | Fischl et al. 1999, *HBM* 8:272 (FreeSurfer surface-based analysis) |
| MRIcroGL (the distribution the AAL/AICHA/NatBrainLab copies came from) | Rorden & Brett 2000, *Behavioural Neurology* 12:191 (MRIcro lineage); software: `github.com/rordenlab/MRIcroGL` |

## 13.4 Datasets

| Dataset | Citation |
|---|---|
| OpenNeuro **ds000003** "Rhyme judgment" — `raw_T1w`, `raw_bold`, `clean_bold_mni` | Xue, G. & Poldrack, R. A.; distributed under **PDDL 1.0**. Acknowledge the OpenfMRI project and **NSF Grant OCI-1131441** (R. Poldrack, PI), per the dataset's community norms. Original study: Xue & Poldrack 2007, *J Cogn Neurosci* 19:1643 **[verify]** |
| nilearn *development_fmri* subset (5 subjects) | Richardson et al. 2018, *Nature Communications* 9:1027 **[verify]**; distributed via nilearn |

## 13.5 Software to cite

| Package | Version used | Citation **[verify]** |
|---|---|---|
| nilearn | 0.12.1 | Abraham et al. 2014, *Frontiers in Neuroinformatics* 8:14 |
| nibabel | 5.3.2 | Brett et al., nibabel (Zenodo DOI for the matching release) |
| NumPy | 2.2.6 | Harris et al. 2020, *Nature* 585:357 |
| SciPy | 1.14.1 | Virtanen et al. 2020, *Nature Methods* 17:261 |
| scikit-learn | 1.7.2 | Pedregosa et al. 2011, *JMLR* 12:2825 |
| scikit-image | 0.25.2 | van der Walt et al. 2014, *PeerJ* 2:e453 |
| Matplotlib | 3.9.2 | Hunter 2007, *CiSE* 9:90 |
| pandas | 2.2.3 | McKinney 2010, *Proc. SciPy*; Zenodo DOI for the release |
| FastAPI / Starlette / uvicorn | 0.115.6 / 0.41.3 / 0.34.0 | software, cite by URL and version |
| NiiVue | 0.68.1 | Hanayik et al., *NiiVue* — cite the project's current recommended reference and the version **[verify]** |
| three.js, React, Vite, Electrobun, Zustand, Recharts | see `10-dependencies.md` | software, cite by URL and version |

## 13.6 Comparison tools mentioned in the text

| Tool | Citation **[verify]** |
|---|---|
| FSL | Jenkinson et al. 2012, *NeuroImage* 62:782 |
| SPM | Penny, Friston, Ashburner, Kiebel & Nichols (eds.) 2011, *Statistical Parametric Mapping* |
| AFNI | Cox 1996, *Computers and Biomedical Research* 29:162 |
| fMRIPrep | Esteban et al. 2019, *Nature Methods* 16:111 |
| ANTs / SyN | Avants et al. 2008, *Medical Image Analysis* 12:26 |
| FSL FNIRT | Andersson, Jenkinson & Smith 2007, FMRIB technical report TR07JA2 |
| FSL BET | Smith 2002, *HBM* 17:143 |
| FSL FAST | Zhang, Brady & Smith 2001, *IEEE TMI* 20:45 |
| ITK N4 | Tustison et al. 2010, *IEEE TMI* 29:1310 |
| FSL topup | Andersson, Skare & Ashburner 2003, *NeuroImage* 20:870 |

## 13.7 Suggested Methods paragraph skeleton

> Data were processed in Niarb (version 1.0.0), an offline desktop application implemented in
> Python 3.10 (FastAPI backend) and TypeScript (React/Electrobun frontend). All preprocessing
> is performed with nibabel 5.3.2, NumPy 2.2.6, SciPy 1.14.1, nilearn 0.12.1 and
> scikit-learn 1.7.2; no external neuroimaging binaries are used.
> Functional runs were corrected for head motion by six-parameter rigid-body realignment
> (inverse-compositional Gauss–Newton estimation, cubic-spline resampling), with framewise
> displacement computed after Power et al. (2012). Slice-timing differences were removed by a
> Fourier phase shift to the median slice acquisition time. Brain masks were estimated with
> nilearn's EPI/whole-brain estimators, with a data-driven fallback when the estimated mask
> covered less than 2 % or more than 90 % of the field of view. Images were brought into
> MNI152 space by linear resampling (4D) or a staged 6→9→12-DOF affine fit (3D); no
> non-linear warping was applied. Volumes were smoothed with a 6 mm FWHM Gaussian kernel.
> Time series were denoised in a single `nilearn.signal.clean` call performing linear
> detrending, cubic-spline interpolation over censored frames, a zero-phase Butterworth
> band-pass of 0.01–0.10 Hz applied identically to signals and confounds (Lindquist et al.,
> 2018), frame censoring and confound regression, in that order (Power et al., 2014). Frames
> were flagged when framewise displacement exceeded 0.5 mm or standardised DVARS exceeded
> 1.5. Functional connectivity was computed as the Pearson correlation between mean regional
> time series extracted with `NiftiLabelsMasker` over the *[atlas]* parcellation.
> All processing steps, parameters and measured quality metrics were recorded automatically
> and exported as a runnable notebook.
