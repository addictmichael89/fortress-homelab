"""Milestone 3: the four smoke checks, the canvas, and real sets."""
import sqlite3

import numpy as np
import pytest
from backend import paths
from backend.canvas import parts as P
from backend.canvas import referee
from backend.canvas.canvas import BrickCanvas, Pool, Refused
from backend.canvas.model import Brick, read_ldraw, write_ldraw


def B(name, part, x, y, z, quarter=False):
    r = np.array([[0, 0, 1], [0, 1, 0], [-1, 0, 0]], float) if quarter else np.eye(3)
    return Brick(name, part, part, 4, np.array([x, y, z], float), r)


def lots(**counts):
    return [{"lot_id": k + 1, "set_num": "BIN", "bin_label": "BIN", "part_id": p[1:], "ldraw_id": p[1:], "color_id": 4, "qty_free": n}
            for k, (p, n) in enumerate(counts.items())]


def arch():
    """Two legs of 2x4 bricks laid crosswise, bridged and tied by staggered courses: 20 bricks."""
    out = []
    for leg, x in (("l", 0), ("r", 160)):
        for k in range(5):
            out.append(B(f"{leg}{k}", "3001", x, -24 * k, 0, quarter=k % 2 == 1) if k % 2 == 0 else B(f"{leg}{k}", "3001", x, -24 * k, 0))
    for k, x in enumerate((-20, 60, 140, 200)):
        out.append(B(f"t{k}", "3001" if k < 3 else "3003", x + (0 if k < 3 else -0), -120, 0))
    for k, x in enumerate((20, 100, 170)):
        out.append(B(f"u{k}", "3001" if k < 2 else "3002", x, -144, 0) if k < 2 else B(f"u{k}", "3003", 160, -144, 0))
    for k, x in enumerate((0, 80, 150)):
        out.append(B(f"v{k}", "3001" if k < 2 else "3003", x if k < 2 else 140, -168, 0))
    return out


def test_a_clean_arch_of_20_bricks_passes():
    a = arch()
    v = referee.judge(a)
    assert len(a) == 20
    assert v.ok, v.says()
    assert v.max_stress < 0.7


def test_b_two_bricks_in_one_place_are_named():
    v = referee.judge([B("a", "3001", 0, 0, 0), B("b", "3001", 20, -12, 0)])
    assert not v.ok and {v.collisions[0]["a"], v.collisions[0]["b"]} == {"a", "b"}


def test_c_a_floating_brick_is_named():
    v = referee.judge([B("a", "3001", 0, 0, 0), B("b", "3001", 200, -48, 0)])
    assert not v.ok and v.floating == [["b"]]


def wing(load):
    """A wing on one stud: a heavy foot, a 1x16 beam whose last stud alone is held, bricks out along it."""
    out = [B(f"f{k}", "3811" if k == 0 else "3001", 0, 24 if k == 0 else 0, 0) for k in range(1)]
    out += [B("post", "3005", 10, 0, 10)]
    out += [B("beam", "2465", 160, -24, 10)]
    out += [B(f"w{k}", "3001", 240, -48 - 24 * k, 0) for k in range(load)]
    return out


def test_d_a_wing_on_one_stud_is_overloaded_and_rolled_back():
    v = referee.judge(wing(3))
    assert not v.floating and not v.collisions
    assert not v.ok and v.max_stress > 1, v.max_stress
    c = BrickCanvas(list(wing(0)[:2]), Pool(lots(_2465=1, _3001=9)))
    held = {k: r["qty_free"] for k, r in c.pool.lots.items()}
    with pytest.raises(Refused, match="times what it holds|tip over"), c.attempt():
        c.place("2465", 4, (160, -24, 10))
        for k in range(3):
            c.place("3001", 4, (240, -48 - 24 * k, 0))
    assert set(c.bricks) == {"f0", "post"} and {k: r["qty_free"] for k, r in c.pool.lots.items()} == held


def test_more_weight_means_more_strain():
    loads = [referee.judge(wing(n)).max_stress for n in range(4)]
    assert loads == sorted(loads) and loads[3] > loads[0] > 0


