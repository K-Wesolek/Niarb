# SPEC-PACKAGING — freezing Niarb into a standalone executable

Research agent, 2026-09-05. **Research for a later phase — nothing here is to be implemented now.**
Its purpose is to constrain today's library choices so the eventual freeze is boring.
Sizes were measured on `Niarb/.venv`; PyInstaller itself was **not** run (it is not installed and
installing it would pollute the app venv), so every statement about PyInstaller behaviour is
flagged as either *verified-by-inspection* (of what the code does at runtime) or *known pitfall*.

---

## 1. Verdict per library

| library | in the frozen bundle? | why |
|---|---|---|
| **numpy 2.2.6**, **scipy 1.14.1** | yes | pure wheels + bundled shared libs (`numpy.libs`, `scipy.libs`); PyInstaller ships hooks for both |
| **nibabel 5.3.2** | yes | pure Python; reads/writes NIfTI with no external tool |
| **nilearn 0.12.1** | yes | pure Python **plus package data** (`nilearn/datasets/data`, 8.5 MB) — needs `--collect-data nilearn` |
| **scikit-learn 1.7.2** | yes | needed by `GaussianMixture` (segmentation) and `nilearn.connectome`; standard hook exists |
| **matplotlib 3.9.2** | yes | all QC plots; needs `mpl-data` (9.2 MB) and an explicit Agg backend |
| **pandas 2.2.3** | yes, unavoidable | `nilearn.datasets.struct` imports it at import time; 66 MB is the price of nilearn |
| **fastapi / starlette / pydantic / uvicorn / websockets** | yes | the server; uvicorn needs hidden imports (§3.4) |
| **scikit-image 0.25.2** (37 MB) | **optional** | used in exactly two places: `marching_cubes` in the `/brain-mesh` fallback (`backend/atlas/mesh_generator.py:77`) and `canny` for the coregistration/normalization edge-overlay QC. Both are replaceable with 10 lines of scipy (`ndimage.sobel` magnitude for edges; the fallback mesh path only runs when the bundled fsaverage5 surfaces are missing, which they never are in a bundle). **Recommendation: keep for now, drop before the freeze for a 37 MB saving.** |
| **reportlab 7.7 MB** | keep if PDF export stays | only used in `backend/api/export.py:44-47`, guarded by `except ImportError` (`:151`) — so it can be dropped and the HTML export still works |
| **lxml (12 MB)** | probably droppable | pulled in for nilearn's FSL-atlas XML parsing; Niarb ships its own label files and never parses FSL XML at runtime. Verify with a smoke test before excluding |
| **networkx (15 MB)** | transitive (skimage) | disappears with skimage |
| **nipype** | **never** | every realign/coreg/normalise interface it exposes wraps an external FSL/SPM/AFNI/ANTs binary. Its pure-Python bits (FD, DVARS) are ~30 lines we already implement. It also does interface/plugin discovery at import, which PyInstaller handles badly. Already removed from `backend/requirements.txt` |
| **torch / tensorflow** | **never** | ≥800 MB plus model weights, for capabilities the product no longer has (ML is out of scope) |
| **ANTsPy** | **never** | ~600 MB of platform-specific binaries. It is the only route to non-linear normalisation, which is why SPEC-PREPROCESSING §2.8 makes "linear only" an explicit, honest product statement instead of a hidden gap |
| **SimpleITK (~120 MB), dipy (~120 MB)** | **no** | would buy a better MI registration than our 50-line Powell/NMI stage (validated: correlation with target 0.34 → 0.95). Not worth 120 MB and a Cython-heavy freeze |

**Consequence for today:** every algorithm in SPEC-PREPROCESSING / SPEC-DENOISING / SPEC-QC /
SPEC-VIZ is implemented with numpy, scipy, nibabel, nilearn, sklearn and matplotlib only. Nothing
in those specs needs a library outside the pinned set.

---

## 2. Size budget (measured)

`Niarb/.venv/lib/python3.10/site-packages` = **566 MB total**. Largest entries:

| package | MB | | package | MB |
|---|---|---|---|---|
| scipy | 105 | | matplotlib | 27 |
| pandas | 66 | | fontTools | 27 |
| sklearn | 46 | | nilearn | 23 |
| scipy.libs | 41 | | networkx | 15 |
| numpy | 41 | | pillow.libs | 14 |
| numpy.libs | 27 | | nibabel | 12 |
| skimage | 37 | | lxml | 12 |

* The **core set actually needed** (numpy, scipy, nibabel, nilearn, sklearn, matplotlib, pandas,
  Pillow, fontTools, kiwisolver, contourpy, joblib, threadpoolctl, dateutil/pytz/tzdata, fastapi,
  starlette, pydantic(+core), uvicorn, websockets) = **457 MB**.
