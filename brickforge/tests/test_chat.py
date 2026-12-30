"""What the master builder may do to a build that stands there."""
import json
from contextlib import nullcontext
from types import SimpleNamespace

import pytest

from backend import paths
from backend.agents import builder, shaper
from backend.api import chat, studio
from backend.ledger import shelf


def text(n, color=4, off=0):
    return "0 Wall\n" + "".join(f"1 {color} 0 {-24 * k - off} 0 1 0 0 0 1 0 0 0 1 3001.dat\n" for k in range(n))


@pytest.fixture
def scene(con):
    return studio.import_text(con, "Wall", text(30), None)["project_id"]


def turn(con, pid, said, change=None, apply=None):
    hands = chat.Hands(connect=lambda: nullcontext(con), tell=lambda e: None, saved=lambda *a: None, change=change, apply=apply, sheet=None, paint=None)
    return chat.Turn(hands, "me", pid, [], "any", False, None, text=said)


def size(con, pid):
    return len(studio.bricks_of(con, studio.project(con, pid)["head_rev"]))


def test_mending_never_takes_the_build_away(con, scene):
    t = turn(con, scene, "The wall is close but not done right")
    assert t.act("remove_object", {"object": "everything"}).startswith("FAILED")
    assert t.act("build", {"what": "a small wall"}).startswith("FAILED")
    assert size(con, scene) == 30


def test_what_is_asked_away_goes(con, scene):
    assert turn(con, scene, "clear the table please").act("remove_object", {"object": "everything"}).startswith("DONE")
    assert size(con, scene) == 0


def test_a_change_that_eats_the_build_is_refused(con, scene):
    head = studio.project(con, scene)["head_rev"]
    got = {"id": "x", "base_rev": head, "added": [1] * 3, "removed": [f"m{k}" for k in range(28)], "moved": [], "swapped": [], "load_after": 0.1, "plan": "Cleaner."}
    applied = []
    t = turn(con, scene, "make the wall nicer", change=lambda *a: got, apply=applied.append)
    assert "nobody asked for that" in t.act("change_build", {"what": "nicer"})
    assert not applied and size(con, scene) == 30


def test_a_kit_opened_from_a_faulty_drawing_is_mended_with_the_repaired_one(con, scene, tmp_path, monkeypatch):
    monkeypatch.setattr(paths, "SHARED", tmp_path)
    (tmp_path / "kits").mkdir()
    (tmp_path / "kits" / "new.mpd").write_text(text(30, off=8))
    con.execute("INSERT INTO kits (title, theme, source, link, licence, file, pieces, print) VALUES ('Wall', 'x', 'x', 'l', 'x', 'new.mpd', 30, '{}')")
    said = turn(con, scene, "it is not right, fix it").act("change_build", {"what": "fix"})
    assert said.startswith("DONE") and "repaired" in said
    assert studio.bricks_of(con, studio.project(con, scene)["head_rev"])[0].pos[1] % 24 != 0


def test_a_brick_whose_set_left_the_shelf_is_a_brick_to_buy(con, scene):
    bricks = studio.bricks_of(con, studio.project(con, scene)["head_rev"])
    bricks[0].lot_id = 10 ** 9
    studio.save(con, scene, bricks, "late", "user", studio.referee.Verdict(ok=True, parts=30), None, True)
    assert studio.bricks_of(con, studio.project(con, scene)["head_rev"])[0].lot_id is None


