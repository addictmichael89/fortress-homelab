"""What Jeebes thinks up by himself: a thought, his own drawing of it, and a small build made after that drawing.

The model that is loaded anyway draws with plain coloured shapes; an image model would need so much memory that the whole box suffers. The drawing
itself becomes the model: every shape is a coloured part of it, thick in the middle and thin at the rim. The same packer and referee as for every
other build lay the bricks, and somebody looks at the result before it may be called an idea.
"""
from __future__ import annotations

import io
import json
import os
import random
import re
import tempfile
import threading
import time
from collections import Counter, deque

import httpx
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage

from backend import paths
from backend.agents import builder, shaper
from backend.api import assets
from backend.canvas.canvas import Pool

MOST = 199                      # bricks
READY, KEPT = 4, 40             # how many wait their turn, and how many he remembers
PAUSE = 420                     # seconds between two thoughts, so that the model is there for everybody else
GOOD = 5.0                      # how surely a stranger must be able to name it, out of ten
SHADES = {"black": "#1b1b1b", "dark grey": "#646464", "light grey": "#a3a3a3", "white": "#f4f4f4", "red": "#c91a09", "orange": "#fe8a18", "yellow": "#f2cd37", "lime": "#bbe90b", "green": "#237841", "teal": "#008f9b",
          "light blue": "#7ec8f0", "blue": "#0055bf", "purple": "#6b3fa0", "pink": "#fc97ac", "brown": "#582a12", "tan": "#e4cd9e"}
PAINT = {"black": 0, "dark grey": 72, "light grey": 71, "white": 15, "red": 4, "orange": 25, "yellow": 14, "lime": 27, "green": 2, "teal": 3, "light blue": 322, "blue": 1, "purple": 85, "pink": 29, "brown": 70, "tan": 19}
KINDS = ("oval", "box", "polygon", "line")
_REAL = "something from memory: one real, well-known thing with an outline everybody knows, and one silly detail"
WAYS = (_REAL, _REAL, _REAL, _REAL, _REAL, "a well-known animal wearing or riding something it should not", "an animal with a job", "a machine nobody asked for", "a tiny building with a secret",
        "a vehicle for somebody who should not drive", "food that got ideas of its own", "something from the sea", "something from outer space", "a monster that is too friendly", "a musical instrument or a gadget that got out of hand", "a plant that is not quite a plant")
MOODS = ("a stunt that is far too big for you", "a pantomime of an everyday chore", "a superhero saving nobody in particular", "a magic trick", "a sports final with only one player", "a robot whose battery runs out", "a spy who is not alone", "a dance that gets out of hand", "a rock concert", "a fight with something invisible",
         "a scientist whose experiment works too well", "a circus act", "an astronaut in weightlessness", "a chase", "an animal impression", "a very dramatic farewell", "training for the Olympics", "a haunted object")
_busy = threading.Lock()
_last = 0.0


def _shelf():
    return paths.DATA / "dreams"


def _all() -> list[dict]:
    out = []
    for f in sorted(_shelf().glob("*.json")):
        try:
            out.append(json.loads(f.read_text()))
        except (OSError, ValueError):
            continue
    return out


def _keep(name: str, data: bytes) -> None:
    _shelf().mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=_shelf(), delete=False) as f:
        f.write(data)
    os.replace(f.name, _shelf() / name)


FORM = {"type": "object", "additionalProperties": False, "required": ["thought", "title", "shapes"], "properties": {
    "thought": {"type": "string", "maxLength": 200}, "title": {"type": "string", "maxLength": 40},
    "shapes": {"type": "array", "minItems": 5, "maxItems": 28, "items": {"type": "object", "additionalProperties": False, "required": ["kind", "color", "at"], "properties": {
        "kind": {"type": "string", "enum": list(KINDS)}, "color": {"type": "string", "enum": list(SHADES)}, "at": {"type": "array", "minItems": 4, "maxItems": 16, "items": {"type": "integer", "minimum": 0, "maximum": 100}}}}}}}


