"""The ledger from a terminal: .venv/bin/python -m backend.ledger.cli --help"""
from __future__ import annotations

import argparse
import json
import sys

from backend.ledger import borrow, catalog, db, export, ledger


def _need(con, number: str) -> list[dict]:
    return [{"part_id": k[0], "color_id": k[1], "qty": q, "role": "shell"}
            for k, q in ledger.set_contents(con, ledger.resolve_set(con, number), include_spares=False).items()]


def main(argv=None) -> int:
    p = argparse.ArgumentParser(prog="brickforge", description=__doc__)
    sub = p.add_subparsers(dest="cmd", required=True)
    sub.add_parser("refresh", help="fetch Rebrickable's files (at most once a day) and load them")
    a = sub.add_parser("add-set", help="put sets on the shelf")
    a.add_argument("numbers", nargs="+")
    a.add_argument("--bin", help="label on the bag; SET-<number> if left out")
    a.add_argument("--no-spares", action="store_true")
    a.add_argument("--copies", type=int, default=1)
    a.add_argument("--sample", action="store_true", help="a try-out set nobody here owns")
    a = sub.add_parser("remove-set", help="take a set off the shelf")
    a.add_argument("number")
    sub.add_parser("inventory-report", help="every set: pieces owned and free")
    a = sub.add_parser("cross-set-diff", help="can the free parts build this set, and from which bags?")
    a.add_argument("number")
    a.add_argument("--anchor", help="the set to take from first")
    a = sub.add_parser("export-studio-xml", help="a BrickLink list of a set, or of all leftovers")
    a.add_argument("number", nargs="?")
    args = p.parse_args(argv)
    con = db.connect()
    db.init(con)
    try:
        if args.cmd == "refresh":
            got = catalog.refresh()
            print(json.dumps({"fetched": got, **(catalog.load(con) if got else {})}, indent=1))
        elif args.cmd == "add-set":
            for n in args.numbers:
                r = ledger.add_set(con, n, args.bin, not args.no_spares, args.copies, args.sample)
                print(f"{r['set_num']}  {r['name']} ({r['year']}): {r['pieces']} pieces in bag {r['bin_label']}")
        elif args.cmd == "remove-set":
            print(ledger.remove_set(con, args.number))
        elif args.cmd == "inventory-report":
            for r in ledger.report(con):
                print(f"{r['set_num']:<14}{r['pieces']:>6} owned {r['free']:>6} free  {r['bin_label']:<18}{r['name']}")
            print(f"{ledger.leftover_total(con)} free pieces in all")
        elif args.cmd == "cross-set-diff":
            r = borrow.find(con, _need(con, args.number), args.anchor)
            print(f"{sum(p['qty'] for p in r['picks'])} pieces found, {sum(m['qty'] for m in r['missing'])} missing")
            for s, q in sorted(r["borrowed_from"].items(), key=lambda t: -t[1]):
                print(f"  {q:>5} from {s}")
            for m in r["missing"][:40]:
                print(f"  missing {m['qty']}x {m['part_id']} {m['name']} (colour {m['color_id']})")
        else:
            rows = _need(con, args.number) if args.number else [
                dict(r) for r in con.execute("SELECT part_id, color_id, SUM(qty_free) AS qty FROM v_leftovers GROUP BY 1, 2")]
            print(export.bricklink_xml(con, rows), end="")
    except ledger.LedgerError as e:
        print(e, file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
