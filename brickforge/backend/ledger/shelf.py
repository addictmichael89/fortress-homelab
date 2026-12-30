"""One long list of every kit that can be opened in 3D. Files from many places go in through `add`; a kit that is already there is not listed again."""
from __future__ import annotations

import hashlib
import io
import json
import math
import re
import zipfile
from collections import Counter
from functools import lru_cache
from itertools import islice

import numpy as np

from backend import paths
from backend.canvas import parts as P
from backend.canvas.lxf import ldraw_text
from backend.canvas.model import read_ldraw
from backend.ledger import db, omr
from backend.ledger.ledger import LedgerError

FEWEST, MOST = 5, 12_000               # bricks in a kit
ALIKE = 0.9                            # this much of the same parts is the same kit
OTHER = re.compile(r"\b(alternat\w*|alt|[b-z][- ]?model|model[- ]?[b-z]|moc|mod|modified|remake|custom)\b", re.I)
STUDIO = b"soho0909"                    # every Studio file is wrapped with this word; LDraw's wiki gives it (https://wiki.ldraw.org/wiki/IO)
HOSE = re.compile(r"(.* )?ls\d+\.dat$")      # the short slices a drawing program bends hoses, chains and strings from
NAMELESS = re.compile(r"(untitled|new ?model|no ?name|model|main)[\W\d]*$|(original name|mpd author)\b", re.I)
STAGE = re.compile(r"[\[(]?\b(pass|version|ver|rev|v|draft|wip|copy|final|finished|updated?|take)\b[ .-]*[\d.]*[a-z]?\b[\])]?|[ _-]v\d[\d.]*", re.I)
NUMBER = re.compile(r"(?<![\d.])(\d{3,7})(?:-(\d{1,2}))?(?![\d.])")


_LINE = re.compile(r"^(\s*1\s+\S+(?:\s+[-+.\deE]+){12}\s+)(\S.*?)\s*$", re.M)
_ITSELF = [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1]


_SHAPE = re.compile(r"\s*(?:2(?:\s+[-+.\dxXa-fA-F]+){7}|5(?:\s+[-+.\dxXa-fA-F]+){13}|3(?:\s+[-+.\dxXa-fA-F]+){10}|4(?:\s+[-+.\dxXa-fA-F]+){13})\s*")
_REF = re.compile(r"\s*1\s+(-?\w+)((?:\s+[-+.\deE]+){12})\s+(\S.*?)\s*")
_OWN = re.compile(r"mb?[0-9a-f]{4,}_\d+_\d+\.dat")          # what Studio's part designer calls a shape somebody drew
# How thick those slices are, by their first digit: string, chain, flexible axle, air hose, electric cable, thin hose. One slice is one unit long.
_THICK = {"1": 1.0, "2": 1.5, "3": 2.0, "4": 3.4, "5": 4.0, "6": 3.0, "7": 4.0}
_LARGEST = 150_000                                          # faces of one shape


