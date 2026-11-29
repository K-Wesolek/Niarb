"""First-level analysis routes: connectivity/graph analyses, generated plots,
BOLD extraction, seed correlation and voxel timeseries.

Niarb does first-level analysis only -- machine learning is out of scope.
"""
from __future__ import annotations

import asyncio
import uuid
from pathlib import Path

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from api.core import (
    logger,
    tasks,
    RESULTS_DIR,
    PLOTS_DIR,
    _analysis_semaphore,
    _path_allowed,
    analysis_dir,
    _resolved_aal_path,
    _resolved_atlas_path,
    record_data_op,
)
from reproducibility import outputs as _out
from reproducibility.snippets import snippet_for

router = APIRouter()

# ===== Analysis =====

@router.post("/analysis/run")
async def run_analysis(config: dict):
    """Start a first-level analysis run (connectivity / graph measures)."""
    task_id = str(uuid.uuid4())
    tasks[task_id] = {
        "type": "analysis",
        "status": "running",
        "progress": 0,
        "message": "Initializing...",
        "config": config,
        "results": None,
    }

    asyncio.create_task(_run_analysis(task_id, config))

    return {"task_id": task_id}


async def _run_analysis(task_id: str, config: dict):
    """Execute a first-level (connectivity) analysis."""
    goal = config.get("goal", "")
    algorithm = config.get("algorithm", "")
    parameters = config.get("parameters", {})
    dataset_files = config.get("dataset_files", [])
    groups = config.get("groups")

    async with _analysis_semaphore:
        try:
            tasks[task_id]["progress"] = 0.1
            tasks[task_id]["message"] = "Loading data..."

            # Set up plot output directory for this analysis
            try:
                from pipelines.plotting import set_plot_context
                plot_dir = PLOTS_DIR / task_id
                set_plot_context(plot_dir, task_id)
            except Exception:
                pass

            # Import the appropriate pipeline. Niarb does first-level
            # analysis only -- machine learning (classification, clustering,
            # dimensionality reduction) is deliberately out of scope.
            if algorithm in ("correlation", "graph_measures"):
                from pipelines.connectivity import run_connectivity_analysis
                result = await asyncio.to_thread(
                    run_connectivity_analysis,
                    algorithm, parameters, dataset_files,
                )
            else:
                raise ValueError(f"Unknown algorithm: {algorithm}")

            tasks[task_id]["status"] = "completed"
            tasks[task_id]["progress"] = 1.0
            tasks[task_id]["message"] = "Analysis complete"
            tasks[task_id]["results"] = result

            # Reproducibility: record the analysis with resolved params,
            # dataset files, and a compact metrics summary (numpy scalars are
            # cast to native types inside the recorder/session — no float32
            # JSON 500).
            _metrics = result.get("metrics", {}) if isinstance(result, dict) else {}
            _atlas_id = str(parameters.get("atlas") or "aal")
            _params = {
                "goal": goal,
                "algorithm": algorithm,
                "parameters": parameters,
                "dataset_files": dataset_files,
                "atlas_id": _atlas_id,
                "atlas_path": _resolved_atlas_path(_atlas_id),
            }

            # P3-1: print what the run produced — the matrix figure, the hub
            # plot, the measured numbers and the plain-language summary — so
            # the notebook shows the result, not just the call that made it.
            _rich = _out.images_from_plots(result.get("plots"), PLOTS_DIR)
            _n_regions = len(result.get("connectivityMatrix") or [])
            _summary_rows = [["regions in the parcellation", _n_regions],
                             ["atlas", _atlas_id],
                             ["method", parameters.get("method", "correlation")],
                             ["threshold |r| >=", parameters.get("threshold", 0.3)]]
            _rich.append(_out.table("Connectivity run", _summary_rows))
            _tbl = _out.metrics_table(_metrics, "Measured")
            if _tbl:
                _rich.append(_tbl)
            _top = (result.get("significantRegions") or [])[:10]
            if _top:
                _rich.append(_out.table(
                    "Strongest regions",
                    [[r.get("regionName", "?"), f"{float(r.get('effectSize', 0)):.3f}",
                      r.get("description", "")] for r in _top],
                ))
            if result.get("summary"):
                _rich.append(_out.text(result["summary"], "Summary"))

            record_data_op(
                kind="connectivity_matrix",
                label=(f"Connectivity matrix: {algorithm} on {_atlas_id} "
                       f"({_n_regions} regions)"),
                params=_params,
                inputs=list(dataset_files),
                outputs=[],
                metrics=_metrics,
                why=(f"Ran {algorithm} to address: {goal}" if goal else
                     "Region-to-region functional connectivity over an atlas "
                     "parcellation."),
                outputs_rich=_rich,
                code=snippet_for("connectivity_matrix",
                                 dataset_files[0] if dataset_files else "", _params),
            )

        except Exception as e:
            tasks[task_id]["status"] = "failed"
            tasks[task_id]["message"] = str(e)
            logger.error(f"Analysis failed: {e}", exc_info=True)


