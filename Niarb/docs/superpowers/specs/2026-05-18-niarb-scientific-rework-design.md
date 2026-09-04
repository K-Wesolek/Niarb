# Niarb — Scientific Rework: Clinical UI + Reproducibility Notebook

**Date:** 2026-05-18
**Status:** Approved (design)
**Scope:** Frontend only. No backend changes. No behavioral rewrites of existing analysis/preprocessing logic.

## 1. Problem & Goals

Niarb currently has a generic, "AI-default" look (default Tailwind palette, gray-50
surfaces, solid indigo accents, heavy rounded cards) and hides the scientific
process from the user. We want it to feel like polished medical/neuroscientific
software while staying approachable for students and young researchers, and we
want every scientific action the user takes to be captured as a reproducible
record.

Goals:

1. Replace the AI-generic look with a **Clinical Workstation** design system
   (light) plus a **dark mode** toggle — same palette, dimmed, not a separate design.
2. Make the scientific process **visible and controllable**: a persistent
   pipeline stepper, visible parameters, consistent run/progress status, and a
   provenance panel/notebook.
3. Add a **Notebook / Scripting** tab that records scientific actions as a
   chronological **Markdown lab notebook** and a parallel **Jupyter-like Python
   notebook** (nibabel / nilearn / scikit-learn style).

Non-goals: backend changes; executing generated code in-app; rewriting
analysis/preprocessing behavior; recording navigation/viewer noise.

## 2. Design Decisions (locked)

- **Visual direction:** A · Clinical Workstation (light) + dark mode toggle.
  Keep the existing sidebar structure: icon + label + description per item
  (e.g. "Dashboard" / "Results overview"). Only restyle, do not restructure nav.
- **Generated code style:** Realistic Python in nibabel / nilearn /
  scikit-learn style, plus a Markdown lab-notebook narrative. Generated
  client-side from the action log. **Not executed in-app**; clearly labeled as
  a reproducible illustrative script.
- **"Control over the process"** = all of: persistent pipeline bar, visible
  parameters, run/progress/status, and an always-available provenance panel.
- **Recording granularity:** scientific steps only — dataset load, group
  assignment, preprocessing step runs, analysis runs, export. No page
  navigation or viewer-setting noise.
- **Provenance architecture:** Approach 3 — explicit `recordAction()` calls at
  scientific action points + a single **recipe registry** mapping each event
  kind to `{ markdown(e), python(e) }`.

## 3. Architecture

### 3.1 Theme system

- New `src/mainview/theme/tokens.css`: CSS custom properties under
  `:root` (light) and `[data-theme="dark"]` (dark). Tokens:
  `--surface`, `--surface-2`, `--surface-3`, `--line`, `--text`,
  `--text-muted`, `--accent`, `--accent-soft`, `--signal-pos`,
  `--signal-neg`, `--signal-warn`, `--viewer-bg`.
- `tailwind.config.js` `theme.extend.colors` maps semantic names
  (`surface`, `line`, `text`, `accent`, …) to `var(--…)` so existing utility
  class patterns can be migrated to semantic tokens
  (e.g. `bg-gray-50` → `bg-surface`, `text-indigo-600` → `text-accent`).
- `theme: 'light' | 'dark'` added to `appStore` (persisted via existing
  `partialize`). A small `ThemeProvider` (or an effect in `App.tsx`) sets
  `document.documentElement.dataset.theme`. Default `light`.
- Radii reduced to 4–6px via a token (`--radius`); shadows minimized to
  hairline borders using `--line`.

Migration is **token-swap only** — no markup/logic changes to page bodies
beyond replacing color utility classes with semantic ones, done shell-first
then page-by-page.

### 3.2 App shell

- `Sidebar.tsx`: keep `navItems` (icon + label + description). Add a
  `notebook` entry. Restyle: active state = left accent border +
  `bg-accent-soft` tint + `text-accent` (replace the solid `bg-indigo-600`
  block). Collapsed behavior unchanged.
- New `components/layout/StatusBar.tsx` (persistent, top): app name, backend
  status chips (python version / FSL / SPM / GPU) sourced from
  `backendStatus`, active dataset name + scan count, theme toggle (☾/☀).
  Rendered once in `App.tsx` above the routed page.
- New `components/layout/PipelineBar.tsx` (persistent, under StatusBar):
  ordered stages Upload → Preprocessing → Visualize → Analysis → Notebook →
  Export. Each stage's state (`done` / `active` / `pending`) is derived by a
  pure selector `derivePipelineState(store)` (dataset present →
  Upload done; any completed preprocessing result → Preprocessing done; etc.).
  `active` = `currentPage`. Clicking a stage calls `setCurrentPage`.
- `App.tsx` layout becomes: `Sidebar | (StatusBar / PipelineBar / routed page)`.
  Existing per-page `ErrorBoundary` wrapping is preserved.

### 3.3 Process-control polish

- Shared `components/common/ParamTable.tsx`: renders a `Record<string, …>`
  as an uppercase-label / monospace-value table. Used by Preprocessing and
  Analysis to surface the parameters of each configured/run step (read-back).
- Shared `components/common/RunStatus.tsx`: consistent run/cancel control +
  progress bar + live status text, bound to existing progress state /
  WebSocket updates (no new backend calls). Applied in PreprocessingPage and
  AnalysisPage where ad-hoc status UI exists.
- This section is restyle/extraction only — existing run logic and API calls
  are reused as-is.

### 3.4 Provenance engine

