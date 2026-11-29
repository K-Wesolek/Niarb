"""
Phase 2 — the Denoising tab (docs/repolish/SPEC-DENOISING.md §9).

The guarantees these tests hold, all from CLAUDE.md §2:

  * the band-pass really removes out-of-band power and really keeps in-band
    power — a filter that quietly does nothing is the worst kind of bug;
  * a request that cannot be honoured is a reasoned 422, never a guess (no
    assumed TR, no filtering of a run too short to filter, no low-pass above
    Nyquist — nilearn merely warns and returns the data unfiltered there);
  * an injected spike is found, and the *reason* it was found is explained in
    words that name the measure and the threshold it crossed;
  * censoring really shortens the file, and Niarb refuses to censor a run into
    uselessness rather than handing back a ruined time series;
  * the TR survives the ``unmask`` round-trip;
  * the run is recorded with a runnable snippet naming the exact library call.

Fully offline: only the bundled samples under backend/data/samples are used.
"""
import asyncio
import importlib
import inspect
import json
import sys
from pathlib import Path

import numpy as np
import nibabel as nib
import pytest

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

from data.sample_generator import ensure_samples, get_sample  # noqa: E402
from pipelines import denoising as D  # noqa: E402
from pipelines.denoising import DenoisingRequestError  # noqa: E402

PNG_SIG = b"\x89PNG\r\n\x1a\n"


@pytest.fixture(scope="module", autouse=True)
def _samples_ready():
    ensure_samples()


@pytest.fixture(scope="module")
def rest_path() -> str:
    s = get_sample("sample_rest_fmri")
    assert s is not None and Path(s["path"]).exists()
    return s["path"]


def _load(path):
    img = nib.load(str(path))
    return img, np.asarray(img.dataobj, dtype=np.float32)


def _brain_mask(path):
    from pipelines._base import brain_mask_for

    img = nib.load(str(path))
    return nib.Nifti1Image(
        np.asarray(brain_mask_for(img, modality="fmri_4d"), dtype=np.uint8), img.affine
    )


def _brain_series(path, mask_img):
    """(n_t, n_vox) in-brain time series — the array the detector works on.

    The mask is passed in, never re-estimated per file: a denoised run is
    mean-zero by construction, so estimating an EPI mask from it would compare
    two different sets of voxels and make the filter look like it destroyed the
    signal it in fact preserved.
    """
    from nilearn.masking import apply_mask

    return np.asarray(apply_mask(nib.load(str(path)), mask_img), dtype=np.float64)


def _write(data, ref_img, path, tr=None):
    img = nib.Nifti1Image(np.asarray(data, dtype=np.float32), ref_img.affine)
    img.set_data_dtype(np.float32)
    zooms = tuple(float(z) for z in ref_img.header.get_zooms()[:3])
    img.header.set_zooms(zooms + (float(tr if tr else ref_img.header.get_zooms()[3]),))
    nib.save(img, str(path))
    return str(path)


# ===== band-pass =====

def _inject_sinusoids(rest_path, tmp_path, *, repeats=4, bin_out=60, bin_in=16):
    """A run with a known out-of-band and a known in-band sinusoid in it.

    The bundled sample is 36 volumes; ``filtfilt`` pads a 5th-order SOS by 33
    samples, so on 36 frames the padding dominates and even a perfect filter
    only returns ~79% of the in-band power. That edge effect is real (and the
    UI warns about it), but it is not what this test is about, so the sample is
    tiled to 144 volumes to measure the FILTER.
    """
    img, data = _load(rest_path)
    tiled = np.tile(data, (1, 1, 1, int(repeats)))
    n_t = int(tiled.shape[3])
    tr = float(img.header.get_zooms()[3])
    freqs = np.fft.rfftfreq(n_t, d=tr)
    f_out, f_in = float(freqs[bin_out]), float(freqs[bin_in])
    t = np.arange(n_t) * tr
    active = data.std(axis=3) > 0
    amp = float(data[active].std()) if active.any() else 1.0
    tiled[active] += (amp * (np.sin(2 * np.pi * f_out * t) +
                             np.sin(2 * np.pi * f_in * t))).astype(np.float32)
    src = _write(tiled, img, tmp_path / "injected.nii.gz", tr=tr)
    return src, tr, f_out, f_in, bin_out, bin_in


