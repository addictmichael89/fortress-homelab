"""The Creative bucket: every night a hand of new pieces to play with, chosen from what LEGO really made and the shelf does not hold.

These pieces are not in the house. They carry the try-out mark, so a build that uses them shows them on its shopping list.
"""
from __future__ import annotations

import random
from datetime import date

from backend.canvas import parts as P
from backend.ledger import db

SET, LABEL = "BUCKET", "Creative bucket"
KINDS, COLOURS = 18, 3
# A night has a theme, so that its pieces go together. (name, words in a part's name or category, colours that suit it)
NIGHTS = [
    ("Garage night", ("wheel", "tyre", "mudguard", "windscreen", "steering", "grille", "slope curved", "curved", "vehicle"), (0, 4, 71, 72, 15, 47)),
    ("Garden night", ("plant", "flower", "leaves", "tree", "fence", "round", "petal", "animal"), (2, 10, 288, 70, 14, 29)),
    ("Castle night", ("arch", "tower", "wall", "fence", "cone", "door", "window", "masonry", "palisade"), (71, 72, 28, 70, 320, 297)),
    ("Space night", ("dish", "antenna", "wedge", "wing", "engine", "cockpit", "cone", "bar", "clip"), (15, 72, 1, 41, 0, 25)),
    ("Robot night", ("ball joint", "hinge", "socket", "technic", "gear", "clip", "bracket", "turntable"), (72, 0, 71, 14, 272, 179)),
    ("Town night", ("window", "door", "tile", "panel", "stairs", "lamp", "bracket", "brick special"), (19, 308, 378, 15, 484, 47)),
    ("Smooth night", ("tile", "curved", "slope", "round", "dome", "cylinder", "quarter"), (322, 323, 29, 191, 15, 85)),
]
PLAIN = ("3001", "3003", "3004", "3010", "3020", "3023", "3622", "3710")          # and always some honest bricks in the night's colours
SKIP = "name LIKE '%Duplo%' OR name LIKE '%Sticker%' OR name LIKE 'Minifig%' OR name LIKE '%Non-%' OR name LIKE '%Quatro%' OR name LIKE '%Primo%' OR name LIKE '%Modulex%' OR name LIKE '%Znap%' OR name LIKE '%Clikits%' OR name LIKE '%Large Buildable%'"


def nights(con, last=14) -> list[dict]:
    return [dict(r) for r in con.execute("SELECT * FROM bucket_nights ORDER BY night DESC LIMIT ?", (last,))]


def fill(con, night: date | None = None) -> dict | None:
    """Adds one night's pieces; a night that was done already gives None."""
    night = night or date.today()
    key = night.isoformat()
    if con.execute("SELECT 1 FROM bucket_nights WHERE night=?", (key,)).fetchone():
        return None
    theme, words, colours = NIGHTS[night.toordinal() % len(NIGHTS)]
    rnd = random.Random(key)
    known = " OR ".join("LOWER(c.name || ' ' || k.name) LIKE ?" for _ in words)
    rows = con.execute(
        f"""SELECT c.part_id, c.name, c.ldraw_id, COUNT(DISTINCT i.set_num) AS sets FROM cat_inventory_parts p JOIN cat_inventories i ON i.id=p.inventory_id
            JOIN cat_parts c USING (part_id) JOIN cat_categories k ON k.id=c.cat_id
            WHERE c.ldraw_id IS NOT NULL AND c.part_id=c.ldraw_id AND ({known}) AND c.cat_id NOT IN (SELECT id FROM cat_categories WHERE {SKIP})
              AND c.name NOT LIKE '%print%' AND c.name NOT LIKE '%sticker%'
              AND c.struct_root NOT IN (SELECT c2.struct_root FROM owned_lots o JOIN cat_parts c2 USING (part_id))
            GROUP BY c.part_id HAVING sets >= 25 ORDER BY sets DESC LIMIT 220""", [f"%{w}%" for w in words]).fetchall()
    # Popular pieces come up more often, but not every night the same.
    pool = sorted(rows, key=lambda r: rnd.random() ** (1 / (r["sets"] ** 0.5)), reverse=True)
    picks, kinds = [], []
    for r in pool:
        if len(kinds) >= KINDS:
            break
        if not P.known(r["ldraw_id"]):
            continue
        made = [x["color_id"] for x in con.execute("SELECT p.color_id, SUM(p.qty) AS n FROM cat_inventory_parts p WHERE p.part_id=? AND p.color_id BETWEEN 0 AND 1100 GROUP BY 1 ORDER BY 2 DESC LIMIT 14", (r["part_id"],))]
        if not made:
            continue
        good = [c for c in made if c in colours] or made[:2]
        kinds.append(r)
        picks += [(r["part_id"], r["ldraw_id"], c, 4 if len(good) > 1 else 6) for c in good[:COLOURS]]
    for part in rnd.sample(PLAIN, 4):
        for c in [c for c in colours if con.execute("SELECT 1 FROM cat_inventory_parts WHERE part_id=? AND color_id=? LIMIT 1", (part, c)).fetchone()][:2]:
            picks.append((part, part, c, 8))
    with db.write(con):
        con.execute("INSERT OR IGNORE INTO owned_sets (set_num, name, bin_label, is_sample) VALUES (?,?,?,1)", (SET, LABEL, LABEL))
        con.executemany("INSERT INTO owned_lots (set_num, part_id, ldraw_id, color_id, qty_total, bin_label) VALUES (?,?,?,?,?,?) "
                        "ON CONFLICT (set_num, part_id, color_id, is_spare) DO UPDATE SET qty_total = qty_total + excluded.qty_total", [(SET, p, ld, c, n, LABEL) for p, ld, c, n in picks])
        con.execute("INSERT INTO bucket_nights (night, theme, kinds, pieces) VALUES (?,?,?,?)", (key, theme, len(kinds), sum(p[3] for p in picks)))
    return {"night": key, "theme": theme, "kinds": len(kinds), "pieces": sum(p[3] for p in picks), "names": [r["name"] for r in kinds], "ldraw": sorted({p[1] for p in picks})}
