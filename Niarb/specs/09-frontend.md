# 09 · Frontend architecture

React 18 + TypeScript 5.7, built by Vite 6, shipped inside an Electrobun 1.13 native window.
≈16 000 LOC across `src/mainview/` (tests included). Tests: Vitest + jsdom, 111 cases.

## 9.1 Composition

```
src/
├── bun/index.ts                Electrobun main process: creates the BrowserWindow,
│                               health-checks :8645 and spawns backend/server.py on
│                               ./.venv/bin/python if nothing answers
└── mainview/
    ├── main.tsx, index.html, index.css
    ├── App.tsx                 page switch, backend health loop (10 s), WS connect,
    │                           notification stack, theme application
    ├── theme/                  tokens.css (CSS custom properties), applyTheme.ts
    ├── types/index.ts          454 LOC of shared contracts with the backend
    ├── services/               api.ts · niftiLoader.ts · fileCache.ts ·
    │                           sessionRestore.ts · pipeline.ts
    ├── stores/                 appStore.ts · overlayStore.ts · uiStateStore.ts
    └── components/
        ├── layout/             Sidebar · PageLayout · PipelineBar · StatusBar
        ├── upload/             UploadPage
        ├── preprocessing/      PreprocessingPage · StepCard · stepCatalog ·
        │                       InputPanel · BeforeAfterModal · BrainMaskEditor ·
        │                       QcPanel · StepQcBox · qcGlossary
        ├── denoising/          DenoisingPage · OutlierExplanations · denoisingCopy
        ├── visualization/      VisualizationPage · ViewerPanel · NiiVueViewer ·
        │                       BrainViewer3D · OverlayManager · AtlasPanel ·
        │                       RoiPanel · FunctionalConnectivityPanel ·
        │                       AtlasConnectivityPanel · ViewerControls ·
        │                       PanelSection · BoldChart · voxelSpace
        ├── notebook/           NotebookPage · NotebookFeed · useSessionFeed · notebookOrder
        ├── export/             ExportPage
        ├── edu3d/              Edu3DBrainPage · EduBrainScene · EduControlPanel ·
        │                       EduInfoPanel · eduConnectome · eduAtlasCopy · surfaceColors
        ├── resources/          ResourcesPage · resourcesContent
        └── common/             ErrorBoundary · Tooltip/InfoCard · ParamTable · ConfirmDialog
```

Each page is wrapped in its own `ErrorBoundary`, so a crash in one viewer cannot take down
the application.

## 9.2 The API client

`services/api.ts` (1 025 LOC) is the **only** place that talks to the backend. It provides:

* `fetchWithTimeout` with per-call timeouts (30 s default, **300 s** for
  preprocessing/analysis) and one retry, converting `AbortError` into a readable
  "Request timed out after Ns. URL: …" message;
* a typed method per endpoint (~60 methods);
* `connectWebSocket()` + `onProgress(taskId, cb)` for live progress;
* typed error translation: a 422 from the denoising guards becomes
  `DenoisingRequestError(code, message)` so the UI can focus the field that needs fixing.

## 9.3 State

| Store | Persisted | Holds |
|---|---|---|
| `appStore` (zustand + `persist`) | yes (metadata only) | current page, backend status, the `Dataset` and its `DatasetFile[]`, active volume + file id, preprocessing results, analysis results, viewer state, sidebar/theme, notifications |
| `overlayStore` (zustand + `persist`) | yes | per-panel layer stacks, `panelCount` (1 or 2), `linkCrosshairs` |
| `uiStateStore` (zustand + `persist`, key `niarb-ui-state`) | yes | every page-level choice, addressed by key through `usePersistentState<T>(key, initial)` — ticked steps, parameters, the chosen output folder, which panel is open |

`usePersistentState` behaves like `useState` but is keyed and survives tab switches, window
reloads and **resume from sleep**. Values must be JSON-serialisable; nothing large goes there
(volumes and plots are re-fetched from the backend).

### Session restore

`appStore` persists only file *metadata*. `services/sessionRestore.ts` rebuilds the parsed
in-browser volumes from the copies the backend already holds (`serverPath`), de-duplicating
concurrent requests through an `inFlight` map and marking `restoreFailed` when a file is
gone, so the UI stops waiting for it. Without this, Visualize and Setup came back empty after
a suspend/resume cycle.

`services/fileCache.ts` is a module-level `Map<fileId, File>` holding the original `File`
objects so they can still be uploaded later.

### Pipeline bar

`services/pipeline.ts::derivePipelineState` derives the five workflow stages
(`upload → preprocessing → visualization → notebook → export`) and their
`done|active|pending` status from `{hasDataset, preprocessingDone, hasActiveVolume,
analysisDone, hasProvenance, exported}`. The Notebook stage absorbed "Analysis": it counts as
done once an analysis has run **or** anything has been recorded. The two "Learn" pages are
deliberately outside this bar — neither touches data, neither records anything, and neither
can be "done".

## 9.4 The 2D/3D viewer (the MVP)

`NiiVueViewer.tsx` (549 LOC) wraps `@niivue/niivue` 0.68.

**Layer model** (`stores/overlayStore.ts`, the FSLeyes / MRIcroGL model): a panel owns an
ordered stack of layers; `order === 0` is the base volume (bottom, never removable);
everything above is composited in ascending order. **The viewer is a pure function of that
list** — it diffs `nv.volumes` against it *by name* and adds/removes/updates only what
changed, so adding an atlas never reloads the anatomy underneath.

