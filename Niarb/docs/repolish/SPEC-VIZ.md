# SPEC-VIZ — visualization engine, atlases, connectivity, Edu 3D brain (Area 4)

Research agent. Written 2026-09-04, revised 2026-09-05 after Phase 0/4a landed.
**No application source file was modified.** All API claims about NiiVue were checked against the
installed source in `node_modules/@niivue/niivue` (**0.68.1**), not against docs for a newer
version. All Python numbers were measured in `Niarb/.venv`.

Machine learning is out of the product; this document references only preprocessing outputs,
`backend/pipelines/connectivity.py`, `backend/pipelines/voxel_analysis.py` and the atlases.

---

## 0. What already landed (build on it, do not respecify)

| Landed | Evidence |
|---|---|
| `roi_i256` + label LUT are wired: `buildAtlasColorMap()` and `applyAtlasLut()` build a NiiVue `ColorMap` from the backend labels and call `image.setColormapLabel(...)` | `src/mainview/components/visualization/NiiVueViewer.tsx:44,53-84` |
| Atlases offline and complete: `aal`, `aicha`, `natbrainlab`, `harvard_oxford` (+`harvard_oxford_prob`), `destrieux`, `yeo_7`, `yeo_17`; every label carries `color` | `GET /atlas/list`, `GET /atlas/yeo_7/labels` on the live backend |
| `?threshold=` re-segmentation of the probabilistic Harvard-Oxford, plus `GET /atlas/{id}/threshold-info` | `backend/api/atlas.py:26,99` |
| Atlas routes live in `backend/api/atlas.py` (136 lines); `server.py` is 121 lines | `wc -l` |
| `BrainBrowserViewer` deleted; `BrainSurfaceViewer` is the only 3D engine | `ls src/mainview/components/visualization/` |

**Verified correctness of what landed** (spot checks, `.venv`):

* `harvard_oxford.nii.gz` is a correctly x-flipped (RAS, affine `+2 / −90`) copy of the FSL
  atlas: flipped agreement with the FSL `cort-prob-2mm` maxprob-25 map is **100.00 %**, and MNI
  lookups are anatomically right (−48, 12, 18 → *Inferior Frontal Gyrus, pars opercularis*;
  −10, −98, 0 → *Occipital Pole*).
* `GET /atlas/harvard_oxford/nifti?threshold=50` returns 55 004 non-zero voxels — exactly the count
  from recomputing `argmax(prob) where max(prob) >= 50` locally. Thresholds measured:
  0 % → 902 629 vox (47 regions), 25 % → 131 074 (48), 50 % → 55 004 (48), 75 % → 9 100 (**37 —
  eleven regions vanish**, the UI must say so).
* `yeo_7` spot checks: PCC (−6, −58, 30) → 7 *Default*; V1 (−8, −90, 0) → 1 *Visual*;
  M1 (−38, −22, 56) → 2 *Somatomotor*; dlPFC (−44, 36, 20) → 6 *Frontoparietal*. Colours match the
  official `Yeo2011_7Networks_ColorLUT.txt` (Visual 120/18/134 …). Files are 53.9 KB / 57.9 KB.

