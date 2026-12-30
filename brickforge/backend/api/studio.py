"""Projects and their revisions. Every change, by hand or by the AI, goes through patch()."""
from __future__ import annotations

import json
import threading
import uuid
from collections import Counter
from dataclasses import asdict
from functools import lru_cache

import numpy as np

from backend import paths
from backend.api import assets
from backend.canvas import parts as P
from backend.canvas import plans, referee
from backend.canvas.canvas import BrickCanvas, Pool, Refused
from backend.canvas.inside import enclosed
from backend.canvas.model import Brick, Imported, place, read_ldraw, seed, write_ldraw
from backend.ledger import db, ledger, omr, shelf
from backend.ledger.ledger import LedgerError

# Rebrickable counts a figure's body and legs as one piece each; LDraw draws them in several.
_BODY, _BODY_BITS = "973", {"3818", "3819", "3820", "41879a"}
_LEGS, _LEG_BITS = ("970c", "970"), {"3816", "3817", "3816a", "3817a", "3816b", "3817b", "3816c", "3817c"}
WAIT_FOR_STATICS = 130        # bricks; a bigger build gets its gravity check in the background

_locks: dict[str, threading.RLock] = {}
_locks_lock = threading.Lock()


def lock(pid: str) -> threading.RLock:
    with _locks_lock:
        return _locks.setdefault(pid, threading.RLock())


def project(con, pid: str):
    p = con.execute("SELECT * FROM projects WHERE project_id=?", (pid,)).fetchone()
    if not p:
        raise LedgerError("No such project.")
    return p


def bricks_of(con, rev: str) -> list[Brick]:
    out = []
    for r in con.execute("SELECT * FROM scene_instances WHERE rev_id=? ORDER BY step_num, rowid", (rev,)):
        pos, rot = place(json.loads(r["transform_12"]))
        out.append(Brick(r["instance_id"], r["ldraw_id"], r["part_id"], r["color_id"], pos, rot, r["submodel"], r["role"], r["step_num"], r["lot_id"],
                         r["stress_score"], r["status_flag"]))
    return out


def trusted(bricks) -> frozenset[str]:
    """Bricks that came with an imported model carry an id that says so."""
    return frozenset(b.id for b in bricks if b.id.startswith("m"))


def report_of(con, rev: str) -> referee.Verdict | None:
    r = con.execute("SELECT report FROM project_revisions WHERE rev_id=?", (rev,)).fetchone()
    return referee.Verdict(**json.loads(r["report"])) if r and r["report"] else None


def pool_for(con, pid: str | None, bricks: list[Brick]) -> Pool:
    """The free bricks, less those this draft already uses."""
    used = Counter(b.lot_id for b in bricks if b.lot_id is not None)
    rows = [dict(r) for r in con.execute("SELECT v.*, c.name FROM v_leftovers v LEFT JOIN cat_parts c USING (part_id)")]
    for r in rows:
        r["qty_free"] -= used.get(r["lot_id"], 0)
    anchor = project(con, pid)["primary_set"] if pid else None
    return Pool(rows, anchor)


def flag(bricks, v: referee.Verdict):
    hit = {b for c in v.collisions for b in (c["a"], c["b"])}
    air = {b for g in v.floating for b in g}
    for b in bricks:
        b.stress = v.stress.get(b.id, 0.0)
        b.flag = ("collision" if b.id in hit else "floating" if b.id in air else "unstable" if b.id in v.unstable
                  else "high_stress" if b.stress > 1 else "unknown" if b.id in v.unknown else "ok")


