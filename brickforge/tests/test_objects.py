"""Dropping whole models into a scene: every brick off the shelf, nothing in the way of anything else, and all of it stands."""
import numpy as np
import pytest
from backend.api import objects, studio
from backend.canvas import plans, referee
from backend.canvas.canvas import Refused
from backend.ledger import ledger

SET = "10698-1"
plan = lambda name: [{"kind": "plan", "set_num": SET, "id": name}]  # noqa: E731
WHOLE = [{"kind": "set", "set_num": SET, "id": None}]
QUARTER = [0, 0, 1, 0, 1, 0, -1, 0, 0]


@pytest.fixture
def scene(con, tmp_path, monkeypatch):
    monkeypatch.setattr("backend.paths.PROJECTS", tmp_path)
    if not (plans.FOLDER / SET).exists():
        pytest.skip("needs the plans of this set")
    ledger.add_set(con, SET)
    made = studio.create(con, "Scene", SET)
    return con, made["project_id"], made["rev_id"]


def bricks(con, got):
    return studio.bricks_of(con, got["rev_id"])


def test_the_whole_set_stands(scene):
    con, pid, rev = scene
    got = objects.drop(con, pid, rev, WHOLE, [0, 0, 0], None)
    now = bricks(con, got)
    assert len(now) == len(got["ids"]) == 445 and all(b.lot_id is not None for b in now)
    v = referee.judge(now)
    assert v.ok, v.says()
    assert len({b.submodel.split(objects.APART)[0] for b in now}) == 9


def test_an_object_makes_room_for_itself(scene):
    con, pid, rev = scene
    a = objects.drop(con, pid, rev, plan("frog"), [100, 0, 40], QUARTER)
    b = objects.drop(con, pid, a["rev_id"], plan("camera"), [100, 0, 40], None)
    c = objects.drop(con, pid, b["rev_id"], plan("digger"), [100, 0, 40], QUARTER)
    now = bricks(con, c)
    assert len(now) == 16 + 26 + 33
    v = referee.judge(now)
    assert v.ok, v.says()
    assert np.allclose(objects._phase(now), 10)


def test_the_shelf_is_the_limit(scene):
    con, pid, rev = scene
    got = objects.drop(con, pid, rev, WHOLE, [0, 0, 0], None)
    with pytest.raises(Refused, match="not enough free bricks"):
        for _ in range(4):
            got = objects.drop(con, pid, got["rev_id"], plan("city"), [2000, 0, 0], None)
    assert studio.project(con, pid)["head_rev"] == got["rev_id"]


def test_ones_own_build_and_its_name(scene):
    con, pid, rev = scene
    a = objects.drop(con, pid, rev, plan("castle"), [0, 0, 0], None)
    other = studio.create(con, "Diorama", SET)
    b = objects.drop(con, other["project_id"], other["rev_id"], plan("stork"), [0, 0, 0], None)
    c = objects.drop(con, other["project_id"], b["rev_id"], [{"kind": "build", "id": pid}], [0, 0, 0], None)
    now = bricks(con, c)
    assert len(now) == 19 + 81 and referee.judge(now).ok
    assert {x.submodel.split(objects.APART)[0] for x in now} == {"Stork", "Scene"}
    assert c["ids"] == list(c["ids"]) and a["title"] == "Castle"


def test_order_goes_up(scene):
    con, pid, rev = scene
    got = objects.drop(con, pid, rev, plan("house"), [0, 0, 0], None)
    where = {b.id: b for b in bricks(con, got)}
    rows = [where[i] for i in got["ids"]]
    assert all(a.step < b.step or a.step == b.step and a.pos[1] >= b.pos[1] - 1 for a, b in zip(rows, rows[1:]))


def test_the_set_leaves_out_what_is_there(scene):
    con, pid, rev = scene
    a = objects.drop(con, pid, rev, plan("digger"), [0, 0, 0], None)
    shown = objects.preview(con, WHOLE, pid)
    b = objects.drop(con, pid, a["rev_id"], WHOLE, [0, 0, 0], None)
    now = bricks(con, b)
    assert "Digger" in b["missed"] and len(shown["bricks"]) == len(b["ids"]) == len(now) - 33
    assert referee.judge(now).ok
    with pytest.raises(Refused, match="already here"):
        got = b
        for _ in range(12):
            got = objects.drop(con, pid, got["rev_id"], WHOLE, [0, 0, 0], None)


def test_a_roughly_rounded_turn_in_a_model_file_becomes_exact():
    from backend.canvas.model import read_ldraw
    r = read_ldraw("0 Test\n1 4 0 0 0 -0.866 0.45742 -0.24958 -0.5 -0.552262 0.672262 0.17 0.697 0.697 3001.dat\n", lambda p: True).parts[0]["rot"]
    assert abs(r @ r.T - np.eye(3)).max() < 1e-9 and r[0, 0] < -0.8


def test_a_kit_of_the_long_list_goes_in_twice(scene, tmp_path, monkeypatch):
    con, pid, rev = scene
    (tmp_path / "kits").mkdir()
    (tmp_path / "kits" / "a.ldr").write_text("0 Tower\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n1 1 0 -24 0 1 0 0 0 1 0 0 0 1 3001.dat\n")
    monkeypatch.setattr("backend.paths.SHARED", tmp_path)
    kit = con.execute("INSERT INTO kits (title, theme, source, link, licence, file, pieces, print) VALUES ('Tower', 'x', 'x', 'tower', 'x', 'a.ldr', 2, '{}')").lastrowid
    item = [{"kind": "kit", "id": str(kit)}]
    a = objects.drop(con, pid, rev, item, [0, 0, 0], None)
    now = bricks(con, objects.drop(con, pid, a["rev_id"], item, [0, 0, 0], None))
    assert len(now) == 4 and {b.submodel.split(objects.APART)[0] for b in now} == {"Tower", "Tower 2"}
    assert not referee.judge(now, statics=False).collisions
    with pytest.raises(Refused, match="not on the list"):
        objects.read(con, [{"kind": "kit", "id": "none"}], None)


def test_a_kit_drawn_with_an_overlap_still_goes_in(scene, tmp_path, monkeypatch):
    con, pid, rev = scene
    (tmp_path / "kits").mkdir()
    (tmp_path / "kits" / "b.ldr").write_text("0 Rough\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n1 1 20 -12 0 1 0 0 0 1 0 0 0 1 3001.dat\n")
    monkeypatch.setattr("backend.paths.SHARED", tmp_path)
    kit = con.execute("INSERT INTO kits (title, theme, source, link, licence, file, pieces, print) VALUES ('Rough', 'x', 'x', 'rough', 'x', 'b.ldr', 2, '{}')").lastrowid
    assert len(bricks(con, objects.drop(con, pid, rev, [{"kind": "kit", "id": str(kit)}], [0, 0, 0], None))) == 2


def test_there_is_room_to_walk_between(scene):
    con, pid, rev = scene
    a = objects.drop(con, pid, rev, plan("frog"), [0, 0, 0], None)
    now = bricks(con, objects.drop(con, pid, a["rev_id"], plan("camera"), [0, 0, 0], None, gap=9))
    frog, camera = ({c for c in objects._cells([b for b in now if (b.id in a["ids"]) is old])} for old in (True, False))
    assert min(max(abs(x - u), abs(z - w)) for x, z in frog for u, w in camera) >= 10
