# Niarb repolish — machine-readable task list

Legend: `id | phase | area | task | key files | verification`
Full rationale in `RESEARCH.md` (same directory). Order = recommended execution order.

## Phase 0 — foundations & cleanup
- P0-1 | infra | Use `/usr/bin/python3.10` everywhere; add `run_backend.sh`; delete `run_venv.sh` | `run_backend.sh`, `src/bun/index.ts:31-35` | `curl localhost:8645/atlas/list` returns JSON
- P0-2 | infra | Delete `.venv/`, `venv/`, `backend/venv/`, `build/`, `dist/`, `unity-brain/`, `assets/`, `backend/data/atlases/*.bak` | — | repo builds; `bun run hmr` works
- P0-3 | infra | Add `backend/requirements.txt` + README "Running Niarb" (note `bun run dev` segfaults) | `backend/requirements.txt`, `README.md` | doc review
- P0-4 | frontend | Remove npm dep `react-router-dom` (zero imports) | `package.json` | `npx vitest run` green
- P0-5 | frontend | Delete `BrainBrowserViewer.tsx` and its two usages; remove GitHub fallback in `BrainSurfaceViewer.tsx:616-617,744-780` | `visualization/*` | `grep -rn "brainbrowser\|githubusercontent" src` empty
- P0-6 | backend | Split `server.py` (1590) into `backend/api/*.py` routers | `backend/server.py` | 85 pytest still green

## Phase 4a — atlas correctness (do early)
- P4a-1 | frontend | Fix NiiVue colormap `roi_i` -> `roi_i256`; add label LUT via `setColormapLabel` | `NiiVueViewer.tsx:173,183,312` | atlas shows distinct colours
- P4a-2 | backend | Bundle Yeo 7/17 via `scripts/fetch_yeo.py` (dev-time only) + `yeo_7.txt`/`yeo_17.txt` with canonical colours; register in `ATLAS_REGISTRY` | `backend/atlas/manager.py:97-134,432,456,461`, `backend/data/atlases/` | `test_atlas_yeo.py`
- P4a-3 | backend | Fix `natbrainlab` label/value mismatch (values {1..16,101..116} vs 32 plain lines) | `backend/atlas/manager.py:279-289`, `data/atlases/natbrainlab.txt` | `test_b4_real_labels_match_volume`
- P4a-4 | backend | Destrieux: bundle labels or drop the atlas (currently network fetch) | `manager.py:456-471` | offline test with network monkeypatched
- P4a-5 | backend | Fix `region_count` lies in the registry (aicha 384->192) | `manager.py:106-121` | test compares to unique values

## Phase 1 — preprocessing + QC
- P1-1 | backend | **Bug**: `_normalization` collapses 4D via `mean(axis=3)` | `pipelines/preprocessing.py:209-228` | `test_normalization_preserves_4d`
- P1-2 | backend | Remove silent identity fallback in temporal filtering | `preprocessing.py:360-362` | `test_no_silent_identity`
- P1-3 | backend | Replace `_motion_correction` with real realignment: fast `skimage.registration.phase_cross_correlation` (3-DOF, 0.018 s/vol) + opt-in rigid-6 Powell (~1.2 s/vol); write `<base>_motion.tsv` | `preprocessing.py:260-310` | `test_realign_recovers_known_shift`
- P1-4 | backend | Replace `_skull_stripping` with `nilearn.masking.compute_brain_mask` / `compute_epi_mask`; save `<base>_mask.nii.gz` | `preprocessing.py:231-257` | mask voxel-count test
- P1-5 | backend | Vectorize slice timing (FFT phase shift, one call per slice) | `preprocessing.py:498-549` | timing test < 5 s on sample
- P1-6 | backend | `_tissue_segmentation` -> GMM + nilearn packaged GM/WM priors; save `_seg_gm/_seg_wm/_seg_csf` | `preprocessing.py:458-495` | tissue volume sanity test
- P1-7 | backend | `_spatial_smoothing` -> `nilearn.image.smooth_img`; `_bias_field_correction` masked log-domain, 4D-safe | `preprocessing.py:188-206,436-455` | changed-data tests
- P1-8 | backend | New step `coregistration` (rigid-6, MI/NCC cost); make `registration` != duplicate of normalization | `preprocessing.py:172-173`, `registry.py` | cost decreases test
- P1-9 | backend | New `backend/qc/` package (`figures.py`, `metrics.py`, `steps.py`, registry) returning {plots,metrics,interpretation,code,package} | new files | `test_qc.py`
- P1-10 | backend | Endpoints: `GET /qc/applicable`, `GET /preprocessing/qc/{task}/{step}`, `qc_steps` in `/preprocessing/run`; PNGs under `PLOTS_DIR/<task>` | `backend/api/*` | endpoint tests
- P1-11 | frontend | Per-step "Run QC" checkbox (only where meaningful) + QC plot cards + metrics table; split `PreprocessingPage.tsx` (1097) | `preprocessing/*` | vitest `qcMapping.test.ts`
- P1-12 | frontend | Expose the 5 hidden steps (slice_timing, bias_field, tissue_segmentation, distortion, registration/coregistration) | `PreprocessingPage.tsx:48-151` | UI review

