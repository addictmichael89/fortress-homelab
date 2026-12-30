"""Reads a building book: which bricks each step asks for, and the picture of how it should look afterwards.

LEGO's PDFs keep their text, so step numbers and counts ("2x") are exact. The parts list at the back shows a small picture beside each element
number, and an element number is one part in one colour. A step's picture is therefore matched to the parts list, never guessed from words."""
from __future__ import annotations

import csv
import gzip
import io
import json
import os
import re
import subprocess
import tempfile
from collections import Counter
from dataclasses import dataclass, field
from functools import lru_cache

import numpy as np
from PIL import Image
from scipy import ndimage

from backend import paths
from backend.ledger import books

DPI = 200
S = DPI / 72
WORD = re.compile(r'<word xMin="([\d.]+)" yMin="([\d.]+)" xMax="([\d.]+)" yMax="([\d.]+)">([^<]*)</word>')


@dataclass
class Word:
    x0: float
    y0: float
    x1: float
    y1: float
    text: str


@dataclass
class Kind:
    """One line of the parts list."""
    element: str
    part_id: str
    color_id: int
    count: int
    picture: np.ndarray


@dataclass
class Ask:
    """Bricks a step asks for. `sure` is how clearly the picture matched: its score minus the next best one's."""
    count: int
    picture: np.ndarray
    kind: Kind | None = None
    sure: float = 0.0
    others: list[tuple[float, Kind]] = field(default_factory=list)      # the next best ones with their scores, best first


@dataclass
class Step:
    number: int
    page: int
    box: tuple[int, int, int, int]          # where on the page, at DPI, the finished step is drawn
    asks: list[Ask]


@lru_cache(maxsize=32)
def _words(file: str) -> list[list[Word]]:
    text = subprocess.run(["pdftotext", "-bbox", file, "-"], capture_output=True, text=True, timeout=120).stdout
    return [[Word(*(float(v) for v in m[:4]), m[4]) for m in WORD.findall(p)] for p in text.split("<page ")[1:]]


@lru_cache(maxsize=64)
def sheet(file: str, page: int, white: bool = True) -> np.ndarray:
    """A page at DPI. Newer books are printed on grey; with `white` that paper becomes white, as the drawings are compared on white."""
    raw = subprocess.run(["pdftoppm", "-r", str(DPI), "-f", str(page), "-l", str(page), "-singlefile", "-png", file], capture_output=True, check=True, timeout=60).stdout
    p = np.array(Image.open(io.BytesIO(raw)).convert("RGB"))
    seen, n = np.unique(p[::4, ::4].reshape(-1, 3), axis=0, return_counts=True)
    paper = seen[n.argmax()].astype(int)
    if white and 200 < paper.min() < 250:
        p[np.abs(p.astype(int) - paper).max(-1) < 7] = 255
    return p


@lru_cache(maxsize=1)
def _elements() -> dict[str, tuple[str, int]]:
    with gzip.open(paths.REBRICKABLE / "elements.csv.gz", "rt", encoding="utf-8", newline="") as f:
        return {r["element_id"]: (r["part_num"], int(r["color_id"])) for r in csv.DictReader(f)}


def _above(ink: np.ndarray, w: Word, left: float, right: float, top: float) -> tuple[int, int, int, int] | None:
    """The drawing that stands right above a count, as a box on the page."""
    x0, x1, y0, y1 = max(0, int(left * S)), int(right * S), max(0, int(top * S)), int(w.y0 * S + 3)
    part = ink[y0:y1, x0:x1]
    if not part.size or not part.any():
        return None
    lab, _ = ndimage.label(ndimage.binary_dilation(part, iterations=2))
    here, best = int(w.x0 * S) - x0, None
    for o in ndimage.find_objects(lab):
        h, wide = o[0].stop - o[0].start, o[1].stop - o[1].start
        if h < 7 or wide < 7:
            continue
        gap = (part.shape[0] - o[0].stop) + max(o[1].start - here, here - o[1].stop, 0) * 1.5
        if best is None or gap < best[0]:
            best = gap, o
    if best is None:
        return None
    o = best[1]
    return x0 + o[1].start, y0 + o[0].start, x0 + o[1].stop, y0 + o[0].stop


def files(set_num: str) -> list[str]:
    return [str(books.SHELF / set_num / f"{b['id']}.pdf") for b in books.shelf(set_num) if not b["bonus"]]


