 Niarb

Desktop application for loading, preprocessing, denoising, analysing and visualising
fMRI/MRI data — built for neuroscience students and early-career researchers.
See [`../CLAUDE.md`](../CLAUDE.md) for the full product spec.

---

## TL;DR — run it

As a desktop application (its own window, no browser), from `Niarb/`:

```bash
./niarb              # builds if the code changed, starts the backend, opens the window
./niarb --install    # once: adds "Niarb" to the application menu
```

`./niarb` loads the built bundle (no Vite dev server), so the window does not
reload itself after the machine sleeps, and closing the window stops the
backend it started. Logs: `~/.niarb/logs/`. First time only, see [Setup](#setup).

For development with hot reload in a browser, two terminals:

```bash
./run_backend.sh          # http://localhost:8645
bun run hmr               # http://localhost:5173
```

---

## Single-file build (Linux AppImage)

One file, no installation, no Python on the host, no network:

```bash
scripts/build_appimage.sh        # -> dist-appimage/Niarb-x86_64.AppImage (~185 MB)
./dist-appimage/Niarb-x86_64.AppImage
```

The AppImage starts its own bundled backend on a free loopback port and opens
its own window on it. The window is a bundled Electron (its own Chromium — the
host needs no browser, no webview and no GTK/WebKit packages), and the backend
serves the frontend itself, so window and API share one origin.

```bash
Niarb-x86_64.AppImage --browser           # system browser instead of the window
Niarb-x86_64.AppImage --no-browser        # backend only, just print the URL
Niarb-x86_64.AppImage --port 9000         # fixed port (falls back if taken)
Niarb-x86_64.AppImage --data-dir ~/work   # work dir (default: ~/niarb-output)
Niarb-x86_64.AppImage --python script.py  # run a generated reproduction script
                                          # on the bundled interpreter
Niarb-x86_64.AppImage --version           # git rev + the versions that shipped
```

What is inside: a relocatable CPython 3.10 (astral python-build-standalone),
every pinned dependency from `backend/requirements.txt`, a prebuilt Electron
for the window, the atlases, the sample datasets and the built UI. The only things it writes are
`~/niarb-output` (work dir), `~/.niarb/atlases` and `~/.cache/niarb` — the
bundle itself is read-only squashfs and the repo is never touched.

Closing the window stops the backend. Without a terminal (launched from the
application menu) the log goes to `~/.niarb/logs/appimage.log`.

Building needs network once (CPython + Electron + appimagetool, cached in
`~/.cache/niarb-build`); the resulting file never does. Dependencies are copied
from `./.venv` by default — `--pip` installs them fresh from
`backend/requirements.txt` instead, `--skip-ui` reuses `dist/`.

macOS and Windows are deliberately out of scope for now: each needs its own
build host and its own signing/notarisation, and neither is required for the
Linux-first goal.

---

## Setup

### Prerequisites

* `bun` — frontend and shell toolchain
* `/usr/bin/python3.10` — used **only** to bootstrap the project venv

### 1. Python environment — exactly one venv

The backend runs on **one** interpreter: `Niarb/.venv` (Python 3.10), pinned by
`backend/requirements.txt`. This venv is also the intended input to the standalone
executable build, which is why every version is pinned with `==`.

```bash
cd Niarb
/usr/bin/python3.10 -m venv --without-pip .venv
curl -sS https://bootstrap.pypa.io/pip/get-pip.py | .venv/bin/python
.venv/bin/python -m pip install -r backend/requirements.txt
```

> `python3.10 -m venv .venv` (without `--without-pip`) fails on this machine because
> the `python3.10-venv` OS package is not installed. Bootstrapping pip by hand is the
> supported path.

**Never run the backend on the system interpreter.**
`/usr/lib/python3/dist-packages/matplotlib-3.6.3-nspkg.pth` pins `mpl_toolkits` to a
stale copy there, which breaks `nilearn.plotting.plot_matrix`. Inside the clean venv it
works. `run_backend.sh` refuses to start if `.venv` is missing or incomplete, rather
than silently falling back to a Python that cannot import `nibabel`.

### 2. Node dependencies

```bash
bun install
```

---

## Smoke test

With the backend up:

```bash
curl -s localhost:8645/health                                  # {"status":"ok","python_version":"3.10.12",...}
curl -s localhost:8645/atlas/list                              # 7 bundled atlases
curl -s "localhost:8645/surface/labels?atlas=yeo_7&hemi=left"  # per-vertex labels on fsaverage5
curl -s -o /dev/null -w '%{http_code}\n' localhost:8645/template/mni152   # 200
```

`fsl_available: true` in `/health` simply reports whether `$FSLDIR` exists. Niarb never
calls FSL — it is informational.

---

## The app

Eight tabs. The first six are the workflow, in order; the last two sit below a
separator because they are not steps you complete.

| Tab | What it does |
|---|---|
| **Upload** | Load MRI/fMRI, auto-detect modality, or open a bundled offline sample |
| **Preprocessing** | Brain extraction, slice timing, realign, segmentation, coregistration, normalisation, smoothing — each with an opt-in quality-control plot |
| **Denoising** | Band-pass filtering, outlier detection, and a QC that explains *why* each frame was thrown out |
| **Visualize** | 2D (NiiVue) + 3D of your own data, an FSLeyes-style overlay manager, atlases, ROIs, region × region connectivity |
| **Notebook** | Runs first-level analyses **and** is the reproducible record of every step, with real outputs and the exact library call behind each |
| **Export** | HTML report of the results |
| **Edu 3D Brain** | Educational cortical surface — clickable regions, selectable networks. Touches no data and is deliberately **not** recorded in the notebook |
| **Resources** | FSL, SPM, fMRIPrep, CONN, MRIcroGL, AFNI — what each is good at and how it relates to Niarb |

### What the app writes

Nothing is written into the repo, and **your original files are never modified**.
Output goes to `NIARB_DATA_DIR`, which defaults to `~/niarb-output/`:

```
~/niarb-output/
├── uploads/       preprocessed/     plots/
├── exports/       sessions/         atlases/
```

Preprocessing outputs are written to the folder you choose, tagged with a suffix flag
per applied step, so the pipeline is readable straight off disk:

```
sub-01.nii.gz  ->  sub-01_mc.nii.gz  ->  sub-01_mc_sm_preprocessed.nii.gz
                   └ motion corrected   └ + smoothed; "_preprocessed" marks the chain end
```

`_bet` brain extraction · `_stc` slice timing · `_mc` motion correction ·
`_coreg` coregistration · `_norm` normalisation · `_sm` smoothing · `_seg` segmentation ·
`_bf` bias field · `_dc` distortion · `_nr` denoising · `_tf` temporal filtering

The quality-check step has no suffix: it measures and reports, it does not transform,
so it writes no file. Its plots are served from `plots/` and recorded in the Notebook.

---

## Tests

```bash
# backend — 273 tests, fully offline (~3 min)
cd backend && ../.venv/bin/python -m pytest -q

# frontend — 100 tests
bun run test

# production build
bun run build
```

`npx tsc --noEmit` currently reports 15 pre-existing errors (lucide-react icon typing in
`Sidebar.tsx` / `ExportPage.tsx`, an `ArrayBufferLike` in `niftiLoader.ts`, one in
`app.test.ts`, and some inside `node_modules/electrobun`). They do not block the build.

---

## Offline-first

The app must work with **no network at runtime**. Atlases, the MNI152 template, the
fsaverage5 surfaces and the sample datasets are all bundled under `backend/data/`.

The one exception is `POST /samples/fetch-richer`, which optionally downloads extra
subjects. It is never called automatically, and when it fails it returns a clear
"unavailable" status instead of breaking the request.

Dev-time fetch scripts live in `scripts/` and are run by hand; their output is committed
into `backend/data/` and never invoked by the running app:

```bash
.venv/bin/python scripts/fetch_yeo.py                  # Yeo 2011 7/17 networks
.venv/bin/python scripts/fetch_harvard_oxford_prob.py  # probabilistic Harvard-Oxford
.venv/bin/python scripts/fetch_destrieux_labels.py     # Destrieux label names
```

---

## Layout

```
Niarb/
├── run_backend.sh          # the one supported backend launcher
├── scripts/                # dev-time only: fetch bundled data
├── docs/repolish/          # specs & binding decisions (DECISIONS.md is the record)
├── src/
│   ├── bun/index.ts        # Electrobun shell; spawns .venv/bin/python
│   └── mainview/
│       ├── components/     # upload, preprocessing, denoising, visualization,
│       │                   #   notebook, export, edu3d, resources, layout, common
│       ├── services/api.ts # the single frontend -> backend client
│       ├── stores/         # zustand (appStore, overlayStore)
│       └── __tests__/      # vitest
└── backend/
    ├── server.py           # FastAPI app; mounts the routers in api/
    ├── api/                # atlas, preprocessing, denoising, qc, analysis,
    │                       #   surface, session, samples, files, export, system
    ├── pipelines/          # preprocessing, denoising, connectivity, ROI
    ├── preprocessing_meta/  # STEP_SPECS: modality gating + step metadata
    ├── qc/                 # quality-control figures, metrics, per-step checks
    ├── atlas/              # atlas registry + bundled labels
    ├── reproducibility/    # session recording -> notebook / script / snippets
    ├── data/               # bundled atlases, templates, surfaces, samples
    └── tests/              # pytest, offline
```

---

## Non-negotiables

These are enforced by tests, not just documented:

1. **Preprocessing and denoising actually change the data.** A step that cannot apply
   to a modality is gated and marked `skipped` **with a reason** — never faked. Silent
   identity fallbacks are forbidden and a test greps the source for them.
2. **Original files are never mutated.** Every step writes a new, suffix-flagged file.
3. **Everything is reproducible.** The Notebook records each operation with its real
   outputs and the exact library call, exportable as `.md` / `.py` / `.ipynb` / `.sh`.
4. **Offline-first.** No runtime network dependency, ever.
5. **Educational honesty.** Every step says what it did, what it could not do, and what
   its limits are. Approximations are labelled as approximations.
