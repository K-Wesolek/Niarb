# DESIGN-PROPOSALS — design audit of the rest of Niarb

Scope: Setup/Upload, Visualization (+ connectivity/atlas/ROI panels), Notebook, Export, Edu 3D Brain,
Resources, app shell (Sidebar, StatusBar, PipelineBar, PageLayout, toasts), common components.
Preprocessing and Denoising are covered by `WIZARD-UX-SPEC.md` and are only mentioned where a
finding is app-wide.
**Proposals only — nothing here is implemented.**

Priority: **P0** fix before any demo / thesis figure · **P1** next pass · **P2** later.
Effort: **S** < ½ day · **M** 1–2 days · **L** > 2 days.
Heuristic tags (Nielsen): H1 visibility of status · H2 match with real world · H3 user control ·
H4 consistency · H5 error prevention · H6 recognition over recall · H7 flexibility · H8 minimalism ·
H9 error recovery · H10 help.
Contrast figures below were computed from `src/mainview/theme/tokens.css` (WCAG 2.x relative
luminance).

---

## Quick wins (≤ ½ day each, high value)

1. **Export page describes a machine-learning product** — "confusion matrix, ROC curve, feature
   importance, accuracy, algorithm" (`export/ExportPage.tsx:53, 103, 110, 296–301`). Replace copy
   now even before the page is rebuilt (X-1). Also sidebar tagline "fMRI & MRI Visualization & ML"
   (`layout/Sidebar.tsx:92`).
2. **"F-map" is a mislabel** for a seed correlation (r) map (`visualization/FunctionalConnectivityPanel.tsx:275, 351, 393, 413`).
   Rename to "Seed correlation map (r)"; drop "Peak F" or rename (V-1).
3. **One name for page 1**: sidebar "Upload", header "Upload Data", five other places "Setup page",
   CLAUDE.md "Setup" (`Sidebar.tsx:26`, `UploadPage.tsx:300`, `VisualizationPage.tsx:335,342`,
   `OverlayManager.tsx:261`, `InputPanel.tsx:86`). Pick **"Setup"** everywhere.
4. **One backend-down instruction**: `./niarb` (Preprocessing), `./run_backend.sh`
   (`DenoisingPage.tsx:658`), "Start the backend server" (`App.tsx:63`), "Start it"
   (`NotebookPage.tsx:93`). Use one string in one constant.
5. **Error toasts disappear after 5 s and are truncated** (`App.tsx:77–82, 172 truncate`). Keep
   errors until dismissed, allow wrapping, add `role="status"`/`role="alert"` (C-3).
6. **Spinner that does not spin visibly**: `border-accent border-t-accent` (`UploadPage.tsx:398`) —
   both borders same colour. Use `border-line border-t-accent`.
7. **Off-brand gradient** `#6366f1 → #ec4899` on the upload progress bar (`UploadPage.tsx:411`) —
   replace with `bg-accent`.
8. **Native `window.confirm`** for destructive actions (`UploadPage.tsx:511`, `NotebookPage.tsx:47`)
   — use existing `ConfirmDialog` with `danger`.
9. **`hover:bg-accent` on `bg-accent` buttons** is a no-op hover in 13 places (e.g.
   `UploadPage.tsx:306`, `PreprocessingPage.tsx:546`, `VisualizationPage.tsx:339,477`,
   `ExportPage.tsx` export button). Use `hover:opacity-90` (as `ConfirmDialog` does).
10. **Icon-only buttons have no accessible name** — only 5 `aria-label`s in the whole UI (viewer
    toolbar `VisualizationPage.tsx:403–472`, sidebar collapse `Sidebar.tsx:133–138`, toast close
    `App.tsx:173`, overlay up/down `OverlayManager.tsx:361,369`). Add `aria-label` (+ `aria-pressed`
    on toggles).

---

## 1. Cross-cutting findings

### C-1 · Information architecture: three navigation systems disagree — P0 · M · H4 H1
- **Where:** `layout/Sidebar.tsx:25–32` (6 workflow items incl. Denoising), `services/pipeline.ts:21–27`
  (PipelineBar: 5 stages, **no Denoising**), CLAUDE.md §4 (Setup → Preprocessing → Visualization →
  Analysis/Notebook → Export).
