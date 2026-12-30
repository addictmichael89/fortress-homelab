"""Whole objects for a scene: a model from a set's book, a build of one's own, or every model of a set at once.

An object is dropped as real bricks from the shelf. In its own frame its feet are at y=0, its middle is near the origin and its
studs sit at 10 LDU between grid lines, so a quarter turn and a move by whole studs keep it on the grid of everything else.
"""
from __future__ import annotations

import math
from collections import Counter

import numpy as np

from backend.api import studio
from backend.canvas import parts as P, plans, referee
from backend.canvas.canvas import HOLES, MOST_BRICKS, STUDS, BrickCanvas, Pool, Refused
from backend.canvas.model import Brick, read_ldraw
from backend.ledger import ledger, omr, shelf

GAP = 3                    # studs between the models of a set
APART = " · "              # an object's own groups are called "Castle · tent"


def listed(con) -> dict:
    have = omr.index()
    sets = [{"set_num": r["set_num"], "name": r["name"], "img": r["img_url"], "pieces": r["pieces"], "plans": plans.listed(r["set_num"]),
             "models": [{"id": m["file"], "title": _title(r["name"], m)} for m in omr.models(r["set_num"])] if r["set_num"] in have else []} for r in ledger.report(con)]
    builds = [dict(r) for r in con.execute(
        "SELECT p.project_id, p.name, p.primary_set, p.head_rev, (SELECT img_url FROM cat_sets c WHERE c.set_num=p.primary_set) AS box, (SELECT COUNT(*) FROM scene_instances i WHERE i.rev_id=p.head_rev) AS pieces, "
        "(SELECT COUNT(*) FROM project_revisions v WHERE v.project_id=p.project_id) AS revisions FROM projects p ORDER BY p.rowid")]
    for b in builds:
        b["box"] = b["box"] if studio.sorted_out(con, b["head_rev"]) else None
    known = {(s["set_num"], p["title"]) for s in sets for p in s["plans"]}
    # A book model nobody changed is already in the list above.
    return {"sets": sets, "builds": [b for b in builds if b["pieces"] and not (b["revisions"] == 1 and (b["primary_set"], b["name"]) in known)]}


def _title(name: str, m: dict) -> str:
    """What to call one of a set's model files: the set's own name for its main model, else what the file calls itself."""
    own = m["file"].rsplit(".", 1)[0].split("_", 1)
    return own[1].replace("_", " ") if len(own) > 1 else name


def _official(con, set_num: str, file: str, pool: Pool) -> tuple[str, list[Brick]]:
    m = next((m for m in omr.models(set_num) if m["file"] == file), None)
    if not m:
        raise Refused("this set has no such model")
    with open(m["path"], encoding="utf-8", errors="replace") as f:
        bricks = studio.from_shelf(con, read_ldraw(f.read(), P.known), pool, set_num)
    return _title(con.execute("SELECT name FROM cat_sets WHERE set_num=?", (set_num,)).fetchone()["name"], m), bricks


def kit_row(con, kit_id: str | None) -> int:
    """The number of a kit on the long list, or a refusal."""
    if not (kit_id or "").isdigit() or not con.execute("SELECT 1 FROM kits WHERE kit_id=?", (int(kit_id),)).fetchone():
        raise Refused("that kit is not on the list any more")
    return int(kit_id)


def _kit(con, kit_id: str, pool: Pool) -> tuple[str, list[Brick]]:
    k, ldraw = shelf.text(con, kit_row(con, kit_id))
    return k["title"], studio.from_shelf(con, read_ldraw(ldraw, P.known, shelf.MOST), pool, k["set_num"])


