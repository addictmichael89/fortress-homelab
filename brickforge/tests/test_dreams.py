"""What Jeebes thinks up himself: his drawing, the sculpture made of it, and the moves the model invents."""
import io

import numpy as np
import pytest
from backend.agents import builder, dreams, shaper
from backend.canvas.canvas import Pool
from PIL import Image

FISH = [{"kind": "oval", "color": "red", "at": [15, 25, 75, 80]}, {"kind": "polygon", "color": "orange", "at": [72, 50, 95, 30, 95, 75]},
        {"kind": "oval", "color": "white", "at": [24, 38, 40, 52]}, {"kind": "oval", "color": "black", "at": [29, 42, 36, 48]}, {"kind": "line", "color": "black", "at": [22, 64, 36, 66]}]


def test_the_drawing_is_a_picture():
    im = np.asarray(Image.open(io.BytesIO(dreams.draw(FISH))).convert("RGB")).astype(int)
    assert im.shape == (384, 384, 3) and np.abs(im[210, 230] - (0xc9, 0x1a, 0x09)).max() < 25


def test_an_empty_drawing_is_no_idea():
    with pytest.raises(builder.NoAnswer):
        dreams.draw(FISH[:2])
    with pytest.raises(builder.NoAnswer):
        dreams.sculpt(FISH[:2])


@pytest.mark.parametrize("wide", [10, 12, 15])
def test_the_sculpture_has_the_drawing_s_colours_and_stands(wide):
    cells = dreams.sculpt(FISH, wide)
    front = {}
    for (x, y, z), c in cells.items():
        if (x, y) not in front or z < front[x, y][0]:
            front[x, y] = z, c
    seen = {c for _, c in front.values()}
    assert {dreams.PAINT["red"], dreams.PAINT["orange"], dreams.PAINT["white"]} <= seen
    assert max(x for x, _, _ in cells) < wide + 2
    low = min(y for _, y, _ in cells)
    assert len({x for x, y, _ in cells if y == low}) >= wide * 0.4 and len({z for _, y, z in cells if y == low}) >= 3


def test_it_becomes_real_bricks_that_hold(con):
    bricks, verdict, _ = shaper.assemble(dreams.sculpt(FISH), Pool([]), shaper.colours(con), "any")
    assert 12 <= len(bricks) <= dreams.MOST and verdict.max_stress < 1


def test_wild_moves_are_tamed():
    got = dreams.tamed([{"do": "pose", "armR": 99, "legL": -50, "secs": 0}, {"do": "fly away"}, {"do": "ride", "ride": 1}, {"do": "ride", "ride": 2}, {"do": "hop", "high": 5000}, {"do": "portal"}, {"do": "portal"}, {"do": "portal"}])
    does = [s["do"] for s in got]
    assert "fly away" not in does and does.count("ride") == 1 and does.count("portal") <= 2
    for s in got:
        for k, (lo, hi) in dreams.NUMBERS.items():
            assert k not in s or lo <= s[k] <= hi


def test_an_idea_is_taken_once_before_old_ones_come_back():
    dreams._keep("abc123.json", b'{"key": "abc123", "title": "fish", "thought": "", "score": 7, "told": 0, "bricks": []}')
    assert dreams.take()["key"] == "abc123" and dreams._all()[0]["told"] == 1
    assert dreams.picture("../../etc/passwd") is None
