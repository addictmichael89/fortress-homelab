"""A base of any size under a build: a grid of studs, each cell one real LEGO colour, laid with plates and tiles that were really made in that colour.

A ground is {"w", "d", "cells", "smooth", "props"}: colours row by row with the far edge first, whether each cell is a tile, and the plants and stones on it."""
from __future__ import annotations

import io
from collections import Counter
from functools import lru_cache

import numpy as np
from PIL import Image, ImageOps

from backend.api import assets
from backend.canvas import parts as P
from backend.canvas.canvas import Refused
from backend.canvas.model import seed

LOW, HIGH = 4, 96
PLATES = {"91405": (16, 16), "92438": (16, 8), "41539": (8, 8), "3028": (12, 6), "3033": (10, 6), "3036": (8, 6), "3958": (6, 6), "3029": (12, 4), "3030": (10, 4), "3035": (8, 4), "3032": (6, 4),
          "3031": (4, 4), "2445": (12, 2), "3832": (10, 2), "3034": (8, 2), "3795": (6, 2), "3020": (4, 2), "3021": (3, 2), "3022": (2, 2), "4477": (10, 1), "3460": (8, 1), "3666": (6, 1), "3710": (4, 1),
          "3623": (3, 1), "3023": (2, 1), "3024": (1, 1)}
TILES = {"69729": (6, 2), "87079": (4, 2), "26603": (3, 2), "3068b": (2, 2), "4162": (8, 1), "6636": (6, 1), "2431": (4, 1), "63864": (3, 1), "3069b": (2, 1), "3070b": (1, 1)}
# what can stand on it: part, studs across, the colours it may have (the first is the usual one)
PROPS = {"tree": ("3470", 4, ("Green",)), "pine": ("3471", 4, ("Green",)), "small_pine": ("2435", 2, ("Green",)), "bush": ("6064", 2, ("Green",)),
         "flower": ("33291", 1, ("Red", "Yellow", "White", "Bright Pink", "Medium Lavender", "Bright Light Orange", "Dark Azure")), "rock": ("54200", 1, ("Light Bluish Gray", "Dark Bluish Gray"))}
CARRIER = "Dark Bluish Gray"
AHEAD, ASIDE = [1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 0, 1, 0, 1, 0, -1, 0, 0]


# ---------------------------------------------------------------- colours
_made: dict[str, set[int]] = {}


def made(con) -> dict[str, set[int]]:
    """Part -> the colours it was sold in."""
    if not _made:
        ids = [*PLATES, *TILES, *(p[0] for p in PROPS.values())]
        found: dict[str, set[int]] = {i: set() for i in ids}
        for r in con.execute(f"SELECT DISTINCT part_id, color_id FROM cat_inventory_parts WHERE part_id IN ({','.join('?' * len(ids))})", ids):
            found[r["part_id"]].add(r["color_id"])
        _made.update(found)
    return _made


def colors(con) -> dict[str, int]:
    """Name -> id of the solid colours that are common enough as 1x1 plates to paint with, in a pleasant order."""
    look = assets.palette()
    rows = con.execute("SELECT color_id, COUNT(*) AS n FROM cat_inventory_parts WHERE part_id='3024' GROUP BY 1 HAVING n>=40").fetchall()
    ids = [r["color_id"] for r in rows if r["color_id"] in look and look[r["color_id"]]["finish"] == "abs"]

    def order(c):
        L, a, b = oklab(np.array([look[c]["linear"]]))[0]
        grey = np.hypot(a, b) < 0.03
        return (0, -L, 0) if grey else (1, round((np.degrees(np.arctan2(b, a)) - 15) % 360 / 40), -L)
    return {look[c]["name"]: c for c in sorted(ids, key=order)}


def oklab(rgb):
    lms = np.cbrt(np.maximum(rgb @ np.array([[.4122214708, .2119034982, .0883024619], [.5363325363, .6806995451, .2817188376], [.0514459929, .1073969566, .6299787005]]), 0))
    return lms @ np.array([[.2104542553, 1.9779984951, .0259040371], [.7936177850, -2.4285922050, .7827717662], [-.0040720468, .4505937099, -.8086757660]])


# ---------------------------------------------------------------- making one
def blank(w: int, d: int, color: int, smooth=False) -> dict:
    return {"w": w, "d": d, "cells": [color] * (w * d), "smooth": [int(smooth)] * (w * d), "props": []}


