"""
WP2 reproducibility tests — fully offline (network unreachable).

Mirrors test_golden_paths.py's offline/bundled-atlas pattern: everything
uses the bundled sample datasets + bundled AAL parcellation, no network.

Coverage
--------
Unit:
  - Session append + persist + reload integrity.
  - Recorder never raises on pathological input.
  - Markdown / notebook / script generation for a built session
    (notebook is valid nbformat JSON; script compile()s).
Integration (via the recorder, not HTTP):
  - Simulate Golden Path A: load_sample -> preprocess chain
    (motion_correction -> spatial_smoothing -> temporal_filtering)
    -> connectivity(correlation). Generate the standalone .py, EXECUTE it
    in a subprocess with the network unreachable, assert exit 0 and that it
    produced a correlation matrix of the expected shape (the real
    reproducibility proof).
  - The generated notebook for the same session has code cells whose
    source contains the key library calls.
"""
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import pytest

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from data.sample_generator import ensure_samples, get_sample  # noqa: E402
from pipelines.preprocessing import run_preprocessing_pipeline  # noqa: E402
from reproducibility.session import Session  # noqa: E402
from reproducibility.recorder import record_data_op, record_ui  # noqa: E402
from reproducibility import codegen  # noqa: E402


@pytest.fixture(scope="module", autouse=True)
def _samples_ready():
    ensure_samples()


def _resolved_aal_path() -> str:
    from atlas.manager import get_atlas_nifti_path, ATLAS_CACHE_DIR

    p = get_atlas_nifti_path("aal", ATLAS_CACHE_DIR)
    return str(p) if p else ""


# ===== Unit: session model =====

def test_session_append_persist_reload(tmp_path, monkeypatch):
    monkeypatch.setenv("NIARB_DATA_DIR", str(tmp_path))
    # Re-import session module fresh so it picks up the patched DATA_DIR.
    import importlib
    import reproducibility.session as sess_mod

    importlib.reload(sess_mod)

    s = sess_mod.Session.new()
    s.append("load_sample", "data_op", "Load X",
             params={"thr": np.float32(0.3)},
             inputs=["/a"], outputs=["/b"],
             metrics={"n": np.int64(7)}, why="because")
    s.append("navigate", "ui", "Go 3D", params={"v": "3d"})

    assert s.path.exists()
    loaded = sess_mod.Session.load(s.path)
    assert loaded.session_id == s.session_id
    assert len(loaded.actions) == 2
    assert loaded.actions[0].ordinal == 1 and loaded.actions[1].ordinal == 2
    # numpy scalars cast to native types (no WP1 float32 JSON bug)
    assert isinstance(loaded.actions[0].params["thr"], float)
    assert isinstance(loaded.actions[0].metrics["n"], int)
    assert loaded.data_op_count == 1 and loaded.ui_count == 1
    # raw JSON round-trips
    import json

    json.dumps(json.loads(s.path.read_text()))


def test_recorder_never_raises_on_bad_input(tmp_path, monkeypatch):
    monkeypatch.setenv("NIARB_DATA_DIR", str(tmp_path))
    import importlib
    import reproducibility.session as sess_mod

    importlib.reload(sess_mod)

    class Exploding:
        def __repr__(self):
            raise RuntimeError("boom")

        def __str__(self):
            raise RuntimeError("boom")

    # Must not raise, even with an object whose repr/str explode.
    record_data_op("k", "l", params={"bad": Exploding()},
                    inputs=[Exploding()], outputs=None, metrics={"x": Exploding()})
    record_ui("k", "l", params={"bad": Exploding()})
    # bad types for label/kind too
    record_data_op(123, 456, params="not-a-dict")  # type: ignore
    record_ui(None, None)  # type: ignore


def test_session_reset_archives(tmp_path, monkeypatch):
    monkeypatch.setenv("NIARB_DATA_DIR", str(tmp_path))
    import importlib
    import reproducibility.session as sess_mod

    importlib.reload(sess_mod)

    s1 = sess_mod.get_current_session()
    s1.append("k", "data_op", "step")
    old_id = s1.session_id
    s2 = sess_mod.reset_session()
    assert s2.session_id != old_id
    assert (tmp_path / "sessions" / "archive" / f"{old_id}.json").exists()


# ===== Unit: codegen artifacts =====

