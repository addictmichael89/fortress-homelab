"""New things from nothing. The model describes a shape in blocks; this turns the shape into bricks that are on the shelf.

A block is one stud wide, one stud deep and one brick high. The packing is plain search: it tiles every layer with real bricks, laps the
seams of the layer below, keeps to the colours asked for where the shelf allows it, and is judged by the referee like everything else.
"""
from __future__ import annotations

import base64
import json
import random
import re
from collections import Counter
from dataclasses import dataclass

import numpy as np

from backend.agents import builder, examples
from backend.canvas import referee
from backend.canvas.canvas import Pool, turn
from backend.canvas.model import Brick
from backend.ledger import db

SIZES = {"3005": (1, 1), "3004": (2, 1), "3622": (3, 1), "3010": (4, 1), "3009": (6, 1), "3008": (8, 1), "3003": (2, 2), "3002": (3, 2), "3001": (4, 2), "2456": (6, 2), "3007": (8, 2)}
SLOPES = {4: "3037", 3: "3038", 2: "3039", 1: "3040b"}       # 45 degrees, two studs deep, by how many studs wide
AXLE, WHEEL, TYRE = "2926", "6014b", "87697"                 # a 1 x 4 plate with a wheel pin at each end, and what goes on it
RIDE = 30.0                                                  # how far the top of an axle plate stands over the table (LDU)
SIDES = ((1, 0, 0), (-1, 0, 0), (0, 1, 0), (0, -1, 0), (0, 0, 1), (0, 0, -1))
MOST = 700                 # blocks in one shape
TRIES = 60
FAR = 26.0                 # colours further apart than this do not pass for one another (distance in Lab)
PLAIN = (0, 1, 2, 4, 14, 15, 19, 25, 27, 28, 29, 70, 71, 72, 73, 84, 85, 10, 191, 212, 226, 272, 288, 320, 322, 326, 378, 379, 484)   # what "any brick" may choose from

GUIDE = """You design LEGO models. You write a short Python script that fills a grid with coloured blocks; a program then builds it from real bricks.

One block is 1 stud wide (x), 1 stud deep (z) and 1 brick high (y). A block is a little taller than wide: 6 wide by 5 high looks square.
x goes to the right, y goes UP from 0 (the table), z goes to the BACK. The FRONT of the model is z=0, where faces, doors and eyes go.

Your script has these and nothing to import. Colours are the ids from the list. Later calls paint over earlier ones; colour None cuts away.
  box(x, y, z, w, h, d, colour)              w wide, h high, d deep, from its low corner
  ball(cx, cy, cz, rx, ry, rz, colour)       an ellipsoid round a centre (centres may be .5)
  tube(cx, cz, y, h, r, colour)              an upright cylinder
  cone(cx, cz, y, h, r, colour)              narrows to a point
  put(x, y, z, colour)                       one block
  mirror(width)                              copies the left half onto the right half of a model that is `width` wide
  smooth()                                   at the end: turns the upper edges into sloped bricks. smooth(colour, ...) only does blocks of those colours
  wheels(z, z)                               real rubber wheels: an axle under the body at each of these rows, both at least 4 rows apart

Rules:
- Everything must be ONE piece of blocks stacked on each other: each part needs a block straight above or below it that belongs to the rest.
  A part that only touches sideways falls off. Arms, ears, wheels and noses need to sit on or under something, or be 2+ blocks wide and rest partly on the body.
- A flat part one block high that is wider than 6 comes apart. Give it a second layer, or a smaller block on top, that ties it together.
- Something must stand at y=0, wide enough that the model does not tip over.
- Few bricks: 80 to 260 blocks in all, unless asked otherwise. Pick main colours with plenty of blocks (count what shows on the outside: a solid 6x6x6 shows 152). Solid is fine; what is inside takes no colour.
- Make it recognisable: exaggerate what makes the thing that thing (ears, trunk, wings, roof, wheels), with clear contrasting colours for details.
- Give it a body plan first, in your one sentence: its parts and their sizes. Heads are big (a third of the model), legs short and 2 blocks thick with a clear gap between them.
- Round things off: use ball and tube for bodies, heads and trees, or cut corners away with box(..., None). A plain box is boring.
- Use smooth() for animals, vehicles, roofs and rocks. Leave it out for castles, robots and square buildings, or name only the colour of the roof.
- Anything that drives gets wheels(). Its body starts at y=0 right on the axles (the program lifts it), is 4 or 6 wide there, and wheel arches are cut by themselves. Never build wheels from blocks.
  Cars are long and low: about 6 wide, 12 to 16 long, 3 or 4 high, a long flat bonnet in front, a cabin with dark windows in the middle or at the back, lights in the front face.
- Eyes, windows, buttons and stripes are single blocks set INTO the front face (same z as the face), in strong contrast.

Answer with one short sentence, then one ```python block and nothing else."""


