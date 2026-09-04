"""
Export functionality: PDF reports, HTML viewers, CSV data, NIfTI files
"""
import json
import logging
from pathlib import Path
from datetime import datetime

logger = logging.getLogger("neurovis.export")


def generate_export(config: dict, tasks: dict, export_dir: Path) -> dict:
    """Generate an export file based on configuration."""
    fmt = config.get("format", "csv")
    analysis_ids = config.get("analysis_ids", [])

    # Gather results
    results = []
    for aid in analysis_ids:
        task = tasks.get(aid)
        if task and task.get("results"):
            results.append(task["results"])

    if not results:
        raise ValueError("No analysis results to export")

    timestamp = datetime.now().strftime("%Y%m%d_%H%M%S")

    if fmt == "pdf":
        return _generate_pdf(results, config, export_dir, timestamp)
    elif fmt == "html":
        return _generate_html(results, config, export_dir, timestamp)
    elif fmt == "csv":
        return _generate_csv(results, config, export_dir, timestamp)
    elif fmt == "nifti":
        return _generate_nifti(results, config, export_dir, timestamp)
    else:
        raise ValueError(f"Unknown export format: {fmt}")


def _generate_pdf(results: list, config: dict, export_dir: Path, timestamp: str) -> dict:
    """Generate PDF report with plots embedded as images."""
    try:
        from reportlab.lib.pagesizes import A4
        from reportlab.lib import colors
        from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, Table, TableStyle, Image
        from reportlab.lib.styles import getSampleStyleSheet

        filename = f"niarb_report_{timestamp}.pdf"
        filepath = export_dir / filename

        doc = SimpleDocTemplate(str(filepath), pagesize=A4)
        styles = getSampleStyleSheet()
        story = []

        # Title
        story.append(Paragraph("Niarb Analysis Report", styles["Title"]))
        story.append(Paragraph(f"Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}", styles["Normal"]))
        story.append(Spacer(1, 20))

        for i, result in enumerate(results):
            story.append(Paragraph(f"Analysis {i + 1}", styles["Heading2"]))

            # Summary
            if config.get("include_summary") and result.get("summary"):
                story.append(Paragraph("Summary", styles["Heading3"]))
                story.append(Paragraph(result["summary"], styles["Normal"]))
                story.append(Spacer(1, 10))

            # Metrics
            if config.get("include_statistics") and result.get("metrics"):
                story.append(Paragraph("Performance Metrics", styles["Heading3"]))
                metrics = result["metrics"]
                data = [["Metric", "Value"]]
                for key, value in metrics.items():
                    if isinstance(value, float):
                        data.append([key, f"{value:.4f}"])
                    else:
                        data.append([key, str(value)])

                table = Table(data, colWidths=[200, 150])
                table.setStyle(TableStyle([
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#6366f1")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("GRID", (0, 0), (-1, -1), 1, colors.grey),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ]))
                story.append(table)
                story.append(Spacer(1, 10))

            # Embed plot images from the analysis result
            if config.get("include_statistics") and result.get("plots"):
                from pipelines.plotting import _plot_dir, PLOTS_DIR

                plots = result["plots"]
                for plot_name, plot_path in plots.items():
                    # plot_path is either a URL like "/plots/{task_id}/{name}.png"
                    # or a base64 data URI
                    if plot_path.startswith("data:image/png;base64,"):
                        # Base64 — save to temp file first
                        import base64, io
                        b64_data = plot_path.split(",", 1)[1]
                        img_data = base64.b64decode(b64_data)
                        img_path = export_dir / f"{plot_name}_{timestamp}.png"
                        img_path.write_bytes(img_data)
                        img = Image(str(img_path), width=450, height=320)
                        story.append(Spacer(1, 8))
                        story.append(img)
                        story.append(Spacer(1, 8))
                    elif plot_path.startswith("/plots/"):
                        # Server path — resolve to actual file
                        parts = plot_path.strip("/").split("/")
                        if len(parts) >= 3:
                            task_id = parts[1]
                            plot_filename = parts[2]
                            img_path = PLOTS_DIR / task_id / plot_filename
                            if img_path.exists():
                                img = Image(str(img_path), width=450, height=320)
                                story.append(Spacer(1, 8))
                                story.append(img)
                                story.append(Spacer(1, 8))

            # Significant regions
            if result.get("significantRegions"):
                story.append(Paragraph("Significant Brain Regions", styles["Heading3"]))
                data = [["Region", "Effect Size", "p-value", "Direction"]]
                for region in result["significantRegions"][:10]:
                    data.append([
                        region.get("regionName", ""),
                        f"{region.get('effectSize', 0)*100:.1f}%",
                        f"{region.get('pValue', 0):.4f}",
                        region.get("direction", ""),
                    ])
                table = Table(data, colWidths=[150, 80, 80, 80])
                table.setStyle(TableStyle([
                    ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#6366f1")),
                    ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                    ("GRID", (0, 0), (-1, -1), 1, colors.grey),
                    ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"),
                ]))
                story.append(table)
                story.append(Spacer(1, 20))

        doc.build(story)

        return {
            "download_url": f"/export/download/{filename}",
            "filename": filename,
        }

    except ImportError:
        # Fallback: generate text report
        filename = f"niarb_report_{timestamp}.txt"
        filepath = export_dir / filename

        with open(filepath, "w") as f:
            f.write("Niarb Analysis Report\n")
            f.write(f"Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}\n")
            f.write("=" * 60 + "\n\n")

            for i, result in enumerate(results):
                f.write(f"Analysis {i + 1}\n")
                f.write("-" * 40 + "\n")
                if result.get("summary"):
                    f.write(f"Summary: {result['summary']}\n\n")
                if result.get("metrics"):
                    f.write("Metrics:\n")
                    for k, v in result["metrics"].items():
                        f.write(f"  {k}: {v}\n")
                f.write("\n")

        return {
            "download_url": f"/export/download/{filename}",
            "filename": filename,
        }


def _generate_html(results: list, config: dict, export_dir: Path, timestamp: str) -> dict:
    """Generate interactive HTML viewer."""
    filename = f"niarb_viewer_{timestamp}.html"
    filepath = export_dir / filename

    # Build HTML with embedded results data
    results_json = json.dumps(results, indent=2)

    html = f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>Niarb Analysis Results</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; margin: 0; padding: 20px; background: #f8fafc; color: #1e293b; }}
  .container {{ max-width: 1200px; margin: 0 auto; }}
  h1 {{ color: #6366f1; }}
  .card {{ background: white; border-radius: 12px; padding: 24px; margin: 16px 0; box-shadow: 0 1px 3px rgba(0,0,0,0.1); }}
  .metric {{ display: inline-block; text-align: center; padding: 16px; margin: 8px; background: #f1f5f9; border-radius: 8px; min-width: 120px; }}
  .metric .value {{ font-size: 24px; font-weight: bold; color: #6366f1; }}
  .metric .label {{ font-size: 12px; color: #64748b; margin-top: 4px; }}
  .region {{ display: flex; align-items: center; padding: 12px; margin: 4px 0; background: #f8fafc; border-radius: 8px; }}
  .region .dot {{ width: 12px; height: 12px; border-radius: 50%; margin-right: 12px; }}
  .region .dot.increase {{ background: #ef4444; }}
  .region .dot.decrease {{ background: #3b82f6; }}
  .summary {{ background: #eef2ff; padding: 16px; border-radius: 8px; color: #4338ca; }}
  table {{ width: 100%; border-collapse: collapse; }}
  th, td {{ padding: 8px 12px; text-align: left; border-bottom: 1px solid #e2e8f0; }}
  th {{ background: #6366f1; color: white; }}
</style>
</head>
<body>
<div class="container">
  <h1>Niarb Analysis Results</h1>
  <p style="color: #64748b;">Generated: {datetime.now().strftime('%Y-%m-%d %H:%M')}</p>
  <div id="results"></div>
</div>
<script>
const results = {results_json};
const container = document.getElementById('results');

results.forEach((result, i) => {{
  let html = `<div class="card"><h2>Analysis ${{i + 1}}</h2>`;

  if (result.summary) {{
    html += `<div class="summary">${{result.summary}}</div>`;
  }}

  if (result.metrics) {{
    html += '<div style="margin: 16px 0;">';
    Object.entries(result.metrics).forEach(([key, value]) => {{
      const display = typeof value === 'number' ? (value < 1 ? (value * 100).toFixed(1) + '%' : value.toFixed(3)) : value;
      html += `<div class="metric"><div class="value">${{display}}</div><div class="label">${{key}}</div></div>`;
    }});
    html += '</div>';
  }}

  if (result.significantRegions && result.significantRegions.length > 0) {{
    html += '<h3>Significant Brain Regions</h3>';
    result.significantRegions.forEach(region => {{
      html += `<div class="region">
        <div class="dot ${{region.direction}}"></div>
        <div style="flex:1">
          <strong>${{region.regionName}}</strong>
          <div style="font-size:12px;color:#64748b">${{region.description}}</div>
        </div>
        <div style="text-align:right">
          <div style="color:${{region.direction === 'increase' ? '#ef4444' : '#3b82f6'}}; font-weight:bold">
            ${{region.direction === 'increase' ? '+' : ''}}${{(region.effectSize * 100).toFixed(1)}}%
          </div>
          <div style="font-size:12px;color:#94a3b8">p = ${{region.pValue.toFixed(4)}}</div>
        </div>
      </div>`;
    }});
  }}

  html += '</div>';
  container.innerHTML += html;
}});
</script>
</body>
</html>"""

    with open(filepath, "w") as f:
        f.write(html)

    return {
        "download_url": f"/export/download/{filename}",
        "filename": filename,
    }


def _generate_csv(results: list, config: dict, export_dir: Path, timestamp: str) -> dict:
    """Generate CSV data export."""
    import csv

    filename = f"niarb_data_{timestamp}.csv"
    filepath = export_dir / filename

    with open(filepath, "w", newline="") as f:
        writer = csv.writer(f)

        for i, result in enumerate(results):
            writer.writerow([f"# Analysis {i + 1}"])

            # Metrics
            if result.get("metrics"):
                writer.writerow(["Metric", "Value"])
                for key, value in result["metrics"].items():
                    writer.writerow([key, value])
                writer.writerow([])

            # Significant regions
            if result.get("significantRegions"):
                writer.writerow(["Region ID", "Region Name", "Effect Size", "p-Value", "Direction", "Description"])
                for region in result["significantRegions"]:
                    writer.writerow([
                        region.get("regionId", ""),
                        region.get("regionName", ""),
                        region.get("effectSize", ""),
                        region.get("pValue", ""),
                        region.get("direction", ""),
                        region.get("description", ""),
                    ])
                writer.writerow([])

            # Feature importance
            if result.get("featureImportance"):
                writer.writerow(["Feature", "Importance"])
                for feat in result["featureImportance"]:
                    writer.writerow([feat.get("region", ""), feat.get("importance", "")])
                writer.writerow([])

    return {
        "download_url": f"/export/download/{filename}",
        "filename": filename,
    }


def _generate_nifti(results: list, config: dict, export_dir: Path, timestamp: str) -> dict:
    """Export results as NIfTI files (placeholder)."""
    filename = f"niarb_results_{timestamp}.json"
    filepath = export_dir / filename

    with open(filepath, "w") as f:
        json.dump({"results": results, "note": "NIfTI export requires activation map data"}, f, indent=2)

    return {
        "download_url": f"/export/download/{filename}",
        "filename": filename,
    }