- **Problem:** the top PipelineBar and the sidebar show different workflows; Denoising, a required
  stage for connectivity, is missing from the "pipeline" users are told to follow. PipelineBar marks
  Preprocessing "done" when *any single step* completed (`pipeline.ts: preprocessingDone`), which
  overclaims.
- **Why it matters:** students learn the workflow from the chrome. A missing stage teaches that
  denoising is optional; a green tick after one step teaches that one step is "preprocessing".
- **Proposal:** single source `WORKFLOW_STAGES` shared by Sidebar and PipelineBar: Setup ·
  Preprocessing · Denoising · Visualize · Notebook · Export. Stage status from the wizard run model
  (`n/9 steps`, verdict colour) rather than "any completed". Consider removing the duplicated
  PipelineBar entirely once the sidebar shows progress badges (saves 36 px of vertical space in the
  viewer, see C-6).

### C-2 · Terminology drift — P0 · S · H4 H2
| Concept | Variants found | Proposal |
|---|---|---|
| Page 1 | Upload, Upload Data, Setup | **Setup** |
| Viewer page | Visualize, Visualization, viewer | **Visualize** (nav) / "viewer" (in prose) |
| Head-motion step | "Realign & Unwarp" (`registry.py`, `stepCatalog.ts:447`) though unwarp is not done | **Realignment (head motion)** |
| Brain extraction | skull stripping, BET, Brain Extraction | **Brain extraction** |
| Output files | "Clear Cache" deletes *preprocessed outputs* (`PreprocessingPage.tsx:801–805`) | "Delete Niarb's working files…" and state what is deleted |
| Volumes | volumes, timepoints, `t`, frames | **volumes** in UI; "× 200 volumes" not "× 200t" (`VisualizationPage.tsx:386`) |
| Remove from list vs delete from disk | "Delete All … cannot be undone" only removes from the session (`UploadPage.tsx:511`) | "Remove all from this session (files on disk are not touched)" |
- **Why:** in scientific software a word is a claim. "Unwarp" and "Delete" promise things that do not
  happen — the first overclaims the method, the second scares the user.
- **Proposal:** `src/mainview/copy/glossary.ts` with canonical terms + a vitest that greps
  components for banned variants (pattern already used for `denoisingCopy.ts`).

### C-3 · Notifications: errors vanish, text truncated, no live region — P0 · S · H1 H9
- **Where:** `App.tsx:76–82` (5 s auto-dismiss for every type; the timer only tracks the latest
  toast), `App.tsx:159–172` (`truncate`), toast colours `bg-signal-warn text-white`.
- **Problem:** an error with a path or a cause is cut to one line and disappears before it can be
  read; warnings are white on amber (light **3.6:1**, dark **2.0:1**); success in dark theme white on
  `#2bb6a3` **2.5:1**. No `aria-live`, so screen readers never hear results.
- **Proposal:** success/info 5 s, warning 10 s, error sticky; wrap text (max 4 lines + "Details");
  use soft backgrounds (`bg-signal-*-soft text-ink border-signal-*`) with a coloured icon; container
  `aria-live="polite"`, errors `role="alert"`. Avoid toasts for results that are already visible in
  the page (wizard spec §8.4).

### C-4 · Accessibility baseline — P0 · M
- **Accessible names:** 5 `aria-label`s app-wide; all icon buttons rely on `title` (not announced
  reliably, not shown on keyboard focus). Add names + `aria-pressed` for toggles (2D/3D, 1/2 panels,
  link crosshairs, side panel).
- **Focus visibility:** only 8 components define any focus style. Add a global
  `:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px }` in `index.css`.
- **Tooltip is mouse-only** (`common/Tooltip.tsx:22–28`): `onMouseEnter/Leave` on a non-focusable
  `div`, no `role="tooltip"`, no `aria-describedby`. Keyboard and screen-reader users never get any
  of the explanatory copy the app is built around. Make the trigger a `<button type="button">`,
  show on focus, `aria-describedby`, `Esc` closes.
