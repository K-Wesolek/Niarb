"""Export routes. The report generators themselves live in api/export.py.
"""
from __future__ import annotations

import asyncio

from fastapi import APIRouter, HTTPException
from fastapi.responses import FileResponse

from reproducibility import outputs as _out
from reproducibility.snippets import snippet_for
from api.core import (
    tasks,
    EXPORT_DIR,
    record_data_op,
)

router = APIRouter()

# ===== Export =====

@router.post("/export/report")
async def export_report(config: dict):
    """Generate export file."""
    from api.export import generate_export

    try:
        result = await asyncio.to_thread(
            generate_export,
            config,
            tasks,
            EXPORT_DIR,
        )
        _fname = result.get("filename", "") if isinstance(result, dict) else ""
        _p = {"format": config.get("format", "csv"),
              "output_path": str(EXPORT_DIR / _fname) if _fname else ""}
        record_data_op(
            kind="export",
            label=f"Exported {config.get('format', 'csv')} report",
            params=_p,
            inputs=[],
            outputs=[_fname] if _fname else [],
            why="Generated a shareable report of the analysis results.",
            outputs_rich=[_out.table("Report written", [
                ["format", config.get("format", "csv")],
                ["file", _fname or "(none)"],
            ])],
            code=snippet_for("export", "", _p),
        )
        return result
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))


@router.get("/export/download/{filename}")
async def download_export(filename: str):
    """Download exported file."""
    # Validate path to prevent traversal
    filepath = (EXPORT_DIR / filename).resolve()
    if not str(filepath).startswith(str(EXPORT_DIR.resolve())):
        raise HTTPException(status_code=403, detail="Access denied")
    if not filepath.exists():
        raise HTTPException(status_code=404, detail="File not found")
    return FileResponse(filepath, filename=filepath.name)