@router.get("/analysis/status/{task_id}")
async def analysis_status(task_id: str):
    """Get analysis task status. Includes results when completed."""
    task = tasks.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    resp = {
        "status": task["status"],
        "progress": task.get("progress", 0),
        "message": task.get("message", ""),
    }
    # Embed results directly so frontend doesn't need a separate fetch
    if task["status"] == "completed" and task.get("results"):
        resp["results"] = task["results"]
    return resp


@router.get("/analysis/results/{task_id}")
async def analysis_results(task_id: str):
    """Get analysis results."""
    task = tasks.get(task_id)
    if not task:
        raise HTTPException(status_code=404, detail="Task not found")
    if task["status"] != "completed":
        raise HTTPException(status_code=400, detail="Analysis not completed")
    return task.get("results", {})


#: What a saved analysis artefact is served as. A CSV announced as a PNG is a
#: small lie that breaks the browser's download.
_PLOT_MEDIA_TYPES = {
    ".png": "image/png",
    ".csv": "text/csv",
    ".svg": "image/svg+xml",
    ".json": "application/json",
    ".tsv": "text/tab-separated-values",
}


@router.get("/plots/{task_id}/{filename}")
async def serve_plot(task_id: str, filename: str):
    """Serve a saved plot image (or the CSV that goes with it)."""
    # Sanitize filename
    if ".." in filename or "/" in filename:
        raise HTTPException(status_code=400, detail="Invalid filename")
    filepath = PLOTS_DIR / task_id / filename
    if not filepath.exists():
        raise HTTPException(status_code=404, detail="Plot not found")
    media = _PLOT_MEDIA_TYPES.get(filepath.suffix.lower(), "application/octet-stream")
    return FileResponse(str(filepath), media_type=media)


# ===== BOLD Extraction =====

