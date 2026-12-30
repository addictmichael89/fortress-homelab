"""Finds where a step's bricks go, from the printed page.

Every place tried is one where the brick really clicks on. Each is drawn from the book's angle; the one that best explains what the page shows
and the build so far does not is taken, and only if the exact fit check agrees."""
from __future__ import annotations

from dataclasses import dataclass, field
from functools import lru_cache

import numpy as np
from scipy import ndimage
from scipy.fft import next_fast_len

from backend.assembler import glue, view
from backend.canvas import parts as P
from backend.canvas import referee
from backend.canvas.canvas import _about, _align
from backend.canvas.model import Brick
from backend.ledger import db

BOOK = view.Camera(45.0, 325.0, 35.3)            # how LEGO draws nearly every step, at 200 dots per inch
TURNS = tuple((q + s * t) % 360 for t in (35.0, 55.0) for q in (0, 90, 180, 270) for s in (-1, 1))      # the two usual views from every side, and their mirrors
SIZES = (45.0, 40.0, 36.0, 50.0)                 # big builds are printed smaller
PAIRS = (("antistud", "stud"), ("stud", "antistud"), ("pin", "pin_hole"), ("pin_hole", "pin"), ("axle", "axle_hole"), ("axle_hole", "axle"))
QUICK = 160                                      # how many places of a brick get a close look
LINE = 1.5                                       # what a pixel of line is worth beside a pixel of colour


@lru_cache(maxsize=1)
def _clear() -> frozenset[int]:
    """The see-through colours."""
    con = db.connect()
    try:
        return frozenset(r["id"] for r in con.execute("SELECT id FROM cat_colors WHERE is_trans=1"))
    finally:
        con.close()


@dataclass
class Try:
    part: str
    color: int
    rot: np.ndarray
    pos: np.ndarray
    gain: float
    seen: int                                    # pixels of the brick that can be seen
    fit: float = 0.0                             # share of those that agree with the page


@dataclass
class Result:
    laid: list[Brick]
    looks: float                                 # share of the drawn lines that lie on printed ones
    missing: list[tuple[str, int]]               # bricks no place was found for
    doubts: list[tuple[int, list[Try]]] = field(default_factory=list)   # brick number in `laid`, and places about as good
    camera: view.Camera = BOOK


