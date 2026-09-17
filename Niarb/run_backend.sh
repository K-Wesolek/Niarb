#!/usr/bin/env bash
# Launch the Niarb backend.
#
# There is exactly ONE supported interpreter: ./.venv (Python 3.10), pinned by
# backend/requirements.txt. Never run the backend on the system interpreter --
# see the header of backend/requirements.txt for why.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
PY="$ROOT/.venv/bin/python"

if [ ! -x "$PY" ]; then
  echo "ERROR: $PY not found." >&2
  echo "       Create the venv first (see backend/requirements.txt header):" >&2
  echo "         /usr/bin/python3.10 -m venv --without-pip .venv" >&2
  echo "         curl -sS https://bootstrap.pypa.io/pip/get-pip.py | .venv/bin/python" >&2
  echo "         .venv/bin/python -m pip install -r backend/requirements.txt" >&2
  exit 1
fi

if ! "$PY" -c "import fastapi, uvicorn, numpy, nibabel, nilearn" >/dev/null 2>&1; then
  echo "ERROR: $PY is missing required packages." >&2
  echo "       Run: $PY -m pip install -r backend/requirements.txt" >&2
  exit 1
fi

cd "$ROOT/backend"
exec "$PY" server.py
