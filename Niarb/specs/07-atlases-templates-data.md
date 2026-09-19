# 07 · Atlases, templates, surfaces and sample data

Everything in this chapter is **bundled** inside `backend/data/` and loads with **no network
access at all**. That is a hard requirement, not a nicety: the only code that ever downloads
anything lives in `scripts/fetch_*.py` and is run by hand by a developer, never by the app.
`backend/data` totals ≈ 63 MB, of which 62 MB is sample imaging data and 1.2 MB is atlases.

## 7.1 The seven bundled atlases

`backend/atlas/manager.py::ATLAS_REGISTRY`, files in `backend/data/atlases/`.

| id | Name | Regions | Volume file | Labels | Origin recorded in code |
|---|---|---|---|---|---|
| `aal` | AAL (Automated Anatomical Labeling) | 116 | `aal.nii.gz` (61 KB) | `aal.txt`, 116 lines | MRIcroGL (`github.com/rordenlab/MRIcroGL`, Resources/atlas) |
| `aicha` | AICHA — Atlas of Intrinsic Connectivity of Homotopic Areas | 192 | `aicha.nii.gz` (41 KB) | `aicha.txt`, 192 lines | MRIcroGL |
| `natbrainlab` | NatBrainLab white-matter tracts | 32 (16 per hemisphere) | `natbrainlab.nii.gz` (106 KB) | `natbrainlab.txt`, 32 lines | MRIcroGL |
| `harvard_oxford` | Harvard-Oxford cortical, 2 mm | 48 | `harvard_oxford.nii.gz` + **`harvard_oxford_prob.nii.gz`** (711 KB, 4D probability maps) | 48-entry **static inline list** in `manager.py` | FSL/Harvard-Oxford via `scripts/fetch_harvard_oxford_prob.py` |
| `destrieux` | Destrieux cortical parcellation | 148 | `destrieux.nii.gz` (89 KB) | `destrieux.txt`, 148 lines | `scripts/fetch_destrieux_labels.py` (FreeSurfer-derived, via nilearn) |
| `yeo_7` | Yeo 2011 — 7 networks | 7 | `yeo_7.nii.gz` (54 KB) | `yeo_7.txt` with the canonical Yeo colours | `scripts/fetch_yeo.py` |
| `yeo_17` | Yeo 2011 — 17 networks | 17 | `yeo_17.nii.gz` (58 KB) | `yeo_17.txt` | `scripts/fetch_yeo.py` |

All bundled volumes were resampled (nearest neighbour) onto the **same MNI152 2 mm grid**
as the Harvard-Oxford volume, so every atlas shares one geometry.

Label files are `index<TAB>name[<TAB>#RRGGBB]`, or one plain name per line (in which case the
line position is the 1-based index). Yeo ships the canonical palette
(Visual `#781286`, Somatomotor `#4682b4`, Dorsal Attention `#00760e`, Ventral Attention
`#c43afa`, Limbic `#dcf8a4`, Frontoparietal `#e69422`, Default `#cd3e4e`).

### Colour assignment

Every label must carry a colour, and no two labels in one atlas may share one — the frontend
turns the label list straight into a NiiVue LUT (`setColormapLabel`), so duplicate colours
would merge neighbouring parcels into one blob. `_generated_palette(n)` walks the hue circle
by the **golden-ratio conjugate** (0.6180339887), alternating saturation and value, and
darkens on collision until uniqueness is guaranteed — deterministic, and adjacent parcel
indices (usually spatial neighbours) never land on similar hues.

### Adjustable segmentation threshold (Harvard-Oxford)

