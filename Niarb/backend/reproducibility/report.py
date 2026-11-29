"""
The results report: one self-contained HTML file per project.

Everything a reader needs is inside the file — figures are embedded as base64,
the stylesheet is inline, nothing is fetched — so it can be e-mailed, opened
offline years later, or printed to PDF from any browser. It is assembled only
from what was recorded (the session and the pipeline manifest), the same
rule the notebook follows (CLAUDE.md §2.3).
"""
from __future__ import annotations

import html
import json
import keyword
import re
from datetime import datetime
from pathlib import Path

from .outputs import _read_image_b64
from .session import Session

__all__ = ["to_html", "highlight_python"]

_KW = set(keyword.kwlist) | {"True", "False", "None"}
_TOKEN = re.compile(
    r"(?P<comment>#[^\n]*)"
    r"|(?P<string>'''[\s\S]*?'''|\"\"\"[\s\S]*?\"\"\"|'(?:\\.|[^'\\\n])*'|\"(?:\\.|[^\"\\\n])*\")"
    r"|(?P<number>\b\d+(?:\.\d+)?(?:e[-+]?\d+)?\b)"
    r"|(?P<name>\b[A-Za-z_][A-Za-z0-9_]*\b)"
)


def highlight_python(src: str) -> str:
    """Minimal, dependency-free Python highlighting (HTML-escaped)."""
    out, pos = [], 0
    for m in _TOKEN.finditer(src):
        out.append(html.escape(src[pos:m.start()]))
        kind, text = m.lastgroup, m.group(0)
        if kind == "name":
            if text in _KW:
                out.append(f'<span class="k">{html.escape(text)}</span>')
            elif src[m.end():m.end() + 1] == "(":
                out.append(f'<span class="f">{html.escape(text)}</span>')
            else:
                out.append(html.escape(text))
        else:
            cls = {"comment": "c", "string": "s", "number": "n"}[kind]
            out.append(f'<span class="{cls}">{html.escape(text)}</span>')
        pos = m.end()
    out.append(html.escape(src[pos:]))
    return "".join(out)


_CSS = """
:root{--ink:#14181f;--muted:#5d6773;--line:#dde2e8;--soft:#f4f6f8;--accent:#0f8a7e;
--pos:#1f8a4c;--warn:#b7791f;--neg:#c0392b}
*{box-sizing:border-box}body{margin:0;background:#fff;color:var(--ink);
font:15px/1.55 -apple-system,"Segoe UI",Roboto,"Helvetica Neue",Arial,sans-serif}
main{max-width:960px;margin:0 auto;padding:40px 24px 80px}
h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;margin:36px 0 10px;padding-bottom:6px;
border-bottom:1px solid var(--line)}h3{font-size:15px;margin:0}
.muted{color:var(--muted)}.small{font-size:13px}
table{border-collapse:collapse;width:100%;font-size:13px;margin:8px 0}
th,td{text-align:left;padding:5px 8px;border-bottom:1px solid var(--line);vertical-align:top}
th{color:var(--muted);font-weight:600}
.card{border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:12px 0;
page-break-inside:avoid}
.card header{display:flex;justify-content:space-between;gap:12px;align-items:baseline}
.pill{display:inline-block;border-radius:999px;padding:1px 9px;font-size:12px;font-weight:600}
.pass{background:#e4f4ea;color:var(--pos)}.warn{background:#fbf1de;color:var(--warn)}
.fail{background:#f9e3e0;color:var(--neg)}.none,.review{background:var(--soft);color:var(--muted)}
.skipped{background:var(--soft);color:var(--muted)}
figure{margin:10px 0}figure img{max-width:100%;border-radius:6px;border:1px solid var(--line);
background:#0b0d12}figcaption{font-size:12px;color:var(--muted);margin-top:4px}
pre{background:#f7f8fa;border:1px solid var(--line);border-radius:8px;padding:10px 12px;
overflow-x:auto;font:12px/1.5 "JetBrains Mono",Menlo,Consolas,monospace;white-space:pre}
.k{color:#7c3aed}.s{color:#0f766e}.c{color:#6b7280;font-style:italic}.n{color:#b45309}
.f{color:#1d4ed8}
details summary{cursor:pointer;color:var(--accent);font-size:13px;margin-top:6px}
.methods{background:var(--soft);border-radius:10px;padding:14px 16px}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(180px,1fr));gap:8px}
.tile{border:1px solid var(--line);border-radius:8px;padding:8px 10px}
.tile b{display:block;font-size:17px}
@media print{main{padding:0}.card{break-inside:avoid}details{display:block}
details>*{display:block}}
"""


def _esc(v) -> str:
    return html.escape(str(v))


