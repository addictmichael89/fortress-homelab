"""What in a build can move: wheels on their pins, doors on their hinges, propellers, arms.

Bricks held by studs or by a crossed axle form stiff lumps. Two lumps that meet only along one line, by pins, round axles, clips,
hinges or balls, can turn on that line. The biggest lump stands still and the others hang from it like branches of a tree.
"""
from __future__ import annotations

from collections import Counter, deque

import numpy as np

from backend.canvas import parts as P
from backend.canvas import referee
from backend.canvas.model import Brick
from backend.canvas.referee import STUDLIKE

STIFF = {frozenset(("axle", "axle_hole")), frozenset(("axle_hole", "bar")), frozenset(("other",))}
STEP = 15.0


class _Groups:
    def __init__(self, n):
        self.up = list(range(n))

    def root(self, k):
        while self.up[k] != k:
            self.up[k] = self.up[self.up[k]]
            k = self.up[k]
        return k

    def join(self, a, b):
        self.up[self.root(a)] = self.root(b)


def _one_line(joints) -> bool:
    at, way = joints[0].at, joints[0].axis
    for j in joints[1:]:
        off = j.at - at
        if abs(float(j.axis @ way)) < 0.99 or np.linalg.norm(off - way * float(off @ way)) > 1.5:
            return False
    return True


def _turn(axis, degrees) -> np.ndarray:
    a, (x, y, z) = np.radians(degrees), axis
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) + np.sin(a) * k + (1 - np.cos(a)) * k @ k


def _boxes(bricks):
    lo, hi = [], []
    for b in bricks:
        c = referee._corners(b.ldraw_id) @ b.rot.T + b.pos
        lo.append(c.min(axis=0))
        hi.append(c.max(axis=0))
    return np.array(lo), np.array(hi)


def moves(bricks: list[Brick], names: dict[str, str]) -> list[dict]:
    """Every joint that can turn: its line, the bricks that go round with it, what it hangs from, and how far it gets before it hits something."""
    known = [b for b in bricks if P.known(b.ldraw_id)]
    if len(known) < 2:
        return []
    with referee._LOCK:
        placed = referee.placements(known)
        bodies = [p.collision_body for p in placed]
        pairs = sorted({tuple(sorted(p)) for p in (*referee.joined(placed), *referee.holding(placed))})
        joints = referee.joints_of(known, placed, pairs)
        touching = referee.touching([b.ldraw_id for b in known], bodies, referee._groups(len(known), pairs))[0]
    g = _Groups(len(known))
    free = []
    for j in joints:
        (g.join(j.a, j.b) if j.kind <= STUDLIKE or j.kind in STIFF else free.append(j))
    for a, b in touching:
        g.join(a, b)
    for j in free:                                 # a tyre grips its rim
        if any(names.get(known[k].ldraw_id, "").lower().startswith(("tyre", "tire")) for k in (j.a, j.b)):
            g.join(j.a, j.b)
    while True:                                    # two pins side by side are stiff; fusing those lumps can make others stiff in turn
        between: dict[tuple[int, int], list] = {}
        for j in free:
            a, b = g.root(j.a), g.root(j.b)
            if a != b:
                between.setdefault((min(a, b), max(a, b)), []).append(j)
        stuck = [k for k, js in between.items() if not _one_line(js)]
        if not stuck:
            break
        for a, b in stuck:
            g.join(a, b)
    lumps: dict[int, list[int]] = {}
    for k in range(len(known)):
        lumps.setdefault(g.root(k), []).append(k)
    near: dict[int, list[tuple[int, list]]] = {}
    for (a, b), js in between.items():
        near.setdefault(a, []).append((b, js))
        near.setdefault(b, []).append((a, js))
    # A lump that hangs on two others by different lines is a linkage; turning one joint of it would tear the other.
    parent: dict[int, tuple[int, list] | None] = {}
    tied: set[int] = set()
    for start in sorted(lumps, key=lambda r: -len(lumps[r])):
        if start in parent:
            continue
        parent[start] = None
        queue = deque([start])
        while queue:
            a = queue.popleft()
            for b, js in near.get(a, ()):
                if b not in parent:
                    parent[b] = (a, js)
                    queue.append(b)
                elif (parent[a] is None or parent[a][0] != b) and not (parent[a] and _one_line([*parent[a][1], *js])):
                    for end in (a, b):
                        while parent.get(end):
                            tied.add(end)
                            end = parent[end][0]
    below: dict[int, list[int]] = {}
    for k, up in parent.items():
        if up:
            below.setdefault(up[0], []).append(k)

    def branch(k):
        return [i for r in [k] for i in lumps[r]] + [i for c in below.get(k, ()) for i in branch(c)]

    lo, hi = _boxes(known)
    out, at_joint = [], {}
    for k, up in parent.items():
        if not up or k in tied:
            continue
        js = up[1]
        axis = js[0].axis / np.linalg.norm(js[0].axis)
        mid = np.mean([j.at for j in js], axis=0)
        ids = branch(k)
        low, high = _limits(known, placed, bodies, ids, lumps[up[0]], mid, axis, lo, hi)
        if low == high:
            continue
        words = " ".join(names.get(known[i].ldraw_id, "").lower() for i in lumps[k])
        round_ = low <= -180 and high >= 180
        kind = "wheel" if any(w in words for w in ("wheel", "tyre", "tire")) else "rotor" if any(w in words for w in ("propeller", "rotor", "blade")) and round_ else "hinge" if not round_ else "turn"
        ident = known[min(lumps[k], key=lambda i: known[i].id)].id
        at_joint[k] = ident
        lead = max(lumps[k], key=lambda i: float(np.prod(hi[i] - lo[i])))
        out.append({"id": ident, "root": k, "up": up[0], "kind": kind, "name": known[lead].submodel if len(ids) > 3 and Counter(known[i].submodel for i in ids).most_common(1)[0][1] == len(ids) and known[lead].submodel != "main"
                    else names.get(known[lead].ldraw_id, known[lead].ldraw_id), "at": mid.round(3).tolist(), "axis": axis.round(5).tolist(), "bricks": [known[i].id for i in ids], "low": low, "high": high})
    for m in out:
        above = m.pop("up")
        while above not in at_joint and parent.get(above):       # what it hangs from may be a joint that cannot turn
            above = parent[above][0]
        m["parent"] = at_joint.get(above)
        m.pop("root")
    order = {"wheel": 0, "rotor": 1, "hinge": 2, "turn": 3}
    return sorted(out, key=lambda m: (order[m["kind"]], -len(m["bricks"])))


