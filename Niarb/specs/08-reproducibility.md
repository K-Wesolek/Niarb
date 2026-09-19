# 08 · Reproducibility layer

`backend/reproducibility/` — `session.py` (353), `recorder.py` (102), `outputs.py` (233),
`snippets.py` (548), `codegen.py` (796 LOC).

**Claim this layer supports:** every operation that touched data during a session is
recorded with its inputs, resolved parameters, outputs, measured metrics, the figures it
produced and the exact library call that produced them; and the session renders to a
runnable notebook, a standalone script, a shell runner and a Markdown lab log that reproduce
the same operations **outside the application**, offline, with only the standard scientific
stack.

## 8.1 Data model

### `Action`

```python
@dataclass
class Action:
    id: str                # uuid4
    ordinal: int           # 1-based, renumbered on edits
    timestamp: str         # ISO-8601 UTC
    kind: str              # upload_file | load_sample | preprocess | denoise | qc |
                           # seed_correlation | roi_defined | roi_to_roi |
                           # atlas_connectivity | connectivity | analysis |
                           # bold_extract | atlas_activated | export | …
    category: str          # "data_op" | "ui"
    label: str
    why: str | None        # one sentence of scientific justification
    params: dict           # the parameters ACTUALLY applied
    inputs: list[str]      # file paths
    outputs: list[str]     # file paths
    metrics: dict          # measured numbers
    status: str            # "ok" | "skipped" | "failed" | "partial"
    outputs_rich: list     # display records (see §8.3)
    code: str              # the exact library call (see §8.4)
```

### `Session`

An ordered, thread-safe (`threading.RLock`) list of actions, **persisted on every append**
via an atomic write (`tmp` + `os.replace`) to `DATA_DIR/sessions/<uuid>.json`, so it survives
a process restart and can be reloaded. `reset_session()` archives the current file to
`sessions/archive/` and starts a new one — a reset is explicit and never destroys the record.

