# 10 · Dependencies

Two dependency sets, both intended to be quotable verbatim in a paper's *Software*
paragraph. Everything is installed locally; nothing is fetched at runtime.

## 10.1 Python backend

Interpreter: **CPython 3.10.12**, in the project-local virtual environment `Niarb/.venv`.
Manifest: `backend/requirements.txt` — **every version is pinned with `==` on purpose**,
because these pins are the intended input to a future standalone-executable build.
Installed distributions in the venv: **57**.

### The libraries that do the science

| Package | Version | What Niarb uses it for |
|---|---|---|
| **numpy** | 2.2.6 | the numerical substrate: all voxel arithmetic, correlation, FFT phase shift, FD, DVARS, the LK design matrix, NMI histograms |
| **nibabel** | 5.3.2 | NIfTI-1/2 and GIFTI I/O, headers, affines, zooms; every read and every write of a volume |
| **scipy** | 1.14.1 | `ndimage` (Gaussian filtering, morphology, `affine_transform` resampling, connected components), `optimize.minimize(Powell)` for coregistration/normalisation, `signal.butter` + `sosfiltfilt` for temporal filtering, `sparse.csgraph.shortest_path` for graph measures |
| **nilearn** | 0.12.1 | `signal.clean` (the whole denoising sequence), `image.{smooth_img, clean_img, high_variance_confounds, mean_img, resample_img, resample_to_img, math_img}`, `masking.{compute_epi_mask, compute_brain_mask, apply_mask, unmask}`, `maskers.NiftiLabelsMasker`, `connectome.ConnectivityMeasure`, `surface.vol_to_surf`, `plotting.{plot_anat, plot_epi, plot_roi, plot_stat_map, plot_carpet, plot_matrix}`, `datasets` (MNI152/GM/WM templates, dev-time fetchers only) |
| **scikit-learn** | 1.7.2 | `mixture.GaussianMixture` (3-class tissue segmentation), `covariance.GraphicalLassoCV` (partial correlation) |
| **scikit-image** | 0.25.2 | `feature.canny` (edge overlays in coregistration/normalisation QC), `measure.marching_cubes` (fallback brain mesh) |
| **matplotlib** | 3.9.2 | every generated figure (Agg backend only, dark theme), QC plots at dpi 110, analysis charts at dpi 150 |
| **pandas** | 2.2.3 | confound `.tsv` / `participants.tsv` reading, tabular export |
| **Pillow** | 12.1.1 | image encoding behind the base64 before/after previews |

### Web / service layer