class Unbuildable(RuntimeError):
    """This shape cannot be made, with the reason in words the designer can use."""


class Looks(dict):
    """colour id -> (name, Lab), and `made`: the plain bricks LEGO really made, as (part, colour)."""
    made: frozenset = frozenset()


def _lab(rgb: str) -> np.ndarray:
    c = np.array([int(rgb[k:k + 2], 16) for k in (0, 2, 4)]) / 255
    c = np.where(c > 0.04045, ((c + 0.055) / 1.055) ** 2.4, c / 12.92)
    v = np.array([[0.4124, 0.3576, 0.1805], [0.2126, 0.7152, 0.0722], [0.0193, 0.1192, 0.9505]]) @ c / np.array([0.9505, 1, 1.089])
    f = np.where(v > 0.008856, np.cbrt(v), 7.787 * v + 16 / 116)
    return np.array([116 * f[1] - 16, 500 * (f[0] - f[1]), 200 * (f[1] - f[2])])


def shelf(pool: Pool, look: Looks, reach="all") -> dict[tuple[str, int], int]:
    """(part, colour) -> how many of the plain bricks may be used: of this set, of every bag, or of any there are."""
    if reach == "any":
        return {k: 9999 for k in look.made if k[1] in PLAIN}
    out = Counter()
    for r in pool.lots.values():
        if (r["ldraw_id"] in SIZES or r["ldraw_id"] in SLOPES.values()) and r["qty_free"] > 0 and (reach == "all" or r["set_num"] == pool.anchor):
            out[r["ldraw_id"], r["color_id"]] += r["qty_free"]
    return dict(out)


def colours(con) -> Looks:
    out = Looks({r["id"]: (r["name"], _lab(r["rgb"])) for r in con.execute("SELECT id, name, rgb FROM cat_colors WHERE id >= 0 AND is_trans = 0")})
    parts = [*SIZES, *SLOPES.values()]
    out.made = frozenset(tuple(r) for r in con.execute(f"SELECT DISTINCT part_id, color_id FROM cat_inventory_parts WHERE part_id IN ({','.join('?' * len(parts))})", parts))
    return out


def _blocks(have) -> Counter:
    out = Counter()
    for (part, c), n in have.items():
        if part in SIZES:
            out[c] += SIZES[part][0] * SIZES[part][1] * n
    return out


def _near(c, look, owned) -> list[tuple[float, int]]:
    """The shades that pass for this colour, the likest first."""
    if c not in look:
        return []
    return sorted((d, o) for o in owned if (d := float(np.linalg.norm(look[c][1] - look[o][1]))) <= FAR)


def stock_text(have, look) -> str:
    cells = _blocks(have)
    if max(cells.values()) > 5000:
        return "\n".join(f"  {c}: {look[c][0]}: as many as you like" for c in cells if c in look)
    small = Counter()
    for (part, c), n in have.items():
        small[c] += n if part in ("3005", "3004") else 0
    rows = sorted(((sum(cells[o] for _, o in _near(c, look, cells)), c) for c in cells if c in look), reverse=True)
    return "\n".join(f"  {c}: {look[c][0]}: {cells[c]} blocks, {most} with the shades close to it; {small[c]} small bricks for details" for most, c in rows)


