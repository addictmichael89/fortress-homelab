"""Milestone 1: three real sets, a build that takes five pieces, and the pool afterwards."""
import pytest
from backend.ledger import borrow, db, export, ledger

SETS = ("31039-1", "5867-1", "5766-1")


@pytest.fixture
def shelf(con):
    for s in SETS:
        ledger.add_set(con, s)
    return con


def free(con):
    return {r["lot_id"]: r["qty_free"] for r in con.execute("SELECT lot_id, qty_free FROM v_leftovers")}


def test_counts_match_the_box(shelf):
    for r in ledger.report(shelf):
        said = shelf.execute("SELECT num_parts FROM cat_sets WHERE set_num=?", (r["set_num"],)).fetchone()[0]
        counted = sum(ledger.set_contents(shelf, r["set_num"], False).values())
        assert counted == said, r["set_num"]
        assert r["pieces"] == r["free"] >= counted


def test_lock_and_teardown_restore_every_piece(shelf):
    before = free(shelf)
    pid = ledger.create_project(shelf, "smoke", SETS[0])
    lots = [r["lot_id"] for r in shelf.execute("SELECT lot_id FROM owned_lots ORDER BY qty_total DESC LIMIT 2")]
    with db.write(shelf):
        ledger.reserve(shelf, pid, {lots[0]: (3, "shell"), lots[1]: (2, "core_structural")})
    assert free(shelf) == before                       # a draft holds nothing back
    ledger.set_status(shelf, pid, "built_physical")
    after = free(shelf)
    assert sum(before.values()) - sum(after.values()) == 5
    assert before[lots[0]] - after.get(lots[0], 0) == 3
    ledger.set_status(shelf, pid, "draft")
    assert free(shelf) == before


def test_two_builds_cannot_lock_the_same_piece(shelf):
    lot, qty = shelf.execute("SELECT lot_id, qty_total FROM owned_lots LIMIT 1").fetchone()
    a, b = ledger.create_project(shelf, "a"), ledger.create_project(shelf, "b")
    for p in (a, b):
        with db.write(shelf):
            ledger.reserve(shelf, p, {lot: (qty, "shell")})
    ledger.set_status(shelf, a, "built_physical")
    with pytest.raises(ledger.LedgerError, match="Another build"):
        ledger.set_status(shelf, b, "built_physical")


def test_borrows_the_exact_piece_from_another_set(shelf):
    r = shelf.execute("SELECT part_id, color_id FROM owned_lots WHERE set_num=? AND (part_id, color_id) NOT IN "
                      "(SELECT part_id, color_id FROM owned_lots WHERE set_num=?) LIMIT 1", (SETS[1], SETS[0])).fetchone()
    got = borrow.find(shelf, [{"part_id": r["part_id"], "color_id": r["color_id"], "qty": 1, "role": "shell"}], SETS[0])
    assert got["complete"] and got["picks"][0]["how"] == "exact_match" and got["picks"][0]["borrowed"]


def test_hidden_part_may_change_colour_and_visible_may_not(con):
    ledger.add_loose(con, "BIN", [{"part_id": "3001", "color_id": 4, "qty": 1}])
    ask = lambda role: borrow.find(con, [{"part_id": "3001", "color_id": 1, "qty": 1, "role": role}], None)  # noqa: E731
    assert ask("core_structural")["picks"][0]["how"] == "color_swap"
    assert not ask("shell")["complete"]


def test_two_small_bricks_stand_in_for_a_big_one(con):
    ledger.add_loose(con, "BIN", [{"part_id": "3003", "color_id": 1, "qty": 2}, {"part_id": "3022", "color_id": 1, "qty": 9}])
    got = borrow.find(con, [{"part_id": "3001", "color_id": 1, "qty": 1, "role": "shell"}], None)
    assert got["complete"] and [p["part_id"] for p in got["picks"]] == ["3003", "3003"]
    assert {tuple(p["at"]) for p in got["picks"]} == {(0, 0, 2, 2), (0, 2, 2, 2)}


def test_mould_variant_counts_as_the_same_brick(con):
    ledger.add_loose(con, "BIN", [{"part_id": "3040a", "color_id": 4, "qty": 1}])
    got = borrow.find(con, [{"part_id": "3040b", "color_id": 4, "qty": 1, "role": "shell"}], None)
    assert got["complete"] and got["picks"][0]["how"] == "structural_swap"


def test_same_set_twice_is_refused_and_leaving_is_clean(shelf):
    with pytest.raises(ledger.LedgerError, match="already on the shelf"):
        ledger.add_set(shelf, "31039")
    ledger.remove_set(shelf, "31039-1")
    assert not shelf.execute("SELECT 1 FROM owned_lots WHERE set_num='31039-1'").fetchone()


def test_bricklink_list_uses_their_numbers(con):
    xml = export.bricklink_xml(con, [{"part_id": "3001", "color_id": 4, "qty": 2}])
    assert "<ITEMID>3001</ITEMID>" in xml and "<COLOR>5</COLOR>" in xml   # BrickLink's red is 5


def test_a_set_to_play_with_goes_on_the_shopping_list(con):
    ledger.add_set(con, SETS[0], is_sample=True)
    pid = ledger.create_project(con, "play", SETS[0])
    lot = con.execute("SELECT lot_id, part_id, color_id FROM owned_lots LIMIT 1").fetchone()
    rev = "r1"
    con.execute("INSERT INTO project_revisions (rev_id, project_id, mpd_path, summary, author) VALUES (?, ?, '', '', 'user')", (rev, pid))
    con.execute("INSERT INTO scene_instances (instance_id, rev_id, submodel, role, step_num, lot_id, part_id, ldraw_id, color_id, transform_12) VALUES ('b', ?, 'x', 'body', 1, ?, ?, 'x', ?, '')", (rev, *lot))
    assert sum(r["qty"] for r in export.to_buy(con, rev)) == 1
    ledger.set_mine(con, SETS[0], True)
    assert export.to_buy(con, rev) == []
