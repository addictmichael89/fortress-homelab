"""Bakes parts the first time somebody needs them and hands out the colours."""
from __future__ import annotations

import json
import re
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache

from backend import paths
from backend.assets.ldraw import colors
from backend.ledger import db

BLENDER = "blender"
BATCH, CREWS = 40, 4                                       # parts per Blender run, and how many runs side by side
_GOOD = re.compile(r"[a-z0-9_-]{1,40}")
_LOCK = {0: threading.Lock(), 1: threading.Lock()}
_failed: dict[tuple[str, int], str] = {}


def file(part: str, lod: int):
    return paths.GLB / f"{part}.lod{lod}.glb"


def _blender(some: list[str], lod: int):
    return subprocess.run([BLENDER, "-b", "--factory-startup", "--python-exit-code", "3", "--python", str(paths.ROOT / "backend/assets/bake_part.py"), "--",
                           str(paths.LDRAW), str(paths.GLB), str(lod), *some], capture_output=True, text=True, timeout=600)


def bake(parts, lod: int) -> dict[str, str]:
    """Makes sure these parts are baked. Returns part -> why, for the ones that cannot be."""
    want = sorted({p for p in parts if _GOOD.fullmatch(p) and (paths.LDRAW / "parts" / f"{p}.dat").exists()})
    bad = {p: "no such part" for p in set(parts) - set(want)}
    if all(file(p, lod).exists() for p in want):
        return bad
    with _LOCK[lod]:
        todo = [p for p in want if not file(p, lod).exists() and (p, lod) not in _failed]
        paths.GLB.mkdir(parents=True, exist_ok=True)
        size = min(BATCH, max(8, -(-len(todo) // CREWS)))
        lots = [todo[k:k + size] for k in range(0, len(todo), size)]
        with ThreadPoolExecutor(CREWS) as crew:
            runs = [(some, crew.submit(_blender, some, lod)) for some in lots]
        for some, job in runs:
            run = job.result()
            con = db.connect()
            for line in run.stdout.splitlines():
                if not line.startswith("BAKED "):
                    continue
                r = json.loads(line[6:])
                if "error" in r:
                    _failed[r["part"], lod] = r["error"]
                    continue
                con.execute(f"INSERT INTO asset_cache (ldraw_id, lod{lod}_path{', tri_count_l1' if lod == 1 else ''}) VALUES (?, ?{', ?' if lod == 1 else ''}) "
                            f"ON CONFLICT (ldraw_id) DO UPDATE SET lod{lod}_path=excluded.lod{lod}_path{', tri_count_l1=excluded.tri_count_l1' if lod == 1 else ''}, "
                            "baked_at=CURRENT_TIMESTAMP", (r["part"], r["file"], *([r["tris"]] if lod == 1 else [])))
            con.close()
            for p in some:
                if not file(p, lod).exists():
                    _failed.setdefault((p, lod), "Blender stopped before this part was done")
    return bad | {p: _failed[p, lod] for p in want if (p, lod) in _failed}


@lru_cache(maxsize=1)
def ldraw_colors() -> dict[int, dict]:
    return colors(paths.LDRAW / "LDConfig.ldr")


@lru_cache(maxsize=1)
def palette() -> dict[int, dict]:
    """Rebrickable colour id -> how it looks. The look is LDraw's when the colour is known there."""
    con = db.connect()
    out = {}
    for r in con.execute("SELECT * FROM cat_colors"):
        look = ldraw_colors().get(r["ldraw_code"])
        if look is None:
            rgb = [int(r["rgb"][k:k + 2], 16) / 255 for k in (0, 2, 4)]
            look = {"hex": f"#{r['rgb']}", "alpha": 0.5 if r["is_trans"] else 1, "finish": "trans" if r["is_trans"] else "abs", "trans": bool(r["is_trans"]), "glow": 0,
                    "linear": [round(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4, 5) for v in rgb]}
        out[r["id"]] = {**look, "id": r["id"], "name": r["name"], "ldraw": r["ldraw_code"] if r["ldraw_code"] is not None else 16}
    con.close()
    return out


@lru_cache(maxsize=1)
def from_ldraw_code() -> dict[int, int]:
    """LDraw colour code -> Rebrickable's id. Rubber black and plain black are both black to Rebrickable."""
    con = db.connect()
    out = {r["ext_id"]: r["color_id"] for r in con.execute("SELECT * FROM cat_color_map WHERE ext='LD' ORDER BY color_id = ext_id")}
    con.close()
    return out


@lru_cache(maxsize=4096)
def _codes(part: str) -> frozenset[int]:
    """The fixed colours a baked part has besides its own: prints and second materials, read from its GLB."""
    data = file(part, 0).read_bytes() if file(part, 0).exists() else b""
    if len(data) < 20:
        return frozenset()
    head = json.loads(data[20:20 + int.from_bytes(data[12:16], "little")])
    return frozenset(int(m["name"][1:].split(".")[0]) for m in head.get("materials", []) if re.fullmatch(r"c\d+(\.\d+)?", m["name"]))


def printed_codes(parts) -> set[int]:
    return set().union(*(_codes(p) for p in parts)) if parts else set()