| Package | Version | Role |
|---|---|---|
| fastapi | 0.115.6 | the HTTP application and routing |
| starlette | 0.41.3 | ASGI foundation (FastAPI's dependency) |
| uvicorn | 0.34.0 | ASGI server |
| websockets | 14.1 | the `/ws` progress channel |
| python-multipart | 0.0.19 | multipart upload parsing |
| pydantic / pydantic_core | 2.13.5 / 2.46.5 | request/response validation |
| reportlab | 4.4.10 | PDF report generation |
| lxml | 6.1.3 | HTML/XML export helpers |
| requests / urllib3 / certifi / charset-normalizer / idna | 2.34.2 / 2.7.0 / … | present transitively (nilearn's fetchers); **not used on any runtime path** |

### Testing & tooling

`pytest` 8.3.4, `pluggy` 1.6.0, `iniconfig` 2.3.0, `tomli` 2.4.1, `exceptiongroup` 1.3.1.

### Transitive support

`joblib` 1.6.0, `threadpoolctl` 3.6.0 (sklearn/nilearn parallelism), `networkx` 3.4.2,
`cloudpickle` 3.1.2, `ImageIO` 2.37.4, `tifffile` 2025.5.10, `lazy-loader` 0.5
(scikit-image), `contourpy` 1.3.2, `cycler` 0.12.1, `fonttools` 4.64.0, `kiwisolver` 1.5.1,
`pyparsing` 3.3.2 (matplotlib), `python-dateutil` 2.9.0, `pytz` 2026.3, `tzdata` 2026.3
(pandas), `annotated-types`, `typing_extensions` 4.16.0, `typing-inspection`, `anyio` 4.15.0,
`h11` 0.16.0, `click` 8.5.0, `six`, `packaging`, `importlib_resources`.

### Deliberately **not** installed

| Package | Status | Reason |
|---|---|---|
| **torch** | not installed, documented as optional in `requirements.txt` | ≈800 MB in the bundle; the only consumer was an ML path that is out of scope. `GET /health` probes it purely to report `gpu_available` and reports `false` when absent |
| **nipype** | not installed | referenced only by the optional SPM probe in `/health`; reports `spm_available: false` |
| FSL / SPM / AFNI / ANTs | **not required at all** | every preprocessing algorithm is implemented in Python. `/health` probes `$FSLDIR` only to *report* availability |

> **For the paper:** Niarb performs motion correction, coregistration, normalisation,
> segmentation, smoothing, slice-timing correction and denoising **without any external
> neuroimaging binary**. That is unusual and worth stating explicitly.

### Environment caveat worth reproducing

`run_backend.sh` refuses to start on anything but `.venv`. On the development machine,
`/usr/lib/python3/dist-packages/matplotlib-3.6.3-nspkg.pth` pins `mpl_toolkits` to a stale
copy, which breaks `nilearn.plotting.plot_matrix`. Inside the clean venv it works. This is a
concrete, reproducible example of why the pinned single-interpreter rule exists.

## 10.2 JavaScript / TypeScript frontend

Manifest: `package.json`. Runtime: **bun** for building; **Node ≥ 20.19** (`.nvmrc`: 20).

### Runtime dependencies

| Package | Version range | Role |
|---|---|---|
| **@niivue/niivue** | ^0.68.1 | the WebGL neuroimaging viewer: orthogonal slices, 3D render, overlays, label colormaps, crosshair, drawing |
| **three** | ^0.160.0 | 3D engine for the educational cortical surface |
| **@react-three/fiber** | ^8.16.0 | React renderer for Three.js |
| **@react-three/drei** | ^9.100.0 | OrbitControls, HTML annotations and other Three helpers |
| **nifti-reader-js** | ^0.8.0 | in-browser NIfTI-1/2 parsing (instant display before/independent of the backend) |
| **recharts** | ^3.7.0 | BOLD time-series traces, voxel-vs-voxel scatter, intensity distributions |
| **react** / **react-dom** | ^18.3.1 | UI framework |
| **zustand** | ^5.0.11 | state stores, with the `persist` middleware for session-surviving UI state |
| **lucide-react** | ^0.575.0 | icon set |
| **electrobun** | 1.13.1 (exact) | the native desktop shell (window + system webview + build pipeline) |

### Development dependencies

| Package | Version | Role |
|---|---|---|
| vite | ^6.0.3 | bundler / dev server |
| @vitejs/plugin-react | ^4.3.4 | React fast-refresh and JSX transform |
| vitest | ^2.1.9 | test runner |
| jsdom | ^24.1.3 | DOM environment for the tests |
| typescript | ^5.7.2 | type checking |
| tailwindcss | ^3.4.16 | utility CSS, bound to the design tokens |
| postcss | ^8.4.49 · autoprefixer | ^10.4.20 | CSS pipeline |
| concurrently | ^9.1.0 | runs Vite and Electrobun together in `dev:hmr` |
| @types/{bun,react,react-dom,three} | — | type definitions |

**Note.** `react-router-dom` is *not* a dependency: page switching is a `switch` on
`appStore.currentPage`, which keeps the whole app inside one webview document and makes the
persisted-state restore straightforward.

## 10.3 Dependency-risk summary (for a Discussion section)

| Risk | Mitigation in the codebase |
|---|---|
| nilearn API drift (`clean`, `resample_*`, maskers) | pinned `==0.12.1`; known behaviours are guarded, not assumed (TR loss in `unmask`, silent no-op above Nyquist, parcels dropped by `resampling_target="data"`) |
| a library warning replacing an error | the three cases Niarb knows about are converted into explicit refusals or reported warnings |
| numpy 2.x scalar leakage into JSON | four independent `jsonable`-style guards |
| heavy optional stacks | `torch` and `nipype` are optional and absent; the code degrades to reporting `false` |
| offline guarantee | all data assets bundled; network-capable fetchers exist only in `scripts/` and are never imported by the app |