Harvard-Oxford ships as **4D probability maps**. `_thresholded_atlas_path(atlas_id,
threshold)` builds the label volume on demand: each voxel takes the label of the region with
the highest probability there, provided that probability reaches `threshold` percent,
otherwise background. A threshold of 0 is clamped to ≥ 1 %, because a probability of 0 still
means "not this region". At 25 % this reproduces FSL's `cort-maxprob-thr25` exactly, which is
what makes the slider trustworthy rather than decorative. Results are cached under
`~/.niarb/atlases/thresholded/<atlas>_thr<N>.nii.gz` (`ATLAS_CACHE_DIR`).

`GET /atlas/{id}/threshold-info` **measures** (never assumes) how many regions still have
voxels at a given threshold and names the missing ones — at 75 %, eleven of the 48
Harvard-Oxford regions vanish entirely, and a slider that does not say so would let a student
build a matrix over regions that are not there.

### Region lookup

`get_region_at_coordinate(atlas_id, x, y, z, threshold)` inverts the atlas affine, rounds to
the nearest voxel and returns `{region_id, region_name, description}`; this is what the
crosshair readout in the viewer uses.

### `AAL_REGIONS`

`manager.py` additionally holds a curated list of ~50 AAL regions with MNI coordinates,
abbreviations, hemisphere and a one-line functional description (e.g. *"Posterior cingulate —
default mode network, major hub"*). It is used for 3D node rendering and for the educational
copy; it is **not** the parcellation itself.

## 7.2 Templates and surfaces

`backend/atlas/offline_assets.py`.

| Asset | File | Size | Use |
|---|---|---|---|
| MNI152 2 mm template | `data/templates/mni152_2mm.nii.gz` | 232 KB (dir) | normalisation target, coregistration reference (`fixed_path="template"`), `GET /template/mni152` overlay |
| fsaverage5 pial surface, L/R | `data/surfaces/fsaverage5_pial_{left,right}.gii.gz` | 396 KB (dir) | `GET /brain-mesh`, `GET /surface/labels`, the Edu 3D Brain |

Both loaders prefer the bundled copy and only fall back to `nilearn.datasets` (which may need
network/cache) if the bundled file is missing — and log a warning when they do.

### Surface labelling, and its documented caveats

`api/surface.py::surface_labels(atlas_id, hemi)` samples the atlas **volume** at the surface
vertices with `nilearn.surface.vol_to_surf` (`radius = 3.0 mm`, `n_samples = 1`, i.e. the
nearest voxel within 3 mm — no smearing, no mode over a sphere that would invent a border
where the atlas has none).

Three honesty points are baked into the response:

* `labels` is measured, `0` where the atlas has nothing (medial wall, subcortex);
  `unlabelled_pct` reports how much of the surface that is (**18.8 % for Yeo**, which is the
  medial wall). The predecessor implementation guessed a region from the nearest parcel
  centroid and claimed ~95 % of cortex was labelled; the honest figure for Yeo is ~81 %.
* `nodes`/`centroids` are computed **per hemisphere**. Bilateral atlases put one label on
  both sides, so a whole-brain centroid lands near the midline and is useless as a connectome
  node.
* `caveat` states that the surface is fsaverage5 (FreeSurfer's average brain, ~10 000
  vertices per hemisphere, MNI305) while the atlases are MNI152; the two differ by a small
  affine, so parcel borders on this surface are **approximate**. The UI displays this string.

`GET /brain-mesh` returns the combined-hemisphere geometry once (~2.1 MB, `lru_cache`d);
swapping atlas then costs ~30 KB from `GET /surface/labels`, in the same vertex order.

## 7.3 Sample datasets

`backend/data/sample_generator.py` (`list_samples`, `get_sample`), files under
`backend/data/samples/`.

### Featured — real data

Source: **OpenNeuro ds000003, "Rhyme judgment"** (Xue, G. & Poldrack, R. A.), subject
`sub-01`, released under the **Public Domain Dedication and License (PDDL 1.0)**, which is
what makes redistribution inside Niarb legally possible. Per the dataset's community norms,
the bundled README acknowledges the OpenfMRI project and **NSF Grant OCI-1131441**
(R. Poldrack, PI). Derivation is scripted in `backend/data/build_real_samples.py`.

| id | File | Stage / use | What it is |
|---|---|---|---|
| `raw_t1` | `samples/real/raw_T1w.nii.gz` | raw / preprocessing | raw anatomical T1 **with skull, neck and bias field** — for practising brain extraction, bias correction, normalisation |
| `raw_bold` | `samples/real/raw_bold.nii.gz` | raw / preprocessing | raw 4D BOLD, native space, first **120 volumes**, TR restored to **2.0 s** — for motion correction, slice timing, denoising |
| `clean_bold` | `samples/real/clean_bold_mni.nii.gz` | clean / visualization | the same run after **fMRIPrep** (MNI152NLin2009cAsym), resampled to 4 mm, brain-masked and cleaned with `nilearn.image.clean_img` (6 motion parameters + WM + CSF, linear detrend, 0.008 Hz high-pass); the voxel mean is added back so intensities stay BOLD-like |
| `mni152_brain` | `samples/real/mni152_brain_2mm.nii.gz` | clean / overlay | the bundled skull-stripped MNI152 template, copied under the served samples root |

Having the *raw* and the *fMRIPrep-cleaned* version of the **same subject** is a deliberate
teaching device: a student can compare their own preprocessing against a reference pipeline's
output on the same brain.

### Non-featured — synthetic

`sample_t1` (`samples/sample_t1.nii.gz`, MNI152-derived) and `sample_rest_fmri`
(`samples/sample_rest_4d.nii.gz`) are synthetic, marked `stage: "synthetic"`,
`use_for: "testing"`, and `featured: false` so the Setup page does not offer them as real
data. They exist so the test suite has deterministic inputs.

### Multi-subject set

`samples/richer/development_fmri/` holds five subjects of nilearn's *development_fmri*
dataset (`sub-pixar001…004`, `sub-pixar123`): fMRIPrep-preprocessed BOLD in
MNI152NLin2009cAsym plus full and reduced confound regressor `.tsv` files and
`participants.tsv`. It backs `POST /samples/fetch-richer` and the multi-subject connectivity
examples.

## 7.4 Provenance summary for a Materials section

| Asset | Provenance | Licence / terms |
|---|---|---|
| ds000003 raw + derivatives | OpenNeuro `ds000003` (Xue & Poldrack) | PDDL 1.0 (public domain dedication); acknowledgement of OpenfMRI + NSF OCI-1131441 |
| development_fmri subset | nilearn `fetch_development_fmri` | as distributed by nilearn |
| MNI152 2 mm template | nilearn's bundled MNI152 template | as distributed by nilearn |
| fsaverage5 pial surfaces | FreeSurfer fsaverage5, via nilearn | as distributed by nilearn/FreeSurfer |
| AAL, AICHA, NatBrainLab volumes + labels | MRIcroGL resources (`rordenlab/MRIcroGL`) | as distributed by MRIcroGL; cite the original atlas papers (see `13-methods-references.md`) |
| Harvard-Oxford probability maps | FSL's Harvard-Oxford atlas via nilearn | as distributed by FSL/nilearn |
| Yeo 7/17 networks | Yeo et al. 2011, via nilearn | as distributed by nilearn |
| Destrieux labels | FreeSurfer Destrieux atlas via nilearn | as distributed by nilearn |

> For the paper: cite the **original atlas and dataset publications** (listed in
> `13-methods-references.md`), and state that the copies redistributed with Niarb were
> derived by the scripts in `scripts/` and `backend/data/build_real_samples.py`.

## 7.5 Verified by

`backend/tests/test_atlas_offline.py` (14) proves every atlas loads with no network,
`test_atlas_spatial.py` (8) covers affine/threshold geometry, `test_surface_labels.py` (14)
covers the surface sampling, its per-hemisphere centroids and the unlabelled-fraction
reporting.
