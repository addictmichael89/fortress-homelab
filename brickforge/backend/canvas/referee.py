"""The referee: no AI in here. Do parts share space, is anything floating, and does gravity pull it apart?

Overlaps and joints are Skridtvis's own (exact meshes, BrickWright's joints). The statics are ours:

Every joint carries unknown forces, every brick must be in balance, and HiGHS looks for the set of forces that puts the least
strain on the worst joint. A stud can be pressed on any amount, but it pulls back at most 0.98 N (StableLego's figure).
Pull and press need no either-or switch: having both at one point only adds pull, which is the thing being kept small, so the
best answer never does. That makes it a plain linear program, solved exactly, without a mixed-integer search.
"""
from __future__ import annotations

import threading
import time
from dataclasses import dataclass, field
from functools import lru_cache

import highspy
import numpy as np
from scipy.sparse import coo_matrix
from scipy.spatial import ConvexHull, QhullError

from backend.canvas import parts as P
from backend.canvas.model import Brick

import bricklayer as bl
from bricklayer.geometry.connections import connectors_mate, mating_rule
from check import _crossing, _placement  # Skridtvis
from check.meet import joined, touching
from known_joints import brought, confirmed, holding
from known_joints.joints import examine
from bricklayer.geometry.collision import relative_pose

CLUTCH = 0.98           # newtons one stud holds before it lets go
MM = P.LDU_MM
STUDLIKE = {"stud", "open_stud", "antistud", "tube", "post"}
LEVEL = 3.0             # degrees a model may lean before it counts as tipping; wheels are seldom drawn level
DRAWN = 10.0            # the same for a set's own model file, which may draw a landing gear folded up: it rocks back onto its wheels
HOT = 0.7               # share of the limit from which a joint is called strained
GIANT = 4000            # bricks in one piece: from here on the solver never comes to an answer, and working out what to ask it takes minutes
PATIENCE = 3.0          # seconds for measuring how far the bricks of a model file run into each other
_LOCK = threading.Lock()   # BrickWright turns one shared copy of every shape while it compares


class Unanswered(RuntimeError):
    """The solver ran out of time on how a build carries its weight."""


# What the other joints take, rounded from what the parts do in the hand and not measured here: pull along the axis (N), bending (N mm), twisting about the axis (N mm).
JOINTS = {
    frozenset(("pin", "pin_hole")): (8.0, 150.0, 25.0),
    frozenset(("axle", "axle_hole")): (4.0, 150.0, 120.0),
    frozenset(("axle", "pin_hole")): (0.5, 120.0, 0.5),
    frozenset(("bar", "clip")): (3.0, 15.0, 3.0),
    frozenset(("axle_hole", "bar")): (2.0, 20.0, 2.0),
    frozenset(("towball", "towball_socket")): (6.0, 8.0, 8.0),
    frozenset(("ball_0_in", "ball_0_on")): (10.0, 25.0, 25.0),
}
OTHER = (6.0, 60.0, 20.0)


@dataclass
class Joint:
    a: int                  # for a stud joint: the brick whose stud it is
    b: int
    at: np.ndarray          # LDU
    axis: np.ndarray        # for a stud joint: the way the stud points
    kind: frozenset
    load: float = 0.0       # share of its limit in use


@dataclass
class Verdict:
    ok: bool
    parts: int
    collisions: list[dict] = field(default_factory=list)
    floating: list[list[str]] = field(default_factory=list)
    doubts: list[str] = field(default_factory=list)      # places the part data cannot settle: to look at, not a refusal
    unknown: list[str] = field(default_factory=list)
    unstable: list[str] = field(default_factory=list)    # bricks nothing can hold in balance: the model tips or drops them
    stress: dict[str, float] = field(default_factory=dict)
    max_stress: float = 0.0
    hot: list[dict] = field(default_factory=list)
    joints: int = 0
    grams: float = 0.0
    ms: dict[str, float] = field(default_factory=dict)

    def says(self) -> str:
        """One line per problem, for the builder agent and the log."""
        out = [f"{c['a']} and {c['b']} share the same space ({c['parts']})" for c in self.collisions]
        out += [f"floating, joined to nothing that stands: {', '.join(g[:8])}{' ...' if len(g) > 8 else ''}" for g in self.floating]
        if self.unstable:
            out.append(f"not in balance, it would tip or drop: {', '.join(self.unstable[:8])}")
        if self.max_stress > 1:
            out += [f"joint {h['a']}-{h['b']} is asked for {h['load']:.2f} times what it holds" for h in self.hot if h["load"] > 1][:8]
        return "\n".join(out) or "sound"


