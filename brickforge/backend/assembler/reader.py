"""Builds from the book alone: goes through its steps, and looks at each step twice when the page leaves a doubt.

First pass: the step's own page. Second pass: the next page, where the same bricks are drawn again in their final place, without arrows.
A step only counts when the build so far lies on a printed page; otherwise it is reported as unsure and somebody has to look."""
from __future__ import annotations

import time
from dataclasses import dataclass, field

import numpy as np

from backend.assembler import glue, manual, placer, view
from backend.canvas.model import Brick

GOOD = 0.82
SHOWN = 0.7              # a build that lies on the page at least this well is the one the step is about


@dataclass
class Done:
    number: int
    page: int
    asked: int
    laid: list[Brick]
    looks: float
    passes: int
    sure: bool
    seconds: float


@dataclass
class Reader:
    set_num: str
    book: str
    steps: list[manual.Step]
    shape: dict[str, str]                         # part number -> LDraw shape
    bricks: list[Brick] = field(default_factory=list)
    cam: view.Camera = placer.BOOK
    late: list[tuple[str, str, int]] = field(default_factory=list)      # bricks a step asked for that have no place yet
    aside: list[tuple[list[Brick], view.Camera, list]] = field(default_factory=list)      # builds put down while a side build is made

    def __post_init__(self):
        self.file = str(manual.books.SHELF / self.set_num / f"{self.book}.pdf")
        ink: dict[int, list] = {}
        for k in manual.legend(self.set_num):
            ink.setdefault(k.color_id, []).append(manual._shape(k.picture, manual._back(k.picture))[1])
        self.ink = {c: np.median(v, 0).astype(np.float32) for c, v in ink.items()}
        self.pages: dict[int, view.Page] = {}

    def page(self, k: int) -> view.Page:
        if k not in self.pages:
            s = self.steps[k]
            x0, y0, x1, y1 = s.box
            self.pages = {n: p for n, p in self.pages.items() if n >= k - 1}
            self.pages[k] = view.Page(manual.sheet(self.file, s.page)[y0:y1, x0:x1])
        return self.pages[k]

    def asked(self, k: int) -> list[tuple[str, str, int]]:
        return [(a.kind.part_id, self.shape.get(a.kind.part_id, a.kind.part_id), a.kind.color_id) for a in self.steps[k].asks if a.kind for _ in range(a.count)]

    def turn_to(self, page: view.Page) -> str:
        """Sees which build the page is about. Books make an engine or a bumper on its own and then put it on: "new" means such a side
        build starts here, "on" that it is ready and goes onto the build it belongs to."""
        for back in range(len(self.aside), 0, -1):
            bricks, cam, _ = self.aside[back - 1]
            if placer.fits(page, bricks, cam) >= SHOWN:
                ready = []
                while len(self.aside) >= back:
                    ready += [(n := glue.glue(self.bricks), n, 0)] if self.bricks else []
                    ready += self.late
                    self.bricks, self.cam, self.late = self.aside.pop()
                self.late = [*ready, *self.late]
                return "on"
        if self.bricks and placer.fits(page, self.bricks, self.cam) < SHOWN - 0.1:
            self.aside.append((self.bricks, self.cam, self.late))
            self.bricks, self.cam, self.late = [], placer.BOOK, []
            return "new"
        return "same"

    def do(self, k: int) -> Done:
        """Works out step k and adds its bricks."""
        t, page = time.time(), self.page(k)
        self.turn_to(page)
        want = [*self.late, *self.asked(k)]
        one = placer.step(page, self.bricks, want, self.ink, self.cam, self.steps[k].number)
        best, passes = one, 1
        good = one.looks >= GOOD and not one.missing
        clear, shown = good and not page.arrows and not page.slants, 0.0
        if want and not clear and k + 1 < len(self.steps):
            after, seen = self.page(k + 1), [*self.bricks, *one.laid]
            shown = placer.fits(after, seen, one.camera) if seen else 0.0          # bricks that came down an arrow stand in place on the next page
            clear = good and shown >= GOOD
        if want and not clear and k + 1 < len(self.steps):
            # The next page shows these bricks in place, with its own new ones on top. All are fitted, only this step's are kept.
            passes = 2
            both = placer.step(after, self.bricks, [*want, *self.asked(k + 1)], self.ink, one.camera, self.steps[k].number) if not after.arrows and not after.slants and shown >= SHOWN - 0.1 else None
            if both and both.looks >= GOOD:
                mine, left = [b for b in both.laid if b.id.count("-") > 1], [(w[1], w[2]) for w in want]          # a side build comes back as its bricks
                left = [w for w in left if not glue.is_glued(w[0]) or w in both.missing]
                for b in [b for b in both.laid if b.id.count("-") <= 1]:
                    if (b.ldraw_id, b.color_id) in left:
                        left.remove((b.ldraw_id, b.color_id))
                        mine.append(b)
                stands = [b for i, b in enumerate(mine) if placer.snaps(b, [*self.bricks, *mine[:i]]) or not self.bricks]
                better = after.offset(view.draw([(b.ldraw_id, b.rot, b.pos) for b in [*self.bricks, *stands]], both.camera))[2] > shown + 0.015 if stands else False
                if len(stands) > len(one.laid) or len(stands) == len(one.laid) and better or one.looks < GOOD:
                    best = placer.Result(stands, both.looks, left, [], both.camera)
        self.cam = best.camera
        self.bricks += best.laid
        gone = [(m[0], m[1]) for m in best.missing]
        self.late = []
        for w in want:
            if (w[1], w[2]) in gone:
                gone.remove((w[1], w[2]))
                self.late.append(w)
        return Done(self.steps[k].number, self.steps[k].page, len(want), best.laid, best.looks, passes, best.looks >= GOOD and not self.late, time.time() - t)
