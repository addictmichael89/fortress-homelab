"""What is known about one part's shape: its size, its joints, its weight. Everything is in the LDraw frame, in LDU.

The shapes and joints come from bricklayer-sdk (BrickWright), with the corrections Skridtvis makes to them.
"""
from __future__ import annotations

import re
import sys
from dataclasses import replace
from functools import lru_cache

import numpy as np

from backend import paths

sys.path[:0] = [p for p in (str(paths.SKRIDTVIS / "server"), str(paths.SKRIDTVIS / "server" / "check")) if p not in sys.path]
import check as skridtvis  # noqa: E402  (its import mends the part data before any part is read)

import bricklayer as bl  # noqa: E402
from bricklayer.ldraw.conversion import LDRAW_TO_STUD, LDrawVec  # noqa: E402
from bricklayer.ldraw import meshes, partdata  # noqa: E402
from bricklayer.ldraw.meshes import Mesh  # noqa: E402
from bricklayer.ldraw.partdata import record  # noqa: E402

# Round pin holes the part data leaves out: part -> the part whose upright hole sits in the same place, and one with a plain pin hole.
# 87081: LEGO's own camera (set 10698, book 1, page 14) hangs this brick on a pin.
PIN_HOLES = {"87081": ("3941", "3700")}

# Plants with one round foot: the tube is the one from inside a 2 x 2 brick (radius 6.3 and 7.7), so it also grips between four studs.
# Set 10698, book 1, pages 55 and 61 put 4727 there.
FOUR_STUD_FEET = {"4727", "98262"}


def _add_joints():
    """The connectors are worked out once per part and kept, so the missing ones go in through the same door."""
    from functools import cached_property

    from bricklayer.geometry.connections import Connector
    from bricklayer.ldraw.partdata import PartRecord
    old = PartRecord.__dict__["_connectors_raw_frame"]
    work_out = old.func

    def more(self):
        have = work_out(self)
        if self.part_id in FOUR_STUD_FEET:
            foot = record("3003")._connectors_raw_frame
            return (*have, *(c for c in foot if c.type.name == "antistud"))
        if self.part_id not in PIN_HOLES:
            return have
        place, plain = PIN_HOLES[self.part_id]
        there = next(c for c in record(place)._connectors_raw_frame if c.type.name == "axle_hole")
        hole = next(c for c in record(plain)._connectors_raw_frame if c.type.name == "pin_hole")
        return (*have, Connector(hole.type, there.position, there.axis, there.side, hole.length))
    new = cached_property(more)
    for mark in ("figures", "to_the_tip"):                 # Skridtvis's own marks that its corrections are in
        setattr(new, mark, getattr(old, mark, False))
    new.__set_name__(PartRecord, "_connectors_raw_frame")
    PartRecord._connectors_raw_frame = new


_add_joints()

# Shapes the part data knows nothing of: those the author of a kit drew (they come in with the kit, ledger/shelf.py), and those LDraw's own library has
# but the part data does not have yet. They are measured from their drawing here; nothing clicks onto them.
OWN = re.compile(r"mb?[0-9a-f]+_\d+_\d+")


def _own_file(ldraw_id: str):
    return paths.LDRAW / "parts" / f"{ldraw_id}.dat"


@lru_cache(maxsize=1)
def _drawn() -> frozenset[str]:
    """Everything LDraw has a drawing of."""
    return frozenset(f.name[:-4].lower() for f in (paths.LDRAW / "parts").glob("*.dat"))


def _only_drawn(part_id: str) -> bool:
    if OWN.fullmatch(part_id):
        return _own_file(part_id).exists()
    return part_id in _drawn() and part_id not in _LISTED


@lru_cache(maxsize=256)
def _own_mesh(ldraw_id: str) -> Mesh:
    from backend.assets.ldraw import Library
    faces = [t[:3] for some in _own_library(Library).triangles(ldraw_id).values() for t in some]
    if not faces:
        raise ValueError(f"{ldraw_id} is an empty drawing")
    points, index = np.unique(np.round(np.array(faces, float).reshape(-1, 3), 3), axis=0, return_inverse=True)
    return Mesh(points, index.reshape(-1, 3).astype(np.int32))