* Removable test suites inside those packages: scipy 22 MB, pandas 27 MB, numpy 11 MB, sklearn
  10 MB, nilearn 5 MB, matplotlib 3 MB ≈ **78 MB**.
* `pip` + `setuptools` (18 MB) never enter a bundle.
* App data: `backend/data` = **32 MB**, of which `samples/richer` alone is **30 MB**
  (atlases 1.2 MB, surfaces 396 KB, templates 232 KB, the two core samples 452 KB). Trimming or
  lazily generating `richer` is the single cheapest size win in the whole project.

**Estimate: 330–420 MB for a PyInstaller `--onedir` backend** (core set, tests excluded, `.py`
replaced by `.pyc`), plus 2–32 MB of app data, plus the Electrobun shell and the Vite bundle.
Compressed installer/DMG: **roughly 120–190 MB**. `--onefile` would be similar on disk but adds a
multi-second unpack to `/tmp` on every launch and breaks `sys._MEIPASS`-relative asset lifetimes —
**use `--onedir`.**

---

## 3. Known PyInstaller pitfalls, in the order they will bite

### 3.1 nilearn package data (**will break without action**)
`nilearn.datasets._utils.PACKAGE_DIRECTORY / "data" / "mni_icbm152_*_converted.nii.gz"` is read at
runtime by `load_mni152_template/gm/wm` (verified: SPEC-PREPROCESSING §2.6 relies on it, and the
files really live in the package, 5.1 MB of NIfTI + `.rst` dataset descriptions).
→ `--collect-data nilearn` (or `datas=collect_data_files('nilearn')` in the spec file).
Same for `--collect-data nibabel` (it ships small test/format files) if any code path needs them.

### 3.2 Version metadata
nilearn and sklearn check dependency versions through `importlib.metadata`. A frozen app with no
`*.dist-info` raises `PackageNotFoundError` at import.
→ `--copy-metadata numpy --copy-metadata scipy --copy-metadata scikit-learn --copy-metadata
nibabel --copy-metadata nilearn --copy-metadata joblib --copy-metadata pandas`.
It is also what `SPEC-QC`'s `package` field reports, so it must be present anyway.

### 3.3 matplotlib backend
Never let matplotlib pick a backend inside a frozen GUI-less process.
→ set `MPLBACKEND=Agg` in the environment *and* call `matplotlib.use("Agg")` before importing
`pyplot` — `backend/pipelines/plotting.py:37-40` already does the latter; make sure every new QC
module goes through that helper rather than importing `pyplot` directly.
→ `mpl-data` (9.2 MB, fonts + `matplotlibrc`) is collected by the standard hook; verify the font
cache is writable (set `MPLCONFIGDIR` to a per-user cache dir, otherwise the first plot is slow or
fails on a read-only install).

### 3.4 uvicorn dynamic imports (**will break without action**)
`backend/server.py:106` runs `uvicorn.run("server:app", ...)` — a **string import**. In a frozen
bundle there is no importable module named `server` on a normal path, and uvicorn additionally
imports its loop/protocol/lifespan implementations by string.
→ In the frozen entry point, pass the object: `uvicorn.run(app, host=..., port=...)`, and add
`--hidden-import uvicorn.logging --hidden-import uvicorn.loops.auto --hidden-import
uvicorn.loops.asyncio --hidden-import uvicorn.protocols.http.auto --hidden-import
uvicorn.protocols.http.h11_impl --hidden-import uvicorn.protocols.websockets.auto --hidden-import
uvicorn.protocols.websockets.websockets_impl --hidden-import uvicorn.lifespan.on`.

### 3.5 The backend's own `sys.path` trick
`backend/server.py:22-24` and `:112-113` insert `backend/` into `sys.path` so `api.*`,
`pipelines.*`, `atlas.*` import as top-level packages, and `backend/pipelines/preprocessing.py:212-215`
has a `try: from atlas.offline_assets import … except ImportError: from backend.atlas…` fallback.
Frozen, `Path(__file__).parent` is inside `sys._MEIPASS`, so the insert is harmless but useless.
→ Freeze with `--paths backend` and add `--hidden-import` (or `collect_submodules`) for
`api`, `pipelines`, `atlas`, `preprocessing_meta`, `reproducibility`, `data`, since routers are
reached through `importlib.reload(sys.modules[...])` (`server.py:30-43`) in addition to the static
`from api import …` at `:57-66` (the static imports are what PyInstaller's analysis will see, so
this is belt-and-braces).

### 3.6 scipy/sklearn compiled submodules
Modern PyInstaller hooks handle `scipy.special.cython_special`, `scipy._lib.array_api_compat`,
`sklearn.utils._typedefs`, `sklearn.neighbors._partition_nodes`. If an ImportError appears at
runtime, add the exact module as `--hidden-import` rather than `--collect-all sklearn` (which adds
~46 MB of tests back).