class Look:
    """One printed step with the build so far laid over it."""

    def __init__(self, page: view.Page, bricks: list[Brick], cam: view.Camera, ink: dict[int, np.ndarray]):
        self.page, self.cam, self.ink = page, cam, ink
        self._inks = np.zeros((max(ink) + 1, 3), np.float32)
        for k, c in ink.items():
            self._inks[k] = c
        h, w = page.ink.shape
        self.deep, self.who, self.face = np.full((h, w), np.inf, np.float32), np.full((h, w), -1, np.int32), np.zeros((h, w, 3), np.float32)
        self.miss = np.clip(np.abs(page.rgb - 255).max(-1) / 60, 0, 1)
        self.dark = page.rgb.max(-1) < 50
        self.calm = (page.edge < 0.35) & ~page.skip                   # away from printed lines, where the colour can be trusted
        self.shade = np.full((h, w, 3), 255, np.float32)             # the plastic seen at each pixel, white where there is none
        self.at = (0, 0)
        self.looks = 0.0
        self.n = 0
        self.line = np.zeros((h, w), bool)
        self.known: dict[tuple, tuple] = {}                           # what a place was found to be worth, until a brick lands in front of it
        if bricks:
            d = view.draw([(b.ldraw_id, b.rot, b.pos) for b in bricks], cam)
            y, x, self.looks = page.offset(d)
            self.at = (y - d.y, x - d.x)
            for b in bricks:
                self.add(b.ldraw_id, b.color_id, b.rot, b.pos)

    def _colour(self, rgb, color, behind=None):
        """How far printed pixels are from a plastic's colour in any of its shades, 0 to 1. `color` is one, or one for each pixel.
        What stands `behind` a see-through brick shines through it."""
        def off(c):
            f = np.clip((rgb * c).sum(-1) / np.maximum((c * c).sum(-1), 1), 0.7, 1.25)         # any darker, and grey passes for black
            return np.clip(np.abs(rgb - f[..., None] * c).max(-1) / 55, 0, 1)

        c = self.ink[color] if np.ndim(color) == 0 else self._inks[color]
        if behind is None or np.ndim(color) or color not in _clear():
            return off(c)
        return np.min([off(t * c + (1 - t) * behind) for t in (1.0, 0.6, 0.35)], 0)

    def _stud(self, s, on, face, whole=False):
        """The round sides of studs are printed black, whatever colour the brick is: they say nothing about it."""
        side = self.dark[s] & on & (np.abs(face).max(-1) < 0.97)
        return side if whole else side[on]

    def _put(self, part, rot, pos):
        q, x, y, z = view.sprite(part, rot, pos, self.cam)
        y0, x0 = q.y + y + self.at[0], q.x + x + self.at[1]
        h, w = self.deep.shape
        a0, b0, a1, b1 = max(y0, 1), max(x0, 1), min(y0 + q.deep.shape[0], h - 1), min(x0 + q.deep.shape[1], w - 1)
        if a1 - a0 < 2 or b1 - b0 < 2:
            return None
        s = slice(a0 - y0, a1 - y0), slice(b0 - x0, b1 - x0)
        return (slice(a0, a1), slice(b0, b1)), q.deep[s] + z, q.face[s], None if q.color is None else q.color[s]

    def _lines(self, who, face):
        out = np.zeros(who.shape, bool)
        out[:, 1:] |= (who[:, 1:] != who[:, :-1]) | (((face[:, 1:] * face[:, :-1]).sum(-1) < 0.8) & (who[:, 1:] >= 0) & (who[:, :-1] >= 0))
        out[1:] |= (who[1:] != who[:-1]) | (((face[1:] * face[:-1]).sum(-1) < 0.8) & (who[1:] >= 0) & (who[:-1] >= 0))
        return out

    def hopeful(self, part, spots):
        """Leaves out the spots where the page shows nothing that is not already explained."""
        known = ndimage.binary_dilation(self._lines(self.who, self.face), iterations=2)
        new = (self.miss * self.calm > 0.35) | ((self.page.edge > 0.6) & ~known)          # colour, or an outline: black on black shows only by its lines
        news = np.pad(new.astype(np.int32).cumsum(0).cumsum(1), ((1, 0), (1, 0)))
        h, w = self.deep.shape
        out = []
        by_turn: dict[bytes, list] = {}
        for r, p in spots:
            by_turn.setdefault(r.tobytes(), []).append((r, p))
        lo, hi = glue.bounds(part)
        corners = np.array([[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])])
        for some in by_turn.values():
            u, v, _ = self.cam.at(corners @ some[0][0].T)
            x, y, _ = self.cam.at(np.array([p for _, p in some]))
            x0, x1 = np.clip(x + u.min() + self.at[1], 0, w).astype(int), np.clip(x + u.max() + self.at[1], 0, w).astype(int)
            y0, y1 = np.clip(y + v.min() + self.at[0], 0, h).astype(int), np.clip(y + v.max() + self.at[0], 0, h).astype(int)
            n = news[y1, x1] - news[y0, x1] - news[y1, x0] + news[y0, x0]
            need = max(6, 0.04 * (u.max() - u.min()) * (v.max() - v.min()))
            out += [some[k] for k in np.nonzero(n > need)[0]]
        return out

    def gain(self, part, color, rot, pos) -> tuple[float, int, float]:
        """How much better the page is explained with this brick there; pixels seen; share of them that agree."""
        key = part, color, rot.tobytes(), pos.tobytes()
        if key not in self.known:
            put = self._put(part, rot, pos)
            self.known[key] = self._gain(put, color), put and put[0]
        return self.known[key][0]

    def _gain(self, put, color) -> tuple[float, int, float]:
        if put is None:
            return -1e9, 0, 0.0
        s, deep, face, tone = put
        on = deep < self.deep[s] - 0.5
        color = color if tone is None else tone[on]
        n = int(on.sum())
        if n < 8:
            return -1.0, n, 0.0
        new = self._colour(self.page.rgb[s][on], color, self.shade[s][on])
        calm = self.calm[s][on] & ~self._stud(s, on, face)
        g = float(((self.miss[s][on] - new) * calm).sum())
        who, f = self.who[s], self.face[s]
        old_line = self.line[s]
        who2, f2 = np.where(on, 10 ** 6, who), np.where(on[..., None], face, f)
        line = self._lines(who2, f2)
        worth = self.page.edge[s] * 2 - 1
        g += LINE * float((worth * line)[1:, 1:].sum() - (worth * old_line)[1:, 1:].sum())
        return g, n, float(1 - (new * calm).sum() / max(calm.sum(), 1))

    def add(self, part, color, rot, pos):
        put = self._put(part, rot, pos)
        self.n += 1
        if put is None:
            return
        s, deep, face, _ = put
        on = deep < self.deep[s]
        self.deep[s][on] = deep[on]
        self.who[s][on] = self.n
        self.face[s][on] = face[on]
        self.miss[s][on] = self._colour(self.page.rgb[s][on], color, self.shade[s][on])
        self.miss[s][self._stud(s, on, face, True)] = 0
        self.shade[s][on] = self.ink[color] * (1 if color not in _clear() else 0.5) + (0 if color not in _clear() else 0.5) * self.shade[s][on]
        (a, b), (c, d) = ((max(q.start - 2, 0), q.stop + 2) for q in s)
        self.line[a + 1:b, c + 1:d] = self._lines(self.who[a:b, c:d], self.face[a:b, c:d])[1:, 1:]
        self.known = {k: v for k, v in self.known.items() if not v[1] or v[1][0].stop < a or v[1][0].start > b or v[1][1].stop < c or v[1][1].start > d}


