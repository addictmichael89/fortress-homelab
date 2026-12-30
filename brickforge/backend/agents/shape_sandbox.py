"""Runs a designer's script that fills a grid with coloured blocks. No network, no files. Reads one JSON job on stdin, writes the blocks."""
import json
import math
import resource
import sys
import traceback

resource.setrlimit(resource.RLIMIT_CPU, (20, 20))
resource.setrlimit(resource.RLIMIT_AS, (1 << 30, 1 << 30))
WIDE = 64
cells: dict = {}
extra: dict = {"axles": [], "smooth": None}


def put(x, y, z, colour=None):
    x, y, z = math.floor(x), math.floor(y), math.floor(z)
    if abs(x) > WIDE or abs(y) > WIDE or abs(z) > WIDE:
        raise ValueError(f"block {x},{y},{z} is outside the grid")
    if colour is None:
        cells.pop((x, y, z), None)
    else:
        cells[x, y, z] = int(colour)


def box(x, y, z, w, h, d, colour=None):
    for i in range(round(w)):
        for j in range(round(h)):
            for k in range(round(d)):
                put(x + i, y + j, z + k, colour)


def _round(lo, hi, test, colour):
    for x in range(math.floor(lo[0]), math.ceil(hi[0]) + 1):
        for y in range(math.floor(lo[1]), math.ceil(hi[1]) + 1):
            for z in range(math.floor(lo[2]), math.ceil(hi[2]) + 1):
                if test(x, y, z):
                    put(x, y, z, colour)


def ball(cx, cy, cz, rx, ry=None, rz=None, colour=None):
    ry, rz = rx if ry is None else ry, rx if rz is None else rz
    r = [max(0.5, v) + 0.2 for v in (rx, ry, rz)]
    _round((cx - r[0], cy - r[1], cz - r[2]), (cx + r[0], cy + r[1], cz + r[2]), lambda x, y, z: ((x - cx) / r[0]) ** 2 + ((y - cy) / r[1]) ** 2 + ((z - cz) / r[2]) ** 2 <= 1, colour)


def tube(cx, cz, y, h, r, colour=None):
    r += 0.2
    _round((cx - r, y, cz - r), (cx + r, y + h - 1, cz + r), lambda a, b, c: (a - cx) ** 2 + (c - cz) ** 2 <= r * r and y <= b < y + h, colour)


def cone(cx, cz, y, h, r, colour=None):
    _round((cx - r, y, cz - r), (cx + r, y + h - 1, cz + r), lambda a, b, c: y <= b < y + h and (a - cx) ** 2 + (c - cz) ** 2 <= (r * (1 - (b - y) / h) + 0.3) ** 2, colour)


def mirror(width):
    for (x, y, z), c in list(cells.items()):
        if x > (width - 1) / 2:
            cells.pop((x, y, z))
    for (x, y, z), c in list(cells.items()):
        put(round(width) - 1 - x, y, z, c)


def wheels(*rows):
    extra["axles"] += [math.floor(z) for z in rows]


def smooth(*colours):
    extra["smooth"] = [int(c) for c in colours if c is not None]


def main():
    job = json.load(sys.stdin)
    answer = {"ok": True, "said": ""}
    try:
        exec(compile(job["script"], "shape.py", "exec"), {"box": box, "ball": ball, "tube": tube, "cone": cone, "put": put, "mirror": mirror, "wheels": wheels, "smooth": smooth, "math": math, "print": lambda *_: None, "__name__": "shape"})
        answer["cells"] = [[*p, c] for p, c in cells.items()]
        answer |= extra
    except Exception as e:  # somebody else's code: whatever it does wrong goes back to its writer
        line = next((f.lineno for f in reversed(traceback.extract_tb(e.__traceback__)) if f.filename == "shape.py"), None)
        answer = {"ok": False, "error": f"{type(e).__name__}: {e}" + (f" (line {line} of the script)" if line else ""), "said": ""}
    json.dump(answer, sys.stdout)


main()