- **Dialogs:** `ConfirmDialog` / `QcPlotModal` / `BeforeAfterModal` lack `aria-labelledby`, focus
  trap and focus return. Add a small shared `Modal` primitive.
- **Tiny type:** 72 uses of `text-[9px]`/`text-[10px]`, incl. explanatory paragraphs and legends
  (`FunctionalConnectivityPanel.tsx:393–404`, `AtlasPanel.tsx:233–267`, `RoiPanel.tsx:140–190`,
  `EduBrainScene.tsx:142–143` at 8–9 px). Minimum 11 px for any text, 12 px for sentences.
- **Contrast:** `text-ink-muted` (#6b7682) on page background `surface` (#eef1f4) = **4.1:1** —
  fails AA for the small muted text used everywhere; on `surface-2` (white) it passes (4.6:1).
  Darken light `--text-muted` to ~#5d6773. White text on light `accent` #0d8a7c = **4.25:1**
  (fails AA for 12 px buttons); dark `accent` #2bb6a3 with white = **2.5:1**. Proposal: add token
  `--on-accent` (light: #ffffff with accent darkened to ~#0b7a6e; dark: #0e1318) and use
  `text-on-accent` instead of `text-white` on accent fills.
- **Colour-only meaning:** loaded/pending file status (`UploadPage.tsx:545–551`), sample stage chips,
  r-map legend — add icons or text.

### C-5 · Dark mode consistency — P1 · M
- Hard-coded colours bypass tokens: `BoldChart.tsx:61–89` (#111827, #9ca3af, #60a5fa…),
  FunctionalConnectivityPanel legend and Recharts lines (`:394, 496, 498`), `EduBrainScene.tsx:142–143,
  286`, upload gradient (`UploadPage.tsx:411`), `bg-black` viewer well (`ViewerPanel.tsx:135`, use
  `bg-viewer-bg`). Colormap gradients in `OverlayManager.tsx:47–59` are legitimately fixed (they are
  data colormaps) — keep, but document as the exception.
- Matplotlib QC PNGs are white rectangles in dark mode (see wizard spec §8.6).
- `Tooltip` uses `text-white bg-viewer-bg` in both themes — acceptable, but it is the only dark
  element in light mode; consider `bg-ink text-surface-2`.
- Theme toggle offers Light/Dark only (`StatusBar.tsx:53–60`); add "System" (desktop apps are
  expected to follow OS).

### C-6 · Chrome consumes the viewer's space — P1 · S · H8
- **Where:** `App.tsx:118–120` + `PageLayout.tsx:12–17`: StatusBar (≈36 px) + PipelineBar (≈36 px) +
  page header with `text-2xl` title and subtitle (≈76 px) ≈ 150 px before any content. The viewer
  page has its own toolbar on top of that.
- **Why:** the MVP is the viewer; on a 900 px-high laptop a third of the height is chrome. Backend
  status and FSL/SPM availability are shown twice (StatusBar and Sidebar footer).
- **Proposal:** compact header variant (`PageLayout dense`) — 18 px title, subtitle in a tooltip —
  default on Visualize and Edu 3D; merge StatusBar into the sidebar footer (brand, backend, theme);
  drop PipelineBar once the sidebar carries progress (C-1).

### C-7 · InfoCards everywhere, never dismissible — P1 · S · H8
- **Where:** `common/Tooltip.tsx:54–83` used at the top of Upload, Preprocessing, Denoising, Export.
- **Problem:** a bordered accent box above every page becomes banner-blind on the second visit and
  pushes the task down.
- **Proposal:** collapsible with persisted state (`usePersistentState('info.<page>')`), collapsed to a
  single "About this page ⓘ" line after first dismissal.

### C-8 · UX writing for scientific software — P1 · S (ongoing)
Principles (same as wizard spec §9): numbers with units and a comparator; name sources of thresholds;
verbs on buttons; sentence case; no exclamation marks; honest scope. Violations found:
- Title Case buttons mixed with sentence case: "Browse Files", "Select Folder", "Delete All",
  "Continue to Preprocessing", "Try Again", "Copy Error", "Export Ready!", "Download File",
  "Open Output Folder", "Clear Cache" vs "Add to visualisation", "Show F-map on brain".
- Exclamation marks: "Export Ready!" (`ExportPage.tsx:344`), "Preprocessing completed!"
  (`PreprocessingPage.tsx:310`), "All steps completed!" (`:596`).
- British/American mix: "visualisation" (`StepCard.tsx:241`) vs "Visualization" (nav).
  Pick one (thesis uses British: normalisation, visualisation).
- Unexplained status words: "Pending" / "On backend — opens on demand" (`UploadPage.tsx:545–551`)
  — say what the user can do ("Not opened yet — opens when you view it").
- Vague errors: "Download failed" (`ExportPage.tsx:211`), "Something went wrong"
  (`ErrorBoundary.tsx:58`). Pattern: *what failed · why (if known) · what was kept · what to do*.
- Overclaims: "the map shows only where there's a real connection"
  (`FunctionalConnectivityPanel.tsx:401–403`) — a threshold on r is a display rule, not evidence of
  a real connection (thesis: "such a map is descriptive").

### C-9 · Empty / loading / error states — P1 · S
| Where | Current | Proposal |
|---|---|---|
| Notebook while loading (`NotebookPage.tsx:124–133`) | renders nothing while `feed.loading` | skeleton rows + "Reading the session…" |
| Upload, backend down (`UploadPage.tsx:322`) | bundled datasets section silently absent | show the section with "Bundled datasets need Niarb's engine — it is starting / not running" |
| Export, no analyses (`ExportPage.tsx:285–287`) | "No completed analyses to export." after the user already chose a format | show before format choice, with link to Notebook |
| Visualize, no data (`VisualizationPage.tsx:332–343`) | good, but button says "Go to Setup" with a back arrow | add "Load the sample dataset" primary action directly here |
| Viewer panel empty (`ViewerPanel.tsx:138`) | "Nothing loaded in this panel." | fine; add the file picker inline instead of "pick a file above" |
| Error boundary (`ErrorBoundary.tsx:54–80`) | dark card on light page, "Something went wrong" | themed card; name the area ("The viewer crashed"); state that data and session are safe; "Reload this page" + "Copy details" |

---

## 2. Setup / Upload (`components/upload/UploadPage.tsx`, 602 lines)

| ID | Location | Problem | Why it matters | Proposal | P | E |
|---|---|---|---|---|---|---|
| U-1 | `:317`, file list `:524–577` | Info card promises "Structural vs functional is detected automatically" but the file list never shows the detected modality, and there is no way to **assign files to the workflow** or override (CLAUDE.md §4.1). | Wrong assignment silently breaks the pipeline; users cannot confirm what Niarb thinks the file is. | Each file row shows a modality badge (T1 structural 3D / BOLD 4D / mask / other) + dims, voxel size, volumes, TR; a "Role" select (Anatomical T1 · Functional run · Not used) feeding the wizard Start screen. Mismatch warning (e.g. 3D marked as functional). | P0 | M |
| U-2 | `:511` | `window.confirm` "Delete all … cannot be undone" — actually removes from the session only. | Frightening + inaccurate; native dialog breaks visual language. | `ConfirmDialog`: "Remove all files from this session? Files on disk are not touched. Outputs already written stay in your working folder." Button "Remove all". | P0 | S |
| U-3 | `:566–572` | Single-file remove has no confirm and no undo. | Easy mis-click next to the Eye icon. | Undo toast ("Removed sub-01_bold.nii.gz · Undo") instead of a confirm. | P1 | S |
| U-4 | `:302–311`, `:580–598` | Two identical "Continue to Preprocessing" CTAs plus "Skip to Visualization". | Duplicate primaries dilute the path; "Skip" frames visualizing raw data as cheating. | Keep one primary in the footer; rename secondary "Open in the viewer first". | P2 | S |
| U-5 | `:449–466` | Subfolder filter is a free-text field in the drop zone ("anat, func"); BIDS is mentioned but not parsed. | Recall-based (H6); students do not know BIDS folder names. | After a folder drop, show detected BIDS entities (sub, ses, anat/func) as checkable chips; hide the filter under "Advanced". | P2 | M |
| U-6 | `:398`, `:411` | Spinner colour bug; off-brand gradient. | Perceived quality. | Quick wins 6–7. | P0 | S |
| U-7 | `:264–268` | Large-file warning toast per file ("too large to preview in the browser"). | A folder of 10 runs = 10 toasts. | Aggregate into one row-level badge "Opens via engine (large file)". | P1 | S |
| U-8 | samples card `:329–331` | Good: provenance ("OpenNeuro ds000003, public domain"). Missing: size and what the sample is best for, in the same terms as the wizard ("T1 + one BOLD run — enough for the whole pipeline"). | Educational framing of the sample. | Add "Try the whole pipeline" sample preset that loads T1+BOLD and assigns roles. | P1 | S |
| U-9 | working folder | CLAUDE.md §4.2 asks the user to **choose a working folder with input/ and output/**; today each tab has its own optional output-folder field ("empty = Niarb's managed folder"). | Outputs scatter across folders; the "managed folder" is invisible. | Move working-folder choice to Setup (once), show it in the StatusBar/sidebar; tabs inherit it. See wizard spec §2.5. | P0 | M |

---

## 3. Visualize (`components/visualization/*`)

| ID | Location | Problem | Why it matters | Proposal | P | E |
|---|---|---|---|---|---|---|
| V-1 | `FunctionalConnectivityPanel.tsx:275, 351, 386, 393, 413` | Seed correlation map labelled **"F-map"**; legend runs −1…+1 (that is r). "Peak F = r²(n−2)/(1−r²)" presented as "Bigger = less likely to be chance", using the raw number of volumes. After band-pass and regression the effective degrees of freedom are far lower, so this F is inflated. | Scientific honesty is a stated product value; a student will copy "F-map" and a meaningless F into a thesis. | Rename "Seed correlation map (Pearson r)"; button "Compute seed map"; remove Peak F or show it as "not corrected for autocorrelation or filtering — do not interpret as significance"; if a statistic is wanted, show Fisher z. | P0 | S |
| V-2 | `FunctionalConnectivityPanel.tsx:401–403` | "Sub-threshold voxels are transparent — the map shows only where there's a real connection." | Threshold ≠ evidence (thesis §Figure 9). | "Voxels with \|r\| below the threshold ({t}) are hidden. The threshold is a display choice — change it and the map changes." Always print the threshold on the map legend and in the notebook entry. | P0 | S |
| V-3 | `ViewerPanel.tsx:122–124`, `FunctionalConnectivityPanel.tsx:279–318`, `RoiPanel.tsx:140–150` | Coordinates shown/typed as bare `(x, y, z)` with no unit or space — voxel indices in some places, placeholders "x y z" for ROI centre (voxel? mm?). Atlases and literature use **MNI mm**. | Students look up published MNI coordinates; typing them into a voxel field lands in the wrong place silently. | Every coordinate readout shows both: `vox (45, 54, 45) · MNI (−2, −52, 26) mm`; inputs have a unit toggle [MNI mm | voxel], default MNI when the image is in MNI space. Add the intensity value under the crosshair. | P0 | M |
| V-4 | toolbar `VisualizationPage.tsx:396–481` | Seven icon/segmented controls without labels, keyboard shortcuts only in `title` (1, 2, C, B). "Notebook →" primary button sits among viewer controls. | Recognition over recall (H6); primary colour wasted on navigation. | Group: [Layout: 1 panel · 2 panels · link] [View: 2D · 2D+3D] [Tools: Connectivity · Side panel] [Fullscreen]; add a "⌨ Shortcuts" popover; move "Notebook" to a secondary text link. | P1 | S |
| V-5 | side panel `VisualizationPage.tsx:550–607` | Layers, Atlas, ROI, Region×region matrix and Viewer controls stacked in a 320 px column; with two panels a Panel A/B switch changes the meaning of everything below it. | Long scroll; easy to edit panel B while looking at A (mode error). | Tabs at the top of the side panel: **Layers · Atlas & ROI · Analysis**; panel switch shows the file name ("Editing: A · sub-01_bold_nr") and tints the active viewer's border. | P1 | M |
| V-6 | Analysis entry point | CLAUDE.md §4.4: analysis = viewer + a panel you can switch on/off quickly, with an **info panel** explaining voxel-to-voxel / seed-to-voxel / seed-to-seed / region-to-region. Today: Connectivity button (4D only, disabled otherwise with a hover-only reason), region×region matrix hidden in the side panel. | The analytic modes are the educational core; they are scattered. | One "Analysis" drawer with four mode cards (seed→voxel, voxel↔voxel, ROI↔ROI, atlas matrix), each with a 2-line plain explanation and "needs: 4D data" state explained inline, not in a tooltip on a disabled button. | P1 | M |
| V-7 | `FunctionalConnectivityPanel.tsx:496–498`, `BoldChart.tsx:61–89` | Charts hard-code colours, 9 px axis labels, no axis units (BOLD "intensity" arbitrary units, time in volumes vs seconds). | Charts are evidence; unlabeled axes are not. | Axis titles with units ("BOLD signal (a.u.)", "time (s)"); tokens for colours; ≥ 11 px ticks; colour-blind-safe pair (blue/orange rather than red/blue for A/B lines). | P1 | S |
| V-8 | `AtlasPanel.tsx:185–198` | "Apply" / "Remove" as tiny buttons in the section header; the select changes the atlas immediately only when one is active. | Inconsistent commit model (H4). | Select always applies immediately; header shows an on/off switch. | P2 | S |
| V-9 | `AtlasPanel.tsx:236–251` | Threshold slider labelled "Segmentation threshold" for a **probabilistic atlas** — "segmentation" collides with tissue segmentation. | Term collision with a preprocessing step. | "Probability threshold (%)". Keep the good coverage warning. | P1 | S |
| V-10 | `RoiPanel.tsx:139, 170–176` | "Circle around a voxel" then "Define sphere ROI". The explanation is correct but the label changes shape. The CLAUDE.md ask is "draw a small circle on a slice"; currently it is typed coordinates only. | Mismatch between words and action. | Label "Sphere around a point"; P2: click-drag on a slice to set centre and radius (NiiVue drawing), preview circle live. | P1 / P2 | S / L |
| V-11 | `OverlayManager.tsx` | Rich layer model (good). Missing: per-layer "what is this" (source step, space, threshold), and MNI template toggle is an icon only. | Provenance of overlays is what makes a figure reproducible. | Layer row subtitle: "from Denoising · MNI 3 mm · \|r\| ≥ 0.3". Label the template toggle "MNI152 template". | P1 | S |
| V-12 | 2-panel compare | Two panels exist; nothing guides "before vs after preprocessing". | This is the most common educational comparison. | Preset "Compare before/after" (A = input of a chosen step, B = its output, crosshairs linked), launchable from the wizard Result section. | P1 | S |

---

## 4. Notebook (`components/notebook/*`)

| ID | Location | Problem | Why it matters | Proposal | P | E |
|---|---|---|---|---|---|---|
| N-1 | `NotebookPage.tsx:73–76` | Downloads labelled only ".md .py .ipynb .sh". | Students do not know which artefact they need. | One "Download ▾" menu with descriptions: "Jupyter notebook (.ipynb) — run it cell by cell", "Python script (.py)", "Shell script (.sh) — reruns the whole session", "Markdown log (.md) — readable record". | P0 | S |
| N-2 | `NotebookPage.tsx:47, 77–82` | "Clear" uses `confirm()`, looks like a neutral button with red text, sits next to downloads. | Irreversible loss of the reproducibility record next to harmless buttons. | Move to a "⋯" menu; `ConfirmDialog danger` with "Download the notebook first" secondary action. | P0 | S |
| N-3 | overall | No structure: a flat feed. CLAUDE.md §4.5 wants a **Results overview dashboard** (block-editable) and the wizard adds a pipeline table. | Hard to find "the QC of normalisation" in 40 cells. | Top: Pipeline summary table (wizard spec §7.2) + sections Preprocessing / Denoising / Analyses / Figures with counts; left mini-TOC; filter chips (data ops · QC · figures · UI). | P1 | M |
| N-4 | `NotebookFeed.tsx:163–179` | Reorder/hide via up/down arrows only. | Reordering 20 blocks is tedious; hidden-block recovery is not obvious. | Drag handle + keyboard (Alt+↑/↓); "Hidden blocks (3)" drawer. | P2 | M |
| N-5 | `Sidebar.tsx:30` | Nav description "Analyse & record every step" — the notebook does not analyse; analysis runs in Visualize (`NotebookPage.tsx:14`). | IA mismatch. | "Reproducible record of every step". | P0 | S |
| N-6 | backend-off state `NotebookPage.tsx:87–95` | Amber text on white with no background, explanatory but long. | Warn text contrast 3.6:1. | Standard `Banner` component (see C-10). | P1 | S |

---

## 5. Export (`components/export/ExportPage.tsx`)

| ID | Location | Problem | Why it matters | Proposal | P | E |
|---|---|---|---|---|---|---|
| X-1 | `:32–128, 290–301` | The page exports `analysisResults` (ML runs: algorithm, goal, accuracy) with options for confusion matrices, ROC curves and feature importance. None of this exists in Niarb's workflow; users with preprocessing + connectivity results see "No completed analyses to export". | The final stage of the workflow is broken for the actual product. CLAUDE.md §4.5: export the results overview as HTML. | Rebuild around the session record: formats **HTML report** (results overview + pipeline report + QC figures + methods paragraph), **Notebook bundle** (.ipynb + .py + data manifest with hashes), **NIfTI maps** (seed maps, ROI masks, atlas matrices as .nii/.csv). Item picker = notebook blocks (checkboxes), not analyses. | P0 | L |
| X-2 | `:230–232` | "Choose what to include and who to share with" — there is no sharing control. | Promise not kept (H2). | Remove "who to share with". | P0 | S |
| X-3 | `:341–352` | "Export Ready!" + "Download File". | Tone; no file name/size/location. | "Report written: niarb-report-2026-10-01.html (4.2 MB) in output/reports" · [Open] [Show in folder]. | P1 | S |
| X-4 | PDF option | PDF report is offered; generation path unclear offline. | Offline-first promise. | If PDF is not generated locally, drop it and suggest "Print to PDF" from the HTML report. | P1 | S |

---

## 6. Edu 3D Brain (`components/edu3d/*`)

| ID | Location | Problem | Why it matters | Proposal | P | E |
|---|---|---|---|---|---|---|
| E-1 | `Edu3DBrainPage.tsx:141, 205` | Strong, honest framing ("This is not your scan", "nothing recorded"). | Keep — model for the rest of the app. | — | — | — |
| E-2 | `EduBrainScene.tsx:142–143, 286` | Hub labels at 8–9 px with hard-coded slate colours; canvas background fixed `#0f172a` regardless of theme. | Legibility; theme inconsistency with viewer (`--viewer-bg`). | Min 11 px labels; `var(--viewer-bg)`; label halo for contrast on the mesh. | P1 | S |
| E-3 | `EduControlPanel.tsx` | Sections "Parcellation / Canonical wiring / Display" — "canonical wiring" is jargon. | Students do not know the term. | "Typical network connections (from literature)" with a one-line note on the source. | P1 | S |
| E-4 | 3D interaction | Rotation/zoom affordances are implicit; no keyboard control for rotating or selecting regions. | Accessibility and discoverability. | On-canvas hint "Drag to rotate · scroll to zoom · click a region", fading after first interaction; region list as keyboard-accessible alternative to clicking the mesh (already partly there). | P2 | M |
| E-5 | link to data | No bridge from the edu atlas to the user's data ("show this network on my scan"). | Missed educational loop. | "Open this network in the viewer" → applies Yeo network as overlay on the current file. | P2 | M |

---

## 7. Resources (`components/resources/*`)

| ID | Location | Problem | Why it matters | Proposal | P | E |
|---|---|---|---|---|---|---|
| R-1 | `resourcesContent.ts:54–189` | All links are external URLs; the app is offline-first. No indication a link needs the network. | Clicking offline yields a silent failure (CLAUDE.md §2.4). | "↗ opens in your browser (needs internet)" on each link; bundle the one-paragraph summaries offline (already present). | P1 | S |
| R-2 | `ResourcesPage.tsx:115–136` | Section headers at 10 px uppercase. | Legibility. | 11–12 px, sentence case. | P2 | S |
| R-3 | content | Good "where Niarb hands over" framing. Add a **"Which Niarb step corresponds to which tool call"** table (BET ↔ S2, FAST ↔ S3, MCFLIRT ↔ F1, CONN denoising ↔ D1–D4). | Transfers learning to the tools students will use next. | Table generated from `pipelineGraph.ts`. | P2 | S |

---

## 8. App shell and common components

| ID | Location | Problem | Proposal | P | E |
|---|---|---|---|---|---|
| S-1 | `Sidebar.tsx:92` vs `StatusBar.tsx:33–35` | Two brand lines: "Niarb — fMRI & MRI Visualization & ML" and "NIARB · neuroimaging workstation". | One: "Niarb · learn and run fMRI preprocessing" (or similar); remove "ML". | P0 | S |
| S-2 | `Sidebar.tsx:108–129`, `StatusBar.tsx:38–47` | Backend status and FSL/SPM/GPU availability shown twice; "backend" is developer vocabulary. | Single status in sidebar footer: "Engine: running" / "Engine: not running — restart Niarb" (with the one canonical instruction). FSL/SPM availability only in Resources. | P1 | S |
| S-3 | `Sidebar.tsx:133–138` | Collapse toggle has no label; collapsed nav relies on `title`. | `aria-label="Collapse sidebar"`, `aria-expanded`; tooltips on focus. | P0 | S |
| S-4 | `Sidebar.tsx:62–67` | Active item uses `text-accent-text` on `bg-accent-soft`; in dark theme `--accent-text` is **#5fd0f5 (cyan)** — a different hue from accent teal. | Dark `--accent-text` should be a light teal (e.g. #5fd4c2) to stay on-brand. | P1 | S |
| S-5 | `common/ConfirmDialog.tsx:105` | Default cancel label "Keep going" is ambiguous in destructive contexts ("keep going with the deletion?"). | Require explicit `cancelLabel`; default "Cancel". | P1 | S |
| S-6 | `common/ParamTable.tsx` | Used for QC metrics without units or ranges. | Superseded in QC by `QcMetricTable` (wizard spec); keep for plain params. | P1 | S |
| C-10 | banners (many) | Five hand-rolled banner styles for backend-down, warnings, refusals (`PreprocessingPage.tsx:553–561`, `DenoisingPage.tsx:651–661`, `NotebookPage.tsx:87–95`, `AtlasPanel.tsx:204–208`…). | One `Banner` component: `tone = info|success|warn|error`, icon + title + body + actions, soft background, AA text. | P1 | S |
| C-11 | buttons | ~5 button recipes (primary big `py-4 text-lg`, primary `py-2`, secondary, tiny `text-[11px]`, link) re-typed inline. | `Button` primitive with `variant` (primary/secondary/ghost/danger) and `size` (sm/md/lg), consistent focus ring and disabled style (`disabled:opacity-50` + `cursor-not-allowed` + reason tooltip). | P1 | M |
| C-12 | page-level `PageLayout` | Every page builds its own "Back / Next" header actions with different labels ("Back", "Preprocessing", "Back to Notebook", "Continue to Preprocessing"). | `PageLayout` gets `prev`/`next` props rendering a consistent footer or header pair from `WORKFLOW_STAGES`. | P2 | S |

---

## 9. Suggested order of work (after the wizard)

1. Quick wins 1–10 (one afternoon).
2. C-1 IA unification + C-2 glossary + S-1 brand line.
3. V-1/V-2/V-3 (scientific honesty in the viewer) — these affect thesis figures.
4. X-1 Export rebuild on the session record (reuse wizard `PipelineReport`).
5. C-4 accessibility baseline (focus ring, Tooltip, Modal, names, contrast tokens).
6. U-1 + U-9 role assignment and working folder in Setup (needed by the wizard Start screen anyway).
7. N-3 notebook structure, V-5/V-6 analysis drawer, C-10/C-11 primitives.