### 3.7 joblib / multiprocessing
`sklearn` and some nilearn maskers can spawn worker processes through joblib/loky. In a frozen app
this re-executes the bundle unless `multiprocessing.freeze_support()` is the first statement in the
entry point.
→ Call `multiprocessing.freeze_support()` first **and** pass `n_jobs=1` everywhere (nothing in the
current specs needs parallelism: the slowest measured operation is ~50 s single-threaded 12-DOF
normalisation, and realignment is 0.025–0.13 s per volume).

### 3.8 Nothing may reach the network at runtime
Already a product rule (CLAUDE.md §2.4) and now also a packaging rule: any surviving
`nilearn.datasets.fetch_*` call would try to write into `~/nilearn_data` on a user machine that has
no such cache. Atlas fetching is already offline (Phase 4a). Keep the dev-time fetch scripts under
`scripts/` **out** of the bundle, and add a freeze-time test that greps the shipped backend for
`fetch_atlas_`/`fetch_` outside `scripts/`.

---

## 4. Referencing bundled assets so paths resolve when frozen

Today the loaders do the right thing for a source checkout and the wrong thing for a bundle:
`backend/atlas/offline_assets.py:17-25` computes `Path(__file__).parent.parent / "data"`;
`backend/atlas/manager.py` uses `Path(__file__).parent.parent / "data" / "atlases"`;
`backend/api/core.py:88-93` puts *user output* under `~/niarb-output` (correct — writable, keep).

Introduce one helper and route every bundled-asset path through it:

```python
# backend/utils/resources.py
import sys
from pathlib import Path

def resource_root() -> Path:
    """Root of the read-only bundled assets (backend/ in a checkout, _MEIPASS when frozen)."""
    base = getattr(sys, "_MEIPASS", None)          # PyInstaller sets this in both modes
    return Path(base) / "backend" if base else Path(__file__).resolve().parent.parent

def data_path(*parts) -> Path:
    return resource_root().joinpath("data", *parts)
```

Then `MNI152_2MM_PATH = data_path("templates", "mni152_2mm.nii.gz")`,
`BUNDLED_ATLAS_DIR = data_path("atlases")`, `_SAMPLES_ROOT = data_path("samples")`
(the last one also feeds the path whitelist at `backend/api/core.py:118-137`, so it must resolve
identically in both modes — add a test that `_SAMPLES_ROOT.exists()`).

Rules:
* **Read-only assets** (atlases, templates, surfaces, samples) → `resource_root()`, shipped with
  `--add-data "backend/data:backend/data"`.
* **Everything the user creates** (uploads, preprocessed outputs, plots, sessions, exports) →
  `DATA_DIR` under the home directory, exactly as now. Never write inside the bundle.
* The frontend must keep addressing files through the existing whitelisted routes
  (`/file/nifti`, `/atlas/{id}/nifti`, `/plots/...`) rather than by filesystem path, so freezing
  changes nothing on the JS side.

---

## 5. How the two halves fit together

* Build the backend as `--onedir` → `dist/niarb-backend/niarb-backend` (+ `_internal/`).
* Ship it inside the Electrobun app as a resource, and change `src/bun/index.ts:28-46` (which today
  requires `../../.venv/bin/python` and spawns `backend/server.py`) to prefer, in order:
  1. a bundled `resources/niarb-backend/niarb-backend` executable,
  2. `./.venv/bin/python backend/server.py` (the developer path, unchanged).
  The health-check/retry loop that already exists (`index.ts:56-…`) works for either.
* The frozen entry point is a *new* small `backend/main_frozen.py` (`freeze_support()`,
  `matplotlib.use("Agg")`, `uvicorn.run(app, ...)` with the object) — do not make `server.py` do
  double duty, and keep `server.py` exactly as the tests address it.

## 6. Freeze-readiness checklist (run before the first build attempt)

1. `grep -rn "fetch_atlas_\|fetch_" backend --include=*.py | grep -v scripts/` → only offline paths.
2. `grep -rn "importlib.import_module\|__import__" backend` → each hit gets a `--hidden-import`.
3. Every bundled-asset path goes through `resources.data_path` (grep for `Path(__file__)` under
   `backend/atlas`, `backend/data`, `backend/api/core.py`).
4. `uvicorn.run` is called with the app object in the frozen entry point.
5. `MPLBACKEND=Agg` and `MPLCONFIGDIR` are set by the entry point.
6. Decide on skimage (−37 MB), lxml (−12 MB), reportlab (−7.7 MB) and `samples/richer` (−30 MB).
7. Smoke test the built bundle offline with `HOME` pointed at an empty directory — that is the only
   way to prove no code path silently depends on `~/nilearn_data` (the dev machine has one:
   `aal_3v2`, `destrieux_2009`, `fsl`, so a passing test on this machine proves nothing).