@lru_cache(maxsize=16)
def legend(set_num: str) -> list[Kind]:
    """The parts list at the back of the books, with a picture for every element number."""
    out: dict[str, Kind] = {}
    for file in files(set_num):
        for n, words in enumerate(_words(file), 1):
            numbers = [w for w in words if re.fullmatch(r"\d{6,7}", w.text) and w.text in _elements()]
            if len(numbers) < 5:
                continue
            page = sheet(file, n, False)
            ink = np.abs(page.astype(int) - np.median(page.reshape(-1, 3), 0)).max(-1) > 14
            counts = [w for w in words if re.fullmatch(r"\d+x", w.text)]
            for w in numbers:
                c = min((c for c in counts if abs(c.x0 - w.x0) < 3 and -2 < w.y0 - c.y1 < 6), key=lambda c: w.y0 - c.y0, default=None)
                if c is None:
                    continue
                top = max((o.y1 for o in words if o.y1 <= c.y0 + 1 and o.x0 < c.x0 + 20 and o.x1 > c.x0 - 1), default=0)
                right = min((o.x0 for o in counts if o.x0 > c.x1 + 8 and abs(o.y0 - c.y0) < 60), default=c.x0 + 90)
                b = _above(ink, c, c.x0 - 4, max(right, c.x0 + 30), top)
                if b:
                    part, color = _elements()[w.text]
                    out[w.text] = Kind(w.text, part, color, int(c.text[:-1]), page[b[1]:b[3], b[0]:b[2]])
    return list(out.values())