def think(way: str, spark: str, before: list[str]) -> dict:
    """The first picture that comes into his head, as a title and coloured shapes."""
    ask = (f"You are a LEGO minifigure with far too much imagination. Take the very first picture that pops into your head and draw it. This time it is {way}. "
           + (f"A word that floats by, to use or to ignore: {spark}. " if spark else "")
           + "It is ONE thing that can stand on a table as a small LEGO model: a clear outline, few big parts, three or four strong colours, and the two or three marks a child would draw to make it that thing. No scene, no text, no people you know from real life.\n"
           "Draw it from the front or the side with 8 to 24 flat shapes on a sheet of 100 by 100, where 0,0 is the top left and it stands on y=95. Later shapes lie over earlier ones, so start with the big ones and end with eyes, windows and stripes. Fill the sheet.\n"
           "oval and box: at = [left, top, right, bottom]. polygon: at = [x,y, x,y, x,y, ...], three to eight corners. line: at = [x,y, x,y], a thick stroke.\n"
           "`thought` is what you think in one short sentence, `title` names the thing in two to five plain words, so that a stranger knows what to look for: plain names such as pirate duck or snail with a rocket, no made-up characters.\n"
           + ("You already did these, so think of something else altogether: " + "; ".join(before) if before else ""))
    r = httpx.post(builder.LLM, timeout=120, json={"model": builder.MODEL, "max_tokens": 1800, "temperature": 1.0, "chat_template_kwargs": {"enable_thinking": False}, "messages": [{"role": "user", "content": ask}],
                                                   "response_format": {"type": "json_schema", "json_schema": {"name": "drawing", "strict": True, "schema": FORM}}})
    r.raise_for_status()
    return json.loads(r.json()["choices"][0]["message"]["content"])