@router.post("/bold/extract")
async def extract_bold_values(config: dict):
    """Extract mean BOLD activation per ROI from a 4D fMRI file.

    Input: { file_path: str, atlas_id?: str, timepoint?: int }
    Returns: { regions: [{ index, name, value, timeseries }], summary: str }
    """
    file_path = config.get("file_path", "")
    atlas_id = config.get("atlas_id", "aal")
    timepoint = config.get("timepoint")  # None = mean across all timepoints

    if not file_path:
        raise HTTPException(status_code=400, detail="file_path required")

    # Validate path (uploads / results / samples / registered output folders).
    resolved = _path_allowed(file_path)

    try:
        result = await asyncio.to_thread(_extract_bold, str(resolved), atlas_id, timepoint)
        _p = {"atlas_id": atlas_id, "timepoint": timepoint,
              "atlas_path": _resolved_atlas_path(atlas_id)}
        _regions = result.get("regions", [])
        _top = sorted(_regions, key=lambda r: -abs(float(r.get("value", 0))))[:10]
        record_data_op(
            kind="bold_extract",
            label=f"Extracted mean BOLD per ROI ({atlas_id})",
            params=_p,
            inputs=[str(resolved)],
            outputs=[],
            metrics={"n_regions": len(_regions)},
            why="Per-region BOLD activation extracted for visualization/analysis.",
            outputs_rich=[
                _out.table("Strongest regions (mean BOLD)",
                           [[r.get("name", "?"), f"{float(r.get('value', 0)):.3f}"]
                            for r in _top]),
                _out.text(result.get("summary", ""), "Summary"),
            ],
            code=snippet_for("bold_extract", str(resolved), _p),
        )
        return result
    except Exception as e:
        logger.error(f"BOLD extraction failed: {e}", exc_info=True)
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/analysis/seed-correlation")
async def analysis_seed_correlation(config: dict):
    """Seed-to-voxel correlation ("F") map on a single 4D fMRI scan.

    Input: { file_path, seed: [i,j,k], threshold?: float }
    Returns the saved correlation-map NIfTI path (readable by the viewer) plus
    summary stats. ``threshold`` suppresses |r| below it in the saved map."""
    from pipelines.voxel_analysis import seed_voxel_correlation

    file_path = config.get("file_path", "")
    seed = config.get("seed")
    threshold = float(config.get("threshold", 0.0) or 0.0)
    if not file_path or not seed or len(seed) != 3:
        raise HTTPException(status_code=400, detail="file_path and seed [i,j,k] required")

    resolved = _path_allowed(file_path)
    out_dir = analysis_dir()
    try:
        result = await asyncio.to_thread(
            seed_voxel_correlation, str(resolved), seed, threshold, out_dir
        )
        _p = {"seed": result["seed"], "threshold": threshold}
        _m = {
            "n_voxels_suprathreshold": result["n_voxels_suprathreshold"],
            "r_peak_excluding_seed": result["r_peak_excluding_seed"],
            "f_peak": result["f_peak"],
            "r_min": result["r_min"],
            "r_max": result["r_max"],
            "n_timepoints": result["n_timepoints"],
        }
        record_data_op(
            kind="seed_correlation",
            label=f"Seed→voxel correlation map (seed {result['seed']}, thr {threshold})",
            params=_p,
            inputs=[str(resolved)],
            outputs=[result["output_path"]],
            metrics=_m,
            why="Voxel-level functional connectivity: how each voxel's BOLD time "
                "series correlates with the chosen seed.",
            outputs_rich=[
                _out.metrics_table(_m, "Seed→voxel correlation"),
                _out.text(
                    f"Correlation map written to {result['output_path']} — open it "
                    "as an overlay in the viewer to see where the seed's network is.",
                    "Saved map",
                ),
            ],
            code=snippet_for("seed_correlation", str(resolved), _p),
        )
        return result
    except (ValueError, IndexError) as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"Seed correlation failed: {e}", exc_info=True)
        raise HTTPException(status_code=400, detail=str(e))


@router.post("/analysis/voxel-timeseries")
async def analysis_voxel_timeseries(config: dict):
    """BOLD time series for one or more voxels (for voxel-vs-voxel / intensity
    charts). Input: { file_path, voxels: [[i,j,k], ...] }."""
    from pipelines.voxel_analysis import voxel_timeseries

    file_path = config.get("file_path", "")
    voxels = config.get("voxels")
    if not file_path or not voxels:
        raise HTTPException(status_code=400, detail="file_path and voxels [[i,j,k],...] required")

    resolved = _path_allowed(file_path)
    try:
        return await asyncio.to_thread(voxel_timeseries, str(resolved), voxels)
    except (ValueError, IndexError) as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"Voxel timeseries failed: {e}", exc_info=True)
        raise HTTPException(status_code=400, detail=str(e))


