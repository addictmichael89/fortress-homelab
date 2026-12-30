"""A live assembly: the loose bricks of a build go down in spurts, each checked before it is shown and saved once it has clicked in."""
from __future__ import annotations

import heapq
import re

import numpy as np

from backend.api import studio
from backend.assembler import placer, state
from backend.canvas import parts as P
from backend.canvas import referee
from backend.canvas.model import Brick
from backend.ledger.ledger import LedgerError

MOST = 6                 # small bricks in one spurt; a big one counts for two or three, so the eye can follow each


def _weight(b: Brick) -> int:
    own = P.bounds(b.ldraw_id)
    size = float(np.prod(np.maximum(own[1] - own[0], 4))) if own else 0
    return 3 if size > 400_000 else 2 if size > 90_000 else 1


FIGURE = re.compile(r"^(973|3815|3816|3817|3818|3819|3820|3626|41879|983|982|981|76382|88585)")


def _crew(bricks: list[Brick]) -> set[str]:
    """Sections that are only a minifigure and what it wears. They get on board when the build is finished."""
    parts: dict[str, list[bool]] = {}
    for b in bricks:
        parts.setdefault(b.submodel, []).append(bool(FIGURE.match(b.ldraw_id)))
    crew = {s for s, f in parts.items() if sum(f) >= 3 and len(f) <= 16}
    return crew if len(crew) < len(parts) else set()


def neighbours(bricks: list[Brick]) -> dict[str, set[str]]:
    """Which bricks click onto which in the finished build."""
    some = [b for b in bricks if P.known(b.ldraw_id)]
    out: dict[str, set[str]] = {b.id: set() for b in bricks}
    with referee._LOCK:
        placed = referee.placements(some)
        pairs = {tuple(sorted(p)) for p in (*referee.joined(placed), *referee.holding(placed))}
    for i, j in pairs:
        out[some[i].id].add(some[j].id)
        out[some[j].id].add(some[i].id)
    return out


def order(bricks: list[Brick], mates: dict[str, set[str]]) -> tuple[list[Brick], int]:
    """The build's own order, except that a brick waits until something it clicks onto is there. Returns how many had to start a part of their own."""
    crew = _crew(bricks)
    line = sorted(bricks, key=lambda b: (b.submodel in crew, b.step, -round(float(b.pos[1])), round(float(b.pos[2])), round(float(b.pos[0]))))
    rank, by_id = {b.id: k for k, b in enumerate(line)}, {b.id: b for b in line}
    ready: list[int] = []
    laid: set[str] = set()
    out, starts, at = [], 0, 0
    while len(out) < len(line):
        while ready and line[ready[0]].id in laid:
            heapq.heappop(ready)
        if ready:
            b = line[heapq.heappop(ready)]
        else:
            while line[at].id in laid:
                at += 1
            b = line[at]
            starts += 1
        laid.add(b.id)
        out.append(b)
        for m in mates.get(b.id, ()):
            if m in by_id and m not in laid:
                heapq.heappush(ready, rank[m])
    return out, starts


def spurts(line: list[Brick]) -> list[dict]:
    """Cuts the work into spurts the eye can follow: small, and in one section unless there is hardly anything in it."""
    out: list[dict] = []
    for b in line:
        w, last = _weight(b), out[-1] if out else None
        if not last or last["weight"] + w > MOST or (last["section"] != b.submodel and last["weight"] >= 3) or (last["step"] != b.step and last["weight"] >= 4):
            last = {"step": b.step, "section": b.submodel, "ids": [], "weight": 0}
            out.append(last)
        last["ids"].append(b.id)
        last["weight"] += w
    return out


def by_hand(led, pid: str) -> dict:
    """For somebody who builds it alone: the bricks in the order they can go on, and which click onto which."""
    p = studio.project(led, pid)
    bricks = studio.bricks_of(led, p["head_rev"])
    if not bricks:
        raise LedgerError("There are no bricks to build with yet. Pick a kit first.")
    mates = neighbours(bricks)
    line, _ = order(bricks, mates)
    return {"rev": p["head_rev"], "order": [b.id for b in line], "mates": {k: sorted(v) for k, v in mates.items()}}


def status(con, pid: str) -> dict | None:
    r = state.latest(con, pid)
    if r is None:
        return None
    done = {row[0] for row in con.execute("SELECT step FROM steps_done WHERE run_id=?", (r["run_id"],))}
    return {"run": r["run_id"], "state": r["state"], "at": len(done), "of": len(r["plan"]), "all": r["goal"]["pieces"], "down": [i for k in sorted(done) for i in r["plan"][k]["ids"]], "goal": state.goal_card(r), "rev": r["goal"].get("rev")}


def start(led, con, pid: str, fresh: bool) -> dict:
    """Begins, or goes on where it stopped. A build that was changed since begins again."""
    p = studio.project(led, pid)
    r = state.latest(con, pid)
    if r and not fresh and r["state"] != "done" and r["goal"].get("rev") == p["head_rev"]:
        state.resume(con, r["run_id"])
        state.mark(con, r["run_id"], "running")
        return status(con, pid)
    bricks = studio.bricks_of(led, p["head_rev"])
    if not bricks:
        raise LedgerError("There are no bricks to assemble yet. Pick a kit first.")
    if sum(" bricks · " in b.submodel for b in bricks) > len(bricks) / 2:
        raise LedgerError("These are loose bricks in rows, with no plan of the finished thing yet. Building from the manual alone is still being taught; pick a kit with a 3D plan to watch one now.")
    line, starts = order(bricks, neighbours(bricks))
    plan = spurts(line)
    state.begin(con, pid, p["primary_set"] or "", p["name"], {"pieces": len(bricks), "rev": p["head_rev"], "starts": starts}, plan)
    return status(con, pid)


def following(led, con, pid: str, landed: int | None) -> dict:
    """Saves the spurt that has landed, then hands out the next one with the snap check done."""
    r = state.latest(con, pid)
    if r is None:
        raise LedgerError("Nothing is being assembled here.")
    run, plan = r["run_id"], r["plan"]
    all_bricks = {b.id: b for b in studio.bricks_of(led, r["goal"]["rev"])}
    at = state.resume(con, run)
    if landed is not None and landed == at < len(plan):
        rows, have = [], [all_bricks[i] for s in plan[:at] for i in s["ids"]]
        for i in plan[at]["ids"]:
            b = all_bricks[i]
            rows.append({"part": b.part_id, "ldraw": b.ldraw_id, "color": b.color_id, "pos": b.pos, "rot": b.rot, "snaps": placer.snaps(b, have) if have else 0, "by": "plan"})
            have.append(b)
        state.lay(con, run, at, at, rows)
        state.finish_step(con, run, at, None, 0.0, plan[at]["section"])
        at += 1
    if at >= len(plan):
        state.mark(con, run, "done")
        loose = con.execute("SELECT COUNT(*) FROM laid WHERE run_id=? AND snaps=0", (run,)).fetchone()[0]
        return {"done": True, "at": at, "of": len(plan), "first_of_a_part": loose}
    s = plan[at]
    return {"done": False, "at": at, "of": len(plan), "step": s["step"], "section": s["section"], "ids": s["ids"]}
