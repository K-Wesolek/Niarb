# 06 · Analysis: correlation, ROI and connectivity

Niarb's analysis layer is **first-level, single-subject, descriptive statistics**. There is
no machine learning, no group model and no inference machinery — a deliberate scope
decision recorded in `backend/server.py`'s module docstring ("Machine learning is
deliberately out of scope").

| Capability | Module | Route |
|---|---|---|
| seed → voxel correlation map | `pipelines/voxel_analysis.py` | `POST /analysis/seed-correlation` |
| voxel BOLD time series + pairwise *r* | `pipelines/voxel_analysis.py` | `POST /analysis/voxel-timeseries` |
| ROI definition (sphere / atlas parcel) | `pipelines/roi.py` | `POST /analysis/roi/define` |
| ROI → ROI correlation matrix | `pipelines/roi.py` | `POST /analysis/roi-to-roi` |
| atlas region × region connectivity | `pipelines/atlas_connectivity.py` | `POST /analysis/atlas-connectivity` |
| per-region mean BOLD (AAL) | `api/analysis.py::_extract_bold` | `POST /bold/extract` |
| legacy task-based connectivity / graph measures | `pipelines/connectivity.py` | `POST /analysis/run` |

## 6.1 Seed-to-voxel correlation

`seed_voxel_correlation(file_path, seed_ijk, threshold, output_dir)`.

Computation (vectorised, pure NumPy):

```
seed  = data[i, j, k, :] − mean
flat  = data.reshape(-1, n_t) − row means
r     = (flat_c @ seed_c) / (‖flat_c‖ · ‖seed_c‖),  clipped to [−1, 1]
```

Two implementation decisions with scientific consequences:

1. **The saved map keeps the full brain *r*; background voxels are `NaN`.** The threshold is
   *not* baked into the file. The viewer applies it as a display cut-off (`cal_min`,
   FSLeyes-style), so moving the slider is instant and the background is never tinted.
2. **The map is written as fresh float32**, not with the input's header. Most clinical and
   bundled NIfTIs are int16; inheriting that dtype would cast the r-values to integers and
   turn the `NaN` background into 0, re-tinting the whole volume.

Returned: `output_path`, `seed`, `threshold`, `n_timepoints`,
`n_voxels_suprathreshold`, `r_max`, `r_min`, `r_peak_excluding_seed`, `f_peak`.