def _joints(bricks: list[Brick]) -> dict[str, tuple[np.ndarray, np.ndarray]]:
    at: dict[str, list] = {}
    for b in bricks:
        j = glue.joints(b.ldraw_id)
        for t, a, w in zip(j.type, j.at, j.axis, strict=True):
            at.setdefault(P._CLASS.get(t, t), []).append((b.rot @ a + b.pos, b.rot @ w))
    return {t: (np.array([p for p, _ in v]), np.array([w for _, w in v])) for t, v in at.items()}


def places(joints, part: str) -> list[tuple[np.ndarray, np.ndarray]]:
    """Every (turn, place) that puts one of the part's joints on a matching one of the build, in quarter turns."""
    j, out, seen = glue.joints(part), [], set()
    kinds = [P._CLASS.get(t, t) for t in j.type]
    for mine, theirs in PAIRS:
        if theirs not in joints or mine not in kinds:
            continue
        own = [(j.at[k], j.axis[k]) for k, t in enumerate(kinds) if t == mine]
        spots, ways = joints[theirs]
        ways = np.round(ways, 3)
        for way in np.unique(ways, axis=0):
            there = spots[(ways == way).all(1)]
            for axis in np.unique(np.round([w for _, w in own], 3), axis=0):
                mates = np.array([a for a, w in own if np.abs(w - axis).max() < 0.01])
                for flip in (1,) if "stud" in mine else (1, -1):
                    base = _align(axis, way * flip)
                    for q in range(4):
                        r = np.round(_about(way, q) @ base, 6) + 0.0
                        p = np.round((there[:, None] - (mates @ r.T)[None]).reshape(-1, 3), 1) + 0.0
                        for u in np.unique(p, axis=0):
                            key = (r.tobytes(), u.tobytes())
                            if key not in seen:
                                seen.add(key)
                                out.append((r, u))
    return out


