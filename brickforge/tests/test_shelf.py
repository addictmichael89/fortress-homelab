import io
import zipfile

import pytest

from backend import paths
from backend.ledger import shelf


def model(parts, title="Thing"):
    return "\n".join([f"0 {title}", *(f"1 {c} {k * 40} 0 0 1 0 0 0 1 0 0 0 1 {p}.dat" for k, (p, c) in enumerate(parts))]).encode()


CAR = [("3001", 4)] * 6 + [("3003", 1)] * 5 + [("3020", 7)] * 4


@pytest.fixture
def shelf_con(con, tmp_path, monkeypatch):
    monkeypatch.setattr(paths, "SHARED", tmp_path)
    monkeypatch.setattr(shelf.omr, "index", lambda: {"6080-1": {"name": "King's Castle", "theme": "Castle"}})
    return con


def test_a_kit_from_two_places_is_listed_once(shelf_con):
    assert shelf.add(shelf_con, "A", "a/1", model(CAR), "Little car") == "new"
    assert shelf.add(shelf_con, "B", "b/1", model(CAR[1:] + CAR[:1]), "Small red car").startswith("same")          # other name, other order
    assert shelf.add(shelf_con, "B", "b/2", model([(p, 14) for p, _ in CAR]), "Yellow car").startswith("same")      # only repainted
    assert shelf.add(shelf_con, "B", "b/3", model([("3005", 4)] * 15), "Tower") == "new"
    titles = [r["title"] for r in shelf.listed(shelf_con)["rows"] if r["id"].startswith("kit:")]
    assert sorted(titles) == ["Little car", "Tower"]
    assert shelf.seen(shelf_con, "b/1") and not shelf.seen(shelf_con, "b/9")


def test_studio_files_open_and_junk_is_left_out(shelf_con):
    f = io.BytesIO()
    with zipfile.ZipFile(f, "w") as z:
        z.writestr("model.ldr", model(CAR))
    assert shelf.add(shelf_con, "S", "s/1", f.getvalue(), "Studio car") == "new"
    for k, junk in enumerate((b"<html>not found</html>", b"PK\x03\x04broken", b"", model(CAR[:2]), model([("nosuchpart", 4)] * 9 + CAR[:3]))):
        assert shelf.add(shelf_con, "S", f"s/junk{k}", junk, "Junk").startswith("left out")


def test_the_second_model_of_a_set_is_another_kit(shelf_con):
    assert shelf.add(shelf_con, "A", "a/1", model(CAR), "99183 Hobby Train [Model A]") == "new"
    assert shelf.add(shelf_con, "A", "a/2", model(CAR), "99183 Hobby Train [Model B] Caboose") == "new"
    assert shelf.add(shelf_con, "B", "b/2", model(CAR), "99183 Hobby Train [Model B] Caboose").startswith("same")


def test_likeness():
    assert shelf.likeness({"a": 4}, {"a": 4}) == 1
    assert shelf.likeness({"a": 4}, {"b": 4}) == 0
    assert shelf.likeness({"a": 4, "b": 4}, {"a": 4}) == 0.5


def test_a_nameless_file_gets_the_name_it_carries_inside(shelf_con):
    inside = b"0 Untitled\n0 Name: Old Plane.dat\n0 Author: MLCad\n" + model(CAR)
    assert shelf.add(shelf_con, "L", "l/1", inside, "Untitled") == "new"
    assert shelf.add(shelf_con, "L", "l/2", b"0 Name: x.ldr\n" + model([("3005", 4)] * 15), "Model T Ford") == "new"
    assert {(r["title"], r["author"]) for r in shelf.listed(shelf_con)["rows"] if r["id"].startswith("kit:")} == {("Old Plane", ""), ("Model T Ford", "")}


def test_stages_of_one_model_are_one_kit(shelf_con):
    assert shelf.add(shelf_con, "A", "p/3", model(CAR), "Clipper (Pass-3)") == "new"
    assert shelf.add(shelf_con, "A", "p/4", model(CAR + [("3004", 4)] * 6), "Clipper (Pass-4)") == "better"
    assert shelf.add(shelf_con, "A", "p/2", model(CAR[:12]), "Clipper v2").startswith("same")
    assert [(r["title"], r["pieces"]) for r in shelf.listed(shelf_con)["rows"] if r["id"].startswith("kit:")] == [("Clipper (Pass-4)", 21)]


