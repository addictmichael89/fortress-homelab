"""Loads Rebrickable's daily CSV files into the ledger's catalogue, and fetches new ones at most once a day.

Parts data by Rebrickable (https://rebrickable.com).
"""
from __future__ import annotations

import csv
import gzip
import json
import time
import urllib.request
from pathlib import Path

from backend import paths
from backend.ledger import db

FILES = ("themes", "colors", "part_categories", "parts", "part_relationships", "elements", "sets", "minifigs", "inventories",
         "inventory_parts", "inventory_sets", "inventory_minifigs", "part_mappings", "color_mappings", "set_mappings")
CDN = "https://cdn.rebrickable.com/media/downloads/{}.csv.gz"
DAY = 24 * 3600


def refresh(folder: Path = paths.REBRICKABLE) -> list[str]:
    """Downloads the files older than a day. Returns the names that were fetched."""
    folder.mkdir(parents=True, exist_ok=True)
    got = []
    for name in FILES:
        file = folder / f"{name}.csv.gz"
        if file.exists() and time.time() - file.stat().st_mtime < DAY:
            continue
        req = urllib.request.Request(CDN.format(name), headers={"User-Agent": "BrickForge/1.0 (daily mirror)"})
        with urllib.request.urlopen(req, timeout=120) as r:
            data = r.read()
        gzip.decompress(data)   # a cut-off download must not replace a good file
        part = file.with_suffix(".part")
        part.write_bytes(data)
        part.replace(file)
        got.append(name)
    return got


def _rows(name: str):
    with gzip.open(paths.REBRICKABLE / f"{name}.csv.gz", "rt", encoding="utf-8", newline="") as f:
        yield from csv.DictReader(f)


def _int(v):
    return int(v) if v not in ("", None) else None


def _ldraw_files() -> set[str]:
    return {p.name[:-4].lower() for p in (paths.LDRAW / "parts").glob("*.dat")}


def _roots(rels) -> dict[str, str]:
    """part -> the plain mould it stands for. Prints and patterns fall to their parent, mould variants and alternates share one."""
    top: dict[str, str] = {}

    def find(k):
        top.setdefault(k, k)
        while top[k] != k:
            top[k] = k = top[top[k]]
        return k

    for kind, child, parent in rels:
        if kind in ("P", "T", "M", "A"):
            a, b = find(child), find(parent)
            if a != b:
                top[a] = b
    return {k: find(k) for k in list(top)}


