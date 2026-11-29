"""
Phase 3 — the notebook prints what actually happened.

Three guarantees are tested here, all offline:

1. ``test_notebook_cells_have_outputs`` (P3-1) — a recorded operation that
   produced a figure, a table of measured numbers and a printed line renders
   as a notebook cell that CARRIES those outputs. Before Phase 3 every cell
   was an unrun stub, so a reader had to re-run the whole session to see any
   result.
2. ``test_every_recorded_kind_has_snippet`` (P3-2) — every ``kind`` the
   backend records has a runnable snippet naming the package and function that
   produced it. A new kind added without one fails the build, which is what
   stops the notebook from ever containing an unexplained step.
3. Block editing (P3-5) genuinely mutates the record: deleting or reordering a
   block changes the feed AND every generated artifact, and the artifacts say
   out loud that the visible record was edited.
"""
import json
import sys
from pathlib import Path

import pytest

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from reproducibility import codegen, outputs  # noqa: E402
from reproducibility.session import Session  # noqa: E402
from reproducibility.snippets import (  # noqa: E402
    RECORDED_KINDS,
    SNIPPET_BUILDERS,
    snippet_for,
)


# ---------------------------------------------------------------------------
# P3-1 — cells carry real outputs
# ---------------------------------------------------------------------------

@pytest.fixture()
def png(tmp_path) -> Path:
    """A real (tiny) PNG on disk, so the embedding path is genuinely exercised."""
    import matplotlib

    matplotlib.use("Agg")
    import matplotlib.pyplot as plt

    fig, ax = plt.subplots(figsize=(1.2, 0.9))
    ax.plot([0, 1, 2], [0.1, 0.5, 0.2])
    out = tmp_path / "plots" / "task42" / "fd_trace.png"
    out.parent.mkdir(parents=True, exist_ok=True)
    fig.savefig(out, dpi=40)
    plt.close(fig)
    return out


def _session_with_outputs(png: Path) -> Session:
    s = Session.new()
    s.append(
        "qc", "data_op", "QC: Motion correction",
        params={"step": "motion_correction"},
        inputs=["/in/rest.nii.gz"],
        outputs=[str(png)],
        metrics={"fd_mean_mm": 0.12, "fd_max_mm": 0.71},
        outputs_rich=[
            outputs.image(str(png), caption="Framewise displacement over time"),
            outputs.metrics_table({"fd_mean_mm": 0.12, "fd_max_mm": 0.71}),
            outputs.text("Mean FD 0.12 mm — below the 0.2 mm guideline.",
                         "Reading of the numbers"),
        ],
        code="from nilearn.plotting import plot_carpet  # what really ran",
    )
    return s


def test_notebook_cells_have_outputs(png):
    """A cell for an operation with results is not an empty stub."""
    nb = codegen.to_notebook(_session_with_outputs(png))
    json.loads(json.dumps(nb))  # still valid nbformat JSON

    code_cells = [c for c in nb["cells"] if c["cell_type"] == "code"]
    # preamble + the one recorded step
    assert len(code_cells) == 2
    step = code_cells[-1]

    # The cell shows the exact call that ran, not a generic placeholder.
    assert "plot_carpet" in "".join(step["source"])

    # ... and it carries the real outputs.
    assert step["outputs"], "the step cell has no outputs at all"
    assert step["execution_count"] == 1, "a cell with outputs must look executed"

    kinds = [o["output_type"] for o in step["outputs"]]
    assert "display_data" in kinds and "stream" in kinds

    # The figure is embedded as real bytes read back from the PNG the app wrote.
    images = [o for o in step["outputs"]
              if o["output_type"] == "display_data" and "image/png" in o["data"]]
    assert len(images) == 1
    embedded = images[0]["data"]["image/png"]
    import base64

    assert base64.b64decode(embedded) == png.read_bytes()

    # The measured numbers are printed, not merely described.
    rendered = json.dumps(step["outputs"])
    assert "fd_mean_mm" in rendered and "0.12" in rendered
    assert "below the 0.2 mm guideline" in rendered


def test_missing_figure_is_reported_not_faked(tmp_path):
    """A figure whose file is gone must say so, never be silently dropped."""
    s = Session.new()
    s.append("qc", "data_op", "QC", outputs_rich=[
        outputs.image(str(tmp_path / "vanished.png"), caption="Carpet plot"),
    ])
    nb = codegen.to_notebook(s)
    step = [c for c in nb["cells"] if c["cell_type"] == "code"][-1]
    assert step["outputs"], "a missing figure must still produce an honest output"
    text = json.dumps(step["outputs"])
    assert "figure unavailable" in text and "Carpet plot" in text
    assert "image/png" not in text