def _rich(rec: dict) -> str:
    t = rec.get("type")
    if t == "table":
        cols = rec.get("columns")
        head = ("<tr>" + "".join(f"<th>{_esc(c)}</th>" for c in cols) + "</tr>") if cols else ""
        rows = "".join("<tr>" + "".join(f"<td>{_esc(c)}</td>" for c in row) + "</tr>"
                       for row in rec.get("rows", []))
        title = f"<div class='small muted'>{_esc(rec.get('title', ''))}</div>" if rec.get("title") else ""
        return f"{title}<table>{head}{rows}</table>"
    if t == "text":
        title = f"<b>{_esc(rec['title'])}.</b> " if rec.get("title") else ""
        return f"<p class='small'>{title}{_esc(rec.get('body', ''))}</p>"
    if t == "image":
        got = _read_image_b64(rec.get("path", ""))
        cap = _esc(rec.get("caption", ""))
        if not got:
            return f"<p class='small muted'>Figure no longer on disk: {_esc(rec.get('path', ''))}</p>"
        mime, b64 = got
        return f"<figure><img alt='{cap}' src='data:{mime};base64,{b64}'><figcaption>{cap}</figcaption></figure>"
    return ""


def _manifest(home: str | None) -> dict | None:
    if not home:
        return None
    f = Path(home) / "niarb_pipeline.json"
    try:
        return json.loads(f.read_text()) if f.exists() else None
    except Exception:
        return None


def _pipeline_section(m: dict) -> str:
    from workflow.graph import STEPS
    from workflow.methods import methods_text

    rows = []
    for st in STEPS:
        r = (m.get("steps") or {}).get(st["id"])
        if not r:
            continue
        status = r.get("status", "")
        verdict = r.get("verdict", "none") if status == "done" else status
        main = next((o for o in r.get("outputs", []) if o.get("kind") == "main"), None)
        rows.append(
            f"<tr><td>{st['id'].upper()}</td><td>{_esc(st['title'])}</td>"
            f"<td><span class='pill {_esc(verdict)}'>{_esc(verdict)}</span></td>"
            f"<td>{_esc(r.get('duration_s', '')) + ' s' if r.get('duration_s') else ''}</td>"
            f"<td class='small'>{_esc(Path(main['path']).name) if main else _esc((r.get('skip') or {}).get('text', ''))}</td></tr>")
    table = ("<table><tr><th>Step</th><th></th><th>Quality</th><th>Time</th><th>Output</th></tr>"
             + "".join(rows) + "</table>") if rows else "<p class='muted'>No step has run yet.</p>"
    sw = m.get("software") or {}
    soft = "".join(f"<tr><td>{_esc(k)}</td><td>{_esc(v)}</td></tr>" for k, v in sw.items())
    originals = "".join(
        f"<tr><td>{_esc(k)}</td><td>{_esc(v.get('path'))}</td><td class='small'>{_esc(str(v.get('sha256'))[:16])}…</td></tr>"
        for k, v in (m.get("originals") or {}).items())
    return (f"<h2>Pipeline</h2>{table}"
            f"<h2>Methods</h2><p class='methods'>{_esc(methods_text(m))}</p>"
            f"<h2>Original files</h2><table><tr><th>Role</th><th>Path</th><th>SHA-256</th></tr>{originals}</table>"
            f"<h2>Software</h2><table>{soft}</table>")


def to_html(session: Session, sections: set[str] | None = None) -> str:
    """Render the whole project as one HTML document.

    ``sections`` (default: all) picks from ``pipeline``, ``record``, ``code``.
    """
    sections = sections or {"pipeline", "record", "code"}
    m = _manifest(session.home)
    title = Path(session.home).name if session.home else "Niarb session"
    when = datetime.now().strftime("%Y-%m-%d %H:%M")
    body = [f"<h1>{_esc(title)}</h1>",
            f"<p class='muted small'>Niarb results report · written {when}"
            + (f" · project folder {_esc(session.home)}" if session.home else "") + "</p>"]
    if m and "pipeline" in sections:
        body.append(_pipeline_section(m))
    if "record" in sections:
        body.append("<h2>Record of every step</h2>")
        data_ops = [a for a in session.actions if a.category == "data_op"]
        if not data_ops:
            body.append("<p class='muted'>Nothing has been recorded yet.</p>")
        for a in data_ops:
            ts = a.timestamp[:19].replace("T", " ")
            parts = [f"<div class='card'><header><h3>{a.ordinal}. {_esc(a.label)}</h3>"
                     f"<span class='small muted'>{_esc(ts)}</span></header>"]
            if a.why:
                parts.append(f"<p class='small muted'>{_esc(a.why)}</p>")
            for rec in a.outputs_rich or []:
                parts.append(_rich(rec))
            if "code" in sections and a.code:
                parts.append("<details><summary>Code that reproduces this step</summary>"
                             f"<pre>{highlight_python(a.code)}</pre></details>")
            parts.append("</div>")
            body.append("".join(parts))
        if session.removed_actions:
            body.append(f"<p class='small muted'>{len(session.removed_actions)} block(s) were "
                        "hidden from this report by the user; they remain in the session "
                        "file.</p>")
    return ("<!doctype html><html lang='en'><head><meta charset='utf-8'>"
            "<meta name='viewport' content='width=device-width,initial-scale=1'>"
            f"<title>{_esc(title)} — Niarb report</title><style>{_CSS}</style></head>"
            f"<body><main>{''.join(body)}</main></body></html>")