def _build_full_session() -> Session:
    s = Session.new()
    s.append("load_sample", "data_op", "Load bundled 4D fMRI",
             params={"sample_id": "sample_rest_fmri"},
             outputs=["/up/rest.nii.gz"], why="need fMRI")
    s.append("preprocess", "data_op",
             "Preprocessing chain: motion_correction -> spatial_smoothing -> temporal_filtering",
             params={
                 "steps": ["motion_correction", "spatial_smoothing", "temporal_filtering"],
                 "step_params": {"spatial_smoothing": {"fwhm": 6},
                                 "temporal_filtering": {"highpass_cutoff": 128}},
             },
             inputs=["/up/rest.nii.gz"],
             outputs=["/r/mc.nii.gz", "/r/sm.nii.gz", "/r/pp.nii.gz"],
             metrics={"motion_correction": {"mean_displacement_vox": 0.1}},
             why="standard rs-fMRI prep")
    s.append("navigate", "ui", "Switched viewer to 3D, enabled AAL overlay",
             params={"view": "3d", "atlas": "aal"})
    s.append("connectivity", "data_op", "Functional connectivity (correlation)",
             params={"method": "correlation", "threshold": 0.3,
                     "atlas_path": "/bk/aal.nii.gz"},
             inputs=["/r/pp.nii.gz"], why="estimate FC")
    s.append("analysis", "data_op", "Graph measures on the FC matrix",
             params={"algorithm": "graph_measures",
                     "parameters": {"method": "correlation", "threshold": 0.4},
                     "dataset_files": ["/r/pp.nii.gz"],
                     "atlas_path": "/bk/aal.nii.gz"},
             inputs=["/r/pp.nii.gz"],
             why="describe network topology")
    return s


def test_markdown_contains_labels_and_params():
    s = _build_full_session()
    md = codegen.to_markdown(s)
    assert "Niarb Lab Notebook" in md
    assert "Load bundled 4D fMRI" in md
    assert "Preprocessing chain: motion_correction" in md
    assert "Graph measures on the FC matrix" in md
    assert "fwhm" in md and "highpass_cutoff" in md
    # Navigation never enters the notebook (it is not a reproducible choice)
    assert "Switched viewer to 3D" not in md
    # 5 actions, 1 UI -> 4 numbered steps
    assert md.count("## Step ") == 4


def test_notebook_valid_nbformat_json():
    import json

    s = _build_full_session()
    nb = codegen.to_notebook(s)
    # valid JSON
    json.loads(json.dumps(nb))
    assert nb["nbformat"] == 4 and nb["nbformat_minor"] == 5
    assert nb["metadata"]["kernelspec"]["name"] == "python3"
    assert "language_info" in nb["metadata"]
    code_cells = [c for c in nb["cells"] if c["cell_type"] == "code"]
    # preamble + 4 data-op steps
    assert len(code_cells) == 5
    # source stored as list of lines
    for c in nb["cells"]:
        assert isinstance(c["source"], list)


def test_script_compiles_and_has_key_calls():
    s = _build_full_session()
    src = codegen.to_script(s)
    compile(src, "<generated>", "exec")
    # Phase 1a: preprocessing steps are emitted as calls into Niarb's own
    # pipeline rather than hand-copied reimplementations, so the script can
    # never reproduce a different algorithm from the one the app ran.
    for needle in ("run_preprocessing_pipeline", "NIARB_BACKEND",
                   "'motion_correction'", "'spatial_smoothing'",
                   "'temporal_filtering'",
                   "NiftiLabelsMasker", "np.corrcoef"):
        assert needle in src, needle
    assert "Switched viewer to 3D" not in src
    # The old hand-copied numeric cores must be gone — they were the thing
    # that silently drifted away from the real implementation.
    for stale in ("center_of_mass", "_com_ref"):
        assert stale not in src, stale


def test_shell_runner_is_well_formed():
    s = _build_full_session()
    sh = codegen.to_shell(s)
    assert sh.startswith("#!/usr/bin/env bash")
    assert "python3 -m venv" in sh
    assert "pip install numpy nibabel scipy nilearn scikit-learn" in sh


# ===== Integration: real reproduction proof (offline subprocess) =====

