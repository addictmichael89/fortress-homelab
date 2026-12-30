#!/bin/bash
# Everything BrickForge needs, from an empty folder. Safe to run again: what is already there is kept.
# Needs: git, curl, unzip, Python 3.14, Node 22 or newer, and Blender (it turns the part drawings into 3D). About 3 GB of disk.
set -euo pipefail
cd "$(dirname "$0")"
for tool in git curl unzip npm blender; do command -v "$tool" > /dev/null || { echo "Please install $tool first."; exit 1; }; done
PY=${PYTHON:-python3.14}; command -v "$PY" > /dev/null || { echo "Please install Python 3.14, or name yours: PYTHON=python3 ./setup.sh"; exit 1; }

echo "1/6 Python packages"
[ -x .venv/bin/python ] || "$PY" -m venv .venv
.venv/bin/python -m pip install -q -r requirements.txt

echo "2/6 Skridtvis, the physics base (Apache 2.0)"
if [ ! -d vendor/skridtvis ]; then
  git clone -q https://github.com/Skridtvis/skridtvis vendor/skridtvis
  git -C vendor/skridtvis checkout -q d3d3c47048e0989d89e0085984a7c28df6c1b0fb
fi

echo "3/6 LDraw part library (CC BY 4.0)"
mkdir -p data/ldraw
[ -s data/ldraw/complete.zip ] || curl -fL --progress-bar -o data/ldraw/complete.zip https://library.ldraw.org/library/updates/complete.zip
[ -d data/ldraw/ldraw/parts ] || unzip -q data/ldraw/complete.zip -d data/ldraw
[ -s data/ldraw/unofficial.json ] || .venv/bin/python tools/fetch_unofficial.py          # the newest parts, not yet checked by LDraw

echo "4/6 Rebrickable's lists of sets and parts"
.venv/bin/python -m backend.ledger.cli refresh

echo "5/6 Light and surfaces (Poly Haven and ambientCG, CC0)"
.venv/bin/python tools/fetch_surfaces.py > /dev/null
[ -s data/textures/grain_n.webp ] || .venv/bin/python tools/make_wear_atlas.py

echo "6/6 The page"
(cd frontend && npm ci --no-fund --no-audit --loglevel=error && npm run build)

echo "Done. Start it with ./start.sh and open http://localhost:9390"