**Still missing / wrong** (this document's scope):
1. The viewer is still three ad-hoc effects, not an overlay manager: the atlas effect wipes
   *everything* above index 0 (`NiiVueViewer.tsx:208-210`) and the colormap effect **destroys and
   rebuilds the base volume** (`:368-369`), losing overlay order and state.
2. No second panel; no per-panel overlay state.
3. No region×region connectivity endpoint.
4. Surface labelling is AAL-only and uses a nearest-centroid fallback that mislabels
   (`backend/atlas/mesh_generator.py:125-205`).
5. `SliceViewer2D.tsx` still exists (DECISIONS d: delete it).

---

## 1. Overlay manager

### 1.1 Data model — `src/mainview/stores/overlayStore.ts` (new, zustand)

```ts
export type PanelId = 'A' | 'B';
export type LayerKind = 'base' | 'preprocessed' | 'mask' | 'segmentation' | 'statmap' | 'atlas' | 'template';

export interface OverlayLayer {
  id: string;                    // uuid, stable for the life of the layer
  kind: LayerKind;
  name: string;                  // display name AND the NVImage.name — the join key with NiiVue
  source:
    | { type: 'server-path'; path: string }          // -> GET /file/nifti?path=...
    | { type: 'atlas'; atlasId: string; threshold?: number }  // -> GET /atlas/{id}/nifti[?threshold=]
    | { type: 'template' }                            // -> GET /file/nifti?path=<bundled mni152_2mm>
    | { type: 'client-file'; fileId: string };        // fileCache, the Setup-page upload
  visible: boolean;
  opacity: number;               // 0..1
  colormap: string;              // NiiVue name: 'gray' | 'warm' | 'roi_i256' | ...
  colormapNegative?: string;     // 'winter' for signed stat maps
  threshold: { min: number; max: number };  // -> cal_min / cal_max
  labels?: AtlasLabel[];         // atlas layers only; drives setColormapLabel
  order: number;                 // 0 = base (bottom). NiiVue draws volumes[0] as the base.
}

interface OverlayState {
  panels: Record<PanelId, OverlayLayer[]>;
  panelCount: 1 | 2;                       // CLAUDE.md §4.3: default 1, up to 2
  addLayer(p: PanelId, l: Omit<OverlayLayer, 'id' | 'order'>): string;
  removeLayer(p: PanelId, id: string): void;
  update(p: PanelId, id: string, patch: Partial<OverlayLayer>): void;
  reorder(p: PanelId, id: string, dir: 'up' | 'down'): void;
  setPanelCount(n: 1 | 2): void;
}
```

Invariants: exactly one `kind === 'base'` per panel, always `order === 0`, never removable
(replaceable). `name` must be unique within a panel — build it as `${kind}:${basename|atlasId}`.

### 1.2 The viewer becomes declarative

`NiiVueViewer` takes `layers: OverlayLayer[]` and **diffs against `nv.volumes` by `name`**.
Replace the three effects at `NiiVueViewer.tsx:203-330` and the rebuild effect at `:345-400` with
one reconciliation effect:

```ts
useEffect(() => {
  const nv = nvRef.current; if (!nv || !ready) return;
  let cancelled = false;
  (async () => {
    const want = layers.filter(l => l.visible).sort((a, b) => a.order - b.order);
    const have = new Map(nv.volumes.map(v => [v.name, v]));

    // 1. remove layers that are gone
    for (const vol of [...nv.volumes]) {
      if (!want.find(l => l.name === vol.name)) nv.removeVolume(vol);       // d.ts:3666
    }
    // 2. add missing layers, in order
    for (const l of want) {
      if (have.has(l.name)) continue;
      const img = await NVImage.loadFromUrl({                                // d.ts:868
        url: urlFor(l), name: l.name, colormap: l.colormap,
        opacity: l.opacity, cal_min: l.threshold.min, cal_max: l.threshold.max,
      });
      if (cancelled) return;
      if (l.labels?.length) img.setColormapLabel(buildAtlasColorMap(l.labels) as any);  // d.ts:829
      nv.addVolume(img);                                                     // d.ts:3471
    }
    // 3. update mutable properties in place (never rebuild)
    for (const l of want) {
      const vol = nv.volumes.find(v => v.name === l.name); if (!vol) continue;
      const idx = nv.volumes.indexOf(vol);
      if (vol.opacity !== l.opacity) nv.setOpacity(idx, l.opacity);          // d.ts:3862
      if (vol.colormap !== l.colormap && !l.labels) nv.setColormap(vol.id, l.colormap);  // d.ts:4460
      if (l.colormapNegative) nv.setColormapNegative(vol.id, l.colormapNegative);        // d.ts:4564
      (vol as any).cal_min = l.threshold.min;
      (vol as any).cal_max = l.threshold.max;
    }
    // 4. enforce z-order
    for (const l of want) {
      const vol = nv.volumes.find(v => v.name === l.name);
      if (vol) nv.setVolume(vol, l.order);                                   // d.ts:3647
    }
    nv.updateGLVolume();                                                     // d.ts:4401
  })();
  return () => { cancelled = true; };
}, [layers, ready]);
```

Every call above exists in **0.68.1** at the quoted line of
`node_modules/@niivue/niivue/dist/index.d.ts`. Also available and useful:
`moveVolumeUp/Down/ToTop/ToBottom` (`:3705-3721`), `removeVolumeByIndex` (`:3673`),
`setFrame4D(id, t)` (`:4593`) for the 4D time slider, `setInterpolation(isNearest)` (`:4980`) —
**call `setInterpolation(true)` whenever an atlas/segmentation layer is present**, otherwise NiiVue
interpolates label values and invents parcels that do not exist.

Live threshold dragging keeps the existing cheap path (`cal_min` write + `updateGLVolume`,
`NiiVueViewer.tsx:317-327`) — do not reload the image.

### 1.3 Colormap changes must not rebuild the base

`nv.setColormap(volume.id, name)` (`d.ts:4460`) exists; the current code path that clears
`nv.volumes` and re-loads from the file cache (`NiiVueViewer.tsx:345-400`) is why overlays vanish
when the user changes the base colormap. Delete it; the reconciliation effect covers it.

### 1.4 Crosshair readout is free

NiiVue already resolves label names when `colormapLabel.labels` is set:
`src/niivue/index.ts:10300-10314` prints `labels[value]` in the location string. Keep the existing
`onLocationChange` handler (`NiiVueViewer.tsx:428-…`) but find the atlas layer by the deterministic
`name` (`atlas:<id>`) instead of the hard-coded `'atlas.nii.gz'`, and read the value per layer from
`data.values`.

### 1.5 Overlay panel UI — `visualization/OverlayManager.tsx` (new)

One row per layer (top = drawn last): eye toggle · name · kind badge · opacity slider ·
colormap select (hidden for atlas layers) · threshold min/max · ↑ ↓ · ✕.
"Add layer" menu:
* **From this session's outputs** — built from `preprocessingResults[].outputPath` plus the new
  `GET /preprocessing/sidecars/{task_id}` (SPEC-PREPROCESSING §5): masks, tissue maps, denoised runs.
* **From disk** — `POST /pick-file` (`backend/api/system.py`).
* **Atlas** — `GET /atlas/list`, then `GET /atlas/{id}/labels` for the LUT; for
  `harvard_oxford` also show the threshold slider driven by `GET /atlas/{id}/threshold-info`
  (`backend/api/atlas.py:26`). Changing the threshold changes the layer's `source.threshold`, which
  changes `urlFor(l)` → the reconciliation effect reloads only that layer.
* **MNI152 template** — bundled `backend/data/templates/mni152_2mm.nii.gz` (measured 99×117×95,
  2 mm). Needs a tiny route (`GET /template/mni152`) or reuse `/file/nifti` with the samples root
  whitelisted.

### 1.6 Two panels

`VisualizationPage.tsx` splits into `VisualizationPage.tsx` (layout + panel count),
`ViewerPanel.tsx` (canvas + `OverlayManager` + crosshair readout), `AtlasPanel.tsx`,
`ConnectivityPanel.tsx` (the existing `FunctionalConnectivityPanel.tsx`, unchanged — it works).
Each panel owns its own `Niivue` instance and its own layer list. Optional (nice, cheap) sync:
mirror `onLocationChange` from A into B by `nv.frac2mm`/`nv.mm2frac` (`d.ts:5165,5189`) behind a
"link crosshairs" toggle.

`SliceViewer2D.tsx` (471 lines) and the `useNiivue` toggle are deleted per DECISIONS (d). The only
other consumer is the dashboard thumbnail; when the dashboard merges into the Notebook it
disappears, otherwise replace it with a backend PNG.

---

## 2. Atlas overlay correctness — the remaining rules

1. **Never resample for display.** NiiVue composes every overlay through its own `toRAS` matrix, so
   a 2 mm atlas over a 6 mm functional lines up as long as both affines are valid — they are
   (measured: sample 6 mm LAS, atlases 2 mm RAS).
2. **Always resample for computation.** Any masker/statistic must go through
   `nilearn.image.resample_to_img(atlas, data_img, interpolation="nearest", force_resample=True,
   copy_header=True)` — nilearn 0.12.1 warns without those two flags.
3. **Nearest-neighbour everywhere** for label images: `interpolation="nearest"` server-side,
   `nv.setInterpolation(true)` client-side.
4. **Report parcel loss honestly.** Measured on the 6 mm bundled sample: Yeo-7 keeps 7/7, Yeo-17
   keeps 17/17, Harvard-Oxford keeps **48/48**. (RESEARCH.md's warning came from AAL's 116 small
   parcels; it is not a general truth — measure and report, do not assume.)
5. **Threshold honesty for the probabilistic atlas.** At 75 % only 37 of 48 regions still have
   voxels. The threshold slider must show "N of 48 regions present at this threshold", computed
   from the served volume.

---

## 3. Region × region connectivity from an atlas

New endpoint in `backend/api/analysis.py`:

```
POST /analysis/atlas-connectivity
{
  "file_path": "...",                 // preprocessed/denoised 4D
  "atlas_id": "yeo_7",
  "threshold": null,                  // for harvard_oxford: passed to the atlas loader
  "kind": "correlation",              // "correlation" | "partial correlation" | "covariance" | "precision"
  "split_hemispheres": false,         // see §3.2
  "resampling_target": "data",        // "data" (fast) | "labels" (accurate, slow)
  "confounds_tsv": null,              // e.g. <base>_nr_confounds.tsv
  "edge_threshold": 0.3               // display only; the full matrix is always returned
}
->
{
  "atlas_id": "yeo_7", "kind": "correlation",
  "labels": ["Visual", "Somatomotor", ...],
  "matrix": [[...]],                       // n x n, JSON floats, symmetric, diag 1.0
  "n_regions_total": 7, "n_regions_retained": 7,
  "dropped_regions": [],                   // names of parcels with no voxels after resampling
  "n_timepoints": 36,
  "plot_url": "/plots/<task_id>/atlas_connectivity.png",
  "csv_url":  "/plots/<task_id>/atlas_connectivity.csv",
  "code": "<verbatim snippet>", "package": "nilearn 0.12.1"
}
```

Implementation (validated end-to-end on the bundled sample):

```python
from nilearn.maskers import NiftiLabelsMasker
from nilearn.connectome import ConnectivityMeasure
from nilearn.plotting import plot_matrix

masker = NiftiLabelsMasker(labels_img=atlas_path, standardize="zscore_sample",
                           resampling_target="data", labels=["Background", *names])
ts = masker.fit_transform(func_path, confounds=confounds)      # (n_t, n_regions)
cm = ConnectivityMeasure(kind=kind, standardize=False).fit_transform([ts])[0]
kept = [v for v in masker.labels_ if v != 0]                   # retained label VALUES
dropped = [name_of[v] for v in all_values if v not in kept]
plot_matrix(cm, labels=names_kept, colorbar=True, vmin=-1, vmax=1, reorder=False)
```

* `masker.labels_` includes background 0 plus every retained value; `masker.region_names_` maps
  column index → name (verified: removing Yeo parcel 5 gave `ts.shape == (36, 6)` and
  `labels_ == [0,1,2,3,4,6,7]`). That is how `dropped_regions` is computed — do not guess.
* **Measured timings** (bundled sample): Yeo-7 `resampling_target="data"` **0.50 s** vs
  `"labels"` **18.15 s**; Yeo-17 0.84 s vs 16.24 s; Harvard-Oxford 0.70 s vs 15.25 s. Default
  `"data"`, expose `"labels"` as "slower, keeps the atlas resolution".
* `standardize="zscore_sample"` (string) — `True` is deprecated in 0.12.1.
* `kind`: `correlation`, `partial correlation`, `covariance`, `precision` all verified finite on a
  36×14 series. **`tangent` is rejected** — it needs a group of subjects (`ConnectivityMeasure`
  raises); do not offer it in the single-subject UI.
* Plot with **`nilearn.plotting.plot_matrix`** (0.24 s, 14.1 KB — it works in `.venv`; see
  SPEC-QC §5). Save the CSV next to the PNG with `np.savetxt(..., delimiter=",", header=",".join(names))`.
* Record with `record_data_op(kind="connectivity_matrix", …, params={"atlas_id", "kind",
  "split_hemispheres", "resampling_target", "n_regions_retained"}, outputs=[png, csv])`.

### 3.2 Bilateral parcels — the trap

Harvard-Oxford *cortical* and Yeo are **bilateral**: one label spans both hemispheres. Two
consequences, both measured:

* A "region" time series averages left and right together, which is usually not what a student
  means by a connectivity matrix.
* Parcel centroids land near the midline and are useless as connectome nodes
  (measured: Yeo-7 Visual centroid **[2.6, −75.4, 4.0]**, HO Frontal Pole **[2.6, 52.6, 7.9]**).

Fix — `split_hemispheres: true` builds an L/R-split label image on the fly (**measured 0.06 s**):

```python
i, j, k = np.indices(d.shape)
x = aff[0,0]*i + aff[0,1]*j + aff[0,2]*k + aff[0,3]      # world x per voxel
left = x < 0
new = np.zeros_like(d)
new[(d>0) & left]  = d[(d>0) & left]  * 2 - 1            # odd  = left
new[(d>0) & ~left] = d[(d>0) & ~left] * 2                # even = right
```
Names become `"Visual (L)" / "Visual (R)"`. Verified: Yeo-7 → 14 regions, `ts.shape == (36, 14)`,
0.81 s, centroids **L Visual [−22.4, −77.6, 3.6] / R Visual [24.3, −73.4, 4.3]** — usable nodes.
Make `split_hemispheres` **default true for the connectome view**, user-toggleable for the matrix.

---

## 4. Edu 3D brain

### 4.1 Tooling recommendation: keep three.js + @react-three/fiber

`three@0.160`, `@react-three/fiber@8`, `@react-three/drei@9` are already dependencies and already
deduped in `vite.config.ts`. `BrainSurfaceViewer.tsx` already loads the real fsaverage5 mesh from
`GET /brain-mesh` and has a working network selector.

Alternatives considered and rejected:
* **NiiVue meshes** (`nv.loadMeshes`, MZ3/GIfTI, `NVMeshUtilities.createMZ3` with a
  `colormapLabel`, `d.ts:2408`) would let one engine do 2D and 3D. It is a real option, but it
  would mean rewriting the interaction model (region click, network dimming, node/edge overlay) in
  NiiVue's mesh API and losing the R3F component model the app already uses. **Not worth it now** —
  revisit only if the 3D page stalls.
* **BrainBrowser** — deleted; it fetched three.js and a model over the network (offline violation).
* **Anything WebGPU / new 3D framework** — no benefit, more risk in an Electrobun webview.

So: **R3F for the Edu 3D page, NiiVue for 2D/volume rendering.** One three.js version only —
introducing a second is what forced the old iframe.

### 4.2 Server-side per-vertex labels (measured, new endpoint)

Add to `backend/api/atlas.py`:

```
GET /surface/labels?atlas=yeo_7&hemi=left|right|both
->
{
  "atlas": "yeo_7", "hemi": "left", "mesh": "fsaverage5",
  "n_vertices": 10242,
  "labels": [0, 7, 7, 1, ...],                        // per-vertex parcel value, 0 = unlabelled
  "lut": [{"index": 1, "name": "Visual", "color": [120, 18, 134]}, ...],
  "centroids": {"1": [-22.4, -77.6, 3.6], "2": [...]},// MNI mm, hemisphere-split (§3.2)
  "unlabelled_pct": 18.8
}
```

```python
from nilearn.surface import vol_to_surf
coords, faces = load_fsaverage5_pial()[hemi]          # backend/atlas/offline_assets.py:70
tex = vol_to_surf(atlas_img, (coords, faces), interpolation="nearest", radius=3.0, n_samples=1)
labels = np.nan_to_num(tex).astype(int)
```

**Measured**: 0.025–0.059 s per hemisphere; JSON 30.0 KB (yeo_7) / 35.9 KB (harvard_oxford);
labels span exactly the atlas's value range; **18.8 % of vertices are unlabelled** for Yeo (medial
wall + subcortex) — that number must be shown, not hidden, and those vertices render grey.
Cache with `functools.lru_cache(maxsize=8)` like `generate_brain_mesh` (`mesh_generator.py:13`).