def tint(cells, inside, have, look) -> dict:
    """Gives every outer block a colour the shelf can really supply: the one asked for, or close shades in level bands from the bottom up."""
    room = {c: int(n * 0.85) for c, n in _blocks(have).items() if c in look}
    want: dict[int, list] = {}
    for p, c in cells.items():
        if p not in inside:
            want.setdefault(c, []).append(p)
    out = dict(cells)
    for c, spots in sorted(want.items(), key=lambda kv: len(kv[1])):
        shades = [o for _, o in _near(c, look, room) if room[o] > 0]
        if sum(room[o] for o in shades) < len(spots):
            rich = sorted(((sum(max(0, room[o]) for _, o in _near(k, look, room)), k) for k in room), reverse=True)[:7]
            raise Unbuildable(f"{len(spots)} blocks of {look[c][0] if c in look else c} show on the outside and only {sum(room[o] for o in shades)} of it and shades like it are on the shelf. "
                              f"Paint the big parts in another colour ({', '.join(f'{k} {look[k][0]}: {n}' for n, k in rich)}) or make it smaller")
        whole = next((o for o in shades if room[o] >= len(spots)), None)
        if whole is not None:
            shades = [whole]
        spots.sort(key=lambda p: (p[1], p[2], p[0]))
        shades.sort(key=lambda o: look[o][1][0])            # dark below, light above
        k = 0
        for p in spots:
            while room[shades[k]] <= 0:
                k += 1
            out[p] = shades[k]
            room[shades[k]] -= 1
    return out


def check(cells: dict) -> dict[tuple[int, int, int], int]:
    if not cells:
        raise Unbuildable("the script filled no blocks")
    if len(cells) > MOST:
        raise Unbuildable(f"that is {len(cells)} blocks; at most {MOST}. Make it smaller")
    low = min(y for _, y, _ in cells)
    cells = {(x, y - low, z): c for (x, y, z), c in cells.items()}
    for _ in range(40):                                    # a part that hangs in the air slides over until it touches the rest
        parts = _apart(cells)
        if not parts:
            return cells
        part = parts[0]
        rest = np.array(sorted(set(cells) - set(part)))
        mine = np.array(part)
        gap = (rest[None] - mine[:, None]).reshape(-1, 3)
        size = np.abs(gap)
        near = gap[np.argmin(size.sum(axis=1) + size[:, 1] * 0.5)]
        k = int(np.argmax(np.abs(near) * (1, 1.5, 1)))      # it stops one block short along the widest gap, and lines up on the others
        near[k] -= np.sign(near[k])
        if not near.any():
            raise Unbuildable("some parts hang in the air. Let every part rest on another")
        moved = {(x + near[0], y + near[1], z + near[2]): cells[x, y, z] for x, y, z in part}
        for q in part:
            del cells[q]
        for q, c in moved.items():
            cells.setdefault(tuple(int(v) for v in q), c)
        low = min(y for _, y, _ in cells)
        cells = {(x, y - low, z): c for (x, y, z), c in cells.items()}
    raise Unbuildable("some parts hang in the air. Let every part rest on another")


def _apart(cells) -> list[list]:
    """The parts of a shape that cannot be held by any bricks: flat pieces of a layer are one, pieces above one another hang together."""
    left, flat, n = set(cells), {}, 0
    while left:
        todo = [left.pop()]
        while todo:
            x, y, z = p = todo.pop()
            flat[p] = n
            for q in ((x + 1, y, z), (x - 1, y, z), (x, y, z + 1), (x, y, z - 1)):
                if q in left:
                    left.discard(q)
                    todo.append(q)
        n += 1
    top = list(range(n))

    def root(k):
        while top[k] != k:
            k = top[k]
        return k
    for (x, y, z), k in flat.items():
        if (x, y + 1, z) in flat:
            top[root(k)] = root(flat[x, y + 1, z])
    groups: dict[int, list] = {}
    for p, k in flat.items():
        groups.setdefault(root(k), []).append(p)
    return sorted(groups.values(), key=len, reverse=True)[1:]


