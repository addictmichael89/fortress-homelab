"""Reads LDraw part files into triangles. Plain Python, because Blender runs it too."""
from __future__ import annotations

import re
from functools import lru_cache
from pathlib import Path

IDENTITY = (0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0, 0.0, 0.0, 0.0, 1.0)
MAIN = 16
LOGO = 1000            # added to a colour code for the raised letters on a stud, so the baker can leave their edges alone
_STUDS = ("stud", "stud2", "stu2", "stu22", "stud2a")


def _our_f():
    """Our F as triangles: x to the right, y up the letter, z out of the stud. The same outline as frontend/src/viewport/mark.ts."""
    high, rows = 7.7 / 32, (48, 37.2, 30, 23.5, 16)
    left, stem, middle, arm = ((x - 33) * high for x in (21, 29.5, 42, 45))
    y = [(32 - r) * high for r in rows]                 # from the foot up
    boxes = [(left, stem, y[k], y[k + 1]) for k in range(4)] + [(stem, middle, y[1], y[2]), (stem, arm, y[3], y[4])]
    rim = [(left, y[0]), (stem, y[0]), (stem, y[1]), (middle, y[1]), (middle, y[2]), (stem, y[2]), (stem, y[3]), (arm, y[3]), (arm, y[4]), (stem, y[4]), (left, y[4]), (left, y[3]), (left, y[2]), (left, y[1])]
    top, foot = 0.32, -0.2
    out = []
    for a, b, c, d in boxes:
        out += [((a, c, top), (b, c, top), (b, d, top)), ((a, c, top), (b, d, top), (a, d, top))]
    for p, q in zip(rim, rim[1:] + rim[:1]):
        out += [((*p, foot), (*q, foot), (*q, top)), ((*p, foot), (*q, top), (*p, top))]
    return out


class Library:
    def __init__(self, root: Path, logo: int = 0, ours: bool = False):
        """logo: which of LDraw's studs with a logo to use (5 = real letters at the lowest cost), 0 for plain studs. ours: our own F on one stud of every part."""
        self.root = Path(root)
        self.logo = logo
        self.ours = ours
        self._studs: list = []
        self._mine = None
        self.places = [self.root / "parts", self.root / "p", self.root]
        self._index: dict[str, Path] = {}
        for base in reversed(self.places[:2]):
            for f in base.rglob("*.dat"):
                self._index[f.relative_to(base).as_posix().lower()] = f

    def path(self, name: str) -> Path | None:
        name = name.lower().replace("\\", "/")
        if self.logo and name.endswith(".dat") and name[:-4] in _STUDS:
            better = self._index.get(f"{name[:-4]}-logo{self.logo}.dat")
            if better:
                return better
        if name not in self._index and (new := self.root / "parts" / Path(name).name).exists() and "/" not in name:
            self._index[name] = new                      # it came in after the index was made
        return self._index.get(name)

    @lru_cache(maxsize=None)  # noqa: B019  (one library lives as long as its process)
    def lines(self, name: str):
        """(is the winding certified, the file's statements). A statement keeps its winding and invert flags."""
        path = self.path(name)
        if path is None:
            return None
        certified, ccw, invert, out = None, True, False, []
        for raw in path.read_text("utf-8", "replace").splitlines():
            t = raw.split()
            if not t:
                continue
            if t[0] == "0":
                if len(t) > 2 and t[1] == "BFC":
                    words = t[2:]
                    if "NOCERTIFY" in words:
                        certified = False
                    elif certified is None:
                        certified = True
                    if "CW" in words:
                        ccw = False
                    if "CCW" in words:
                        ccw = True
                    if "INVERTNEXT" in words:
                        invert = True
                continue
            if t[0] == "1" and len(t) >= 15:
                out.append((1, _color(t[1]), tuple(map(float, t[2:14])), " ".join(t[14:]), invert))
            elif t[0] in "34" and len(t) >= 2 + 3 * int(t[0]):
                n = int(t[0])
                pts = [tuple(map(float, t[2 + 3 * k:5 + 3 * k])) for k in range(n)]
                out.append((n, _color(t[1]), pts, ccw, None))
            invert = False
        return bool(certified), tuple(out)

    def triangles(self, name: str) -> dict[int, list]:
        """colour code -> triangles; 16 is "the colour the brick is moulded in", anything else is print or a second material."""
        out: dict[int, list] = {}
        self._studs, self._mine = [], None
        self._walk(name if "." in name else f"{name}.dat", IDENTITY, MAIN, False, out, 0)
        if self.ours and self._studs:
            # The foremost of the highest studs that look up; the live view picks the same one.
            self._mine = min(self._studs, key=lambda m: (m[7] < 0.9, round(m[1]), round(m[2], 1), round(m[0], 1)))
            out.clear()
            self._walk(name if "." in name else f"{name}.dat", IDENTITY, MAIN, False, out, 0)
        return out

    def _sign(self, m, color, out):
        """Our F where the maker's name would stand on the stud placed by m. It reads from the front, however the stud is turned."""
        up = _unit((-m[4], -m[7], -m[10]))
        head = (0.0, 0.0, 1.0) if abs(up[1]) > 0.7 else (0.0, -1.0, 0.0)
        head = _unit(tuple(h - _dot(head, up) * u for h, u in zip(head, up)))
        right = (head[1] * up[2] - head[2] * up[1], head[2] * up[0] - head[0] * up[2], head[0] * up[1] - head[1] * up[0])
        out.setdefault(color, []).extend(tuple(tuple(m[k] + x * right[k] + y * head[k] + z * up[k] for k in range(3)) for x, y, z in t) for t in _our_f())

    def _walk(self, name, m, color, flip, out, depth):
        got = self.lines(name) if depth < 40 else None
        if got is None:
            return
        for kind, c, body, extra, invert in got[1]:
            c = color if c in (16, 24) else c
            if kind == 1:
                child = _mul(m, body)
                if self.logo and extra.lower() == f"logo{self.logo}.dat":
                    c += LOGO
                    self._studs.append(child)
                    if child == self._mine:
                        self._sign(child, c, out)
                        self._mine = None                   # the same stud may be laid twice
                        continue
                self._walk(extra, child, c, flip ^ invert ^ (_det(body) < 0), out, depth + 1)
                continue
            pts = [_apply(m, p) for p in body]
            if extra == flip:
                pts.reverse()
            bucket = out.setdefault(c, [])
            if kind == 3:
                bucket.append(tuple(pts))
            else:
                bucket += _quad(pts)