def _flat(name: str, blocks: dict[str, str], at=(np.zeros(3), np.eye(3)), color: str = "16", depth: int = 0) -> list[str] | None:
    """The faces of a shape that is drawn in the file itself, and what it takes from the library's own building stones (primitives). None when there is anything else in it."""
    out: list[str] = []
    for raw in blocks[name].splitlines():
        t = raw.split()
        if not t or t[0] in "025":
            if t and t[0] in "25" and not _SHAPE.fullmatch(raw):
                return None
            continue
        ref = _REF.fullmatch(raw)
        if not ref:
            if not _SHAPE.fullmatch(raw):
                return None
            c, pts = color if t[1] in ("16", "24", "-1") else t[1], np.array(t[2:], float).reshape(-1, 3) @ at[1].T + at[0]
            out.append(f"{t[0]} {c} " + " ".join(f"{v:.4g}" if abs(v) < 1 else f"{v:.3f}" for v in pts.ravel()))
        else:
            c, n, what = color if ref[1] in ("16", "24", "-1") else ref[1], np.array(ref[2].split(), float), ref[3].lower().replace("\\", "/")
            pos, rot = at[1] @ n[:3] + at[0], at[1] @ n[3:].reshape(3, 3)
            if re.fullmatch(r"(?:s/|48/|8/)?[\w-]+\.dat", what) and ((paths.LDRAW / "p" / what).is_file() or what.startswith("s/") and (paths.LDRAW / "parts" / what).is_file()):
                out.append(f"1 {c} " + " ".join(f"{v:.5g}" for v in (*pos, *rot.ravel())) + " " + what.replace("/", "\\"))
            elif what in blocks and depth < 12:
                more = _flat(what, blocks, (pos, rot), c, depth + 1)
                if more is None:
                    return None
                out += more
            elif HOSE.match(what):
                wide = _THICK.get(re.search(r"ls(\d)", what)[1], 3.0)
                out.append(f"1 {c} " + " ".join(f"{v:.5g}" for v in (*(pos - 0.6 * rot[:, 1]), *(rot * (wide, 1.2, wide)).ravel())) + " 4-4cyli.dat")      # they overlap a little, or a bend would show gaps
            elif P.known(what.removesuffix(".dat")):
                return None                                 # there are whole bricks in it: a group, not a shape
            else:
                continue                                    # a stone nobody has: the rest of the shape still counts
        if len(out) > _LARGEST:
            return None
    return out


def _own_shape(name: str, blocks: dict[str, str]) -> str | None:
    """Puts a shape that is drawn in a kit's file into the parts library, so that it can be baked like any other, and gives its number there.
    Only plain geometry gets through, and it never takes the place of a real part: a shape with a real part's number gets a number of its own."""
    if not re.fullmatch(r"[^/\\]+", name) or ".." in name:
        return None
    rows = _flat(name, blocks)
    if rows is None:
        return None
    if not any(r[0] in "34" or r[0] == "1" and not re.search(r"\d+-\d+edge\w*\.dat$", r) for r in rows):
        return ""
    if not _OWN.fullmatch(name):
        name = f"mb{hashlib.sha256(chr(10).join(rows).encode()).hexdigest()[:12]}_0_0.dat"
    file = paths.LDRAW / "parts" / name
    if not file.exists():
        said = next(iter(blocks.values()), "") if len(blocks) == 1 else blocks.get(name, "")
        label = next((m[1] for r in said.splitlines()[:4] if (m := re.fullmatch(r"0 (?!Name:|Author:|FILE)([\w .,'()-]{2,60})\s*", r.strip()))), "own shape")
        file.write_text(f"0 {label}\n0 Name: {name}\n0 BFC NOCERTIFY\n" + "\n".join(rows) + "\n", "utf-8")
        P.known.cache_clear()                              # it may have been asked for before it was here
    return name if P.known(name[:-4]) else None


@lru_cache(maxsize=None)
def _slice(what: str) -> bool:
    """A piece of a hose or a string: a program's own slice, or a bare building stone of the library, which is no brick by itself."""
    return bool(HOSE.fullmatch(what) or (paths.LDRAW / "p" / what).is_file() and not P.known(what.removesuffix(".dat")))


def _slices(body: str) -> int:
    return sum(_slice(m[2].lower().replace("\\", "/")) for m in _LINE.finditer(body))