@lru_cache(maxsize=1)
def _own_library(library):
    return library(paths.LDRAW)


_LISTED = frozenset(partdata.part_ids())


class _Catalogue(frozenset):
    """The part data's own list, and any drawing that is here besides."""

    def __contains__(self, part_id):
        return super().__contains__(part_id) or isinstance(part_id, str) and _only_drawn(part_id)


def _add_own_shapes():
    look_up, read = partdata._merged, meshes.MeshStore.read
    listed = _Catalogue(_LISTED)
    partdata.part_ids = lambda: listed
    described, plain = partdata.taxonomy, partdata.taxonomy("3005")
    partdata.taxonomy = lambda part_id: replace(plain, name=label(part_id), category="Other") if _only_drawn(part_id) else described(part_id)

    def merged(part_id, files):
        if not _only_drawn(part_id):
            return look_up(part_id, files)
        lo, hi = _own_mesh(part_id).bounds
        return {"bbox": [lo.tolist(), hi.tolist()]}
    partdata._merged = merged
    meshes.MeshStore.read = lambda store, part_id: _own_mesh(part_id) if _only_drawn(part_id) else read(store, part_id)


_add_own_shapes()


def _first_line(ldraw_id: str) -> str:
    with open(_own_file(ldraw_id), encoding="utf-8", errors="replace") as f:
        return re.sub(r"\s+", " ", f.readline()[1:]).strip()


def label(ldraw_id: str) -> str:
    """What to call a part the catalogue has no name for."""
    if OWN.fullmatch(ldraw_id):
        return _first_line(ldraw_id).capitalize() + " (made by the author)"
    return _first_line(ldraw_id).lstrip("~=_ ") if _only_drawn(ldraw_id) else ldraw_id


@lru_cache(maxsize=None)
def twin(ldraw_id: str) -> str | None:
    """The part to use for a number there is no shape for: the same brick without its print, or under the number LDraw keeps it by."""
    bare = re.sub(r"^(?:bl|rename)_", "", ldraw_id)
    tries = [bare, bare.removesuffix("tex"), re.sub(r"(?<=\d)[a-z]$", "", bare.removesuffix("tex"))]
    plain = re.search(r"(?:^|[ -])(\d{2,}[a-z]?)(?:[pcd]\w*)?$", ldraw_id)
    tries += [plain[1]] if plain else []
    tries += [t + v for t in tries[-2:] if t.isdigit() for v in "abc"]
    return next((t for t in tries if t != ldraw_id and known(t)), None)


def moved(ldraw_id: str) -> str:
    """LDraw leaves a note where a part got another number."""
    for _ in range(4):
        if ldraw_id in _LISTED or OWN.fullmatch(ldraw_id) or ldraw_id not in _drawn():
            break
        to = re.match(r"~Moved to (\S+)", _first_line(ldraw_id), re.I)
        if not to:
            break
        ldraw_id = to[1].lower().removesuffix(".dat")
    return ldraw_id


ABS_G_PER_MM3 = 1.05e-3
WALL_MM = 1.2
CLOTH_MM = 0.25
CLOTH = re.compile(r"(Sail|Sheet (Fabric|Plastic)|(Minifig|Figure \w+) Cape|String|Rope)\b")          # how LDraw names what is not moulded
LDU_MM = 0.4
_TO_LDRAW = LDRAW_TO_STUD.transpose.array.astype(float)


@lru_cache(maxsize=None)
def known(ldraw_id: str | None) -> bool:
    if not ldraw_id:
        return False
    if _only_drawn(ldraw_id):
        return True
    try:
        return bool(bl.part_exists(ldraw_id))
    except Exception:
        return False


class Joints:
    """The part's connectors as arrays: point, axis, side, sliding reach (all LDU, LDraw frame) and the connector objects."""

    def __init__(self, raw):
        self.raw = raw
        self.type = [c.type.name for c in raw]
        self.at = np.array([LDrawVec.from_position(c.position).array for c in raw], float).reshape(-1, 3)
        self.axis = np.array([[float(v) for v in c.axis] for c in raw], float).reshape(-1, 3) @ _TO_LDRAW.T
        self.reach = np.array([float(c.length) * 20 for c in raw], float)

    def __len__(self):
        return len(self.raw)


