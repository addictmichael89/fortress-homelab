"""New designs, the nightly bucket, a set's loose bricks and the shopping list: all without the language model."""
import re
from datetime import date

import numpy as np
import pytest
from backend.agents import builder, examples, shaper
from backend.api import objects, studio
from backend.canvas import referee
from backend.canvas.canvas import Pool
from backend.ledger import bucket, export, ledger


def box(x, y, z, w, h, d, c):
    return {(x + i, y + j, z + k): c for i in range(w) for j in range(h) for k in range(d)}


def test_a_shape_becomes_sound_bricks_off_the_shelf(con):
    ledger.add_set(con, "10698-1")
    pool, look = studio.pool_for(con, None, []), shaper.colours(con)
    cells = box(0, 0, 0, 2, 2, 5, 71) | box(4, 0, 0, 2, 2, 5, 71) | box(0, 2, 0, 6, 3, 5, 4) | {(1, 4, 0): 0, (4, 4, 0): 0}
    bricks, v, _ = shaper.assemble(cells, pool, look)
    assert v.ok and all(b.lot_id is not None for b in bricks)
    used = {}
    for b in bricks:
        used[b.lot_id] = used.get(b.lot_id, 0) + 1
    assert all(n <= pool.lots[k]["qty_free"] for k, n in used.items())
    assert sum(np.prod(shaper.SIZES[b.ldraw_id]) for b in bricks) == len(cells)


def test_a_loose_part_slides_over_and_too_much_of_a_colour_is_named(con):
    look = shaper.colours(con)
    cells = shaper.check(box(0, 0, 0, 4, 4, 4, 4) | box(8, 5, 0, 2, 2, 2, 15))
    assert len(cells) == 72 and not shaper._apart(cells)
    ledger.add_set(con, "10698-1")
    with pytest.raises(shaper.Unbuildable, match="Paint the big parts in another colour"):
        shaper.assemble(box(0, 0, 0, 9, 7, 9, 15), studio.pool_for(con, None, []), look)


def test_any_brick_makes_a_shopping_list(con, tmp_path, monkeypatch):
    monkeypatch.setattr("backend.paths.PROJECTS", tmp_path)
    made = studio.create(con, "Dream", None)
    new, v, _ = shaper.assemble(box(0, 0, 0, 6, 4, 6, 1), Pool([]), shaper.colours(con), "any")
    assert v.ok
    got = objects.stand(con, made["project_id"], made["rev_id"], [], "Block", [("Block", new)], author="agent_core")
    rows = export.to_buy(con, got["rev_id"])
    assert sum(r["qty"] for r in rows) == len(new)
    assert "Shopping list" in export.pick_html(con, got["rev_id"], "Dream", True) and "<MINQTY>" in export.bricklink_xml(con, rows)


def test_a_night_brings_new_pieces_once(con):
    for table, what in (("allocations", "lot_id IN (SELECT lot_id FROM owned_lots WHERE set_num='BUCKET')"), ("owned_lots", "set_num='BUCKET'"), ("owned_sets", "set_num='BUCKET'"), ("bucket_nights", "1")):
        con.execute(f"DELETE FROM {table} WHERE {what}")        # the copied ledger may have had this very night already
    ledger.add_set(con, "10698-1")
    had = {r[0] for r in con.execute("SELECT part_id FROM owned_lots")}
    got = bucket.fill(con, date(2026, 12, 29))
    assert got["kinds"] >= 12 and bucket.fill(con, date(2026, 12, 29)) is None
    fresh = {r[0] for r in con.execute("SELECT part_id FROM owned_lots WHERE set_num='BUCKET'")} - set(bucket.PLAIN)
    assert len(fresh) == got["kinds"] and not fresh & had
    n = con.execute("SELECT SUM(qty_total) FROM owned_lots WHERE set_num='BUCKET'").fetchone()[0]
    assert bucket.fill(con, date(2026, 12, 30))["pieces"] + n == con.execute("SELECT SUM(qty_total) FROM owned_lots WHERE set_num='BUCKET'").fetchone()[0]


def test_all_the_bricks_of_a_set_lie_on_the_table(con, tmp_path, monkeypatch):
    monkeypatch.setattr("backend.paths.PROJECTS", tmp_path)
    ledger.add_set(con, "5867-1")
    made = studio.create(con, "Tray", "5867-1")
    got = objects.drop(con, made["project_id"], made["rev_id"], [{"kind": "bricks", "set_num": "5867-1", "id": None}], [0, 0, 0], None)
    now = studio.bricks_of(con, got["rev_id"])
    assert len(now) == con.execute("SELECT SUM(qty_total) FROM owned_lots WHERE ldraw_id IS NOT NULL").fetchone()[0]
    v = referee.judge(now)
    assert v.ok, v.says()[:400]


def test_a_car_gets_real_wheels_and_sloped_edges(con):
    look = shaper.colours(con)
    car = box(0, 0, 0, 6, 1, 14, 4) | box(1, 1, 1, 4, 1, 12, 4) | box(1, 1, 6, 4, 2, 5, 4) | box(1, 2, 6, 4, 1, 1, 0)
    bricks, v, _ = shaper.assemble(car, Pool([]), look, "any", [3, 10], [])
    assert v.ok, v.says()
    kinds = [b.ldraw_id for b in bricks]
    assert (kinds.count("2926"), kinds.count("6014b"), kinds.count("87697")) == (2, 4, 4)
    assert sum(k in shaper.SLOPES.values() for k in kinds) >= 6
    with pytest.raises(shaper.Unbuildable, match="4, 6 or 8 wide"):
        shaper.assemble(box(0, 0, 0, 5, 1, 12, 4), Pool([]), look, "any", [2, 9])


@pytest.mark.parametrize("name, text", [(e[0], e[2]) for e in examples.EXAMPLES], ids=[e[0] for e in examples.EXAMPLES])
def test_every_example_can_be_built(con, name, text):
    got = builder.run_script(re.search(r"```python\n(.*?)```", text, re.S)[1], {}, "backend.agents.shape_sandbox")
    assert got["ok"], got
    bricks, v, _ = shaper.assemble({(x, y, z): c for x, y, z, c in got["cells"]}, Pool([]), shaper.colours(con), "any", got["axles"], got["smooth"])
    assert v.ok and len(bricks) > 20
    assert examples.closest(name)[0][0] == name
