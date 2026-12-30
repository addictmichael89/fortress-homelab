"""How far a brick is buried in a build."""
from __future__ import annotations

import numpy as np

from backend.canvas import parts as P
from backend.canvas.model import Brick


def enclosed(bricks: list[Brick], only: set[str] | None = None) -> dict[str, float]:
    """Brick id -> the share of the space right around it that other bricks or the build's own walls close off, 0 to 1.

    A point around a brick is closed off when a brick is there, or when looking straight away from the brick meets one."""
    boxes = {}
    for b in bricks:
        own = P.bounds(b.ldraw_id)
        if own:
            c = np.array([[x, y, z] for x in (own[0][0], own[1][0]) for y in (own[0][1], own[1][1]) for z in (own[0][2], own[1][2])]) @ b.rot.T + b.pos
            boxes[b.id] = c.min(axis=0), c.max(axis=0)
    ids = list(boxes)
    if not ids:
        return {}
    lo, hi = np.array([boxes[i][0] for i in ids]), np.array([boxes[i][1] for i in ids])
    out, line = {}, np.linspace(0.12, 0.88, 5)
    u, v = (g.ravel() for g in np.meshgrid(line, line))
    for k, i in enumerate(ids):
        if only is not None and i not in only:
            continue
        size, shut = hi[k] - lo[k], []
        for axis in range(3):
            a, b = [x for x in range(3) if x != axis]
            beside = (lo[:, a] < hi[k][a]) & (hi[:, a] > lo[k][a]) & (lo[:, b] < hi[k][b]) & (hi[:, b] > lo[k][b])      # the few that are met in this direction at all
            beside[k] = False
            l2, h2 = lo[beside], hi[beside]
            pa, pb = lo[k][a] + u * size[a], lo[k][b] + v * size[b]
            across = (pa[:, None] > l2[:, a]) & (pa[:, None] < h2[:, a]) & (pb[:, None] > l2[:, b]) & (pb[:, None] < h2[:, b])
            shut.append((across & (l2[:, axis] < lo[k][axis] - 1)).any(axis=1))
            shut.append((across & (h2[:, axis] > hi[k][axis] + 1)).any(axis=1))
        out[i] = float(np.concatenate(shut).mean())
    return out