@lru_cache(maxsize=None)
def joints(ldraw_id: str) -> Joints:
    return Joints(record(ldraw_id)._connectors_raw_frame if known(ldraw_id) else ())


@lru_cache(maxsize=None)
def bounds(ldraw_id: str) -> tuple[np.ndarray, np.ndarray] | None:
    """The part's box (low, high), studs and all. LDraw's y points down, so low y is the top."""
    if not known(ldraw_id):
        return None
    b = record(ldraw_id).ldraw_bounds
    return (b[0].array.astype(float), b[1].array.astype(float)) if b else None


@lru_cache(maxsize=None)
def cloth(ldraw_id: str) -> bool:
    """A sail, a cape or a string: it gives way instead of running into a brick."""
    return _own_file(ldraw_id).exists() and bool(CLOTH.match(_first_line(ldraw_id)))


@lru_cache(maxsize=None)
def solid(ldraw_id: str) -> tuple[float, np.ndarray]:
    """(weight in newtons, centre of mass in LDU).

    LDraw meshes are often open, so a volume cannot be read off them. A moulded part is a wall about 1.2 mm thick, so half its
    surface times that wall is its plastic: 2.5 g for a 2 x 4 brick, which weighs 2.3 g on a scale. The hull is the ceiling.
    A sail or a cape is thin cloth.
    """
    mesh = record(ldraw_id).collision_mesh
    v, f = np.asarray(mesh.vertices, float), np.asarray(mesh.faces, int)
    tri = v[f]
    area = np.linalg.norm(np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0]), axis=1) / 2
    total = area.sum()
    if total <= 0:
        lo, hi = bounds(ldraw_id)
        return 0.002, (lo + hi) / 2
    centre = (tri.mean(axis=1) * area[:, None]).sum(axis=0) / total
    mm3 = total * LDU_MM ** 2 / 2 * (CLOTH_MM if cloth(ldraw_id) else WALL_MM)
    size = (v.max(axis=0) - v.min(axis=0)) * LDU_MM
    mm3 = min(mm3, float(np.prod(np.maximum(size, 0.5))))
    return mm3 * ABS_G_PER_MM3 * 9.81e-3, centre


_CLASS = {"open_stud": "stud", "tube": "antistud", "post": "antistud"}


@lru_cache(maxsize=65536)
@lru_cache(maxsize=None)
def current(ldraw_id: str) -> str:
    """The name LDraw gives this part today. A renamed part's old file says "~Moved to" or "=" and holds nothing but the new one, in place."""
    file = paths.LDRAW / "parts" / f"{ldraw_id}.dat"
    if not file.is_file():
        return ldraw_id
    lines = file.read_text(encoding="utf-8", errors="replace").splitlines()
    drawn = [t for t in map(str.split, lines) if t and t[0] != "0"]
    if not lines[0].startswith(("0 ~Moved to", "0 =")) or len(drawn) != 1 or drawn[0][0] != "1" or len(drawn[0]) != 15:
        return ldraw_id
    new = drawn[0][14].lower().removesuffix(".dat")
    if [float(x) for x in drawn[0][2:14]] != [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1] or not known(new):
        return ldraw_id
    return current(new)


def same_fit(a: str | None, b: str | None) -> bool:
    """Whether two parts fill the same space and offer the same studs, so one can stand in for the other."""
    if not a or not b:
        return False
    if a == b:
        return True
    ba, bb = bounds(a), bounds(b)
    if ba is None or bb is None or max(np.abs(ba[0] - bb[0]).max(), np.abs(ba[1] - bb[1]).max()) > 1.0:
        return False

    def studs(p):
        j = joints(p)
        return {(_CLASS.get(t, t), *np.round(at).astype(int)) for t, at in zip(j.type, j.at) if _CLASS.get(t, t) in ("stud", "antistud")}

    return {s for s in studs(a) if s[0] == "stud"} == {s for s in studs(b) if s[0] == "stud"}