def test_markdown_log_prints_outputs_and_the_exact_call(png):
    md = codegen.to_markdown(_session_with_outputs(png))
    assert "**What ran (exact call):**" in md
    assert "plot_carpet" in md
    assert "**Output:**" in md
    assert "| fd_mean_mm | 0.12 |" in md
    assert str(png) in md


# ---------------------------------------------------------------------------
# P3-2 — every recorded kind is explained by a real library call
# ---------------------------------------------------------------------------

#: A representative payload per kind, shaped like what the API really records.
_SAMPLE_PARAMS = {
    "load_sample": {"sample_id": "sample_rest_fmri", "modality": "fmri_4d"},
    "upload_file": {"filename": "sub-01.nii.gz", "format": "nifti"},
    "preprocess": {"steps": ["motion_correction", "spatial_smoothing"],
                   "step_params": {"spatial_smoothing": {"fwhm": 6}}},
    "qc": {"step": "motion_correction", "code": "from nilearn import plotting",
           "package": "nilearn 0.12.1"},
    "denoise": {"clean_kwargs": {"low_pass": 0.1, "high_pass": 0.01},
                "outliers": {"fd_thresh_mm": 0.5, "std_dvars_thresh": 1.5},
                "confounds": {}, "tr_s": 2.0, "policy_applied": "censor",
                "flagged_volumes": [3, 4]},
    "connectivity_matrix": {"algorithm": "correlation", "atlas_id": "aal",
                            "parameters": {"method": "correlation", "threshold": 0.3},
                            "dataset_files": ["/data/rest.nii.gz"],
                            "atlas_path": "/atlases/aal.nii.gz"},
    "connectivity": {"algorithm": "correlation", "parameters": {}, "dataset_files": []},
    "analysis": {"algorithm": "graph_measures", "parameters": {"threshold": 0.4},
                 "dataset_files": ["/data/rest.nii.gz"]},
    "seed_correlation": {"seed": [30, 40, 25], "threshold": 0.3},
    "roi_defined": {"source": "sphere", "name": "PCC", "center_ijk": [30, 40, 25],
                    "radius_mm": 6},
    "roi_to_roi": {"roi_names": ["PCC", "mPFC"],
                   "mask_paths": ["/roi/a.nii.gz", "/roi/b.nii.gz"]},
    "atlas_activated": {"atlas_id": "harvard_oxford", "threshold": 25,
                        "atlas_path": "/atlases/ho.nii.gz"},
    "bold_extract": {"atlas_id": "aal", "timepoint": None,
                     "atlas_path": "/atlases/aal.nii.gz"},
    "export": {"format": "html", "output_path": "/exports/report.html"},
    "seed_map": {"seed": {"centre_mni": [0, -52, 18], "radius_mm": 6}, "radius_mm": 6,
                 "r_threshold": 0.3},
}

#: Packages a snippet may legitimately claim to have used.
_KNOWN_PACKAGES = ("nibabel", "nilearn", "numpy", "scipy", "sklearn",
                   "matplotlib", "pipelines.", "pathlib")


def test_every_recorded_kind_has_snippet():
    """No recorded kind may reach the notebook without a real library call."""
    assert RECORDED_KINDS, "the recorded-kind registry is empty"
    for kind in RECORDED_KINDS:
        assert kind in SNIPPET_BUILDERS, f"{kind} has no snippet builder"
        assert kind in _SAMPLE_PARAMS, (
            f"{kind} was added to the app without a sample payload here — add "
            "one so this test actually exercises it"
        )
        src = snippet_for(kind, "/data/rest.nii.gz", _SAMPLE_PARAMS[kind])
        assert src.strip(), f"{kind} produced an empty snippet"
        # It must be real Python, not prose.
        compile(src, f"<snippet:{kind}>", "exec")
        # It must name the package that did the work.
        assert any(pkg in src for pkg in _KNOWN_PACKAGES), (
            f"{kind}'s snippet names no library: {src[:200]}"
        )
        # It must not be a shrug.
        assert "no dedicated reproduction snippet" not in src, (
            f"{kind} fell through to the generic placeholder"
        )