@dataclass
class Laid:
    part: str
    color: int
    x: int
    z: int
    w: int
    d: int
    y: int
    to: tuple | None = None        # a sloped brick: the way it slopes down, as (x, z)


def slants(asked, painted, have, only) -> list[Laid]:
    """The upper edges that can be sloped bricks. `only`: the colours to do, or none for all of them."""
    runs, stock = [], dict(have)
    for dx, dz in ((0, -1), (0, 1), (-1, 0), (1, 0)):
        edge = {}
        for (x, y, z), c in painted.items():
            back = (x - dx, y, z - dz)
            if ((x, y + 1, z) in painted or (x + dx, y, z + dz) in painted or back not in painted or only and asked[x, y, z] not in only
                    or painted[back] != c and not all((back[0] + a, y + b, back[2] + e) in painted for a, b, e in SIDES)
                    or not ((x, y - 1, z) in painted or (back[0], y - 1, back[2]) in painted or (back[0], y + 1, back[2]) in painted)):
                continue
            edge[x, y, z] = c
        for p in sorted(edge):
            if p not in edge:
                continue
            run, step = [p], (abs(dz), 0, abs(dx))
            while (q := tuple(a + b for a, b in zip(run[-1], step))) in edge and edge[q] == edge[p]:
                run.append(q)
            c = edge[p]
            for q in run:
                del edge[q]
            runs.append((run, c, (dx, dz)))
    out, used = [], set()
    for run, c, (dx, dz) in sorted(runs, key=lambda r: -len(r[0])):
        k = 0
        while k < len(run):
            for wide, part in SLOPES.items():
                some = run[k:k + wide]
                own = {(x, y, z) for x, y, z in some} | {(x - dx, y, z - dz) for x, y, z in some}
                if len(some) == wide and stock.get((part, c), 0) > 0 and not own & used:
                    stock[part, c] -= 1
                    used |= own
                    xs, zs = [q[0] for q in own], [q[2] for q in own]
                    out.append(Laid(part, c, min(xs), min(zs), max(xs) - min(xs) + 1, max(zs) - min(zs) + 1, some[0][1], (dx, dz)))
                    k += wide
                    break
            else:
                k += 1
    return out


def arches(cells, axles) -> tuple[dict, int]:
    """Room for real wheels: the blocks beside the axles go, and the ones on top of them are there. -> (blocks, where the axle plates start)"""
    rows = sorted(set(axles))
    if len(rows) < 2 or any(b - a < 3 for a, b in zip(rows, rows[1:])):
        raise Unbuildable("wheels() needs at least two rows, 4 or more apart")
    floor = [(x, z) for x, y, z in cells if y == 0 and z in rows]
    if {z for _, z in floor} != set(rows):
        raise Unbuildable(f"wheels({', '.join(map(str, rows))}): the body has no blocks at y=0 in all of those rows")
    lo, hi = min(x for x, _ in floor), max(x for x, _ in floor)
    if (hi - lo + 1) % 2 or hi - lo + 1 < 4 or hi - lo + 1 > 8:
        raise Unbuildable(f"with wheels the body must be 4, 6 or 8 wide at y=0; it is {hi - lo + 1}")
    x0 = lo + (hi - lo - 3) // 2
    out = {p: c for p, c in cells.items() if p[1] or p[0] in range(x0, x0 + 4) or all(abs(p[2] - z) > 1 for z in rows)}
    main = Counter(c for p, c in cells.items() if p[1] == 0).most_common(1)[0][0]
    for z in rows:
        for x in range(x0, x0 + 4):
            out.setdefault((x, 0, z), main)
    return out, x0


