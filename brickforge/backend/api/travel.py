"""One kit, set or build made ready for the travel app: its bricks in their own frame, what turns, and all the app must know about each part."""
from __future__ import annotations

import re

from backend.api import assets, objects, studio
from backend.canvas import motion, parts as P
from backend.canvas.canvas import Pool, Refused
from backend.ledger import omr

AT_ONCE = 800             # bricks: up to here what turns is sent along


def shape(part: str) -> dict:
    """Where a part's studs and holes are, and how big it is."""
    j, box = P.joints(part), P.bounds(part)
    pick = [k for k, t in enumerate(j.type) if t in ("stud", "open_stud", "antistud")]
    return {"box": [b.tolist() for b in box] if box else None,
            "studs": [[*map(float, j.at[k]), *map(float, j.axis[k])] for k in pick if j.type[k] != "antistud"],
            "holes": [[*map(float, j.at[k]), *map(float, j.axis[k])] for k in pick if j.type[k] == "antistud"]}


def boxy(kind: str, name: str, part: str) -> list | None:
    """The body of a plain brick, plate or tile without its studs: what no other body may share."""
    if not re.match(r"(Brick|Plate|Tile) \d+ x \d+( x [\d/ ]+)?($| \(| with (Groove|Side Studs))", name) or kind.split()[0] not in ("Bricks", "Plates", "Tiles"):
        return None
    lo, hi = P.bounds(part)
    return [[round(float(lo[0]), 2), max(0.0, round(float(lo[1]), 2)), round(float(lo[2]), 2)], [round(float(v), 2) for v in hi]]


def names_of(con) -> dict[str, str]:
    return {r["ldraw_id"]: r["name"] for r in con.execute("SELECT ldraw_id, name FROM cat_parts WHERE ldraw_id IS NOT NULL ORDER BY part_id=ldraw_id")}


def kinds_of(con) -> dict[str, tuple[str, str]]:
    return {r["part_id"]: (r["name"], r["kind"] or "Other") for r in con.execute("SELECT c.part_id, c.name, k.name AS kind FROM cat_parts c LEFT JOIN cat_categories k ON k.id=c.cat_id")}


def part(ldraw: str, names: dict, kinds: dict) -> dict:
    name, kind = kinds.get(ldraw) or (names.get(ldraw, ldraw), "Other")
    return {"name": name, "kind": kind, "shape": shape(ldraw), "body": boxy(kind, name, ldraw)}


def _in_order(bricks: list) -> list:
    home = sorted(objects._home(bricks), key=lambda b: (b.step, -round(float(b.pos[1]))))
    for k, b in enumerate(home):
        b.id = f"b{k}"
    return home


def _joints(home: list, names: dict) -> list[dict]:
    return [{**j, "bricks": [int(i[1:]) for i in j["bricks"]]} for j in motion.moves(home, names)]


def packed(names: dict, key: str, title: str, shelf: str, bricks: list, author: str = "", turns: bool = True) -> dict:
    home = _in_order(bricks)
    joints = _joints(home, names) if turns else []
    return {"id": key, "title": title, "shelf": shelf, "by": author, "joints": joints,
            "bricks": [[b.ldraw_id, b.part_id, b.color_id, [round(x, 4) for x in b.twelve()], b.submodel, b.role, b.step] for b in home]}


def _read(con, key: str) -> tuple[str, str, list, int]:
    """`kit:12` of the long list, `set:7249-1` of the LDraw repository, or `home:<build>.<version>`, a build that stands in this studio."""
    sort, _, name = key.partition(":")
    if sort == "kit":
        author = con.execute("SELECT author FROM kits WHERE kit_id=?", (objects.kit_row(con, name),)).fetchone()["author"]
        title, bricks = objects._kit(con, name, Pool([]))
    elif sort == "set" and (found := omr.models(name)):
        author = found[0]["author"]
        title, bricks = objects._official(con, name, found[0]["file"], Pool([]))
    elif sort == "home":
        author, (title, bricks) = "", objects._build(con, name.split(".")[0], None)
    else:
        raise Refused("that kit is not on the list any more")
    failed = assets.bake(sorted({b.ldraw_id for b in bricks}), 1)
    bricks = [b for b in bricks if b.ldraw_id not in failed]
    return title, author, bricks, len(failed)


def kit(con, key: str) -> dict:
    """Everything to keep a kit. What turns in a big one takes a while to find: `turns_later` says to ask for that on its own."""
    title, author, bricks, lost = _read(con, key)
    names, kinds, later = names_of(con), kinds_of(con), len(bricks) > AT_ONCE
    return {"model": packed(names, key, title, "Saved from the big list", bricks, author, not later), "left_out": lost, "turns_later": later,
            "parts": {p: part(p, names, kinds) for p in sorted({b.ldraw_id for b in bricks})}, "titles": {b.part_id: kinds[b.part_id] for b in bricks if b.part_id in kinds}}


def turns(con, key: str) -> dict:
    return {"joints": _joints(_in_order(_read(con, key)[2]), names_of(con))}