def snaps(b: Brick, bricks: list[Brick], full: set | None = None) -> int:
    """The snap gate: how many bricks this one really joins, or 0 when it would hang loose or share space with another.

    `full` remembers the places that are taken: more bricks never free one."""
    key = b.ldraw_id, b.rot.tobytes(), b.pos.tobytes()
    if full is not None and key in full:
        return 0
    if glue.is_glued(b.ldraw_id):
        return _holds(b, bricks, full, key)
    lo, hi = _box(b)
    near = [o for o in bricks if (lambda q: (q[0] < hi + 20).all() and (q[1] > lo - 20).all())(_box(o))]
    if not near:
        return 0
    some = [b, *near]
    with referee._LOCK:
        placed = referee.placements(some)
        sure, _ = referee.clashes(some, placed, [p.collision_body for p in placed], {0})
        if sure:
            if full is not None:
                full.add(key)
            return 0
        return len({j for i, j in map(sorted, (*referee.joined(placed), *referee.holding(placed))) if i == 0})


def _holds(b: Brick, bricks: list[Brick], full, key) -> int:
    """The snap gate for a side build in one piece: no brick of it may clash, and at least one has to click on."""
    own, joined = glue.loose(b), 0
    lo, hi = _box(b)
    near = [o for o in bricks if (lambda q: (q[0] < hi + 20).all() and (q[1] > lo - 20).all())(_box(o))]
    if not near:
        return 0
    with referee._LOCK:
        some = [*own, *near]
        placed = referee.placements(some)
        sure, _ = referee.clashes(some, placed, [p.collision_body for p in placed], set(range(len(own))))
        if sure:
            if full is not None:
                full.add(key)
            return 0
        joined = len({max(q) for q in (*referee.joined(placed), *referee.holding(placed)) if min(q) < len(own) <= max(q)})
    return joined


def _floating(page: view.Page, look: Look, joints, kinds, arrows) -> list[tuple]:
    """Bricks drawn above their place with red arrows: found where they float, then let down along the arrow. An arrow runs from the
    joint under the brick, which the brick itself hides, to the top of the stud it goes on. The last thing in each answer is its arrows."""
    out = []
    stud = look.cam.at(np.array([[0.0, -4.0, 0.0]]))[1][0]                                 # how much higher on the page a stud's top is than its foot
    for kind in kinds:
        by_turn: dict[bytes, list] = {}
        for r, p in places(joints, kind[1]):
            by_turn.setdefault(r.tobytes(), []).append((r, p))
        for some in by_turn.values():
            r = some[0][0]
            q, x, y, _ = view.sprite(kind[1], r, np.zeros(3), look.cam)
            h, w = q.deep.shape
            solid = np.isfinite(q.deep)
            line = look._lines(np.where(solid, 1, -1), q.face)
            total = float(line.sum())
            lo, hi = glue.bounds(kind[1])
            j = glue.joints(kind[1])
            under = [a for a, t in zip(j.at, j.type, strict=True) if P._CLASS.get(t, t) == "antistud"]                      # what the studs go into
            feet = np.array(under or [[(lo[0] + hi[0]) / 2, hi[1], (lo[2] + hi[2]) / 2]], float) @ r.T
            fx, fy, _ = look.cam.at(feet)
            for ax, top, tip in (a for a in arrows if len(a) == 3):                     # it hangs right above the arrow's tail
                y0, x0 = max(1, top - h - 8), max(1, ax - w)
                part = page.edge[y0:top + h + 1, x0:ax + w + 1]
                if part.shape[0] <= h or part.shape[1] <= w:
                    continue
                size = [next_fast_len(n) for n in part.shape]
                hit = np.fft.irfft2(np.fft.rfft2(part, size) * np.conj(np.fft.rfft2(line.astype(np.float32), size)), size)[:part.shape[0] - h, :part.shape[1] - w]
                yy, xx = np.unravel_index(hit.argmax(), hit.shape)
                best = float(hit[yy, xx]), y0 + int(yy), x0 + int(xx)
                fit = best[0] / max(total, 1)
                s = slice(best[1], best[1] + h), slice(best[2], best[2] + w)
                calm = solid & (page.edge[s] < 0.35) & ~page.skip[s]
                off = float(look._colour(page.rgb[s][calm], kind[2] if q.color is None else q.color[calm]).mean()) if calm.any() else 1.0
                if fit < 0.6 or off > 0.35:
                    continue
                px, py, pz = look.cam.at(np.array([p for _, p in some]))
                dx, dy = px + look.at[1] + q.x - best[2], py + look.at[0] + q.y - best[1]
                falls = [tip - stud - (best[1] - q.y + v) for u, v in zip(fx, fy, strict=True) if abs(best[2] - q.x + u - ax) < 9 and tip - stud - (best[1] - q.y + v) > 0]
                miss = np.min([np.hypot(dx * 1.5, dy - f) for f in falls or [tip - top]], axis=0)
                for k in np.nonzero(miss < (14 if falls else 26))[0]:
                    put = look._put(kind[1], r, some[k][1])          # places behind one another look the same: rather where it can be seen
                    seen = float((put[1] < look.deep[put[0]] - 0.5).sum()) / solid.sum() if put else 0.0
                    mine = tuple(a for a in arrows if len(a) == 3 and best[2] - 4 < a[0] < best[2] + w + 4 and abs(a[1] - top) < h)
                    sure = 3 if fit - off > 0.75 else 1            # the brick itself is known for certain; only its place is worked out
                    out.append(((fit - off) * solid.sum() * (1 - miss[k] / 60) * (0.3 + 0.7 * seen) * sure, int(solid.sum()), fit, kind, r, some[k][1], mine))
            for arrow in (a for a in arrows if len(a) == 4):
                out += _slides(page, look, kind, r, [p for _, p in some], q, line, total, arrow)
    return out


