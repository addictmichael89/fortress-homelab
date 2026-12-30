"""BrickCanvas: the only way a brick gets into a build, for the mouse and for the AI alike.

Every placement takes a real free brick out of the pool, may not share space with another, and must join something (or stand on
the table). A block of work that fails its checks is undone as a whole.
"""
from __future__ import annotations

import itertools
from contextlib import contextmanager

import numpy as np

from backend.canvas import parts as P
from backend.canvas import referee
from backend.canvas.model import ROLES, Brick

STUDS = ("stud", "open_stud")
HOLES = ("antistud",)
MOST_BRICKS = 5000


class Refused(ValueError):
    """A placement or a change that the rules do not allow, with the reason."""


class Pool:
    """Free bricks by lot. The canvas draws from it; nothing is written to the ledger until the change is kept."""

    def __init__(self, lots: list[dict], anchor: str | None = None):
        self.lots = {r["lot_id"]: dict(r) for r in lots}
        self.anchor = anchor

    def find(self, part: str, color: int | None, sets=None) -> list[dict]:
        rows = [r for r in self.lots.values() if r["qty_free"] > 0 and part in (r["part_id"], r["ldraw_id"])
                and (color is None or r["color_id"] == color) and (not sets or r["set_num"] in sets)]
        return sorted(rows, key=lambda r: (r["set_num"] != self.anchor, -r["qty_free"], r["lot_id"]))

    def like(self, lot_id: int) -> dict:
        """This lot, or when it is used up another with the very same brick: the shelf shows one row for all of them."""
        lot = self.lots.get(lot_id)
        if lot and lot["qty_free"] < 1:
            lot = next(iter(self.find(lot["ldraw_id"], lot["color_id"])), None)
        if not lot:
            raise Refused("that brick is no longer free")
        return lot

    def take(self, part: str, color: int | None, sets=None) -> dict:
        rows = self.find(part, color, sets)
        if not rows:
            other = sorted({r["color_id"] for r in self.find(part, None, sets)})
            raise Refused(f"no free {part} in colour {color}" + (f"; free in colours {other}" if other else "; none free in any colour"))
        rows[0]["qty_free"] -= 1
        return rows[0]

    def give(self, lot_id: int | None):
        if lot_id in self.lots:
            self.lots[lot_id]["qty_free"] += 1


def turn(quarter: int) -> np.ndarray:
    """A quarter turn about the upright axis, in LDraw's frame."""
    c, s = [(1, 0), (0, 1), (-1, 0), (0, -1)][quarter % 4]
    return np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], float)


