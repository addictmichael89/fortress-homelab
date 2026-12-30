"""Writes a build out: a BrickLink list and a pick list sorted by bag."""
from __future__ import annotations

from collections import defaultdict
from html import escape as html
from xml.sax.saxutils import escape


def bricklink_xml(con, rows: list[dict]) -> str:
    """rows: part_id, color_id, qty. The upload format of BrickLink wanted lists, which Studio also reads."""
    out = ["<INVENTORY>"]
    for r in rows:
        bl = con.execute("SELECT ext_id FROM cat_part_map WHERE part_id=? AND ext='BL' LIMIT 1", (r["part_id"],)).fetchone()
        color = con.execute("SELECT bl_id FROM cat_colors WHERE id=?", (r["color_id"],)).fetchone()
        shade = f"<COLOR>{color[0]}</COLOR>" if color and color[0] is not None else ""
        out.append(f"<ITEM><ITEMTYPE>P</ITEMTYPE><ITEMID>{escape(bl[0] if bl else r['part_id'])}</ITEMID>{shade}<MINQTY>{r['qty']}</MINQTY></ITEM>")
    return "\n".join([*out, "</INVENTORY>"]) + "\n"


def pick_rows(con, rev_id: str) -> dict[str, list[dict]]:
    """bag -> the parts to take out of it."""
    bins: dict[str, list[dict]] = defaultdict(list)
    for r in con.execute(
            "SELECT COALESCE(o.bin_label, 'NOT OWNED') AS bin, i.part_id, i.ldraw_id, i.color_id, c.name, k.name AS color, k.rgb, COUNT(*) AS qty, o.set_num "
            "FROM scene_instances i LEFT JOIN owned_lots o USING (lot_id) LEFT JOIN cat_parts c ON c.part_id=i.part_id "
            "LEFT JOIN cat_colors k ON k.id=i.color_id WHERE i.rev_id=? GROUP BY bin, i.part_id, i.color_id ORDER BY bin, k.name, c.name", (rev_id,)):
        bins[r["bin"]].append(dict(r))
    return dict(bins)


def to_buy(con, rev_id: str) -> list[dict]:
    """What a build needs that is not in the house: parts nobody owns, and those of try-out sets and the Creative bucket."""
    return [dict(r) for r in con.execute(
        "SELECT i.part_id, i.color_id, COALESCE(c.name, i.part_id) AS name, k.name AS color, k.rgb, COUNT(*) AS qty FROM scene_instances i LEFT JOIN owned_lots o USING (lot_id) "
        "LEFT JOIN owned_sets s ON s.set_num=o.set_num LEFT JOIN cat_parts c ON c.part_id=i.part_id LEFT JOIN cat_colors k ON k.id=i.color_id "
        "WHERE i.rev_id=? AND i.part_id<>'with the figure' AND (i.lot_id IS NULL OR s.is_sample=1) GROUP BY 1, 2 ORDER BY qty DESC, name", (rev_id,))]


def pick_html(con, rev_id: str, title: str, buy=False) -> str:
    """A page to print or tick off on the phone: one section a bag, so each bag is opened once. With `buy`, only what is not in the house."""
    bins = ({"To buy": rows} if (rows := to_buy(con, rev_id)) else {}) if buy else pick_rows(con, rev_id)
    kind = "Shopping list" if buy else "Pick list"
    total = sum(r["qty"] for rows in bins.values() for r in rows)
    body = []
    for label, rows in bins.items():
        body.append(f"<section><h2>{html(label)} <small>{sum(r['qty'] for r in rows)} pieces</small></h2><ul>")
        for r in rows:
            body.append(f"<li><label><input type=checkbox><b>{r['qty']}×</b><i style='background:#{r['rgb'] or '888888'}'></i>"
                        f"<span>{html(r['name'] or r['part_id'])}<small>{html(r['color'] or '')} · {html(r['part_id'])}</small></span></label></li>")
        body.append("</ul></section>")
    return f"""<!doctype html><html lang=en><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1">
<title>{kind}: {html(title)}</title><style>
body{{font:15px/1.4 system-ui,sans-serif;margin:0 auto;padding:24px;max-width:1000px;color:#16181d;background:#fff}}h1{{margin:0;font-size:24px}}
h2{{font-size:17px;border-bottom:2px solid #16181d;padding-bottom:4px;margin:26px 0 8px}}small{{color:#5b6270;font-weight:400;display:block;font-size:12px}}h2 small{{display:inline}}
ul{{list-style:none;margin:0;padding:0;display:grid;grid-template-columns:repeat(auto-fill,minmax(290px,1fr));gap:2px 16px}}li{{break-inside:avoid}}
label{{display:flex;align-items:center;gap:10px;padding:5px 0}}b{{min-width:30px;font-variant-numeric:tabular-nums}}i{{width:26px;height:20px;border-radius:4px;border:1px solid #0004;flex:none}}
input{{width:20px;height:20px;flex:none}}input:checked~*{{opacity:.35}}</style>
<h1>{html(title)}</h1><small>{(f'{total} pieces to buy. The BrickLink file in the Export menu puts them all on a wanted list at once.' if total else 'Nothing to buy: every brick is in the house.') if buy else f'{total} pieces from {len(bins)} bags'}</small>{''.join(body)}</html>"""