def save(con, pid: str, bricks: list[Brick], summary: str, author: str, v: referee.Verdict, parent: str | None, statics: bool) -> str:
    """Writes one revision: its bricks, its .mpd, its reservations and its borrow log."""
    rev = uuid.uuid4().hex[:12]
    p = project(con, pid)
    folder = paths.PROJECTS / pid / "revisions"
    folder.mkdir(parents=True, exist_ok=True)
    file = folder / f"{rev}.mpd"
    look = assets.palette()
    file.write_text(write_ldraw(bricks, p["name"], lambda c: look[c]["ldraw"]), newline="")
    flag(bricks, v)
    here = {r[0] for r in con.execute("SELECT lot_id FROM owned_lots")}
    for b in bricks:
        if b.lot_id is not None and b.lot_id not in here:       # its set was taken off the shelf while this was being worked out: it is a brick to buy now
            b.lot_id = None
    want: dict[int, tuple[int, str]] = {}
    for b in bricks:
        if b.lot_id is not None and b.flag != "included":
            want[b.lot_id] = (want.get(b.lot_id, (0, ""))[0] + 1, b.role)
    with db.write(con):
        ledger.reserve(con, pid, want)
        con.execute("INSERT INTO project_revisions (rev_id, project_id, parent_rev, mpd_path, summary, author, physics_ok, max_stress, report) VALUES (?,?,?,?,?,?,?,?,?)",
                    (rev, pid, parent, str(file), summary, author, int(v.ok) if statics else None, v.max_stress, json.dumps(asdict(v)) if statics else None))
        con.executemany("INSERT INTO scene_instances VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", [
            (b.id, rev, b.submodel, b.role, b.step, b.lot_id, b.part_id, b.ldraw_id, b.color_id, json.dumps(b.twelve()), b.stress, b.flag) for b in bricks])
        con.execute("DELETE FROM borrow_events WHERE project_id=?", (pid,))
        if p["primary_set"]:
            con.execute("INSERT INTO borrow_events (project_id, target_set, source_set, lot_id, qty_borrowed, reason) "
                        "SELECT a.project_id, ?, o.set_num, a.lot_id, a.qty_used, 'exact_match' FROM allocations a JOIN owned_lots o USING (lot_id) "
                        "WHERE a.project_id=? AND o.set_num<>?", (p["primary_set"], pid, p["primary_set"]))
        con.execute("UPDATE projects SET head_rev=?, mpd_path=? WHERE project_id=?", (rev, str(file), pid))
    return rev


def settle_statics(con, rev: str) -> referee.Verdict:
    """The full check of a revision that was saved before its gravity check was done."""
    bricks = bricks_of(con, rev)
    try:
        v = referee.judge(bricks, trusted=trusted(bricks))
    except referee.Unanswered:                              # some very big builds: say so, or the screen shows "checking" for ever
        v = referee.judge(bricks, statics=False, trusted=trusted(bricks))
        v.doubts.insert(0, "How it carries its weight could not be worked out: it is too big for the solver")
    flag(bricks, v)
    with db.write(con):
        con.execute("UPDATE project_revisions SET physics_ok=?, max_stress=?, report=? WHERE rev_id=?", (int(v.ok), v.max_stress, json.dumps(asdict(v)), rev))
        con.executemany("UPDATE scene_instances SET stress_score=?, status_flag=? WHERE rev_id=? AND instance_id=?", [(b.stress, b.flag, rev, b.id) for b in bricks])
    return v


# ---------------------------------------------------------------- opening
@lru_cache(maxsize=512)
def _flat(places: tuple[str, ...]) -> bool:
    x, y, z = zip(*(json.loads(p)[:3] for p in places))
    return max(y) - min(y) < 0.08 * max(max(x) - min(x), max(z) - min(z))


def sorted_out(con, rev: str | None) -> bool:
    """A kit nobody has built yet: many bricks, all lying low over a wide area."""
    places = tuple(r[0] for r in con.execute("SELECT transform_12 FROM scene_instances WHERE rev_id=?", (rev,)))
    return len(places) > 40 and _flat(places)


def create(con, name: str, primary_set: str | None) -> dict:
    if primary_set:
        primary_set = ledger.resolve_set(con, primary_set)
    pid = ledger.create_project(con, name, primary_set)
    rev = save(con, pid, [], "New project", "user", referee.Verdict(ok=True, parts=0), None, True)
    return {"project_id": pid, "rev_id": rev}


