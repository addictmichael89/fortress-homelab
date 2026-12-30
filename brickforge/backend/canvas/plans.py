"""Plans copied from a set's books into plain text, and the bricks they stand for. See plans/<set>/*.plan for the few words of the format."""
from __future__ import annotations

import re
from pathlib import Path

import numpy as np

from backend import paths
from backend.canvas import parts as P
from backend.canvas.canvas import Pool, Refused
from backend.canvas.model import Brick

FOLDER = paths.ROOT / "plans"
WAYS = {"+x": (1, 0, 0), "-x": (-1, 0, 0), "+z": (0, 0, 1), "-z": (0, 0, -1), "+y": (0, -1, 0), "-y": (0, 1, 0)}      # LDraw's y points down


def listed(set_num: str) -> list[dict]:
    out = []
    for f in sorted((FOLDER / set_num).glob("*.plan")) if re.fullmatch(r"[\w-]+", set_num) else ():
        text = f.read_text()
        head = dict(re.findall(r"^(title|book) (.+)$", text, re.M))
        book, page = head["book"].split()
        out.append({"id": f.stem, "title": head["title"], "book": book, "page": int(page), "pieces": len(re.findall(r"^(?!title |book |group |step|hinge |end)\w", text, re.M))})
    return out


def _body(ldraw_id: str) -> tuple[np.ndarray, np.ndarray]:
    """The part's box without its studs, which is what a place in a plan means."""
    lo, hi = (b.copy() for b in P.bounds(ldraw_id))
    if any(t in ("stud", "open_stud") for t in P.joints(ldraw_id).type) and lo[1] < 0:
        tops = [float(a[1]) for a, t, w in zip(P.joints(ldraw_id).at, P.joints(ldraw_id).type, P.joints(ldraw_id).axis) if t in ("stud", "open_stud") and w[1] < -0.9]
        if tops and lo[1] < min(tops) - 0.1:
            lo[1] = min(tops)
    return lo, hi


def read(set_num: str, name: str, pool: Pool, colors: dict[str, int], shape: dict[str, str]) -> tuple[str, list[Brick]]:
    """(title, bricks). Every line takes a real brick out of the pool; `shape` maps a part id to its LDraw id."""
    file: Path = FOLDER / set_num / f"{name}.plan"
    if not re.fullmatch(r"[\w-]+", name) or not file.exists():
        raise Refused("there is no such plan")
    title, group, step, out, swung = name, "main", 0, [], []
    for n, raw in enumerate(file.read_text().splitlines(), 1):
        words = raw.split("#")[0].split()
        if not words or words[0] == "book":
            continue
        if words[0] == "title":
            title = " ".join(words[1:])
        elif words[0] == "group":
            group = " ".join(words[1:])
        elif words[0] == "step":
            step += 1
        elif words[0] == "hinge":                       # what follows is swung about this line, until "end"; hinges nest
            a, axis, (x, y, z) = np.radians(float(words[1])), "xyz".index(words[2]), map(float, words[3:6])
            i, j = (axis + 1) % 3, (axis + 2) % 3
            r = np.eye(3)
            r[i, i], r[i, j], r[j, i], r[j, j] = np.cos(a), -np.sin(a), np.sin(a), np.cos(a)
            swung.append((r, np.array([x * 20, -y * 8, z * 20])))
        elif words[0] == "end":
            swung.pop()
        else:
            part, color = words[0], colors.get(words[1].replace("_", " "))
            if color is None or part not in shape:
                raise Refused(f"line {n}: no such part or colour: {raw}")
            x, y, z = map(float, words[2:5])
            front = np.array(WAYS[words[5]], float)
            up = np.array(WAYS[words[6]] if len(words) > 6 else (0, -1, 0), float)
            down, back = -up, -front
            rot = np.column_stack([np.cross(down, back), down, back])          # LDraw: y down, a part's front is its -z side
            lo, hi = _body(shape[part])
            c = np.array([[a, b, d] for a in (lo[0], hi[0]) for b in (lo[1], hi[1]) for d in (lo[2], hi[2])]) @ rot.T
            pos = np.array([x * 20, -y * 8, z * 20]) - np.array([c[:, 0].min(), c[:, 1].max(), c[:, 2].min()])
            for r, at in reversed(swung):
                pos, rot = r @ (pos - at) + at, r @ rot
            lot = pool.take(part, color)
            out.append(Brick(f"b{n:04d}", lot["ldraw_id"], lot["part_id"], color, pos, rot, group, "shell", step, lot["lot_id"]))
    return title, out