- `src/mainview/types/provenance.ts`:
  ```ts
  type ProvenanceEvent =
    | { kind: 'dataset_loaded'; id; ts; fileCount; formats; }
    | { kind: 'groups_assigned'; id; ts; groups: {name; count}[]; }
    | { kind: 'preprocessing_run'; id; ts; step; params; metrics?; }
    | { kind: 'analysis_run'; id; ts; goal; algorithm; params; metrics?; }
    | { kind: 'export'; id; ts; format; options; };
  ```
  All events share `id` (uuid), `ts` (ISO string), and a human `title`.
- `src/mainview/stores/provenanceStore.ts` (zustand + persist): `sessionId`
  (uuid, regenerated on "clear session"), `startedAt`, `events: ProvenanceEvent[]`,
  `recordAction(e)`, `clearSession()`. Persisted in full (events are small,
  metadata-only — no volumes/blobs).
- `src/mainview/services/provenance/recipes.ts`: the **recipe registry**
  `recipes: Record<Kind, { markdown(e): string; python(e): string }>`.
  - `python` emits realistic nibabel/nilearn/scikit-learn snippets
    (e.g. `image.smooth_img(img, fwhm=6)`), with comments carrying the
    real parameter/metric values.
  - `markdown` emits a numbered lab-notebook paragraph.
- `src/mainview/services/provenance/render.ts`:
  - `renderMarkdown(session)` → full `.md` (session header + numbered steps).
  - `renderNotebookCells(session)` → ordered cells: cell `[1]` = import header
    (union of imports needed by present event kinds), then one cell per event.
  - `renderIpynb(session)` → minimal valid `.ipynb` JSON (nbformat 4) from the
    cells. `renderPython(session)` → concatenated `.py` with section comments.
- Integration points (add `recordAction` calls only — no logic change):
  - `UploadPage`: after files load → `dataset_loaded`; after group
    assignment commit → `groups_assigned`.
  - `PreprocessingPage`: when a step run completes (or starts, with status
    update) → `preprocessing_run`.
  - `AnalysisPage`: when an analysis run is launched/completed →
    `analysis_run`.
  - `ExportPage`: on export → `export`.

### 3.5 Notebook / Scripting page

- `components/notebook/NotebookPage.tsx` + nav entry `notebook`
  ("Notebook" / "Reproducible log"), wired into `App.tsx` `renderPage` and
  `AppPage` type.
- View toggle: **Lab Notebook** — structured paragraphs rendered directly
  from events as styled React blocks (numbered step heading + body), **no
  markdown-parser dependency**; the same content is what `renderMarkdown`
  serializes for the `.md` download — and **Code** (stacked
  Jupyter-like cells, numbered `[n]`, per-cell copy, monospace, light syntax
  tinting via spans — no syntax-highlight dependency).
- Toolbar: copy all, download `.py`, download `.ipynb`, download `.md`,
  regenerate, clear session (confirm). Downloads via `Blob` + anchor.
- Empty state: short guidance for new users explaining that performing
  scientific steps (load → preprocess → analyze → export) fills the notebook
  automatically, with a one-line note that the code is an illustrative
  reproducible script, not executed in-app.
- Updates live from `provenanceStore` subscription.

## 4. File / Module Plan

New:
- `src/mainview/theme/tokens.css`
- `src/mainview/theme/ThemeProvider.tsx`
- `src/mainview/components/layout/StatusBar.tsx`
- `src/mainview/components/layout/PipelineBar.tsx`
- `src/mainview/components/common/ParamTable.tsx`
- `src/mainview/components/common/RunStatus.tsx`
- `src/mainview/components/notebook/NotebookPage.tsx`
- `src/mainview/components/notebook/LabNotebookView.tsx`
- `src/mainview/components/notebook/CodeNotebookView.tsx`
- `src/mainview/types/provenance.ts`
- `src/mainview/stores/provenanceStore.ts`
- `src/mainview/services/provenance/recipes.ts`
- `src/mainview/services/provenance/render.ts`
- `src/mainview/services/provenance/derivePipelineState.ts`

Modified (token swap + small wiring):
- `tailwind.config.js`, `src/mainview/index.css`, `src/mainview/App.tsx`,
  `src/mainview/stores/appStore.ts`, `src/mainview/types/index.ts`,
  `components/layout/Sidebar.tsx`, `components/layout/PageLayout.tsx`,
  and page components (`UploadPage`, `PreprocessingPage`, `AnalysisPage`,
  `DashboardPage`, `ExportPage`, `VisualizationPage`, `ViewerControls`) —
  color-utility → semantic-token replacement; `recordAction` calls at the
  4 integration points.

## 5. Testing

Vitest (existing setup):
- `recipes.test.ts`: for each event kind, a representative event → snapshot of
  expected `markdown` and `python` output.
- `render.test.ts`: `renderMarkdown` / `renderNotebookCells` /
  `renderIpynb` produce a well-formed doc; `.ipynb` parses as valid JSON with
  nbformat 4 and the right cell count.
- `provenanceStore.test.ts`: `recordAction` appends; `clearSession` resets
  events and rotates `sessionId`.
- `derivePipelineState.test.ts`: stage states for representative store shapes.
- Light render smoke test for `NotebookPage` empty state.

## 6. Risks & Mitigations

- **Token migration regressions** (missed hard-coded colors): migrate
  shell-first, then page-by-page; keep tokens visually close to current intent;
  manual pass per page after swap.
- **Generated code looking fake/wrong:** keep snippets idiomatic and minimal;
  carry real parameter/metric values in comments; label the notebook clearly
  as an illustrative reproducible script.
- **Scope creep into backend / behavior:** guardrail — only color tokens,
  shell additions, `recordAction` call sites, and the new notebook modules;
  no edits to API calls or analysis logic.

## 7. Out of Scope

Backend changes; executing notebooks; markdown/syntax-highlight third-party
deps; new analysis features; viewer/navigation event recording; mobile layout.
