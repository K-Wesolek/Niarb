# WIZARD-UX-SPEC — Preprocessing & Denoising as a guided, two-path wizard

Status: design spec for implementation · Owner: design · Implementer: lead engineer
Domain source of truth: `../../../preprocessing_refinement.md` (the thesis text). Product: `../../../CLAUDE.md`.
Priorities: **P0** = must ship in this pass · **P1** = should ship · **P2** = later.

---

## 0. The one-paragraph brief

Preprocessing becomes an installer-style wizard with **two visible paths that meet**: the
**Structural path** (bias field → brain extraction → segmentation → normalisation) and the
**Functional path** (realignment → coregistration to T1 → normalisation reusing the T1→MNI
transform → smoothing), continued on the **Denoising tab** (confound regression → band-pass →
scrubbing, executed in one correctly ordered pass). Every step has the same seven-beat rhythm —
*About → Settings → Input → Run → Result → Quality → Next* — ends in a **pass / warn / fail verdict
that explains its own number**, and writes a complete record to the notebook. The user can walk the
path in order or jump anywhere; dependencies are enforced by **explaining and offering a one-click
fix**, never by a dead button. The end of the path is a **Pipeline report** that is both the
completion moment and the methods section of the user's paper.

---

## 1. Design principles (tie-breakers when this spec is silent)

1. **The picture is the check.** Each step's QC leads with a visual comparison (flicker, outline,
   carpet), numbers second. The thesis: *"whether [QC] happens depends on how easily the software
   produces the picture."* Niarb produces it without being asked.
2. **Honest over reassuring.** A verdict states the number, the threshold, and where the threshold
   comes from. Heuristic thresholds are labelled "Niarb heuristic". Nothing turns green unless it was
   measured.
3. **Path, not cage.** The recommended order is always visible and always the default next action,
   but any step can be opened, run on any file, re-run, or skipped with a reason.
4. **Dependencies are explained, not hidden.** A step that cannot run yet shows *what it needs, which
   step makes it, and a button that goes and makes it*.
5. **Nothing is lost.** Re-running upstream makes downstream **stale**, never deleted. Originals are
   never modified (CLAUDE.md §2.2).
6. **Everything is recorded.** If it changed data or produced a verdict, it is in the notebook with
   software, parameters, hashes, figures and verdict.
7. **One screen, one decision.** Advanced parameters stay collapsed; the primary button always says
   exactly what it will do ("Run brain extraction on sub-01_T1w_bf.nii.gz").

---

## 2. Information architecture

### 2.1 Where things live

| Tab (sidebar) | Content | Step ids (backend `STEP_SPECS`) |
|---|---|---|
| **Preprocessing** | Wizard shell: Start (S0/F0 data check) + Structural path + Functional path + Pipeline report | `quality_check`, `bias_field_correction`, `skull_stripping`, `tissue_segmentation`, `normalization`, `motion_correction`, `coregistration`, `normalization` (4D), `spatial_smoothing` |
| **Denoising** | Same wizard shell, Denoising segment of the functional path (D1–D4) + Denoising report | `/denoising/run` (one call) |

The Denoising tab is **the same pipeline map**, scrolled/focused on the denoising segment. Both tabs
render `<WizardShell>`; the tab only decides which segment is expanded and which step is focused on
entry. A user who finishes F4 sees "Continue to Denoising →", which switches tab *and* focuses D1 —
it must feel like the next page of the same installer, not a different tool.

### 2.2 The step graph (canonical order)

```
 START ─┬─ S0 Check T1 ── S1 Bias field ── S2 Brain extraction ── S3 Segmentation ── S4 Normalise T1 ─┐
        │                                  │ (T1 brain)            │ (WM/CSF maps)      │ (T1→MNI xfm)  │
        │                                  ▼                       │                    ▼               │
        └─ F0 Check BOLD ── F1 Realign ── F2 Coregister to T1 ── F3 Normalise BOLD ── F4 Smooth ──┐     │
                             │ (motion.tsv, FD)                                                   │     │
                             ▼                                    ▼                               ▼     │
                           D1 Confounds ── D2 Band-pass ── D3 Scrubbing ── D4 Run & review denoising ─┴─▶ REPORT
                           (needs motion.tsv + WM/CSF in BOLD space)
```

**Meeting points** (drawn as merge edges on the map, labelled with the artifact that crosses):
- S2 → F2: *brain-extracted T1* is the coregistration target.
- S4 → F3: *T1→MNI transform* is reused for the functional data.
- S3 → D1: *WM and CSF maps* (carried to MNI/BOLD grid) supply confound signals.
- F1 → D1/D3: *motion parameters + FD* supply motion regressors and scrubbing.

**Optional detours** (collapsed group "Not in the standard path", off by default, shown so the user
knows they exist): `slice_timing` (between F0 and F1), `distortion_correction` (refuses without
fieldmap — shown as honest skip). Registry keeps them `allowed`; the wizard renders them as
dashed nodes. `temporal_filtering` and legacy `denoising` in the preprocessing tab are **hidden** in
the wizard (they live in D2/D1).

### 2.3 Artifacts (the dependency currency)

Dependencies are declared on **artifacts**, not steps, so a user can satisfy them with a file made
elsewhere. Define in `components/wizard/pipelineGraph.ts` (P0):

| Artifact id | Produced by | Detected on disk as | Consumed by |
|---|---|---|---|
| `t1` | Start | user assignment (structural) | S0, S1 |
| `t1_bf` | S1 | `*_bf.nii.gz` | S2 |
| `t1_brain` + `t1_mask` | S2 | `*_bet.nii.gz`, `*_bet_mask.nii.gz` | S3, F2 |
| `seg_gm/wm/csf` | S3 | `*_seg_{gm,wm,csf}.nii.gz` | D1 (WM/CSF), S4 (carried) |
| `xfm_t1_mni` | S4 | `*_norm_xfm.txt` | F3 |
| `bold` | Start | user assignment (4D) | F0, F1 |
| `bold_mc` + `motion_tsv` | F1 | `*_mc.nii.gz`, `*_mc_motion.tsv` | F2, D1, D3 |
| `xfm_bold_t1` | F2 | `*_coreg_xfm.txt` | F3 |
| `bold_mni` | F3 | `*_norm.nii.gz` (4D) | F4 |
| `bold_sm` | F4 | `*_sm.nii.gz` | D1–D4 |
| `bold_nr` | D4 | `*_nr.nii.gz` | Visualization / seed map |

Each step node declares `requires: ArtifactReq[]` with `{artifact, hard: boolean, fallback?}`:

| Step | Hard requirement | Soft requirement (fallback shown to user) |
|---|---|---|
| S1 | `t1` | — |
| S2 | `t1` (any stage) | `t1_bf` (fallback: raw T1, with note "bias field not corrected — mask may be patchy") |
| S3 | `t1_brain` | `t1_bf` upstream (warn if S1 skipped) |
| S4 | `t1_brain` | — |
| F1 | `bold` (4D) | — |
| F2 | `bold_mc`, **`t1_brain`** | fallback: MNI template (`fixed_path="template"`), labelled "less accurate: aligns to an average brain, not this participant" |
| F3 | `bold_mc` + `xfm_bold_t1` + `xfm_t1_mni` | fallback: reslice-only (`mode="reslice"`) with warn "assumes the header is already in MNI orientation" |
| F4 | any 4D BOLD | `bold_mni` (warn if smoothing native space: "kernel will be defined in native, not template, space") |
| D1 | 4D BOLD | `motion_tsv` (motion regressors), `seg_wm/csf` in the BOLD grid (WM/CSF regressors); each missing one disables only that option, with reason |
| D2 | TR known (header or typed) | — |
| D3 | 4D BOLD | `motion_tsv` for FD (DVARS works without) |