This **replaces** the AAL-only labelling in `mesh_generator._label_vertices`
(`backend/atlas/mesh_generator.py:125-205`), whose nearest-centroid fallback assigns a region to
vertices up to 20 mm from any parcel — that is why it reports 95.5 % labelled where the honest
figure is ~81 %. Keep `/brain-mesh` for geometry only (measured: 20 484 vertices, 40 960 faces,
**2.14 MB JSON, 0.19 s**, `lru_cache`d) and let the client fetch geometry once and labels per
atlas — switching atlas then costs 30 KB, not 2.1 MB.

### 4.3 Rendering, picking, networks

* **Geometry**: one `THREE.BufferGeometry` built once from `/brain-mesh`
  (`position` Float32Array 61 452, `index` Uint32Array 122 880).
* **Colour**: a `color` attribute (Float32Array, 3 × n_vertices) filled from `labels` + `lut`.
  Precompute **one Float32Array per atlas** and swap the attribute
  (`geometry.setAttribute('color', ...)`, `attributes.color.needsUpdate = true`) — never rebuild
  the geometry. Material: `meshStandardMaterial` with `vertexColors`, `flatShading={false}`,
  `roughness≈0.85`.
* **Picking**: R3F's `onPointerDown` on the mesh gives `e.faceIndex`; map it to a vertex with
  `index[3*faceIndex]` and then to a parcel with `labels[vertex]`. That is one array lookup — no
  raycaster maths of your own, no per-region meshes. Hover: same handler, throttled, sets a
  highlight colour and shows the region name in an HTML overlay (`drei/Html` is already available).
