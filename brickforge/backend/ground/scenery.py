"""Scenery from a sentence. The local model answers in a small drawing language, one thing per line; this file paints it, so every edge is clean and every colour is a real one."""
from __future__ import annotations

import random
import re

import numpy as np

from backend.agents import builder
from backend.canvas.canvas import Refused
from backend.ground import base

# name -> main colour, a second colour strewn through it, how much of it, laid with tiles
STUFF = {"grass": ("Bright Green", "Green", 0.10, False), "meadow": ("Green", "Bright Green", 0.22, False), "sand": ("Tan", "Dark Tan", 0.05, False), "dirt": ("Reddish Brown", "Dark Tan", 0.08, False),
         "stone": ("Light Bluish Gray", "Dark Bluish Gray", 0.10, False), "snow": ("White", "Light Bluish Gray", 0.04, False), "ice": ("Light Aqua", "White", 0.10, True), "water": ("Dark Azure", None, 0, True),
         "deep_water": ("Blue", None, 0, True), "shallow": ("Medium Azure", None, 0, True), "lava": ("Orange", "Bright Light Orange", 0.15, True), "asphalt": ("Dark Bluish Gray", None, 0, True),
         "pavement": ("Light Bluish Gray", None, 0, True), "wood": ("Medium Nougat", "Reddish Brown", 0.10, True), "gravel": ("Dark Tan", "Tan", 0.15, False), "frozen_lake": ("Light Aqua", "White", 0.06, True), "swamp": ("Olive Green", "Dark Green", 0.15, False)}

SAY = """You lay out the ground of a LEGO diorama, seen straight from above, on a grid of studs. Answer ONLY with lines of this language, painted in order (later lines cover earlier ones):
fill STUFF                      the whole base
patch STUFF x y w h             a rectangle, x y is its top left corner
oval STUFF cx cy rx ry          an ellipse, rx and ry are half its width and height
shape STUFF x1 y1 x2 y2 x3 y3 …  a filled polygon with straight edges
frame STUFF width x y w h       only the outline of a rectangle (field markings, walls)
circle STUFF width cx cy rx ry  only the outline of an ellipse
line STUFF width x1 y1 x2 y2 …  a line with round corners
river width x1 y1 x2 y2 …       water with shallow banks
pond cx cy rx ry                water with a sandy shore
road width x1 y1 x2 y2 …        asphalt with white dashes; use width 6 or more
track width cx cy rx ry         a race track: an oval loop of road
moat width x y w h              a ring of water round the rectangle x y w h; width 4 or 5
path width x1 y1 x2 y2 …        a footpath; width 2 or 3. Also: path STUFF width x1 y1 …
dots STUFF x1 y1 x2 y2 …        single studs
crossing x y w h                a zebra crossing
tree x y | pine x y | small_pine x y | bush x y | rock x y        one of them (tree and pine cover 4 by 4 studs, small_pine and bush 2 by 2)
flower COLOUR x y
scatter THING count x y w h     that many trees, flowers, rocks… spread over a rectangle
STUFF is one of: {stuff}, or a LEGO colour: {colors}.
x runs from 0 at the left to {right}, y from 0 at the far edge to {bottom} at the front. 
If a model already stands on the base, never draw it: only the ground goes there, and plants stay clear of it.
Keep it simple and bold like a children's playset: few big clean shapes that are easy to recognise, 6 to 20 lines. Draw only what is asked for: no road, water or path that nobody mentioned. Roads, paths and rivers run on to the edge of the base. When a picture or a symbol is asked for, make it large, in the middle, with oval, shape and patch in flat LEGO colours, no plants."""