def test_looking_around_does_not_use_up_the_tries(monkeypatch):
    said, runs = [], iter([{"ok": False, "error": "Refused: the script changed nothing", "said": "a brick at 0"}] * 2 + [{"ok": True, "bricks": [], "said": "", "verdict": {"max_stress": 0.0, "stress": {}}}])
    monkeypatch.setattr(builder, "ask", lambda talk, **k: said.append(talk[-1]["content"]) or "Look.\n```python\nprint(1)\n```")
    monkeypatch.setattr(builder, "run_script", lambda *a, **k: next(runs))
    monkeypatch.setattr(builder, "pack", lambda *a, **k: "wish")
    pool = SimpleNamespace(lots={}, anchor=None)
    out = builder.propose("fix", [], [], pool, frozenset(), studio.referee.Verdict(ok=True, parts=0), {}, {}, True, None, lambda *a: None, lambda *a: None)
    assert out["rounds"] == 1 and "a brick at 0" in said[1]


def test_a_build_too_big_to_rework_says_so(monkeypatch):
    monkeypatch.setattr(builder, "ask", lambda *a, **k: "Go.\n```python\npass\n```")
    monkeypatch.setattr(builder, "run_script", lambda *a, **k: {"ok": False, "slow": True, "error": "too big", "said": ""})
    monkeypatch.setattr(builder, "pack", lambda *a, **k: "wish")
    with pytest.raises(builder.NoAnswer, match="Tap the part"):
        builder.propose("fix", [], [], SimpleNamespace(lots={}, anchor=None), frozenset(), studio.referee.Verdict(ok=True, parts=0), {}, {}, True, None, lambda *a: None, lambda *a: None)


def test_a_real_kit_is_offered_before_something_is_made_up(con, scene, monkeypatch):
    kits = [{"id": "kit:7", "set_num": None, "title": "Mario Kart – Luigi & Mach 8", "theme": "", "author": "", "year": 2026, "pieces": 2235}, {"id": "kit:8", "set_num": "10497-1", "title": "Galaxy Explorer", "theme": "", "author": "", "year": 2022, "pieces": 1254},
            *({"id": f"kit:{k}", "set_num": None, "title": f"Race car {k}", "theme": "", "author": "", "year": 0, "pieces": 90} for k in range(20, 60))]
    monkeypatch.setattr(shelf, "listed", lambda con, q="", theme="", offset=0, limit=60: {"rows": [k for k in kits if q in f"{k['title']} {k['set_num']}".lower()]})
    for wish in ("Luigi's Mach 8 kart, bright green with fat tyres", "hey can you build luigi in his mach 8 kart", "set 10497", "the galaxy explorer"):
        assert shelf.meant(con, wish)["sure"], wish
    assert not shelf.meant(con, "a small green frog on a leaf")["sure"] and not shelf.meant(con, "something fun")["kits"]
    made = []
    monkeypatch.setattr(chat.shaper, "design", lambda what, *a, **k: made.append(what) or (_ for _ in ()).throw(builder.NoAnswer("no")))
    t = turn(con, scene, "build luigi in his mach 8 kart")
    assert "kit:7" in t.act("build", {"what": "a green kart"}) and not made
    t.act("build", {"what": "a green kart"})                 # asked again: then it is a design of its own
    assert made == ["a green kart"]


def test_it_remembers_what_came_out_well(con):
    def built(wish, good):
        con.execute("INSERT INTO designs (wish, reach, source, ok, bricks, script, tries) VALUES (?,'any','chat',1,40,'box(0,0,0,2,2,2,4)',?)", (wish, json.dumps([{"said": "A boat.", "script": "x", "critic": {"good": good}}])))
    built("a small sailboat", True)
    built("a sailboat with a flag", False)
    assert "sailboat" in shaper.remembered(con, "a colourful sailboat")[0][0] and not shaper.remembered(con, "a red castle")


def test_the_build_that_stands_there_is_taken_apart_and_built_again(con, scene):
    done = []
    t = turn(con, scene, "build it again please")
    t.hands.tell = done.append
    assert t.act("assemble", {"how": "build it"}).startswith("DONE")
    assert [e["value"] for e in done if e["type"] == "do"] == [{"want": "build", "again": True}]
    assert size(con, scene) == 30
    assert turn(con, None, "build it").act("assemble", {"how": "build it"}).startswith("FAILED")