def _slides(page: view.Page, look: Look, kind, r, spots, q: view.Sprite, line, total: float, arrow) -> list[tuple]:
    """The same for an arrow that points any other way: the brick is drawn at its tail and slides along it."""
    x0, y0, x1, y1 = arrow
    h, w = q.deep.shape
    solid, long = np.isfinite(q.deep), float(np.hypot(x1 - x0, y1 - y0))
    ux, uy = (x1 - x0) / long, (y1 - y0) / long
    top, left = max(1, y0 - h - 6), max(1, x0 - w - 6)
    part = page.edge[top:y0 + h + 6, left:x0 + w + 6]
    if part.shape[0] <= h or part.shape[1] <= w:
        return []
    size = [next_fast_len(n) for n in part.shape]
    hit = np.fft.irfft2(np.fft.rfft2(part, size) * np.conj(np.fft.rfft2(line.astype(np.float32), size)), size)[:part.shape[0] - h, :part.shape[1] - w]
    yy, xx = np.unravel_index(hit.argmax(), hit.shape)
    y, x, fit = top + int(yy), left + int(xx), float(hit[yy, xx]) / max(total, 1)
    s = slice(y, y + h), slice(x, x + w)
    calm = solid & (page.edge[s] < 0.35) & ~page.skip[s]
    off = float(look._colour(page.rgb[s][calm], kind[2] if q.color is None else q.color[calm]).mean()) if calm.any() else 1.0
    if fit < 0.6 or off > 0.35:
        return []
    px, py, _ = look.cam.at(np.array(spots))
    dx, dy = px + look.at[1] + q.x - x, py + look.at[0] + q.y - y
    way, side = dx * ux + dy * uy, np.abs(dy * ux - dx * uy)
    out = []
    for k in np.nonzero((side < 9) & (way > long * 0.7) & (way < long + 70))[0]:          # the brick itself hides the first bit of its arrow
        put = look._put(kind[1], r, spots[k])
        seen = float((put[1] < look.deep[put[0]] - 0.5).sum()) / solid.sum() if put else 0.0
        miss = side[k] + abs(way[k] - long - 14) / 4
        out.append(((fit - off) * solid.sum() * (1 - miss / 60) * (0.3 + 0.7 * seen) * (3 if fit - off > 0.75 else 1), int(solid.sum()), fit, kind, r, spots[k], (arrow,)))
    return out


