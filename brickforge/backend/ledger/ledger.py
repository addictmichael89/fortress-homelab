"""Owning sets, reserving parts, giving them back."""
from __future__ import annotations

import uuid

from backend.ledger import db

STATUSES = ("draft", "built_digital", "built_physical")
LOCKED = ("built_digital", "built_physical")


class LedgerError(ValueError):
    """A request the ledger refuses, in words a person can act on."""


def set_contents(con, set_num: str, include_spares=True) -> dict[tuple[str, int, int], int]:
    """(part, colour, spare) -> how many come in the box, with its minifigures and the sets inside it."""
    out: dict[tuple[str, int, int], int] = {}

    def add(num, times, depth):
        if depth > 6:
            return
        inv = con.execute("SELECT id FROM cat_inventories WHERE set_num=? ORDER BY version LIMIT 1", (num,)).fetchone()
        if not inv:
            return
        for r in con.execute("SELECT part_id, color_id, qty, is_spare FROM cat_inventory_parts WHERE inventory_id=?", (inv["id"],)):
            if r["is_spare"] and not include_spares:
                continue
            key = (r["part_id"], r["color_id"], r["is_spare"])
            out[key] = out.get(key, 0) + r["qty"] * times
        for r in con.execute("SELECT fig_num AS n, qty FROM cat_inventory_minifigs WHERE inventory_id=? "
                             "UNION ALL SELECT set_num, qty FROM cat_inventory_sets WHERE inventory_id=?", (inv["id"], inv["id"])).fetchall():
            add(r["n"], times * r["qty"], depth + 1)

    add(set_num, 1, 0)
    return out


def resolve_set(con, set_num: str) -> str:
    set_num = set_num.strip()
    for n in (set_num, f"{set_num}-1"):
        if con.execute("SELECT 1 FROM cat_sets WHERE set_num=?", (n,)).fetchone():
            return n
    raise LedgerError(f"Set {set_num} is not in the Rebrickable catalogue. Check the number on the box.")


def search_sets(con, q: str, limit: int) -> list[dict]:
    """Sets whose number starts like this, else sets with these words in their name or theme."""
    words = [w for w in "".join(ch if ch.isalnum() or ch == "-" else " " for ch in q).split() if w][:6]
    if not words:
        return []
    rows = con.execute("SELECT s.*, t.name AS theme FROM cat_sets s LEFT JOIN cat_themes t ON t.id=s.theme_id WHERE s.set_num LIKE ? ORDER BY length(s.set_num), s.set_num LIMIT ?", (f"{words[0]}%", limit)).fetchall()
    if not rows:
        rows = con.execute("SELECT s.*, t.name AS theme FROM fts_sets f JOIN cat_sets s USING (set_num) LEFT JOIN cat_themes t ON t.id=s.theme_id WHERE fts_sets MATCH ? AND s.num_parts > 5 ORDER BY rank LIMIT ?",
                           (" ".join(f'"{w}"*' for w in words), limit)).fetchall()
    return [dict(r) for r in rows]


def set_mine(con, set_num: str, mine: bool):
    """Whether a set on the shelf is really in the house."""
    with db.write(con):
        if set_num == "BUCKET" or not con.execute("UPDATE owned_sets SET is_sample=? WHERE set_num=?", (int(not mine), set_num)).rowcount:
            raise LedgerError(f"{set_num} is not a set on the shelf.")


def add_set(con, set_num: str, bin_label: str | None = None, include_spares=True, copies=1, is_sample=False) -> dict:
    """Puts a set on the shelf. A set that is already there is refused, so no part is counted twice by a second click."""
    num = resolve_set(con, set_num)
    contents = set_contents(con, num, include_spares)
    if not contents:
        raise LedgerError(f"Rebrickable has no parts list for {num}.")
    info = con.execute("SELECT * FROM cat_sets WHERE set_num=?", (num,)).fetchone()
    label = bin_label or f"SET-{num.removesuffix('-1')}"
    with db.write(con):
        if con.execute("SELECT 1 FROM owned_sets WHERE set_num=?", (num,)).fetchone():
            raise LedgerError(f"{num} is already on the shelf. For a second copy, use copies=2 when adding it.")
        con.execute("INSERT INTO owned_sets (set_num, name, year, img_url, bin_label, is_sample) VALUES (?,?,?,?,?,?)",
                    (num, info["name"], info["year"], info["img_url"], label, int(is_sample)))
        con.executemany(
            "INSERT INTO owned_lots (set_num, part_id, ldraw_id, color_id, is_spare, qty_total, bin_label) "
            "VALUES (?, ?, (SELECT ldraw_id FROM cat_parts WHERE part_id=?), ?, ?, ?, ?)",
            [(num, p, p, c, s, q * copies, label) for (p, c, s), q in contents.items()])
    return {"set_num": num, "name": info["name"], "year": info["year"], "bin_label": label, "lots": len(contents),
            "pieces": sum(contents.values()) * copies}