def _bricks_known(bricks):
    return [b for b in bricks if P.known(b.ldraw_id)], [b.id for b in bricks if not P.known(b.ldraw_id)]


@lru_cache(maxsize=None)
def _element(ldraw_id):
    return bl.Element(ldraw_id, bl.Color.WHITE)


def stiff(rot: np.ndarray) -> np.ndarray:
    """The turn a part is checked in. A model file may stretch or mirror a part to draw a hose or a flag; the check takes the nearest turn a real one can have."""
    if np.abs(rot @ rot.T - np.eye(3)).max() < 1e-6 and np.linalg.det(rot) > 0:
        return rot
    u, _, v = np.linalg.svd(rot)
    return u @ np.diag([1, 1, np.sign(np.linalg.det(u @ v))]) @ v


def placements(bricks):
    return [_placement(_element(b.ldraw_id), b.ldraw_id, b.pos, stiff(b.rot)) for b in bricks]


def clashes(bricks, placed, bodies, only=None) -> tuple[list[tuple[int, int]], list[tuple[int, int]]]:
    """(pairs that overlap, pairs that may only be rounding). `only`: just the pairs one of these bricks is in."""
    sure, maybe, seen = [], [], {}
    for i, j in _crossing(bodies, None, only) or ():
        found = examine(placed[i], placed[j], relative_pose(bodies[i], bodies[j]), seen)
        if found.allowed or confirmed(placed, i, j):
            continue
        (sure if found.sure else maybe).append((i, j))
    return sure, maybe


def joints_of(bricks, placed, pairs) -> list[Joint]:
    """Every single joint between the joined pairs, one per place."""
    world = {}

    def points(k):
        if k not in world:
            j = P.joints(bricks[k].ldraw_id)
            world[k] = (j, j.at @ bricks[k].rot.T + bricks[k].pos, j.axis @ bricks[k].rot.T)
        return world[k]

    out = []
    for i, k in pairs:
        (ja, pa, xa), (jb, pb, xb) = points(i), points(k)
        if not len(ja) or not len(jb):
            continue
        gap = np.linalg.norm(pa[:, None] - pb[None], axis=2)
        near = gap < 0.8 + ja.reach[:, None] + jb.reach[None]
        done: list[np.ndarray] = []
        for m, n in sorted(zip(*np.nonzero(near)), key=lambda t: gap[t]):
            kind = frozenset((ja.type[m], jb.type[n]))
            rule = mating_rule(ja.raw[m].type, jb.raw[n].type)
            if rule is None or abs(float(xa[m] @ xb[n])) < 0.99 and "ball" not in "".join(kind):
                continue
            stud = kind <= STUDLIKE
            if stud and (gap[m, n] > 0.8 or not (ja.type[m] in ("stud", "open_stud") or jb.type[n] in ("stud", "open_stud"))):
                continue
            if not stud and not connectors_mate(_world_connector(placed[i], ja, m), _world_connector(placed[k], jb, n)):
                continue
            at = pa[m] if stud else (pa[m] + pb[n]) / 2
            if any(np.linalg.norm(at - d) < 2 for d in done):
                continue
            done.append(at)
            if stud and ja.type[m] not in ("stud", "open_stud"):
                out.append(Joint(k, i, at, xb[n], kind))
            else:
                out.append(Joint(i, k, at, xa[m], kind))
        if not done:      # joined by a rule of Skridtvis's own (a hand, an arm): one stiff joint halfway
            out.append(Joint(i, k, (bricks[i].pos + bricks[k].pos) / 2, np.array([0.0, 1.0, 0.0]), frozenset(("other",))))
    return out