def _mean_power(path, mask_img):
    Y = _brain_series(path, mask_img)
    return (np.abs(np.fft.rfft(Y - Y.mean(0), axis=0)) ** 2).mean(axis=1)


def test_bandpass_removes_out_of_band_power(rest_path, tmp_path):
    """Inject two sinusoids; the one outside the band must go, the other stay."""
    src, tr, f_out, f_in, bin_out, bin_in = _inject_sinusoids(rest_path, tmp_path)
    assert f_out > 0.10 and 0.01 < f_in < 0.10

    res = D.run(src, tmp_path / "out", outliers={"enabled": False},
                bandpass={"enabled": True, "low_hz": 0.01, "high_hz": 0.10})

    mask_img = _brain_mask(src)
    pb = _mean_power(src, mask_img)
    pa = _mean_power(res["output_path"], mask_img)

    kept_pct = 100.0 * pa[bin_in] / pb[bin_in]
    removed_pct = 100.0 * (1.0 - pa[bin_out] / pb[bin_out])
    print(f"\n  {f_out:.4f} Hz (out of band): power -{removed_pct:.2f}%")
    print(f"  {f_in:.4f} Hz (in band):     power kept at {kept_pct:.2f}%")
    assert removed_pct > 90.0, f"out-of-band power only dropped {removed_pct:.1f}%"
    assert kept_pct > 90.0, f"in-band power fell to {kept_pct:.1f}%"


def test_bandpass_on_a_36_frame_run_is_honest_about_its_edges(rest_path, tmp_path):
    """The short-run caveat the UI shows is a measured fact, not boilerplate."""
    src, tr, f_out, f_in, bin_out, bin_in = _inject_sinusoids(
        rest_path, tmp_path, repeats=1, bin_out=15, bin_in=4
    )
    res = D.run(src, tmp_path / "out", outliers={"enabled": False},
                bandpass={"enabled": True, "low_hz": 0.01, "high_hz": 0.10})
    mask_img = _brain_mask(src)
    kept = 100.0 * _mean_power(res["output_path"], mask_img)[bin_in] / \
        _mean_power(src, mask_img)[bin_in]
    print(f"\n  36 frames: in-band power kept at {kept:.1f}% (padlen 33 of 36)")
    assert 60.0 < kept < 90.0, (
        "The short-run edge loss changed; the warning text quotes ~15 frames."
    )
    assert any("least trustworthy" in w for w in res["warnings"])


def test_bandpass_rejects_above_nyquist(rest_path, tmp_path):
    """nilearn warns and silently returns unfiltered data — Niarb must refuse."""
    out = tmp_path / "nyq"
    with pytest.raises(DenoisingRequestError) as exc:
        D.run(rest_path, out, bandpass={"enabled": True, "low_hz": 0.01, "high_hz": 0.6})
    assert exc.value.code == "nyquist"
    assert "0.25" in exc.value.message and "Nyquist" in exc.value.message
    assert not list(out.glob("*.nii.gz")), "a refused run must write nothing"


def test_bandpass_rejects_short_run(rest_path, tmp_path):
    img, data = _load(rest_path)
    short = _write(data[..., :20], img, tmp_path / "short.nii.gz")
    with pytest.raises(DenoisingRequestError) as exc:
        D.run(short, tmp_path / "out", bandpass={"enabled": True})
    assert exc.value.code == "too_short"
    assert "33" in exc.value.message and "20" in exc.value.message


def test_tr_missing_is_a_422_not_a_guess(rest_path, tmp_path):
    """A 2.0 s reporting default must never become the basis of a filter."""
    img, data = _load(rest_path)
    bad = nib.Nifti1Image(data, img.affine)
    bad.header.set_zooms(tuple(float(z) for z in img.header.get_zooms()[:3]) + (0.0,))
    path = tmp_path / "no_tr.nii.gz"
    nib.save(bad, str(path))

    with pytest.raises(DenoisingRequestError) as exc:
        D.resolve_tr(str(path))
    assert exc.value.code == "tr_required"
    assert "scanner protocol" in exc.value.message
    # ... and a typed TR is accepted and reported as the user's.
    assert D.resolve_tr(str(path), 2.5) == (2.5, "user")