def import_text(con, name: str, text: str, primary_set: str | None, author="user") -> dict:
    """An LDraw model as a project: each of its parts gets a real brick from the shelf, the anchor set's first."""
    m = read_ldraw(text, P.known)
    if not m.parts:
        raise LedgerError("There are no parts in this file that the library knows.")
    pid = ledger.create_project(con, name, primary_set)
    try:
        bricks = from_shelf(con, m, pool_for(con, pid, []), primary_set)
        v = referee.judge(bricks, statics=False, trusted=trusted(bricks))
        rev = save(con, pid, bricks, f"Imported {m.title}", author, v, None, False)
    except Exception:
        delete(con, pid)                             # no empty project stays behind
        raise
    return {"project_id": pid, "rev_id": rev, "bricks": len(bricks), "skipped": m.skipped, "pending_statics": True}


def renew(con, pid: str) -> dict | None:
    """The kit this project was opened from, as it is drawn today, when that is better than what was opened then. A new revision, so Undo brings the old one back."""
    p = project(con, pid)
    root = con.execute("SELECT rev_id, summary FROM project_revisions WHERE project_id=? AND parent_rev IS NULL ORDER BY created_at LIMIT 1", (pid,)).fetchone()
    kits = con.execute("SELECT * FROM kits WHERE kit_id=? OR (? IS NULL AND title=?)", (p["kit_id"], p["kit_id"], p["name"])).fetchall()
    if len(kits) != 1 or not root or not root["summary"].startswith("Imported"):
        return None
    k, ldraw = shelf.text(con, kits[0]["kit_id"])
    m = read_ldraw(ldraw, P.known, shelf.MOST)
    code = assets.from_ldraw_code()
    spots = lambda places: Counter((*np.floor(np.asarray(x) + 0.37).astype(int).tolist(), c) for x, c in places)  # noqa: E731
    now = spots((q["pos"], code.get(q["code"], 9999)) for q in m.parts)
    for rev in (root["rev_id"], p["head_rev"]):
        was = spots((b.pos, b.color_id) for b in bricks_of(con, rev))
        if not m.parts or sum((was & now).values()) > 0.98 * max(was.total(), now.total()) and now.total() <= was.total():
            return None                                         # it is this very drawing already
    bricks = from_shelf(con, m, pool_for(con, pid, []), p["primary_set"])
    v = referee.judge(bricks, statics=False, trusted=trusted(bricks))
    rev = save(con, pid, bricks, f"The repaired drawing of {k['title']}", "user", v, p["head_rev"], False)
    return {"project_id": pid, "rev_id": rev, "bricks": len(bricks), "pending_statics": True}