def load(con) -> dict:
    """Replaces the catalogue tables; the ledger's own tables are not touched."""
    began = time.time()
    rels = [(r["rel_type"], r["child_part_num"], r["parent_part_num"]) for r in _rows("part_relationships")]
    roots = _roots(rels)
    parents: dict[str, list[str]] = {}
    for kind, child, parent in rels:
        if kind in ("P", "T"):
            parents.setdefault(child, []).insert(0, parent)
    for like in ("M", "A"):                                    # another mould of the same part before a part that only stands in for it
        for kind, child, parent in rels:
            if kind == like:
                parents.setdefault(child, []).append(parent)
                parents.setdefault(parent, []).append(child)
    mapped: dict[str, list[str]] = {}
    maps = []
    for r in _rows("part_mappings"):
        maps.append((r["part_num"], r["ext_system"], r["ext_id"]))
        if r["ext_system"] == "LD":
            mapped.setdefault(r["part_num"], []).append(r["ext_id"].lower().removesuffix(".dat"))
    files = _ldraw_files()

    def ldraw(part):
        """The LDraw file that draws this part: its own, a mapped one, else the plain mould's."""
        seen, todo = set(), [part]
        while todo:
            p = todo.pop(0)
            if p in seen or len(seen) > 40:
                continue
            seen.add(p)
            for c in (p.lower(), *mapped.get(p, ())):
                if c in files:
                    return c
            todo += parents.get(p, [])
        return None

    cats = {r["id"]: r["name"] for r in _rows("part_categories")}
    themes = {r["id"]: r for r in _rows("themes")}
    ld_color, bl_color, color_map = {}, {}, []
    for r in _rows("color_mappings"):
        if r["ext_system"] not in ("LD", "BL"):
            continue
        color_map.append((int(r["id"]), r["ext_system"], int(r["ext_id"])))
        if r["ext_system"] == "BL":
            bl_color.setdefault(r["id"], int(r["ext_id"]))
        elif r["id"] not in ld_color or r["ext_id"] == r["id"]:      # one colour has several LDraw codes; the one with its own number is the plain plastic
            ld_color[r["id"]] = int(r["ext_id"])

    def fill(table, cols, rows):
        con.execute(f"DELETE FROM {table}")
        con.executemany(f"INSERT OR REPLACE INTO {table} VALUES ({','.join('?' * cols)})", rows)

    with db.write(con):
        fill("cat_themes", 3, ((_int(r["id"]), r["name"], _int(r["parent_id"])) for r in themes.values()))
        fill("cat_categories", 2, ((int(i), n) for i, n in cats.items()))
        fill("cat_colors", 6, ((int(r["id"]), r["name"], r["rgb"], int(r["is_trans"].lower().startswith("t")), ld_color.get(r["id"]), bl_color.get(r["id"]))
                               for r in _rows("colors")))
        fill("cat_color_map", 3, color_map)
        fill("cat_sets", 6, ((r["set_num"], r["name"], _int(r["year"]), _int(r["theme_id"]), _int(r["num_parts"]), r["img_url"]) for r in _rows("sets")))
        con.executemany("INSERT OR REPLACE INTO cat_sets VALUES (?,?,NULL,NULL,?,?)",
                        ((r["fig_num"], r["name"], _int(r["num_parts"]), r["img_url"]) for r in _rows("minifigs")))
        parts = [(r["part_num"], r["name"], _int(r["part_cat_id"]), ldraw(r["part_num"]), roots.get(r["part_num"], r["part_num"])) for r in _rows("parts")]
        fill("cat_parts", 5, parts)
        fill("cat_inventories", 3, ((int(r["id"]), int(r["version"]), r["set_num"]) for r in _rows("inventories")))
        fill("cat_inventory_parts", 6, ((int(r["inventory_id"]), r["part_num"], int(r["color_id"]), int(r["quantity"]),
                                         int(r["is_spare"].lower().startswith("t")), r["img_url"]) for r in _rows("inventory_parts")))
        fill("cat_inventory_sets", 3, ((int(r["inventory_id"]), r["set_num"], int(r["quantity"])) for r in _rows("inventory_sets")))
        fill("cat_inventory_minifigs", 3, ((int(r["inventory_id"]), r["fig_num"], int(r["quantity"])) for r in _rows("inventory_minifigs")))
        fill("cat_relationships", 3, rels)
        fill("cat_part_map", 3, maps)
        fill("fts_parts", 3, ((p[0], p[1], cats.get(str(p[2]), "")) for p in parts))
        fill("fts_sets", 3, ((r["set_num"], r["name"], themes.get(r["theme_id"], {}).get("name", "")) for r in _rows("sets")))
        stamp = max((paths.REBRICKABLE / f"{n}.csv.gz").stat().st_mtime for n in FILES)
        con.execute("INSERT OR REPLACE INTO cat_meta VALUES ('mirror', ?)", (json.dumps({"files_from": stamp, "loaded": time.time()}),))
    count = lambda t: con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]  # noqa: E731
    return {"sets": count("cat_sets"), "parts": count("cat_parts"), "inventory_rows": count("cat_inventory_parts"),
            "parts_with_shape": con.execute("SELECT COUNT(*) FROM cat_parts WHERE ldraw_id IS NOT NULL").fetchone()[0],
            "seconds": round(time.time() - began, 1)}