**Engineering dependencies this implies (flag to backend, P0 unless marked):**
- `normalization` on 4D must accept `transform_path` (S4's `_norm_xfm.txt`) and compose it with the
  coregistered header (F2). Today 4D normalisation is reslice-only (`steps_align.py` ~L430); the
  thesis requires reuse of the T1 transform.
- S4 must also write the **segmentation maps and brain mask in MNI space** (`_seg_wm_norm.nii.gz`
  etc.) so D1 can resample them onto the BOLD grid. `pipelines/denoising.py::_sidecar` must look up
  the MNI copies when the BOLD file is in MNI space.
- `coregistration.fixed_path` defaults to the S2 output path when the wizard knows it (frontend
  passes it; the user sees the filename, not a text field).

### 2.4 Pipeline run model (frontend state)

`components/wizard/usePipelineRun.ts`, persisted with `usePersistentState('wizard.run', …)`:

```ts
type StepRunState =
  | 'locked'        // hard requirement missing, no fallback chosen
  | 'ready'         // can run; nothing run yet
  | 'running'
  | 'done'          // ran; verdict below decides colour
  | 'failed'        // step itself errored (no output)
  | 'skipped'       // user or gate skipped, reason stored
  | 'not_applicable'// registry gate (e.g. 4D-only on T1)
  | 'stale';        // done, but an upstream step was re-run after it
type Verdict = 'pass' | 'warn' | 'fail' | 'review' /* visual check awaits user */ | 'none';

interface StepRecord {
  stepId: string; lane: 'structural' | 'functional' | 'denoising';
  state: StepRunState; verdict: Verdict;
  params: Record<string, unknown>; paramsChangedFromDefault: string[];
  inputPath?: string; inputArtifact?: string; offPath?: boolean; // ran on a non-canonical input
  outputPath?: string; sidecars?: {kind: string; path: string}[];
  taskId?: string; qcRef?: string; sessionActionId?: string;     // link to notebook entry
  startedAt?: string; finishedAt?: string; skipReason?: string; userAttested?: boolean;
  upstreamRunIds: string[];  // which upstream StepRecord runs it consumed (for staleness)
}
interface PipelineRun { id: string; workingDir: string; t1FileId?: string; boldFileId?: string;
  steps: Record<string, StepRecord>; history: StepRecord[] /* every past run, for compare */ }
```

Backend runs stay single-step (`POST /preprocessing/run` with `steps: [one]`) so that each wizard
step is one task, one QC, one notebook entry. "Run the rest of the path" (P1) enqueues the remaining
steps one at a time, pausing on any `fail` verdict.

### 2.5 Start screen (Step 0) — "Set up this pipeline"

Shown when no `PipelineRun` exists, or via "Start a new pipeline". One screen, three decisions:

1. **Anatomical scan (T1)** — select from loaded files; auto-picked if exactly one 3D file.
2. **Functional run (BOLD)** — select from loaded 4D files; auto-picked if one. Either may be "None"
   (structural-only or functional-only pipeline; the other lane renders greyed with "No T1 assigned
   — coregistration will fall back to the MNI template").
3. **Working folder** — folder picker (`api.pickFolder`). Niarb creates `input/` (copies or links of
   originals, read-only) and `output/` inside. Show the resulting tree as a preview before confirm.

Detection facts shown per file (from `/preprocessing/applicable` `detection`): dimensions, voxel size,
volumes, TR (+ source), modality badge. Primary button: **"Start the structural path"** (or
"Start the functional path" if no T1).

---

## 3. Screen layout

### 3.1 Wizard shell (desktop ≥ 1280 px)

```
┌──────────────────────────────────────────────────────────────────────────────────────────────┐
│ Preprocessing                           sub-01 · working folder ~/niarb/sub-01   [⋯ menu]   │  PageLayout header
├───────────────────────┬──────────────────────────────────────────────────────────────────────┤
│ PIPELINE MAP (272px)  │  S2 · Brain extraction                              ● Ready          │  StepHeader
│                       │  Structural path · step 3 of 5 · ~1 s                                │
│ STRUCTURAL            │ ─────────────────────────────────────────────────────────────────── │
│  ✓ S0 Check T1        │  1 About  2 Settings  3 Input  4 Run  5 Result  6 Quality  7 Next   │  PhaseNav (sticky)
│  ✓ S1 Bias field      │ ─────────────────────────────────────────────────────────────────── │
│  ● S2 Brain extract.  │  ABOUT                                                               │
│  ○ S3 Segmentation    │  An anatomical scan contains skull, scalp, eyes and neck. Brain      │
│  ○ S4 Normalise T1 ─┐ │  extraction removes them and keeps a mask of brain tissue. Errors    │
│         │           │ │  here propagate: a poor mask usually means a poor normalisation.     │
│ FUNCTIONAL  ▼ T1 brain│  Poldrack et al., 2011                                    [Limits ▸] │
│  ✓ F0 Check BOLD    │ │                                                                      │
│  ✓ F1 Realign       │ │  SETTINGS                          INPUT                             │
│  ⚠ F2 Coregister ◀──┘ │  Mask estimator [Automatic ▾]      sub-01_T1w_bf.nii.gz  ← S1       │
│  ○ F3 Normalise BOLD  │  ▸ Adjust the mask before it runs  256×256×176 · 1.0 mm · 3D T1     │
│  ○ F4 Smooth          │    [mask editor, open]             [ortho thumbnail]  [Change input]│
│ DENOISING             │  ▸ Advanced (dilate voxels)                                          │
│  ○ D1–D4  →           │                                                                      │
│ ───────────────       │  (Result + Quality sections appear here after Run)                   │
│ Not in standard path ▸│                                                                      │
│ ───────────────       │                                                                      │
│ Report  (3/9 done)    │                                                                      │
├───────────────────────┴──────────────────────────────────────────────────────────────────────┤
│ [← Back: Bias field]            Skip this step…        [ ▶ Run brain extraction ]            │  ProceedBar (sticky)
└──────────────────────────────────────────────────────────────────────────────────────────────┘
```

- **PipelineMap** is always visible (collapsible to a 56 px icon rail below 1100 px width, like the
  sidebar). It is the "pipeline visibility at all times" requirement.
- The **step panel** is one scrolling column; **PhaseNav** anchors scroll to each beat and shows
  which beats are unlocked (Result/Quality/Next are dimmed until a run exists).
- **ProceedBar** is the installer footer: Back (previous in path) · secondary (Skip / Re-run) ·
  primary (context-dependent, see §4.7). Always visible, always tells the truth about what happens.
- The global `PipelineBar` (top) stays; Preprocessing's chip shows `3/9` instead of a bare ✓ (P1).

### 3.2 Narrow (1024–1279 px)

Map collapses to icon rail with state glyphs; Settings and Input stack vertically. Below 1024 px
(unlikely in desktop app) map becomes a top horizontal scroller.

### 3.3 After run — Result + Quality region

```
│  RESULT                                           View: [Side by side] [Flicker] [Overlay]    │
│  ┌──────────────────────────┐ ┌──────────────────────────┐                                   │
│  │   BEFORE (input)         │ │   AFTER (output)         │   axial ◂ z=88 ▸   [Open in viewer]│
│  │   [slice png]            │ │   [slice png + contour]  │                                    │
│  └──────────────────────────┘ └──────────────────────────┘                                   │
│  What should have happened: skull, scalp and neck set to zero; brain intact.   ✓ Data changed│
│  Written: output/sub-01_T1w_bf_bet.nii.gz  + _bet_mask.nii.gz          [Open folder] [Copy]  │
│                                                                                               │
│  QUALITY                                                                ▲ WARN — look closer  │
│  ┌ Verdict ───────────────────────────────────────────────────────────────────────────────┐ │
│  │ Brain volume 1 912 ml is above the usual adult range (1 000–1 800 ml).                  │ │
│  │ Likely cause: dura or neck kept in the mask. Check the outline at the skull base.       │ │
│  │ [Adjust the mask and re-run]   [I checked — the mask is fine]                           │ │
│  └─────────────────────────────────────────────────────────────────────────────────────────┘ │
│  [mask_contour mosaic]  [before_after]                                   (click to enlarge)  │
│  Metric                       Value      Range/threshold          Source             ●       │
│  Brain volume                 1 912 ml   1 000–1 800 ml           Niarb heuristic    ▲       │
│  Connected components >1 ml   1          = 1                      Niarb heuristic    ●       │
│  Dice vs MNI brain mask (P1)  0.91       ≥ 0.90                   Niarb heuristic    ●       │
│  ▸ How these numbers are computed · ▸ Show the code that made this   Recorded → notebook #14 │
```

---

## 4. The seven-beat step rhythm (applies to every step)

### 4.1 About (always visible, never collapsed on first visit)
- Title (verb + object), lane + position ("Structural path · step 3 of 5"), time estimate
  (`stepCatalog.timeNote`, condensed to "~1 s", "~1 min").
- **2–3 sentences, plain language, what & why**, plus **one citation** (author, year). Source text
  comes from `preprocessing_refinement.md` (see §9 microcopy). The longer `whyExplanation` and
  `limitations` from `stepCatalog.ts` move behind "Limits of this step ▸" (P0) — honest limits are
  one click away, not hidden.
- "What should have happened" one-liner (reused later in Result).
- After first completion the About block auto-collapses to one line on revisits (remember per step).

### 4.2 Settings
- Only parameters a student should reasonably touch are visible; everything else under
  **"Advanced ▸"**. Defaults from `/preprocessing/applicable` `default_params` (never overwrite a
  value the user set — existing behaviour in `PreprocessingPage.tsx` L168–182).
- Every control: label with unit, default marker ("default" pill when unchanged), tooltip with the
  *consequence* of changing it, and a **"Reset to default"** link when changed.
- Changed-from-default parameters are listed in the StepHeader as chips (e.g. `FWHM 8 mm`) so the
  deviation is visible from anywhere, and recorded as `paramsChangedFromDefault`.
- Invalid values block Run with an inline reason (pattern: DenoisingPage Nyquist guard).

### 4.3 Input inspection
- **Input chip**: filename, provenance arrow (`← S1 Bias field`), artifact badge, dims · voxel ·
  volumes · TR. Default = canonical artifact from the upstream step.
- **Thumbnail**: 3-plane mid-slice PNG (reuse `/preprocessing/mask-preview`-style renderer; a
  generic `GET /preprocessing/thumbnail?path=` is P1; P0 may reuse the previous step's `after_png`).
- **Change input…**: picker listing session files grouped *Path outputs* / *Loaded scans* / *Other
  outputs*. Choosing a non-canonical file marks the run **off-path** (branch icon ⑂, see §5.3).
- Input checks shown as inline warnings before Run, e.g. "This file is 4D but the structural path
  expects a 3D T1 — normalisation will treat it as a functional run."

### 4.4 Run
- Primary button: `Run <step> on <file>`. While running: per-step progress bar + message from
  `/preprocessing/status` (existing), elapsed/ETA (existing `fmtDuration`), **Cancel** (existing
  confirm copy is good — keep).
- QC is **always on** in the wizard (the opt-in checkbox in `StepQcBox` disappears here; QC is part
  of the rhythm). Backend: send `qc_steps: [stepId]` for every step that `has_qc`.
- The panel scrolls to Result automatically on completion (respect reduced motion: jump, not
  smooth).

### 4.5 Result (output inspection)
- **Comparison viewer `OutputCompare`** with three modes (P0: side-by-side + flicker; P1: overlay
  slider):
  - *Side by side*: `before_png` / `after_png` from `/preprocessing/preview/{task}/{step}`.
  - *Flicker*: same slot alternates before/after every 600 ms (pause on hover; `F` toggles; manual
    `Space` to swap). Thesis: "switching quickly between two overlaid images … reveals whether the
    same structures occupy the same places".
  - *Overlay/outline*: after image with reference edges (coreg: T1 edges; normalisation: MNI template
    outline) — the QC plots `edge_overlay` / `template_edges` already exist; P1 renders it live in
    NiiVue with a 0–100 % opacity slider.
  - Slice axis + index stepper (P1: backend preview endpoint accepts `axis`, `index`).
- "What should have happened" sentence (`whatHappened`) + `result.note` (measured) + the
  **"Data changed" proof chip** (`result.changed.metric = value`). Report-only steps say so.
- Files written (output + sidecars) with *Open in viewer* (existing `addToVisualization`), *Open
  folder*, *Copy path*.

### 4.6 Quality
Order is fixed: **Verdict card → plots → metric table → how computed / code → references**.
- **Verdict card** (`QcVerdictCard`): level icon + one-sentence headline that contains the deciding
  number, threshold and source; a "likely cause" line for warn/fail; action buttons (see below).
- **Metric table** (`QcMetricTable`): Metric (glossary label) · Value (+unit) · Expected range ·
  Source · status dot. Row click expands `qcGlossary` meaning + "how to read it". Replaces the
  current unthresholded `ParamTable` in `QcPanel`.
- **Visual-check steps** (S2, S4, F2, F3) have verdict `review` until the user confirms:
  checkbox-button "I looked at the overlay — the outlines match" / "They don't match". The
  attestation is recorded. The numeric verdict and the visual attestation are shown side by side;
  a numeric pass never auto-attests.
- Verdict actions: `pass` → primary "Continue to <next>". `warn` → "Continue anyway" (primary,
  records acknowledgement) + "Adjust and re-run". `fail` → primary "Adjust and re-run", secondary
  "Continue anyway…" (confirm dialog, reason required, recorded). Never block on a QC fail — the
  student may have a valid reason; the notebook will show it.

### 4.7 Next (ProceedBar states)

| Step state | Primary | Secondary | Tertiary |
|---|---|---|---|
| ready | ▶ Run *step* on *file* | Skip this step… | ← Back |
| running | (disabled) Running… 42 % | Cancel | — |
| done + pass | Continue to *next* → | Re-run with changes | ← Back |
| done + warn | Continue anyway → | Adjust and re-run | ← Back |
| done + fail | Adjust and re-run | Continue anyway… | ← Back |
| done + review | Confirm the visual check (scrolls to it) | Re-run | ← Back |
| failed (error) | Try again | Change input… | Skip… |
| locked | *Fix: Run S2 Brain extraction* (one-click) | Use fallback… (if any) | Pick a file… |
| stale | Re-run with the new input | Keep the old result (mark as off-path) | — |
| last in lane | Structural: "Continue to the functional path →"; F4: "Continue to Denoising →"; D4: "Open the pipeline report →" |

**Skip dialog** (`SkipStepDialog`, reuse `ConfirmDialog`): preset reasons (radio) + free text:
"Already done in another tool", "Not needed for my question", "Data already has this (e.g. BIDS
derivatives)", "Testing / exploring", "Other…". Shows downstream impact ("Coregistration will use
the raw T1 instead"). Reason is recorded; node shows ⤼ skipped.

---

## 5. Free navigation, dependencies, staleness

### 5.1 Navigation rules
- Every node in the map is clickable at all times, including locked ones. Opening a locked step
  shows its full About/Settings (you can learn and configure it) with a **BlockedPanel** replacing
  Input/Run.
- The default "next" is the first non-done, non-skipped step on the current lane in canonical
  order; the map shows it with a subtle pulse ring (static in reduced motion).
- Back/Continue follow canonical order, not click history.

### 5.2 Blocked panel (hard dependency missing)

```
┌ Coregistration needs a brain-extracted T1 ────────────────────────────────────────────┐
│ It aligns your functional run to the participant's own anatomy. Skull on one image and │
│ not on the other makes the alignment fail, so it uses the output of Brain extraction.  │
│                                                                                        │
│  [▶ Run S2 Brain extraction now]     (runs S2 with its current settings, then returns) │
│  [Use a brain-extracted T1 I already have…]    [Align to the MNI template instead]     │
│                                                  less accurate — an average brain      │
└────────────────────────────────────────────────────────────────────────────────────────┘
```
- The one-click fix runs only the steps that produce the missing **hard** artifacts, in canonical
  order, with their current settings (e.g. F2 without `t1_brain` runs S2 only — S2 accepts the raw
  T1, so S1 is not forced; the soft gap is shown as S2's input warning). Their verdicts appear in a
  compact inline stack in the BlockedPanel, then focus returns to the requesting step. If any fix step gets `fail`, stop and
  navigate to it.
- Fallback choices are explicit and recorded (`fallback: 'template'`), and the node shows ⤳ badge
  "fallback used".

### 5.3 Individual testing (off-path runs)
- "Change input…" on any step lets the user run it on **any** file. The result is an **off-path**
  run: it is recorded, QC'd and viewable, but it does **not** replace the canonical artifact unless
  the user clicks **"Use this as the path's <artifact>"**.
- The step panel's **Run history** (P1) lists all runs of the step (params diff, verdict, time) and
  allows comparing two runs side-by-side (same OutputCompare, run A vs run B) — the "try 6 mm vs 8 mm"
  exercise.

### 5.4 Staleness
- When a step with downstream consumers is re-run and its output becomes the canonical artifact,
  every step whose `upstreamRunIds` includes the old run becomes `stale` (amber dashed ring).
- `StaleBanner` at top of each stale step: "Brain extraction was re-run at 14:32. This result was made
  from the previous mask." → [Re-run this step] [Re-run all 3 stale steps] [Keep as is].
- Stale outputs stay on disk and in the notebook; the notebook entry gets a "superseded" tag.
- The Pipeline report refuses to present a stale step as current: it lists it under "Needs re-run".

---

## 6. Step-by-step specification

Legend for thresholds: **[L]** literature-based, **[H]** Niarb heuristic (must be labelled as such
in the UI). All metrics computable with numpy/scipy/nibabel/nilearn/matplotlib. Existing metrics
(from `backend/qc/steps.py`, mirrored in `qcGlossary.ts`) are reused; **new** marks additions.

### 6.1 S0 / F0 — Check the raw data (`quality_check`, report-only)
- **About (S0):** "Before changing anything, look at what the scanner gave you. This step measures
  the scan and writes no file, so it is your baseline for every later comparison." Cite MRIQC
  (Esteban et al., 2017).
- **About (F0):** same + "For a functional run it also shows how stable the signal is over time and
  whether any volume is obviously broken."
- **Plots:** mean volume ortho, intensity histogram (T1); + tSNR map, global signal, **new: raw carpet
  plot with FD-free DVARS trace** (F0) — this is the "before" of the thesis Figure 8.
- **Verdict:**
  | Metric | pass | warn | fail | basis |
  |---|---|---|---|---|
  | Dimensionality matches assignment | 3D for T1 / 4D for BOLD | — | mismatch | [H] |
  | T1 voxel size | ≤ 1.2 mm iso | 1.2–2 mm | > 2 mm | [H] segmentation/normalisation quality |
  | Median tSNR (BOLD, raw) | ≥ 40 | 20–40 | < 20 | [H] after Murphy et al., 2007; depends on field strength & voxel size — say so |
  | Run duration (BOLD) | ≥ 5 min | 4–5 min | < 4 min | [L] Van Dijk et al., 2010 (stable FC ≥5 min); Parkes et al., 2018 (<4 min exclusion) |
  | Global-signal outlier volumes | 0–2 % | 2–10 % | > 10 % | [H] |
  | TR present in header | yes | typed by user | missing | [L] needed for any temporal step |

### 6.2 S1 — Bias-field correction (`bias_field_correction`, `_bf`)
- **Settings:** Field smoothness (mm) [40]; Advanced: save field [on].
- **Result:** side-by-side + flicker; plus the estimated field map (it should look smooth and
  anatomy-free).
- **QC plots:** `bias_field`, `hist_before_after`; **new P1:** field map with brain outline.
- **Metrics & verdict:**
  | Metric | pass | warn | fail | basis |
  |---|---|---|---|---|
  | Uniformity gain = drop in CV inside brain | > 1 % | −1…1 % ("little shading present, or correction ineffective") | < −1 % (more uneven than before) | [L] Tustison et al., 2010 motivation; thesis: "can become less uniform" |
  | **new** WM CV before/after (WM proxy = top 30 % in-brain intensities; exact WM after S3 re-run P2) | after < before | — | after > before | [L] Vovk et al., 2007 (CV within tissue as bias criterion) |
  | **new P1** CJV (coefficient of joint variation, GM/WM proxy) | decreased | unchanged | increased | [L] Ganzetti et al., 2016; MRIQC |
  | Field range max/min | ≤ 1.6 | 1.6–2.5 ("strong shading, check the field has no anatomy in it") | > 2.5 | [H] |
- **Likely-cause copy (fail):** "The correction flattened real anatomy. Try a smoother field (50–60
  mm) and compare."

### 6.3 S2 — Brain extraction (`skull_stripping`, `_bet`) — with pre-run mask adjustment
- **Settings:** the **`BrainMaskEditor` is embedded open by default** in Settings (not below the card
  as now) and is the centrepiece: "Look at the mask before it is applied". P0 changes to the editor:
  - Auto-run the preview once on entering the step (debounced 400 ms after any slider change, P1);
    the preview image sits at the size of the Result images (currently it is small below sliders).
  - Two-column layout: preview left (3 planes), controls right (estimator, box sliders, manual
    intensity, ellipsoid, dilate).
  - Live readout: brain volume ml with the same range gauge the QC uses, so the user sees
    "1 912 ml — above adult range" *before* running.
  - The status pill "custom box / manual mask" moves to the StepHeader chips.
  - P2: paint/erase brush on a slice (NiiVue drawing) exported as mask; out of scope now.
- **Input check:** warn if input is not bias-corrected: "Bias field not corrected — the automatic
  mask may have holes in darker regions."
- **QC plots:** `mask_contour` (make it a **mosaic of 9 axial + 3 sagittal slices**, P1), `before_after`.
- **Metrics & verdict** (visual step → `review` until attested):
  | Metric | pass | warn | fail | basis |
  |---|---|---|---|---|
  | Brain volume (ml) | 1 000–1 800 | 800–1 000 or 1 800–2 200 | < 800 or > 2 200 | [H] adult intracranial ranges; note for children/atrophy |
  | **new** Connected components ≥ 1 ml | 1 | 2 | ≥ 3 ("pieces of skull kept") | [H] |
  | **new** Holes filled fraction (mask vs binary_fill_holes) | < 0.5 % | 0.5–2 % | > 2 % | [H] |
  | **new P1** Dice vs MNI brain mask after quick 9-DOF alignment | ≥ 0.90 | 0.85–0.90 | < 0.85 | [H] (typical good BET Dice vs reference ≥0.9, Iglesias et al., 2011) |
- Attestation copy: "The red outline hugs the brain — no cortex cut away, no skull or eyes kept."

### 6.4 S3 — Tissue segmentation (`tissue_segmentation`, `_seg`)
- **Settings:** Brain threshold (%) [5]; Advanced: n classes [3], use priors [on].
- **Result:** overlay of GM/WM/CSF (colours from `CLASS_COLORS`, must pass contrast in both themes)
  side-by-side with the input; toggle per class.
- **QC plots:** `seg_overlay`, `tissue_volumes`, `intensity_hist`.
- **Metrics & verdict:**
  | Metric | pass | warn | fail | basis |
  |---|---|---|---|---|
  | Class mean order on T1: CSF < GM < WM | true | — | false ("classes are swapped — denoising would take noise from grey matter") | [L] T1 contrast |
  | GM fraction of tissue | 0.40–0.60 | 0.30–0.40 / 0.60–0.70 | outside | [L] adult GM ≈ 40–50 % of intracranial volume; age-dependent |
  | WM fraction | 0.30–0.45 | 0.20–0.30 / 0.45–0.55 | outside | [L] same |
  | CSF fraction | 0.05–0.30 | 0.30–0.40 | > 0.40 or < 0.02 | [L] same; atrophy raises it |
  | **new** WM-mask voxels after 1-voxel erosion (what D1 will use) | ≥ 500 | 100–500 | < 100 | [H] aCompCor needs a usable eroded mask (Behzadi et al., 2007) |
- Tie-in copy: "These WM and CSF maps are where denoising will take its noise signals from."

### 6.5 S4 — Normalise T1 to MNI (`normalization`, mode affine, `_norm`)
- **Settings:** Mode [Automatic → affine]; Output resolution [2 mm]. Honest banner, always visible:
  "Linear (12-parameter) only. Good for atlas lookup and teaching; production pipelines add a
  non-linear stage." (thesis: "it says so to the user").
- **Result:** flicker between normalised T1 and MNI152 template (P0); template outline overlay.
- **QC plots:** `template_edges` (mosaic P1), `ortho_side_by_side`.
- **Metrics & verdict** (visual step):
  | Metric | pass | warn | fail | basis |
  |---|---|---|---|---|
  | Correlation with template, after | ≥ 0.80 and > before | 0.60–0.80 | < 0.60 or decreased | [H] |
  | NMI with template gain | > 0 | ≈ 0 (±1 %) | < 0 | [L] Studholme et al., 1999 (NMI) |
  | **new** Dice(normalised brain mask, MNI brain mask) | ≥ 0.90 | 0.85–0.90 | < 0.85 | [H] |
- **Also writes (engineering):** `_norm_xfm.txt`, and MNI copies of `_bet_mask` and `_seg_*`.
- Completion moment: "Structural path complete" card (§8).

### 6.6 F1 — Realignment (`motion_correction`, `_mc`)
- **Settings:** Reference [mean]; Advanced: interpolation [cubic].
- **Result:** mean image before vs after (should sharpen) + flicker of first vs last volume.
- **QC plots:** `fd_trace` with 0.2/0.5 mm lines, `translations`, `rotations`, `mean_before_after`;
  **new P1:** carpet plot with FD trace aligned above (thesis Figure 8 top panel).
- **Metrics & verdict:**
  | Metric | pass | warn | fail | basis |
  |---|---|---|---|---|
  | Mean FD (mm) | ≤ 0.25 | 0.25–0.55 | > 0.55 | [L] Parkes et al., 2018 (stringent 0.25 / lenient 0.55); FD per Power et al., 2012 |
  | % volumes with FD > 0.2 mm | ≤ 20 % | 20–40 % | > 40 % | [L] Parkes et al., 2018 (> 20 % stringent exclusion); upper band [H] |
  | Max FD (mm) | < 3 | 3–5 | > 5 | [L] Parkes et al., 2018 (any FD > 5 mm) |
  | Max translation / rotation | < 1 voxel / < 1° | 1–2 voxels / 1–2° | > 2 voxels / > 2° | [H] common "one voxel" rule |
- Copy for warn: "Motion is moderate. Denoising can handle some of it; scrubbing will likely remove
  about {n} volumes at 0.5 mm."
- Records `motion_tsv` as artifact; D-steps light up "motion available".

### 6.7 F2 — Coregister BOLD to T1 (`coregistration`, `_coreg`)
- **Settings:** "Align to" is **not a text field** in the wizard: a read-only chip showing the S2
  output (`t1_brain`) with *Change…*; fallback "MNI template" is an explicit radio with its warning.
  Advanced: DOF [6], bins [32], reslice voxels [off — header only].
- **Input check:** warns if BOLD is not brain-masked while T1 is ("one image has skull, the other not
  — Niarb masks the mean BOLD image automatically for the fit").
- **Result:** P0 flicker mean-BOLD ↔ T1 brain; T1 edges over mean BOLD (`edge_overlay`); checkerboard.
- **Metrics & verdict** (visual step):
  | Metric | pass | warn | fail | basis |
  |---|---|---|---|---|
  | NMI gain (%) | > 2 % | 0–2 % | < 0 (alignment made it worse) | [L] Studholme et al., 1999; gain magnitude [H] |
  | Translation / rotation found | < 20 mm / < 15° | 20–40 mm / 15–30° | larger ("probably a wrong local optimum") | [H] |
  | **new P1** Correlation ratio (BOLD|T1 brain) | increased | — | decreased | [L] Roche et al., 1998 |
- Attestation: "Ventricles and the brain edge line up between the two images."

### 6.8 F3 — Normalise BOLD to MNI (`normalization` 4D with `transform_path`, `_norm`)
- **Settings:** read-only chips: "Uses: coregistration transform (F2) + T1→MNI transform (S4)";
  Output resolution [3 mm].
- **Result:** mean normalised BOLD with MNI outline; flicker with template.
- **Metrics & verdict** (visual step):
  | Metric | pass | warn | fail | basis |
  |---|---|---|---|---|
  | Volumes in = volumes out | equal | — | differ | [L] integrity |
  | Template correlation (mean BOLD, after) | ≥ 0.60 | 0.40–0.60 | < 0.40 | [H] EPI contrast lower than T1 → looser than S4 |
  | **new** Dice(EPI mask in MNI, MNI brain mask) | ≥ 0.85 | 0.80–0.85 | < 0.80 | [H] (EPI dropout lowers Dice) |
- Completion moment: "Functional data are now on the same map as the atlases."

### 6.9 F4 — Spatial smoothing (`spatial_smoothing`, `_sm`)
- **Settings:** FWHM (mm) [6] with inline guidance "2–3× your voxel size ({v} mm → {2v}–{3v} mm)".
- **Result:** side-by-side + slider-free flicker; zoomed crop (P1) to show loss of fine detail.
- **QC plots:** `hist_before_after`, `slice_before_after`.
- **Metrics & verdict:**
  | Metric | pass | warn | fail | basis |
  |---|---|---|---|---|
  | **new** Estimated smoothness FWHM after vs expected √(FWHM₀² + k²) | within ±25 % | ±25–50 % | beyond | [L] Forman et al., 1995 (FWHM from spatial-derivative variance; AFNI 3dFWHMx idea) |
  | Kernel / voxel size | 1.5–3× | 3–4× ("merging neighbouring regions") | > 4× | [L] matched-filter rule of thumb (Poldrack et al., 2011) |
  | Edge detail lost (%) | shown as info | — | — | trade-off, no verdict |

### 6.10 Denoising tab — D1–D4 (continuation of the functional path)

**Why a combined run.** The three operations are configured as three wizard steps (each with About,
Settings, Input inspection) but **executed as one call** (`/denoising/run`), because order matters:
*"filtering should precede the removal of volumes, and the noise regressors should pass through the
same filter as the data"* (Power et al., 2014; Lindquist et al., 2019). D4 is the Run/Result/Quality
step for all three. The map draws D1–D3 as *configure* nodes (hollow until D4 runs) and D4 as the
executing node; after D4, all four take D4's verdict colour. P1: each of D1–D3 has **"Try this
operation alone"** (runs `/denoising/run` with only that block enabled, recorded as off-path) — the
educational "what does band-pass alone do?" experiment.

**D0 inline input panel** (top of every D step, collapsed after first view): file chip (default =
F4 output), volumes, TR + source (typed TR field when missing — existing guard), Nyquist, duration,
availability of motion file and WM/CSF maps in this grid (from `/denoising/applicable`).

- **D1 Confound regression.** About: "Removes from every voxel the part of its signal that known
  noise sources explain — head motion and signals from white matter and CSF, where no neural signal
  of interest is expected." (Behzadi et al., 2007). Settings: 6 motion params [on if available],
  derivatives [off], WM+CSF mean [on if available], CompCor n [0, Advanced], global signal [off,
  Advanced, with the existing GSR warning]. Each unavailable option shows reason + **one-click fix**
  ("Run F1 Realignment" / "Run S3 Segmentation"). Live counter: "{k} regressors → {k} degrees of
  freedom".
- **D2 Band-pass.** About: keep 0.01–0.1 Hz where resting-state connectivity lives; drop drift and
  aliased cardiac/respiratory rhythms. Settings: low/high Hz, detrend. **Live spectrum sketch** (P1):
  a static frequency axis 0…Nyquist with the kept band shaded and the DoF this band retains:
  "At TR 2 s this band keeps ≈ {2·N·(f_hi−f_lo)·TR} of {N} degrees of freedom."
- **D3 Scrubbing.** About: identify volumes acquired during sudden movement and exclude them —
  "discarding blurred frames instead of trying to sharpen them" (Power et al., 2012). Settings: FD
  threshold [0.5 mm; preset chips *Lenient 0.5* / *Strict 0.2*], std-DVARS [1.5], GS z [off],
  neighbours (1 before, 2 after) [off], policy cards (existing `POLICY_COPY`). **Live preview**: the
  FD and std-DVARS traces from the input with threshold lines and "{n} volumes ({p} %) would be
  flagged → {m} min of data left" — computed before running (P0 if `/denoising/applicable` can
  return the traces; otherwise P1 via new `GET /denoising/detect-preview`).
- **D4 Run & review.** Summary line (`describeRequest`), order explainer ("detrend → interpolate
  flagged → filter data and regressors with the same filter → censor → regress, in one pass"), Run.
  - **Result:** carpet plot before/after (primary visual, full width), FD + std-DVARS traces with
    thresholds aligned above the carpet (thesis Figure 8), `OutlierExplanations` (existing, keep).
  - **Quality plots:** `outlier_traces`, `carpet_before_after`, `power_spectrum`,
    `variance_explained`; **new P0:** *FC distribution* — histogram of Pearson r between 1 000 random
    in-brain voxel pairs, before vs after (Morfini et al., 2023, CONN QC); **new P1:** FD–DVARS
    correlation before/after.
  - **Metrics & verdict:**
    | Metric | pass | warn | fail | basis |
    |---|---|---|---|---|
    | % volumes scrubbed | ≤ 20 % | 20–50 % | > 50 % (backend refuses to censor) | [L] Parkes et al., 2018; refusal = existing backend rule |
    | Clean data remaining | ≥ 5 min | 4–5 min | < 4 min | [L] Parkes et al., 2018; Van Dijk et al., 2010 |
    | Temporal DoF remaining = N − censored − regressors, then × band fraction | ≥ 50 | 30–50 | < 30 | [L] tDOF-loss concept (Pruim et al., 2015; Parkes et al., 2018); cut-offs [H] |
    | Variance removed (%) | 20–80 % | 80–90 % ("close to over-denoising") or < 20 % | > 90 % | [H]; Morfini et al., 2023 on over-denoising |
    | FC distribution after: mean r | −0.05…0.25 | < −0.05 ("artificial anticorrelation, typical with GSR") or > 0.25 ("residual global noise") | < −0.15 or > 0.4 | [L] Murphy et al., 2009; Morfini et al., 2023; cut-offs [H] |
    | FC distribution width (SD) after vs before | narrower | similar | — | [L] Morfini et al., 2023 |
    | **P1** \|corr(FD, DVARS)\| after | < 0.2 | 0.2–0.4 | > 0.4 ("residual motion") | [H] after Power et al., 2012 |
    | tSNR before/after (existing, honest definition) | info | — | — | — |
  - **Over-denoising warnings** (shown as a dedicated amber block when any triggers):
    GSR on · regressors > N/10 · tDOF < 30 · variance removed > 90 % · mean FC r < −0.05.
    Copy: "Denoising can be too strong as easily as too weak. Every removed component takes some
    real variability with it (Morfini et al., 2023)."

### 6.11 Seed-map handoff (last card of D4 and of the report)
"Your data are ready for a seed-based map." → **Build a seed map in the viewer** (opens
Visualization with `bold_nr` loaded, FunctionalConnectivityPanel in seed mode, threshold control
visible). Copy reminder: "A map and its threshold are one finding — the threshold is shown and
recorded with every map." (thesis, Figure 9). Out of wizard scope beyond this handoff.

---

## 7. Notebook / reproducibility contract

### 7.1 What each step records (P0) — one `record_data_op` per wizard run

Extend the existing `Action` (`backend/reproducibility/session.py`) via `params`/`metrics`/
`outputs_rich`; new top-level keys in `params._wizard` to avoid schema migration:

| Field | Example | Notes |
|---|---|---|
| `kind` | `preproc.skull_stripping` / `denoise.run` | one per run |
| `label` | "S2 · Brain extraction" | human title |
| `_wizard.lane`, `.position`, `.run_id`, `.upstream_run_ids` | `structural`, `3/5` | provenance graph |
| `_wizard.off_path`, `.fallback`, `.stale_of` | `false`, `"template"` | honesty flags |
| software | `{niarb: "x.y.z", python, nilearn, nibabel, numpy, scipy, matplotlib}` | existing `codegen.py` env probe, captured **per action** not only at export |
| function | `pipelines.steps_spatial.brain_extraction` → `nilearn.masking.compute_brain_mask(mask_type="whole-brain")` | the implementing call(s) |
| params | full dict incl. defaults; `params_changed: ["fwhm"]` | |
| inputs | `[{path, sha256, shape, voxel_mm, tr_s, artifact}]` | sha256 streamed, computed in the worker (P0 outputs+inputs; ~1–2 s/GB) |
| outputs | `[{path, sha256, shape, kind: "main"|"mask"|"transform"|"motion"|"seg"}]` | |
| metrics | step metrics + QC metrics | |
| `qc.verdict` | `{level, headline, reasons: [{metric, value, threshold, op, source, basis:"L"|"H"}]}` | new backend field (§10) |
| `qc.figures` | PNG paths + embedded base64 in `outputs_rich` (existing) | carpet, overlays |
| `qc.attestation` | `{by: "user", answer: "match", at}` | visual steps |
| `skip` | `{reason_code, text}` | skipped steps are recorded too |
| `acknowledged_warning` / `override_reason` | text | continue-anyway |
| timestamps | `started_at`, `finished_at`, `duration_s` | |
| `code` | exact library call snippet (existing `QcResult.code` + step code) | runnable |

### 7.2 How the notebook presents it
- **Pipeline section** at the top of the notebook (P0): a table, one row per step in canonical order:
  Step · Status/verdict icon · Key metric (e.g. "mean FD 0.18 mm") · Output file · Hash (8 chars) ·
  Time. Stale rows struck through with "superseded by #n"; off-path rows indented under their step.
- **Per step cell group** (existing notebook entry, enriched): intro sentence (the About text), params
  table with changed-from-default highlighted, figures, **"What can be tracked here"** table:
  Metric · Value · What it means (glossary `meaning`) · Expected · Verdict. This table is the
  educational answer to "what can be tracked and what it means".
- **Methods paragraph** (P1, delightful + useful): auto-generated prose in the fMRIPrep "boilerplate"
  style, e.g. *"The T1-weighted image was corrected for intensity non-uniformity (N3-style low-pass
  estimate, σ = 40 mm; Niarb x.y.z) and skull-stripped (nilearn 0.x compute_brain_mask) …"*, with
  a *Copy* button and the reference list. Only facts from recorded actions; skipped/fallback steps
  are stated as such.
- **Reproduce**: existing `.py/.ipynb/.sh` exports include per-step hashes and an `assert
  sha256(output) == recorded` check (P2).

---

## 8. Visual design

### 8.1 Tokens (use only these — from `theme/tokens.css` / `tailwind.config.js`)
Surfaces `bg-surface` (page), `bg-surface-2` (cards), `bg-surface-3` (inset/hover); borders `border-line`
/ `border-line-soft`; text `text-ink` / `text-ink-muted`; brand `accent` / `accent-soft` /
`accent-text`; semantics `signal-pos` (pass) / `signal-warn` (warn, stale) / `signal-neg` (fail,
error) with `-soft` backgrounds; image wells `bg-viewer-bg`; radius `rounded-token` (5 px) for chips,
`rounded-xl` for cards (existing convention). Type scale in use: 11 px meta, 12 px body-small (`text-xs`),
14 px body (`text-sm`), 16–18 px step title. Numbers: `font-mono tabular-nums`.

Do **not** add new hex colours. Dark-mode issue to fix: `bg-accent text-white` on dark `#2bb6a3`
has ~2.5:1 contrast — use `text-surface` or a dark ink on accent buttons in dark theme (P0 for the
wizard primary button; app-wide in DESIGN-PROPOSALS).

### 8.2 Step/node states

| State | Map glyph | Ring/border | Text | Notes |
|---|---|---|---|---|
| locked | lock 🔒 (lucide `Lock`) | `border-line` dashed | `text-ink-muted` | tooltip: "Needs: brain-extracted T1 (S2)" |
| ready | hollow circle | `border-line` | `text-ink` | next-up gets `ring-2 ring-accent/40` |
| current (focused) | filled accent dot | `border-accent` left bar 2 px | `text-accent-text` | `aria-current="step"` |
| running | spinner `Loader2` | `border-accent` | progress % | map line segment animates |
| done·pass | `CheckCircle2` | `border-signal-pos` | — | lane line segment filled `bg-signal-pos` |
| done·warn | `AlertTriangle` | `border-signal-warn` | — | filled `bg-signal-warn` |
| done·fail | `XCircle` | `border-signal-neg` | — | line stays unfilled |
| done·review | `Eye` | `border-accent` dashed | "check the overlay" | becomes pass/warn after attestation |
| failed (error) | `XCircle` on `signal-neg-soft` bg | `border-signal-neg` | — | |
| skipped | `SkipForward` | dotted `border-line` | struck-through? No — italic muted | reason on hover |
| not applicable | `Ban` | none | muted | registry reason |
| stale | `RotateCcw` | dashed `border-signal-warn` | "stale" pill | |
| off-path run exists | small `GitBranch` badge | — | — | |
| fallback used | small `Shuffle` badge | — | — | |

Colour is never the only signal: every state has a glyph and a text label (screen-reader text).

### 8.3 Component inventory (new → `components/wizard/`, reuse marked ♻)

| Component | Purpose | Reuses |
|---|---|---|
| `WizardShell` | layout: map + step panel + ProceedBar | ♻ `PageLayout` |
| `PipelineMap`, `PipelineLane`, `PipelineNode`, `MergeEdge` | always-visible two-lane stepper with merge edges | — |
| `pipelineGraph.ts` | steps, lanes, artifacts, requires, fallbacks, copy keys | ♻ `stepCatalog.ts` params |
| `usePipelineRun.ts` | run model, staleness, persistence, task polling | ♻ polling logic from `PreprocessingPage.tsx` L250–344 |
| `StepHeader` | title, lane position, state pill, changed-param chips, time | — |
| `PhaseNav` | sticky 7-beat anchor nav | — |
| `StepIntro` | about + citation + "Limits ▸" | ♻ `whyExplanation`, `limitations` |
| `ParamField`, `ParamsForm` | controls with default pill + reset | extracted from `StepCard.tsx` L316–370 |
| `InputInspector` | input chip, provenance, facts, thumbnail, change input | ♻ `InputPanel` optgroups |
| `RunPanel` | run/cancel/progress/ETA | ♻ progress UI + cancel `ConfirmDialog` |
| `OutputCompare` | side-by-side / flicker / overlay | ♻ `BeforeAfterModal` payload (becomes inline) |
| `QcVerdictCard` | verdict headline, cause, actions, attestation | — |
| `QcMetricTable` | metric/value/range/source/status | ♻ `qcGlossary`, `formatMetric` |
| `QcPlotGrid` | plots + zoom | ♻ `QcPanel` plot grid, `QcPlotModal` |
| `VisualCheckConfirm` | two-button attestation | — |
| `BlockedPanel` | dependency explanation + one-click fix + fallbacks | — |
| `StaleBanner` | staleness notice + actions | — |
| `SkipStepDialog` | reason presets + impact | ♻ `ConfirmDialog` |
| `ProceedBar` | installer footer, state table §4.7 | — |
| `LaneCompleteCard` | completion moment per lane | — |
| `PipelineReport` | final summary screen | ♻ QC thumbnails |
| `RecordedChip` | "Recorded → notebook #14" link | ♻ `/session/events` |
| Denoising: `ConfoundsStep`, `BandpassStep`, `ScrubbingStep`, `DenoiseReviewStep` | split of `DenoisingPage.tsx` (916 lines) | ♻ `NumberField`, `ReasonedCheckbox`, `Section`, `denoisingCopy`, `OutlierExplanations` |
| `wizardCopy.ts` | all microcopy of §9, testable as data (pattern of `denoisingCopy.ts`) | — |

`PreprocessingPage.tsx` (850 lines) and `DenoisingPage.tsx` become thin route components
(< 150 lines) that mount `WizardShell` with a segment. `StepCard`/`StepQcBox` are retired from the
wizard (keep only if a "classic list" mode is retained — recommend **not**; one mental model).

### 8.4 Motion & feedback
- Durations 150 ms (hover/press), 200 ms (panel expand), 400 ms (lane segment fill on verdict).
  Easing `ease-out`. All motion disabled under `prefers-reduced-motion` (use Tailwind
  `motion-safe:`).
- On run completion: node glyph cross-fades spinner → verdict; lane segment fills; the panel scrolls
  to Result; a single polite live-region announcement ("Brain extraction finished. Quality: warning.").
  No toasts for things already visible in the panel (reduce notification noise; toasts only for
  background completions when the user navigated away).
- Flicker mode: 600 ms per frame default, adjustable 300–1200 ms, pause on hover/focus.
- Running state never freezes the UI; the map remains navigable during a run (other steps' Run
  buttons disabled with "Another step is running").

### 8.5 Keyboard & accessibility
- Map: `nav[aria-label="Pipeline"]` > `ol` of buttons; ↑/↓ moves between nodes, Enter opens,
  `aria-current="step"` on focused step; each node's accessible name includes state and verdict
  ("Brain extraction, done, warning").
- Global (when focus is not in an input): `Ctrl+Enter` primary action, `Alt+←`/`Alt+→` back/continue,
  `F` toggle flicker, `1`/`2` show before/after, `Esc` close modal. Shortcuts listed under "⌨" in
  ProceedBar tooltip.
- On step change focus moves to the step `h2`. Visible focus ring `focus-visible:ring-2
  ring-accent` on every control (currently inconsistent app-wide).
- All QC images have alt text = plot title + caption; metric tables are real `<table>`s.
- Contrast: text ≥ 4.5:1 in both themes; warn text uses `text-signal-warn` only on
  `bg-signal-warn-soft` or `bg-surface-2` (verify `#b7791f` on white = 3.6:1 → use for icons/borders
  and bold ≥ 14 px only; body warn text in `text-ink` with warn icon) — P0 fix inside the wizard.

### 8.6 Dark mode
- Matplotlib QC PNGs are white-background; in dark theme place them on a `bg-white rounded-token p-1`
  frame so they read as "figures" rather than glaring holes (P0), and add `?theme=dark` rendering
  with a dark matplotlib style (P2).
- Brain slices always on `bg-viewer-bg` in both themes.

---

## 9. UX writing guide + microcopy

### 9.1 Voice
- **Honest, precise, non-patronising.** Write like a careful senior lab colleague: say what was done,
  what was measured, what it means, what to do. No "Oops", no "Awesome!", no exclamation marks.
- **Numbers with units and a comparator**: "Mean FD 0.31 mm (stringent limit 0.25 mm)". Never a bare
  number in a verdict.
- **Name the source** of every threshold; say "Niarb heuristic" when it is one.
- **Verbs on buttons** describe the result: "Run brain extraction", "Adjust and re-run",
  "Continue to segmentation". Never "OK", "Submit", "Next" alone.
- **Second person, present tense** for instructions; **past tense, passive-free** for results
  ("Niarb removed 12 volumes").
- **One term per concept** (vocabulary below). Keep jargon, but gloss it at first use per screen via
  tooltip ("framewise displacement (FD) — how far the head moved between two volumes").
- Sentence case everywhere; no Title Case Buttons (current app mixes — fix in wizard).

### 9.2 Vocabulary

| Use | Avoid | Why |
|---|---|---|
| volume | frame, timepoint (in UI) | one term; "time point" only in axes |
| brain extraction | skull stripping, BET | thesis term; BET is an FSL tool |
| realignment (head motion) | "Realign & unwarp" | Niarb does not unwarp — current label overclaims |
| coregistration | registration | registration is retired |
| normalisation to MNI | warping, registration | British spelling matches thesis |
| scrubbing / censoring | deleting, cleaning | precise |
| quality check / QC | validation, test | |
| pass · warning · fail · check the overlay | good/bad, OK/error | verdict vocabulary fixed |
| stale | outdated, invalid | defined once in a tooltip |
| skipped (with reason) | disabled, ignored | |
| fallback | workaround | |
| working folder, `input/`, `output/` | cache, managed folder | "cache" suggests disposable |

### 9.3 Microcopy per step (title · intro · primary button · verdict messages)

**S0/F0 Check the raw data** · "Before changing anything, look at what the scanner gave you. This
step measures the data and writes no file — it is the baseline every later step is compared to.
(Esteban et al., 2017)" · **Run the data check** · Pass: "The scan looks usable: {tSNR} median tSNR,
{n} unusual volumes." · Warn: "Median tSNR {x} is low (usual ≥ 40 at 3 T, Niarb heuristic). Small
effects may be lost in noise." · Fail: "This file is {3D}; the functional path needs a 4D run. Assign
a different file on the Start screen."

**S1 Correct the bias field** · "MRI scanners do not image uniformly, so the same tissue can look
brighter in one place than another. This slow shading misleads every step that sorts tissue by
brightness, so it is estimated and divided out first. (Tustison et al., 2010)" · **Run bias-field
correction** · Pass: "Brightness inside the brain became {g}% more uniform." · Warn: "Almost no
change ({g}%). Either the scan had little shading, or the field is too smooth to catch it — compare
the field map." · Fail: "The image became {g}% *less* uniform. The correction probably flattened real
anatomy; try a smoother field."

**S2 Extract the brain** · "An anatomical scan contains skull, scalp, eyes and neck. Brain extraction
removes them and keeps a mask of brain tissue. Its errors propagate — a poor mask usually means a poor
normalisation — so check the mask before and after. (Poldrack et al., 2011)" · Settings heading:
**"Look at the mask before it is applied"** · **Run brain extraction with this mask** · Pass: "The mask
keeps {v} ml of tissue in one piece — within the usual adult range." · Warn: "{v} ml is above the usual
adult range (1 000–1 800 ml). Dura or neck may be inside the mask — check the skull base." · Fail:
"The mask is in {k} separate pieces. Parts of the skull were probably kept." · Attestation: "Does the
red outline hug the brain, with no cortex cut away and no skull kept?" [Yes, it does] [No — adjust]

**S3 Segment tissue** · "Segmentation gives every voxel a probability of being grey matter, white
matter or CSF. The white-matter and CSF maps are where denoising later takes its noise signals from,
so a mistake here removes real signal without leaving a visible trace. (Zhang et al., 2001)" · **Run
segmentation** · Pass: "GM {g}, WM {w}, CSF {c} of tissue; classes are in the expected T1 order." ·
Fail: "White matter came out darker than grey matter — the classes are swapped. Run bias-field
correction first, then re-run."

**S4 Normalise the T1 to MNI space** · "Normalisation brings this brain into the shape of the standard
MNI152 template, the condition for using atlases and published coordinates. Niarb uses a linear
(12-parameter) transform — enough for atlas lookup and teaching, not for publication-grade group
statistics. (Whitfield-Gabrieli & Nieto-Castanon, 2012)" · **Run normalisation** · Review: "Flick
between your brain and the template. Do the ventricles and outer edge stay in place?" · Pass: "Overlap
with the template brain: Dice {d}; correlation {r0} → {r1}."

**F1 Correct head motion (realignment)** · "For every volume, realignment estimates how far the head
shifted and rotated and moves it back. The six numbers per volume are kept: they drive the motion QC
and later denoising. (Jenkinson et al., 2002)" · **Run realignment** · Pass: "Mean FD {m} mm, {p}% of
volumes above 0.2 mm — low motion (Parkes et al., 2018)." · Warn: "Mean FD {m} mm is moderate (0.25–0.55
mm). Scrubbing will matter for this run." · Fail: "Mean FD {m} mm exceeds the lenient limit of 0.55 mm
(Parkes et al., 2018). Many studies would exclude this run; if you continue, say so in your methods."

**F2 Align the run to the anatomy (coregistration)** · "Coregistration aligns the functional run with
the same person's T1. The two images have different contrast, so Niarb matches their structure with
mutual information rather than brightness. A failed alignment shifts every later result and is
invisible unless you overlay the images. (Studholme et al., 1999)" · **Align to sub-01_T1w_bet** ·
Blocked: "Coregistration needs a brain-extracted T1." [Run brain extraction now] [Align to the MNI
template instead]

**F3 Bring the run into MNI space** · "Once the run sits on the participant's anatomy, the transform
already estimated for the T1 carries it into MNI space. No new estimate is made — the T1 did the work."
· **Apply the T1 transform to the run**

**F4 Smooth** · "Smoothing replaces each voxel with a weighted average of its neighbours. It raises
signal-to-noise and matches the data to the size of expected effects; too wide a kernel blurs small
structures into their surroundings. (Botvinik-Nezer et al., 2020)" · **Smooth with a {k} mm kernel**
· Warn: "{k} mm is {x}× your voxel size; neighbouring regions will start to merge."

**D1 Regress out confounds** · "Removes from every voxel the part of its signal explained by known
noise: head motion and the signal of white matter and CSF, where no neural signal is expected.
(Behzadi et al., 2007)" · Primary (config step): **Continue to band-pass**

**D2 Band-pass filter** · "Keeps the slow fluctuations resting-state connectivity is found in —
conventionally 0.01–0.1 Hz — and discards scanner drift and faster physiological rhythms."

**D3 Scrub motion-corrupted volumes** · "Finds volumes acquired during sudden movement and excludes
them — like discarding blurred frames from a photo series instead of sharpening them. (Power et al.,
2012)"

**D4 Run denoising** · "Niarb runs all three in one pass in the recommended order: filter the data and
the noise regressors with the same filter, then remove flagged volumes, then regress. (Power et al.,
2014; Lindquist et al., 2019)" · **Run denoising** · Pass: "{p}% of volumes scrubbed, {t} min of clean
data and {d} degrees of freedom left. Connectivity values are centred near zero." · Warn
(over-denoising): "Variance removed {v}% and mean connectivity {r}: this may be over-denoised. Heavy
denoising can remove real signal or create artificial negative correlations (Morfini et al., 2023)."
· Fail: "Only {t} min of clean data remain (< 4 min, Parkes et al., 2018). The answer is not more
scrubbing — this run may not support a connectivity analysis."

### 9.4 Empty / error states
- No files loaded: "Load a T1 and a functional run to start. You can try the bundled sample first."
  [Go to Setup] [Load the sample]
- Backend down: "Niarb's analysis engine is not running, so steps cannot run. Your settings are
  kept. Restart Niarb with `./niarb`." (one message, consistent across tabs — today Denoising says
  `./run_backend.sh`, Preprocessing says `./niarb`).
- Step errored: "Brain extraction stopped with an error: {message}. Nothing was written. [Try again]
  [Change input…] [Copy error details]".
- QC errored (step fine): keep existing honest copy: "The step succeeded — only the quality check
  failed, so the output file is fine."
- Lost task after restart: "Niarb lost track of this run (the engine restarted). Outputs already
  written are kept in output/. [Re-run step]".

---

## 10. Backend contract additions (for the lead engineer)

P0 unless marked.
1. **Verdict in QCResult**: `verdict: {level: "pass"|"warn"|"fail"|"review"|"none", headline, cause?,
   reasons: [{metric, value, unit, op, threshold, level, source, basis: "L"|"H"}]}` computed in a new
   `backend/qc/thresholds.py` (single table of §6 thresholds; exposed via `GET /qc/applicable` as
   `thresholds` so the UI can draw gauges without duplicating numbers).
2. New metrics: S2 connected components + holes; S3 eroded-WM voxels; S4/F3 Dice vs MNI mask; F4
   estimated FWHM (Forman 1995); D4 FC-distribution histogram (plot + mean/SD before/after), tDOF
   remaining, clean minutes remaining; F0 raw carpet. P1: CJV, correlation ratio, FD–DVARS corr.
3. `normalization` 4D `transform_path` reuse (S4 xfm ∘ F2 header) and S4 writing MNI copies of
   mask/segmentation; `_sidecar` lookup for them in denoising.
4. `/denoising/applicable` returns FD and std-DVARS traces (for D3 live preview) — or new
   `GET /denoising/detect-preview`.
5. Per-action software versions + sha256 of inputs/outputs in `record_data_op`.
6. Working folder layout: `run` requests accept `working_dir`; outputs go to `working_dir/output/`;
   originals are copied/linked once to `working_dir/input/`.
7. P1: `GET /preprocessing/thumbnail?path=&axis=&index=`; preview endpoint accepting axis/index.

---

## 11. Hedonic quality — delight without gimmicks

- **Progress feels earned**: a lane segment fills only when the step has a verdict (and, for visual
  steps, after the user attests). Skipped steps leave a visible gap with a dotted line — the map
  tells the truth.
- **Meeting moments**: when S2 completes, the merge edge into F2 lights up with its label "brain-
  extracted T1 →"; when S4 completes, the edge to F3 lights up. The two-paths-that-meet concept of
  the thesis becomes something the student *sees happen*.
- **Lane completion card** (`LaneCompleteCard`), once per lane, dismissible: "Structural path
  complete. Your T1 is bias-corrected, skull-stripped, segmented and in MNI space. The functional path
  can now use it." with a 5-thumbnail filmstrip (S0 → S4 after-images). Not a modal; inline at the
  end of S4's panel.
- **Pipeline report** (final screen, also exportable to the Export page):
  - Filmstrip timeline of every step's after-image with verdict glyphs; click → step.
  - Verdict summary ("7 pass · 2 warnings · 0 fail · 1 skipped (slice timing: not in standard path)").
  - "Needs attention" list (warn/fail/stale/unattested) with jump links.
  - Output tree of `output/` with hashes.
  - Key numbers panel: mean FD, % scrubbed, clean minutes, tDOF, tSNR before/after, Dice T1/BOLD.
  - Methods paragraph + references (Copy).
  - CTAs: **Build a seed map** (primary), Open notebook, Export report.
- **Scrub-through replay** (P1, satisfies CLAUDE.md "automatic mode then scrub step-by-step"): the
  report filmstrip has a slider that steps through S0…F4…D4 after-images in one image well, with the
  step's "what should have happened" line under it.
- **Run the rest of the path** (P1): the automatic mode — a secondary action in the map header, runs
  remaining steps with defaults, stops at the first `fail` or `review` and asks the user to look.

---

## 12. Priorities and implementation order

**P0 (this pass)**
1. `pipelineGraph.ts` + `usePipelineRun.ts` (states, artifacts, requires, staleness, persistence).
2. `WizardShell`, `PipelineMap` (two lanes + merge edges + denoising segment), `StepHeader`,
   `PhaseNav`, `ProceedBar` (state table §4.7), `BlockedPanel` with one-click fix, `SkipStepDialog`.
3. Seven-beat step panel: `StepIntro`, `ParamsForm`, `InputInspector` (without thumbnail endpoint),
   `RunPanel`, `OutputCompare` (side-by-side + flicker), `QcVerdictCard`, `QcMetricTable`,
   `QcPlotGrid`, `VisualCheckConfirm`.
4. S2 with embedded, open-by-default `BrainMaskEditor` + live volume gauge.
5. Denoising split into D1–D4 with combined run, carpet + traces + FC distribution + tDOF + clean
   minutes + over-denoising block.
6. Backend: verdict/thresholds, new P0 metrics, 4D normalisation transform reuse, MNI copies of
   segmentation, per-action versions + hashes, working folder input/output.
7. Notebook: pipeline table + "what can be tracked" tables; stale/off-path/skip/attestation recorded.
8. Start screen; `PipelineReport` (summary + needs-attention + CTAs; methods paragraph may be P1).
9. `wizardCopy.ts` with §9 microcopy; accessibility §8.5; dark-mode figure frames.

**P1**: overlay-slider compare mode, run history + A/B compare, "Try this operation alone" for D1–D3,
live band-pass DoF sketch, D3 live flag preview (if not P0-able), thumbnails endpoint, mosaics,
CJV/correlation ratio/FD–DVARS corr, methods paragraph, scrub-through replay, "Run the rest of the
path", PipelineBar `3/9` chip.

**P2**: brush-edit mask, dark-themed matplotlib, notebook hash assertions, optional detours polished
(slice timing with slice-order sanity plot), BIDS import of existing derivatives as artifacts.

### Acceptance checks (design QA)
- A student can go S0→D4 using only the primary button and never meet a dead control.
- Opening F2 with no T1 shows why, and one click later F2 is runnable.
- Re-running S2 marks S3, S4, F2, F3 (and D if WM/CSF used) stale; nothing is deleted.
- Every verdict sentence contains value + unit + threshold + source.
- Every run, skip, fallback, override and attestation appears in the notebook with hashes and versions.
- All states distinguishable in greyscale; keyboard-only walkthrough possible; both themes ≥ 4.5:1
  for body text.

---

## 13. References used for thresholds and copy
Behzadi et al., 2007 (CompCor) · Botvinik-Nezer et al., 2020 (NARPS) · Esteban et al., 2017 (MRIQC) ·
Forman et al., 1995 (smoothness estimation) · Ganzetti et al., 2016 (CJV/intensity inhomogeneity) ·
Iglesias et al., 2011 (ROBEX, skull-stripping Dice) · Jenkinson et al., 2002 (MCFLIRT) · Lindquist et
al., 2019 (modular preprocessing ordering) · Morfini, Whitfield-Gabrieli & Nieto-Castañón, 2023
(CONN QC, FC distributions, over-denoising) · Murphy et al., 2007 (tSNR); 2009 (GSR anticorrelations) ·
Parkes et al., 2018 (motion exclusion: mean FD 0.25/0.55 mm, >20 % FD>0.2 mm, any FD>5 mm, <4 min) ·
Poldrack, Mumford & Nichols, 2011 · Power et al., 2012 (FD, scrubbing); 2014 (ordering, neighbours);
2017 (carpet plot) · Pruim et al., 2015 (tDOF loss) · Roche et al., 1998 (correlation ratio) ·
Studholme et al., 1999 (NMI) · Tustison et al., 2010 (N4) · Van Dijk et al., 2010 (scan length) ·
Vovk et al., 2007 (intensity non-uniformity review) · Whitfield-Gabrieli & Nieto-Castanon, 2012 (CONN) ·
Zhang et al., 2001 (FAST).
Web sources checked: Parkes 2018 criteria as summarised in PMC9694086; CONN QC (Morfini et al., 2023,
PMC10076563; web.conn-toolbox.org/fmri-methods/denoising-pipeline).