def test_a_studio_file_is_read_from_its_full_version():
    """Studio keeps a rough LEGO Digital Designer copy next to the real model, and calls a brick with a sticker a part of its own."""
    import io
    import zipfile
    at = "1 4 {} -24 0 1 0 0 0 1 0 0 0 1 {}\n"
    pack = io.BytesIO()
    with zipfile.ZipFile(pack, "w") as z:
        z.writestr("model.lxfml", "<LXFML/>")
        z.writestr("model.ldr", "0 FILE x.ldr\n" + at.format(0, "3001.dat") + at.format(80, "mbABC_1.dat") + at.format(160, "bl_3001.dat"))
        z.writestr("CustomParts/mbABC_1.dat", "\ufeff0 FILE mbABC_1.dat\n1 16 0 0 0 1 0 0 0 1 0 0 0 1 3010.dat\n")
    text = shelf.text_of(pack.getvalue())
    assert [line.split()[-1] for line in text.splitlines() if line.startswith("1 ")] == ["3001.dat", "3010.dat", "3001.dat"]


def test_studios_second_copy_gets_ldraws_colours(monkeypatch):
    """model2.ldr counts colours BrickLink's way: 86 is light grey there and light brown to LDraw."""
    import io
    import zipfile
    monkeypatch.setattr(shelf, "_bricklink", lambda: {"86": "71", "11": "0", "1": "15"})
    row = "1 {} 0 0 0 1 0 0 0 1 0 0 0 1 {}\n"
    pack = io.BytesIO()
    with zipfile.ZipFile(pack, "w") as z:
        z.writestr("model.ldr", "0 FILE x.ldr\n" + row.format(71, "3001.dat"))
        z.writestr("model2.ldr", "0 FILE x.ldr\n" + "".join(row.format(c, "3001.dat") for c in (86, 11, 1)) + "0 FILE own.dat\n" + row.format(1, "3005.dat"))
    lines = [line.split() for line in shelf.text_of(pack.getvalue()).splitlines() if line.startswith("1 ")]
    assert [w[1] for w in lines] == ["71", "0", "15", "1"]


def test_a_kit_whose_file_is_gone_says_so(con, tmp_path, monkeypatch):
    monkeypatch.setattr(paths, "SHARED", tmp_path)
    kit = con.execute("INSERT INTO kits (title, theme, source, link, licence, file, pieces, print) VALUES ('Lost', 'x', 'x', 'lost', 'x', 'nowhere.mpd', 9, '{}')").lastrowid
    with pytest.raises(shelf.LedgerError, match="Lost is gone"):
        shelf.text(con, kit)


def test_a_shape_the_author_drew_comes_along_but_nothing_else_does(tmp_path, monkeypatch):
    from backend.canvas import parts as P
    monkeypatch.setattr(paths, "LDRAW", tmp_path)
    (tmp_path / "parts").mkdir()
    face = "3 16 0 0 0 10 0 0 0 0 10\n"
    draw = lambda name, text, **more: shelf._own_shape(name, {name: text, **more})  # noqa: E731
    assert draw("mbab12_2026_1.dat", f"0 wing\n{face}") == "mbab12_2026_1.dat"
    assert P.label("mbab12_2026_1") == "Wing (made by the author)"
    assert not draw("mbab14_2026_1.dat", face + "hello\n") and not draw("../mbab15_2026_1.dat", face)
    assert not draw("mbab16_2026_1.dat", face + "1 16 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n")            # a group of bricks is not a shape
    own = draw("3001.dat", face)
    assert own.startswith("mb") and own != "3001.dat"                                                 # a real part's number stays the real part's
    assert draw("mbab17_2026_1.dat", face + "1 16 0 0 0 1 0 0 0 1 0 0 0 1 ../../etc/passwd.dat\n")
    assert "passwd" not in (tmp_path / "parts" / "mbab17_2026_1.dat").read_text()
    draw("mbab18_2026_1.dat", "1 4 5 0 0 1 0 0 0 1 0 0 0 1 tip.dat\n", **{"tip.dat": face})
    assert "3 4 5.000 0 0 15.000" in (tmp_path / "parts" / "mbab18_2026_1.dat").read_text()