def _shape(p: np.ndarray, back) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """A picture on white at a fixed size, plus its middle colour and its size in pixels."""
    mask = np.abs(p.astype(int) - back).max(-1) > 22
    ys, xs = np.nonzero(mask)
    if len(ys) < 12:
        return np.zeros((40, 40), np.float32), np.zeros(3), np.array([1.0, 1.0])
    q = p.copy()
    q[~mask] = 255
    q = q[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    m = mask[ys.min():ys.max() + 1, xs.min():xs.max() + 1]
    small = np.asarray(Image.fromarray(q).convert("L").resize((40, 40), Image.BILINEAR), np.float32)
    return (small - small.mean()) / (small.std() + 1e-3), np.median(q[m], 0), np.array(q.shape[1::-1], float)


def _back(p):
    edge = np.concatenate([p[0], p[-1], p[:, 0], p[:, -1]])
    values, n = np.unique(edge, axis=0, return_counts=True)
    return values[n.argmax()].astype(int)


def _match(ask: Ask, known: list[tuple[Kind, tuple]], scale: float | None):
    a, colour, size = _shape(ask.picture, _back(ask.picture))
    scores = []
    for kind, (b, c, z) in known:
        r = size / z
        s = float((a * b).mean()) - abs(np.log(r[0] / r[1])) * 1.6 - np.abs(colour - c).max() / 90
        if scale:
            s -= abs(np.log(np.sqrt(r.prod()) / scale)) * 0.9
        scores.append((s, kind, float(np.sqrt(r.prod()))))
    scores.sort(key=lambda s: -s[0])
    ask.kind, ask.others = scores[0][1], [(s, k) for s, k, _ in scores[:14]]
    ask.sure = scores[0][0] - (scores[1][0] if len(scores) > 1 else -1)
    return scores[0]


def steps(set_num: str, book: str, first: int, last: int) -> list[Step]:
    """Every numbered step on these pages with the bricks it asks for."""
    file = str(books.SHELF / set_num / f"{book}.pdf")
    out: list[Step] = []
    for n in range(first, last + 1):
        words, page = _words(file)[n - 1], sheet(file, n, False)
        counts = [w for w in words if re.fullmatch(r"\d+x", w.text)]
        numbers = [w for w in words if re.fullmatch(r"\d+", w.text) and w.y1 - w.y0 > 20]
        boxes: list[tuple] = []
        patches: dict[tuple, tuple] = {}
        for w in counts:                    # the box a count is printed in: the patch of one colour right beside it
            y, x = int((w.y0 + w.y1) / 2 * S), int((w.x1 + 2) * S)
            tint = page[min(y, page.shape[0] - 1), min(x, page.shape[1] - 1)].astype(int)
            if tuple(tint) not in patches:
                lab, _ = ndimage.label(np.abs(page.astype(int) - tint).max(-1) < 10)
                patches[tuple(tint)] = lab, ndimage.find_objects(lab)
            lab, all_ = patches[tuple(tint)]
            o = all_[lab[min(y, page.shape[0] - 1), min(x, page.shape[1] - 1)] - 1]
            boxes.append((w, tint, o))
        found = {id(s): Step(int(s.text), n, (0, 0, 0, 0), []) for s in numbers}
        for w, tint, o in boxes:
            if tint.min() > 250 or not numbers or (tint[0] > 245 and 25 < tint[0] - tint[2] < 75):
                continue                    # on white it is no parts box, and the yellow one shows a piece to make so many times: its bricks are asked for in the grey one
            bx, by = o[1].start / S, o[0].stop / S
            s = min(numbers, key=lambda s: abs(s.x0 - bx) + abs(s.y0 - by) * 1.5)
            ink = np.abs(page.astype(int) - tint).max(-1) > 16
            mates = [c for c, _, q in boxes if q == o and c is not w]
            right = min((c.x0 for c in mates if c.x0 > w.x1 and abs(c.y0 - w.y0) < 30), default=o[1].stop / S)
            top = max((c.y1 for c in mates if c.y1 < w.y0 and abs(c.x0 - w.x0) < 40), default=o[0].start / S)
            b = _above(ink, w, max(o[1].start / S + 2, w.x0 - 14), right, top + 1.5)
            if b:
                found[id(s)].asks.append(Ask(int(w.text[:-1]), page[b[1]:b[3], b[0]:b[2]]))
                found[id(s)].box = (0, o[0].stop, 0, 0)
        cols = sorted({round(s.x0 * S) for s in numbers})
        for s in numbers:
            it = found[id(s)]
            x0 = round(s.x0 * S)
            x1 = next((c for c in cols if c > x0 + 60), page.shape[1])
            under = next((round(o.y0 * S) for o in sorted(numbers, key=lambda o: o.y0) if o.y0 > s.y1 + 20 and abs(o.x0 - s.x0) < 30), int(page.shape[0] * 0.925))
            it.box = (max(0, x0 - 20), round(s.y1 * S), x1 - 24, under)
            out.append(it)
    known = [(k, _shape(k.picture, _back(k.picture))) for k in legend(set_num)]
    asks = [a for s in out for a in s.asks]
    if known and asks:
        ratios = [r for m in (_match(a, known, None) for a in asks) for r in [m[2]] if m[0] > 0.3]
        scale = float(np.median(ratios)) if ratios else None
        for a in asks:
            _match(a, known, scale)
    return sorted(out, key=lambda s: (s.page, s.number))


def settle(steps_: list[Step], known: list[Kind]) -> int:
    """The box holds an exact number of every brick, so the steps together ask for just that many. Where they do not, the least certain match
    goes to the kind that is short, as long as the picture allows it. Returns how many matches were changed."""
    left = Counter({k.element: k.count for k in known})
    asks = [a for s in steps_ for a in s.asks if a.kind]
    for a in asks:
        left[a.kind.element] -= a.count
    changed = 0
    for _ in range(len(asks)):
        best = None
        for a in asks:
            if left[a.kind.element] >= 0:
                continue
            mine = next((s for s, k in a.others if k is a.kind), 0.0)
            for s, k in a.others:
                if left[k.element] <= 0 or k is a.kind:
                    continue
                better = abs(left[a.kind.element]) + abs(left[k.element]) - abs(left[a.kind.element] + a.count) - abs(left[k.element] - a.count)
                if better > 0 and mine - s < 0.9 and (best is None or (mine - s) / better < best[0]):
                    best = (mine - s) / better, a, k
        if best is None:
            break
        _, a, k = best
        left[a.kind.element] += a.count
        left[k.element] -= a.count
        a.kind, changed = k, changed + 1
    return changed


def template(set_num: str) -> dict:
    """A whole set as data: for every step its page, the box its picture stands in, and the bricks it asks for. Read once, then kept beside the books."""
    file = books.SHELF / set_num / "steps.json"
    if file.exists():
        return json.loads(file.read_text())
    known, found = legend(set_num), []
    for b in books.shelf(set_num):
        if not b["bonus"]:
            found += [(b["id"], s) for s in steps(set_num, b["id"], 1, b["pages"]) if s.asks or s.number < 1000]           # a set number on the cover is no step
    changed, asked = settle([s for _, s in found], known), Counter()
    for _, s in found:
        for a in s.asks:
            asked[a.kind.element] += a.count
    out = {"set": set_num, "bricks": sum(k.count for k in known), "settled": changed, "short": {k.element: k.count - asked[k.element] for k in known if k.count != asked[k.element]},
           "steps": [{"book": b, "page": s.page, "number": s.number, "box": [int(v) for v in s.box],
                      "asks": [{"count": a.count, "part": a.kind.part_id, "color": a.kind.color_id, "element": a.kind.element, "sure": round(float(a.sure), 2)} for a in s.asks]} for b, s in found]}
    with tempfile.NamedTemporaryFile("w", dir=file.parent, delete=False) as f:
        json.dump(out, f)
    os.chmod(f.name, 0o644)
    os.replace(f.name, file)
    return out


def planned(set_num: str, book: str) -> list[Step]:
    """The steps of one book as the template has them, with every count settled against the box."""
    return [Step(s["number"], s["page"], tuple(s["box"]), [Ask(a["count"], None, Kind(a["element"], a["part"], a["color"], a["count"], None), a["sure"]) for a in s["asks"]])
            for s in template(set_num)["steps"] if s["book"] == book]