ROUND = {"3062", "3062a", "3062b"}      # a round 1x1 brick


def wedged(bricks) -> list[Joint]:
    """Round 1x1 bricks pressed down between four studs, as LEGO's own books do it: the foot is held by the sides of the studs around it."""
    out = []
    for k, b in enumerate(bricks):
        if b.ldraw_id not in ROUND:
            continue
        up, foot = b.rot @ np.array([0, -1.0, 0]), b.pos + b.rot @ np.array([0, 24.0, 0])
        for i, c in enumerate(bricks):
            if i == k or np.linalg.norm(c.pos - foot) > 400:
                continue
            j = P.joints(c.ldraw_id)
            mine = [n for n, t in enumerate(j.type) if t in ("stud", "open_stud")]
            if not mine:
                continue
            away, ways = j.at[mine] @ c.rot.T + c.pos - foot, j.axis[mine] @ c.rot.T
            high = away @ up
            flat = np.linalg.norm(away - high[:, None] * up, axis=1)
            if ((np.abs(high) < 4.5) & (np.abs(flat - 200 ** 0.5) < 0.5) & (ways @ up > 0.99)).sum() == 4:
                out.append(Joint(i, k, foot, up, frozenset(("stud", "antistud"))))
    return out


def _world_connector(placement, joints, n):
    from bricklayer.ldraw.partdata import record
    raw = record(placement.content.ldraw_id)
    return joints.raw[n].transformed(raw.ldraw_pose(placement.pose))


@lru_cache(maxsize=4096)
def _corners(ldraw_id: str) -> np.ndarray:
    """The mesh points of a part's hull that can touch a table, a few hundred at most."""
    v = np.unique(np.round(np.asarray(P.record(ldraw_id).collision_mesh.vertices, float), 2), axis=0)
    if len(v) > 400:
        ways = _DIRS
        v = v[np.unique(np.argmax(v @ ways.T, axis=0))]
    return v


_g = np.arange(600) + 0.5
_DIRS = np.column_stack([np.cos(np.pi * (1 + 5 ** 0.5) * _g) * np.sin(np.arccos(1 - 2 * _g / 600)), np.cos(np.arccos(1 - 2 * _g / 600)),
                         np.sin(np.pi * (1 + 5 ** 0.5) * _g) * np.sin(np.arccos(1 - 2 * _g / 600))])


@dataclass
class Rest:
    """How a model stands: which way is up, where it touches the table, how far it leans from the way it was drawn."""
    up: np.ndarray
    spots: dict[int, np.ndarray]
    lean: float


def rest(bricks, level=LEVEL) -> Rest:
    """Sets the model down. If its middle of weight is over what touches the table, that is how it stands. If not, it settles onto
    the side of its hull below that middle, as a real one would."""
    points = [_corners(b.ldraw_id) @ b.rot.T + b.pos for b in bricks]
    weights = [P.solid(b.ldraw_id) for b in bricks]
    total = sum(w for w, _ in weights)
    middle = sum(w * (b.rot @ c + b.pos) for b, (w, c) in zip(bricks, weights)) / total
    cloud = np.concatenate(points)

    def spots(up, height):
        out = {}
        a = np.linspace(0, 2 * np.pi, 9)[:-1]
        side = np.cross(up, [1.0, 0, 0])
        side /= np.linalg.norm(side)
        ways = np.outer(np.cos(a), np.cross(side, up)) + np.outer(np.sin(a), side)
        for k, s in enumerate(points):
            low = s[s @ -up > height - 1.2]
            if len(low):
                out[k] = low[np.unique(np.argmax(low @ ways.T, axis=0))]
        return out

    flat = np.array([0, -1.0, 0])
    flush = spots(flat, cloud[:, 1].max())
    feet = np.concatenate(list(flush.values()))[:, [0, 2]]
    if _inside(feet, middle[[0, 2]]):
        return Rest(flat, flush, 0.0)
    try:
        faces = ConvexHull(cloud).equations
    except QhullError:
        return Rest(flat, flush, 0.0)
    down = faces[faces[:, 1] > 1e-6]
    drop = -(down[:, :3] @ middle + down[:, 3]) / down[:, 1]        # how far below the middle each side of the hull is
    face = down[np.argmin(drop)]
    up = -face[:3] / np.linalg.norm(face[:3])
    lean = float(np.degrees(np.arccos(np.clip(-up[1], -1, 1))))
    if lean > level:
        return Rest(flat, flush, lean)
    return Rest(up, spots(up, float((cloud @ -up).max())), lean)


