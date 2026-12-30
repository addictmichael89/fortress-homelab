"""Where BrickForge keeps its files. BRICKFORGE_DATA points a test run at its own folder."""

import os
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SHARED = ROOT / "data"  # downloads and baked parts, the same for every run
DATA = Path(os.environ.get("BRICKFORGE_DATA", SHARED))  # the ledger and the projects

REBRICKABLE = SHARED / "rebrickable"
LDRAW = SHARED / "ldraw" / "ldraw"
OMR = SHARED / "omr"
GLB = SHARED / "assets_glb"
TEXTURES = SHARED / "textures"
HDRI = SHARED / "hdri"
SKRIDTVIS = ROOT / "vendor" / "skridtvis"
DIST = Path(os.environ.get("BRICKFORGE_DIST", ROOT / "frontend" / "dist"))

DB = DATA / "brickforge.sqlite"
PROJECTS = DATA / "projects"
TRAVEL_APP = SHARED / "travel" / "BrickForge.apk"
PICTURES = DATA / "pictures"
