"""The base: real pieces in real colours, every stud covered once, clear of the build, and pictures that keep their colours."""
import io

import numpy as np
import pytest
from backend.canvas.canvas import Refused
from backend.canvas.model import Brick
from backend.ground import base, scenery
from backend.ledger import db
from PIL import Image, ImageDraw


@pytest.fixture(scope="module")
def con():
    c = db.connect()
    if not c.execute("SELECT 1 FROM cat_parts LIMIT 1").fetchone():
        pytest.skip("no catalogue here")
    return c


def studs(out, layer):
    """How often each stud position is covered."""
    seen = {}
    for b in out["bricks"]:
        if b["layer"] != layer:
            continue
        a, c = {**base.PLATES, **base.TILES}[b["part"]]
        a, c = (c, a) if b["m"][3] == 0 else (a, c)
        for i in range(a):
            for j in range(c):
                k = (b["m"][0] - 10 * (a - 1) + 20 * i, b["m"][2] - 10 * (c - 1) + 20 * j)
                seen.setdefault(k, []).append(b["color"])
    return seen


@pytest.mark.parametrize("w,d", [(4, 4), (13, 29), (48, 32), (96, 96)])
def test_every_stud_once_in_its_colour(con, w, d):
    ids, rnd = list(base.colors(con).values()), np.random.default_rng(w * d)
    g = base.blank(w, d, 0)
    g["cells"] = np.kron(rnd.choice(ids, (d // 3 + 1, w // 3 + 1)), np.ones((3, 3), int))[:d, :w].ravel().tolist()
    g["smooth"] = rnd.integers(0, 2, w * d).tolist()
    out = base.lay(con, base.check(con, g), [])
    x0, _, z0 = out["at"]
    for layer in ("top", "carrier"):
        seen = studs(out, layer)
        assert len(seen) == w * d and all(len(v) == 1 for v in seen.values())
    top = studs(out, "top")
    assert all(top[(x0 + 20 * (k % w), z0 + 20 * (d - 1 - k // w))] == [c] for k, c in enumerate(g["cells"]))
    sold = base.made(con)
    assert all(b["color"] in sold[b["part"]] for b in out["bricks"])


def test_build_stands_on_the_studs_and_plants_keep_away(con):
    house = [Brick("a", "3001", "3001", 4, np.array([37.0, -24.0, 5.0]), np.eye(3))]
    g = base.blank(16, 16, base.colors(con)["Green"])
    g["props"] = [{"kind": "tree", "x": x, "z": z, "color": None} for x in range(0, 13, 4) for z in range(0, 13, 4)]
    out = base.lay(con, g, house)
    assert out["at"][1] == 0.0                                  # the top of the plates is the underside of the brick
    assert (out["at"][0] - (37 - 30)) % 20 == 0 and (out["at"][2] - (5 - 10)) % 20 == 0
    trees = [b for b in out["bricks"] if b["layer"] == "prop"]
    assert 8 <= len(trees) < 16 and all(abs(t["m"][0] - 37) > 70 or abs(t["m"][2] - 5) > 50 for t in trees)


def test_picture_keeps_flat_colours_and_transparency(con):
    names = base.colors(con)
    img = Image.new("RGBA", (640, 640), (0, 0, 0, 0))
    ImageDraw.Draw(img).ellipse((160, 160, 480, 480), fill=(200, 20, 15, 255))
    f = io.BytesIO()
    img.save(f, "PNG")
    g = base.picture(con, f.getvalue(), 32, 32, 8, names["White"], False)
    a = np.array(g["cells"]).reshape(32, 32)
    assert a[16, 16] == names["Red"] and a[0, 0] == names["White"] and set(a.ravel()) == {names["Red"], names["White"]}
    with pytest.raises(Refused):
        base.picture(con, b"not a picture", 32, 32, 8, 2, False)


def test_drawing_language(con):
    names = base.colors(con)
    g, used = scenery.paint(con, ["fill grass", "road 6 0 16 31 16", "nonsense 1 2", "patch no_such 1 1 3 3", "tree 2 2", "tree 3 3", "scatter flowers 5 0 24 32 8"], 32, 32)
    a, s = np.array(g["cells"]).reshape(32, 32), np.array(g["smooth"]).reshape(32, 32)
    assert used == ["fill grass", "road 6 0 16 31 16", "tree 2 2", "tree 3 3", "scatter flowers 5 0 24 32 8"]
    assert s[16].all() and not s[2].any() and set(a[14]) == {names["Dark Bluish Gray"]}
    assert [p["kind"] for p in g["props"]] == ["tree"] + ["flower"] * 5
    assert base.check(con, g)


def test_resize_keeps_the_middle(con):
    g = base.blank(9, 9, 0)
    g["cells"][40] = 15
    big = base.resize(g, 15, 21)
    assert np.argwhere(np.array(big["cells"]).reshape(21, 15) == 15).tolist() == [[10, 7]]


def test_wheels_stand_on_the_road_and_on_stud_tops(con):
    tyre = [Brick("t", "87697", "87697", 0, np.zeros(3), np.eye(3))]
    low = base.stand(tyre)["y"]
    road, grass = (base.lay(con, base.blank(16, 16, base.colors(con)["Green"], s), tyre)["at"][1] for s in (True, False))
    assert (road, grass) == (low, low + 4)


def test_no_studs_under_what_stands_askew(con):
    a = np.radians(30)
    askew = Brick("b", "3001", "3001", 4, np.array([200.0, -24.0, 0.0]), np.array([[np.cos(a), 0, np.sin(a)], [0, 1, 0], [-np.sin(a), 0, np.cos(a)]]))
    out = base.lay(con, base.blank(32, 32, base.colors(con)["Green"]), [Brick("a", "3001", "3001", 4, np.array([0.0, -24.0, 0.0]), np.eye(3)), askew])
    tiles = [b for b in out["bricks"] if b["part"] in base.TILES]
    assert tiles and all(abs(t["m"][0] - 200) < 80 for t in tiles)


def test_rings_and_outlines_are_open_inside(con):
    names = base.colors(con)
    g, used = scenery.paint(con, ["fill Red", "moat 4 12 12 8 8", "frame White 1 1 1 30 30", "circle Black 1 16 16 3 3", "river 4 10 28 20 28"], 32, 32)
    a = np.array(g["cells"]).reshape(32, 32)
    assert len(used) == 5
    assert a[13, 13] == names["Red"] and a[10, 16] == names["Dark Azure"] and a[1, 5] == names["White"] and a[4, 4] == names["Red"]
    assert a[27, 0] == a[27, 31] == names["Dark Azure"]          # the river runs off both sides


def test_a_width_in_the_wrong_place(con):
    cells = lambda *lines: scenery.paint(con, ["fill Red", *lines], 32, 32)[0]["cells"]  # noqa: E731
    assert cells("moat water 10 12 12 8 4") == cells("moat 4 10 12 12 8")
    assert cells("path pavement 16 0 16 31") == cells("path 3 16 0 16 31") == cells("path 16 0 16 31 3") == cells("path 25 16 0 16 31")
