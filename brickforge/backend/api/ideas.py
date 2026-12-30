"""What else could the leftovers build? Counting in SQL, likeness in Qdrant."""
from __future__ import annotations

import re
import uuid
from collections import Counter

import httpx

from backend.ledger import borrow, ledger, omr

QDRANT = "http://127.0.0.1:6333"
COLLECTION = "brickforge_capabilities"
TRAITS = {
    "technic beams": r"technic (beam|brick|liftarm)", "pins": r"technic (pin|axle pin)|pin connector", "axles": r"^technic axle", "gears": r"gear", "hinges": r"hinge|turntable",
    "ball joints": r"ball|socket|towball", "clips and bars": r"clip|bar |handle", "slopes": r"slope", "curves": r"curved", "wedges": r"wedge", "brackets": r"bracket|studs? on", "wheels": r"wheel|tyre|tire",
    "windows": r"window|windscreen|canopy|glass|door", "tiles": r"^tile", "plates": r"^plate", "bricks": r"^brick", "round parts": r"round|cone|cylinder|dish", "arches": r"arch",
    "figures": r"minifig|torso|legs|head", "plants": r"plant|leaves|flower|tree", "wings": r"wing|tail|propeller|rotor|engine"}
_RX = {k: re.compile(v, re.I) for k, v in TRAITS.items()}
HUES = ("black", "white", "gray", "red", "blue", "green", "yellow", "orange", "brown", "tan", "trans")


def traits(rows) -> tuple[list[float], dict[str, int]]:
    """rows of (part name, colour name, count) -> (a vector of shares, the counts behind it)."""
    n, hue, total = Counter(), Counter(), 0
    for name, color, q in rows:
        total += q
        for k, rx in _RX.items():
            if rx.search(name or ""):
                n[k] += q
        for h in HUES:
            if h in (color or "").lower():
                hue[h] += q
    total = max(total, 1)
    v = [(n[k] / total) ** 0.5 for k in TRAITS] + [0.6 * (hue[h] / total) ** 0.5 for h in HUES]
    size = sum(x * x for x in v) ** 0.5 or 1
    return [x / size for x in v], dict(n)


def _set_rows(con, num):
    names = {}
    out = []
    for (part, color, _), q in ledger.set_contents(con, num, False).items():
        if part not in names:
            r = con.execute("SELECT name FROM cat_parts WHERE part_id=?", (part,)).fetchone()
            names[part] = r[0] if r else part
        out.append((names[part], con.execute("SELECT name FROM cat_colors WHERE id=?", (color,)).fetchone()[0], q))
    return out


def index(con, limit=None) -> int:
    """Puts every set that has an official model file into Qdrant, so an idea can be opened in the studio."""
    dim = len(TRAITS) + len(HUES)
    with httpx.Client(base_url=QDRANT, timeout=30) as q:
        have = q.get(f"/collections/{COLLECTION}")
        if have.status_code == 200 and have.json()["result"]["points_count"] > 0:
            return have.json()["result"]["points_count"]
        if have.status_code != 200:
            q.put(f"/collections/{COLLECTION}", json={"vectors": {"size": dim, "distance": "Cosine"}}).raise_for_status()
        points = []
        for num, info in list(omr.index().items())[:limit]:
            rows = _set_rows(con, num)
            if sum(r[2] for r in rows) < 20:
                continue
            v, n = traits(rows)
            points.append({"id": str(uuid.uuid5(uuid.NAMESPACE_URL, num)), "vector": v, "payload": {"set_num": num, "name": info["name"], "theme": info["theme"], "pieces": sum(r[2] for r in rows), "has": n}})
        for k in range(0, len(points), 200):
            q.put(f"/collections/{COLLECTION}/points", params={"wait": "true"}, json={"points": points[k:k + 200]}).raise_for_status()
        return len(points)


def recommend(con, anchor: str | None = None, prompt: str = "", max_borrow_sets=3, limit=12) -> list[dict]:
    """Sets like the leftovers, then the exact count: how much of each is really on the shelf, and which bags it would borrow from."""
    index(con)
    free = con.execute("SELECT c.name, k.name, SUM(v.qty_free) FROM v_leftovers v JOIN cat_parts c USING (part_id) JOIN cat_colors k ON k.id=v.color_id GROUP BY 1, 2").fetchall()
    if not free:
        return []
    vector, _ = traits([tuple(r) for r in free])
    owned = {r["set_num"] for r in con.execute("SELECT set_num FROM owned_sets")}
    total = ledger.leftover_total(con)
    words = [w for w in re.findall(r"[a-z]{3,}", prompt.lower()) if w not in ("the", "and", "for", "with", "build", "make", "from", "something")]
    with httpx.Client(base_url=QDRANT, timeout=30) as q:
        r = q.post(f"/collections/{COLLECTION}/points/search", json={"vector": vector, "limit": 400 if words else 90, "with_payload": True,
                   "filter": {"must": [{"key": "pieces", "range": {"lte": total}}]}})
        r.raise_for_status()
    out = []
    for hit in r.json()["result"]:
        p = hit["payload"]
        if p["set_num"] in owned or words and not any(w.rstrip("s") in f"{p['name']} {p['theme']}".lower() for w in words):
            continue
        need = [{"part_id": k[0], "color_id": k[1], "qty": n, "role": "core_structural"} for k, n in ledger.set_contents(con, p["set_num"], False).items()]
        got = borrow.find(con, need, anchor)
        have, bags = sum(x["qty"] for x in got["picks"] if x["how"] != "composite"), got["borrowed_from"]
        have += len({(x["for_part"], x["for_color"]) for x in got["picks"] if x["how"] == "composite"})
        if anchor and len(bags) > max_borrow_sets:
            continue
        lacks = Counter()
        for m in got["missing"]:
            lacks[next((k for k, rx in _RX.items() if rx.search(m["name"])), "other parts")] += m["qty"]
        exact = sum(x["qty"] for x in got["picks"] if x["how"] == "exact_match")
        out.append({"set_num": p["set_num"], "name": p["name"], "theme": p["theme"], "pieces": p["pieces"], "have": min(have, p["pieces"]), "exact": exact, "share": round(min(have, p["pieces"]) / p["pieces"], 3),
                    "borrowed_from": bags, "lacks": dict(lacks.most_common(4)), "likeness": round(hit["score"], 3)})
        if len(out) >= 40:
            break
    out.sort(key=lambda x: -x["share"])
    return out[:limit]