def pack(cells, have, look, seed: int, weak: frozenset = frozenset(), slopes=()) -> tuple[list[Laid], float]:
    """One way to build the shape, and how far its colours are off (0 is just as asked). `weak`: blocks that came loose in another try."""
    rnd, have = random.Random(seed), dict(have)
    inside = {p for p in cells if all((p[0] + a, p[1] + b, p[2] + c) in cells for a, b, c in SIDES)}
    owned = sorted({c for part, c in have if c in look and part in SIZES})
    shown = {c for p, c in cells.items() if p not in inside}
    far = {c: {o: float(np.linalg.norm(look[c][1] - look[o][1])) for o in owned} for c in set(cells.values()) if c in look}
    laid: list[Laid] = []
    below: dict[tuple[int, int], int] = {}
    off = 0.0
    for y in range(max(p[1] for p in cells) + 1):
        layer = {(x, z): c for (x, yy, z), c in cells.items() if yy == y}
        left, now = set(layer), {}
        for b in slopes:
            own = {(x, z) for x in range(b.x, b.x + b.w) for z in range(b.z, b.z + b.d)}
            if b.y == y and not any((x, y, z) in weak for x, z in own):
                left -= own
                now |= dict.fromkeys(own, len(laid))
                laid.append(b)
        hidden = {(x, z) for x, z in layer if (x, y, z) in inside}
        lengthways = (y + seed) % 2 == 0
        # What hangs over the edge goes first, so that it gets a brick that reaches back over the layer below.
        order = sorted(left, key=lambda p: ((p[0], y, p[1]) in weak, y > 0 and p not in below, p not in hidden, rnd.random()), reverse=True)
        for cell in order:
            if cell not in left:
                continue
            best, top = None, -1e9
            for part, (long, short) in SIZES.items():
                for w, d in {(long, short), (short, long)}:
                    for ox in range(w):
                        for oz in range(d):
                            x0, z0 = cell[0] - ox, cell[1] - oz
                            own = [(x, z) for x in range(x0, x0 + w) for z in range(z0, z0 + d)]
                            if not left.issuperset(own):
                                continue
                            seen = Counter(layer[p] for p in own if p not in hidden)
                            under = {below[p] for p in own if p in below}
                            score = w * d * 1.0 + 1.6 * min(len(under), 4) + (0.5 if (w > d) == lengthways else 0) + rnd.random() * 1.5
                            held = len(under) + sum((x, y + 1, z) in cells for x, z in own)
                            if (y or len(layer) > 1) and not held:
                                score -= 60
                            if (cell[0], y, cell[1]) in weak:
                                score += 6 * min(held, 4)
                            shades = [(sum(n * far[c][o] for c, n in seen.items()) if seen else (o in shown) * 4 - min(have[part, o], 40) * 0.01, o) for o in owned if have.get((part, o), 0) > 0]
                            if not shades:
                                continue
                            miss, color = min(shades)
                            score -= miss * 0.14 if seen else 0
                            if score > top:
                                best, top = (part, color, x0, z0, w, d, own, miss if seen else 0.0), score
            if best is None:
                raise Unbuildable("there are not enough small plain bricks left on the shelf for this shape. Make it smaller or blockier")
            part, color, x0, z0, w, d, own, miss = best
            have[part, color] -= 1
            off += miss
            left.difference_update(own)
            for p in own:
                now[p] = len(laid)
            laid.append(Laid(part, color, x0, z0, w, d, y))
        below = now
    return laid, off / max(1, len(cells) - len(inside))


def _loose(laid: list[Laid]) -> list[int]:
    """The bricks that are not joined, brick on brick, to the biggest whole."""
    at = {(x, b.y, z): k for k, b in enumerate(laid) for x in range(b.x, b.x + b.w) for z in range(b.z, b.z + b.d)}
    top = list(range(len(laid)))

    def root(k):
        while top[k] != k:
            top[k] = k = top[top[k]]
        return k
    for (x, y, z), k in at.items():
        if (x, y + 1, z) in at:
            top[root(k)] = root(at[x, y + 1, z])
    size = Counter()
    for k, b in enumerate(laid):
        size[root(k)] += b.w * b.d
    main = size.most_common(1)[0][0]
    return [k for k in range(len(laid)) if root(k) != main]