def _extract_bold(file_path: str, atlas_id: str, timepoint: int | None) -> dict:
    """Extract BOLD values per ROI."""
    import nibabel as nib
    import numpy as np

    img = nib.load(file_path)
    data = img.get_fdata()

    if data.ndim == 3:
        # Structural — treat as single-timepoint activation map
        volume = data
    elif data.ndim == 4:
        if timepoint is not None:
            tp = min(max(0, timepoint), data.shape[3] - 1)
            volume = data[:, :, :, tp]
        else:
            volume = data.mean(axis=3)
    else:
        raise ValueError(f"Expected 3D or 4D data, got {data.ndim}D")

    # Try to use atlas for region extraction (bundled offline AAL — no network)
    try:
        from nilearn.maskers import NiftiLabelsMasker
        from atlas.manager import get_atlas_nifti_path, get_atlas_label_map, ATLAS_CACHE_DIR

        aal_path = get_atlas_nifti_path("aal", ATLAS_CACHE_DIR)
        if not aal_path:
            raise RuntimeError("Bundled AAL atlas unavailable")
        aal_label_map = get_atlas_label_map("aal")
        _name_by_value = {int(l["index"]): str(l["name"]) for l in aal_label_map}
        _present = sorted(
            int(v) for v in np.unique(np.asarray(nib.load(aal_path).dataobj)) if v != 0
        )
        atlas_labels = [_name_by_value.get(v, f"Region_{v}") for v in _present]
        masker = NiftiLabelsMasker(
            labels_img=aal_path,
            standardize=False,
            resampling_target="data",
        )

        # For regional mean values, reshape volume to fake 4D
        if volume.ndim == 3:
            fake_4d = nib.Nifti1Image(volume[:, :, :, np.newaxis], img.affine, img.header)
        else:
            fake_4d = nib.Nifti1Image(volume[:, :, :, np.newaxis], img.affine, img.header)

        region_values = masker.fit_transform(fake_4d).flatten()
        labels = [str(l) for l in atlas_labels]

        # Also extract full timeseries if 4D
        full_ts = None
        if data.ndim == 4:
            full_ts = masker.transform(img)  # (timepoints x regions)

        regions = []
        for i, (val, name) in enumerate(zip(region_values, labels)):
            entry = {
                "index": i,
                "name": name,
                "value": float(val),
            }
            if full_ts is not None:
                entry["timeseries"] = full_ts[:, i].tolist()
            regions.append(entry)

        # Normalize values for coloring (0-1 scale)
        vals = np.array([r["value"] for r in regions])
        vmin, vmax = vals.min(), vals.max()
        vrange = vmax - vmin if vmax > vmin else 1.0
        for r in regions:
            r["normalized"] = float((r["value"] - vmin) / vrange)

        summary = (
            f"Extracted BOLD activation from {len(regions)} regions. "
            f"Value range: {vmin:.2f} to {vmax:.2f}. "
        )
        if data.ndim == 4:
            summary += f"Data has {data.shape[3]} timepoints. "

        return {"regions": regions, "summary": summary}

    except Exception as e:
        logger.warning(f"Atlas-based extraction failed: {e}")
        raise ValueError(
            f"Could not extract BOLD values: {e}. "
            "Make sure nilearn is installed and the file is a valid NIfTI."
        )


# ===== Regions of interest (P3-3) =====

def _roi_output_dir() -> Path:
    d = analysis_dir() / "roi"
    d.mkdir(parents=True, exist_ok=True)
    return d