def test_printed_bricks_and_other_numbers_find_their_brick():
    from backend.canvas import parts as P
    assert P.twin("3068btex") == "3068b" and P.twin("bl_5414") == "5414" and P.twin("nosuchthing") is None
    assert P.known("2752") and P.label("2752").startswith("Slope Brick 33")


def test_a_hose_the_file_draws_becomes_a_part():
    ring = "".join(f"1 16 0 {k * 2} 0 4 0 0 0 2 0 0 0 4 4-4cyli.dat\n" for k in range(6))
    text = f"0 FILE car.ldr\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n1 0 0 -24 0 1 0 0 0 1 0 0 0 1 hose.ldr\n0 FILE hose.ldr\n{ring}"
    m = shelf.read_ldraw(shelf.shaped(text), shelf.P.known)
    assert len(m.parts) == 2 and not m.skipped
    slices = "".join(f"1 7 0 {k} 0 1 0 0 0 1 0 0 0 1 LS51.dat\n" for k in range(40))                  # the same between the bricks, drawn slice by slice
    m = shelf.read_ldraw(shelf.shaped(f"0 crane\n1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n{slices}1 4 0 0 80 1 0 0 0 1 0 0 0 1 3001.dat\n"), shelf.P.known)
    assert len(m.parts) == 3 and not m.skipped


def test_a_heap_is_not_listed_and_a_shaky_kit_says_so(con):
    for title, loose, of in (("Qheap", 0.9, "a"), ("Qshaky", 0.3, "a"), ("Qsound", 0.01, "a"), ("Qrenewed", 0.9, "older file")):
        con.execute("INSERT INTO kits (title, theme, source, link, licence, file, pieces, print, loose, loose_of) VALUES (?, 'x', 'x', ?, 'x', 'a', 9, '{}', ?, ?)", (title, title, loose, of))
    assert {r["title"]: r["shaky"] for r in shelf.listed(con, "q", limit=200)["rows"] if r["id"].startswith("kit:")} == {"Qshaky": True, "Qsound": False, "Qrenewed": False}


def test_a_string_of_plain_cylinders_between_bricks_is_one_part():
    colours = "".join(f"0 !COLOUR Own_{n} CODE {900 + n} VALUE #112233 EDGE #000000\n" for n in range(80))
    string = "".join(f"1 -1 {3 * n} 0 0 0 3 0 2 0 0 0 0 2 4-4cyli.dat\n" for n in range(9))
    m = shelf.read_ldraw(shelf.shaped(f"0 FILE a.ldr\n{colours}1 4 0 0 0 1 0 0 0 1 0 0 0 1 3001.dat\n{string}1 4 0 24 0 1 0 0 0 1 0 0 0 1 3001.dat\n"), shelf.P.known)
    assert not m.skipped and len(m.parts) == 3


def test_a_copy_of_a_brick_inside_the_file_is_not_taken_apart():
    own = "0 FILE 99999z.dat\n1 -1 0 0 0 1 0 0 0 1 0 0 0 1 stud2.dat\n1 -1 0 0 0 4 0 0 0 4 0 0 0 4 4-4cyli.dat\n1 -1 0 0 0 1 0 0 0 1 0 0 0 1 s\\inner.dat\n0 FILE s\\inner.dat\n4 -1 0 0 0 9 0 0 9 0 9 0 0 9\n"
    copy = "0 FILE 4-4edge.dat\n" + "1 -1 0 0 0 1 0 0 0 1 0 0 0 1 48\\1-4edge.dat\n" * 4 + "0 FILE stud2.dat\n1 -1 0 0 0 6 0 0 0 1 0 0 0 6 4-4edge.dat\n0 FILE 3001.dat\n1 -1 0 0 0 1 0 0 0 1 0 0 0 1 stud2.dat\n"
    edges = "0 FILE ring.dat\n1 16 0 0 0 6 0 0 0 1 0 0 0 6 4-4edge.dat\n"
    text = "0 FILE car.io\n" + "".join(f"1 4 0 {24 * k} 0 1 0 0 0 1 0 0 0 1 {p}\n" for k, p in enumerate(("3001.dat", "99999z.dat", "ring.dat", "3001.dat"))) + own + copy + edges
    m = shelf.read_ldraw(shelf.shaped(text), shelf.P.known)
    assert len(m.parts) == 3 and not m.skipped
    assert shelf.read_ldraw(shelf.shaped(shelf.shaped(text)), shelf.P.known).skipped == {}
