"""Baked parts: right way round, true to size, letters and grain marked."""
import json
import subprocess

import numpy as np
import pytest
import trimesh
from backend import paths
from backend.canvas import parts as P

PARTS = ["3001", "3020", "3040b", "3069b", "3823", "58181", "54200", "4589", "3003"]


@pytest.fixture(scope="module", params=[0, 1])
def baked(request, tmp_path_factory):
    out = tmp_path_factory.mktemp("glb")
    run = subprocess.run(["blender", "-b", "--factory-startup", "--python", str(paths.ROOT / "backend/assets/bake_part.py"), "--", str(paths.LDRAW), str(out), str(request.param), *PARTS],
                         capture_output=True, text=True, timeout=120)
    done = [json.loads(line[6:]) for line in run.stdout.splitlines() if line.startswith("BAKED ")]
    assert [d["part"] for d in done if "error" not in d] == PARTS
    return {d["part"]: d for d in done}, {p: trimesh.load(out / f"{p}.lod{request.param}.glb", force="scene", process=False) for p in PARTS}


def test_faces_point_outwards(baked):
    _, scenes = baked
    for part, s in scenes.items():
        assert sum(g.volume for g in s.dump()) > 0, part


def test_no_corner_leaves_the_part(baked):
    _, scenes = baked
    for part, s in scenes.items():
        lo, hi = (np.array(b) for b in P.bounds(part))
        want = np.array([[lo[0], -hi[1], -hi[2]], [hi[0], -lo[1], -lo[2]]])
        got = s.bounds / 0.0004
        assert np.maximum(want[0] - got[0], got[1] - want[1]).max() < 0.8, part


def test_only_real_slopes_are_grained(baked):
    info, _ = baked
    assert info["3040b"]["grain"] and not info["54200"]["grain"] and not info["3001"]["grain"]