@router.post("/analysis/roi/define")
async def analysis_define_roi(config: dict):
    """Define one ROI on a scan and save its mask.

    Body (sphere — also what a circle drawn on a slice sends):
      { file_path, source: "sphere", name?, center_ijk?: [i,j,k],
        center_mni?: [x,y,z], radius_mm? }
    Body (atlas parcel):
      { file_path, source: "atlas", atlas_id, label_value, region_name? }

    Returns the mask path plus an honest description of what it covers.
    """
    from pipelines.roi import define_roi, RoiError

    file_path = config.get("file_path", "")
    if not file_path:
        raise HTTPException(status_code=400, detail="file_path required")
    resolved = _path_allowed(file_path)

    source = str(config.get("source") or "sphere")
    atlas_id = str(config.get("atlas_id") or "")
    atlas_path = _resolved_atlas_path(atlas_id) if source == "atlas" else ""
    if source == "atlas" and not atlas_path:
        raise HTTPException(
            status_code=400,
            detail=f"The {atlas_id!r} atlas is not available offline, so an "
                   "atlas ROI cannot be built from it.",
        )

    try:
        roi = await asyncio.to_thread(
            define_roi,
            str(resolved),
            source=source,
            name=str(config.get("name") or ""),
            center_ijk=config.get("center_ijk"),
            center_mni=config.get("center_mni"),
            radius_mm=float(config.get("radius_mm") or 6.0),
            atlas_id=atlas_id,
            atlas_path=atlas_path,
            label_value=config.get("label_value"),
            region_name=str(config.get("region_name") or ""),
            output_dir=_roi_output_dir(),
        )
    except RoiError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"ROI definition failed: {e}", exc_info=True)
        raise HTTPException(status_code=400, detail=str(e))

    _p = {
        "source": roi["source"],
        "name": roi["name"],
        "center_ijk": roi["center_ijk"],
        "center_mni": roi["center_mni"],
        "radius_mm": roi["radius_mm"],
        "atlas_id": roi["atlas_id"],
        "atlas_path": atlas_path,
        "label_value": roi["label_value"],
        "region_name": roi["region_name"],
    }
    record_data_op(
        kind="roi_defined",
        label=f"ROI defined: {roi['name']} ({roi['n_voxels']} voxels)",
        params=_p,
        inputs=[str(resolved)],
        outputs=[roi["mask_path"]],
        metrics={
            "n_voxels": roi["n_voxels"],
            "volume_mm3": roi["volume_mm3"],
            "n_flat_voxels": roi["n_flat_voxels"],
            "timeseries_variance": roi["timeseries_variance"],
        },
        why="A region of interest the user selected, to compare against others.",
        outputs_rich=[
            _out.table("Region of interest", [
                ["name", roi["name"]],
                ["defined by", roi["source"]],
                ["voxels", roi["n_voxels"]],
                ["volume", f"{roi['volume_mm3']:.0f} mm³"],
                ["centre (voxel)", roi["center_ijk"]],
                ["centre (mm)", roi["center_mni"]],
                ["mask", roi["mask_path"]],
            ]),
            _out.text(roi["note"], "What this ROI actually covers"),
        ],
        code=snippet_for("roi_defined", str(resolved), _p),
    )
    return roi


@router.post("/analysis/roi-to-roi")
async def analysis_roi_to_roi(config: dict):
    """Correlate the mean BOLD time series of two or more ROIs.

    Body: { file_path, rois: [{name, mask_path}, ...] }
    """
    from pipelines.roi import roi_to_roi, RoiError

    file_path = config.get("file_path", "")
    rois = config.get("rois") or []
    if not file_path:
        raise HTTPException(status_code=400, detail="file_path required")
    resolved = _path_allowed(file_path)
    for roi in rois:
        if roi.get("mask_path"):
            _path_allowed(str(roi["mask_path"]))

    try:
        result = await asyncio.to_thread(roi_to_roi, str(resolved), list(rois))
    except RoiError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"ROI-to-ROI failed: {e}", exc_info=True)
        raise HTTPException(status_code=400, detail=str(e))

    # A picture of the ROI x ROI matrix, saved like every other analysis plot.
    plots: dict = {}
    task_id = str(uuid.uuid4())
    try:
        from pipelines.plotting import set_plot_context, plot_connectivity_matrix

        set_plot_context(PLOTS_DIR / task_id, task_id)
        plots["roi_to_roi_matrix"] = await asyncio.to_thread(
            plot_connectivity_matrix, result["matrix"], result["names"],
            "roi_to_roi_matrix",
        )
    except Exception as e:  # a missing figure must not fail the analysis
        logger.warning(f"ROI-to-ROI matrix plot failed: {e}")
    result["plots"] = plots
    result["task_id"] = task_id

    _p = {
        "roi_names": result["names"],
        "mask_paths": [str(r.get("mask_path", "")) for r in rois],
    }
    _rich = _out.images_from_plots(plots, PLOTS_DIR)
    _rich.append(_out.table(
        "ROI ↔ ROI correlation",
        [[p["a"], p["b"], f"{p['r']:.3f}"] for p in result["pairs"]],
    ))
    _rich.append(_out.text(
        f"{result['n_timepoints']} timepoints per ROI"
        + (f", TR = {result['tr_s']} s" if result.get("tr_s") else ""),
        "Time series length",
    ))
    for w in result.get("warnings", []):
        _rich.append(_out.text(w, "Warning"))

    record_data_op(
        kind="roi_to_roi",
        label="ROI ↔ ROI correlation: " + " · ".join(result["names"]),
        params=_p,
        inputs=[str(resolved)] + _p["mask_paths"],
        outputs=[],
        metrics={
            "n_rois": len(result["names"]),
            "n_timepoints": result["n_timepoints"],
            **{f"r[{p['a']}↔{p['b']}]": p["r"] for p in result["pairs"]},
        },
        why="How strongly the chosen regions' BOLD signals move together.",
        outputs_rich=_rich,
        code=snippet_for("roi_to_roi", str(resolved), _p),
        status="ok" if not result.get("warnings") else "ok",
    )
    return result