def test_tr_comes_from_the_header_when_present(rest_path):
    tr, source = D.resolve_tr(rest_path)
    assert tr == pytest.approx(2.0)
    assert source in ("header", "pixdim")


# ===== outlier detection =====

def _inject_spikes(rest_path, tmp_path, spikes=((10, 6.0), (23, 3.0))):
    """Add a whole-brain intensity jump of N x each voxel's own temporal SD."""
    img, data = _load(rest_path)
    tsd = data.std(axis=3)
    spiked = data.copy()
    for t, strength in spikes:
        spiked[..., t] = spiked[..., t] + (strength * tsd).astype(np.float32)
    return _write(spiked, img, tmp_path / "spiked.nii.gz")


def test_outlier_detection_flags_injected_spike(rest_path, tmp_path):
    src = _inject_spikes(rest_path, tmp_path)
    res = D.run(src, tmp_path / "out", outliers={"policy": "flag"})
    flagged = {o["volume"] for o in res["outliers"]}
    print("\n  flagged volumes:", sorted(flagged))
    for o in res["outliers"]:
        print(f"  {o['explanation']}")
    assert 10 in flagged, "the 6-sigma spike at volume 10 was not flagged"
    assert 23 in flagged, "the 3-sigma spike at volume 23 was not flagged"
    ten = next(o for o in res["outliers"] if o["volume"] == 10)
    assert ten["primary"] == "std_dvars"
    assert ten["measures"]["std_dvars"]["crossed"] is True
    assert ten["measures"]["std_dvars"]["value"] > 1.5
    # DVARS compares t with t-1, so a bad frame always shows up twice.
    assert 11 in flagged
    eleven = next(o for o in res["outliers"] if o["volume"] == 11)
    assert "echo" in eleven["explanation"]


def test_no_false_positives_on_clean_sample(rest_path, tmp_path):
    res = D.run(rest_path, tmp_path / "out", outliers={"policy": "flag"})
    assert res["metrics"]["n_flagged"] == 0, res["outliers"]
    assert res["metrics"]["max_std_dvars"] < 1.5


def test_contiguous_padding_extends_the_censor_window(rest_path, tmp_path):
    src = _inject_spikes(rest_path, tmp_path, spikes=((15, 6.0),))
    plain = D.run(src, tmp_path / "a", outliers={"policy": "flag"})
    padded = D.run(src, tmp_path / "b",
                   outliers={"policy": "flag", "contiguous": [1, 2]})
    assert padded["metrics"]["n_flagged"] > plain["metrics"]["n_flagged"]
    neighbours = {o["volume"] for o in padded["outliers"]} - \
                 {o["volume"] for o in plain["outliers"]}
    assert neighbours
    sample = next(o for o in padded["outliers"] if o["volume"] in neighbours)
    assert "neighbours" in sample["explanation"] or "neighbour" in sample["explanation"]


# ===== removal =====

def test_censoring_shortens_the_series(rest_path, tmp_path):
    src = _inject_spikes(rest_path, tmp_path)
    res = D.run(src, tmp_path / "out", outliers={"policy": "censor"})
    n_flagged = res["metrics"]["n_flagged"]
    assert n_flagged > 0
    out_img = nib.load(res["output_path"])
    assert int(out_img.shape[3]) == 36 - n_flagged
    assert res["metrics"]["n_volumes_out"] == 36 - n_flagged

    kept = [s for s in res["sidecars"] if s["kind"] == "kept_frames"]
    assert kept, "a censored output MUST be accompanied by its kept-frame list"
    rows = Path(kept[0]["path"]).read_text().strip().splitlines()
    assert rows[0] == "kept_volume"
    assert len(rows) - 1 == int(out_img.shape[3])


def test_censoring_refuses_to_destroy_run(rest_path, tmp_path):
    """More than half the run flagged -> fall back to 'flag', say so plainly."""
    res = D.run(rest_path, tmp_path / "out",
                outliers={"policy": "censor", "std_dvars_thresh": 0.01,
                          "fd_thresh_mm": None})
    assert res["status"] == "partial"
    assert res["metrics"]["policy"] == "flag"
    assert res["metrics"]["requested_policy"] == "censor"
    assert "refused" in (res["refusal"] or "")
    assert int(nib.load(res["output_path"]).shape[3]) == 36, "nothing may be dropped"