def _tray(con, set_num: str, pool: Pool) -> tuple[str, list[Brick]]:
    """Every free brick of a set laid out on the table: sorted by kind and colour, in rows, as a builder would before starting."""
    row = con.execute("SELECT name FROM cat_sets WHERE set_num=?", (set_num,)).fetchone()
    kinds = {r["part_id"]: r["kind"] for r in con.execute("SELECT c.part_id, k.name AS kind FROM cat_parts c JOIN cat_categories k ON k.id=c.cat_id WHERE c.part_id IN (SELECT part_id FROM owned_lots WHERE set_num=?)", (set_num,))}
    lots = [r for r in pool.lots.values() if r["set_num"] == set_num and r["qty_free"] > 0 and P.known(r["ldraw_id"])]
    if not lots:
        raise Refused("none of this set's bricks are free")
    size = {r["ldraw_id"]: P.bounds(r["ldraw_id"]) for r in lots}
    wide = lambda r: math.ceil(float(size[r["ldraw_id"]][1][0] - size[r["ldraw_id"]][0][0]) / 20 - 0.05)  # noqa: E731
    deep = lambda r: math.ceil(float(size[r["ldraw_id"]][1][2] - size[r["ldraw_id"]][0][2]) / 20 - 0.05)  # noqa: E731
    lots.sort(key=lambda r: (kinds.get(r["part_id"], ""), -wide(r) * deep(r), r["part_id"], r["color_id"]))
    room = max(24, round(math.sqrt(sum((wide(r) + 1) * (deep(r) + 1) * r["qty_free"] for r in lots) * 1.5)))
    out, x, z, high, step, last = [], 0, 0, 0, 0, None
    for r in lots:
        lo, hi = size[r["ldraw_id"]]
        for _ in range(r["qty_free"]):
            if x and x + wide(r) > room:
                x, z, high = 0, z - high - 1, 0
            if (r["part_id"], r["color_id"]) != last:
                step, last = step + 1, (r["part_id"], r["color_id"])
            pos = np.array([x * 20 - lo[0], -hi[1], z * 20 - hi[2]], float)
            out.append(Brick(f"b{len(out)}", r["ldraw_id"], r["part_id"], r["color_id"], pos, np.eye(3), kinds.get(r["part_id"], "Bricks"), "shell", step, r["lot_id"]))
            x, high = x + wide(r) + 1, max(high, deep(r))
        r["qty_free"] = 0
    return f"{row['name'] if row else set_num} bricks", out


def _boxes(bricks):
    return [BrickCanvas.box(b) for b in bricks if P.known(b.ldraw_id)]


def _low(bricks) -> float:
    return max((float((referee._corners(b.ldraw_id) @ b.rot.T + b.pos)[:, 1].max()) for b in bricks if P.known(b.ldraw_id)), default=0.0)


def _phase(bricks) -> np.ndarray:
    """Where between the grid lines most upright studs and holes of these bricks are, 0 to 20 in x and z."""
    seen = Counter()
    for b in bricks:
        j = P.joints(b.ldraw_id) if P.known(b.ldraw_id) else None
        for at, kind, way in zip(j.at, j.type, j.axis) if j else ():
            if kind in STUDS + HOLES and abs(float((way @ b.rot.T)[1])) > 0.99:
                p = at @ b.rot.T + b.pos
                seen[(round(float(p[0]), 1) % 20, round(float(p[2]), 1) % 20)] += 1
    return np.array(seen.most_common(1)[0][0] if seen else (10.0, 10.0))


def _home(bricks: list[Brick]) -> list[Brick]:
    """The object in its own frame."""
    boxes = _boxes(bricks)
    if not boxes:
        raise Refused("there is nothing in it to drop")
    lo, hi = np.min([b[0] for b in boxes], axis=0), np.max([b[1] for b in boxes], axis=0)
    shift = 10 - _phase(bricks)
    mid = (lo + hi)[[0, 2]] / 2 + shift
    back = shift - np.round(mid / 20) * 20
    move = np.array([back[0], -_low(bricks), back[1]])
    return [b.copy(pos=b.pos + move) for b in bricks]


def _plan(con, set_num: str, plan: str, pool: Pool) -> tuple[str, list[Brick]]:
    was, pool.anchor = pool.anchor, set_num
    try:
        return studio.read_plan(con, set_num, plan, pool)
    finally:
        pool.anchor = was


def _build(con, pid: str, pool: Pool | None) -> tuple[str, list[Brick]]:
    p, out, short = studio.project(con, pid), [], Counter()
    for b in studio.bricks_of(con, p["head_rev"]):
        n = b.copy(stress=0.0, flag="ok")
        if pool and b.lot_id is not None:
            rows = pool.find(b.part_id, b.color_id)
            if rows:
                rows[0]["qty_free"] -= 1
                n.lot_id, n.part_id = rows[0]["lot_id"], rows[0]["part_id"]
            else:
                short[(b.part_id, b.color_id)] += 1
        out.append(n)
    if short:
        names = {r["part_id"]: r["name"] for r in con.execute(f"SELECT part_id, name FROM cat_parts WHERE part_id IN ({','.join('?' * len(short))})", [k[0] for k in short])}
        first = ", ".join(f"{n} × {names.get(k[0], k[0])}" for k, n in short.most_common(3))
        raise Refused(f"{sum(short.values())} bricks short, such as {first}")
    return p["name"], out