def assemble(cells, pool: Pool, look, reach="all", axles=(), smooth=None) -> tuple[list[Brick], referee.Verdict, list[str]]:
    """The best sound way to build the shape, in the frame of an object: feet at y=0, the middle near the origin, studs on the grid."""
    low = min((y for _, y, _ in cells), default=0)
    cells, x0 = arches({(x, y - low, z): c for (x, y, z), c in cells.items()}, axles) if axles else (cells, 0)
    cells = check(cells)
    have = shelf(pool, look, reach)
    room = sum(_blocks(have).values())
    if len(cells) > room * 0.8:
        raise Unbuildable(f"it takes {len(cells)} blocks and the free plain bricks make up {room}. Make it smaller")
    for _ in range(3):
        found, weak = [], set()
        inside = {p for p in cells if all((p[0] + a, p[1] + b, p[2] + c) in cells for a, b, c in SIDES)}
        painted = tint(cells, inside, have, look)
        slopes = slants(cells, painted, have, set(smooth)) if smooth is not None else ()
        for seed in range(TRIES):
            laid, off = pack(painted, have, look, seed, frozenset(weak), slopes)
            loose = _loose(laid)
            lost = {(x, b.y, z) for b in (laid[k] for k in loose) for x in range(b.x, b.x + b.w) for z in range(b.z, b.z + b.d)}
            weak |= lost
            found.append((len(lost), off + len(laid) * 0.02, seed, laid, lost))
        found.sort(key=lambda f: f[:3])
        lost = found[0][4]
        if not lost:
            break
        if len(lost) > max(4, len(cells) * 0.04):
            at = np.array(sorted(lost))
            raise Unbuildable(f"the part around x {at[:, 0].min()}-{at[:, 0].max()}, y {at[:, 1].min()}-{at[:, 1].max()}, z {at[:, 2].min()}-{at[:, 2].max()} is held by nothing above or below it")
        cells = check({p: c for p, c in cells.items() if p not in lost})        # a stray block or two is not worth the whole model
    else:
        raise Unbuildable("small parts of it are held by nothing above or below them")
    found = [f for f in found if not f[0]]
    mid = [round((min(p[k] for p in cells) + max(p[k] for p in cells) + 1) / 2) for k in (0, 2)]
    why = None
    for _, _, _, laid, _ in found[:4]:
        bricks, free = [], {k: r["qty_free"] for k, r in pool.lots.items()}
        lift = RIDE if axles else 0.0

        def take(part, color, free=free):
            shades = [color] if color is not None else sorted({r["color_id"] for r in pool.lots.values() if r["ldraw_id"] == part and free[r["lot_id"]] > 0})
            lot = next((r for c in shades for r in pool.find(part, c) if free[r["lot_id"]] > 0 and (reach != "set" or r["set_num"] == pool.anchor)), None)
            if lot:
                free[lot["lot_id"]] -= 1
            elif reach != "any":
                raise Unbuildable("there are not enough free wheels and axles on the shelf. Leave wheels() out")
            return lot or {"ldraw_id": part, "part_id": part, "lot_id": None, "color_id": {AXLE: 0, WHEEL: 71, TYRE: 0}.get(part, color)}      # not on the shelf: only when any brick will do

        for z in sorted(set(axles)):
            at = np.array([(x0 + 2 - mid[0]) * 20.0, -lift, (z + 0.5 - mid[1]) * 20])
            for part, off, rot in ((AXLE, (0, 0, 0), np.eye(3)), *((p, (s * far, 4.99, 0), np.array([[0, 0, -s], [0, 1, 0], [s, 0, 0]], float)) for s in (1, -1) for p, far in ((WHEEL, 50), (TYRE, 56)))):
                lot = take(part, None)
                bricks.append(Brick(f"w{len(bricks) + 1}", lot["ldraw_id"], lot["part_id"], lot["color_id"], at + off, rot, "main", "shell", 1, lot["lot_id"]))
        for n, b in enumerate(laid):
            lot = take(b.part, b.color)
            pos = np.array([(b.x + b.w / 2 - mid[0]) * 20, -(b.y + 1) * 24.0 - lift, (b.z + b.d / 2 - mid[1]) * 20])
            if b.to:
                pos -= np.array([b.to[0], 0, b.to[1]]) * 10.0               # its studs, which are its origin, are over the back half
            held = "core_structural" if all((x + i, b.y, z + k) in cells for x in range(b.x, b.x + b.w) for z in range(b.z, b.z + b.d) for i, k in ((1, 0), (-1, 0), (0, 1), (0, -1))) else "shell"
            bricks.append(Brick(f"s{n + 1}", lot["ldraw_id"], lot["part_id"], b.color, pos, turn({(0, -1): 0, (-1, 0): 1, (0, 1): 2, (1, 0): 3}[b.to]) if b.to else turn(0) if b.w >= b.d else turn(1), "main", held, 1, lot["lot_id"]))
        bricks.sort(key=lambda b: (-b.pos[1], b.pos[2] * -1, b.pos[0]))
        step, last = 0, None
        for k, b in enumerate(bricks):                                      # a few bricks a step, never two layers in one
            if last is None or b.pos[1] != last or count == 5:
                step, count, last = step + 1, 0, b.pos[1]
            count += 1
            b.step = step
        v = referee.judge(bricks)
        if v.ok:
            asked, used = Counter(cells.values()), Counter()
            for b in laid:
                used[b.color] += b.w * b.d
            short = [look[c][0] for c in asked if c in look and used.get(c, 0) < min(asked[c], 4) * 0.5]
            return bricks, v, short
        why = why or ("it tips over: put more of it, or wider feet, under its weight" if v.unstable else "some bricks share space" if v.collisions else "a joint is overloaded; make the thin part thicker")
    raise Unbuildable(why)


