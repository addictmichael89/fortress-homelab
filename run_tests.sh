#!/usr/bin/env bash
# Runs every test in here. The first three need only Python 3.10+. The router needs its packages:
#   python3 -m venv .venv && .venv/bin/pip install -r tools/model-router/requirements-dev.txt
set -euo pipefail
cd "$(dirname "$(readlink -f "$0")")"
PY="${PYTHON:-python3}"
[ -x .venv/bin/python ] && PY="$PWD/.venv/bin/python"
(cd tools/goal-lights && "$PY" -m unittest -q)
(cd tools/clean-guard && "$PY" -m unittest -q)
(cd tools/agent-board && "$PY" -m unittest discover -s tests -q)
if "$PY" -c "import fastapi, httpx, yaml, psutil, uvicorn, pytest_asyncio" 2>/dev/null; then
  (cd tools/model-router && "$PY" -m pytest -q)
else
  echo "SKIPPED: model-router tests, its packages are not installed (see the top of this file)"
fi