class BrickCanvas:
    def __init__(self, bricks: list[Brick], pool: Pool, trusted=frozenset()):
        self.bricks: dict[str, Brick] = {b.id: b for b in bricks}
        self.pool = pool
        self.trusted = frozenset(trusted)
        self.log: list[str] = []
        self._new = itertools.count(1)
        self._before: referee.Verdict | None = None

    # ------------------------------------------------------------ looking
    def __len__(self):
        return len(self.bricks)

    def new_id(self) -> str:
        while (name := f"n{next(self._new)}") in self.bricks:
            pass
        return name

    def _near(self, box, skip=()) -> list[Brick]:
        """Bricks whose box comes within a stud of this one."""
        lo, hi = box
        out = []
        for b in self.bricks.values():
            if b.id in skip or not P.known(b.ldraw_id):
                continue
            blo, bhi = self.box(b)
            if (blo < hi + 20).all() and (bhi > lo - 20).all():
                out.append(b)
        return out

    @staticmethod
    def box(b: Brick) -> tuple[np.ndarray, np.ndarray]:
        lo, hi = P.bounds(b.ldraw_id) or (np.zeros(3), np.zeros(3))
        c = np.array(list(itertools.product(*zip(lo, hi)))) @ b.rot.T + b.pos
        return c.min(axis=0), c.max(axis=0)

    def points(self, b: Brick, kinds) -> list[tuple[np.ndarray, np.ndarray]]:
        """(place, direction) of a brick's studs or holes in the model's frame."""
        j = P.joints(b.ldraw_id)
        pick = [k for k, t in enumerate(j.type) if t in kinds]
        return [(j.at[k] @ b.rot.T + b.pos, j.axis[k] @ b.rot.T) for k in pick]

    def open_studs(self, ids=None, kinds=STUDS) -> list[dict]:
        """Studs (or, with kinds=HOLES, undersides) with nothing on them."""
        out = []
        for b in ([self.bricks[i] for i in ids] if ids else list(self.bricks.values())):
            if not P.known(b.ldraw_id):
                continue
            around = self._near(self.box(b), {b.id})
            taken = [p for o in around for p, _ in self.points(o, HOLES if kinds is STUDS else STUDS)]
            taken = np.array(taken) if taken else np.empty((0, 3))
            for at, way in self.points(b, kinds):
                if not len(taken) or np.linalg.norm(taken - at, axis=1).min() > 1.0:
                    out.append({"brick": b.id, "at": at, "way": way})
        return out

    # ------------------------------------------------------------ trying
    def _problem(self, b: Brick, must_join=True) -> tuple[str | None, int]:
        """(why this brick cannot be here, how many bricks it joins)."""
        around = self._near(self.box(b), {b.id})
        some = [b, *around]
        with referee._LOCK:
            placed = referee.placements(some)
            bodies = [p.collision_body for p in placed]
            sure, _ = referee.clashes(some, placed, bodies, {0})
            if sure:
                hit = [some[j if i == 0 else i] for i, j in sure]
                return "it would share space with " + ", ".join(f"{h.id} ({h.ldraw_id})" for h in hit[:3]), 0
            mates = {j for i, j in map(sorted, (*referee.joined(placed), *referee.holding(placed))) if i == 0}
        if must_join and not mates and self.bricks:
            return "it would join nothing", 0
        return None, len(mates)

    def place(self, part_id: str, color_id: int, pos, rot=None, role="shell", submodel="main", step: int | None = None, sets=None, must_join=True, brick_id=None) -> str:
        """Puts one brick at `pos` (LDU, LDraw frame: y down, top of the body at y). `rot` is a number of quarter turns or a 3x3 matrix."""
        if role not in ROLES:
            raise Refused(f"role is one of {', '.join(ROLES)}")
        if len(self.bricks) >= MOST_BRICKS:
            raise Refused(f"a build has at most {MOST_BRICKS} bricks")
        r = turn(rot or 0) if rot is None or np.isscalar(rot) else np.asarray(rot, float).reshape(3, 3)
        if np.abs(r.T @ r - np.eye(3)).max() > 1e-3 or np.linalg.det(r) < 0:
            raise Refused("the rotation is not a pure turn")
        at = np.asarray(pos, float)
        if at.shape != (3,) or not np.isfinite(at).all() or np.abs(at).max() > 20000:
            raise Refused("the position must be three sensible numbers")
        lot = self.pool.take(part_id, color_id, sets)
        if not P.known(lot["ldraw_id"]):
            self.pool.give(lot["lot_id"])
            raise Refused(f"{part_id} has no shape data, so its fit cannot be checked")
        b = Brick(brick_id or self.new_id(), lot["ldraw_id"], lot["part_id"], lot["color_id"], at, r, submodel, role,
                  step or max((x.step for x in self.bricks.values()), default=0) + 1, lot["lot_id"])
        why, _ = self._problem(b, must_join)
        if why:
            self.pool.give(lot["lot_id"])
            raise Refused(f"{part_id} at {[round(float(v), 1) for v in at]}: {why}")
        self.bricks[b.id] = b
        return b.id

    def spots(self, part_id: str, near=None, side="any", role="shell", limit=12) -> list[dict]:
        """Every place this part fits on the given bricks, best bonded first. `side`: 'top', 'bottom' or 'any'.

        Each answer has pos, rot and `joins` (how many bricks it ties together), ready for place().
        """
        rows = self.pool.find(part_id, None)
        if not rows:
            raise Refused(f"no free {part_id}")
        ldraw = rows[0]["ldraw_id"]
        if not P.known(ldraw):
            raise Refused(f"{part_id} has no shape data")
        j = P.joints(ldraw)
        seen, tries = set(), []
        for mine, theirs, way in ((HOLES, STUDS, "top"), (STUDS, HOLES, "bottom")):
            if side not in ("any", way):
                continue
            own = [(j.at[k], j.axis[k]) for k, t in enumerate(j.type) if t in mine]
            for spot in self.open_studs(near, theirs):
                for at, axis in own:
                    base = _align(axis, spot["way"])
                    for q in range(4):
                        r = _about(spot["way"], q) @ base
                        p = spot["at"] - r @ at
                        key = (*np.round(p, 1), *np.round(r, 2).reshape(-1))
                        if key not in seen:
                            seen.add(key)
                            tries.append((p, r))
        out = []
        free = [(np.array([s["at"] for s in some]).reshape(-1, 3), mine) for some, mine in ((self.open_studs(None, STUDS), HOLES), (self.open_studs(None, HOLES), STUDS))]

        def grip(t):
            """How many of its studs and holes meet a free partner: a cheap first ranking, before the exact check."""
            p, r = t
            n = 0
            for spots, mine in free:
                own = np.array([j.at[k] for k, x in enumerate(j.type) if x in mine]).reshape(-1, 3) @ r.T + p
                if len(own) and len(spots):
                    n += int((np.linalg.norm(own[:, None] - spots[None], axis=2).min(axis=1) < 0.8).sum())
            return -n
        tries.sort(key=grip)
        for p, r in tries[:240]:
            b = Brick("?", ldraw, part_id, 0, p, r, role=role)
            why, joins = self._problem(b)
            if why is None:
                out.append({"pos": [round(float(v), 3) for v in p], "rot": [round(float(v), 5) + 0.0 for v in r.reshape(-1)], "joins": joins, "grip": -grip((p, r))})
            if len(out) >= limit * 3:
                break
        out.sort(key=lambda s: (-s["joins"], -s["grip"]))
        return out[:limit]

    # ------------------------------------------------------------ changing
    def remove(self, brick_id: str) -> None:
        b = self.bricks.pop(brick_id, None)
        if b is None:
            raise Refused(f"there is no brick {brick_id}")
        self.pool.give(b.lot_id)

    def buried(self, *brick_ids: str) -> dict[str, float]:
        """How hidden these bricks are, 0 (in plain sight) to 1 (closed in on every side)."""
        from backend.canvas.inside import enclosed
        return enclosed(list(self.bricks.values()), set(brick_ids))

    def move(self, brick_id: str, pos=None, rot=None) -> None:
        self.move_many([(brick_id, pos, rot)])

    def move_many(self, moves) -> None:
        """Moves bricks together: (id, position or None, turn or None) each. Every one is judged with all of them in their new places."""
        old = {i: self._get(i) for i, _, _ in moves}
        new = {}
        for i, pos, rot in moves:
            n = old[i].copy()
            if pos is not None:
                n.pos = np.asarray(pos, float)
            if rot is not None:
                n.rot = turn(rot) @ n.rot if np.isscalar(rot) else np.asarray(rot, float).reshape(3, 3)
            new[i] = n
        self.bricks.update(new)
        for i, n in new.items():
            del self.bricks[i]
            why, _ = self._problem(n)
            self.bricks[i] = n
            if why:
                self.bricks.update(old)
                raise Refused(f"{i} cannot move there: {why}")

    def swap(self, brick_id: str, part_id: str, color_id: int, sets=None, lot_id: int | None = None) -> None:
        """Another brick in the same place: a colour, a mould variant, or any part of the same footprint."""
        old = self._get(brick_id)
        if lot_id is not None:
            lot = self.pool.like(lot_id)
            lot["qty_free"] -= 1
        else:
            lot = self.pool.take(part_id, color_id, sets)
        new = old.copy(ldraw_id=lot["ldraw_id"], part_id=lot["part_id"], color_id=lot["color_id"], lot_id=lot["lot_id"])
        del self.bricks[brick_id]
        why = None if new.ldraw_id == old.ldraw_id else self._problem(new)[0] if P.known(new.ldraw_id) else "it has no shape data"
        self.bricks[brick_id] = old if why else new
        self.pool.give(lot["lot_id"] if why else old.lot_id)
        if why:
            raise Refused(f"{part_id} does not fit in the place of {brick_id}: {why}")

    def _get(self, brick_id) -> Brick:
        if brick_id not in self.bricks:
            raise Refused(f"there is no brick {brick_id}")
        return self.bricks[brick_id]

    def verify_equilibrium(self) -> referee.Verdict:
        """The full referee on the build as it is now."""
        return referee.judge(list(self.bricks.values()), trusted=self.trusted)

    @contextmanager
    def attempt(self, before: referee.Verdict | None = None):
        """Work inside this block stays only if it brings no new problem; otherwise every brick goes back where it was."""
        kept = dict(self.bricks), {k: r["qty_free"] for k, r in self.pool.lots.items()}
        before = before or (self.verify_equilibrium() if self.bricks else None)
        try:
            yield self
            after = self.verify_equilibrium()
            wrong = referee.news(before, after)
            if wrong:
                raise Refused("; ".join(wrong))
        except BaseException:
            self.bricks = kept[0]
            for k, q in kept[1].items():
                self.pool.lots[k]["qty_free"] = q
            raise


def _align(a: np.ndarray, b: np.ndarray) -> np.ndarray:
    """The smallest turn that brings direction a onto direction b."""
    v, c = np.cross(a, b), float(a @ b)
    if c > 0.99999:
        return np.eye(3)
    if c < -0.99999:
        side = np.eye(3)[int(np.argmin(np.abs(a)))]
        side = side - a * (side @ a)
        side /= np.linalg.norm(side)
        return 2 * np.outer(side, side) - np.eye(3)
    k = np.array([[0, -v[2], v[1]], [v[2], 0, -v[0]], [-v[1], v[0], 0]])
    return np.eye(3) + k + k @ k / (1 + c)


def _about(axis: np.ndarray, quarters: int) -> np.ndarray:
    a = quarters * np.pi / 2
    k = np.array([[0, -axis[2], axis[1]], [axis[2], 0, -axis[0]], [-axis[1], axis[0], 0]])
    return np.round(np.eye(3) + np.sin(a) * k + (1 - np.cos(a)) * k @ k, 10)