def draw(shapes: list[dict], size: int = 384) -> bytes:
    """His drawing as a picture. Shapes that make no sense are left out."""
    big = size * 2
    im = Image.new("RGB", (big, big), "#fffdf5")
    d, k, edge, n = ImageDraw.Draw(im), big / 100, max(2, big // 160), 0
    for s in shapes:
        p, ink = [v * k for v in s["at"]], SHADES.get(s["color"])
        if ink is None or s["kind"] not in KINDS:
            continue
        if s["kind"] in ("oval", "box"):
            x, y, r, b = min(p[0], p[2]), min(p[1], p[3]), max(p[0], p[2]), max(p[1], p[3])
            if r - x < 2 or b - y < 2:
                continue
            (d.ellipse if s["kind"] == "oval" else d.rectangle)((x, y, r, b), fill=ink, outline="#26221d", width=edge)
        else:
            dots = list(zip(p[::2], p[1::2]))
            if s["kind"] == "line":
                d.line(dots[:2], fill=ink, width=edge * 5)
            elif len(dots) >= 3:
                d.polygon(dots, fill=ink, outline="#26221d", width=edge)
            else:
                continue
        n += 1
    if n < 4:
        raise builder.NoAnswer("There is hardly anything on the drawing.")
    out = io.BytesIO()
    im.resize((size, size), Image.LANCZOS).save(out, "WEBP", quality=85)
    return out.getvalue()


def sculpt(shapes: list[dict], wide: int = 15) -> dict[tuple[int, int, int], int]:
    """The drawing as blocks: x to the right, y up, the front at the smallest z. What was drawn last lies on the outside, small things like eyes
    stay at least one block, and everything stands on its own feet or on a plate."""
    fine = 8                                                                 # pixels in a block, both ways; a brick is a fifth higher than a stud is wide
    boxes = [s["at"] for s in shapes if s["kind"] in KINDS and s["color"] in PAINT]
    if len(boxes) < 4:
        raise builder.NoAnswer("There is hardly anything on the drawing.")
    left, right = max(0, min(min(b[::2]) for b in boxes)), min(100, max(max(b[::2]) for b in boxes))
    top, low = max(0, min(min(b[1::2]) for b in boxes)), min(100, max(max(b[1::2]) for b in boxes))
    unit = max((right - left) / wide, (low - top) / (wide * 0.95), 1.0)
    w, h = max(1, round((right - left) / unit)), max(1, round((low - top) / unit / 1.2))
    size, face, order = (w * fine, h * fine), np.full((h, w), -1, int), np.zeros((h, w), int)
    for n, s in enumerate(shapes, 1):
        if s["kind"] not in KINDS or s["color"] not in PAINT:
            continue
        p = [(v - top) / unit / 1.2 * fine if k % 2 else (v - left) / unit * fine for k, v in enumerate(s["at"])]
        im = Image.new("L", size)
        d, dots = ImageDraw.Draw(im), list(zip(p[::2], p[1::2]))
        if s["kind"] in ("oval", "box"):
            at = (min(p[0], p[2]), min(p[1], p[3]), max(p[0], p[2]), max(p[1], p[3]))
            (d.ellipse if s["kind"] == "oval" else d.rectangle)(at, fill=255)
        elif s["kind"] == "line":
            d.line(dots[:2], fill=255, width=fine)
        elif len(dots) >= 3:
            d.polygon(dots, fill=255)
        full = np.asarray(im, float).reshape(h, fine, w, fine).mean((1, 3)) / 255
        on = full >= 0.45
        if not on.any() and full.any():                                      # an eye or a button
            on = full == full.max()
            on &= np.cumsum(on).reshape(on.shape) == 1
        if on.sum() == 1 and order[on][0] and (order == order[on][0]).sum() == 1:       # a pupil would swallow the whole eye
            continue
        face[on], order[on] = PAINT[s["color"]], n
    lab, many = ndimage.label(face >= 0, np.ones((3, 3)))
    if many > 1:                                                             # what floats beside it was not meant to be part of it
        n = np.bincount(lab.ravel())
        n[0] = 0
        face[lab != n.argmax()] = -1
    solid = face >= 0
    if solid.sum() < 14:
        raise builder.NoAnswer("There is hardly anything left of the drawing in blocks.")
    # The body colour is what is drawn biggest there; what lies on top of it is only skin.
    inch = ndimage.distance_transform_edt(np.pad(solid, 1))[1:-1, 1:-1]
    half = np.where(solid, np.clip(np.round(inch * 0.75), 1, 3), 0).astype(int)
    bulk = np.bincount(face[solid]).argmax()
    cells = {}
    for y, x in zip(*np.nonzero(solid)):
        for z in range(-half[y, x], half[y, x]):
            cells[int(x), int(h - 1 - y), int(z)] = int(face[y, x] if z < 1 - half[y, x] or half[y, x] == 1 else _under(face, order, y, x, bulk))
    rows = sorted({y for _, y, _ in cells})
    foot = [(x, z) for x, y, z in cells if y == rows[0]]
    if max(x for x, _ in foot) - min(x for x, _ in foot) + 1 < w * 0.45 or len({z for _, z in foot}) < 3:       # a small plinth, so that it stands
        mid = round(sum(x for x, _ in foot) / len(foot))
        a, b = min(min(x for x, _ in foot), mid - max(2, round(w * 0.25))), max(max(x for x, _ in foot), mid + max(2, round(w * 0.25)))
        cells |= {(x, rows[0] - 1, z): 72 for x in range(a, b + 1) for z in range(-2, 2)}
    return cells


def _under(face, order, y: int, x: int, bulk: int) -> int:
    """The colour behind the skin: that of the shape it was drawn on."""
    near = [(int(order[b, a]), int(face[b, a])) for b in range(max(0, y - 2), y + 3) for a in range(max(0, x - 2), x + 3) if b < face.shape[0] and a < face.shape[1] and face[b, a] >= 0]
    counts = np.bincount([c for _, c in near])
    return int(counts.argmax()) if counts.max() >= 4 else bulk


def dream(con, sheet_of, tell=lambda *a: None) -> dict | None:
    """One whole thought: drawn, built, checked. None when it did not come out well enough to show."""
    old = _all()
    titles = [r[0] for r in con.execute("SELECT title FROM kits WHERE pieces BETWEEN 20 AND 400 ORDER BY random() LIMIT 1")]
    got = think(random.choice(WAYS), titles[0][:60] if titles and random.random() < 0.6 else "", [d["title"] for d in old[-14:]])
    title = " ".join(re.sub(r"[^\w' -]", " ", got["title"]).split())[:40]
    if not title or title.lower() in {d["title"].lower() for d in old}:
        return None
    picture = draw(got["shapes"])
    look = shaper.colours(con)
    bricks = None
    for wide in (15, 12, 10):
        for round_ in (True, False):                                         # slopes at the rim in the main colour, or square edges
            try:
                cells = sculpt(got["shapes"], wide)
                bricks = shaper.assemble(cells, Pool([]), look, "any", (), (Counter(cells.values()).most_common(1)[0][0],) if round_ else None)[0]
            except (builder.NoAnswer, shaper.Unbuildable) as e:
                tell("plan", str(e))
                continue
            break
        if bricks and len(bricks) <= MOST:
            break
    if not bricks:
        return None
    tell("referee", f"It stands: {len(bricks)} bricks")
    if not 12 <= len(bricks) <= MOST:
        return None
    sheet = sheet_of(builder._bricks(bricks), {})
    seen = builder.critic(f"A small LEGO model of: {title}", sheet, "A brick sculpture after a simple drawing", {"max_stress": 0.0}, tell)      # by somebody who does not know the drawing
    if not seen or seen["score"] < GOOD:
        return None
    assets.bake({b.ldraw_id for b in bricks}, 1)
    key = f"{int(time.time()):x}"
    thing = {"key": key, "title": title, "thought": got["thought"][:200], "score": seen["score"], "told": 0, "bricks": [{"ldraw": b.ldraw_id, "color": b.color_id, "m": b.twelve()} for b in bricks]}
    _keep(f"{key}.webp", picture)
    _keep(f"{key}.json", json.dumps(thing).encode())
    for d in _all()[:-KEPT]:
        for end in ("webp", "json"):
            (_shelf() / f"{d['key']}.{end}").unlink(missing_ok=True)
    return thing


def take() -> dict | None:
    """The next idea he had. When there is no new one he sometimes builds an old one again, from memory."""
    all_ = _all()
    fresh = [d for d in all_ if not d["told"]]
    if not fresh and (not all_ or random.random() < 0.7):
        return None
    d = random.choice(fresh or sorted(all_, key=lambda d: d["told"])[: max(1, len(all_) // 2)])
    _keep(f"{d['key']}.json", json.dumps({**d, "told": d["told"] + 1}).encode())
    return d


def picture(key: str) -> bytes | None:
    f = _shelf() / f"{key}.webp"
    return f.read_bytes() if re.fullmatch(r"[0-9a-f]{6,12}", key) and f.exists() else None


def muse(connect, sheet_of) -> bool:
    """Lets his mind wander in the background, one thought at a time and never often. Only runs because somebody has him on the screen."""
    global _last
    if time.monotonic() - _last < PAUSE or sum(not d["told"] for d in _all()) >= READY or not _busy.acquire(blocking=False):
        return False
    _last = time.monotonic()

    def run():
        try:
            with connect() as con:
                dream(con, sheet_of)
        except (httpx.HTTPError, OSError, ValueError, KeyError) as e:
            print("Jeebes lost his thought:", repr(e)[:200], flush=True)
        finally:
            _busy.release()
    threading.Thread(target=run, daemon=True).start()
    return True


# ---------------------------------------------------------------- what his body does when nobody tells it what to do
MOVES = ("pose", "hop", "spin", "walk", "flip", "slide", "puff", "face", "wait", "grab", "throw", "juggle", "ride", "portal")
MOUTHS = {"smile", "grin", "wow", "flat", "smirk", "frown", "o"}
_whims: deque[str] = deque(maxlen=12)
NUMBERS = {"armR": (-1, 3), "armL": (-1, 3), "legR": (-1.4, 1.5), "legL": (-1.4, 1.5), "lean": (-0.5, 0.7), "roll": (-1.4, 1.4), "head": (-1.2, 1.2), "secs": (0.12, 1.2), "to": (-1, 1), "high": (8, 90), "times": (1, 6)}
# Things he can have in his hands or on the table, all real parts. Numbers for the model, as phrases get picked by their first letters.
THINGS = {"skateboard": "42511c01", "surfboard": "90397", "bicycle frame": "36934", "small wheel": "6014b", "steering wheel": "3829c01", "brick": "3001", "small brick": "3005", "slope": "3039", "plate": "3022", "round stud": "6141", "arch": "3659", "window": "3957"}
RIDES = ("skate", "surf", "bike", "car")


def whim() -> dict:
    """A little act nobody wrote: the model makes it up as a list of moves, and every number is brought back to what plastic can do."""
    step = {"type": "object", "additionalProperties": False, "required": ["do"], "properties": {"do": {"type": "string", "enum": list(MOVES)}, "thing": {"type": "integer", "minimum": 1, "maximum": len(THINGS)}, "ride": {"type": "integer", "minimum": 1, "maximum": len(RIDES)},
            "color": {"type": "string", "enum": list(SHADES)}, "mouth": {"type": "string", "enum": sorted(MOUTHS)}, **{k: {"type": "number"} for k in NUMBERS}}}
    form = {"type": "object", "additionalProperties": False, "required": ["title", "steps"], "properties": {"title": {"type": "string", "maxLength": 200}, "steps": {"type": "array", "minItems": 6, "maxItems": 16, "items": step}}}
    mood = random.choice(MOODS)
    ask = (f"You are a LEGO minifigure alone on a big table, and you do whatever comes into your head. This time: {mood}. Make up one little act of 8 to 14 moves with a beginning, a build-up and an ending that goes right or gloriously wrong. Play it with your whole body. Give a move only the numbers it needs.\n"
           "Moves: pose (armR armL legR legL lean roll head: angles in radians, 0 hangs down or stands straight, arms 1.5 point forward and 3 straight up; secs), hop (high), spin (times), flip (high: a somersault; times: 1 to 3), walk (to: -1 far left to 1 far right), slide (to), "
           "face (mouth), puff (color: a burst of studs), wait (secs), grab (thing, color: it flies into your hands), throw (lets go of it), juggle (thing, color, times: how many), ride (ride: jump on it and off you go), portal (in at one spot, out at another).\n"
           "Things: " + ", ".join(f"{n} = {w}" for n, w in enumerate(THINGS, 1)) + ". Rides: " + ", ".join(f"{n} = {w}" for n, w in enumerate(RIDES, 1)) + ".\n"
           "`title` says what you are up to in at most 12 plain words.\n" + ("You did these already, so do something altogether different: " + "; ".join(_whims) if _whims else ""))
    r = httpx.post(builder.LLM, timeout=90, json={"model": builder.MODEL, "max_tokens": 1000, "temperature": 1.0, "chat_template_kwargs": {"enable_thinking": False}, "messages": [{"role": "user", "content": ask}],
                                                  "response_format": {"type": "json_schema", "json_schema": {"name": "act", "strict": True, "schema": form}}})
    r.raise_for_status()
    got = json.loads(r.json()["choices"][0]["message"]["content"])
    title = " ".join(re.sub(r"[^\x20-\x7e]", " ", got["title"]).split()[:18])
    _whims.append(title)
    return {"title": title, "steps": tamed(got["steps"])}


def tamed(steps: list[dict]) -> list[dict]:
    """The act in moves and numbers he can really do. At most one ride and two portals, so that it stays one act."""
    from backend.agents.jeebes import CLOTH
    parts, left, out = list(THINGS.values()), {"ride": 1, "portal": 2}, []
    for s in steps[:30]:
        if s.get("do") not in MOVES or left.get(s["do"], 1) < 1:
            continue
        if s["do"] in left:
            left[s["do"]] -= 1
        one = {"do": s["do"], "color": CLOTH.get(s.get("color"), 14), "mouth": s["mouth"] if s.get("mouth") in MOUTHS else "grin"}
        one["thing"] = parts[min(len(parts), max(1, int(s.get("thing") or 6))) - 1]
        one["ride"] = RIDES[min(len(RIDES), max(1, int(s.get("ride") or 1))) - 1]
        for k, (low, high) in NUMBERS.items():
            if isinstance(s.get(k), (int, float)) and s[k] == s[k]:
                one[k] = round(min(high, max(low, float(s[k]))), 3)
        out.append(one)
    return out