def read(con, items: list[dict], pool: Pool | None) -> tuple[str, list[tuple[str, list[Brick]]], list[str]]:
    """(title, objects, left out), each object in its own frame. With a pool every brick is taken from it.

    Of a whole set, the models whose bricks are already in use are left out; anything else that comes up short is refused.
    """
    wide = []
    title = ""
    for i in items:
        if not i.get("set_num" if i["kind"] in ("set", "bricks") else "id") or i["kind"] in ("plan", "official") and not i.get("set_num"):
            raise Refused("say which object to drop")
        if i["kind"] == "set":
            all_ = plans.listed(i["set_num"])
            if not all_:
                raise Refused("there are no models of this set to drop")
            wide += [{"kind": "plan", "set_num": i["set_num"], "id": p["id"], "may_miss": True} for p in all_]
            row = con.execute("SELECT name FROM cat_sets WHERE set_num=?", (i["set_num"],)).fetchone()
            title = title or (row["name"] if row else i["set_num"])
        else:
            wide.append(i)
    loose = pool or studio.pool_for(con, None, [])
    out, missed = [], []
    for i in wide:
        had = {k: r["qty_free"] for k, r in loose.lots.items()}
        try:
            kind = i["kind"]
            name, bricks = (_plan(con, i["set_num"], i["id"], loose) if kind == "plan" else _official(con, i["set_num"], i["id"], loose) if kind == "official"
                            else _tray(con, i["set_num"], loose) if kind == "bricks" else _kit(con, i["id"], loose) if kind == "kit" else _build(con, i["id"], pool))
        except Refused as e:
            what = next((p["title"] for p in plans.listed(i.get("set_num") or "") if p["id"] == i.get("id")), "this")
            for k, n in had.items():
                loose.lots[k]["qty_free"] = n
            if i.get("may_miss"):
                missed.append(what)
                continue
            raise Refused(f"There are not enough free bricks for {what}. {e if i['kind'] == 'build' else 'They are in use in this scene or in a locked build.' if i['kind'] == 'plan' else e}") from e
        # In the order hands would do it: step by step, from the table up.
        out.append((name, sorted(_home(bricks), key=lambda b: (b.step, -round(float(b.pos[1]))))))
    if not out:
        raise Refused("Every model of this set is already here, and there are no bricks left for a second one.")
    return title or out[0][0], _side_by_side(out), missed