SHOWN = [("The base is 32 wide and 32 deep.\nWanted: a park with a duck pond and a path", """fill grass
pond 22 10 7 5
path 3 0 24 10 22 16 27 31 25
tree 3 3
tree 9 8
bush 3 15
bush 27 19
scatter flower 8 2 27 16 5
rock 13 12
rock 28 14"""),
         ("The base is 48 wide and 40 deep.\nThe model already stands on x 20 y 14, 8 wide, 12 deep.\nWanted: a street with a pavement and trees", """fill grass
patch pavement 0 11 48 18
road 12 0 20 47 20
crossing 36 14 4 12
tree 4 2
tree 20 2
tree 38 3
bush 12 33
scatter flower 10 2 31 44 7"""),
         ("The base is 48 wide and 40 deep.\nThe model already stands on x 16 y 12, 16 wide, 12 deep.\nWanted: a castle with a moat, a wooden bridge and a path to the gate", """fill meadow
moat 5 13 9 22 18
path wood 4 24 26 24 33
path sand 4 24 33 24 39
pine 2 2
pine 42 3
tree 3 31
tree 41 30
scatter rock 6 32 34 14 5"""),
         ("The base is 48 wide and 32 deep.\nWanted: a basketball court", """fill Medium_Nougat
frame White 1 2 2 44 28
line White 1 24 2 24 29
circle White 1 24 16 5 5
frame White 1 2 11 9 10
frame White 1 37 11 9 10"""),
         ("The base is 32 wide and 32 deep.\nWanted: a red heart on white", """fill White
oval Red 10.5 11 6.5 6.5
oval Red 21.5 11 6.5 6.5
shape Red 4.6 13.5 27.4 13.5 16 28"""),
         ("The base is 32 wide and 32 deep.\nWanted: a smiley", """fill Medium_Azure
oval Black 16 16 14 14
oval Yellow 16 16 13 13
oval Black 11 12 2 3
oval Black 21 12 2 3
oval Black 16 19 8 6
patch Yellow 7 12 18 6
oval Black 11 12 2 3
oval Black 21 12 2 3""")]


def words(con) -> tuple[str, str]:
    return ", ".join(STUFF), ", ".join(n.replace(" ", "_") for n in base.colors(con))


def draw(con, wish: str, w: int, d: int, taken: tuple[int, int, int, int] | None, now: str | None = None) -> tuple[dict, str]:
    """(ground, the lines it was painted from). `taken` is the rectangle the build stands on."""
    stuff, names = words(con)
    ask = f"The base is {w} wide and {d} deep.\n"
    if taken:
        ask += f"The model already stands on x {taken[0]} y {taken[1]}, {taken[2]} wide, {taken[3]} deep.\n"
    if now:
        ask += f"This is the ground now:\n{now}\nChange it as asked and answer with all its lines.\n"
    ask += f"Wanted: {wish}"
    say = [{"role": "system", "content": SAY.format(stuff=stuff, colors=names, right=w - 1, bottom=d - 1)},
           *({"role": who, "content": text} for pair in SHOWN for who, text in zip(("user", "assistant"), pair)), {"role": "user", "content": ask}]
    for heat in (0.4, 0.8):
        text = builder.ask(say, 520, heat)
        lines = [s for s in (re.sub(r"^[\s`*\-\d.]*(?=[a-z])", "", x).strip() for x in text.splitlines()) if s][:32]
        g, used = paint(con, lines, w, d)
        if len(used) >= 2 or (used and len(set(g["cells"])) > 1):
            return g, "\n".join(used)
    raise Refused("the model gave no drawing this time; try other words")