* **Network selection**: a dropdown of `lut` entries (Yeo-7 / Yeo-17 networks, or HO regions).
  Selecting a network multiplies the colour of every vertex whose label is not in the selection by
  0.25 (write into the same colour attribute) — no extra draw calls, no geometry churn.
* **Connectome overlay (nilearn style)**: spheres at `centroids` (§3.2, hemisphere-split, so nodes
  sit in the right hemisphere), radius scaled by node strength; edges as
  `THREE.LineSegments` (or thin `TubeGeometry` for the top edges only) with colour by sign and
  opacity/width by |weight|; `edge_threshold` slider hides weak edges. Two sources:
  1. **canonical/educational** — the hard-coded `DEFAULT_CONNECTIVITY_RAW` already in
     `BrainSurfaceViewer.tsx`; keep it but **label it "illustrative, not measured"**;
  2. **the user's own matrix** — opt-in "load my connectivity matrix" fed by
     `POST /analysis/atlas-connectivity` (§3), which returns labels + matrix + centroids-compatible
     region names.
* The Edu page must **not** record to the session (CLAUDE.md: it is exploration, not analysis).
  Assert it with a vitest spy on `api.sessionRecordAction`.
* Controls on this page only: rotate/zoom, opacity, atlas selector, network selector, labels
  toggle, connectome on/off. No colormap picker, no slice axis, no threshold — those belong to the
  Visualize tab.

