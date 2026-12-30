"""The book builder, tried on pages drawn by ourselves: the answer is known, so it has to come back."""
import numpy as np
import pytest

from backend.assembler import glue, placer, reader, view
from backend.canvas.canvas import _about
from backend.canvas.model import Brick

INK = {1: (30, 90, 170), 4: (200, 30, 20), 71: (150, 150, 150)}
INK = {k: np.array(v, np.float32) for k, v in INK.items()}
E = np.eye(3)


def brick(name, part, color, pos, rot=E):
    return Brick(name, part, part, color, np.array(pos, float), np.asarray(rot, float))


def printed(bricks, cam=placer.BOOK, black_studs=True):
    """A step as a book prints it: flat colours, black lines, and black sides on the studs."""
    d = view.draw([(b.ldraw_id, b.rot, b.pos) for b in bricks], cam, 30)
    page = np.full((*d.who.shape, 3), 255, np.uint8)
    for k, b in enumerate(bricks):
        page[d.who == k] = INK[b.color_id]
    if black_studs:
        page[(d.who >= 0) & (np.abs(d.face).max(-1) < 0.97)] = 15
    page[d.lines()] = 10
    return page


BASE = brick("a", "3020", 71, (0, 0, 0))


def test_a_brick_comes_back_where_it_was():
    want = brick("b", "3004", 4, (20, -24, 10))
    r = placer.step(view.Page(printed([BASE, want])), [BASE], [("3004", "3004", 4)], INK)
    assert not r.missing and np.allclose(r.laid[0].pos, want.pos)


def test_black_stud_sides_do_not_count_against_a_small_brick():
    want = brick("b", "3024", 4, (30, -8, 10))
    page = view.Page(printed([BASE, want]))
    look = placer.Look(page, [BASE], placer.BOOK, INK)
    assert look.gain("3024", 4, want.rot, want.pos)[2] > 0.8


def test_inset_boxes_are_cut_out_in_every_shade():
    page = np.full((600, 900, 3), 255, np.uint8)
    page[300:500, 500:800] = (150, 150, 150)
    for shade in ((255, 243, 205), (255, 252, 230)):
        with_box = page.copy()
        with_box[60:260, 60:300] = shade
        with_box[120:180, 120:200] = (200, 30, 20)
        assert (view.Page(with_box).picture[60:260, 60:300] == 255).all()


def test_glue_keeps_the_bricks_and_only_offers_free_joints():
    two = [brick("a", "3005", 1, (0, 0, 0)), brick("b", "3005", 4, (0, -24, 0))]
    name = glue.glue(two)
    assert sorted(glue.joints(name).type) == ["antistud", "stud"]              # the pair between them is taken
    turned = Brick("s1-1", name, name, name, np.array([40.0, 8, 0]), _about(np.array([0, 1.0, 0]), 1))
    out = glue.loose(turned)
    assert [b.color_id for b in out] == [1, 4] and np.allclose(out[1].pos - out[0].pos, (0, -24, 0))


def test_a_side_build_is_made_apart_and_put_on():
    side = [brick("s", "3004", 4, (0, 0, 0)), brick("t", "3005", 1, (10, -24, 0))]
    on = [brick("x", b.ldraw_id, b.color_id, b.pos + (-20, -24, -10)) for b in side]
    main = [BASE, brick("m", "3003", 71, (20, -24, 0)), brick("n", "3003", 71, (20, -48, 0))]
    r = reader.Reader.__new__(reader.Reader)
    r.bricks, r.cam, r.late, r.aside, r.ink = list(main), placer.BOOK, [], [], INK
    assert r.turn_to(view.Page(printed([side[0]]))) == "new" and not r.bricks
    r.bricks = list(side)
    page = view.Page(printed([*main, *on]))
    assert r.turn_to(page) == "on" and len(r.bricks) == 3 and len(r.late) == 1
    done = placer.step(page, r.bricks, r.late, INK)
    assert not done.missing and len(done.laid) == 2
    for b, w in zip(sorted(done.laid, key=lambda b: b.color_id), sorted(on, key=lambda b: b.color_id), strict=True):
        assert np.allclose(b.pos, w.pos)


@pytest.mark.parametrize("turn", [145.0, 215.0])
def test_the_angle_is_found_again(turn):
    build = [BASE, brick("m", "3003", 4, (20, -24, 0)), brick("n", "3005", 1, (-30, -24, 10))]
    page = view.Page(printed(build, view.Camera(45.0, turn, 35.3)))
    assert placer.cameras(page, build, placer.BOOK)[0].turn == turn