def test_generated_script_actually_reproduces_golden_path_a(tmp_path):
    """Record GP-A via the recorder, generate the .py, run it offline."""
    rest = get_sample("sample_rest_fmri")
    assert rest is not None and Path(rest["path"]).exists()

    # --- run the real pipeline so recorded outputs are real files ---
    current = rest["path"]
    out_dir = tmp_path / "prep"
    chain = ["motion_correction", "spatial_smoothing", "temporal_filtering"]
    outputs = []
    for step in chain:
        res = run_preprocessing_pipeline(
            current, step, {}, out_dir, is_last_step=(step == chain[-1])
        )
        assert "output_path" in res
        current = res["output_path"]
        assert Path(current).exists()
        outputs.append(current)

    aal_path = _resolved_aal_path()
    assert aal_path and Path(aal_path).exists(), "bundled AAL must be present"

    # --- build a session via the recorder API ---
    import importlib
    monkeyenv = tmp_path / "sessdir"
    os.environ["NIARB_DATA_DIR"] = str(monkeyenv)
    import reproducibility.session as sess_mod

    importlib.reload(sess_mod)
    import reproducibility.recorder as rec_mod

    importlib.reload(rec_mod)
    importlib.reload(codegen)

    s = sess_mod.get_current_session()
    rec_mod.record_data_op(
        "load_sample", "Load bundled 4D fMRI",
        params={"sample_id": "sample_rest_fmri"},
        outputs=[rest["path"]], why="GP-A input",
    )
    rec_mod.record_ui("navigate", "Switched viewer to 3D")
    rec_mod.record_data_op(
        "preprocess",
        "Preprocessing chain: motion_correction -> spatial_smoothing -> temporal_filtering",
        params={"steps": chain, "step_params": {}},
        inputs=[rest["path"]], outputs=outputs,
        why="standard rs-fMRI prep",
    )
    rec_mod.record_data_op(
        "connectivity", "Functional connectivity (correlation)",
        params={"method": "correlation", "threshold": 0.3,
                "atlas_path": aal_path},
        inputs=[outputs[-1]], why="estimate FC",
    )

    s = sess_mod.get_current_session()
    script_src = codegen.to_script(s)

    # Append a tiny verification tail that fails loudly if the matrix is
    # not the expected square AAL shape.
    script_src += (
        "\n\n# ---- test verification tail ----\n"
        "import numpy as _np\n"
        "_m = None\n"
        "for _k, _v in RESULTS.items():\n"
        "    if isinstance(_v, dict) and 'connectivityMatrix' in _v:\n"
        "        _m = _np.asarray(_v['connectivityMatrix'])\n"
        "assert _m is not None, 'no connectivity matrix produced'\n"
        "assert _m.ndim == 2 and _m.shape[0] == _m.shape[1], _m.shape\n"
        "assert _m.shape[0] in (90, 116), ('unexpected AAL shape', _m.shape)\n"
        "assert _np.allclose(_np.diag(_m), 1.0, atol=1e-6), 'diag not ~1'\n"
        "print('REPRO_OK', _m.shape[0])\n"
    )

    script_path = tmp_path / "repro.py"
    script_path.write_text(script_src)

    # Execute offline: force network unreachable for the subprocess so this
    # genuinely proves the generated script reproduces results with no net.
    env = dict(os.environ)
    env["http_proxy"] = "http://127.0.0.1:9"
    env["https_proxy"] = "http://127.0.0.1:9"
    env["HTTP_PROXY"] = "http://127.0.0.1:9"
    env["HTTPS_PROXY"] = "http://127.0.0.1:9"
    env["no_proxy"] = ""
    env["NILEARN_DATA"] = str(tmp_path / "no_nilearn_cache")

    proc = subprocess.run(
        [sys.executable, str(script_path)],
        capture_output=True, text=True, env=env, timeout=900,
    )
    assert proc.returncode == 0, (
        f"generated script failed offline\n--- STDOUT ---\n{proc.stdout}\n"
        f"--- STDERR ---\n{proc.stderr}"
    )
    assert "REPRO_OK" in proc.stdout, proc.stdout
    shape = int(proc.stdout.strip().split("REPRO_OK")[-1].strip().split()[0])
    assert shape in (90, 116), shape


def test_generated_notebook_for_gpa_has_key_calls(tmp_path):
    """Same GP-A session -> notebook code cells contain the key calls."""
    rest = get_sample("sample_rest_fmri")
    aal_path = _resolved_aal_path()

    s = Session.new()
    s.append("load_sample", "data_op", "Load bundled 4D fMRI",
             params={"sample_id": "sample_rest_fmri"},
             outputs=[rest["path"]])
    s.append("preprocess", "data_op",
             "Preprocessing chain: motion_correction -> spatial_smoothing -> temporal_filtering",
             params={"steps": ["motion_correction", "spatial_smoothing",
                               "temporal_filtering"], "step_params": {}},
             inputs=[rest["path"]],
             outputs=["/r/mc.nii.gz", "/r/sm.nii.gz", "/r/pp.nii.gz"])
    s.append("connectivity", "data_op", "Functional connectivity (correlation)",
             params={"method": "correlation", "threshold": 0.3,
                     "atlas_path": aal_path},
             inputs=["/r/pp.nii.gz"])

    nb = codegen.to_notebook(s)
    code_src = "\n".join(
        "".join(c["source"]) for c in nb["cells"] if c["cell_type"] == "code"
    )
    assert "run_preprocessing_pipeline" in code_src
    assert "'motion_correction'" in code_src
    assert "'spatial_smoothing'" in code_src
    assert "NiftiLabelsMasker" in code_src
    assert "np.corrcoef" in code_src
