"""Draws a build the way a building book does, and says how well that agrees with the printed step.

A part seen from one angle is one small picture with depth (a sprite), so trying a brick in another place only moves its sprite."""
from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

import numpy as np
from PIL import Image
from scipy import ndimage

from backend.assembler import glue


@dataclass(frozen=True)
class Camera:
    size: float            # pixels per stud
    turn: float            # degrees around the build
    tilt: float            # degrees looking down

    def axes(self):
        a, e = np.radians(self.turn), np.radians(self.tilt)
        return (np.array([np.cos(a), 0, np.sin(a)]), np.array([np.sin(a) * np.sin(e), np.cos(e), -np.cos(a) * np.sin(e)]), np.array([-np.sin(a) * np.cos(e), np.sin(e), np.cos(a) * np.cos(e)]))

    def at(self, pos):
        right, down, far = self.axes()
        s = self.size / 20
        return pos @ right * s, pos @ down * s, pos @ far * s


@dataclass
class Sprite:
    x: int
    y: int
    deep: np.ndarray       # distance per pixel, inf where the part is not
    face: np.ndarray       # which way the surface faces there, 3 numbers
    color: np.ndarray | None = None       # of each pixel, for a piece glued from bricks of several colours


@lru_cache(maxsize=6000)
def _sprite(part: str, rot: bytes, cam: Camera, fx: int, fy: int) -> Sprite:
    corners, colors = glue.triangles(part)
    t = corners @ np.frombuffer(rot).reshape(3, 3).T
    n = np.cross(t[:, 1] - t[:, 0], t[:, 2] - t[:, 0])
    n /= np.linalg.norm(n, axis=1, keepdims=True) + 1e-9
    far = cam.axes()[2]
    n = np.where((n @ far > 0)[:, None], -n, n)
    x, y, z = cam.at(t)
    x, y = x + fx / 4, y + fy / 4
    x0, y0 = int(np.floor(x.min())) - 1, int(np.floor(y.min())) - 1
    w, h = int(np.ceil(x.max())) + 2 - x0, int(np.ceil(y.max())) + 2 - y0
    x, y = x - x0, y - y0
    deep, face = np.full((h, w), np.inf, np.float32), np.zeros((h, w, 3), np.float32)
    d = (y[:, 1] - y[:, 2]) * (x[:, 0] - x[:, 2]) + (x[:, 2] - x[:, 1]) * (y[:, 0] - y[:, 2])
    box = np.c_[x.min(1), x.max(1) + 2, y.min(1), y.max(1) + 2].astype(int)
    big = np.maximum(box[:, 1] - box[:, 0], box[:, 3] - box[:, 2])
    good, where, how_far, which = np.abs(d) > 1e-6, [], [], []
    for lo, hi in ((0, 4), (4, 8), (8, 16), (16, 32), (32, 64), (64, 128), (128, 4000)):       # triangles of about one size are drawn together
        ks = np.nonzero(good & (big > lo) & (big <= hi))[0]
        for some in np.array_split(ks, max(1, len(ks) * min(hi, big[ks].max(initial=1)) ** 2 // 4_000_000 + 1)):
            if not len(some):
                continue
            r = np.arange(big[some].max())
            gx, gy = (box[some, 0, None] + r)[:, None, :], (box[some, 2, None] + r)[:, :, None]
            xs, ys, zs, ds = (v[some][:, :, None, None] if v.ndim == 2 else v[some][:, None, None] for v in (x, y, z, d))
            u = ((ys[:, 1] - ys[:, 2]) * (gx - xs[:, 2]) + (xs[:, 2] - xs[:, 1]) * (gy - ys[:, 2])) / ds
            v = ((ys[:, 2] - ys[:, 0]) * (gx - xs[:, 2]) + (xs[:, 0] - xs[:, 2]) * (gy - ys[:, 2])) / ds
            on = (u >= -0.01) & (v >= -0.01) & (u + v <= 1.01) & (gx < w) & (gy < h)
            q = u * zs[:, 0] + v * zs[:, 1] + (1 - u - v) * zs[:, 2]
            k, b, a = np.nonzero(on)
            where.append((box[some, 2][k] + b) * w + box[some, 0][k] + a)
            how_far.append(q[on])
            which.append(some[k])
    tone = None if colors is None else np.zeros((h, w), np.int32)
    if where:
        at, q, k = np.concatenate(where), np.concatenate(how_far), np.concatenate(which)
        order = np.lexsort((q, at))
        at, first = np.unique(at[order], return_index=True)
        deep.reshape(-1)[at] = q[order][first]
        face.reshape(-1, 3)[at] = n[k[order][first]]
        if tone is not None:
            tone.reshape(-1)[at] = colors[k[order][first]]
    return Sprite(x0, y0, deep, face, tone)


def sprite(part: str, rot, pos, cam: Camera) -> tuple[Sprite, int, int, float]:
    x, y, z = cam.at(np.asarray(pos, float))
    if glue.is_glued(part):                   # a big one is drawn once and moved by whole pixels
        x, y, fx, fy = round(x), round(y), 0, 0
    else:
        fx, fy = int((x % 1) * 4), int((y % 1) * 4)
    return _sprite(part, np.asarray(rot, float).tobytes(), cam, fx, fy), int(np.floor(x)), int(np.floor(y)), float(z)


@dataclass
class Drawing:
    """A drawn build: what each pixel shows. Pixel (0, 0) is at `x`, `y` of the camera's plane."""
    x: int
    y: int
    deep: np.ndarray
    who: np.ndarray        # index of the brick, -1 for nothing
    face: np.ndarray

    def lines(self) -> np.ndarray:
        """Where the book would print a line: between bricks, at the rim, and at a sharp edge."""
        out = np.zeros(self.who.shape, bool)
        for a, b in (((slice(None), slice(1, None)), (slice(None), slice(None, -1))), ((slice(1, None), slice(None)), (slice(None, -1), slice(None)))):
            out[a] |= (self.who[a] != self.who[b]) | (((self.face[a] * self.face[b]).sum(-1) < 0.8) & (self.who[a] >= 0) & (self.who[b] >= 0))
        return out


def draw(bricks: list[tuple], cam: Camera, room: int = 0) -> Drawing:
    """`bricks` are (part, turn, place). `room` leaves pixels free around it for bricks still to come."""
    s = [sprite(p, r, at, cam) for p, r, at in bricks]
    x0, y0 = min(q.x + x for q, x, _, _ in s) - room, min(q.y + y for q, _, y, _ in s) - room
    x1, y1 = max(q.x + x + q.deep.shape[1] for q, x, _, _ in s) + room, max(q.y + y + q.deep.shape[0] for q, _, y, _ in s) + room
    d = Drawing(x0, y0, np.full((y1 - y0, x1 - x0), np.inf, np.float32), np.full((y1 - y0, x1 - x0), -1, np.int32), np.zeros((y1 - y0, x1 - x0, 3), np.float32))
    for k, (q, x, y, z) in enumerate(s):
        a, b = q.y + y - y0, q.x + x - x0
        put = slice(a, a + q.deep.shape[0]), slice(b, b + q.deep.shape[1])
        on = q.deep + z < d.deep[put]
        d.deep[put][on] = (q.deep + z)[on]
        d.who[put][on] = k
        d.face[put][on] = q.face[on]
    return d


def _slant(shape: np.ndarray) -> tuple[int, int, int, int] | None:
    """Whether a red spot is an arrow, and then where its tail and its tip are: it is long, thin, and widest near one end."""
    y, x = np.nonzero(shape)
    at = np.c_[x, y].astype(float)
    mid = at.mean(0)
    way = np.linalg.svd(at - mid, full_matrices=False)[2][0] if len(at) < 40000 else np.array([1.0, 0.0])
    along, across = (at - mid) @ way, (at - mid) @ (-way[1], way[0])
    lo, hi = along.min(), along.max()
    long = hi - lo
    cuts = np.linspace(lo, hi, 9)
    wide = [np.ptp(across[(along >= a) & (along <= b)]) if ((along >= a) & (along <= b)).any() else 0 for a, b in zip(cuts, cuts[1:], strict=False)]
    if long < 14 or max(wide) > 0.7 * long or max(wide) < 1.7 * np.median(wide) or np.median(wide) > 9:
        return None
    ends = (lo, hi) if np.argmax(wide) >= 4 else (hi, lo)
    (a, b), (c, d) = (np.round(mid + way * e).astype(int) for e in ends)
    return int(a), int(b), int(c), int(d)


class Page:
    """A printed step, ready to be compared: where ink is, where lines are, and the colour of every pixel."""

    def __init__(self, picture: np.ndarray):
        picture = picture.copy()
        self.arrows: list[tuple[int, int, int]] = []       # (x, top, tip) of each red arrow: a brick is drawn that far above its place
        self.slants: list[tuple[int, int, int, int]] = []  # (x, y of the tail, x, y of the tip) of the red arrows that point any other way
        small = min(picture.shape[:2]) < 450
        q = picture.astype(int)
        cream = (q[..., 0] > 246) & (q[..., 1] > 232) & (q[..., 0] - q[..., 2] > 12) & (q[..., 0] - q[..., 2] < 62)          # each book has its own shade
        lab, _ = ndimage.label(cream)                      # a side build in a box of its own; it is drawn again on the build
        for o in ndimage.find_objects(lab):
            if (o[0].stop - o[0].start) * (o[1].stop - o[1].start) > picture.shape[0] * picture.shape[1] * 0.02:
                picture[max(0, o[0].start - 12):o[0].stop + 12, max(0, o[1].start - 12):o[1].stop + 12] = 255          # with its frame
        p = picture.astype(int)
        lab, _ = ndimage.label((p[..., 0] > 150) & (p[..., 1] < 80) & (p[..., 2] < 95), np.ones((3, 3)))
        skip = np.zeros(cream.shape, bool)
        for k, o in enumerate(ndimage.find_objects(lab), 1):
            high, wide = o[0].stop - o[0].start, o[1].stop - o[1].start
            thin = (lab[o] == k).mean() < 0.55
            if high > (14 if small else 28) and wide < (18 if small else 36) and high > wide * 1.3 and thin:
                self.arrows.append(((o[1].start + o[1].stop) // 2, o[0].start, o[0].stop))
                skip[o] |= ndimage.binary_dilation(lab[o] == k, iterations=2)
            elif max(high, wide) > (14 if small else 28) and (arrow := _slant(lab[o] == k)):
                self.slants.append(tuple(v + (o[1], o[0])[n % 2].start for n, v in enumerate(arrow)))
                skip[o] |= ndimage.binary_dilation(lab[o] == k, iterations=2)
        self.skip = ndimage.binary_dilation(skip, iterations=2)
        self.picture = picture
        self._half: Page | None = None
        self.rgb = picture.astype(np.float32)
        self.ink = np.abs(self.rgb - 255).max(-1) > 18
        g = picture.astype(np.float32).mean(-1)
        edge = np.maximum(np.abs(np.diff(g, axis=0, prepend=g[:1])), np.abs(np.diff(g, axis=1, prepend=g[:, :1]))) > 26
        self.edge = np.clip(ndimage.gaussian_filter(ndimage.binary_dilation(edge).astype(np.float32), 0.8) * 1.2, 0, 1)
        self.ink &= ~self.skip
        self.edge[self.skip] = 0
        lab, _ = ndimage.label(ndimage.binary_dilation(self.ink, iterations=2))
        size = np.bincount(lab.ravel())
        size[0] = 0
        self.main = lab == size.argmax()                  # the biggest drawing; arrows and insets are smaller
        self.f_edge = self.f_main = None

    def half(self) -> Page:
        """The same step at half the size, for a first quick look."""
        if self._half is None:
            h, w = self.picture.shape[:2]
            self._half = Page(np.asarray(Image.fromarray(self.picture).resize((w // 2, h // 2), Image.LANCZOS)))
            e = self.edge[:h // 2 * 2, :w // 2 * 2].reshape(h // 2, 2, w // 2, 2).max((1, 3))          # shrinking washes the thin lines out: they stay as strong as they are
            self._half.edge = e.astype(self._half.edge.dtype)
        return self._half

    def offset(self, d: Drawing) -> tuple[int, int, float]:
        """Moves the drawing until it lies best on the page. Returns where its corner goes and the share of its lines that meet printed ones."""
        line, solid = d.lines().astype(np.float32), (d.who >= 0).astype(np.float32)
        h, w = self.edge.shape
        shape = [int(2 ** np.ceil(np.log2(h + line.shape[0]))), int(2 ** np.ceil(np.log2(w + line.shape[1])))]
        if self.f_edge is None or self.f_edge.shape[0] != shape[0] or self.f_edge.shape[1] != shape[1] // 2 + 1:
            self.f_edge, self.f_main = np.fft.rfft2(self.edge, shape), np.fft.rfft2(self.ink.astype(np.float32), shape)
        hit = np.fft.irfft2(self.f_edge * np.conj(np.fft.rfft2(line, shape)), shape) / max(line.sum(), 1)
        full = np.fft.irfft2(self.f_main * np.conj(np.fft.rfft2(solid, shape)), shape) / max(solid.sum(), 1)
        s = hit + full
        y, x = np.unravel_index(s.argmax(), s.shape)
        best = float(hit[y, x])
        return int(y - shape[0] if y > h else y), int(x - shape[1] if x > w else x), best