def test_forced_flag_does_not_blame_the_user(rest_path, tmp_path):
    """A 'flag' the guard imposed must not be described as the user's choice.

    The user asked for censoring; Niarb overrode it. Saying "because you chose
    'flag only'" would credit them with a decision they never made.
    """
    res = D.run(rest_path, tmp_path / "out",
                outliers={"policy": "censor", "std_dvars_thresh": 0.01,
                          "fd_thresh_mm": None})
    assert res["metrics"]["requested_policy"] == "censor"
    entries = res["outliers"]
    assert entries, "the guard case must produce flagged volumes"
    for e in entries:
        assert "you chose" not in e["explanation"], e["explanation"]
        assert "refused to scrub" in e["explanation"], e["explanation"]
        assert e["action"] == "flagged only (scrubbing refused)"


def test_user_chosen_flag_still_says_so(rest_path, tmp_path):
    """The opposite case: an actual 'flag only' choice keeps its own wording."""
    res = D.run(rest_path, tmp_path / "out",
                outliers={"policy": "flag", "std_dvars_thresh": 0.01,
                          "fd_thresh_mm": None})
    assert res["refusal"] is None
    entries = res["outliers"]
    assert entries
    assert "you chose 'flag only'" in entries[0]["explanation"]
    assert entries[0]["action"] == "flagged only"


def test_spike_regression_keeps_the_run_length(rest_path, tmp_path):
    src = _inject_spikes(rest_path, tmp_path)
    res = D.run(src, tmp_path / "out", outliers={"policy": "spike_regress"})
    assert int(nib.load(res["output_path"]).shape[3]) == 36
    names = res["metrics"]["confound_columns"]
    assert any(n.startswith("spike_") for n in names)
    assert res["metrics"]["dof_lost"] == len(names)
    conf = [s for s in res["sidecars"] if s["kind"] == "confounds"]
    assert conf and Path(conf[0]["path"]).exists()


# ===== the output file itself =====

def test_output_tr_is_preserved(rest_path, tmp_path):
    """Regression for the nilearn ``unmask`` defect: pixdim[4] comes back 1.0."""
    res = D.run(rest_path, tmp_path / "out", outliers={"policy": "flag"})
    out = nib.load(res["output_path"])
    assert float(out.header.get_zooms()[3]) == pytest.approx(2.0)
    # Scaled int16 is allowed (it keeps 65 536 levels); plain integer rounding is not.
    if out.get_data_dtype() == np.int16:
        slope = float(out.dataobj.slope)
        assert slope != 1.0, "int16 output must carry a scale factor"


def test_original_file_is_never_modified(rest_path, tmp_path):
    import hashlib

    before = hashlib.sha256(Path(rest_path).read_bytes()).hexdigest()
    D.run(rest_path, tmp_path / "out", outliers={"policy": "flag"})
    assert hashlib.sha256(Path(rest_path).read_bytes()).hexdigest() == before


def test_output_is_suffix_flagged(rest_path, tmp_path):
    from pipelines.preprocessing import STEP_SUFFIX

    res = D.run(rest_path, tmp_path / "out", outliers={"policy": "flag"})
    assert STEP_SUFFIX["denoising"] == "nr"
    assert Path(res["output_path"]).name == "sample_rest_4d_nr.nii.gz"


def test_denoising_changes_the_data(rest_path, tmp_path):
    res = D.run(rest_path, tmp_path / "out", outliers={"policy": "flag"})
    assert res["changed"]["identical"] is False
    assert res["changed"]["value"] > 0
    assert res["metrics"]["variance_reduction_pct"] > 0


def _code_only(module) -> str:
    """The module's source with comments and string literals removed."""
    import io
    import tokenize

    src = inspect.getsource(module)
    out = []
    for tok in tokenize.generate_tokens(io.StringIO(src).readline):
        if tok.type in (tokenize.COMMENT, tokenize.STRING):
            continue
        out.append(tok.string)
    return "".join(out)