def _box(b: Brick):
    lo, hi = glue.bounds(b.ldraw_id)
    c = np.array([[x, y, z] for x in (lo[0], hi[0]) for y in (lo[1], hi[1]) for z in (lo[2], hi[2])]) @ b.rot.T + b.pos
    return c.min(0), c.max(0)


def fits(page: view.Page, bricks: list[Brick], cam: view.Camera) -> float:
    """How well these bricks lie on the page from the best angle: whether this is the build the page shows."""
    things = [(b.ldraw_id, b.rot, b.pos) for b in bricks]
    same = page.offset(view.draw(things, cam))[2]
    return same if same >= 0.72 else max(page.offset(view.draw(things, c))[2] for c in cameras(page, bricks, cam))


def cameras(page: view.Page, bricks: list[Brick], last: view.Camera, most=3) -> list[view.Camera]:
    """The angles this step may be drawn from, the likeliest first: books turn the build round, turn it upside down, and print big ones smaller."""
    things, small = [(b.ldraw_id, b.rot, b.pos) for b in bricks], page.half()
    seen = {}
    for sizes in ((last.size,), SIZES):
        for z in sizes:
            for t in dict.fromkeys((last.turn, *TURNS)):
                for e in (last.tilt, round((last.tilt + 180) % 360, 3)):          # tipped over, it is seen from below
                    if (z, t, e) not in seen:
                        seen[z, t, e] = small.offset(view.draw(things, view.Camera(z / 2, t, e)))[2]
        if max(seen.values()) > 0.7:
            break
    stays = last.size, last.turn, last.tilt                         # nearly all steps keep the angle: another has to fit clearly better
    return [view.Camera(*c) for c, _ in sorted(seen.items(), key=lambda c: -c[1] - 0.05 * (c[0] == stays))[:most]]


def step(page: view.Page, bricks: list[Brick], asked: list[tuple[str, str, int]], ink, cam=BOOK, number=1, good=0.82) -> Result:
    """Places the bricks a step asks for, given as (part, its LDraw shape, colour), and checks the finished step against the page.

    The book's last angle is kept while the build so far still lies on the page from there. Otherwise the angle is found first: bricks
    looked for from the wrong side cost minutes and come to nothing."""
    if not bricks:
        return _solve(page, bricks, asked, ink, cam, number)
    sure = page.offset(view.draw([(b.ldraw_id, b.rot, b.pos) for b in bricks], cam))[2] >= 0.9
    ways = [cam] if sure else cameras(page, bricks, cam)
    kept = ways[0] == cam
    best = _solve(page, bricks, asked, ink, ways[0], number)
    if (best.looks >= good and not best.missing) or not asked:
        return best
    for other in ways[1:] or [c for c in cameras(page, bricks, cam) if c != cam][:2]:
        r = _solve(page, bricks, asked, ink, other, number)
        if (r.looks - 0.1 * len(r.missing)) > (best.looks - 0.1 * len(best.missing)) + (0.12 if kept else 0.03):          # nearly all steps keep the angle
            best = r
        if best.looks >= good and not best.missing:
            break
    return best


def _once(part: str, spots, cam: view.Camera) -> list[tuple]:
    """A part that looks the same after a turn is only tried once in each place."""
    out, looks, seen = {}, {}, []
    for r, p in spots:
        t = r.tobytes()
        if t not in looks:
            q = view.sprite(part, r, np.zeros(3), cam)[0]
            deep = np.nan_to_num(q.deep, posinf=1e6)
            same = (k for k, (x, y, d) in enumerate(seen) if (x, y, d.shape) == (q.x, q.y, deep.shape) and np.abs(d - deep).max() < 0.5)
            looks[t] = next(same, len(seen))
            if looks[t] == len(seen):
                seen.append((q.x, q.y, deep))
        out.setdefault((looks[t], p.tobytes()), (r, p))
    return list(out.values())


