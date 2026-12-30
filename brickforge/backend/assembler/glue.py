"""A finished side build, treated as one brick: books build an engine or a bumper on its own and put it on in one go."""
from __future__ import annotations

from dataclasses import dataclass, replace

import numpy as np

from backend.canvas import parts as P
from backend.canvas.model import Brick

MATES = {("stud", "antistud"), ("pin", "pin_hole"), ("axle", "axle_hole")}


@dataclass
class Joints:
    type: list[str]
    at: np.ndarray
    axis: np.ndarray


@dataclass
class Glued:
    bricks: list[Brick]
    corners: np.ndarray            # triangles, three corners each
    color: np.ndarray              # one per triangle
    joints: Joints
    bounds: tuple[np.ndarray, np.ndarray]


_MADE: dict[str, Glued] = {}


def is_glued(part) -> bool:
    return part in _MADE


def glue(bricks: list[Brick]) -> str:
    """Makes one piece of these bricks and returns the name it goes by. Only joints that are still free count."""
    middle = np.round(np.mean([b.pos for b in bricks], 0) / 10) * 10
    own = [replace(b, pos=b.pos - middle) for b in bricks]
    tris = [np.asarray((m := P.record(b.ldraw_id).collision_mesh).vertices, float)[np.asarray(m.faces, int)] @ b.rot.T + b.pos for b in own]
    kind, at, axis, whose = [], [], [], []
    for k, b in enumerate(own):
        j = P.joints(b.ldraw_id)
        for t, a, w in zip(j.type, j.at, j.axis, strict=True):
            kind.append(P._CLASS.get(t, t))
            at.append(b.rot @ a + b.pos)
            axis.append(b.rot @ w)
            whose.append(k)
    at, axis, whose = np.array(at).reshape(-1, 3), np.array(axis).reshape(-1, 3), np.array(whose)
    free = [k for k, t in enumerate(kind)
            if not any(whose[n] != whose[k] and ((t, kind[n]) in MATES or (kind[n], t) in MATES) for n in np.nonzero(np.abs(at - at[k]).max(1) < 1.5)[0])]
    boxes = np.array([np.sort(np.array(P.bounds(b.ldraw_id)) @ b.rot.T + b.pos, 0) for b in own])
    name = f"glued-{len(_MADE) + 1}"
    _MADE[name] = Glued(own, np.concatenate(tris), np.concatenate([np.full(len(t), b.color_id) for t, b in zip(tris, own, strict=True)]),
                        Joints([kind[k] for k in free], at[free], axis[free]), (boxes[:, 0].min(0), boxes[:, 1].max(0)))
    return name


def triangles(part: str) -> tuple[np.ndarray, np.ndarray | None]:
    if part in _MADE:
        return _MADE[part].corners, _MADE[part].color
    mesh = P.record(part).collision_mesh
    return np.asarray(mesh.vertices, float)[np.asarray(mesh.faces, int)], None


def joints(part: str):
    return _MADE[part].joints if part in _MADE else P.joints(part)


def bounds(part: str):
    return _MADE[part].bounds if part in _MADE else P.bounds(part)


def loose(b: Brick) -> list[Brick]:
    """The bricks themselves again, where the piece stands."""
    if b.ldraw_id not in _MADE:
        return [b]
    return [replace(o, id=f"{b.id}-{o.id}", pos=b.rot @ o.pos + b.pos, rot=np.round(b.rot @ o.rot, 6) + 0.0, step=b.step) for o in _MADE[b.ldraw_id].bricks]