def _inside(feet, p) -> bool:
    try:
        return bool((ConvexHull(feet).equations @ [*p, 1] <= 1e-6).all())
    except (QhullError, ValueError):
        return False


def balance(bricks, joints: list[Joint], stand: Rest) -> tuple[list[int], float]:
    """Fills in every joint's load. Returns (bricks that cannot be held in balance, the worst load)."""
    n = len(bricks)
    weights = [P.solid(b.ldraw_id) for b in bricks]
    force = np.array([w[0] for w in weights])
    centre = np.array([b.rot @ w[1] + b.pos for b, w in zip(bricks, weights)]) * MM

    rows, cols, vals = [], [], []                 # balance: 6 rows a brick
    cost, low, high = [], [], []
    cap_r, cap_c, cap_v, caps, cap_joint = [], [], [], 0, []

    def var(c, lo, hi):
        cost.append(c)
        low.append(lo)
        high.append(hi)
        return len(cost) - 1

    def push(v, body, way, at, sign=1.0):
        """Unknown v pushes the body along `way` at the point `at` (mm)."""
        for k in range(3):
            if way[k]:
                rows.append(6 * body + k)
                cols.append(v)
                vals.append(sign * way[k])
        turn = np.cross(at - centre[body], way)
        for k in range(3):
            if turn[k]:
                rows.append(6 * body + 3 + k)
                cols.append(v)
                vals.append(sign * turn[k] / 10)      # in N cm, so forces and turns are of one size

    def twist(v, body, way, sign=1.0):
        for k in range(3):
            if way[k]:
                rows.append(6 * body + 3 + k)
                cols.append(v)
                vals.append(sign * way[k] / 10)

    worst = var(1.0, 0, highspy.kHighsInf)

    def cap(terms, limit, joint):
        """sum(terms) <= limit * worst"""
        nonlocal caps
        for v, c in terms:
            cap_r.append(caps)
            cap_c.append(v)
            cap_v.append(c / limit)
        cap_r.append(caps)
        cap_c.append(worst)
        cap_v.append(-1.0)
        cap_joint.append((joint, terms, limit))
        caps += 1

    inf = highspy.kHighsInf
    for q, j in enumerate(joints):
        axis = j.axis / np.linalg.norm(j.axis)
        side = np.cross(axis, [1.0, 0, 0] if abs(axis[0]) < 0.8 else [0, 1.0, 0])
        side /= np.linalg.norm(side)
        other = np.cross(axis, side)
        at = j.at * MM
        if j.kind <= STUDLIKE:
            for u, v in ((1, 1), (1, -1), (-1, 1), (-1, -1)):
                p = var(1e-5, 0, inf)                                   # pressed together, on the ring of plastic round the stud
                spot = at + (side * u + other * v) * 7 * MM
                push(p, j.b, axis, spot)
                push(p, j.a, axis, spot, -1)
                p = var(1e-3, 0, inf)                                   # held back by the stud's grip
                spot = at + (side * u + other * v) * 4.24 * MM
                push(p, j.b, axis, spot, -1)
                push(p, j.a, axis, spot)
                cap([(p, 1.0)], CLUTCH / 4, q)
            pull, bend, turn = None, None, CLUTCH * 6 * MM
        else:
            pull, bend, turn = JOINTS.get(j.kind, OTHER)
            for way, limit in ((axis, pull),):
                for sign in (1, -1):
                    p = var(1e-3, 0, inf)
                    push(p, j.b, way, at, sign)
                    push(p, j.a, way, at, -sign)
                    cap([(p, 1.0)], limit, q)
            for way in (side, other):
                for sign in (1, -1):
                    p = var(1e-3, 0, inf)
                    twist(p, j.b, way, sign)
                    twist(p, j.a, way, -sign)
                    cap([(p, 1.0)], bend, q)
        for way in (side, other):
            p = var(0, -inf, inf)
            push(p, j.b, way, at)
            push(p, j.a, way, at, -1)
        for sign in (1, -1):
            p = var(1e-4, 0, inf)
            twist(p, j.b, axis, sign)
            twist(p, j.a, axis, -sign)
            cap([(p, 1.0)], turn, q)
    up = stand.up
    along = np.cross(up, [1.0, 0, 0])
    along /= np.linalg.norm(along)
    for k, spots in stand.spots.items():
        for s in spots:
            push(var(0, 0, inf), k, up, s * MM)
        for way in (along, np.cross(along, up)):                        # it does not slide on the table
            push(var(1e-4, -inf, inf), k, way, spots.mean(axis=0) * MM)
    give = len(cost)
    for r in range(6 * n):                                              # what no joint can supply; dear, so only used when it must be
        for sign in (1.0, -1.0):
            v = var(1e3, 0, inf)
            rows.append(r)
            cols.append(v)
            vals.append(sign)

    m = 6 * n
    a = coo_matrix((np.concatenate([vals, cap_v]), (np.concatenate([rows, np.array(cap_r, int) + m]).astype(int), np.concatenate([cols, cap_c]).astype(int))),
                   shape=(m + caps, len(cost))).tocsc()
    need = np.zeros(m)
    for k in range(3):
        need[k::6] = force * up[k]                                      # what holds a brick must carry its weight, straight up
    lp = highspy.HighsLp()
    lp.num_col_, lp.num_row_ = len(cost), m + caps
    lp.col_cost_, lp.col_lower_, lp.col_upper_ = np.array(cost), np.array(low, float), np.array(high, float)
    lp.row_lower_ = np.concatenate([need, np.full(caps, -inf)])
    lp.row_upper_ = np.concatenate([need, np.zeros(caps)])
    lp.a_matrix_.format_ = highspy.MatrixFormat.kColwise
    lp.a_matrix_.start_, lp.a_matrix_.index_, lp.a_matrix_.value_ = a.indptr, a.indices, a.data
    h = highspy.Highs()
    h.setOptionValue("output_flag", False)
    h.setOptionValue("threads", 4)
    h.setOptionValue("solver", "ipm" if n > 40 else "simplex")
    h.setOptionValue("run_crossover", "off")
    h.setOptionValue("time_limit", 30.0)
    h.passModel(lp)
    h.run()
    if h.getModelStatus() != highspy.HighsModelStatus.kOptimal:
        raise Unanswered(f"The statics solver stopped without an answer: {h.modelStatusToString(h.getModelStatus())}")
    x = np.array(h.getSolution().col_value)
    for q, terms, limit in cap_joint:
        joints[q].load = max(joints[q].load, sum(x[v] * c for v, c in terms) / limit)
    left = np.abs(x[give::2] - x[give + 1::2]).reshape(n, 6).max(axis=1)
    fallen = [k for k in range(n) if left[k] > max(2e-4, 0.02 * force[k])]
    return fallen, float(x[worst])


