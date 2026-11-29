"""
Rich outputs: the REAL result of a recorded operation (TASKS P3-1).

A recorded ``Action`` used to carry only what was asked for (params) and where
the bytes went (outputs). That is enough to regenerate a *script*, but it is
not enough to render a notebook that "prints its outputs step by step" — the
reader could not see the carpet plot, the FD trace or the measured tSNR
without re-running everything.

``outputs_rich`` closes that gap. It is a small, JSON-safe list of display
records:

    {"type": "image", "path": "/abs/plot.png", "url": "/plots/<task>/x.png",
     "caption": "..."}
    {"type": "text",  "title": "...", "body": "..."}
    {"type": "table", "title": "...", "rows": [["tSNR", "40.3"], ...]}

Design rules (CLAUDE.md §2.5, educational honesty):

* Only *paths* are stored, never base64. The session JSON stays small and the
  bytes are read at render time from the file the app actually wrote.
* If a referenced file has since disappeared, the notebook says so in plain
  words. It never silently drops the output and never substitutes a placeholder
  image, because either would make the notebook claim a result it cannot show.
"""
from __future__ import annotations

import base64
import mimetypes
from pathlib import Path
from typing import Any, Iterable

__all__ = [
    "image",
    "text",
    "table",
    "metrics_table",
    "images_from_plots",
    "to_nbformat_outputs",
    "to_markdown_block",
]


# ---------------------------------------------------------------------------
# Builders — used at record time
# ---------------------------------------------------------------------------

def image(path: str | Path, caption: str = "", url: str | None = None) -> dict:
    """One PNG/JPEG the operation produced.

    ``url`` is the path the running app serves it under (``/plots/<task>/x.png``)
    so the in-app feed can show the very same file the exported notebook embeds.
    """
    p = str(path)
    if url is None and "/plots/" in p.replace("\\", "/"):
        tail = p.replace("\\", "/").split("/plots/", 1)[1]
        url = f"/plots/{tail}"
    return {"type": "image", "path": p, "url": url or "", "caption": str(caption)}


def text(body: str, title: str = "") -> dict:
    """A printed line/paragraph — what the operation would have written to stdout."""
    return {"type": "text", "title": str(title), "body": str(body)}


def table(title: str, rows: Iterable[Iterable[Any]], columns: Iterable[str] | None = None) -> dict:
    """A two-column (or wider) table of measured values; ``columns`` names the header."""
    rec = {
        "type": "table",
        "title": str(title),
        "rows": [[_scalar(c) for c in row] for row in rows],
    }
    if columns:
        rec["columns"] = [str(c) for c in columns]
    return rec


def metrics_table(metrics: dict | None, title: str = "Measured") -> dict | None:
    """A table built from a metrics dict; ``None`` when there is nothing to show."""
    if not metrics:
        return None
    rows: list[list[str]] = []
    for k, v in metrics.items():
        if isinstance(v, dict):
            for sub_k, sub_v in v.items():
                rows.append([f"{k}.{sub_k}", _scalar(sub_v)])
        else:
            rows.append([str(k), _scalar(v)])
    return table(title, rows) if rows else None


def images_from_plots(plots: dict | None, plots_root: str | Path | None = None) -> list[dict]:
    """Turn a ``{name: "/plots/<task>/<name>.png"}`` map into image records.

    ``plots_root`` is the directory the URLs are served from; when given, the
    absolute on-disk path is resolved so the exported notebook can embed the
    real bytes. Entries that are already ``data:`` URIs are kept as-is.
    """
    out: list[dict] = []
    for name, url in (plots or {}).items():
        caption = str(name).replace("_", " ").strip().capitalize()
        if isinstance(url, str) and url.startswith("data:"):
            out.append({"type": "image", "path": "", "url": url, "caption": caption})
            continue
        if not isinstance(url, str) or not url:
            continue
        path = ""
        if plots_root is not None and url.startswith("/plots/"):
            # /plots/<task_id>/<file>.png  ->  <PLOTS_DIR>/<task_id>/<file>.png
            path = str(Path(plots_root) / url[len("/plots/"):])
        out.append({"type": "image", "path": path, "url": url, "caption": caption})
    return out