def from_shelf(con, m: Imported, pool: Pool, primary_set: str | None) -> list[Brick]:
    """The bricks of a model file, each one a real brick from the pool where there is one. A file may name an old mould; the mould on the shelf is drawn."""
    code = assets.from_ldraw_code()
    root = {r["ldraw_id"]: (r["part_id"], r["struct_root"]) for r in con.execute(
        "SELECT ldraw_id, part_id, struct_root FROM cat_parts WHERE ldraw_id IS NOT NULL ORDER BY part_id=ldraw_id, length(name) DESC")}
    for r in con.execute("SELECT m.ext_id, c.part_id, c.struct_root FROM cat_part_map m JOIN cat_parts c USING (part_id) WHERE m.ext='LD' ORDER BY c.part_id"):
        root.setdefault(r["ext_id"], (r["part_id"], r["struct_root"]))
    roots: dict[str, list[dict]] = {}
    for r in con.execute("SELECT v.lot_id, c.struct_root FROM v_leftovers v JOIN cat_parts c USING (part_id)"):
        if r["lot_id"] in pool.lots:                        # a set may land on the shelf between the two looks at it
            roots.setdefault(r["struct_root"], []).append(pool.lots[r["lot_id"]])
    bricks = []
    for k, p in enumerate(m.parts):
        color = code.get(p["code"], 9999)
        now = P.current(p["ldraw_id"])
        part, top = root.get(p["ldraw_id"]) or root.get(now) or (p["ldraw_id"], p["ldraw_id"])
        role = "joint" if any(t in ("pin", "axle", "towball", "towball_socket") for t in P.joints(p["ldraw_id"]).type) else "shell"
        b = Brick(f"m{k + 1}", p["ldraw_id"], part, color, p["pos"], p["rot"], p["submodel"], role, p["step"])
        rows = pool.find(p["ldraw_id"], color) or pool.find(now, color)
        if not rows:
            rows = [r for r in roots.get(top, []) if r["qty_free"] > 0 and r["color_id"] == color and P.same_fit(r["ldraw_id"], p["ldraw_id"])]
            rows.sort(key=lambda r: r["set_num"] != primary_set)
        if rows and P.same_fit(rows[0]["ldraw_id"], p["ldraw_id"]):
            b.ldraw_id = rows[0]["ldraw_id"]
        plain = p["ldraw_id"]
        if not rows and plain.startswith(_BODY):
            rows = [r for r in pool.lots.values() if r["qty_free"] > 0 and r["part_id"].startswith(_BODY)]
            rows.sort(key=lambda r: (r["set_num"] != primary_set, not r["part_id"].startswith(plain), r["color_id"] != color))
        if not rows and plain.startswith("3815"):
            rows = [r for r in pool.lots.values() if r["qty_free"] > 0 and r["part_id"].startswith(_LEGS)]
            rows.sort(key=lambda r: r["set_num"] != primary_set)
        if rows:
            rows[0]["qty_free"] -= 1
            b.lot_id, b.part_id = rows[0]["lot_id"], rows[0]["part_id"]
        elif plain in _BODY_BITS | _LEG_BITS:
            b.part_id = "with the figure"
        bricks.append(b)
    inside = {i for i, share in enclosed(bricks).items() if share > 0.86}
    for b in bricks:
        if b.role == "shell" and b.id in inside:
            b.role = "core_structural"
    return bricks


def read_plan(con, set_num: str, plan: str, pool: Pool) -> tuple[str, list[Brick]]:
    """A model out of a building book, its bricks taken from the pool and their work in it named."""
    shape = {r["part_id"]: r["ldraw_id"] for r in con.execute("SELECT part_id, ldraw_id FROM cat_parts WHERE ldraw_id IS NOT NULL")}
    colors = {r["name"]: r["id"] for r in con.execute("SELECT id, name FROM cat_colors")}
    title, bricks = plans.read(set_num, plan, pool, colors, shape)
    inside = {i for i, share in enclosed(bricks).items() if share > 0.86}
    for b in bricks:
        kinds = P.joints(b.ldraw_id).type
        b.role = "joint" if any(t in ("pin", "axle") or t.startswith("hinge") for t in kinds) else "core_structural" if b.id in inside else "shell"
    return title, bricks


def import_plan(con, set_num: str, plan: str) -> dict:
    """A model out of the set's own building book, as a project, every brick taken from the set."""
    num = ledger.resolve_set(con, set_num)
    pool = pool_for(con, None, [])
    pool.anchor = num
    title, bricks = read_plan(con, num, plan, pool)
    v = referee.judge(bricks)
    pid = ledger.create_project(con, title, num)
    rev = save(con, pid, bricks, f"{title}, from the set's book", "LEGO", v, None, True)
    return {"project_id": pid, "rev_id": rev, "bricks": len(bricks), "skipped": {}}


def import_official(con, set_num: str, file: str | None) -> dict:
    num = ledger.resolve_set(con, set_num)
    models = omr.models(num)
    if not models:
        raise LedgerError(f"LDraw's repository has no model file for {num}. An .mpd or .ldr file of your own can be opened instead.")
    pick = next((m for m in models if m["file"] == file), models[0])
    name = con.execute("SELECT name FROM cat_sets WHERE set_num=?", (num,)).fetchone()["name"]
    title = name if pick["title"].lower() in ("main", name.lower()) else f"{name}: {pick['title']}"
    if pick["file"] != models[0]["file"] and title == name:
        title = f"{name}: {pick['file'].rsplit('_', 1)[-1].removesuffix('.mpd')}"
    with open(pick["path"], encoding="utf-8", errors="replace") as f:
        out = import_text(con, title, f.read(), num)
    return {**out, "author": pick["author"], "models": [{k: m[k] for k in ("file", "title", "author")} for m in models]}