Everything stored passes through `_jsonable()`, which recursively converts numpy scalars,
arrays and `Path` objects. (A stray `np.float32` in a FastAPI response body is an HTTP 500;
this bug was hit once and the codebase now guards it in four places: `_jsonable`,
`pipelines._base.jsonable`, `detect.py`'s `_f`/`_i`, and the atlas metadata builder.)

### Block editing

The Results Overview is editable on purpose (a plot made twice by mistake should be
removable). Editing is implemented so that a tidied report can never be mistaken for the
full record:

| Operation | Behaviour |
|---|---|
| `remove_action(id)` | the action is **moved** to `removed_actions`, never destroyed |
| `restore_action(id)` | appended back at the end |
| `reorder(ids)` | accepted **only** if `ids` is an exact permutation of the visible blocks; a partial reorder would silently lose steps. Sets `user_reordered = True` |

Every exported artefact then carries a note: how many blocks were hidden (and of which
kinds), and — if reordered — that "the sequence below is a chosen presentation order, not the
chronological order in which the steps ran. Each step keeps its own recorded timestamp."

## 8.2 What is recorded and what is not

`recorder.record_data_op(...)` → `category="data_op"` — gets faithful reproduction code.
`recorder.record_ui(...)` → `category="ui"` — rendered as Markdown narrative only, never code.

**Navigation is dropped entirely.** `NAVIGATION_KINDS = {navigate, page_navigate,
tab_switch, view_mode, panel_toggle, sidebar_toggle, scroll, focus}` plus any kind ending in
`_navigate`. A notebook full of "user clicked the Visualize tab" would bury the steps that
actually touched data.

The **Edu 3D Brain page records nothing at all** — browsing an educational brain is not a
data operation — and `src/mainview/__tests__/edu3d.test.ts` asserts that with a spy on
`api.sessionRecordAction`.

Both recorder functions are fully wrapped in `try/except` and only log on failure: recording
is a side effect and must never break a real operation.

## 8.3 Rich outputs (`outputs.py`)

`outputs_rich` is a small, JSON-safe list of display records so the notebook can *print the
real results*, not merely describe them:

```python
{"type": "image", "path": "/abs/plot.png", "url": "/plots/<task>/x.png", "caption": "…"}
{"type": "text",  "title": "…", "body": "…"}
{"type": "table", "title": "…", "rows": [["tSNR", "40.3"], …]}
```

Two rules:

* **Only paths are stored, never base64.** The session JSON stays small and the bytes are
  read at render time from the file the app actually wrote.
* If a referenced file has since disappeared, the notebook **says so in plain words**. It
  never silently drops the output and never substitutes a placeholder image, because either
  would make the notebook claim a result it cannot show.

Builders: `image()`, `text()`, `table()`, `metrics_table(metrics, title)` (flattens nested
dicts to `a.b` keys), `images_from_plots(plots, plots_root)` (maps `/plots/<task>/x.png`
URLs back to absolute paths), `to_nbformat_outputs()`, `to_markdown_block()`.

## 8.4 Snippets — the exact call behind each operation (`snippets.py`)

A snippet is the honest answer to "what produced this result": which package, which function,
which arguments — generated from the parameters that were **actually applied**, not the ones
requested. Nothing in this module imports the pipelines, so it is cheap to call from a route
and safe to call while a run is still finishing. Package versions are read live via
`importlib`.

Builders exist for: `load_sample`/`upload_file`, `preprocess`, `qc`, `denoise`,
`atlas_connectivity`, `connectivity_matrix`, `analysis`, `seed_correlation`, `roi_defined`,
`roi_to_roi`, `atlas_activated`, `bold_extract`, `export`, plus a generic fallback.

Example — `denoise_snippet` emits the real `nilearn.signal.clean` call *including*
`filter="butterworth"`, `t_r` and `extrapolate=False`, **plus the outlier arithmetic that
decided which frames were censored** (the FD formula from the motion `.tsv`, standardised
DVARS, MAD-based global-signal z), with a header comment naming the order nilearn implements
and citing Power et al. 2014 and Lindquist et al. 2018. A reader therefore sees both *what
was removed* and *why*.

## 8.5 Code generation (`codegen.py`)

Four artefacts from one session:

| Function | Output |
|---|---|
| `to_markdown(session)` | lab-notebook style methods log |
| `to_notebook(session)` | valid **nbformat v4** JSON, with the recorded figures/tables embedded as cell outputs |
| `to_script(session)` | standalone, `compile()`-able `.py` |
| `to_shell(session)` | thin `bash` runner: creates a venv, `pip install numpy nibabel scipy nilearn scikit-learn`, runs the `.py` next to it |

Mechanics:

* **Path table.** `_collect_paths()` assigns a stable logical name (`p1`, `p2`, …) to every
  real input/output path seen — plus filesystem paths recorded in params such as the resolved
  bundled atlas — and the preamble declares them in a `PATHS = {...}` dict. Generated code
  refers to `PATHS["p3"]`, so a reader can re-point the script at their own copies of the
  data in one place.
* **Environment capture.** `_env_info()` records the Python version and the installed
  versions of `numpy`, `nibabel`, `scipy`, `nilearn`, `scikit-learn`.
* **Precedence rule.** `_action_source()` prefers the snippet recorded **at run time**,
  because it was built from the parameters that were actually applied — *"a censoring policy
  Niarb refused to apply is not reproduced as if it had been."* Only when a step recorded no
  snippet does it fall back to a per-kind emitter (`_EMITTERS`: `load_sample`, `upload_file`,
  `preprocess`, `denoise`, `connectivity`, `analysis`, `bold_extract`, `export`).
* **Failure isolation.** If one emitter raises, the cell becomes a comment saying so; a
  single bad step can never break artefact generation.
* UI actions become comments (`# (UI) → …`); navigation is omitted entirely.
* The generated script calls **Niarb's own preprocessing implementations** where that is the
  faithful reproduction (the preamble sets `NIARB_BACKEND` to the checkout path), so the
  script runs the same algorithms rather than a copy that can drift.

## 8.6 Frontend integration

`components/notebook/` — `NotebookPage.tsx`, `NotebookFeed.tsx`, `useSessionFeed.ts`,
`notebookOrder.ts`.

The Notebook page polls `GET /session/events`, renders each block with its figures, metric
tables, interpretation and code, supports delete / restore / reorder against the session
endpoints, and offers the four downloads (`log.md`, `notebook.ipynb`, `script.py`,
`script.sh`) through `api.downloadFile`.

## 8.7 Verified by

`backend/tests/test_reproducibility.py` (9), `test_golden_session.py` (5),
`test_notebook_outputs.py` (10) — the latter covers the rich-output rendering, including the
missing-file message — and `src/mainview/__tests__/notebook.test.ts` (5).