def test_a_beam_on_a_small_foot_tips():
    v = referee.judge([B("foot", "3001", 0, 0, 0), B("beam", "2465", 160, -24, 10)])
    assert not v.ok and "beam" in v.unstable


def test_the_canvas_cannot_place_what_nobody_owns():
    c = BrickCanvas([], Pool(lots(_3001=1)))
    c.place("3001", 4, (0, 0, 0))
    with pytest.raises(Refused, match="no free 3001"):
        c.place("3001", 4, (0, -24, 0))
    with pytest.raises(Refused, match="no free 9999"):
        c.place("9999", 4, (0, -24, 0))


def test_the_canvas_refuses_overlap_and_thin_air():
    c = BrickCanvas([], Pool(lots(_3001=9)))
    c.place("3001", 4, (0, 0, 0))
    with pytest.raises(Refused, match="share space"):
        c.place("3001", 4, (20, -10, 0))
    with pytest.raises(Refused, match="join nothing"):
        c.place("3001", 4, (400, 0, 0))
    assert c.pool.lots[1]["qty_free"] == 8


def test_spots_find_a_place_that_ties_two_bricks():
    c = BrickCanvas([], Pool(lots(_3001=9)))
    c.place("3001", 4, (0, 0, 0))
    c.place("3001", 4, (80, 0, 0), must_join=False)
    best = c.spots("3001", side="top")[0]
    assert best["joins"] == 2
    c.place("3001", 4, best["pos"], best["rot"])
    assert c.verify_equilibrium().ok


@pytest.fixture(scope="module")
def racer():
    if not (paths.OMR / "5867-1").exists():
        pytest.skip("not downloaded")
    m = read_ldraw((paths.OMR / "5867-1" / "5867-1.mpd").read_text("utf-8", "replace"), P.known)
    return [Brick(f"b{k}", p["ldraw_id"], p["ldraw_id"], p["code"], p["pos"], p["rot"], p["submodel"], step=p["step"]) for k, p in enumerate(m.parts)]


def test_a_real_set_is_sound_and_survives_a_round_trip(racer):
    v = referee.judge(racer, trusted=frozenset(b.id for b in racer))
    assert len(racer) == 278 and v.ok, v.says()
    again = read_ldraw(write_ldraw(racer, "Racer", lambda c: c), P.known)
    key = lambda part, pos: (part, *np.round(pos, 2))  # noqa: E731
    assert sorted(key(p["ldraw_id"], p["pos"]) for p in again.parts) == sorted(key(b.ldraw_id, b.pos) for b in racer)


def test_a_change_is_refused_for_new_problems_only(racer):
    known = frozenset(b.id for b in racer)
    before = referee.judge(racer, trusted=known)
    extra = B("x", racer[0].ldraw_id, *racer[0].pos)
    after = referee.judge([*racer, extra], trusted=known)
    assert referee.news(before, before) == []
    assert any("share the same space" in n for n in referee.news(before, after))


def test_a_round_brick_wedged_between_four_studs_is_held():
    floor = B("floor", "3020", 0, 0, 0)
    assert referee.judge([floor, B("post", "3062b", 0, -24, 0)]).ok
    assert referee.judge([floor, B("post", "3062b", 5, -24, 0)]).floating == [["post"]]


OMR = [("31039-1", "Helicopter", True), ("5766-1", "Bridge-House", True), ("5867-1", None, True), ("31039-1", "Speedboat", False)]