def _box(b: Brick) -> tuple[np.ndarray, np.ndarray]:
    at = _corners(b.ldraw_id) @ b.rot.T + b.pos
    return at.min(axis=0), at.max(axis=0)


def _between(a: Brick, b: Brick) -> np.ndarray:
    """The middle of where the boxes of two bricks meet."""
    (low, high), (low2, high2) = _box(a), _box(b)
    return (np.maximum(low, low2) + np.minimum(high, high2)) / 2


def _held_cloth(bricks, bodies, soft, old) -> list[tuple[int, int]]:
    """A sail or a string hangs on everything it touches in its model file: on every corner, not on one."""
    out = set()
    boxes = [_box(b) for b in bricks] if soft else []
    for k in soft:
        low, high = boxes[k]
        for i, (low2, high2) in enumerate(boxes):
            if i != k and old[i] and (low2 < high + 1).all() and (high2 > low - 1).all():
                a, b = min(i, k), max(i, k)
                if touching([bricks[a].ldraw_id, bricks[b].ldraw_id], [bodies[a], bodies[b]], [0, 1])[0]:
                    out.add((a, b))
    return sorted(out)


def judge(bricks: list[Brick], statics=True, trusted: frozenset[str] = frozenset(), base: Verdict | None = None, changed: frozenset[str] = frozenset()) -> Verdict:
    """The whole answer for a build. `base` and `changed`: the answer before an edit and the bricks it touched, so that only those are
    compared again. `trusted`: bricks that came with a set's own model file. Between two of those a small overlap is how
    the file was drawn, and a touch without a known joint is a joint the part data lacks. Both are named, neither is a refusal."""
    t0 = time.perf_counter()
    known, unknown = _bricks_known(bricks)
    v = Verdict(ok=True, parts=len(bricks), unknown=unknown)
    if not known:
        v.ok = not bricks
        return v
    name = lambda k: known[k].id  # noqa: E731
    old = [b.id in trusted for b in known]
    with _LOCK:
        placed = placements(known)
        bodies = [p.collision_body for p in placed]
        fresh = {k for k, b in enumerate(known) if b.id in changed}
        sure, maybe = clashes(known, placed, bodies, fresh if base else None) if fresh or not base else ([], [])
        soft = [k for k, b in enumerate(known) if old[k] and P.cloth(b.ldraw_id)]
        sure = [(i, j) for i, j in sure if not (old[i] and old[j] and (i in soft or j in soft))]          # cloth lies around a brick
        drawn = [(i, j) for i, j in sure if old[i] and old[j]]
        if drawn:
            measured, _, left = brought.places(placed, drawn, until=time.monotonic() + PATIENCE)      # everybody else waits for this one
            bad, left = {(f.i, f.j) for f in measured if f.fails}, set(left)
            v.doubts += [f"{name(i)} runs into {name(j)}, as its file draws it; how far was not measured" if (i, j) in left else
                         f"{name(i)} runs a little into {name(j)}, as its file draws it" for i, j in drawn if (i, j) not in bad]
            sure = [e for e in sure if e not in drawn or e in bad]
        t1 = time.perf_counter()
        pairs = {tuple(sorted(p)) for p in (*joined(placed), *holding(placed))}
        joints = joints_of(known, placed, sorted(pairs))
        for j in wedged(known):
            pairs.add(tuple(sorted((j.a, j.b))))
            joints.append(j)
        for i, j in _held_cloth(known, bodies, soft, old):
            pairs.add((i, j))
            joints.append(Joint(i, j, _between(known[i], known[j]), np.array([0.0, 1.0, 0.0]), frozenset(("other",))))
        group = _groups(len(known), pairs)
        if trusted and max(group):
            for i, j in touching([b.ldraw_id for b in known], bodies, group)[0]:
                if old[i] and old[j]:
                    pairs.add((i, j))
                    joints.append(Joint(i, j, (known[i].pos + known[j].pos) / 2, np.array([0.0, 1.0, 0.0]), frozenset(("other",))))
                    v.doubts.append(f"{name(i)} holds {name(j)} by a joint the part data does not know")
            group = _groups(len(known), pairs)
    t2 = time.perf_counter()
    here = {b.id for b in known} - changed
    if base:
        v.collisions = [c for c in base.collisions if c["a"] in here and c["b"] in here]
    v.collisions += [{"a": name(i), "b": name(j), "parts": f"{known[i].ldraw_id} into {known[j].ldraw_id}"} for i, j in sure]
    v.doubts += [f"{name(i)} may touch {name(j)} by a rounding error" for i, j in maybe]
    v.doubts += [f"{b} is a part the check has no shape for" for b in unknown]
    v.joints = len(joints)
    v.grams = round(sum(P.solid(b.ldraw_id)[0] for b in known) / 9.81e-3, 1)

    groups: dict[int, list[int]] = {}
    for k, g in enumerate(group):
        groups.setdefault(g, []).append(k)
    table = max(float((_corners(b.ldraw_id) @ b.rot.T + b.pos)[:, 1].max()) for b in known)
    main = max(groups.values(), key=len)
    air, stands = [], []
    for g in groups.values():                                  # a figure or a second car stands by itself; the rest must hang on something
        low = max(float((_corners(known[k].ldraw_id) @ known[k].rot.T + known[k].pos)[:, 1].max()) for k in g)
        (stands if g is main or low > table - 1.2 else air).append(g)
    v.floating = [[name(k) for k in g] for g in sorted(air, key=len, reverse=True)]
    if statics:
        for g in stands:
            if len(g) == 1:                                        # a loose brick lies on the table however it likes
                continue
            at = {k: q for q, k in enumerate(g)}
            mine = [Joint(at[j.a], at[j.b], j.at, j.axis, j.kind) for j in joints if j.a in at]
            some = [known[k] for k in g]
            level = DRAWN if sum(old[k] for k in g) > len(g) / 2 else LEVEL
            stand = rest(some, level)
            if stand.lean > level:
                v.unstable += [name(k) for k in g]
                v.doubts.append(f"the model tips over: its weight is not above its feet (it would lean {stand.lean:.0f} degrees)")
            elif stand.lean:
                v.doubts.append(f"it settles by {stand.lean:.1f} degrees to stand on its feet")
            if len(some) > GIANT:
                raise Unanswered(f"{len(some)} bricks in one piece")
            fallen, _ = balance(some, mine, stand)
            v.unstable += [name(g[k]) for k in fallen if name(g[k]) not in v.unstable]
            for j in mine:
                for k in (j.a, j.b):
                    b = name(g[k])
                    v.stress[b] = max(v.stress.get(b, 0.0), round(float(j.load), 4))
                if j.load > HOT:
                    v.hot.append({"a": name(g[j.a]), "b": name(g[j.b]), "load": round(float(j.load), 3), "at": [round(float(c), 1) for c in j.at]})
        v.max_stress = max(v.stress.values(), default=0.0)
        v.hot = sorted(v.hot, key=lambda h: -h["load"])[:40]
    t3 = time.perf_counter()
    v.ms = {"overlaps": round((t1 - t0) * 1000), "joints": round((t2 - t1) * 1000), "statics": round((t3 - t2) * 1000)}
    v.ok = not (v.collisions or v.floating or v.unstable or v.max_stress > 1)
    return v