def _quad(p):
    """Two triangles, cut along the diagonal that keeps both the right way round (some LDraw quads are concave or bow-tied)."""
    a = ((p[0], p[1], p[2]), (p[0], p[2], p[3]))
    b = ((p[0], p[1], p[3]), (p[1], p[2], p[3]))
    return a if _dot(_normal(a[0]), _normal(a[1])) >= _dot(_normal(b[0]), _normal(b[1])) else b


def _unit(v):
    size = _dot(v, v) ** 0.5 or 1.0
    return v[0] / size, v[1] / size, v[2] / size


def _normal(t):
    u, v = [t[1][k] - t[0][k] for k in range(3)], [t[2][k] - t[0][k] for k in range(3)]
    n = (u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0])
    size = (n[0] ** 2 + n[1] ** 2 + n[2] ** 2) ** 0.5 or 1.0
    return n[0] / size, n[1] / size, n[2] / size


def _dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def _color(s: str) -> int:
    return int(s, 16) if s.lower().startswith("0x") else int(s)


def _det(t):
    a, b, c, d, e, f, g, h, i = t[3:]
    return a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g)


def _apply(t, p):
    x, y, z, a, b, c, d, e, f, g, h, i = t
    return (a * p[0] + b * p[1] + c * p[2] + x, d * p[0] + e * p[1] + f * p[2] + y, g * p[0] + h * p[1] + i * p[2] + z)


def _mul(m, n):
    at = _apply(m, n[:3])
    r, s = m[3:], n[3:]
    return (*at, *(sum(r[3 * i + k] * s[3 * k + j] for k in range(3)) for i in range(3) for j in range(3)))


# ---------------------------------------------------------------- colours
_ATTR = re.compile(r"(CODE|VALUE|EDGE|ALPHA|LUMINANCE)\s+(\S+)")


def colors(config: Path) -> dict[int, dict]:
    """LDConfig.ldr as code -> name, hex, linear rgb, alpha and finish (abs, trans, chrome, pearl, metal, rubber, glitter, speckle, fabric)."""
    out = {}
    for line in Path(config).read_text("utf-8", "replace").splitlines():
        if "!COLOUR" not in line:
            continue
        a = dict(_ATTR.findall(line))
        rest = line.split("EDGE", 1)[1]
        alpha = int(a.get("ALPHA", 255)) / 255
        finish = next((f for word, f in (("CHROME", "chrome"), ("PEARLESCENT", "pearl"), ("RUBBER", "rubber"), ("METAL", "metal"), ("GLITTER", "glitter"),
                                         ("SPECKLE", "speckle"), ("FABRIC", "fabric")) if word in rest), "trans" if alpha < 1 else "abs")
        hexa = a["VALUE"]
        srgb = [int(hexa[k:k + 2], 16) / 255 for k in (1, 3, 5)]
        out[int(a["CODE"])] = {
            "name": line.split("!COLOUR", 1)[1].split()[0].replace("_", " "), "hex": hexa, "alpha": round(alpha, 3), "finish": finish,
            "trans": alpha < 1, "glow": int(a.get("LUMINANCE", 0)) / 255,
            "linear": [round(v / 12.92 if v <= 0.04045 else ((v + 0.055) / 1.055) ** 2.4, 5) for v in srgb]}
    return out