# ===== Region x region connectivity over an atlas (SPEC-VIZ §3) =====

@router.post("/analysis/atlas-connectivity")
async def analysis_atlas_connectivity(config: dict):
    """Correlate every atlas region's BOLD time series with every other one.

    Body: { file_path, atlas_id, threshold?, kind?, split_hemispheres?,
            resampling_target?, confounds_tsv?, edge_threshold? }

    Returns the full matrix, the PNG and CSV it was written to, and -- always --
    how many of the atlas's regions actually survived being lined up with this
    scan. A quietly smaller matrix is a lie; ``n_regions_retained`` and
    ``dropped_regions`` are what stop it being one.
    """
    import numpy as np

    from pipelines.atlas_connectivity import (
        AtlasConnectivityError,
        atlas_connectivity,
        honesty_note,
        plot_matrix_png,
        write_matrix_csv,
    )

    file_path = config.get("file_path", "")
    atlas_id = str(config.get("atlas_id") or "")
    if not file_path:
        raise HTTPException(status_code=400, detail="file_path required")
    if not atlas_id:
        raise HTTPException(status_code=400, detail="atlas_id required")
    resolved = _path_allowed(file_path)

    threshold = config.get("threshold")
    threshold = int(threshold) if threshold is not None else None

    from atlas.manager import ATLAS_REGISTRY, get_atlas_label_map, get_atlas_nifti_path

    if atlas_id not in ATLAS_REGISTRY:
        raise HTTPException(status_code=404, detail=f"Unknown atlas {atlas_id!r}")
    atlas_path = await asyncio.to_thread(get_atlas_nifti_path, atlas_id, None, threshold)
    if not atlas_path:
        raise HTTPException(
            status_code=404,
            detail=f"The {atlas_id!r} atlas is not available offline.",
        )
    atlas_labels = await asyncio.to_thread(get_atlas_label_map, atlas_id)
    if not atlas_labels:
        raise HTTPException(
            status_code=404, detail=f"No labels are bundled for {atlas_id!r}.",
        )

    confounds_tsv = config.get("confounds_tsv") or None
    if confounds_tsv:
        _path_allowed(str(confounds_tsv))

    task_id = str(uuid.uuid4())
    plot_dir = PLOTS_DIR / task_id
    plot_dir.mkdir(parents=True, exist_ok=True)

    try:
        async with _analysis_semaphore:
            result = await asyncio.to_thread(
                atlas_connectivity,
                file_path=str(resolved),
                atlas_path=str(atlas_path),
                atlas_labels=list(atlas_labels),
                atlas_id=atlas_id,
                kind=str(config.get("kind") or "correlation"),
                split_hemispheres=bool(config.get("split_hemispheres", False)),
                resampling_target=str(config.get("resampling_target") or "data"),
                confounds_tsv=str(confounds_tsv) if confounds_tsv else None,
                work_dir=plot_dir,
            )
    except AtlasConnectivityError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error(f"Atlas connectivity failed: {e}", exc_info=True)
        raise HTTPException(status_code=400, detail=str(e))

    matrix = result.pop("_matrix_array")
    atlas_name = (ATLAS_REGISTRY.get(atlas_id) or {}).get("name", atlas_id)
    title = f"{atlas_name} — {result['kind']}"
    png = await asyncio.to_thread(
        plot_matrix_png, matrix, result["labels"],
        plot_dir / "atlas_connectivity.png", title,
    )
    csv_path = await asyncio.to_thread(
        write_matrix_csv, matrix, result["labels"],
        plot_dir / "atlas_connectivity.csv",
    )

    note = honesty_note(result)
    result["task_id"] = task_id
    result["plot_url"] = f"/plots/{task_id}/atlas_connectivity.png"
    result["csv_url"] = f"/plots/{task_id}/atlas_connectivity.csv"
    result["note"] = note
    result["edge_threshold"] = float(config.get("edge_threshold", 0.3) or 0.0)
    result["atlas_name"] = atlas_name
    result["threshold"] = threshold

    _p = {
        "source": "atlas_connectivity",
        "atlas_id": atlas_id,
        "atlas_path": str(atlas_path),
        "kind": result["kind"],
        "split_hemispheres": result["split_hemispheres"],
        "resampling_target": result["resampling_target"],
        "threshold": threshold,
        "confounds_tsv": str(confounds_tsv) if confounds_tsv else None,
        "n_regions_retained": result["n_regions_retained"],
        "n_regions_total": result["n_regions_total"],
    }
    off = matrix[~np.eye(matrix.shape[0], dtype=bool)] if matrix.size else np.zeros(1)
    _rich = [
        _out.image(str(png), f"{atlas_name} {result['kind']} matrix",
                   url=result["plot_url"]),
        _out.table("Region × region connectivity", [
            ["atlas", atlas_name],
            ["measure", result["kind"]],
            ["regions in the atlas", result["n_regions_total"]],
            ["regions in this matrix", result["n_regions_retained"]],
            ["hemispheres split", "yes" if result["split_hemispheres"] else "no"],
            ["timepoints", result["n_timepoints"]],
            ["resampling", result["resampling_target"]],
            ["matrix CSV", str(csv_path)],
        ]),
        _out.text(note, "How much of the atlas survived"),
    ]
    record_data_op(
        kind="connectivity_matrix",
        label=(f"Region × region connectivity: {atlas_name} "
               f"({result['n_regions_retained']} regions, {result['kind']})"),
        params=_p,
        inputs=[str(resolved), str(atlas_path)],
        outputs=[str(png), str(csv_path)],
        metrics={
            "n_regions_total": result["n_regions_total"],
            "n_regions_retained": result["n_regions_retained"],
            "n_dropped_regions": len(result["dropped_regions"]),
            "n_timepoints": result["n_timepoints"],
            "mean_abs_r_offdiag": round(float(np.mean(np.abs(off))), 4),
            "max_abs_r_offdiag": round(float(np.max(np.abs(off))), 4),
        },
        why=("How strongly each atlas region's BOLD signal moves together with "
             "every other region's — the standard functional-connectivity matrix."),
        outputs_rich=_rich,
        code=snippet_for("connectivity_matrix", str(resolved), _p),
    )
    return result