def shaped(text: str) -> str:
    """The file with every shape it draws for itself, such as a hose or an author's own part, turned into a part of the library."""
    if not re.search(r"^0 FILE ", text, re.M | re.I):
        if not _slices(text):
            return text
        text = "0 FILE main.ldr\n" + text
    blocks: dict[str, str] = {}
    for part in re.split(r"^0 FILE ", text, flags=re.M | re.I)[1:]:
        head, _, body = part.partition("\n")
        blocks[head.strip().lower().replace("\\", "/")] = body
    # From the model down, and never into a part: Studio keeps whole copies of LDraw's own bricks and of the stones they are made of in its files.
    first = next(iter(blocks))
    groups, new, todo = {}, {}, [first]
    while todo:
        name = todo.pop()
        if name in groups:
            continue
        groups[name] = body = _runs(blocks, name)
        for what in dict.fromkeys(m[2].lower().replace("\\", "/") for m in _LINE.finditer(body)):
            if what in groups or what in new or what not in blocks:
                continue
            if what.endswith(".dat") and (P.known(P.moved(what[:-4])) or P.twin(what[:-4])):
                continue
            if (own := _shape_in(what, blocks)) is not None:
                new[what] = own
            else:
                todo.append(what)

    def line(m):
        own = new.get(m[2].lower().replace("\\", "/"), "" if _bare(m[2].lower()) else None)
        return m[0] if own is None else m[1] + own if own else "0"      # a drawing of nothing but edges is no brick
    out = {**blocks, **{n: _LINE.sub(line, b) for n, b in groups.items()}}
    return "".join(f"0 FILE {n}\n{b.rstrip()}\n" for n, b in out.items() if n not in new)


@lru_cache(maxsize=None)
def _bare(name: str) -> bool:
    """A shape some file drew for itself that has nothing one can see."""
    if not _OWN.fullmatch(name):
        return False
    try:
        return P.known(name[:-4]) and P.bounds(name[:-4]) is None
    except ValueError:
        return True


def _runs(blocks: dict[str, str], name: str) -> str:
    """Slices between whole bricks: every run of one colour is one hose, in a block of its own."""
    if name.startswith("hose ") or not _slices(blocks[name]):
        return blocks[name]
    rows, out, run = blocks[name].splitlines(), [], []
    for raw in [*rows, "0 end"]:
        m = _REF.fullmatch(raw)
        here = m if m and _slice(m[3].lower().replace("\\", "/")) else None
        if run and (not here and not (raw.split() or ["0"])[0] == "0" or raw == "0 end" or here and here[1] != run[0][0]):
            hose = f"hose {len(blocks)}.ldr"
            blocks[hose] = "\n".join(r for _, r in run)
            out.append(f"1 {run[0][0]} 0 0 0 1 0 0 0 1 0 0 0 1 {hose}")
            run = []
        if here:
            run.append((here[1], raw))
        elif raw != "0 end":
            out.append(raw)
    return "\n".join(out)


def _shape_in(name: str, blocks: dict[str, str]) -> str | None:
    """The library's name for a shape the file draws, "" when it draws nothing one can see, None when it is a group of bricks."""
    body = blocks[name]
    stones = {m[3].lower().replace("\\", "/") for m in islice(filter(None, map(_REF.fullmatch, body.splitlines())), 60)}
    if not re.search(r"^\s*[34]\s", body, re.M) and not any((paths.LDRAW / "p" / w).is_file() or HOSE.match(w) or w.startswith("s/") for w in stones):
        return None
    return _own_shape(name, blocks)


@lru_cache(maxsize=1)
def _bricklink() -> dict[str, str]:
    """BrickLink's colour number -> LDraw's."""
    with db.connect() as con:
        return {str(r["ext_id"]): str(r["ldraw_code"]) for r in con.execute(
            "SELECT m.ext_id, c.ldraw_code FROM cat_color_map m JOIN cat_colors c ON c.id=m.color_id WHERE m.ext='BL' AND c.ldraw_code IS NOT NULL ORDER BY c.id DESC")}


_CODE = re.compile(r"^(\s*1\s+)(\d+)(?=\s)", re.M)


def _repainted(text: str) -> str:
    """Studio writes its second copy of a model with BrickLink's colour numbers. Here they become LDraw's; the shapes a file draws for itself have LDraw's already."""
    out = []
    for block in re.split(r"(?im)^(?=0 FILE )", text):
        own = re.match(r"0 FILE .*\.dat\s*$", block.split("\n", 1)[0], re.I)
        out.append(block if own else _CODE.sub(lambda m: m[1] + _bricklink().get(m[2], m[2]), block))
    return "".join(out)


