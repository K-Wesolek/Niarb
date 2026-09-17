"""The Resources tab's outbound-link route (TASKS P6-2).

Niarb never fetches anything itself; it hands an allow-listed https link to the
user's browser. These tests pin the allow-list and make sure the refusals are
refusals, not silent successes. ``subprocess.Popen`` is patched throughout — no
browser is ever launched by the suite.
"""
import asyncio
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

BACKEND_DIR = Path(__file__).parent.parent
sys.path.insert(0, str(BACKEND_DIR))

import api.system as system_mod  # noqa: E402
from api.system import ALLOWED_LINK_HOSTS, open_url  # noqa: E402


@pytest.fixture
def spawned(monkeypatch):
    """Capture what would have been handed to the OS opener."""
    calls: list[list[str]] = []
    monkeypatch.setattr(system_mod.subprocess, "Popen", lambda cmd, *a, **k: calls.append(cmd))
    return calls


def call(url):
    return asyncio.run(open_url({"url": url}))


def test_open_url_rejects_unlisted_host(spawned):
    with pytest.raises(HTTPException) as exc:
        call("https://evil.example.com/pwn")
    assert exc.value.status_code == 403
    assert "allow-list" in str(exc.value.detail)
    assert spawned == [], "an unlisted host must never reach the OS opener"


def test_open_url_rejects_non_https(spawned):
    for url in ("http://fsl.fmrib.ox.ac.uk/", "file:///etc/passwd", "/etc/passwd"):
        with pytest.raises(HTTPException) as exc:
            call(url)
        assert exc.value.status_code == 400
    assert spawned == []


def test_open_url_rejects_a_lookalike_host(spawned):
    """`fsl.fmrib.ox.ac.uk.evil.com` must not pass as `fsl.fmrib.ox.ac.uk`."""
    with pytest.raises(HTTPException) as exc:
        call("https://fsl.fmrib.ox.ac.uk.evil.com/")
    assert exc.value.status_code == 403
    assert spawned == []


def test_open_url_requires_a_url(spawned):
    with pytest.raises(HTTPException) as exc:
        asyncio.run(open_url({}))
    assert exc.value.status_code == 400


def test_open_url_opens_an_allow_listed_link(spawned):
    result = call("https://fsl.fmrib.ox.ac.uk/fsl/docs/")
    assert result["opened"] is True
    assert len(spawned) == 1
    assert "https://fsl.fmrib.ox.ac.uk/fsl/docs/" in spawned[0]


def test_every_tool_in_the_resources_list_is_reachable():
    """The six tools the Resources tab describes must all be openable."""
    for host in (
        "fsl.fmrib.ox.ac.uk",       # FSL
        "www.fil.ion.ucl.ac.uk",    # SPM
        "fmriprep.org",             # fMRIPrep
        "web.conn-toolbox.org",     # CONN
        "www.nitrc.org",            # MRIcroGL
        "afni.nimh.nih.gov",        # AFNI
    ):
        assert host in ALLOWED_LINK_HOSTS


def test_allow_list_is_https_documentation_hosts_only():
    """No wildcards, no schemes, no paths — bare hostnames only."""
    for host in ALLOWED_LINK_HOSTS:
        assert "/" not in host and "*" not in host and ":" not in host
        assert host == host.lower()
