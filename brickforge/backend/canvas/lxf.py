"""Reads LEGO Digital Designer files (.lxf) as LDraw text. The table that pairs LEGO's part and colour numbers with LDraw's, and says how far
each part's origin lies apart, is the community's ldraw.xml (https://github.com/trevorsandy/lpub3dnext, lclib/resources); the arithmetic follows its reader there."""
from __future__ import annotations

import json
import re
import xml.etree.ElementTree as ET
from functools import lru_cache
from pathlib import Path

import numpy as np

from backend import paths

TABLE = paths.LDRAW.parent / "ldraw.xml"
LEARNED = Path(__file__).with_name("lxf_moves.json")        # by tools/learn_lxf.py, from files that hold a model in both ways
FLIP = np.diag([1.0, -1.0, -1.0])       # LEGO's y points up, LDraw's down
LDU = 25                                # to one of LEGO's units (8 mm is 0.8)


@lru_cache(maxsize=1)
def _table():
    colours, bricks, moves = {}, {}, {}
    # the file has a stray comment or two that a strict reader trips over, so its lines are read one by one
    for tag, body in re.findall(r"<(Material|Brick|Transformation)\s([^>]*?)/?>", re.sub(r"<!--.*?-->", "", TABLE.read_text("utf-8", "replace"), flags=re.S)):
        a = dict(re.findall(r'(\w+)="([^"]*)"', body))
        name = a.get("ldraw", "").lower()
        if tag == "Material":
            colours.setdefault(a["lego"], a["ldraw"])
        elif tag == "Brick":
            bricks.setdefault(a["lego"], name)
        else:
            try:
                moves.setdefault(name, (np.array([float(a[k]) for k in ("tx", "ty", "tz")]), np.array([float(a[k]) for k in ("ax", "ay", "az")]), float(a["angle"])))
            except (KeyError, ValueError):
                continue
    return colours, bricks, moves


@lru_cache(maxsize=1)
def _learned() -> dict[str, tuple[str, np.ndarray, np.ndarray]]:
    if not LEARNED.exists():
        return {}
    out = {}
    for number, d in json.loads(LEARNED.read_text()).items():
        u, _, v = np.linalg.svd(np.array(d["turn"], float).reshape(3, 3))       # it was noted down in hundredths: make it a pure turn again
        out[number] = (f"{d['ldraw']}.dat", np.array(d["at"], float), u @ v)
    return out


def _turn(axis: np.ndarray, angle: float) -> np.ndarray:
    size = np.linalg.norm(axis)
    if size < 1e-9 or not angle:
        return np.eye(3)
    x, y, z = axis / size
    k = np.array([[0, -z, y], [z, 0, -x], [-y, x, 0]])
    return np.eye(3) + np.sin(angle) * k + (1 - np.cos(angle)) * k @ k


def places(root):
    """(the element, LEGO's number, turn, place) of every brick in the file, in LDraw's directions and units but still from LEGO's own origin of the brick."""
    for part in root.iter("Part"):
        bones = part.findall("Bone")
        number = (part.get("designID") or "").split(";")[0]
        if len(bones) != 1 or not number:
            continue                    # a list of parts further down the file has no places; several bones are something bent: a hose or a string
        v = np.array([float(x) for x in bones[0].get("transformation", "").split(",")])
        if len(v) == 12 and np.isfinite(v).all():
            yield part, number, FLIP @ v[:9].reshape(3, 3).T @ FLIP, FLIP @ v[9:] * LDU


def ldraw_text(xml: bytes) -> str:
    try:
        root = ET.fromstring(xml)
    except ET.ParseError as e:
        raise ValueError(f"broken LEGO Digital Designer file: {e}") from None
    colours, bricks, moves = _table()
    learned = _learned()
    out = [f"0 {root.get('name') or 'LEGO Digital Designer model'}"]
    for part, number, rot, at in places(root):
        if number in learned:
            name, shift, turn = learned[number]
            at, rot = at + rot @ shift, rot @ turn
        else:
            name = bricks.get(number, f"{number}.dat")
            if name in moves:
                shift, axis, angle = moves[name]
                turn = _turn(axis, -angle)
                at = at - rot @ FLIP @ turn @ shift * LDU
                rot = rot @ FLIP @ turn @ FLIP
        colour = colours.get((part.get("materials") or "").split(",")[0].split(":")[0], "7")
        out.append(f"1 {colour} " + " ".join(f"{x:.7g}" if abs(x) < 1e5 else "0" for x in (*at, *rot.ravel())) + f" {name}")
    if len(out) == 1:
        raise ValueError("no bricks in this LEGO Digital Designer file")
    return "\n".join(out)