def _solve(page: view.Page, bricks: list[Brick], asked: list[tuple[str, str, int]], ink, cam: view.Camera, number: int) -> Result:
    laid: list[Brick] = []
    left = list(asked)
    doubts: list[tuple[int, list[Try]]] = []
    full: set = set()

    def make(kind, t: Try) -> Brick:
        return Brick(f"s{number}-{len(laid) + 1}", kind[1], kind[0], kind[2], np.asarray(t.pos, float), np.asarray(t.rot, float), step=number)

    if not bricks and left:
        left.sort(key=lambda k: -float(np.prod(np.subtract(*glue.bounds(k[1])[::-1]))))
        kind, best = left.pop(0), None
        for turned in (325.0, 35.0, 305.0, 55.0):
            for q in range(4):
                r = _about(np.array([0.0, 1.0, 0.0]), q)
                b = Brick(f"s{number}-1", kind[1], kind[0], kind[2], np.zeros(3), r, step=number)
                c = view.Camera(cam.size, turned, cam.tilt)
                looks = page.offset(view.draw([(b.ldraw_id, b.rot, b.pos)], c))[2]
                if best is None or looks > best[0] + 0.01:
                    best = looks, b, c
        laid.append(best[1])
        cam = best[2]
    look, arrows = Look(page, [*bricks, *laid], cam, ink), [*page.arrows, *page.slants]
    rough = Look(page.half(), [*bricks, *laid], view.Camera(cam.size / 2, cam.turn, cam.tilt), ink)
    whole = {k: int(np.isfinite(view.sprite(k[1], np.eye(3), np.zeros(3), cam)[0].deep).sum()) for k in dict.fromkeys(left)}
    while left:
        have, used = [*bricks, *laid], None
        joints, tries = _joints(have), []
        for kind in dict.fromkeys(left):
            hopes = _once(kind[1], look.hopeful(kind[1], places(joints, kind[1])), cam)
            quick = sorted(((rough.gain(kind[1], kind[2], r, p)[0], k, r, p) for k, (r, p) in enumerate(hopes)), key=lambda t: -t[0]) if len(hopes) > QUICK else [(0, 0, *h) for h in hopes]
            for _, _, r, p in quick[:QUICK]:                       # the small picture only thins them out: white lines on black are lost in it
                g, n, fit = look.gain(kind[1], kind[2], r, p)
                if n >= 8 and fit > 0.4 and g > 0.015 * whole[kind]:                    # a corner that peeps out proves nothing: better missing than wrong
                    tries.append((g, n, fit, kind, r, p, None))
        if arrows:
            tries += _floating(page, look, joints, dict.fromkeys(left), arrows)
        tries.sort(key=lambda t: -t[0])
        chosen, tested = None, 0
        for g, n, fit, kind, r, p, arrow in tries[:150]:
            if g <= 0:
                break
            t = Try(kind[1], kind[2], r, p, g, n, fit)
            b = make(kind, t)
            tested += 1
            if held := snaps(b, have, full):
                if chosen is None:
                    chosen, used, firm, top = (kind, t, b, []), arrow, held, g
                elif g > top * 0.96 and held > firm and kind == chosen[0]:          # as good as the best on paper, and it joins more bricks
                    chosen, used, firm = (kind, t, b, [chosen[1], *chosen[3]][:5]), arrow, held
                elif g > top * 0.9 and len(chosen[3]) < 5:
                    chosen[3].append(t)
                else:
                    break
        if chosen is None:
            break
        kind, t, b, also = chosen
        arrows = [a for a in arrows if a not in (used or ())]
        laid += (own := glue.loose(b))
        left.remove(kind)
        if also and len(own) == 1:
            doubts.append((len(laid) - 1, also))
        for o in own:
            look.add(o.ldraw_id, o.color_id, o.rot, o.pos)
            rough.add(o.ldraw_id, o.color_id, o.rot, o.pos)
    floats = bool(page.arrows or page.slants)
    d = view.draw([(b.ldraw_id, b.rot, b.pos) for b in (*bricks, *([] if floats and bricks else laid))], cam) if bricks or laid else None
    return Result(laid, page.offset(d)[2] if d else 0.0, [(k[1], k[2]) for k in left], doubts, cam)