def remembered(con, wish: str) -> list[tuple[str, str]]:
    """The best thing it built before that is like this wish: one that stood, and that whoever looked at it called good."""
    words = lambda s: {w.rstrip("s") for w in re.findall(r"[a-z]{3,}", s.lower())} - _PLAIN  # noqa: E731
    want, best = words(wish), (0.0, None)
    for r in con.execute("SELECT wish, script, tries FROM designs WHERE ok=1 AND script IS NOT NULL ORDER BY rowid DESC LIMIT 2000") if want else ():
        had = words(r["wish"])
        near = len(want & had) / max(1, len(want | had))
        if near > best[0]:
            last = max(json.loads(r["tries"]), key=lambda t: ((t.get("critic") or {}).get("good", False), (t.get("critic") or {}).get("score", 0)))
            if (last.get("critic") or {}).get("good"):
                best = near, (f"{r['wish'][:80]} (you built this before and it came out well)", f"{last['said']}\n```python\n{r['script'].strip()}\n```")
    return [best[1]] if best[1] else []


LOOKS = 3                       # how often it may be looked at and made better
_PLAIN = set("the and with that this for its his her one two four big small little tiny cute simple cool chunky sleek realistic cartoon colourful red blue green yellow white black brown grey orange lego scene made from build".split())