def test_every_kind_the_backend_records_is_registered():
    """Grep the API for record_data_op(kind=...) and demand a snippet for each.

    This is the guard that actually keeps the registry honest: adding a new
    recording site without a snippet fails here, not in review.
    """
    import re

    pattern = re.compile(r'kind\s*=\s*"([a-z_]+)"')
    found: set[str] = set()
    for path in list((BACKEND_DIR / "api").glob("*.py")) + [BACKEND_DIR / "qc" / "__init__.py"]:
        text = path.read_text(encoding="utf-8")
        for match in pattern.finditer(text):
            # only the kinds passed to record_data_op, not unrelated kwargs
            start = max(0, match.start() - 400)
            if "record_data_op(" in text[start:match.start()]:
                found.add(match.group(1))
    assert found, "no recording sites found — the scan is broken, not the code"
    missing = sorted(found - set(RECORDED_KINDS))
    assert not missing, (
        f"these kinds are recorded but have no snippet: {missing}"
    )


def test_snippet_for_never_raises_on_garbage():
    """A snippet is documentation; failing to render one must not break a run."""
    assert snippet_for("no_such_kind", "", {}).strip()
    assert snippet_for("roi_to_roi", "", {"roi_names": None, "mask_paths": None}).strip()
    assert snippet_for("preprocess", "", {"steps": "not-a-list"}).strip()


# ---------------------------------------------------------------------------
# P3-5 — block editing mutates the real record
# ---------------------------------------------------------------------------

def _three_step_session() -> Session:
    s = Session.new()
    for label in ("Load", "Smooth", "Connectivity"):
        s.append("qc", "data_op", label, outputs_rich=[outputs.text(label, "step")])
    return s


def test_delete_removes_the_block_from_every_artifact():
    s = _three_step_session()
    victim = s.actions[1]
    assert s.remove_action(victim.id) is True

    assert [a.label for a in s.actions] == ["Load", "Connectivity"]
    assert [a.ordinal for a in s.actions] == [1, 2], "ordinals must renumber"
    # Nothing is destroyed — the record still holds what was hidden.
    assert [a.label for a in s.removed_actions] == ["Smooth"]

    md = codegen.to_markdown(s)
    assert "## Step 1: Load" in md and "## Step 2: Connectivity" in md
    assert "## Step 3" not in md
    # ... and the export says the visible record is not the whole record.
    assert "1 recorded block(s) hidden by the user" in md

    nb_src = json.dumps(codegen.to_notebook(s))
    assert "hidden by the user" in nb_src
    assert codegen.to_script(s).count("# ===== Step ") == 2

    # A deleted block can be brought back.
    assert s.restore_action(victim.id) is True
    assert [a.label for a in s.actions] == ["Load", "Connectivity", "Smooth"]
    assert s.removed_actions == []


def test_reorder_reorders_every_artifact_and_says_so():
    s = _three_step_session()
    a, b, c = [x.id for x in s.actions]
    assert s.reorder([c, a, b]) is True
    assert [x.label for x in s.actions] == ["Connectivity", "Load", "Smooth"]
    assert [x.ordinal for x in s.actions] == [1, 2, 3]

    md = codegen.to_markdown(s)
    assert md.index("## Step 1: Connectivity") < md.index("## Step 2: Load")
    assert "reordered by the user" in md
    assert "chronological order" in md


def test_reorder_refuses_a_partial_list():
    """A partial reorder would silently drop steps — it must be rejected."""
    s = _three_step_session()
    ids = [x.id for x in s.actions]
    assert s.reorder(ids[:2]) is False
    assert s.reorder(ids + ["made-up-id"]) is False
    assert [x.label for x in s.actions] == ["Load", "Smooth", "Connectivity"]
    assert s.user_reordered is False


def test_edits_survive_a_reload(tmp_path, monkeypatch):
    monkeypatch.setenv("NIARB_DATA_DIR", str(tmp_path))
    import importlib
    import reproducibility.session as sess_mod

    importlib.reload(sess_mod)

    s = sess_mod.Session.new()
    for label in ("A", "B", "C"):
        s.append("qc", "data_op", label)
    s.remove_action(s.actions[0].id)
    s.reorder([a.id for a in reversed(s.actions)])

    loaded = sess_mod.Session.load(s.path)
    assert [a.label for a in loaded.actions] == ["C", "B"]
    assert [a.label for a in loaded.removed_actions] == ["A"]
    assert loaded.user_reordered is True
