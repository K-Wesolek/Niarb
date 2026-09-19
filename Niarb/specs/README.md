# Niarb — Technical Specification Set (paper source material)

This folder is the **authoritative, code-derived technical description of Niarb**, written
to be quoted, summarised and cited in a scientific paper / MSc thesis. Every statement here
was read off the implementation in this repository (commit `a87bef2`, working tree of
2026-09-18), not off older design documents.

> **Scope note.** `Niarb/TECHNICAL.md` is an *older* overview and is partly out of date
> (it still describes an ML analysis wizard, `nipype`, `torch` and `react-router-dom`, none
> of which are part of the shipped dependency set any more). Where the two disagree, the
> documents in `specs/` are correct. `docs/repolish/SPEC-*.md` are the *design* specs that
> the implementation was written against; `specs/` documents what was actually built.

## Index

| File | Contents |
|------|----------|
| [`01-system-overview.md`](01-system-overview.md) | Purpose, architecture, process model, runtime topology, data flow, filesystem layout, design principles |
| [`02-backend-api.md`](02-backend-api.md) | Complete HTTP/WebSocket API surface: every route, request body, response shape, error contract, path-safety model |
| [`03-preprocessing.md`](03-preprocessing.md) | All 12 preprocessing steps: algorithm, parameters, metrics, sidecars, gating, output naming, no-op proof |
| [`04-denoising.md`](04-denoising.md) | Band-pass + outlier detection + censoring + confound regression; guards, refusals, metrics |
| [`05-quality-control.md`](05-quality-control.md) | QC registry, per-step checks, QC metrics definitions, figure pipeline |
| [`06-analysis-connectivity.md`](06-analysis-connectivity.md) | Seed-to-voxel correlation, voxel time series, ROI definition, ROI-to-ROI, atlas connectivity matrices |
| [`07-atlases-templates-data.md`](07-atlases-templates-data.md) | The 7 bundled atlases, MNI152 template, fsaverage5 surfaces, sample datasets, provenance and licensing |
| [`08-reproducibility.md`](08-reproducibility.md) | Session model, action recording, rich outputs, notebook/script/shell code generation |
| [`09-frontend.md`](09-frontend.md) | React/Electrobun client: pages, stores, viewer architecture, NiiVue/Three.js layers |
| [`10-dependencies.md`](10-dependencies.md) | Exhaustive dependency lists (Python + JS), pinned versions, what each is used for, why it is there |
| [`11-testing-verification.md`](11-testing-verification.md) | Test inventory (287 backend + 111 frontend cases), what each suite proves |
| [`12-limitations-and-claims.md`](12-limitations-and-claims.md) | What Niarb may and may not claim scientifically; per-method limitations; comparison with FSL/SPM/AFNI/fMRIPrep |
| [`13-methods-references.md`](13-methods-references.md) | Method → citation map, ready for a Methods section |

## Corrections relative to `TECHNICAL.md`

Facts that changed and that a paper must not copy from the older document:

| `TECHNICAL.md` says | Actually |
|---|---|
| 5 atlases | **7** (AAL, AICHA, NatBrainLab, Harvard-Oxford, Destrieux, Yeo-7, Yeo-17) |
| AICHA 384 regions, NatBrainLab 50 | **192** and **32** (matching the bundled label files) |
| `nipype` and `torch` are dependencies | neither is installed; both are optional probes in `/health` |
| `react-router-dom` is a dependency | not used; page switching is a store-driven `switch` |
| an `analysis/` ML wizard (SVM, RF, CNN, PCA, t-SNE, clustering, searchlight) | removed; ML is explicitly out of scope |
| "Denoising uses `clean_img` + `high_variance_confounds`" | that is the *legacy* step; the Denoising tab runs a full band-pass + outlier detection + censoring pipeline through one `signal.clean` call |
| no Denoising / Edu-3D / Resources pages | all three exist and are documented here |

## Verification status at the time of writing

```
.venv/bin/python -m pytest backend/tests -q   →  287 passed in 145.32 s
bun run test                                   →  111 passed (12 files) in 4.89 s
```

## How to use this for a paper

* **Methods section** → `03`, `04`, `05`, `06` give algorithm-level descriptions with the
  exact parameter defaults; `13` gives the citation for each method.
* **Implementation / Software section** → `01`, `02`, `09`, `10`.
* **Materials / Data section** → `07` (datasets, atlases, licences).
* **Reproducibility statement** → `08` and `11`.
* **Discussion / Limitations** → `12` (this file is deliberately written as a list of
  honest constraints; do not overclaim beyond it).

## Language

These documents are in English because the entire codebase, its comments and its
identifiers are in English, and because the method vocabulary (framewise displacement,
band-pass, normalised mutual information, …) is the vocabulary a reviewer expects. They can
be translated to Polish on request.