def paint(con, lines: list[str], w: int, d: int) -> tuple[dict, list[str]]:
    names = base.colors(con)
    ink, smooth = np.full((d, w), names["Bright Green"]), np.zeros((d, w), bool)
    zz, xx = np.mgrid[0:d, 0:w] + 0.5
    dice, props, used = random.Random("\n".join(lines)), [], []

    def lay(stuff: str, where):
        if stuff in STUFF:
            main, second, share, tiled = STUFF[stuff]
        else:
            main, second, share, tiled = next((n for n in names if n.lower() == stuff.replace("_", " ").lower()), None), None, 0, False
            if main is None:
                raise ValueError(stuff)
        ink[where], smooth[where] = names[main], tiled
        if second:                                       # strewn in little groups, the way a child would mix two greens
            for _ in range(int(where.sum() * share / 3)):
                k = dice.randrange(w * d)
                z, x = divmod(k, w)
                for a, b in ((0, 0), dice.choice([(0, 1), (1, 0)]), (1, 1)):
                    if z + a < d and x + b < w and where[z + a, x + b]:
                        ink[z + a, x + b] = names[second]

    oval = lambda cx, cy, rx, ry: ((xx - cx) / max(rx, 0.5)) ** 2 + ((zz - cy) / max(ry, 0.5)) ** 2 <= 1  # noqa: E731
    box = lambda x, y, a, b: (xx > x) & (xx < x + a) & (zz > y) & (zz < y + b)  # noqa: E731

    def along(pts):
        """Distance of every cell to a line, and how far along the line it is."""
        far, run, gone = np.full((d, w), 1e9), np.zeros((d, w)), 0.0
        for (ax, ay), (bx, by) in zip(pts, pts[1:]):
            dx, dy = bx - ax, by - ay
            n = max(np.hypot(dx, dy), 1e-6)
            t = np.clip(((xx - ax) * dx + (zz - ay) * dy) / n ** 2, 0, 1)
            m = np.hypot(xx - ax - t * dx, zz - ay - t * dy)
            run = np.where(m < far, gone + t * n, run)
            far = np.minimum(far, m)
            gone += n
        return far, run

    def reach(pts, always=False):
        """A road that stops just short of the edge runs on over it, and its corners are rounded."""
        pts = [np.array(p, float) for p in pts]
        for end, before in ((0, 1), (-1, -2)):
            p, way = pts[end], pts[end] - pts[before]
            if min(p[0], p[1], w - p[0], d - p[1]) <= 2 and np.hypot(*way) > 0 or always and np.hypot(*way) > 0:
                pts[end] = p + way / np.hypot(*way) * (w + d if always else 8)
        for _ in range(2 if len(pts) > 2 else 0):
            pts = [pts[0], *(q for a, b in zip(pts, pts[1:]) for q in (a * 0.75 + b * 0.25, a * 0.25 + b * 0.75)), pts[-1]]
        return [tuple(p) for p in pts]

    for line in lines:
        word, *rest = line.replace(",", " ").replace("(", " ").replace(")", " ").split()
        word = word.lower().rstrip(":")
        try:
            stuff = rest[0].lower() if rest and not re.fullmatch(r"-?\d+(\.\d+)?", rest[0]) else None
            v = [float(x) for x in rest[1 if stuff else 0:]]
            if word == "frame" and len(v) == 5 and v[0] > 8 >= v[4]:
                v = [v[4], *v[:4]]                       # the width came last
            if word in ("road", "river", "path", "line") and len(v) >= 4 and len(v) % 2 == 0:
                v = [{"road": 8.0, "river": 6.0, "path": 3.0, "line": 1.0}[word], *v]          # only points, no width
            most = {"road": 14, "track": 14, "river": 16, "path": 6, "line": 8, "moat": 8}.get(word)
            if most and v and v[0] > most:
                v = [v[-1], *v[:-1]] if len(v) % 2 and v[-1] <= most else [{"road": 8.0, "track": 8.0, "river": 6.0, "path": 3.0, "line": 1.0, "moat": 5.0}[word], *v[1:]]
            pairs = lambda k: list(zip(v[k::2], v[k + 1::2]))  # noqa: E731
            if word == "fill":
                lay(stuff, np.ones((d, w), bool))
            elif word == "patch":
                lay(stuff, box(*v[:4]))
            elif word == "oval":
                lay(stuff, oval(*v[:4]))
            elif word == "shape" and len(v) >= 6:
                p, inside = pairs(0), np.zeros((d, w), bool)
                for (ax, ay), (bx, by) in zip(p, p[1:] + p[:1]):
                    with np.errstate(divide="ignore", invalid="ignore"):
                        inside ^= ((ay > zz) != (by > zz)) & (xx < (bx - ax) * (zz - ay) / (by - ay) + ax)
                lay(stuff, inside)
            elif word == "frame":
                n, x, y, a, b = v[:5]
                lay(stuff, box(x, y, a, b) & ~box(x + n, y + n, a - 2 * n, b - 2 * n))
            elif word == "circle":
                n, cx, cy, rx, ry = v[:5]
                lay(stuff, oval(cx, cy, rx, ry) & ~oval(cx, cy, rx - n, ry - n))
            elif word == "line":
                lay(stuff, along(reach(pairs(1)))[0] <= v[0] / 2)
            elif word == "path":
                lay(stuff if stuff in STUFF else "pavement", along(reach(pairs(1)))[0] <= max(v[0], 2) / 2)
            elif word == "river":
                far, _ = along(reach(pairs(1), True))          # a river comes from somewhere and goes somewhere
                half = max(v[0], 3) / 2
                lay("shallow", far <= half)
                lay("water", far <= half - 1)
            elif word == "pond":
                cx, cy, rx, ry = v[:4]
                lay("sand", oval(cx, cy, rx + 1, ry + 1))
                lay("shallow", oval(cx, cy, rx, ry))
                lay("water", oval(cx, cy, rx - 1.2, ry - 1.2) if min(rx, ry) > 2 else np.zeros((d, w), bool))
            elif word == "road":
                far, run = along(reach(pairs(1)))
                half = max(v[0], 4) / 2
                lay("asphalt", far <= half)
                mid = (far <= 0.72) & (run % 7 < 3.6)
                ink[mid] = names["White"]
            elif word == "track":
                cx, cy, rx, ry = v[1:5]
                turn = np.linspace(0, 2 * np.pi, 73)
                far, run = along(list(zip(cx + rx * np.cos(turn), cy + ry * np.sin(turn))))
                lay("asphalt", far <= max(v[0], 4) / 2)
                ink[(far <= 0.72) & (run % 7 < 3.6)] = names["White"]
            elif word == "moat":
                n, x, y, a, b = max(v[0], 3), *v[1:5]
                out = np.hypot(np.maximum(np.maximum(x - xx, xx - x - a), 0), np.maximum(np.maximum(y - zz, zz - y - b), 0))
                lay("shallow", (out > 0) & (out <= n))
                lay("water", (out > 1) & (out <= n - 1))
            elif word == "crossing":
                x, y, a, b = v[0], v[1], min(v[2], 16), min(v[3], 16)
                lay("asphalt", box(x, y, a, b))
                ink[box(x, y, a, b) & ((xx if a > b else zz) // 2 % 2 == 0)] = names["White"]
            elif word == "dots":
                where = np.zeros((d, w), bool)
                for x, y in pairs(0):
                    if 0 <= x < w and 0 <= y < d:
                        where[int(y), int(x)] = True
                lay(stuff, where)
            elif word in base.PROPS or word == "scatter":
                kind = (word if word != "scatter" else re.sub(r"(?<=[a-z])s$|(?<=sh)es$", "", stuff or "")).replace("bushe", "bush")
                n = base.PROPS[kind][1]
                tint = names.get(stuff.replace("_", " ").title()) if stuff and word != "scatter" else None
                if word == "scatter":
                    count, x, y, a, b = v[:5]
                    a, b = min(a, w), min(b, d)
                    x, y = min(max(x, 0), w - a), min(max(y, 0), d - b)
                    spots = [(x + dice.random() * max(a - n, 0), y + dice.random() * max(b - n, 0)) for _ in range(min(int(count), 80) * 4)]
                else:
                    count, spots = 1, [(v[0], v[1])]
                for x, y in spots:
                    x, y = int(min(max(x, 0), w - n)), int(min(max(y, 0), d - n))
                    wet = smooth[y:y + n, x:x + n].any()             # nothing grows on roads or water
                    if count > 0 and not wet and not any(x < p["x"] + base.PROPS[p["kind"]][1] and p["x"] < x + n and y < p["z"] + base.PROPS[p["kind"]][1] and p["z"] < y + n for p in props):
                        props.append({"kind": kind, "x": x, "z": y, "color": tint})
                        count -= 1
            else:
                continue
            used.append(line)
        except (ValueError, IndexError, KeyError, TypeError, AttributeError):
            continue                                     # a line that makes no sense is left out
    return {"w": w, "d": d, "cells": ink.ravel().astype(int).tolist(), "smooth": smooth.ravel().astype(int).tolist(), "props": props}, used