def _groups(n: int, pairs) -> list[int]:
    """For each of n bricks, the number of the joined group it is in, counted from 0."""
    top = list(range(n))

    def root(k):
        while top[k] != k:
            top[k] = k = top[top[k]]
        return k
    for i, j in pairs:
        top[root(i)] = root(j)
    number: dict[int, int] = {}
    return [number.setdefault(root(k), len(number)) for k in range(n)]


def news(before: Verdict | None, after: Verdict) -> list[str]:
    """The problems a change brought that were not there before it. A change is refused for these, never for what it found."""
    if before is None:
        before = Verdict(ok=True, parts=0)
    pair = lambda c: frozenset((c["a"], c["b"]))  # noqa: E731
    old_pairs = {pair(c) for c in before.collisions}
    old_air = {b for g in before.floating for b in g}
    out = [f"{c['a']} and {c['b']} would share the same space ({c['parts']})" for c in after.collisions if pair(c) not in old_pairs]
    out += [f"{', '.join(fresh[:8])} would float: joined to nothing that stands" for g in after.floating if (fresh := [b for b in g if b not in old_air])]
    tips = [b for b in after.unstable if b not in before.unstable]
    if tips and not before.unstable:
        out.append("the model would tip over or drop " + ", ".join(tips[:8]))
    if after.max_stress > 1 and after.max_stress > before.max_stress * 1.05 + 0.01:
        worst = after.hot[0]
        out.append(f"joint {worst['a']}-{worst['b']} would be asked for {worst['load']:.2f} times what it holds")
    return out
