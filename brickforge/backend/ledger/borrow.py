"""What a build is missing, and which other bag has it.

Every need is tried in the same order: the exact part and colour, the same part in another colour, an equal mould, and last
two or more smaller parts that fill the same footprint. The first set asked is always the one the build is anchored on.
"""
from __future__ import annotations

import re
from functools import lru_cache

from backend.canvas import parts as shapes

RECT = re.compile(r"^(Brick|Plate|Tile) (\d+) x (\d+)(?: with Groove)?$")


def _free(con, taken) -> list[dict]:
    rows = [dict(r) for r in con.execute(
        "SELECT v.*, c.struct_root, c.name, c.cat_id FROM v_leftovers v JOIN cat_parts c USING (part_id)")]
    for r in rows:
        r["qty_free"] -= taken.get(r["lot_id"], 0)
    return [r for r in rows if r["qty_free"] > 0]


def rect(name: str) -> tuple[str, int, int] | None:
    m = RECT.match(name)
    return (m[1], *sorted((int(m[2]), int(m[3])))) if m else None


@lru_cache(maxsize=4096)
def _cover(w: int, d: int, tiles: tuple[tuple[int, int, int], ...]) -> tuple[tuple[int, int, int, int], ...] | None:
    """Fills a w x d footprint exactly with (width, depth, count) tiles, as few as it can. Returns (x, z, width, depth) each."""
    best: list = [None]

    def place(grid, used, counts):
        if best[0] is not None and len(used) >= len(best[0]):
            return
        spot = next(((x, z) for x in range(w) for z in range(d) if not grid >> (x * d + z) & 1), None)
        if spot is None:
            best[0] = tuple(used)
            return
        x, z = spot
        for k, (a, b, _) in enumerate(tiles):
            if not counts[k]:
                continue
            for tw, td in {(a, b), (b, a)}:
                if x + tw > w or z + td > d:
                    continue
                mask = 0
                for i in range(tw):
                    for j in range(td):
                        mask |= 1 << ((x + i) * d + z + j)
                if grid & mask:
                    continue
                counts[k] -= 1
                place(grid | mask, [*used, (x, z, tw, td)], counts)
                counts[k] += 1

    if w * d <= 64:
        place(0, [], [t[2] for t in tiles])
    return best[0]


def find(con, need: list[dict], anchor: str | None, taken: dict[int, int] | None = None, allow_other_sets=True, any_color_roles=("core_structural",)) -> dict:
    """need: rows of part_id, color_id, qty, role. Returns picks (lot by lot) and what no bag can give.

    A visible part may change its mould but not its colour; a hidden one (any_color_roles) may change both.
    """
    taken = dict(taken or {})
    pool = _free(con, taken)
    names = {r["part_id"]: (r["name"], r["struct_root"], r["ldraw_id"]) for r in con.execute(
        f"SELECT part_id, name, struct_root, ldraw_id FROM cat_parts WHERE part_id IN ({','.join('?' * len(need))})", [n["part_id"] for n in need])}
    picks, missing = [], []
    order = lambda r: (r["set_num"] != anchor, -r["qty_free"], r["lot_id"])  # noqa: E731

    def take(rows, qty, how, want):
        for r in sorted(rows, key=order):
            if not qty:
                break
            n = min(qty, r["qty_free"])
            if n <= 0:
                continue
            r["qty_free"] -= n
            qty -= n
            picks.append({"for_part": want["part_id"], "for_color": want["color_id"], "role": want["role"], "how": how, "lot_id": r["lot_id"],
                          "set_num": r["set_num"], "bin_label": r["bin_label"], "part_id": r["part_id"], "ldraw_id": r["ldraw_id"],
                          "color_id": r["color_id"], "qty": n, "borrowed": r["set_num"] != anchor})
        return qty

    for want in need:
        left = want["qty"]
        name, root, ldraw = names.get(want["part_id"], (want["part_id"], want["part_id"], None))
        usable = pool if allow_other_sets else [r for r in pool if r["set_num"] == anchor]
        hidden = want["role"] in any_color_roles
        exact = [r for r in usable if r["part_id"] == want["part_id"] and r["color_id"] == want["color_id"]]
        left = take(exact, left, "exact_match", want)
        if left and hidden:
            left = take([r for r in usable if r["part_id"] == want["part_id"]], left, "color_swap", want)
        if left:
            alike = [r for r in usable if r["struct_root"] == root and r["part_id"] != want["part_id"] and (hidden or r["color_id"] == want["color_id"])
                     and shapes.same_fit(r["ldraw_id"], ldraw)]
            left = take(alike, left, "structural_swap", want)
        shape = rect(name)
        while left and shape:
            tiles: dict[tuple[int, int], list[dict]] = {}
            for r in usable:
                s = rect(r["name"]) if r["qty_free"] > 0 and (hidden or r["color_id"] == want["color_id"]) else None
                if s and s[0] == shape[0] and s[1:] != shape[1:]:
                    tiles.setdefault(s[1:], []).append(r)
            kinds = tuple(sorted(((a, b, min(8, sum(r["qty_free"] for r in rs))) for (a, b), rs in tiles.items()), key=lambda t: -t[0] * t[1]))
            laid = _cover(shape[1], shape[2], kinds) if kinds else None
            if not laid:
                break
            for x, z, w, d in laid:
                take(tiles[tuple(sorted((w, d)))], 1, "composite", want)
                picks[-1]["at"] = [x, z, w, d]
            left -= 1
        if left:
            missing.append({**want, "qty": left, "name": name})
    borrowed = {}
    for p in picks:
        if p["borrowed"]:
            borrowed[p["set_num"]] = borrowed.get(p["set_num"], 0) + p["qty"]
    return {"picks": picks, "missing": missing, "borrowed_from": borrowed, "complete": not missing}


def swaps(con, part_id: str, color_id: int, anchor: str | None = None, limit=40) -> list[dict]:
    """The free parts that could stand where this one stands: same part and colour, same part, equal mould, smaller parts."""
    me = con.execute("SELECT * FROM cat_parts WHERE part_id=?", (part_id,)).fetchone()
    if not me:
        return []
    out = []
    for r in _free(con, {}):
        if r["part_id"] == part_id:
            kind = "exact" if r["color_id"] == color_id else "color"
        elif r["struct_root"] == me["struct_root"] and shapes.same_fit(r["ldraw_id"], me["ldraw_id"]):
            kind = "alias"
        else:
            continue
        out.append({**r, "kind": kind, "from_anchor": r["set_num"] == anchor})
    rank = {"exact": 0, "color": 1, "alias": 2}
    out.sort(key=lambda r: (rank[r["kind"]], not r["from_anchor"], r["color_id"] != color_id, -r["qty_free"]))
    shape = rect(me["name"])
    if shape and shape[1] * shape[2] > 1:
        need = [{"part_id": part_id, "color_id": color_id, "qty": 1, "role": "core_structural"}]
        others = {r["lot_id"]: r["qty_free"] for r in out}
        got = find(con, need, anchor, taken=others)
        if got["complete"] and any(p["how"] == "composite" for p in got["picks"]):
            out = out[:limit - 1] + [{"kind": "composite", "pieces": got["picks"], "name": " + ".join(
                f"{p['at'][2]}x{p['at'][3]}" for p in got["picks"]), "qty_free": 1}]
    return out[:limit]