def _scalar(v: Any) -> str:
    if isinstance(v, float):
        return f"{v:.6g}"
    if isinstance(v, (list, tuple)):
        return ", ".join(_scalar(x) for x in v)
    return str(v)


# ---------------------------------------------------------------------------
# Renderers — used by codegen
# ---------------------------------------------------------------------------

def _read_image_b64(path: str) -> tuple[str, str] | None:
    """(mime, base64) for an existing image file, else None."""
    try:
        p = Path(path)
        if not p.is_file():
            return None
        mime = mimetypes.guess_type(p.name)[0] or "image/png"
        if not mime.startswith("image/"):
            return None
        return mime, base64.b64encode(p.read_bytes()).decode("ascii")
    except Exception:
        return None


def _stream(body: str) -> dict:
    return {"output_type": "stream", "name": "stdout",
            "text": body if body.endswith("\n") else body + "\n"}


def _markdown_table(rec: dict) -> str:
    rows = rec.get("rows") or []
    if not rows:
        return ""
    width = max(len(r) for r in rows)
    cols = [str(c) for c in (rec.get("columns") or [])]
    head = (cols + [""] * (width - len(cols)))[:width] if cols else (
        ["Measure", "Value"][:width] + [f"col{i}" for i in range(2, width)])
    lines = ["| " + " | ".join(head) + " |",
             "|" + "|".join(["---"] * width) + "|"]
    for r in rows:
        cells = [str(c) for c in r] + [""] * (width - len(r))
        lines.append("| " + " | ".join(cells) + " |")
    title = rec.get("title") or ""
    return (f"**{title}**\n\n" if title else "") + "\n".join(lines)


def to_nbformat_outputs(outputs_rich: list | None) -> list[dict]:
    """Render display records as real nbformat v4 cell outputs.

    Images become ``display_data`` with inline base64; tables become
    ``display_data`` with a Markdown representation (Jupyter renders it, and a
    plain-text fallback is always attached); text becomes a stdout stream.
    A missing image file is reported as text, never faked.
    """
    out: list[dict] = []
    for rec in outputs_rich or []:
        kind = (rec or {}).get("type")
        if kind == "image":
            url = str(rec.get("url") or "")
            path = str(rec.get("path") or "")
            caption = str(rec.get("caption") or "")
            if url.startswith("data:image/"):
                try:
                    header, b64 = url.split(",", 1)
                    mime = header[5:].split(";", 1)[0]
                    out.append({"output_type": "display_data",
                                "data": {mime: b64, "text/plain": [caption or "<figure>"]},
                                "metadata": {}})
                    continue
                except Exception:
                    pass
            loaded = _read_image_b64(path) if path else None
            if loaded is None:
                out.append(_stream(
                    f"[figure unavailable] {caption or path or url} — the file this "
                    "session recorded is no longer on disk, so it cannot be embedded."
                ))
                continue
            mime, b64 = loaded
            out.append({"output_type": "display_data",
                        "data": {mime: b64, "text/plain": [caption or "<figure>"]},
                        "metadata": {}})
        elif kind == "table":
            md = _markdown_table(rec)
            if md:
                out.append({"output_type": "display_data",
                            "data": {"text/markdown": _lines(md),
                                     "text/plain": _lines(md)},
                            "metadata": {}})
        elif kind == "text":
            title = str(rec.get("title") or "")
            body = str(rec.get("body") or "")
            out.append(_stream(f"{title}\n{body}" if title else body))
    return out


def to_markdown_block(outputs_rich: list | None) -> str:
    """Render display records as Markdown for the lab-notebook log."""
    parts: list[str] = []
    for rec in outputs_rich or []:
        kind = (rec or {}).get("type")
        if kind == "image":
            src = rec.get("path") or rec.get("url") or ""
            caption = rec.get("caption") or "figure"
            parts.append(f"![{caption}]({src})")
            parts.append("")
        elif kind == "table":
            md = _markdown_table(rec)
            if md:
                parts.append(md)
                parts.append("")
        elif kind == "text":
            title = rec.get("title") or ""
            body = rec.get("body") or ""
            parts.append(f"**{title}** {body}".strip())
            parts.append("")
    return "\n".join(parts).strip()


def _lines(text_block: str) -> list[str]:
    lines = text_block.splitlines(keepends=True)
    return lines if lines else [""]
