"""A build as flat maps a model can read: one cell per stud, with the brick's code, its height and what is on top, and a letter for each place the next brick may go.

Heights are in plates, x and z in studs. Scripts do all the geometry; whoever reads the maps only names a letter."""
from __future__ import annotations

import io
from functools import lru_cache

import numpy as np
from PIL import Image, ImageDraw

from backend.canvas import parts as P

YAW = [np.array([[c, 0, s], [0, 1, 0], [-s, 0, c]], float) for c, s in ((1, 0), (0, 1), (-1, 0), (0, -1))]
FACTS = ("grip", "on_last", "near_last", "lowest", "highest", "touching", "mirror_x", "mirror_z", "centre_x", "centre_z", "same_twin", "in_line", "inside", "overhang")
LETTERS = "ABCDEFGH"


@lru_cache(maxsize=None)
def points(part: str, want: str) -> np.ndarray:
    j = P.joints(part)
    return np.array([a for t, a in zip(j.type, j.at, strict=True) if P._CLASS.get(t, t) == want], float).reshape(-1, 3)


def box(part: str, rot, pos) -> np.ndarray:
    """Low and high corner in LDU as six numbers. y points down, so the low y is the top."""
    lo, hi = P.bounds(part)
    c = np.array([[(lo, hi)[a][0], (lo, hi)[b][1], (lo, hi)[d][2]] for a in (0, 1) for b in (0, 1) for d in (0, 1)]) @ np.asarray(rot).T + pos
    return np.r_[c.min(0), c.max(0)]


def spots(bricks: list[dict], boxes: np.ndarray, part: str) -> list[tuple]:
    """Every place where the part clicks onto the build from above or below without running into it: (box, studs gripped, turn, position)."""
    up = np.concatenate([points(b["ldraw_id"], "stud") @ b["rot"].T + b["pos"] for b in bricks])
    down = np.concatenate([points(b["ldraw_id"], "antistud") @ b["rot"].T + b["pos"] for b in bricks])
    found: dict[tuple, tuple] = {}
    for turn, rot in enumerate(YAW):
        at: dict[tuple, int] = {}
        for own, theirs in ((points(part, "antistud") @ rot.T, up), (points(part, "stud") @ rot.T, down)):
            if len(own) and len(theirs):
                d = np.round((theirs[:, None] - own[None]).reshape(-1, 3), 1)
                for pos, n in zip(*np.unique(d, axis=0, return_counts=True), strict=True):
                    at[tuple(pos)] = at.get(tuple(pos), 0) + int(n)
        if not at:
            continue
        pos = np.array(list(at))
        b = box(part, rot, np.zeros(3)) + np.c_[pos, pos][:, [0, 1, 2, 3, 4, 5]]
        lo, hi = b[:, :3] + (1, 5, 1), b[:, 3:] - 1            # a brick's own studs may reach into the one above
        clash = ((lo[:, None] < boxes[None, :, 3:] - 1) & (boxes[None, :, :3] + (1, 5, 1) < hi[:, None])).all(-1).any(1)
        for k in np.nonzero(~clash)[0]:
            key = tuple(np.round(b[k]).astype(int))
            n = at[tuple(pos[k])]
            if key not in found or n > found[key][1]:
                found[key] = (b[k], n, turn, pos[k])
    return list(found.values())


def facts(bricks: list[dict], boxes: np.ndarray, part: str, code: int, places: list[tuple]) -> np.ndarray:
    """What a script can say about each place, one row each, in the order of FACTS."""
    b, grip = np.array([p[0] for p in places]), np.array([p[1] for p in places], float)
    lo, hi, mid = boxes[:, :3].min(0), boxes[:, 3:].max(0), (boxes[:, :3] + boxes[:, 3:]) / 2
    c, last, middle = (b[:, :3] + b[:, 3:]) / 2, boxes[-1], (lo + hi) / 2
    twins = np.array([q["ldraw_id"] == part and q["code"] == code for q in bricks])
    gap = np.maximum(b[:, None, :3] - boxes[None, :, 3:], boxes[None, :, :3] - b[:, None, 3:]).max(-1)

    def mirrored(axis):
        if not twins.any():
            return np.zeros(len(b))
        m = c.copy()
        m[:, axis] = 2 * middle[axis] - m[:, axis]
        return (np.abs(m[:, None] - mid[twins][None]).max(-1) < 3).any(1).astype(float)

    line = [((np.abs(c[:, None] - mid[twins][None]) < 2).sum(-1) >= 2).any(1).astype(float), (np.abs(c[:, None] - mid[twins][None]).sum(-1)).min(1)] if twins.any() else [np.zeros(len(b)), np.full(len(b), 400.0)]
    size = np.maximum(points(part, "antistud").shape[0], 1)
    return np.c_[np.minimum(grip / size, 2), (np.maximum(b[:, :3] - last[3:], last[:3] - b[:, 3:]).max(-1) < 6).astype(float), np.log1p(np.abs(c - mid[-1]).sum(-1) / 20),
                 (hi[1] - b[:, 4]) / 24, (b[:, 1] - lo[1]) / 24, np.log1p((gap < 2).sum(1)), mirrored(0), mirrored(2), np.abs(c[:, 0] - middle[0]) / 20, np.abs(c[:, 2] - middle[2]) / 20,
                 np.log1p(line[1] / 20), line[0], ((b[:, [0, 2]] >= lo[[0, 2]] - 1) & (b[:, [3, 5]] <= hi[[0, 2]] + 1)).all(1).astype(float),
                 (np.maximum(lo[[0, 2]] - b[:, [0, 2]], 0) + np.maximum(b[:, [3, 5]] - hi[[0, 2]], 0)).sum(1) / 20]