def check(con, g: dict) -> dict:
    w, d = g["w"], g["d"]
    if not (LOW <= w <= HIGH and LOW <= d <= HIGH):
        raise Refused(f"a base is {LOW} to {HIGH} studs each way")
    if len(g["cells"]) != w * d or len(g["smooth"]) != w * d:
        raise Refused("the picture and the size of the base do not agree")
    if set(g["cells"]) - set(colors(con).values()):
        raise Refused("there is a colour in it that plates are not made in")
    if any(p["kind"] not in PROPS for p in g["props"]):
        raise Refused("there is something on it that the library does not know")
    return g


def resize(g: dict, w: int, d: int) -> dict:
    """More or less of the same base around its middle; new cells carry on what was at the edge."""
    cut = lambda a: np.array(a).reshape(g["d"], g["w"])[np.clip(np.arange(d) + (g["d"] - d) // 2, 0, g["d"] - 1)][:, np.clip(np.arange(w) + (g["w"] - w) // 2, 0, g["w"] - 1)].ravel().tolist()  # noqa: E731
    sx, sz = (w - g["w"]) // 2 + (w - g["w"]) % 2, (d - g["d"]) // 2 + (d - g["d"]) % 2
    keep = [{**p, "x": p["x"] + sx, "z": p["z"] + sz} for p in g["props"]]
    n = lambda p: PROPS[p["kind"]][1]  # noqa: E731
    return {"w": w, "d": d, "cells": cut(g["cells"]), "smooth": cut(g["smooth"]), "props": [p for p in keep if 0 <= p["x"] <= w - n(p) and 0 <= p["z"] <= d - n(p)]}


def picture(con, data: bytes, w: int, d: int, tones: int, behind: int, smooth: bool) -> dict:
    """Somebody's picture as plates: cropped to the base, few colours, clean edges and no lone specks."""
    try:
        img = ImageOps.exif_transpose(Image.open(io.BytesIO(data)))
        img.thumbnail((2400, 2400))
        img = img.convert("RGBA")
    except Exception as e:
        raise Refused("that file is not a picture this can read") from e
    fine = 5                                            # each stud looks at 5x5 points and takes the colour most of them have
    img = np.asarray(ImageOps.fit(img, (w * fine, d * fine), Image.Resampling.BOX), float) / 255
    rgb, alpha = np.where(img[..., :3] <= 0.04045, img[..., :3] / 12.92, ((img[..., :3] + 0.055) / 1.055) ** 2.4), img[..., 3]
    look, ids = assets.palette(), list(colors(con).values())
    lab, inks = oklab(rgb.reshape(-1, 3)), oklab(np.array([look[c]["linear"] for c in ids]))
    seen = alpha.reshape(-1) > 0.5
    far = ((lab[:, None] - inks[None]) ** 2).sum(-1) if len(lab) * len(ids) < 3e7 else np.stack([((lab - i) ** 2).sum(-1) for i in inks], 1)
    # the few colours that together come closest to the picture, picked one by one
    best, chosen = np.full(int(seen.sum()), np.inf), []
    use = far[seen]
    for _ in range(min(tones, len(ids))):
        if not len(use):
            break
        gain = np.minimum(best[:, None], use).sum(0)
        k = int(gain.argmin())
        if k in chosen or (chosen and best.sum() - gain[k] < 0.004 * len(use) * 0.05):
            break
        chosen.append(k)
        best = np.minimum(best, use[:, k])
    ink = np.full(len(lab), behind)
    if chosen:
        ink = np.where(seen, np.array(ids)[np.array(chosen)[far[:, chosen].argmin(1)]], behind)
    cells = _vote(ink.reshape(d, fine, w, fine).transpose(0, 2, 1, 3).reshape(d, w, -1))
    return {"w": w, "d": d, "cells": _despeckle(cells).ravel().tolist(), "smooth": [int(smooth)] * (w * d), "props": []}


def _vote(a):
    kinds = np.unique(a)
    return kinds[np.stack([(a == k).sum(-1) for k in kinds], -1).argmax(-1)]


def _despeckle(a):
    """A stud with no neighbour of its own colour takes the colour most of its neighbours have."""
    p = np.pad(a, 1, mode="edge")
    near = np.stack([p[1 + i:p.shape[0] - 1 + i, 1 + j:p.shape[1] - 1 + j] for i in (-1, 0, 1) for j in (-1, 0, 1) if i or j], -1)
    alone = (near == a[..., None]).sum(-1) == 0
    same = near.max(-1) == near.min(-1)                 # an eye or a star in an even field is meant to be there
    return np.where(alone & ~same, _vote(near), a)


# ---------------------------------------------------------------- laying it
def cover(kind: np.ndarray, sizes: dict[str, tuple[int, int]], allowed) -> list[tuple[str, int, int, int, int]]:
    """Covers equal cells with the biggest pieces that fit. Yields (part, column, row, columns, rows); -1 stays open."""
    d, w = kind.shape
    left = kind.copy()
    ways = sorted({(p, *s) for p, (a, b) in sizes.items() for s in ((a, b), (b, a))}, key=lambda t: (-t[1] * t[2], -t[1]))
    out = []
    for z in range(d):
        for x in range(w):
            k = left[z, x]
            if k < 0:
                continue
            for part, a, b in ways:
                if x + a <= w and z + b <= d and allowed(part, int(k)) and (left[z:z + b, x:x + a] == k).all():
                    left[z:z + b, x:x + a] = -1
                    out.append((part, x, z, a, b))
                    break
            else:
                raise Refused("there is no piece of that colour that fits")
    return out


def stand(bricks) -> dict:
    """Where a base has to lie so that the build stands on its studs."""
    if not bricks:
        return {"y": 0.0, "x": 0.0, "z": 0.0, "px": 10.0, "pz": 10.0, "boxes": [], "loose": [], "grips": True}
    boxes = []
    for b in bricks:
        lo, hi = P.bounds(b.ldraw_id)
        c = np.array([[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])]) @ b.rot.T + b.pos
        boxes.append((c.min(0), c.max(0)))
    floor = max(hi[1] for _, hi in boxes)
    low, high = np.min([a for a, _ in boxes], 0), np.max([b for _, b in boxes], 0)
    phases, tubes = Counter(), []
    for b, (lo, hi) in zip(bricks, boxes):
        if hi[1] < floor - 3:
            continue
        mine, j = set(), P.joints(b.ldraw_id)
        for t, a, way in zip(j.type, j.at, j.axis):
            at = b.rot @ a + b.pos
            if t == "antistud" and abs((b.rot @ way)[1]) > 0.99 and at[1] > floor - 5:
                mine.add((round(float(at[0]) % 20, 1) % 20, round(float(at[2]) % 20, 1) % 20))
        phases.update(mine)
        tubes.append((mine, (lo, hi)))
    px, pz = phases.most_common(1)[0][0] if phases else (10.0, 10.0)
    return {"y": float(floor), "x": float(low[0] + high[0]) / 2, "z": float(low[2] + high[2]) / 2, "px": px, "pz": pz, "grips": bool(phases),
            "loose": [box for mine, box in tubes if mine != {(px, pz)}],              # tyres, and what stands askew: no stud fits under them
            "boxes": [(a, b) for a, b in boxes if b[1] > floor - 170]}


def corner(at: dict, w: int, d: int) -> tuple[float, float]:
    """The middle of the stud at the left in the front row."""
    return at["px"] + 20 * round((at["x"] - at["px"] - 10 * (w - 1)) / 20), at["pz"] + 20 * round((at["z"] - at["pz"] - 10 * (d - 1)) / 20)


def shadow(at: dict, w: int, d: int) -> tuple[int, int, int, int] | None:
    """The cells the build covers, as x, y, width, depth with y from the far edge."""
    if not at["boxes"]:
        return None
    x0, z0 = corner(at, w, d)
    lo, hi = np.min([a for a, _ in at["boxes"]], 0), np.max([b for _, b in at["boxes"]], 0)
    x, a = max(0, round((lo[0] - x0 + 10) / 20)), round((hi[0] - lo[0]) / 20)
    y, b = max(0, round(d - (hi[2] - z0 + 10) / 20)), round((hi[2] - lo[2]) / 20)
    return x, y, min(max(a, 1), w - x), min(max(b, 1), d - y)


@lru_cache(maxsize=None)
def _foot(part: str) -> float:
    return float(P.bounds(part)[1][1])


def lay(con, g: dict, bricks) -> dict:
    """The base as placed pieces, shaped like a scene's bricks, with what of it is on the shelf."""
    w, d, at, sold = g["w"], g["d"], stand(bricks), made(con)
    x0, z0 = corner(at, w, d)
    cells, smooth = np.array(g["cells"]).reshape(d, w), np.array(g["smooth"], bool).reshape(d, w)
    under = np.zeros((d, w), bool)
    for a, b in at["loose"]:
        x, X = (int(np.clip(np.floor((v - x0 + 10) / 20), 0, w)) for v in (a[0] + 1, b[0] + 19))
        z, Z = (int(np.clip(np.floor((v - z0 + 10) / 20), 0, d)) for v in (a[2] + 1, b[2] + 19))
        under[d - Z:d - z, x:X] = True
    if at["grips"]:
        smooth |= under                                  # a stud would push it up, so that spot is tiled
    elif not smooth[under].all():
        at["y"] += 4                                     # wheels run over the tops of the studs; on a tiled road they stand on the road
    taken, props = np.zeros((d, w), bool), []
    near = lambda x, z, n: (x0 + 20 * x + 10 * (n - 1), z0 + 20 * (d - 1 - z) - 10 * (n - 1))  # noqa: E731
    for q in g["props"]:
        part, n, tints = PROPS[q["kind"]]
        x, z = q["x"], q["z"]
        cx, cz = near(x, z, n)
        lo, hi = P.bounds(part)
        r = (hi[0] - lo[0]) / 2 - 3                      # leaves may touch a wall, not go through it
        if x < 0 or z < 0 or x + n > w or z + n > d or taken[z:z + n, x:x + n].any() or any(a[0] < cx + r and b[0] > cx - r and a[2] < cz + r and b[2] > cz - r for a, b in at["boxes"]):
            continue
        taken[z:z + n, x:x + n] = True
        smooth[z:z + n, x:x + n] = False                 # it needs studs to stand on
        props.append((q, part, cx, cz))
    out = []

    def put(part, color, x, y, z, turned, layer):
        i = f"g{len(out)}"
        out.append({"id": i, "part": part, "ldraw": part, "color": int(color), "m": [round(x, 3), round(y, 3), round(z, 3), *(ASIDE if turned else AHEAD)], "submodel": "Ground", "role": "detail", "step": 1,
                    "lot": None, "set": None, "bin": None, "stress": 0, "flag": "ok", "seed": seed(f"{part}{round(x)}{round(z)}"), "name": part, "layer": layer})
    for tiled, sizes in ((False, PLATES), (True, TILES)):
        kind = np.where(smooth == tiled, cells, -1)
        if tiled:                                        # a colour that never came as a tile is laid as plates
            bare = np.isin(kind, [c for c in np.unique(kind) if c >= 0 and c not in sold["3070b"]])
            for part, x, z, a, b in cover(np.where(bare, kind, -1), PLATES, lambda p, c: c in sold[p]):
                put(part, cells[z, x], x0 + 20 * x + 10 * (a - 1), at["y"], z0 + 20 * (d - 1 - z) - 10 * (b - 1), PLATES[part] != (a, b), "top")
            kind = np.where(bare, -1, kind)
        for part, x, z, a, b in cover(kind, sizes, lambda p, c: c in sold[p]):
            put(part, cells[z, x], x0 + 20 * x + 10 * (a - 1), at["y"], z0 + 20 * (d - 1 - z) - 10 * (b - 1), sizes[part] != (a, b), "top")
    carrier = colors(con)[CARRIER]
    # The carrier's joints fall between the top layer's, so one ties the other together.
    for part, x, z, a, b in cover(np.full((d, w), carrier)[::-1, ::-1], PLATES, lambda p, c: c in sold[p]):
        x, z = w - x - a, d - z - b
        put(part, carrier, x0 + 20 * x + 10 * (a - 1), at["y"] + 8, z0 + 20 * (d - 1 - z) - 10 * (b - 1), PLATES[part] != (a, b), "carrier")
    names = colors(con)
    for q, part, cx, cz in props:
        tints = [names[t] for t in PROPS[q["kind"]][2] if t in names]
        c = q["color"] if q.get("color") in sold[part] else tints[seed(f"{q['x']},{q['z']}") % len(tints)]
        put(part, c, cx, at["y"] - _foot(part), cz, bool(seed(f"{q['z']},{q['x']}") % 2), "prop")
    need = Counter((b["part"], b["color"]) for b in out)
    free = Counter()
    for r in con.execute("SELECT part_id, color_id, SUM(qty_free) AS n FROM v_leftovers GROUP BY 1, 2"):
        free[(r["part_id"], r["color_id"])] = r["n"]
    title = {r["part_id"]: r["name"] for r in con.execute(f"SELECT part_id, name FROM cat_parts WHERE part_id IN ({','.join('?' * len({k[0] for k in need}))})", sorted({k[0] for k in need}))}
    rows = [{"part": p, "color": c, "name": title.get(p, p), "need": n, "own": min(n, free[(p, c)])} for (p, c), n in need.most_common()]
    return {"bricks": out, "parts": rows, "need": sum(need.values()), "own": sum(r["own"] for r in rows), "at": [x0, at["y"], z0]}