def add_loose(con, bin_label: str, rows: list[dict]) -> dict:
    """Loose parts in a named bin: rows of part_id, color_id, qty. Adding to a bin again adds to its counts."""
    for r in rows:
        if not con.execute("SELECT 1 FROM cat_parts WHERE part_id=?", (r["part_id"],)).fetchone():
            raise LedgerError(f"Part {r['part_id']} is not in the catalogue.")
        if not con.execute("SELECT 1 FROM cat_colors WHERE id=?", (r["color_id"],)).fetchone():
            raise LedgerError(f"Colour {r['color_id']} is not in the catalogue.")
        if int(r["qty"]) < 1:
            raise LedgerError("A loose part needs a count of at least 1.")
    with db.write(con):
        con.execute("INSERT OR IGNORE INTO owned_sets (set_num, name, bin_label) VALUES (?, ?, ?)", (bin_label, f"Loose parts: {bin_label}", bin_label))
        for r in rows:
            con.execute(
                "INSERT INTO owned_lots (set_num, part_id, ldraw_id, color_id, qty_total, bin_label) "
                "VALUES (?, ?, (SELECT ldraw_id FROM cat_parts WHERE part_id=?), ?, ?, ?) "
                "ON CONFLICT (set_num, part_id, color_id, is_spare) DO UPDATE SET qty_total = qty_total + excluded.qty_total",
                (bin_label, r["part_id"], r["part_id"], r["color_id"], int(r["qty"]), bin_label))
    return {"set_num": bin_label, "lots": len(rows), "pieces": sum(int(r["qty"]) for r in rows)}


def remove_set(con, set_num: str) -> dict:
    """Takes a set off the shelf, unless a project still uses its parts."""
    with db.write(con):
        used = con.execute("SELECT DISTINCT p.name FROM allocations a JOIN owned_lots o USING (lot_id) JOIN projects p USING (project_id) "
                           "WHERE o.set_num=?", (set_num,)).fetchall()
        if used:
            raise LedgerError(f"{set_num} cannot leave: its parts are in {', '.join(r['name'] for r in used)}.")
        con.execute("UPDATE scene_instances SET lot_id=NULL WHERE lot_id IN (SELECT lot_id FROM owned_lots WHERE set_num=?)", (set_num,))
        con.execute("DELETE FROM borrow_events WHERE lot_id IN (SELECT lot_id FROM owned_lots WHERE set_num=?)", (set_num,))
        n = con.execute("DELETE FROM owned_lots WHERE set_num=?", (set_num,)).rowcount
        if not con.execute("DELETE FROM owned_sets WHERE set_num=?", (set_num,)).rowcount and not n:
            raise LedgerError(f"{set_num} is not on the shelf.")
    return {"set_num": set_num, "lots_removed": n}


def create_project(con, name: str, primary_set: str | None = None) -> str:
    if not name.strip():
        raise LedgerError("A project needs a name.")
    pid = uuid.uuid4().hex[:12]
    with db.write(con):
        con.execute("INSERT INTO projects (project_id, name, status, primary_set) VALUES (?,?,'draft',?)", (pid, name.strip(), primary_set))
    return pid


def reserve(con, project_id: str, want: dict[int, tuple[int, str]]) -> None:
    """Makes the project's reservations exactly `want` (lot -> count, role). Runs inside the caller's write()."""
    status = con.execute("SELECT status FROM projects WHERE project_id=?", (project_id,)).fetchone()
    if status is None:
        raise LedgerError("No such project.")
    con.execute("DELETE FROM allocations WHERE project_id=?", (project_id,))
    if want:
        free = {r["lot_id"]: r["qty_free"] for r in con.execute(
            f"SELECT lot_id, qty_free FROM v_leftovers WHERE lot_id IN ({','.join('?' * len(want))})", list(want))}
        for lot, (qty, _) in want.items():
            if qty > free.get(lot, 0):
                r = con.execute("SELECT part_id, bin_label FROM owned_lots WHERE lot_id=?", (lot,)).fetchone()
                raise LedgerError(f"Not enough {r['part_id']} in {r['bin_label']}: {qty} wanted, {free.get(lot, 0)} free." if r else f"No lot {lot}.")
        con.executemany("INSERT INTO allocations VALUES (?,?,?,?)", [(project_id, lot, q, role) for lot, (q, role) in want.items()])


def set_status(con, project_id: str, status: str) -> dict:
    """Locks a build (its parts leave the pool) or takes it back to draft (they return)."""
    if status not in STATUSES:
        raise LedgerError(f"Status is one of {', '.join(STATUSES)}.")
    with db.write(con):
        p = con.execute("SELECT status FROM projects WHERE project_id=?", (project_id,)).fetchone()
        if not p:
            raise LedgerError("No such project.")
        if status in LOCKED and p["status"] == "draft":
            # another build may have taken the parts since this draft was drawn
            short = con.execute(
                "SELECT o.part_id, o.bin_label, a.qty_used, COALESCE(v.qty_free, 0) AS free FROM allocations a JOIN owned_lots o USING (lot_id) "
                "LEFT JOIN v_leftovers v USING (lot_id) WHERE a.project_id=? AND a.qty_used > COALESCE(v.qty_free, 0)", (project_id,)).fetchall()
            if short:
                raise LedgerError("Another build holds these parts now: " + "; ".join(
                    f"{r['part_id']} in {r['bin_label']} ({r['qty_used']} wanted, {r['free']} free)" for r in short[:6]))
        con.execute("UPDATE projects SET status=? WHERE project_id=?", (status, project_id))
    return {"project_id": project_id, "status": status, "leftover_pieces": leftover_total(con)}


def leftover_total(con) -> int:
    return con.execute("SELECT COALESCE(SUM(qty_free), 0) FROM v_leftovers").fetchone()[0]


def report(con) -> list[dict]:
    return [dict(r) for r in con.execute(
        "SELECT s.set_num, s.name, s.year, s.img_url, s.bin_label, s.is_sample, COUNT(o.lot_id) AS lots, COALESCE(SUM(o.qty_total),0) AS pieces, "
        "COALESCE(SUM(v.qty_free),0) AS free FROM owned_sets s LEFT JOIN owned_lots o USING (set_num) LEFT JOIN v_leftovers v ON v.lot_id=o.lot_id "
        "GROUP BY s.set_num ORDER BY s.is_sample, s.added_at, s.set_num")]