```ts
type LayerKind = 'base' | 'preprocessed' | 'mask' | 'segmentation'
               | 'statmap' | 'atlas' | 'template';

type LayerSource =
  | { type: 'server-path'; path: string }                 // GET /file/nifti?path=
  | { type: 'atlas'; atlasId: string; threshold?: number } // GET /atlas/{id}/nifti
  | { type: 'template' }                                   // GET /template/mni152
  | { type: 'client-file'; fileId: string };               // still in the in-memory cache
```

Each layer carries `visible`, `opacity`, `colormap`, optional `colormapNegative` (for signed
statistical maps), `threshold {min, max}` (mapped onto NiiVue's `cal_min`/`cal_max` — *what
the viewer shows, not what the data holds*), and, for atlases, the label LUT.

**Atlas colouring.** The backend label list is converted into a NiiVue `ColorMap` whose `I`
array carries the *actual parcel values*, so sparse parcellations colour correctly; index 0
is background with alpha 0. The colormap name matters: an unknown name silently falls back to
a black-to-white ramp, which is what previously made atlas overlays render as a grey blob —
`ATLAS_FALLBACK_COLORMAP = 'roi_i256'` is the discrete label map NiiVue 0.68 actually ships.

**Voxel space.** `voxelSpace.ts` converts between the base file's own grid (what nibabel
indexes, and what the backend expects for a seed `[i,j,k]`) and NiiVue's RAS-reoriented grid,
plus world millimetres. Getting this wrong silently mislocates every seed; it is isolated in
one module and covered by round-trip tests in `setupPolish.test.ts`.

**Crosshair readout** returns the voxel, the mm coordinate, and the raw value of *each visible
layer* at that voxel keyed by layer name — which is how the UI can simultaneously show the
BOLD value, the r of a statistical map and the atlas region name at one click.

**Modes:** `2d` (multiplanar or a single axis: axial / sagittal / coronal) and `2d3d`
(the same slices plus a 3D render tile). Up to **two panels**, each with its own canvas,
its own layer stack and its own file; `linkCrosshairs` drives panel B from panel A.

`BrainViewer3D.tsx` is the separate Three.js/react-three-fiber surface renderer
(mesh from `GET /brain-mesh`, per-vertex region labels, clickable regions).

## 9.5 Page notes

**Setup (`UploadPage`)** — drag/drop or native file picker, bundled samples (featured real
datasets first), auto-detected modality with a manual override, and the working-folder
chooser that becomes the preprocessing `output_dir`.

**Preprocessing (`PreprocessingPage` + `stepCatalog.ts`)** — renders the backend's
`/preprocessing/applicable` response: each step as a `StepCard` with its status badge,
"why" text, parameter form, an opt-in *Run quality check* checkbox (hidden with a reason
when the step has none), the before/after modal, and the QC box. `BrainMaskEditor` drives
`POST /preprocessing/mask-preview` interactively so the mask the user tunes is the mask that
gets applied. `qcGlossary.ts` holds the plain-language definitions of every QC metric.

**Denoising (`DenoisingPage`, 916 LOC)** — reads `/denoising/applicable`, disables what
cannot be offered *with the reason shown*, and renders `OutlierExplanations` — one entry per
discarded volume with its measured values, the thresholds they crossed, and the templated
sentence explaining the decision.

**Visualize (`VisualizationPage`, 612 LOC)** — layout and cross-panel wiring only; the atlas,
ROI and connectivity panels act on whichever panel is selected. Deliberately has **no page
header**: every pixel of height goes to the brain.

**Edu 3D Brain** — loads the ~2.1 MB mesh once (module-level cache survives page switches),
then swaps ~30 KB of per-vertex labels per atlas. Networks can be rendered as connectome
edges (`eduConnectome.ts`, with `CONNECTOME_PROVENANCE`). It **records nothing**.

## 9.6 Theming

`theme/tokens.css` defines the palette as CSS custom properties on `:root` with a
`[data-theme]` override, consumed through Tailwind's `bg-surface`, `text-ink`,
`border-line`, `text-accent`, `bg-signal-pos` … utilities. `applyTheme.ts` sets the attribute
on `<html>`; the choice is persisted in `appStore`. Viewer chrome keeps its own dark
`--viewer-*` tokens regardless of theme, because a bright surround changes how a brain image
is read.

## 9.7 Build

| Command | Effect |
|---|---|
| `bun run build` | `vite build` → `dist/`, then `electrobun build` copies `dist/index.html` → `views/mainview/index.html` and `dist/assets` → `views/mainview/assets` |
| `bun run dev` | build + `electrobun dev` |
| `bun run hmr` | Vite dev server on 5173 (strictPort) |
| `bun run test` | Vitest (jsdom), `src/mainview/__tests__/**/*.test.ts` |
| `./niarb` | production-style desktop launch: builds if the code changed, starts the backend, opens the window, `--install` adds a `.desktop` entry |

Vite manual chunks: `three` (three + fiber + drei), `recharts`, `vendor`
(react, react-dom, zustand); `resolve.dedupe` pins single copies of React and the Three
stack, which is required for react-three-fiber to work at all.

## 9.8 Verified by

`src/mainview/__tests__/` — 12 files, **111 passing cases**: `app.test.ts` (21),
`overlayStore.test.ts` (17), `setupPolish.test.ts` (16), `edu3d.test.ts` (16),
`denoising.test.ts` (9), `visualizePage.test.ts` (9), `atlasColorMap.test.ts` (6),
`pipeline.test.ts` (5), `notebook.test.ts` (5), `applyTheme.test.ts` (3),
`appStoreTheme.test.ts` (2), `qcPanel.test.ts` (2).