def _side_by_side(objects):
    """Rows of models, the tall ones behind, all around the origin."""
    if len(objects) == 1:
        return objects
    size = []
    for name, bricks in objects:
        boxes = _boxes(bricks)
        lo, hi = np.min([b[0] for b in boxes], axis=0), np.max([b[1] for b in boxes], axis=0)
        size.append((math.floor(lo[0] / 20 + 0.01), math.ceil(hi[0] / 20 - 0.01), math.floor(lo[2] / 20 + 0.01), math.ceil(hi[2] / 20 - 0.01), float(hi[1] - lo[1])))
    order = sorted(range(len(objects)), key=lambda k: -size[k][4])
    wide = max(max(s[1] - s[0] for s in size), round(math.sqrt(sum((s[1] - s[0] + GAP) * (s[3] - s[2] + GAP) for s in size) * 3)))
    rows, now, used = [], [], 0
    for k in order:
        w = size[k][1] - size[k][0]
        if now and used + w > wide:
            rows.append(now)
            now, used = [], 0
        now.append(k)
        used += w + GAP
    rows.append(now)
    at, z = {}, 0
    for row in rows:                                      # from the back, which is +z, to the front
        deep, x = max(size[k][3] - size[k][2] for k in row), -(sum(size[k][1] - size[k][0] + GAP for k in row) - GAP) // 2
        for k in row:
            at[k] = (x - size[k][0], z - deep - size[k][2] + (deep - size[k][3] + size[k][2]) // 2)
            x += size[k][1] - size[k][0] + GAP
        z -= deep + GAP
    mid = round((z + GAP) / 2)
    return [(name, [b.copy(pos=b.pos + np.array([at[k][0] * 20, 0, (at[k][1] - mid) * 20])) for b in bricks]) for k, (name, bricks) in enumerate(objects)]


def _cells(bricks, grow=0) -> set[tuple[int, int]]:
    out = set()
    for lo, hi in _boxes(bricks):
        for x in range(math.floor(lo[0] / 20 + 0.05) - grow, math.ceil(hi[0] / 20 - 0.05) + grow):
            out.update((x, z) for z in range(math.floor(lo[2] / 20 + 0.05) - grow, math.ceil(hi[2] / 20 - 0.05) + grow))
    return out


def _room(mine: set, taken: set, gap: int = 0) -> tuple[int, int]:
    """The nearest shift, in studs, that puts these cells beside everything that already stands, `gap` more studs away from it."""
    if not taken or not gap and not mine & taken:
        return 0, 0
    far = 160 + 2 * gap
    ring = sorted(((x, z) for x in range(-far, far + 1) for z in range(-far, far + 1)), key=lambda p: (p[0] ** 2 + p[1] ** 2, p))
    a, b = np.array(sorted(mine)), np.array(sorted(taken))
    low = np.minimum(a.min(0) - far - 1, b.min(0) - gap)
    grid = np.zeros(np.maximum(a.max(0) + far + 1, b.max(0) + gap) - low + 1, bool)
    grid[tuple((b - low).T)] = True
    for _ in range(gap):
        for g in (grid, grid.T):
            old = g.copy()
            g[1:] |= old[:-1]
            g[:-1] |= old[1:]
    a = a - low
    for x, z in ring:
        if not grid[a[:, 0] + x, a[:, 1] + z].any():
            return x, z
    raise Refused("there is no room left near there")


def preview(con, items: list[dict], pid: str | None = None) -> dict:
    """What would be dropped, for the ghost under the pointer."""
    pool = studio.pool_for(con, pid, studio.bricks_of(con, studio.project(con, pid)["head_rev"])) if pid else None
    title, objects, _ = read(con, items, pool)
    bricks = [b for _, o in objects for b in o]
    return {"title": title, "bricks": [{"ldraw": b.ldraw_id, "color": b.color_id, "m": b.twelve()} for b in bricks]}


def drop(con, pid: str, base_rev: str, items: list[dict], pos: list[float], rot: list[float] | None, gap: int = 0) -> dict:
    """Puts objects into a build as one change. Where something already stands, they go next to it."""
    with studio.lock(pid):
        p = studio.project(con, pid)
        if p["status"] != "draft":
            raise Refused("This build is locked. Take it back to draft to change it.")
        if p["head_rev"] != base_rev:
            raise Refused("The build has moved on since this change was made. Look at the newest version and try again.")
        here = studio.bricks_of(con, base_rev)
        title, objects, missed = read(con, items, studio.pool_for(con, pid, here))
        return {**stand(con, pid, base_rev, here, title, objects, pos, rot, gap=gap), "missed": missed}


def stand(con, pid: str, base_rev: str, here: list[Brick], title: str, objects, pos=(0, 0, 0), rot=None, author="user", gap: int = 0) -> dict:
    """Stands objects in a build as one change, each a list of bricks in its own frame. Call it with the project's lock held."""
    with studio.lock(pid):
        if len(here) + sum(len(o) for _, o in objects) > MOST_BRICKS:
            raise Refused(f"This scene is full: it holds {MOST_BRICKS:,} bricks. For more, make a City from the menu.")
        r = np.asarray(rot, float).reshape(3, 3) if rot else np.eye(3)
        if np.abs(r - np.round(r)).max() > 1e-3 or r[1, 1] < 0.99 or abs(np.linalg.det(r) - 1) > 1e-3:
            raise Refused("an object is dropped upright, in quarter turns")
        r, to = np.round(r), np.array([pos[0], _low(here), pos[2]], float)
        if not np.isfinite(to).all() or np.abs(to).max() > 15000:
            raise Refused("the position must be three sensible numbers")
        placed = [(name, [b.copy(pos=r @ b.pos + to, rot=r @ b.rot) for b in o]) for name, o in objects]
        dx, dz = _room(_cells([b for _, o in placed for b in o]), _cells(here, 1) if here else set(), gap)
        heads, ids = {b.submodel.split(APART)[0] for b in here}, {b.id for b in here}
        step, n, new = max((b.step for b in here), default=0), 0, []
        for name, o in placed:
            name = name[:40].replace(APART, " ")
            own, k = name, 1
            while own in heads:
                k += 1
                own = f"{name} {k}"
            heads.add(own)
            first = min(b.step for b in o)
            for b in o:
                n += 1
                while (i := f"{'m' if b.id.startswith('m') else 'o'}{n}") in ids:        # an m marks a brick of an imported model
                    n += 1
                ids.add(i)
                new.append(b.copy(id=i, pos=b.pos + np.array([dx * 20, 0, dz * 20]), step=step + b.step - first + 1,
                                  submodel=own if b.submodel in ("main", "") else f"{own}{APART}{b.submodel}"[:60]))
            step = new[-1].step
        # It stands clear of everything else, so what is wrong with it can only be how somebody drew it. That is no reason to keep it out; the AI's own work is judged.
        rev, waits = studio.keep(con, pid, here, here + new, frozenset(b.id for b in new), base_rev, f"Dropped {title}" if author == "user" else f"AI: built {title}", author, author == "user")
        return {"rev_id": rev, "pending_statics": waits, "ids": [b.id for b in new], "title": title}