def test_no_silent_identity_fallback():
    """No 'give up and hand back the input' path may exist in the CODE.

    Comments and docstrings are stripped first, so the paragraph that *forbids*
    the pattern does not itself trip the check.
    """
    code = _code_only(D).lower().replace(" ", "")
    for banned in ("data.copy()", "shutil.copy", "exceptexception:return"):
        assert banned not in code, f"a silent identity fallback appeared: {banned}"


# ===== the outlier report =====

def test_outlier_tsv_contract(rest_path, tmp_path):
    src = _inject_spikes(rest_path, tmp_path)
    res = D.run(src, tmp_path / "out", outliers={"policy": "flag"})
    tsv = next(s["path"] for s in res["sidecars"] if s["kind"] == "outliers")
    lines = Path(tsv).read_text().strip().splitlines()
    assert lines[0].split("\t") == [
        "volume", "t_seconds", "fd_mm", "std_dvars", "gs_z", "flagged", "reason"
    ]
    assert len(lines) - 1 == 36, "one row per volume, always"
    flagged_rows = [l for l in lines[1:] if l.split("\t")[5] == "1"]
    assert len(flagged_rows) == res["metrics"]["n_flagged"]
    assert all(r.split("\t")[6].strip() for r in flagged_rows), "every flag needs a reason"


def test_every_outlier_has_an_explanation(rest_path, tmp_path):
    src = _inject_spikes(rest_path, tmp_path)
    res = D.run(src, tmp_path / "out", outliers={"policy": "censor"})
    assert res["outliers"]
    for o in res["outliers"]:
        text = o["explanation"]
        assert text.strip()
        assert "{" not in text and "}" not in text, "a format placeholder leaked"
        assert f"Volume {o['volume']}" in text
        crossed = [k for k, v in o["measures"].items() if v["crossed"]]
        assert crossed or "neighbour" in text
        for key in crossed:
            assert f"{o['measures'][key]['threshold']:g}" in text, (
                f"volume {o['volume']}: the {key} threshold is not quoted"
            )
        assert o["action"] == "censored"


# ===== the quality check =====

@pytest.fixture(scope="module")
def qc_run(rest_path, tmp_path_factory):
    from qc import run_qc

    tmp = tmp_path_factory.mktemp("denoise_qc")
    src = _inject_spikes(rest_path, tmp)
    res = D.run(src, tmp / "out", outliers={"policy": "censor"})
    plots = tmp / "plots"
    qc = run_qc(
        "denoising", src, res["output_path"], task_id="dn-test",
        extras={
            "detection": res["detection"], "mask_img": res["mask_img"],
            "tr_s": res["metrics"]["tr_s"], "band_hz": res["metrics"]["band_hz"],
            "policy": res["metrics"]["policy"], "run_metrics": res["metrics"],
        },
        plots_dir=plots,
    )
    return qc, res, plots


def test_carpet_and_traces_render(qc_run):
    qc, _res, _plots = qc_run
    assert qc["status"] == "ok", qc.get("error")
    produced = {p["name"]: p for p in qc["plots"]}
    assert {"outlier_traces", "carpet_before_after", "power_spectrum"} <= set(produced)
    for path, plot in zip(qc["_plot_paths"], qc["plots"]):
        size = Path(path).stat().st_size
        print(f"\n  {plot['name']}: {size / 1024:.1f} KB  {plot['url']}")
        assert size > 5 * 1024, f"{plot['name']} is only {size} bytes"
        with open(path, "rb") as fh:
            assert fh.read(8) == PNG_SIG
        assert plot["url"].startswith("/plots/dn-test/qc_denoising_")


def test_qc_is_json_native_and_quotes_its_numbers(qc_run):
    qc, _res, _plots = qc_run
    json.dumps({k: v for k, v in qc.items() if not k.startswith("_")})
    assert qc["interpretation"].strip()
    assert any(ch.isdigit() for ch in qc["interpretation"])
    assert "{" not in qc["interpretation"]
    assert qc["code"].strip() and any(ch.isdigit() for ch in qc["package"])
    assert "nilearn" in qc["package"]


# ===== the API =====

@pytest.fixture()
def server(tmp_path, monkeypatch):
    monkeypatch.setenv("NIARB_DATA_DIR", str(tmp_path / "data"))
    import server as server_mod

    importlib.reload(server_mod)
    return server_mod