# ---------------------------------------------------------------- reading
def scene(con, pid: str, rev: str | None = None) -> dict:
    p = project(con, pid)
    rev = rev or p["head_rev"]
    r = con.execute("SELECT * FROM project_revisions WHERE rev_id=? AND project_id=?", (rev, pid)).fetchone()
    if not r:
        raise LedgerError("No such revision.")
    rows = con.execute("SELECT i.*, o.set_num, o.bin_label, c.name FROM scene_instances i LEFT JOIN owned_lots o USING (lot_id) "
                       "LEFT JOIN cat_parts c ON c.part_id=i.part_id WHERE i.rev_id=? ORDER BY i.step_num, i.rowid", (rev,)).fetchall()
    names = {x["ldraw_id"]: x["name"] for x in con.execute("SELECT ldraw_id, name FROM cat_parts WHERE part_id=ldraw_id")} if any(not x["name"] for x in rows) else {}
    bricks = [{"id": x["instance_id"], "part": x["part_id"], "ldraw": x["ldraw_id"], "color": x["color_id"], "m": json.loads(x["transform_12"]), "submodel": x["submodel"],
               "role": x["role"], "step": x["step_num"], "lot": x["lot_id"], "set": x["set_num"], "bin": x["bin_label"], "stress": x["stress_score"],
               "flag": x["status_flag"], "seed": seed(x["instance_id"]), "name": x["name"] or names.get(x["ldraw_id"]) or P.label(x["ldraw_id"]),
               "with_figure": x["part_id"] == "with the figure"} for x in rows]
    report = json.loads(r["report"]) if r["report"] else None
    anchor = p["primary_set"]
    count = {"pieces": len(bricks), "from_anchor": sum(b["set"] == anchor and anchor is not None for b in bricks),
             "borrowed": sum(b["set"] is not None and b["set"] != anchor for b in bricks), "missing": sum(b["lot"] is None and not b["with_figure"] for b in bricks)}
    redo = [x["rev_id"] for x in con.execute("SELECT rev_id FROM project_revisions WHERE parent_rev=? ORDER BY created_at DESC, rowid DESC", (rev,))]
    return {"project": {k: p[k] for k in ("project_id", "name", "status", "primary_set", "head_rev")}, "rev": rev, "parent": r["parent_rev"], "redo": redo[0] if redo else None,
            "summary": r["summary"], "author": r["author"], "bricks": bricks, "count": count, "physics": _physics(report), "free": ledger.leftover_total(con)}


def _physics(report: dict | None) -> dict:
    if report is None:
        return {"state": "checking"}
    return {"state": "ok" if report["ok"] else "trouble", **{k: report[k] for k in ("max_stress", "collisions", "floating", "unstable", "doubts", "hot", "joints", "grams", "ms", "unknown")}}


# ---------------------------------------------------------------- changing
def apply_ops(c: BrickCanvas, ops: list[dict]) -> frozenset[str]:
    """Runs a list of changes on a canvas. Returns the bricks they touched."""
    touched = set()
    order = {"remove": 0}                 # take away before putting in, so a swap of two bricks needs no order of its own
    for o in sorted(ops, key=lambda o: order.get(o.get("op"), 1)):
        kind = o.get("op")
        if kind == "remove":
            c.remove(o["id"])
        elif kind == "add":
            if o.get("lot_id") is not None:
                lot = c.pool.like(o["lot_id"])
                part, color, sets = lot["part_id"], lot["color_id"], [lot["set_num"]]
            else:
                part, color, sets = o["part_id"], int(o["color_id"]), o.get("sets")
            touched.add(c.place(part, color, o["pos"], o.get("rot"), o.get("role", "shell"), str(o.get("submodel", "main"))[:60], o.get("step"), sets, bool(o.get("must_join", True)), o.get("id")))
        elif kind == "move":
            continue                      # all together, below
        elif kind == "swap":
            c.swap(o["id"], o.get("part_id"), o.get("color_id"), lot_id=o.get("lot_id"))
            touched.add(o["id"])
        elif kind == "set":
            b = c._get(o["id"])
            changes = {k: o[k] for k in ("submodel", "role", "step") if k in o}
            if changes.get("role", "shell") not in ("core_structural", "joint", "shell", "detail"):
                raise Refused("unknown role")
            c.bricks[b.id] = b.copy(**changes)
        else:
            raise Refused(f"unknown change {kind!r}")
    moves = [(o["id"], o.get("pos"), o.get("rot")) for o in ops if o.get("op") == "move"]
    if moves:
        c.move_many(moves)
        touched |= {m[0] for m in moves}
    return frozenset(touched)