def design(wish: str, con, pool: Pool, reach: str, sheet_of, tell, rounds=6, source="chat", like: bytes | None = None) -> tuple[str, list[Brick]]:
    """wish -> (what the designer says about it, bricks). `like` is a picture of the real thing."""
    look = colours(con)
    have = shelf(pool, look, reach)
    if not have:
        raise builder.NoAnswer("There are no plain bricks free to build with. Unlock a build or add a set.")
    shown = "".join(f"\n\nExample, {name}:\n\n{text}" for name, text in examples.closest(wish) + remembered(con, wish))
    ask = f"Design this: {wish}\n\nThe colours on the shelf, as id: name: blocks:\n{stock_text(have, look)}"
    if like:
        ask = [{"type": "image_url", "image_url": {"url": f"data:image/webp;base64,{base64.b64encode(like).decode()}"}},
               {"type": "text", "text": "The picture shows the real one. Before the script, name its outline, its proportions (length : width : height), its main colours and where they are, and the three things one knows it by. Your model has those, at a size of at most 400 bricks. Leave out the box, its print and the background.\n\n" + ask}]
    talk = [{"role": "system", "content": GUIDE + shown + "\n\nMake your own design in this way; only copy an example when it is the very thing asked for."},
            {"role": "user", "content": ask}]
    best, liked, looks, why, tries = None, -1.0, 0, "", []
    for n in range(1, rounds + 1):
        tell("plan", "Sketching the shape" if n == 1 else "Trying again: " + why[:140] if why else "Making it better")
        said = builder.ask(talk, 3400, 0.5, lambda thought: tell("thought", thought))
        code = re.search(r"```(?:python)?\s*\n(.*?)```", said, re.S)
        plan = said.split("```")[0].strip()[:300]
        try:
            if not code:
                raise Unbuildable("the script was cut off before its end; say the same with fewer, bigger boxes and with loops, at most 45 lines" if "```" in said else "there was no ```python block")
            got = builder.run_script(code[1], {}, "backend.agents.shape_sandbox")
            if not got["ok"]:
                raise Unbuildable(got["error"])
            cells = {(x, y, z): c for x, y, z, c in got["cells"]}
            strange = {c for c in cells.values() if c not in look}
            if strange:
                raise Unbuildable(f"colours {sorted(strange)[:5]} are not on the list")
            try:
                bricks, v, short = assemble(cells, pool, look, reach, got["axles"], got["smooth"])
            except Unbuildable:
                if got["smooth"] is None:
                    raise
                bricks, v, short = assemble(cells, pool, look, reach, got["axles"])       # square edges are better than no model
        except Unbuildable as e:
            why = str(e)
            tries.append({"said": plan, "script": code[1] if code else said, "wrong": why})
            if best and n >= rounds - 1:
                break
            talk = talk[:2] + [{"role": "assistant", "content": said}, {"role": "user", "content": f"That cannot be built: {why}.\nWrite the whole script again."}]
            continue
        why = ""
        best = best or (plan, bricks)
        tries.append({"said": plan, "script": code[1], "bricks": len(bricks), "load": v.max_stress})
        tell("referee", f"It stands: {len(bricks)} bricks, top load {v.max_stress:.0%}")
        if not sheet_of:                                     # nobody to look at it: the first one that stands is the one
            break
        looks += 1
        rows = builder._bricks(bricks)
        tell("critic", "Looking at it from six sides")
        view = builder.critic(f"A recognisable, good looking small LEGO model of: {wish}", sheet_of(rows, v.stress), plan, {"max_stress": v.max_stress}, tell, like)
        tries[-1]["critic"] = view
        if (view or {}).get("score", 0) > liked:             # a later try is not always a better one
            best, liked = (plan, bricks), (view or {}).get("score", 0)
        if not view or view["good"] or not view["fix"] or looks == LOOKS:
            break
        tell("critic", view["says"])
        talk = talk[:2] + [{"role": "assistant", "content": said}, {"role": "user", "content": f"It can be built, but somebody who looked at it says: {view['says']} {view['fix']}"
                           + (f" The shelf is short of {', '.join(short)}." if short else "") + "\nWrite the whole script again, better."}]
    if source:                                              # one that is thrown away afterwards leaves no trace
        with db.write(con):
            con.execute("INSERT INTO designs (wish, reach, source, ok, bricks, script, tries) VALUES (?,?,?,?,?,?,?)",
                        (wish, reach, source, int(best is not None), len(best[1]) if best else None, next((t["script"] for t in sorted(tries, key=lambda t: -((t.get("critic") or {}).get("score", 0))) if "wrong" not in t), None), json.dumps(tries)))
    if best is None:
        raise builder.NoAnswer(f"I could not make that from the free bricks. The last try failed because {why}.")
    return best