### 4.4 Honest caveat to display

*"The surface is fsaverage5 (FreeSurfer's average brain, ~10 000 vertices per hemisphere), not your
participant's cortex. Atlas colours are sampled from the MNI volume onto that surface, and fsaverage
(MNI305) and MNI152 differ by a small affine, so parcel borders here are approximate — use the 2D
viewer when you need the exact voxel."*

---

## 5. Verification plan

**pytest** (`backend/tests/test_viz_backend.py`):

| test | assertion (measured value) |
|---|---|
| `test_surface_labels_offline` | `/surface/labels?atlas=yeo_7&hemi=left` → 10 242 labels, all in {0..7}, LUT length 7, `unlabelled_pct` between 15 and 25 (measured 18.8) |
| `test_surface_labels_centroids_are_lateralised` | every centroid has |x| > 5 mm (guards the bilateral-centroid trap) |
| `test_atlas_connectivity_shape` | Yeo-7 → 7×7, symmetric, diag ≈ 1.0, `n_regions_retained == 7`, PNG and CSV written |
| `test_atlas_connectivity_split_hemispheres` | Yeo-7 split → 14×14, labels end in "(L)"/"(R)" |
| `test_atlas_connectivity_reports_dropped` | atlas with one parcel zeroed → `n_regions_retained == 6`, `dropped_regions == ["Limbic"]` |
| `test_tangent_kind_rejected` | `kind="tangent"` → 400 with a plain-language message |
| `test_threshold_region_count` | HO at 75 % → 37 regions present (measured), and the response says so |
| `test_atlas_lookup_anatomy` | `/atlas/harvard_oxford/region?x=-10&y=-98&z=0` → "Occipital Pole" |

**vitest**:
* `overlayStore.test.ts` — add/remove/reorder/opacity/threshold/visibility semantics; base layer is
  never removable; names stay unique.
* `buildAtlasColorMap.test.ts` (extend the existing coverage) — sparse indices (AAL 2001…9170)
  produce `I` in ascending order, index 0 has alpha 0, `labels[0] === 'Background'`.
* `edu3dNoRecording.test.ts` — rendering the Edu 3D page never calls the session recorder.

**Human check**: load `sample_rest_4d` in panel A and its `_preprocessed` output in panel B; add
Yeo-7 to both → seven distinctly coloured networks, crosshair readout names the network; drag the
Harvard-Oxford threshold from 25 % to 75 % → parcels shrink and the "regions present" counter falls
to 37; generate the 7×7 matrix → it appears in the Notebook with its code; open Edu 3D, click a
parcel → correct name, select "Default" → DMN highlighted, everything else dimmed.