def _code(k: int) -> str:
    return f"{chr(97 + k // 26 % 26)}{chr(97 + k % 26)}"


def _grid(boxes, shown):
    a = np.concatenate([boxes, shown])
    x0, z0 = np.floor(a[:, 0].min() / 20), np.floor(a[:, 2].min() / 20)
    return int(x0), int(z0), int(np.ceil(a[:, 3].max() / 20) - x0), int(np.ceil(a[:, 5].max() / 20) - z0)


def _cells(b, x0, z0):
    return range(round(b[0] / 20) - x0, max(round(b[3] / 20), round(b[0] / 20) + 1) - x0), range(round(b[2] / 20) - z0, max(round(b[5] / 20), round(b[2] / 20) + 1) - z0)


def tops(bricks, boxes, x0, z0, w, d):
    """For each stud cell: height of the top in plates, the brick on top, and whether it has a stud."""
    ground = boxes[:, 4].max()
    height, owner, stud = np.zeros((d, w), int), np.full((d, w), -1), np.zeros((d, w), bool)
    for k, b in enumerate(boxes):
        top = round((ground - b[1]) / 8)
        xs, zs = _cells(b, x0, z0)
        for z in zs:
            for x in xs:
                if 0 <= x < w and 0 <= z < d and top >= height[z, x]:
                    height[z, x], owner[z, x] = top, k
        for s in points(bricks[k]["ldraw_id"], "stud") @ bricks[k]["rot"].T + bricks[k]["pos"]:
            x, z = int(np.floor(s[0] / 20)) - x0, int(np.floor(s[2] / 20)) - z0
            if 0 <= x < w and 0 <= z < d and owner[z, x] == k:
                stud[z, x] = True
    return height, owner, stud


def as_text(bricks, boxes, shown, notes, names) -> str:
    """The top map in letters and numbers, the legend, and each lettered place with the facts the scripts found."""
    x0, z0, w, d = _grid(boxes, shown)
    height, owner, stud = tops(bricks, boxes, x0, z0, w, d)
    ground, kinds = boxes[:, 4].max(), {}
    for b in bricks:
        kinds.setdefault((b["ldraw_id"], b["code"]), _code(len(kinds)))
    rows = ["     " + " ".join(f"{x:>4}" for x in range(w))]
    for z in range(d):
        rows.append(f"z{z:>3} " + " ".join("   ." if owner[z, x] < 0 else f"{kinds[(bricks[owner[z, x]]['ldraw_id'], bricks[owner[z, x]]['code'])]}{height[z, x]}{'' if stud[z, x] else '-'}".rjust(4) for x in range(w)))
    out = ["TOP MAP (code + height in plates; - = no stud on top; . = nothing)", *rows, "CODES: " + "; ".join(f"{c}={names(k)}" for k, c in kinds.items()), "PLACES:"]
    for k, (b, n) in enumerate(zip(shown, notes, strict=True)):
        xs, zs = _cells(b, x0, z0)
        out.append(f"{LETTERS[k]}: x{xs[0]}-{xs[-1]} z{zs[0]}-{zs[-1]} from height {round((ground - b[4]) / 8)} to {round((ground - b[1]) / 8)}; {n}")
    return "\n".join(out)


def as_picture(bricks, boxes, shown, colour, cell=30) -> bytes:
    """The same map as a picture: real brick colours, height numbers, and the lettered places outlined."""
    x0, z0, w, d = _grid(boxes, shown)
    cell = max(14, min(cell, 1000 // max(w, d, 1)))
    height, owner, stud = tops(bricks, boxes, x0, z0, w, d)
    im = Image.new("RGB", (w * cell + 1, d * cell + 1), (238, 238, 232))
    draw = ImageDraw.Draw(im)
    for z in range(d):
        for x in range(w):
            if owner[z, x] < 0:
                continue
            fill = colour(bricks[owner[z, x]]["code"])
            ink = (0, 0, 0) if sum(fill) > 330 else (255, 255, 255)
            q = (x * cell, z * cell, (x + 1) * cell, (z + 1) * cell)
            draw.rectangle(q, fill=fill, outline=tuple(v // 2 for v in fill))
            if stud[z, x]:
                draw.ellipse((q[0] + 2, q[1] + 2, q[2] - 2, q[3] - 2), outline=ink)
            draw.text(((q[0] + q[2]) / 2, (q[1] + q[3]) / 2), str(height[z, x]), fill=ink, anchor="mm")
    marks = ((230, 0, 60), (0, 110, 230), (0, 150, 60), (240, 120, 0), (150, 0, 200), (0, 160, 170), (120, 80, 0), (0, 0, 0))
    for k, b in enumerate(shown):
        xs, zs = _cells(b, x0, z0)
        q = (xs[0] * cell + k % 4, zs[0] * cell + k % 4, (xs[-1] + 1) * cell - k % 4, (zs[-1] + 1) * cell - k % 4)
        draw.rectangle(q, outline=marks[k], width=3)
        tx, ty = q[0] + 4 + (k % 3) * 9, q[1] + 2
        draw.rectangle((tx - 1, ty, tx + 8, ty + 11), fill="white")
        draw.text((tx, ty), LETTERS[k], fill=marks[k])
    f = io.BytesIO()
    im.save(f, "PNG")
    return f.getvalue()