def patch(con, pid: str, base_rev: str, ops: list[dict], summary="", author="user", force=False) -> dict:
    """Applies a change to the newest revision or refuses it whole. `force` keeps a change that weakens the build, never one that overlaps."""
    with lock(pid):
        p = project(con, pid)
        if p["status"] != "draft":
            raise Refused("This build is locked. Take it back to draft to change it.")
        if p["head_rev"] != base_rev:
            raise Refused("The build has moved on since this change was made. Look at the newest version and try again.")
        bricks = bricks_of(con, base_rev)
        c = BrickCanvas(bricks, pool_for(con, pid, bricks), trusted(bricks))
        touched = apply_ops(c, ops)
        rev, waits = keep(con, pid, bricks, list(c.bricks.values()), touched, base_rev, summary or _says(ops), author, force)
        return {"rev_id": rev, "pending_statics": waits}


def keep(con, pid: str, old: list[Brick], now: list[Brick], touched: frozenset[str], base_rev: str, summary: str, author: str, force=False) -> tuple[str, bool]:
    """Judges a change and saves it as the newest revision, or refuses it whole. Returns (revision, whether gravity is still to be checked)."""
    before = report_of(con, base_rev)
    statics = len(now) <= WAIT_FOR_STATICS or author != "user"
    if touched or {b.id for b in old} - {b.id for b in now}:
        if before is None and statics:
            before = settle_statics(con, base_rev)
        v = referee.judge(now, statics=statics, trusted=trusted(now), base=before, changed=touched)
        wrong = referee.news(before, v) if before else [f"{x['a']} and {x['b']} would share the same space" for x in v.collisions if {x["a"], x["b"]} & touched]
        if wrong and not force:
            raise Refused("; ".join(wrong))
    else:
        v, statics = before or referee.Verdict(ok=True, parts=len(now)), before is not None
    return save(con, pid, now, summary, author, v, base_rev, statics), not statics


def _says(ops) -> str:
    n = Counter(o.get("op") for o in ops)
    words = {"add": "Added", "remove": "Removed", "move": "Moved", "swap": "Swapped", "set": "Rearranged"}
    return ", ".join(f"{words.get(k, k)} {q}" for k, q in n.items())


def go_to(con, pid: str, rev: str) -> dict:
    """Undo and redo: makes another revision the newest, with its reservations."""
    with lock(pid):
        if project(con, pid)["status"] != "draft":
            raise Refused("This build is locked. Take it back to draft to change it.")
        if not con.execute("SELECT 1 FROM project_revisions WHERE rev_id=? AND project_id=?", (rev, pid)).fetchone():
            raise LedgerError("No such revision.")
        want: dict[int, tuple[int, str]] = {}
        for b in bricks_of(con, rev):
            if b.lot_id is not None:
                want[b.lot_id] = (want.get(b.lot_id, (0, ""))[0] + 1, b.role)
        with db.write(con):
            ledger.reserve(con, pid, want)
            con.execute("UPDATE projects SET head_rev=? WHERE project_id=?", (rev, pid))
    return {"rev_id": rev, "pending_statics": report_of(con, rev) is None}


def delete(con, pid: str):
    import shutil
    with lock(pid):
        project(con, pid)
        with db.write(con):
            con.execute("DELETE FROM projects WHERE project_id=?", (pid,))
        shutil.rmtree(paths.PROJECTS / pid, ignore_errors=True)
