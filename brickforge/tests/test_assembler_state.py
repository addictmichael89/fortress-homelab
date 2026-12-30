import numpy as np
import pytest

from backend.assembler import state


@pytest.fixture
def con(tmp_path):
    return state.connect(tmp_path / "a.sqlite")


def brick(k):
    return {"part": "3001", "ldraw": "3001", "color": 4, "pos": (0, -24 * k, 0), "rot": np.eye(3), "snaps": 8, "looks": 0.9, "by": "script"}


def start(con, steps=900):
    return state.begin(con, "p", "4184-1", "Black Pearl", {"pieces": 804, "looks": "a black pirate ship"}, [{"number": k + 1, "section": "hull" if k < 400 else "masts"} for k in range(steps)])


def test_goes_on_from_the_step_that_was_cut_off(con, tmp_path):
    run = start(con)
    for step in range(3):
        state.lay(con, run, step, 0, [brick(step)])
        state.finish_step(con, run, step, [45, 325, 35], 0.9)
    state.lay(con, run, 3, 0, [brick(3)])              # the machine stops before this step is finished
    con.close()
    again = state.connect(tmp_path / "a.sqlite")
    assert state.resume(again, run) == 3
    assert [b["step"] for b in state.bricks(again, run)] == [0, 1, 2]


def test_a_spurt_is_saved_whole_or_not_at_all(con):
    run = start(con)
    with pytest.raises(KeyError):
        state.lay(con, run, 0, 0, [brick(0), {"part": "x"}])
    assert state.bricks(con, run) == []


def test_the_goal_never_changes_and_the_prompt_does_not_grow(con):
    run = start(con)
    first, early = state.goal_card(state.get(con, run)), state.where_card(con, state.get(con, run), 0)
    for step in range(700):
        state.finish_step(con, run, step, None, 0.9, "a mast stands")
    r = state.get(con, run)
    assert state.goal_card(r) == first and "Black Pearl" in first and "hull (steps 1-400); masts (steps 401-900)" in first
    assert "step 701 of 900, in masts" in state.where_card(con, r, 700)
    assert len(state.where_card(con, r, 700)) < len(early) + 60


def test_a_brick_waits_for_something_to_click_onto():
    from backend.assembler import run
    from backend.canvas.model import Brick
    tower = [Brick(f"t{k}", "3001", "3001", 4, np.array([0, -24.0 * k, 0]), np.eye(3), "tower", step=5 - k) for k in range(5)]      # the book's steps go from the top down
    alone = [Brick("far", "3001", "3001", 1, np.array([400.0, 0, 0]), np.eye(3), "far", step=2)]
    mates = run.neighbours(tower + alone)
    assert mates["t2"] == {"t1", "t3"} and mates["far"] == set()
    line, starts = run.order(tower + alone, mates)
    assert starts == 2 and len(line) == 6
    seen = set()
    for b in line:
        assert not seen or b.id == "far" or mates[b.id] & seen or line.index(b) == 0
        seen.add(b.id)


def test_a_spurt_stays_small():
    from backend.assembler import run
    from backend.canvas.model import Brick
    small = [Brick(f"s{k}", "3005", "3005", 4, np.array([20.0 * k, 0, 0]), np.eye(3), "mast" if k > 20 else "hull", step=1 + k // 9) for k in range(30)]
    big = [Brick("b", "3811", "3811", 4, np.zeros(3), np.eye(3), "hull", step=1)]
    plan = run.spurts(small + big)
    assert [i for s in plan for i in s["ids"]] == [b.id for b in small + big]
    assert max(s["weight"] for s in plan) <= run.MOST