@pytest.mark.parametrize("num, model, sound", OMR)
def test_a_sets_own_model_file_is_built_from_the_set(num, model, sound, tmp_path):
    """An old file's part names lead to the moulds in the box, and what the file draws is judged fairly."""
    from backend.api import studio
    from backend.ledger import db, ledger
    file = paths.OMR / num / f"{num}{'_' + model if model else ''}.mpd"
    if not file.exists():
        pytest.skip("not downloaded")
    con = sqlite3.connect(f"file:{paths.SHARED / 'brickforge.sqlite'}?mode=ro", uri=True)
    mine = db.connect(tmp_path / "ledger.sqlite")
    con.backup(mine)
    mine.execute("PRAGMA foreign_keys=OFF")
    for table in ("scene_instances", "allocations", "borrow_events", "project_revisions", "projects", "owned_lots", "owned_sets"):
        mine.execute(f"DELETE FROM {table}")
    ledger.add_set(mine, num)
    pool = studio.pool_for(mine, None, [])
    pool.anchor = num
    bricks = studio.from_shelf(mine, read_ldraw(file.read_text(errors="replace"), P.known), pool, num)
    v = referee.judge(bricks, trusted=studio.trusted(bricks))
    if model == "Helicopter":                          # its wheels are drawn folded up; the same lean in a build of one's own is falling over
        assert any("settles by" in d for d in v.doubts) and referee.judge(bricks).unstable
    assert not v.collisions and not v.unstable and v.max_stress < 0.7
    assert v.ok == sound                               # the speedboat's file draws one grille over nothing
    assert not [b for b in bricks if b.lot_id is None and b.ldraw_id in ("4287", "6153", "48729", "41763", "6143")]



def test_a_stretched_or_mirrored_part_is_checked_in_its_nearest_turn():
    from backend.canvas import referee
    for r in (np.diag([1, 1.4, 1]), np.diag([-1, 1, 1]), np.array([[0, 1, 0], [1, 0, -.259], [-.259, 0, -.966]])):
        s = referee.stiff(r.astype(float))
        assert abs(s @ s.T - np.eye(3)).max() < 1e-9 and np.linalg.det(s) > 0


def test_overlaps_nobody_had_time_to_measure_are_named_not_waited_for(monkeypatch):
    monkeypatch.setattr(referee, "PATIENCE", -1.0)
    two = [Brick(n, "3001", "3001", 4, np.array([0.0, y, 0.0]), np.eye(3)) for n, y in (("a", 0.0), ("b", 21.0))]
    v = referee.judge(two, statics=False, trusted=frozenset("ab"))
    assert not v.collisions and any("not measured" in d for d in v.doubts)


def test_a_build_the_solver_gives_up_on_still_gets_its_answer(con, monkeypatch):
    from backend.api import studio
    text = "0 Two\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n1 4 0 -24 0 1 0 0 0 1 0 0 0 1 3001.dat\n"
    out = studio.import_text(con, "Two", text, None)

    def give_up(*_):
        raise referee.Unanswered("no time")
    monkeypatch.setattr(referee, "balance", give_up)
    v = studio.settle_statics(con, out["rev_id"])
    assert "could not be worked out" in v.doubts[0]
    assert studio.scene(con, out["project_id"])["physics"]["state"] != "checking"


def test_a_wheel_with_its_tyre_on_keeps_the_tyre():
    text = ("0 FILE car.ldr\n0 Car\n1 80 10 0 0 1 0 0 0 1 0 0 0 1 9999 - 42716c01.dat\n0 STEP\n"
            "0 FILE 9999 - 42716c01.dat\n0 Wheel with Tyre\n1 16 0 0 0 1 0 0 0 1 0 0 0 1 42716.dat\n1 256 0 0 0 1 0 0 0 1 0 0 0 1 15413.dat\n")
    m = read_ldraw(text, P.known)
    assert [(p["ldraw_id"], p["code"], p["pos"][0]) for p in m.parts] == [("42716", 80, 10.0), ("15413", 256, 10.0)] and not m.skipped



def test_cloth_is_light_and_gives_way():
    """A sail weighs a few grams, bends around the bricks it touches and is held by every one of them. A plate drawn into a brick is still a fault."""
    assert P.cloth("85651") and not P.cloth("3001")
    assert P.solid("85651")[0] / 9.81e-3 < 4
    lying = np.array([[1, 0, 0], [0, 1, 0], [0, 0, 1]], float)
    posts = [Brick(f"m{k}", "3005", "3005", 4, np.array([x, 0, z], float), lying) for k, (x, z) in enumerate(((80, -150), (-120, -140), (-120, 100)))]
    sail = Brick("m9", "85651", "85651", 0, np.array([0, 10.0, 0]), lying)
    v = referee.judge([*posts, sail], trusted=frozenset(b.id for b in [*posts, sail]))
    assert not v.collisions and not v.floating and v.joints == 3
    assert referee.judge([*posts, sail]).collisions, "a sail somebody puts into a brick by hand is still refused"