## Phase 2 — Denoising tab
- P2-1 | backend | `backend/pipelines/denoising.py`: bandpass via masked `clean_img`, confounds (compcor/motion/derivatives/WM-CSF/global/scrub), outliers (FD + DVARS) | new file | `test_bandpass_removes_out_of_band_power`, `test_outlier_detection_flags_injected_spike`
- P2-2 | backend | Endpoints `/denoising/applicable`, `/denoising/run`, `/denoising/status/{id}`, `/denoising/qc/{id}` | `backend/api/denoising.py` | endpoint tests
- P2-3 | backend | Denoising QC: `plot_carpet` before/after (verified 0.27 s), FD+DVARS traces, power spectrum, variance-explained map | `backend/qc/steps.py` | PNG size tests
- P2-4 | frontend | New `components/denoising/DenoisingPage.tsx` + sidebar entry | `layout/Sidebar.tsx`, `types/index.ts` | vitest render test
- P2-5 | backend | Record `kind="denoise"` with full params + code snippet | `reproducibility/snippets.py` | notebook test

## Phase 4b — visualize tab
- P4b-1 | frontend | `stores/overlayStore.ts` (layers per panel: kind/visible/opacity/colormap/threshold/order/labels) | new file | `overlayStore.test.ts`
- P4b-2 | frontend | `OverlayManager.tsx` UI + add-from (pipeline outputs / disk via `/pick-file` / atlas / MNI152 template) | `visualization/*` | UI review
- P4b-3 | frontend | Make `NiiVueViewer` declarative over layers; delete the three ad-hoc effects and the colormap rebuild | `NiiVueViewer.tsx:144-322` | overlay add/remove works without reload
- P4b-4 | frontend | Delete `SliceViewer2D.tsx` + `useNiivue` toggle; split `VisualizationPage.tsx` (914) into page/panel/atlas/connectivity | `visualization/*` | build + human check
- P4b-5 | backend | `POST /analysis/atlas-connectivity` (NiftiLabelsMasker + ConnectivityMeasure, matrix PNG via plain imshow, CSV, `n_regions_retained`) | `backend/api/analysis.py` | `test_atlas_connectivity.py`
- P4b-6 | backend | `GET /template/mni152` serving the bundled 2 mm template | `backend/api/system.py` | 200 + valid NIfTI
- P4b-7 | backend | Retire the heavyweight `/atlas/{id}/volume` JSON path once the legacy viewer is gone | `atlas/manager.py:349-378` | endpoints unused

## Phase 3 — Notebook (absorbs Analysis + Dashboard)
- P3-1 | backend | Extend `Action` with `outputs_rich` + `code`; embed real outputs in `.ipynb`/`.md` | `reproducibility/session.py:47-88`, `codegen.py:869-957` | `test_notebook_cells_have_outputs`
- P3-2 | backend | `reproducibility/snippets.py` — exact library call per kind | new file | `test_every_recorded_kind_has_snippet`
- P3-3 | backend | Record new kinds: `qc`, `denoise`, `atlas_activated`, `roi_defined`, `roi_to_roi`, `connectivity_matrix` | across api modules | golden-session test
- P3-4 | frontend | Merge `AnalysisPage.tsx` (1480) into `notebook/AnalysisRunnerPanel.tsx`; keep every algorithm and every result view | `components/analysis/*` -> `components/notebook/*` | feature checklist review
- P3-5 | frontend | `NotebookFeed.tsx` reading `/session/events` (single source of truth); block edit (reorder/delete) | `components/notebook/*` | vitest
- P3-6 | frontend | Delete `stores/provenanceStore.ts`, `services/provenance/*`, `types/provenance.ts` after the feed switch | those files | vitest green
- P3-7 | frontend | Merge Dashboard into the notebook feed; remove the `dashboard` page id | `components/dashboard/*`, `types/index.ts:191-198` | UI review

## Phase 5 — Edu 3D Brain
- P5-1 | backend | `GET /surface/labels?atlas=&hemi=` using `nilearn.surface.vol_to_surf` on the bundled fsaverage5 (verified 0.03 s) + parcel centroids | `backend/api/surface.py` | `test_surface_labels.py`
- P5-2 | frontend | New `components/edu3d/Edu3DBrainPage.tsx` from `BrainSurfaceViewer` + `BrainViewer3D` picking; working network selector; Yeo/HO vertex colouring; info panel | `components/edu3d/*` | vitest + human click test
- P5-3 | frontend | nilearn-connectome-style node/edge rendering; label built-in networks as canonical/educational (not measured) | `edu3d/*` | copy review
- P5-4 | frontend | No notebook recording on this page | `edu3d/*` | spy assertion on `sessionRecordAction`
- P5-5 | frontend | Hide colormap/slice-axis controls in 3D mode | `ViewerControls.tsx:60-116` | UI review

## Phase 6 — Resources + IA
- P6-1 | frontend | `components/resources/ResourcesPage.tsx` + `resourcesContent.ts` (FSL, SPM, fMRIPrep, CONN, MRIcroGL, AFNI) | new files | vitest snapshot
- P6-2 | backend | `POST /open-url` with a host allow-list (mirrors `/open-folder`, `server.py:1421-1454`) | `backend/api/system.py` | `test_open_url_rejects_unlisted_host`
- P6-3 | frontend | Final sidebar order: Upload, Preprocessing, Denoising, Visualize, Notebook, Export, — separator —, Edu 3D Brain, Resources | `layout/Sidebar.tsx:199-207`, `types/index.ts` | UI review
- P6-4 | repo | Offline sweep: `grep -rn "https\?://" src backend` shows only localhost + Resources data + `scripts/` | — | grep review