def angle(track: dict, t: float, seconds: float) -> float:
    """Degrees at time t: whole turns through the clip plus a smooth walk from key to key. The page does the same sum."""
    a = 360.0 * track.get("turns", 0) * t / seconds
    keys = sorted(track.get("keys", []), key=lambda k: k["t"])
    if not keys:
        return a
    if t <= keys[0]["t"]:
        return a + keys[0]["deg"]
    for p, q in zip(keys, keys[1:]):
        if t <= q["t"]:
            x = (t - p["t"]) / max(q["t"] - p["t"], 1e-6)
            return a + p["deg"] + (q["deg"] - p["deg"]) * x * x * (3 - 2 * x)
    return a + keys[-1]["deg"]


def pose(joints: list[dict], clip: dict, t: float) -> dict[str, tuple[np.ndarray, np.ndarray]]:
    """brick id -> (turn, shift) at time t, for every brick that a joint carries. A door handle goes with its door."""
    tracks = {k["joint"]: k for k in clip["tracks"]}
    by = {j["id"]: j for j in joints}
    done: dict[str, tuple[np.ndarray, np.ndarray]] = {}

    def total(i):
        if i not in done:
            j = by[i]
            at, r = np.array(j["at"]), _turn(np.array(j["axis"]), angle(tracks[i], t, clip["seconds"])) if i in tracks else np.eye(3)
            shift = at - r @ at
            if j["parent"] in by:
                r0, s0 = total(j["parent"])
                r, shift = r0 @ r, r0 @ shift + s0
            done[i] = r, shift
        return done[i]
    out = {}
    for j in sorted(joints, key=lambda j: -len(j["bricks"])):       # the innermost joint writes last
        for b in j["bricks"]:
            out[b] = total(j["id"])
    return out


def _limits(known, placed, bodies, moving, base, at, axis, lo, hi) -> tuple[float, float]:
    """How far it turns either way, in steps, before it runs into the lump it hangs on."""
    mine = set(moving)
    c = np.array([(lo[i] + hi[i]) / 2 for i in moving])
    r = max(np.linalg.norm(hi[i] - lo[i]) / 2 + np.linalg.norm(p - at) for i, p in zip(moving, c))
    others = [i for i in base if i not in mine and np.linalg.norm(np.clip(at, lo[i], hi[i]) - at) < r]
    if not others:
        return -180.0, 180.0
    first = _hits(known, moving, others, np.eye(3), at)
    ends = []
    for way in (-1, 1):
        reach = 0.0
        while reach < 180 and _hits(known, moving, others, _turn(axis, way * (reach + STEP)), at) <= first:
            reach += STEP
        ends.append(way * reach)
    return ends[0], ends[1]


def _hits(known, moving, others, rot, at) -> int:
    """How many pairs overlap by more than a hair with the moving bricks turned. The mesh test is Skridtvis's own."""
    turned = [known[i].copy(pos=rot @ (known[i].pos - at) + at, rot=rot @ known[i].rot) for i in moving]
    lo, hi = _boxes(turned)
    lo2, hi2 = _boxes([known[i] for i in others])
    n = 0
    for k in range(len(turned)):
        close = ((lo[k] + 1 < hi2) & (hi[k] - 1 > lo2)).all(axis=1)
        for j in np.nonzero(close)[0]:
            n += _deep(turned[k], known[others[j]])
    return n


def _deep(a: Brick, b: Brick) -> bool:
    import fcl
    ma, mb = _mesh(a.ldraw_id), _mesh(b.ldraw_id)
    request, result = fcl.CollisionRequest(num_max_contacts=40, enable_contact=True), fcl.CollisionResult()
    fcl.collide(fcl.CollisionObject(ma, fcl.Transform(a.rot, a.pos)), fcl.CollisionObject(mb, fcl.Transform(b.rot, b.pos)), request, result)
    return any(c.penetration_depth > 1.2 for c in result.contacts)


_meshes: dict = {}


def _mesh(part: str):
    if part not in _meshes:
        import fcl
        from bricklayer.ldraw.partdata import record
        m = record(part).collision_mesh
        v, f = np.asarray(m.vertices, float), np.asarray(m.faces, int)
        b = fcl.BVHModel()
        b.beginModel(len(v), len(f))
        b.addSubModel(v, f)
        b.endModel()
        _meshes[part] = b
    return _meshes[part]