def test_applicable_endpoint_reports_the_guards(server, rest_path):
    info = asyncio.run(server.denoising_applicable(path=rest_path))
    assert info["is_4d"] is True and info["n_timepoints"] == 36
    assert info["tr_s"] == 2.0 and info["tr_source"] in ("header", "pixdim")
    assert info["can_bandpass"] is True and info["nyquist_hz"] == 0.25
    assert info["min_timepoints_for_bandpass"] == 34
    assert "compcor" in info["available_confounds"]
    json.dumps(info)


def test_run_endpoint_returns_422_above_nyquist(server, rest_path):
    from fastapi import HTTPException

    with pytest.raises(HTTPException) as exc:
        asyncio.run(server.run_denoising({
            "file_path": rest_path,
            "bandpass": {"enabled": True, "low_hz": 0.01, "high_hz": 0.6},
        }))
    assert exc.value.status_code == 422
    assert exc.value.detail["error"] == "nyquist"
    assert "Nyquist" in exc.value.detail["message"]


def test_run_endpoint_returns_422_without_a_tr(server, rest_path, tmp_path):
    from fastapi import HTTPException

    img, data = _load(rest_path)
    bad = nib.Nifti1Image(data, img.affine)
    bad.header.set_zooms(tuple(float(z) for z in img.header.get_zooms()[:3]) + (0.0,))
    path = tmp_path / "no_tr.nii.gz"
    nib.save(bad, str(path))
    server.core._register_output_root(tmp_path)

    with pytest.raises(HTTPException) as exc:
        asyncio.run(server.run_denoising({"file_path": str(path)}))
    assert exc.value.status_code == 422
    assert exc.value.detail["error"] == "tr_required"


def _run_to_completion(server, config):
    """Start a run and poll it in ONE event loop, the way the app does."""
    async def _main():
        task = await server.run_denoising(config)
        for _ in range(1200):
            status = await server.denoising_status(task["task_id"])
            if status["status"] in ("completed", "failed"):
                return task["task_id"], status
            await asyncio.sleep(0.1)
        raise AssertionError("denoising never finished")

    return asyncio.run(_main())


def test_end_to_end_over_the_api(server, rest_path, tmp_path):
    out_dir = tmp_path / "denoised"
    task_id, status = _run_to_completion(server, {
        "file_path": rest_path,
        "output_dir": str(out_dir),
        "outliers": {"policy": "flag"},
        "qc": True,
    })
    assert status["status"] == "completed", status.get("message")
    assert Path(status["output_path"]).exists()
    assert status["changed"]["identical"] is False
    assert status["metrics"]["variance_reduction_pct"] > 0
    json.dumps(status)

    qc = asyncio.run(server.denoising_qc(task_id))
    assert qc["status"] == "ok", qc.get("error")
    assert "outliers" in qc
    for plot in qc["plots"]:
        assert plot["url"].startswith(f"/plots/{task_id}/qc_denoising_")
        served = server.PLOTS_DIR / task_id / plot["url"].rsplit("/", 1)[1]
        assert served.exists() and served.stat().st_size > 5 * 1024


def test_run_is_recorded_with_a_runnable_snippet(server, rest_path, tmp_path):
    from reproducibility.session import get_current_session, reset_session

    reset_session()
    _task_id, status = _run_to_completion(server, {
        "file_path": rest_path,
        "output_dir": str(tmp_path / "rec"),
        "outliers": {"policy": "flag"},
        "qc": False,
    })
    assert status["status"] == "completed", status.get("message")

    actions = [a for a in get_current_session().actions if a.kind == "denoise"]
    assert len(actions) == 1, "the run must be recorded exactly once"
    action = actions[0]
    code = action.params["code"]
    assert "nilearn.signal" in code or "from nilearn.signal import clean" in code
    assert 'filter=' in code and 'extrapolate=False' in code
    assert "t_r=2.0" in code
    assert action.params["tr_source"] in ("header", "pixdim")
    assert action.metrics["variance_reduction_pct"] > 0
    assert action.outputs and Path(action.outputs[0]).exists()

    from reproducibility import codegen

    script = codegen.to_script(get_current_session())
    assert "signal.clean" in script or "from nilearn.signal import clean" in script
    compile(script, "generated.py", "exec")     # the emitted script must parse