The **F statistic** follows from *r* for those who want a significance view:
`F = r²(n−2)/(1−r²)` with `df = (1, n−2)`, evaluated at the peak voxel *excluding the seed
itself* (whose r is 1 by construction). Refusals: non-4D input (`NotFourDimensional`), a
seed outside the grid (`IndexError`), a flat seed time series (`ValueError` — "pick another
voxel").

> **Caveat for the paper.** `f_peak` is reported as a descriptive statistic. No multiple-
> comparison correction, no autocorrelation-corrected degrees of freedom and no cluster
> inference are performed. See `12-limitations-and-claims.md`.

## 6.2 Voxel time series

`voxel_timeseries(file_path, voxels)` returns, for each requested voxel, its full BOLD
series, plus the TR (or `null` when the header carries none) and the Pearson *r* between the
first two voxels — which is what drives the voxel-vs-voxel scatter view in the UI. The
frontend can also compute the same series directly from the volume it already parsed, so the
small BOLD chart and the backend numbers agree.

## 6.3 Regions of interest

`pipelines/roi.py::define_roi` builds an ROI three ways (CLAUDE.md §4.3):

| `source` | Inputs | Mask |
|---|---|---|
| `sphere` | `center_ijk` **or** `center_mni` (converted through the scan's own affine), `radius_mm` | every voxel whose centre lies within `radius_mm`, distances computed in **millimetres using the scan's own voxel sizes** — so a 6 mm ROI is 6 mm whether the data is 2 mm or 4 mm isotropic |
| `atlas` | `atlas_path`, `label_value` | the parcel, resampled to the scan's grid with **nearest-neighbour only** — interpolating label values would blend region 41 and 43 into a region 42 that does not exist |
| *drawn circle* | the UI sends the drawn circle's centre + radius | identical to `sphere` |

Honesty rules implemented here:

* An ROI containing no voxels on this grid is an error with an actionable message
  (larger radius / centre inside the brain / this parcel does not overlap the FOV).
* An ROI over background or flat voxels is **not** an error — it is a real answer — but the
  count of flat voxels (`n_flat_voxels`) and the mean time-series variance are reported, and
  the `note` says in words that those voxels contribute nothing to a correlation.
* The mask is saved as a uint8 NIfTI (`roi_<sanitised name>.nii.gz`) in the output
  directory; nothing is written over the input.

Returned: `name`, `label`, `source`, `mask_path`, `n_voxels`, `volume_mm3`, `center_ijk`,
`center_mni`, `radius_mm`, `atlas_id`, `label_value`, `region_name`, `n_flat_voxels`,
`timeseries_variance`, `n_timepoints`, `mean_timeseries[]`, `note`.

`roi_to_roi(file_path, rois)` takes the mean BOLD series per ROI and returns
`np.corrcoef` over them, plus every pair as `{a, b, r}`. Guards: at least two ROIs; 4D data;
each mask must be on the scan's grid (otherwise "Redefine it on this scan"); an empty mask
is an error; a flat mean series produces a **warning** and an explicit r = 0 rather than a
silent `NaN`.

## 6.4 Atlas region × region connectivity

`pipelines/atlas_connectivity.py::atlas_connectivity` — one 4D scan, one bundled atlas, one
matrix.

Pipeline: `NiftiLabelsMasker(labels_img, labels=["Background", …names],
standardize="zscore_sample", resampling_target=…)` → `ConnectivityMeasure(kind,
standardize=False)` → `nan_to_num` → unit diagonal for `correlation`.

| Option | Values | Meaning |
|---|---|---|
| `kind` | `correlation`, `partial correlation`, `covariance`, `precision` | passed to nilearn's `ConnectivityMeasure` |
| — | `tangent` | **explicitly rejected** with a reason: it estimates a group mean first and needs several subjects, so offering it would be a dead button |
| `resampling_target` | `data` (fast: the atlas moves onto your scan) / `labels` (slower: your scan moves onto the atlas) | anything else is refused with that explanation |
| `split_hemispheres` | bool | bilateral atlases (Harvard-Oxford cortical, Yeo) put one label on both hemispheres, so a "region" would average left and right; this rebuilds the label volume with `2v−1` on the left (world x < 0) and `2v` on the right, and names them `… (L)` / `… (R)` |
| `confounds_tsv` | path | a confound matrix (e.g. the denoising `_nr_confounds.tsv`) regressed during extraction |

### The honesty bookkeeping

`NiftiLabelsMasker(resampling_target="data")` **silently discards** parcels that fall outside
the functional grid. A student who is not told this reads a 5 × 5 matrix as if it were the
7 × 7 they asked for. Niarb therefore separates two distinct causes and reports both:

| Field | Meaning |
|---|---|
| `n_regions_total` / `n_regions_retained` | asked for vs actually in the matrix |
| `regions_absent_from_atlas[]` | have **no voxels in the atlas itself** at the chosen probabilistic threshold — lower the threshold to get them back |
| `regions_lost_in_resampling[]` | exist in the atlas but were lost on this scan's grid (a parcel smaller than a voxel here) — `resampling_target="labels"` keeps more of them, at the cost of speed |
| `dropped_regions[]` | the union |

`honesty_note(result)` renders this as one or two sentences that the UI *and* the notebook
both display, e.g. *"31 of 48 atlas regions are in this matrix. 6 have no voxels in the atlas
itself at this segmentation threshold (…) — lower the threshold to get them back. 11 were
lost when the parcels were put on this scan's grid (…)"*.

Also returned: `labels[]`, `label_values[]`, `matrix[][]` (rounded to 6 dp),
`n_timepoints`, `centroids{}` (MNI-mm centre of mass per retained parcel, which drives the
3D connectome view), `labels_img_path`, `split_hemispheres`, `resampling_target`.

The route additionally writes and serves:
`/plots/<task_id>/atlas_connectivity.png` (RdBu_r, symmetric limits, every region labelled,
font size adapted to the matrix size) and `/plots/<task_id>/atlas_connectivity.csv` (header
row + index column, 6 dp) — and records the whole thing, with the resolved atlas path, into
the session.

Refusals: unknown/unsupported `kind`; fewer than two labelled regions; a file with
`shape[3] < 3`; fewer than two regions surviving the alignment (with the suggestion to try
`resampling_target="labels"` or an atlas with larger parcels).

## 6.5 Legacy task-based connectivity (`pipelines/connectivity.py`)

`POST /analysis/run` with `algorithm ∈ {correlation, graph_measures}` runs the older
batch-capable path: AAL (or another bundled atlas) time-series extraction via
`NiftiLabelsMasker(standardize=True, resampling_target="data")`, `np.corrcoef` /
`GraphicalLassoCV` / `np.cov`, averaging across the supplied files, thresholding at
`|r| ≥ threshold` (default 0.3), plus graph measures: degree, degree centrality, a
brute-force clustering coefficient, and an average path length from
`scipy.sparse.csgraph.shortest_path`. It also emits matplotlib figures
(`connectivity_matrix`, `degree_distribution`, `hub_regions`, `feature_importance`).

**Two caveats a paper must not gloss over.**

* There is deliberately **no fallback parcellation**: if the bundled atlas or its label file
  cannot be read, the function raises with an explicit message rather than inventing a cubic
  or random parcellation, because a meaningless parcellation produces misleading
  connectivity.
* The `significantRegions[].pValue` fields in this legacy path are **placeholders**
  (0.05 / 0.01, marked as such in the source: *"Placeholder – full permutation testing for
  proper p-values"*). They are not inferential statistics and must not be reported as such.
  The atlas-connectivity path (§6.4) is the one to use and to cite.

## 6.6 Per-region BOLD extraction

`POST /bold/extract` maps a 3D volume (or a chosen/mean timepoint of a 4D run) onto the
bundled **AAL** parcellation with `NiftiLabelsMasker(standardize=False,
resampling_target="data")`, returning per region `{index, name, value, normalized,
timeseries?}`. Region names come from the real bundled label file in ascending label-value
order — the exact column order the masker emits.

## 6.7 Recording

Every analysis route records a `data_op` with its parameters, inputs, outputs, metrics, a
`why` sentence, `outputs_rich` (a metrics table, the figure, an explanatory line) and a
runnable `code` snippet built by `reproducibility/snippets.py` — e.g.
`seed_correlation_snippet`, `roi_defined_snippet`, `roi_to_roi_snippet`,
`atlas_connectivity_snippet`, `connectivity_matrix_snippet`, `bold_extract_snippet`.
The snippet uses the **resolved bundled atlas path**, so the exported script reproduces the
analysis offline with the same parcellation.

## 6.8 Verified by

`backend/tests/test_voxel_analysis.py` (5), `test_atlas_connectivity.py` (18),
`test_atlas_spatial.py` (8), `test_pipelines.py` (connectivity section).