def _studio(z: zipfile.ZipFile, models: list) -> str:
    """The best of the versions Studio keeps in one file, in LDraw's own part names. A brick with a sticker is a part of its own to Studio: here it is the brick."""
    plain = {}
    drawn = {i.filename.rsplit("/", 1)[-1].lower(): z.read(i, STUDIO).decode("utf-8-sig", "replace") for i in z.infolist()
             if re.fullmatch(r"customparts/(?:.*/)?[^/]+\.dat", i.filename.lower()) and i.file_size <= 40_000_000}
    drawn |= {f"s/{k}": v for k, v in drawn.items()}
    for file, text in drawn.items():
        if not file.startswith("s/"):
            refs = re.findall(r"^\s*1\s+\S+((?:\s+[-+.\deE]+){12})\s+(\S+)\s*$", text, re.M)
            if len(refs) == 1 and not re.search(r"^\s*[34]\s", text, re.M) and np.allclose([float(v) for v in refs[0][0].split()], _ITSELF, atol=1e-3):
                plain[file] = refs[0][1]
            elif not P.known(file[:-4]) and not P.twin(file[:-4]) and (own := _own_shape(file, drawn)):
                plain[file] = own

    def name(part: str) -> str:
        part = plain.get(part.lower(), part)
        stem = part[:-4] if part.lower().endswith(".dat") else part
        if P.known(stem.lower()):
            return part
        bare = re.sub(r"^(?:bl|rename)_", "", stem, flags=re.I)
        return next((f"{b}.dat" for b in (bare, re.sub(r"(?<=\d)[a-z]$", "", bare)) if b != stem and P.known(b.lower())), part)

    best = None
    for i in models:
        text = z.read(i, STUDIO).decode("utf-8-sig", "replace")
        text = _LINE.sub(lambda m: m[1] + name(m[2]), _repainted(text) if i.filename.lower() == "model2.ldr" else text)
        try:
            text = shaped(text)
            m = read_ldraw(text, P.known, MOST)
        except (ValueError, KeyError, IndexError, RecursionError):
            continue
        if best is None or len(m.parts) > best[0]:
            best = (len(m.parts), text)
    if best is None or not best[0]:
        raise ValueError("no open model in this Studio file")
    return best[1]