# ===== Seed-based connectivity map with statistics (wizard hand-off) =====

@router.get("/analysis/seed-presets")
async def analysis_seed_presets():
    from pipelines.seed_map import SEED_PRESETS

    return {"presets": SEED_PRESETS}


@router.post("/analysis/seed-map")
async def analysis_seed_map(config: dict):
    """Seed → voxel map: r, Fisher z and z-statistic maps + figures + notebook entry.

    Input: {file_path, seed_mni?: [x,y,z] | preset?: id | seed_ijk?: [i,j,k] |
            seed_mask?: path, radius_mm?: 6, r_threshold?: 0.3, mask_path?}
    """
    import uuid as _uuid

    from pipelines.seed_map import SEED_PRESETS, render_seed_figures, seed_map

    file_path = str(config.get("file_path") or "")
    if not file_path:
        raise HTTPException(status_code=400, detail="file_path is required")
    resolved = _path_allowed(file_path)
    preset = config.get("preset")
    seed_mni = config.get("seed_mni")
    label = str(config.get("label") or "")
    if preset:
        if preset not in SEED_PRESETS:
            raise HTTPException(status_code=400, detail=f"Unknown seed preset '{preset}'")
        seed_mni = SEED_PRESETS[preset]["mni"]
        label = label or preset
    if config.get("seed_mask"):
        _path_allowed(config["seed_mask"])
    radius = float(config.get("radius_mm", 6.0) or 6.0)
    r_thr = float(config.get("r_threshold", 0.3) or 0.3)
    task_id = "seedmap-" + _uuid.uuid4().hex[:8]
    out_dir = analysis_dir() / task_id
    try:
        result = await asyncio.to_thread(
            seed_map, str(resolved), seed_mni=seed_mni, seed_ijk=config.get("seed_ijk"),
            seed_mask=config.get("seed_mask"), radius_mm=radius,
            mask_path=config.get("mask_path"), output_dir=out_dir, r_threshold=r_thr,
            label=label or "seed")
        figs = await asyncio.to_thread(render_seed_figures, result, PLOTS_DIR / task_id,
                                       label or result["seed"]["description"])
    except ValueError as e:
        raise HTTPException(status_code=400, detail=str(e))
    except Exception as e:
        logger.error("Seed map failed: %s", e, exc_info=True)
        raise HTTPException(status_code=500, detail=str(e))
    result["figures"] = [{**f, "url": f"/plots/{task_id}/{Path(f['path']).name}"} for f in figs]
    st = result["stats"]
    params = {"seed": result["seed"], "preset": preset, "radius_mm": radius,
              "r_threshold": r_thr, "n_eff_method": "Bartlett (1946) / xDF-style"}
    rich = [_out.image(f["path"], caption=f["caption"], url=f["url"]) for f in result["figures"]]
    rich.append(_out.table("Seed map — what can be tracked here", [
        ["Seed", result["seed"]["description"], f"{result['n_seed_voxels']} voxels"],
        ["Volumes / effective samples", f"{st['n_volumes']} / {st['n_eff']}",
         "autocorrelation lowers the independent samples"],
        ["Peak r (outside the seed)", f"{st['r_peak']}", f"at MNI {st['peak_mni']}"],
        ["Voxels with |r| ≥ " + str(r_thr), str(st["n_abs_r_ge_thr"]), "display threshold"],
        ["Voxels p < 0.001 (uncorrected)", str(st["n_p001"]), f"|z| ≥ {st['z_p001']}, r ≈ {st['r_equiv_p001']}"],
        ["Voxels FDR q < 0.05", str(st["n_fdr05"]),
         f"|z| ≥ {st['z_fdr05']}, r ≈ {st['r_equiv_fdr05']}" if st["z_fdr05"] else "none survive"],
    ], columns=["Measure", "Value", "Meaning"]))
    rich.append(_out.text(
        "The map is descriptive: it shows which signals resemble the seed in this run. "
        "It inherits every preprocessing and denoising choice above it, and it cannot be "
        "read without its threshold.", "How to read this map"))
    code = (
        "import numpy as np, nibabel as nib\n"
        "from nilearn.maskers import NiftiSpheresMasker, NiftiMasker\n"
        f"img = nib.load({str(resolved)!r})\n"
        f"seed = NiftiSpheresMasker([{tuple(result['seed']['centre_mni'] or [])!r}], "
        f"radius={radius!r}).fit_transform(img)[:, 0]\n"
        "brain = NiftiMasker().fit(img)\n"
        "Y = brain.transform(img)\n"
        "Yc, s = Y - Y.mean(0), seed - seed.mean()\n"
        "r = (s @ Yc) / (np.linalg.norm(s) * np.linalg.norm(Yc, axis=0))\n"
        f"n_eff = {st['n_eff']}  # Bartlett-corrected effective samples\n"
        "zstat = np.arctanh(r) * np.sqrt(n_eff - 3)\n"
        "brain.inverse_transform(zstat).to_filename('seed_zstat.nii.gz')\n"
        "from nilearn import plotting\n"
        f"plotting.plot_stat_map(brain.inverse_transform(r), threshold={r_thr!r})\n"
    )
    record_data_op(
        kind="seed_map",
        label=f"Seed map · {label or result['seed']['description']}",
        params=params, inputs=[str(resolved)], outputs=list(result["maps"].values()),
        metrics=st,
        why="Seed-based functional connectivity: which voxels rise and fall with the seed.",
        outputs_rich=rich, code=code,
    )
    result.pop("affine", None)
    return result