def text_of(data: bytes) -> str:
    """The LDraw text of an .ldr, .mpd, Studio .io or LEGO Digital Designer .lxf file. Studio's own wrapping is opened, any other password is not."""
    if data[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            studio = [i for n in ("model.ldr", "model2.ldr", "modelv2.ldr") for i in z.infolist() if i.filename.lower() == n and i.file_size <= 40_000_000]
            if studio:
                return _studio(z, studio)
            drawn = next((i for i in z.infolist() if i.filename.lower().endswith(".lxfml")), None)      # Studio keeps a rough one of these too, with bricks out of place
            if not drawn or drawn.file_size > 40_000_000:
                raise ValueError("no open model in this file")
            return ldraw_text(z.read(drawn))
    for code in ("utf-8-sig", "cp1252"):
        try:
            text = data.decode(code)
            break
        except UnicodeDecodeError:
            continue
    else:
        text = data.decode("latin-1")
    if not re.search(r"^\s*1\s+\S+(\s+[-+.\deE]+){12}\s+\S", text, re.M):
        raise ValueError("no LDraw model in this file")
    return shaped(text)


def likeness(a: dict[str, int], b: dict[str, int]) -> float:
    """1 for the same bag of parts, 0 for nothing in common."""
    both = sum(min(n, b.get(k, 0)) for k, n in a.items())
    return both / max(1, sum(a.values()) + sum(b.values()) - both)


def _plain(part: str) -> str:
    """The mould's number without its version letter or print, so that two drawings of one kit agree."""
    m = re.match(r"(\d{2,})", part)
    return m[1] if m else part


def _words(title: str) -> str:
    return " ".join(re.findall(r"[a-z]+|\d+", re.sub(r"\.(mpd|ldr|io)$", "", title.lower())))


def _same_name(a: str, b: str) -> bool:
    """One model's name whatever stage it is at: "Clipper (pass-3)", "Clipper v2" and "Clipper final" are all the Clipper."""
    a, b = (_words(STAGE.sub(" ", t)) for t in (a, b))
    return bool(a) and a == b


def _which(title: str) -> tuple:
    """What tells a set's other models apart: its number and which model it is."""
    n, o = NUMBER.search(title), OTHER.search(title)
    return (n and n[1], re.sub(r"[^a-z]", "", o[0].lower()) if o else "", _words(title) if o and not n else "")


def set_of(con, hint: str, title: str, pieces: int) -> dict | None:
    """The real set a file is of: its number stands in the name and either the set's name or its size agrees."""
    if OTHER.search(f"{hint} {title}"):
        return None
    for number, version in NUMBER.findall(f"{hint} {title}"):
        for r in con.execute("SELECT * FROM cat_sets WHERE set_num=? OR (?='' AND set_num LIKE ?) ORDER BY length(set_num), set_num LIMIT 3", (f"{number}-{version or 1}", version, f"{number}-_")):
            name = {w for w in _words(r["name"]).split() if len(w) > 2}
            if name & set(_words(f"{hint} {title}").split()) or r["num_parts"] and 0.6 < pieces / r["num_parts"] < 1.3:
                return dict(r)
    return None


def drawn_already(con, hint: str, title: str) -> str | None:
    """The set a file is of by its name alone, when the LDraw repository already has it: then there is no need to fetch the file."""
    real = set_of(con, hint, title, 0)
    return real["set_num"] if real and real["set_num"] in omr.index() else None


def skip(con, source: str, link: str, said: str) -> None:
    con.execute("INSERT OR REPLACE INTO kit_links (link, source, kit_id, said) VALUES (?,?,NULL,?)", (link, source, said))


def add(con, source: str, link: str, data: bytes, title: str, author: str = "", licence: str = "", theme: str = "", hint: str = "") -> str:
    """Puts one file on the list. Says what became of it: new, better, same or left out (with the reason)."""
    def done(said: str, kit: int | None = None) -> str:
        con.execute("INSERT OR REPLACE INTO kit_links (link, source, kit_id, said) VALUES (?,?,?,?)", (link, source, kit, said))
        return said

    try:
        text = text_of(data)
        m = read_ldraw(text, P.known, MOST)
    except (ValueError, KeyError, IndexError, RecursionError, RuntimeError, NotImplementedError, zipfile.BadZipFile) as e:
        return done(f"left out: {str(e)[:120] or type(e).__name__}")
    lost = {k: n for k, n in m.skipped.items() if not HOSE.match(k) and not (paths.LDRAW / "p" / k.replace("\\", "/")).is_file()}   # tubes and rings a file draws itself are no bricks
    pieces, missing = len(m.parts), sum(lost.values())
    if pieces < FEWEST:
        return done(f"left out: only {pieces} bricks")
    if missing > 0.1 * (pieces + missing):
        return done(f"left out: {missing} of {pieces + missing} bricks have no shape here ({', '.join(sorted(lost, key=lost.get, reverse=True)[:8])})")
    if not author and (by := re.search(r"^0 Author:\s*(\S.*)$", text, re.M)):
        author = "" if re.match(r"ml-?cad|leocad|ldraw|unknown|you\b", by[1], re.I) else by[1].strip()
    if NAMELESS.match(title) and (own := re.search(r"^0 Name:\s*(\S.*?)(?:\.(?:ldr|dat|mpd|io))?\s*$", text, re.M | re.I)) and not NAMELESS.match(own[1]):
        title = own[1]                  # the file's own name says more than its first line
        hint = f"{hint} {title}"
    title = re.sub(r"\s+", " ", re.sub(r"[_]+", " ", title)).strip()[:100] or "Model"
    mine = dict(Counter(_plain(p["ldraw_id"]) for p in m.parts))
    real = set_of(con, hint, title, pieces)
    if real and real["set_num"] in omr.index():
        return done(f"same: set {real['set_num']} is in the LDraw repository")
    same = con.execute("SELECT * FROM kits WHERE set_num=?", (real["set_num"],)).fetchone() if real else None
    if not same:
        for r in con.execute("SELECT * FROM kits WHERE pieces BETWEEN ? AND ?", (int(pieces * 0.6), int(pieces / 0.6) + 1)):
            if (OTHER.search(title) or OTHER.search(r["title"])) and _which(title) != _which(r["title"]):
                continue                # a set's second model is made of the same bricks and still another kit
            alike = likeness(mine, json.loads(r["print"]))
            if alike >= ALIKE or alike >= 0.45 and _same_name(r["title"], title) and not (real and r["set_num"]):
                same = r
                break
    if same and pieces <= (1.1 if real else 1) * same["pieces"]:
        return done(f"same: {same['title']}", same["kit_id"])
    folder = paths.SHARED / "kits"
    folder.mkdir(parents=True, exist_ok=True)
    file = f"{hashlib.sha256(text.encode()).hexdigest()[:20]}.mpd"
    (folder / file).write_text(text, "utf-8")
    row = (real["set_num"] if real else None, real["name"] if real else title, theme or "More models", author[:80], source, link, licence, file, pieces, json.dumps(mine, sort_keys=True))
    if same:                            # the same set drawn more completely
        for old in paths.PICTURES.glob(f"*_kit_{same['kit_id']}.webp"):
            old.unlink(missing_ok=True)
        con.execute("UPDATE kits SET set_num=?, title=?, theme=?, author=?, source=?, link=?, licence=?, file=?, pieces=?, print=? WHERE kit_id=?", (*row, same["kit_id"]))
        return done("better", same["kit_id"])
    return done("new", con.execute("INSERT INTO kits (set_num, title, theme, author, source, link, licence, file, pieces, print) VALUES (?,?,?,?,?,?,?,?,?,?)", row).lastrowid)


def seen(con, link: str) -> bool:
    return con.execute("SELECT 1 FROM kit_links WHERE link=?", (link,)).fetchone() is not None


HEAP, SHAKY = 0.5, 0.2          # the share of its bricks that touch nothing: above the first it is a heap and not listed, above the second the list says so


def listed(con, q: str = "", theme: str = "", offset: int = 0, limit: int | None = 60) -> dict:
    """The one list: the LDraw repository's sets and everything `add` found, each kit once, newest sets first."""
    top = {r["id"]: (r["name"], r["parent_id"]) for r in con.execute("SELECT id, name, parent_id FROM cat_themes")}

    def root(i):
        while i in top and top[i][1] in top:
            i = top[i][1]
        return top[i][0] if i in top else "Other"

    drawn = omr.index()
    sets = {r["set_num"]: r for r in con.execute("SELECT * FROM cat_sets WHERE set_num IN (SELECT value FROM json_each(?)) OR set_num IN (SELECT set_num FROM kits)", (json.dumps(list(drawn)),))}
    owned = {r[0] for r in con.execute("SELECT set_num FROM owned_sets")}
    rows = [{"id": f"set:{n}", "set_num": n, "title": r["name"], "theme": root(r["theme_id"]), "year": r["year"], "pieces": r["num_parts"], "img": r["img_url"], "source": "LDraw repository", "author": "", "licence": "CC BY 4.0", "link": "", "owned": n in owned}
            for n, r in sets.items() if n in drawn]
    for k in con.execute("SELECT k.*, m.bricks AS missing FROM kits k LEFT JOIN kit_missing m USING (kit_id)"):
        loose = (k["loose"] or 0) if k["loose_of"] == k["file"] else 0      # measured by tools/check_kits.py
        if loose > HEAP:
            continue
        r = sets.get(k["set_num"])
        rows.append({"id": f"kit:{k['kit_id']}", "set_num": k["set_num"], "title": k["title"], "theme": root(r["theme_id"]) if r else k["theme"], "year": r["year"] if r else 0, "pieces": k["pieces"],
                     "img": r["img_url"] if r else None, "shaky": loose > SHAKY, "missing": k["missing"] or 0, **{f: k[f] for f in ("source", "author", "licence", "link")}, "owned": k["set_num"] in owned})
    words = _words(q).split()
    if words:
        rows = [r for r in rows if all(w in f"{r['title']} {r['set_num'] or ''} {r['theme']} {r['author']}".lower() for w in words)]
    themes = Counter(r["theme"] for r in rows)
    if theme:
        rows = [r for r in rows if r["theme"] == theme]
    rows.sort(key=lambda r: (-(r["year"] or 0), -(r["pieces"] or 0), r["title"]))
    return {"total": len(rows), "themes": themes.most_common(), "rows": rows[offset:None if limit is None else offset + min(limit, 200)]}


def text(con, kit_id: int) -> tuple[dict, str]:
    for last in (False, True):
        r = con.execute("SELECT * FROM kits WHERE kit_id=?", (kit_id,)).fetchone()
        if not r:
            raise LedgerError("That kit is not on the list any more.")
        try:
            return dict(r), (paths.SHARED / "kits" / r["file"]).read_text("utf-8")
        except FileNotFoundError:               # it was renewed this very moment: the list names the new file now
            if last:
                raise LedgerError(f"The file of {r['title']} is gone. It will be fetched again tonight.") from None


_ASIDE = set("a an the my me us i it its of for with and in on to from please can could you would want build make create design put together assemble do lego legos set sets kit kits model real official original big small little tiny mini cute simple cool nice new one version like style some just really hey jeebes red blue green yellow white black brown grey gray orange pink purple own his her him their our your this that there then now at by be is are has have like into big large huge giant classic full whole something anything fun".split())


def meant(con, wish: str, most: int = 6) -> dict:
    """What a wish names that LEGO really made, or that somebody really drew: {"kits": rows of the list, "set": a catalogue set, "sure": whether it is named beyond doubt}."""
    number = re.search(r"(?<![\d.])(\d{4,7})(?:-\d)?(?!\d)", wish)
    split = lambda t: {w for w in _words(re.sub(r"['’]s\b", "", t.replace("-", " "))).split()}  # noqa: E731
    core = split(re.split(r"[:,.;(]| - | with ", wish.strip())[0]) - _ASIDE
    if number:
        rows = [r for r in listed(con, number[1], limit=200)["rows"] if (r["set_num"] or "").split("-")[0] == number[1]]
        found = con.execute("SELECT * FROM cat_sets WHERE set_num IN (?, ?)", (number[1] + "-1", number[1])).fetchone()
        return {"kits": rows[:most], "set": dict(found) if found else None, "sure": bool(rows or found)}
    if not core:
        return {"kits": [], "set": None, "sure": False}
    every = [(split(r["title"]), r) for r in listed(con, limit=None)["rows"]]
    spread = Counter(w for t, _ in every for w in t)
    worth = {w: math.log(len(every) / (1 + spread[w])) if spread[w] else 2.0 for w in core}       # a rare word says more; one that no kit has says little
    whole = sum(worth.values())
    scored = [(sum(worth[w] for w in core & t) / whole, len(core & t), t, r) for t, r in every if core & t]
    scored = [x for x in scored if x[0] >= 0.6]
    scored.sort(key=lambda x: (-round(x[0], 1), not x[3].get("set_num"), x[3].get("shaky", False), x[3].get("missing", 0) > 0.02 * x[3]["pieces"], len(x[2]), -x[3]["pieces"]))
    found = next((r for r in con.execute("SELECT * FROM cat_sets WHERE num_parts>=20 AND " + " AND ".join(["lower(name) LIKE ?"] * len(core)) + " ORDER BY length(name), year DESC LIMIT 40", [f"%{w}%" for w in core]) if core <= split(r["name"])), None)
    return {"kits": [x[3] for x in scored[:most]], "set": dict(found) if found else None, "sure": bool(scored and scored[0][1] > 1 or found and len(core) > 1)}
