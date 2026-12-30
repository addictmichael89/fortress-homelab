"""BrickForge's web service: REST for everything, one WebSocket per project for what happens while you watch."""
from __future__ import annotations

import asyncio
import hashlib
import io
import json
import re
import shutil
import struct
import subprocess
import threading
import time
import uuid
import zipfile
from contextlib import asynccontextmanager, contextmanager
from pathlib import Path
from typing import Literal

import httpx
import numpy as np
from fastapi import FastAPI, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, PlainTextResponse
from fastapi.staticfiles import StaticFiles
from PIL import Image, ImageDraw
from pydantic import BaseModel, Field

from backend import paths
from backend.agents import builder, dreams, jeebes
from backend.assembler import run as assembler
from backend.assembler import state as assembly_state
from backend.api import assets, chat, homefilm, ideas, objects, pictures, render, studio, travel
from backend.city import city
from backend.canvas import motion, plans
from backend.canvas import parts as P
from backend.canvas.canvas import Pool, Refused
from backend.canvas.model import Brick, place, read_ldraw
from backend.ground import base, scenery
from backend.ledger import books, borrow, bucket, db, export, ledger, omr, shelf
from backend.ledger.ledger import LedgerError

_loop: asyncio.AbstractEventLoop | None = None
_watchers: dict[str, set[WebSocket]] = {}
_proposals: dict[str, dict] = {}


@asynccontextmanager
async def life(_app):
    global _loop
    _loop = asyncio.get_running_loop()
    con = db.connect()
    db.init(con)
    city.ensure(con)
    con.close()
    paths.GLB.mkdir(parents=True, exist_ok=True)
    yield


app = FastAPI(title="BrickForge Studio", lifespan=life)


@app.exception_handler(LedgerError)
async def _ledger_error(_r, e):
    return JSONResponse({"error": str(e)}, 400)


@app.exception_handler(Refused)
async def _refused(_r, e):
    return JSONResponse({"error": str(e), "refused": True}, 409)


class Conn:
    """A ledger connection for the length of one request."""
    def __enter__(self):
        self.con = db.connect()
        return self.con

    def __exit__(self, *_):
        self.con.close()


def tell(pid: str, event: dict, blob: bytes | None = None):
    """Sends an event to everybody who watches the project, from any thread. A picture goes as one binary frame: head length, head, image."""
    if _loop is None:
        return
    head = json.dumps(event, default=float)

    async def send():
        for ws in list(_watchers.get(pid, ())):
            try:
                if blob is None:
                    await ws.send_text(head)
                else:
                    raw = head.encode()
                    await ws.send_bytes(struct.pack("<I", len(raw)) + raw + blob)
            except Exception:  # a browser that went away
                _watchers.get(pid, set()).discard(ws)
    asyncio.run_coroutine_threadsafe(send(), _loop)


def later(fn, *args):
    threading.Thread(target=fn, args=args, daemon=True).start()


def check_gravity(pid: str, rev: str):
    with Conn() as con:
        try:
            studio.settle_statics(con, rev)
            tell(pid, {"type": "physics", "rev": rev})
        except Exception as e:
            tell(pid, {"type": "problem", "text": f"The gravity check stopped: {e}"})


def after(pid: str, out: dict) -> dict:
    tell(pid, {"type": "revision", "rev": out["rev_id"]})
    if out.get("pending_statics"):
        later(check_gravity, pid, out["rev_id"])
    return out


# ---------------------------------------------------------------- shelf
class SetIn(BaseModel):
    set_num: str = Field(max_length=40)
    bin_label: str | None = Field(None, max_length=60)
    include_spares: bool = True
    copies: int = Field(1, ge=1, le=50)
    mine: bool = True                                  # False: only to play with; a shopping list counts its bricks as still to buy


class LooseRow(BaseModel):
    part_id: str
    color_id: int
    qty: int = Field(ge=1, le=100000)


class LooseIn(BaseModel):
    bin_label: str = Field(min_length=1, max_length=60)
    rows: list[LooseRow] = Field(min_length=1, max_length=2000)


@app.get("/api/health")
def health():
    with Conn() as con:
        return {"ok": True, "sets": con.execute("SELECT COUNT(*) FROM owned_sets").fetchone()[0], "free": ledger.leftover_total(con), "renderer": render.alive()}


@app.get("/api/colors")
def colors():
    return {"rebrickable": list(assets.palette().values()), "ldraw": dict(assets.ldraw_colors().items())}


@app.get("/api/sets")
def sets():
    with Conn() as con:
        have = omr.index()
        return [{**r, "has_model": r["set_num"] in have} for r in ledger.report(con)]


@app.get("/api/sets/search")
def search_sets(q: str, limit: int = 20):
    with Conn() as con:
        have, mine = omr.index(), {r[0]: r[1] for r in con.execute("SELECT set_num, is_sample FROM owned_sets")}
        return [{**r, "has_model": r["set_num"] in have, "owned": r["set_num"] in mine, "is_sample": mine.get(r["set_num"], 0)} for r in ledger.search_sets(con, q, min(limit, 50))]


@app.post("/api/sets/ingest")
def ingest(body: SetIn):
    with Conn() as con:
        out = ledger.add_set(con, body.set_num, body.bin_label, body.include_spares, body.copies, not body.mine)
        return {**out, "free": ledger.leftover_total(con), "has_model": out["set_num"] in omr.index()}


@app.post("/api/sets/{set_num}/mine")
def set_mine(set_num: str, mine: bool):
    with Conn() as con:
        ledger.set_mine(con, set_num, mine)
        return {"mine": mine}


@app.post("/api/sets/loose")
def loose(body: LooseIn):
    with Conn() as con:
        return ledger.add_loose(con, body.bin_label, [r.model_dump() for r in body.rows])


@app.delete("/api/sets/{set_num}")
def drop_set(set_num: str):
    with Conn() as con:
        return ledger.remove_set(con, set_num)


@app.get("/api/vault/leftovers")
def leftovers(set_num: str = "", bin_label: str = "", category: int | None = None, color_id: int | None = None, q: str = "", project: str = "", offset: int = 0, limit: int = 120):
    with Conn() as con:
        used: dict[int, int] = {}
        if project:
            for r in con.execute("SELECT a.lot_id, a.qty_used FROM allocations a JOIN projects p USING (project_id) WHERE project_id=? AND p.status='draft'", (project,)):
                used[r["lot_id"]] = r["qty_used"]
        where, args = ["1=1"], []
        for clause, v in (("v.set_num=?", set_num), ("v.bin_label=?", bin_label), ("c.cat_id=?", category), ("v.color_id=?", color_id)):
            if v not in ("", None):
                where.append(clause)
                args.append(v)
        words = [w for w in "".join(ch if ch.isalnum() else " " for ch in q).split() if w][:6]
        if words:
            where.append("(v.part_id IN (SELECT part_id FROM fts_parts WHERE fts_parts MATCH ?) OR v.part_id LIKE ?)")
            args += [" ".join(f'"{w}"*' for w in words), f"{words[0]}%"]
        rows = con.execute(f"SELECT v.*, c.name, c.cat_id, k.name AS category FROM v_leftovers v JOIN cat_parts c USING (part_id) LEFT JOIN cat_categories k ON k.id=c.cat_id "
                           f"WHERE {' AND '.join(where)} ORDER BY k.name, c.name, v.color_id", args).fetchall()
        anchor = studio.project(con, project)["primary_set"] if project else None
        one: dict[tuple, dict] = {}                                  # each brick once, however many sets hold it
        for r in rows:
            free = r["qty_free"] - used.get(r["lot_id"], 0)
            if free < 1:
                continue
            row = one.setdefault((r["ldraw_id"] or r["part_id"], r["color_id"]), {**dict(r), "qty_free": 0, "sets": 0, "most": 0})
            row["qty_free"] += free
            row["sets"] += 1
            if (r["set_num"] == anchor, free) > (row["set_num"] == anchor, row["most"]):
                row.update(lot_id=r["lot_id"], set_num=r["set_num"], bin_label=r["bin_label"], part_id=r["part_id"], most=free)
        out = list(one.values())
        return {"total_lots": len(out), "pieces": sum(r["qty_free"] for r in out), "rows": out[offset:offset + min(limit, 400)]}


@app.get("/api/vault/filters")
def filters():
    with Conn() as con:
        return {"bins": [r[0] for r in con.execute("SELECT DISTINCT bin_label FROM v_leftovers ORDER BY 1")],
                "categories": [dict(r) for r in con.execute("SELECT k.id, k.name, SUM(v.qty_free) AS n FROM v_leftovers v JOIN cat_parts c USING (part_id) JOIN cat_categories k ON k.id=c.cat_id GROUP BY 1 ORDER BY 2")],
                "colors": [dict(r) for r in con.execute("SELECT color_id AS id, SUM(qty_free) AS n FROM v_leftovers GROUP BY 1 ORDER BY 2 DESC")]}


class IdeasIn(BaseModel):
    anchor_set: str | None = None
    prompt: str = Field("", max_length=300)
    max_borrow_sets: int = Field(3, ge=0, le=50)


@app.post("/api/vault/recommend")
def recommend(body: IdeasIn):
    with Conn() as con:
        return ideas.recommend(con, body.anchor_set, body.prompt, body.max_borrow_sets)


@app.get("/api/vault/swaps")
def swaps(part_id: str, color_id: int, anchor: str = ""):
    with Conn() as con:
        return borrow.swaps(con, part_id, color_id, anchor or None)


# ---------------------------------------------------------------- books
@app.get("/api/books")
def all_books():
    with Conn() as con:
        return [{"set_num": r["set_num"], "name": r["name"], "books": [b for b in books.shelf(r["set_num"]) if b["pages"]], "plans": plans.listed(r["set_num"])} for r in ledger.report(con)]


@app.post("/api/books/{set_num}")
def get_books(set_num: str):
    with Conn() as con:
        got = books.fetch(ledger.resolve_set(con, set_num))
    if not got:
        raise LedgerError("LEGO's site has no building book for this set.")
    return got


@app.get("/api/books/{set_num}/look")
def look_at_set(set_num: str):
    """The box and the books of any set, on the shelf or not."""
    with Conn() as con:
        num = ledger.resolve_set(con, set_num)
    try:
        return {"set_num": num, **books.look(num)}
    except httpx.HTTPError as e:
        raise HTTPException(502, "LEGO's site gives no answer now.") from e


@app.get("/api/books/{set_num}/box.webp")
def set_box(set_num: str):
    with Conn() as con:
        file = books.SHELF / ledger.resolve_set(con, set_num) / "box.webp"
    if not file.is_file():
        raise HTTPException(404)
    return FileResponse(file, media_type="image/webp", headers={"Cache-Control": "public, max-age=604800"})


@app.post("/api/books/{set_num}/{book}")
def open_book(set_num: str, book: str):
    with Conn() as con:
        num = ledger.resolve_set(con, set_num)
    try:
        got = books.open_book(num, book)
    except httpx.HTTPError as e:
        raise HTTPException(502, "LEGO's site gives no answer now.") from e
    if not got:
        raise LedgerError("That book is not there.")
    return got


@app.get("/api/books/{set_num}/{book}/{number}.jpg")
def book_page(set_num: str, book: str, number: int):
    file = books.page(set_num, book, number)
    if not file:
        raise HTTPException(404)
    return FileResponse(file, media_type="image/jpeg", headers={"Cache-Control": "public, max-age=604800"})


# ---------------------------------------------------------------- parts
class PartsIn(BaseModel):
    parts: list[str] = Field(max_length=1500)


@app.post("/api/assets/bake")
def bake(body: PartsIn):
    return {"failed": assets.bake(body.parts, 1)}


@app.get("/api/assets/part/{part}.glb")
def part_file(part: str):
    why = assets.bake([part], 1)
    if part in why:
        raise HTTPException(404, why[part])
    return FileResponse(assets.file(part, 1), media_type="model/gltf-binary", headers={"Cache-Control": "public, max-age=604800"})


@app.get("/api/assets/shape/{part}")
def shape(part: str):
    """Where a part's studs and holes are, for snapping in the browser."""
    if not P.known(part):
        raise HTTPException(404, "no shape data")
    return travel.shape(part)


app.mount("/files/textures", StaticFiles(directory=paths.TEXTURES), name="textures")
MUSIC = paths.SHARED / "music"


@app.get("/api/music")
def tunes():
    """The radio's tunes: every mp3 in data/music. Those we fetched are by one composer, whose licence asks for his name."""
    return [{"file": f.name, "title": f.stem, "by": "Kevin MacLeod (incompetech.com), CC BY 4.0"} for f in sorted(MUSIC.glob("*.mp3"))]


@app.get("/api/music/{name}")
def one_tune(name: str):
    file = MUSIC / name
    if file.parent != MUSIC or file.suffix != ".mp3" or not file.is_file():
        raise HTTPException(404, "no such tune")
    return FileResponse(file, media_type="audio/mpeg", headers={"Cache-Control": "public, max-age=604800"})


app.mount("/files/hdri", StaticFiles(directory=paths.HDRI), name="hdri")


# ---------------------------------------------------------------- projects
class ProjectIn(BaseModel):
    name: str = Field("", max_length=120)
    primary_set: str | None = None
    official: bool = False              # start from the set's own model file
    model_file: str | None = None
    ldraw: str | None = Field(None, max_length=20_000_000)
    plan: str | None = Field(None, max_length=60)
    kit: int | None = None              # a kit from the long list


@app.get("/api/kits")
def kits(q: str = Query("", max_length=80), theme: str = "", offset: int = Query(0, ge=0), limit: int = Query(60, ge=1, le=200)):
    with Conn() as con:
        return shelf.listed(con, q, theme, offset, limit)


@app.post("/api/open")
async def open_file(request: Request):
    """The LDraw text of a file from someone's own disk: LDraw, Studio or LEGO Digital Designer."""
    data = bytearray()
    async for part in request.stream():
        data += part
        if len(data) > 30_000_000:
            raise HTTPException(413, "That file is too big.")
    try:
        return {"ldraw": await asyncio.to_thread(shelf.text_of, bytes(data))}
    except (ValueError, KeyError, RuntimeError, NotImplementedError, RecursionError, zipfile.BadZipFile) as e:
        raise HTTPException(400, "There is no LEGO model in that file. LDraw, Studio (.io) and LEGO Digital Designer (.lxf) files open here.") from e


@app.get("/api/kits/{kit_id}/bricks")
def kit_bricks(kit_id: int):
    """A kit's bricks as they stand, for its picture."""
    with Conn() as con:
        m = read_ldraw(shelf.text(con, kit_id)[1], P.known, shelf.MOST)
        code = assets.from_ldraw_code()
        return {"bricks": [{"ldraw": p["ldraw_id"], "color": code.get(p["code"], 9999), "m": [*map(float, p["pos"]), *map(float, p["rot"].ravel())]} for p in m.parts]}


@app.get("/api/travel/kit/{key}")
def travel_kit(key: str):
    """A kit, a set or a build of this studio with everything the phone app needs to keep it."""
    with Conn() as con:
        return travel.kit(con, key)


@app.get("/api/travel/kit/{key}/turns")
def travel_kit_turns(key: str):
    with Conn() as con:
        return travel.turns(con, key)


_app_hash: tuple[Path, int, int, str] | None = None


def _apk_sha256(apk: Path, mtime_ns: int, size: int) -> str:
    """Compute and cache the APK SHA-256 keyed by path, mtime_ns, and size."""
    global _app_hash
    if _app_hash is not None and _app_hash[:3] == (apk, mtime_ns, size):
        return _app_hash[3]
    digest = hashlib.sha256()
    with apk.open("rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            digest.update(chunk)
    hex_digest = digest.hexdigest()
    _app_hash = (apk, mtime_ns, size, hex_digest)
    return hex_digest


@app.get("/api/app")
def travel_app_info():
    """Version, byte size, and SHA-256 of the built travel APK, if present."""
    apk = paths.TRAVEL_APP
    if not apk.is_file():
        raise HTTPException(404, "The travel app has not been built yet.")
    st = apk.stat()
    version = None
    ver_file = apk.with_name("version.json")
    if ver_file.is_file():
        try:
            version = json.loads(ver_file.read_text(encoding="utf-8")).get("version")
        except (OSError, ValueError):
            version = None
    return {
        "version": version,
        "size": st.st_size,
        "sha256": _apk_sha256(apk, st.st_mtime_ns, st.st_size),
    }


@app.get("/BrickForge.apk")
def travel_app():
    if not paths.TRAVEL_APP.is_file():
        raise HTTPException(404, "The travel app has not been built yet.")
    return FileResponse(paths.TRAVEL_APP, media_type="application/vnd.android.package-archive", filename="BrickForge.apk")


@app.get("/api/pictures/{name}")
def picture(name: str):
    if not pictures.NAME.fullmatch(name):
        raise HTTPException(400, "Not a picture name.")
    file = paths.PICTURES / name
    return FileResponse(file, media_type="image/webp", headers={"Cache-Control": "max-age=31536000, immutable"}) if file.is_file() else Response(status_code=204)


@app.put("/api/pictures/{name}", status_code=204)
async def keep_picture(name: str, request: Request):
    data = bytearray()
    async for part in request.stream():
        data += part
        if len(data) > pictures.LARGEST:
            raise HTTPException(413, "Too big for a menu picture.")
    await asyncio.to_thread(pictures.keep, name, bytes(data))


@app.get("/api/projects")
def projects():
    with Conn() as con:
        return [{**dict(r), "box": r["box"] if studio.sorted_out(con, r["head_rev"]) else None} for r in con.execute(
            "SELECT p.*, r.physics_ok, r.max_stress, (SELECT img_url FROM cat_sets c WHERE c.set_num=p.primary_set) AS box, (SELECT COUNT(*) FROM scene_instances i WHERE i.rev_id=p.head_rev) AS pieces, "
            "(SELECT COUNT(*) FROM project_revisions x WHERE x.project_id=p.project_id) AS revisions FROM projects p LEFT JOIN project_revisions r ON r.rev_id=p.head_rev ORDER BY p.created_at DESC, p.rowid DESC")]


@app.get("/api/models/{set_num}")
def models(set_num: str):
    with Conn() as con:
        return [{k: m[k] for k in ("file", "title", "author")} for m in omr.models(ledger.resolve_set(con, set_num))]


@app.post("/api/projects")
def new_project(body: ProjectIn):
    with Conn() as con:
        if body.ldraw:
            out = studio.import_text(con, body.name or "Opened model", body.ldraw, body.primary_set)
        elif body.kit is not None:
            k, ldraw = shelf.text(con, body.kit)
            out = {**studio.import_text(con, k["title"], ldraw, k["set_num"]), "author": k["author"]}
            con.execute("UPDATE projects SET kit_id=? WHERE project_id=?", (body.kit, out["project_id"]))
        elif body.plan:
            out = studio.import_plan(con, body.primary_set or "", body.plan)
        elif body.official:
            out = studio.import_official(con, body.primary_set or "", body.model_file)
        else:
            out = studio.create(con, body.name, body.primary_set)
        return after(out["project_id"], out)


@app.get("/api/projects/{pid}")
def scene(pid: str, rev: str | None = None):
    with Conn() as con:
        return studio.scene(con, pid, rev)


@app.delete("/api/projects/{pid}")
def remove_project(pid: str):
    with Conn() as con:
        studio.delete(con, pid)
        return {"ok": True}


@app.get("/api/projects/{pid}/revisions")
def revisions(pid: str):
    with Conn() as con:
        return [dict(r) for r in con.execute("SELECT rev_id, parent_rev, summary, author, physics_ok, max_stress, created_at FROM project_revisions WHERE project_id=? ORDER BY created_at DESC, rowid DESC LIMIT 200", (pid,))]


class StatusIn(BaseModel):
    status: Literal["draft", "built_digital", "built_physical"]


@app.post("/api/projects/{pid}/status")
def status(pid: str, body: StatusIn):
    with Conn() as con:
        out = ledger.set_status(con, pid, body.status)
        tell(pid, {"type": "status", "status": body.status})
        return out


class PatchIn(BaseModel):
    base_rev: str
    ops: list[dict] = Field(min_length=1, max_length=5000)
    summary: str = Field("", max_length=200)
    force: bool = False


@app.post("/api/projects/{pid}/patch")
def patch(pid: str, body: PatchIn):
    with Conn() as con:
        return after(pid, studio.patch(con, pid, body.base_rev, body.ops, body.summary, "user", body.force))


class Item(BaseModel):
    kind: Literal["plan", "set", "build", "official", "bricks", "kit"]
    set_num: str | None = Field(None, max_length=40)
    id: str | None = Field(None, max_length=120)


class ItemsIn(BaseModel):
    items: list[Item] = Field(min_length=1, max_length=20)


class ShapeIn(ItemsIn):
    project: str | None = Field(None, max_length=40)


class DropIn(ItemsIn):
    base_rev: str
    pos: list[float] = Field(min_length=3, max_length=3)
    rot: list[float] | None = Field(None, min_length=9, max_length=9)
    gap: int = Field(0, ge=0, le=40)              # studs of free table around it, for somebody to walk through


@app.get("/api/objects")
def all_objects():
    with Conn() as con:
        return objects.listed(con)


@app.post("/api/objects/preview")
def object_shape(body: ShapeIn):
    with Conn() as con:
        return objects.preview(con, [i.model_dump() for i in body.items], body.project)


@app.post("/api/projects/{pid}/drop")
def drop_objects(pid: str, body: DropIn):
    with Conn() as con:
        return after(pid, objects.drop(con, pid, body.base_rev, [i.model_dump() for i in body.items], body.pos, body.rot, body.gap))


@app.get("/api/cities")
def list_cities():
    with Conn() as con:
        return city.list_cities(con)


@app.post("/api/cities")
def create_city(body: city.CityCreate):
    with Conn() as con:
        return city.create_city(con, body.name)


@app.get("/api/cities/{cid}")
def get_city(cid: str):
    with Conn() as con:
        return city.get_city(con, cid)


@app.put("/api/cities/{cid}")
def save_city(cid: str, body: city.CityPut):
    with Conn() as con:
        return city.save_city(con, cid, body)


@app.delete("/api/cities/{cid}")
def delete_city(cid: str):
    with Conn() as con:
        return city.delete_city(con, cid)


class GoIn(BaseModel):
    rev_id: str


@app.post("/api/projects/{pid}/go")
def go(pid: str, body: GoIn):
    with Conn() as con:
        return after(pid, studio.go_to(con, pid, body.rev_id))


class AssemblyIn(BaseModel):
    fresh: bool = False


class LandedIn(BaseModel):
    landed: int | None = Field(None, ge=0)


@contextmanager
def assembly():
    con = assembly_state.connect()
    try:
        yield con
    finally:
        con.close()


@app.get("/api/projects/{pid}/assembly")
def assembly_status(pid: str):
    with assembly() as a:
        return assembler.status(a, pid)


@app.get("/api/projects/{pid}/assembly/order")
def assembly_order(pid: str):
    with Conn() as con:
        return assembler.by_hand(con, pid)


@app.post("/api/projects/{pid}/assembly")
def assembly_start(pid: str, body: AssemblyIn):
    with Conn() as con, assembly() as a, studio.lock(pid):
        return assembler.start(con, a, pid, body.fresh)


@app.post("/api/projects/{pid}/assembly/next")
def assembly_next(pid: str, body: LandedIn):
    with Conn() as con, assembly() as a, studio.lock(pid):
        return assembler.following(con, a, pid, body.landed)


class SpotsIn(BaseModel):
    lot_id: int
    near: list[str] = Field(default_factory=list, max_length=200)
    side: Literal["top", "bottom", "any"] = "any"


@app.post("/api/projects/{pid}/spots")
def spots(pid: str, body: SpotsIn):
    """Places where a brick from the vault really fits, for the ghost that follows the mouse."""
    with Conn() as con:
        bricks = studio.bricks_of(con, studio.project(con, pid)["head_rev"])
        pool = studio.pool_for(con, pid, bricks)
        lot = pool.like(body.lot_id)
        from backend.canvas.canvas import BrickCanvas
        return BrickCanvas(bricks, Pool([lot])).spots(lot["part_id"], body.near or None, body.side, limit=24)


# ---------------------------------------------------------------- the AI
SHEET_VIEWS = ("front", "side", "top", "rear", "hero", "stress")


def six_views(bricks: list[dict], stress: dict[str, float]) -> bytes | None:
    rows = [{**b, "stress": stress.get(b["id"], 0.0)} for b in bricks]
    req = {"type": "sheet", "instances": render.instances(rows), "stress": [n["color"] for n in render.instances(rows, stress=True)], "views": SHEET_VIEWS, "samples": 16, "size": 384}
    try:
        tiles = [Image.open(io.BytesIO(image)).convert("RGB") for _, image in render.frames(req, 90)]
    except render.NoRenderer as e:
        print(f"no pictures for the judge: {e}", flush=True)
        return None
    side = tiles[0].width
    whole = Image.new("RGB", (side * 3, side * 2))
    for k, (t, name) in enumerate(zip(tiles, SHEET_VIEWS)):
        whole.paste(t, (k % 3 * side, k // 3 * side))
        ImageDraw.Draw(whole).text((k % 3 * side + 8, k // 3 * side + 6), name.upper(), fill=(255, 255, 255))
    out = io.BytesIO()
    whole.save(out, "PNG")
    return out.getvalue()


def make_change(pid: str, prompt: str, selected: list[str], reach: str, picture: str | None, say) -> dict:
    """A checked change of the bricks that are there, kept until somebody applies it."""
    with Conn() as con:
        p = studio.project(con, pid)
        rev = p["head_rev"]
        before = studio.report_of(con, rev)
        if before is None:
            say("referee", "Checking the build as it is")
            before = studio.settle_statics(con, rev)
        bricks = studio.bricks_of(con, rev)
        pool = studio.pool_for(con, pid, bricks)
        names = {r["ldraw_id"]: r["name"] for r in con.execute("SELECT ldraw_id, name FROM cat_parts WHERE ldraw_id IS NOT NULL ORDER BY part_id=ldraw_id")}
        bags = {k: (r["set_num"], r["bin_label"]) for k, r in pool.lots.items()}
        got = builder.propose(prompt, bricks, selected, pool, studio.trusted(bricks), before, names, assets.palette(), reach != "set" or not pool.anchor, picture, six_views, say)
    picks: dict[tuple, int] = {}
    for b in got["added"] + got["swapped"]:
        key = (b["ldraw"], b["color"], *bags.get(b["lot"], ("", "")))
        picks[key] = picks.get(key, 0) + 1
    job = uuid.uuid4().hex[:12]
    out = {"id": job, "project_id": pid, "base_rev": rev, "prompt": prompt, **{k: got[k] for k in ("ops", "added", "removed", "moved", "swapped", "plan", "script", "rounds", "critic")},
           "load_before": before.max_stress, "load_after": got["verdict"]["max_stress"], "stress": got["verdict"]["stress"],
           "picks": [{"ldraw": k[0], "name": names.get(k[0], k[0]), "color": k[1], "set": k[2], "bin": k[3], "qty": n, "borrowed": k[2] != p["primary_set"]} for k, n in picks.items()]}
    _proposals[job] = out
    while len(_proposals) > 40:
        _proposals.pop(next(iter(_proposals)))
    return out


def write_change(job: str) -> dict:
    got = _proposals.get(job)
    if not got:
        raise LedgerError("That proposal is gone. Ask again.")
    with Conn() as con:
        out = studio.patch(con, got["project_id"], got["base_rev"], got["ops"], f"AI: {got['prompt'][:120]}", "agent_core" if any(b["role"] == "core_structural" for b in got["added"]) else "agent_shell")
    _proposals.pop(job, None)
    return out


@app.post("/api/projects/{pid}/proposals/{job}/apply")
def apply(pid: str, job: str):
    if _proposals.get(job, {}).get("project_id") != pid:
        raise LedgerError("That proposal is gone. Ask again.")
    return after(pid, write_change(job))


class ChatIn(BaseModel):
    text: str = Field(min_length=1, max_length=2000)
    client: str = Field(max_length=40)
    pid: str | None = Field(None, max_length=40)
    selected: list[str] = Field(default_factory=list, max_length=5000)
    reach: Literal["set", "all", "any"] = "all"
    ask_first: bool = False
    picture: str | None = Field(None, max_length=6_000_000)


def tell_all(event: dict):
    for pid in list(_watchers):
        tell(pid, event)


def paint_ground(con, pid: str, wish: str, w: int, d: int) -> dict:
    bricks = studio.bricks_of(con, studio.project(con, pid)["head_rev"])
    g, lines = scenery.draw(con, wish, w, d, base.shadow(base.stand(bricks), w, d))
    return {**set_ground(con, pid, g), "lines": lines}


HANDS = chat.Hands(connect=Conn, tell=tell_all, saved=after, change=make_change, apply=write_change, sheet=six_views, paint=paint_ground)


@app.get("/api/bucket")
def bucket_nights():
    with Conn() as con:
        return bucket.nights(con)


@app.get("/api/chat")
def read_chat():
    with Conn() as con:
        return chat.history(con)


@app.post("/api/chat")
def say_chat(body: ChatIn):
    return chat.begin(HANDS, body.text.strip() or "Hello", **body.model_dump(exclude={"text"}))


@app.post("/api/chat/stop")
def stop_chat():
    chat.stop()
    return {"ok": True}


@app.delete("/api/chat")
def clear_chat():
    with Conn() as con:
        chat.clear(con)
    return {"ok": True}


# ---------------------------------------------------------------- LEGO Jeebes
class JeebesLine(BaseModel):
    act: str = "hello"
    heard: str = Field("", max_length=500)
    pid: str | None = None
    note: str = Field("", max_length=160)
    down: int | None = Field(None, ge=0)                # what is flying in on the screen right now
    all: int | None = Field(None, ge=1)
    before: list[str] = Field([], max_length=12)


class JeebesVoice(BaseModel):
    text: str = Field(min_length=1, max_length=300)


@app.get("/api/jeebes")
def jeebes_look():
    return jeebes.wearing()


@app.put("/api/jeebes")
def jeebes_dress(look: dict):
    return jeebes.wear(look)


@app.post("/api/jeebes/like")
async def jeebes_like(request: Request):
    """He dresses up as the person on a photo. The photo itself is not kept."""
    data = await request.body()
    if not data or len(data) > 6_000_000 or not data[:12].startswith((b"RIFF", b"\xff\xd8", b"\x89PNG")):
        raise LedgerError("That is not a picture he can look at.")
    look = await asyncio.to_thread(jeebes.like, data)
    if look is None:
        raise LedgerError("He sees nobody in that picture. Try one with a face in it.")
    return look


@app.post("/api/jeebes/line")
def jeebes_line(body: JeebesLine):
    if body.act not in jeebes.ACTS:
        raise HTTPException(400, "He does not know that one.")
    facts = {"what the builder did or what you hold": body.note}
    if body.pid and (body.heard or body.act in jeebes.ABOUT_THE_BUILD):
        with Conn() as con:
            facts["on the table"] = studio.project(con, body.pid)["name"]
        with assembly() as asm:
            a = assembler.status(asm, body.pid)
        if body.all and body.down is not None:
            facts["you, the big Jeebes, are putting it together"] = f"{body.down} of {body.all} bricks are in, {round(100 * body.down / body.all)} percent"
        elif a and a["state"] == "running":
            facts["you, the big Jeebes, are putting it together"] = f"{len(a['down'])} of {a['all']} bricks are in, {round(100 * len(a['down']) / max(1, a['all']))} percent"
        elif a and a["state"] == "done":
            facts["the big build"] = f"all {a['all']} bricks are in, finished"
        else:
            facts["the big build"] = "nobody is putting it together at the moment"
    try:
        return {"text": jeebes.line(body.act, facts, body.heard.strip(), body.before)}
    except httpx.HTTPError as e:
        raise HTTPException(503, "Jeebes is lost for words.") from e


@app.post("/api/jeebes/voice")
def jeebes_voice(body: JeebesVoice):
    try:
        wav = jeebes.voice(body.text)
    except httpx.HTTPError as e:
        raise HTTPException(503, "His voice is away.") from e
    return Response(wav, media_type="audio/wav") if wav else Response(status_code=204)


@app.get("/api/jeebes/cry/{n}")
def jeebes_cry(n: int):
    if not 0 <= n < len(jeebes.CRIES):
        raise HTTPException(404, "He never cries that.")
    try:
        wav = jeebes.cry(n)
    except httpx.HTTPError as e:
        raise HTTPException(503, "His voice is away.") from e
    return Response(wav, media_type="audio/wav", headers={"Cache-Control": "public, max-age=604800"}) if wav else Response(status_code=204)


def _toy(con, title: str, bricks: list, names: dict) -> dict:
    """A small build for his strip: every brick from the floor up, and what in it can move."""
    bricks = sorted(bricks, key=lambda b: (-round(float(b.pos[1]) / 8), float(b.pos[0] + b.pos[2])))
    code = {b.id: str(k) for k, b in enumerate(bricks)}
    joints = [{**j, "bricks": [code[i] for i in j["bricks"]]} for j in motion.moves(bricks, names)]
    return {"title": title, "bricks": [{"ldraw": b.ldraw_id, "color": b.color_id, "m": b.twelve()} for b in bricks], "joints": joints}


@app.get("/api/jeebes/own")
def jeebes_own(wish: str = Query("", max_length=200)):
    """Something small he builds, his own idea or what the builder asked for. It is made, shown and forgotten: nothing is written down."""
    with Conn() as con:
        names = part_names(con)
        if not wish:
            dreams.muse(Conn, six_views)
            if d := dreams.take():
                return {**_toy(con, d["title"], [Brick(str(k), g["ldraw"], g["ldraw"], g["color"], np.array(g["m"][:3]), np.array(g["m"][3:]).reshape(3, 3)) for k, g in enumerate(d["bricks"])], names),
                        "thought": d["thought"], "drawing": f"/api/jeebes/dream/{d['key']}", "again": d["told"] > 0}
        for kit_id, title in jeebes.idea(con, wish)[:8]:
            try:
                got = kit_bricks(kit_id)["bricks"]
            except (LedgerError, ValueError, OSError):
                continue
            if 12 <= len(got) <= jeebes.MOST:
                return _toy(con, title, [Brick(str(k), g["ldraw"], g["ldraw"], g["color"], np.array(g["m"][:3]), np.array(g["m"][3:]).reshape(3, 3)) for k, g in enumerate(got)], names)
        if not wish:
            raise HTTPException(404, "He has no idea what to build.")
        title, bricks = jeebes.design(wish, con)
        assets.bake({b.ldraw_id for b in bricks}, 1)
        return _toy(con, title, bricks, names)


@app.get("/api/jeebes/dream/{key}")
def jeebes_dream(key: str):
    """The drawing he made before he built it."""
    if not (data := dreams.picture(key)):
        raise HTTPException(404, "He does not remember that one.")
    return Response(data, media_type="image/webp", headers={"Cache-Control": "public, max-age=86400"})


@app.get("/api/jeebes/whim")
def jeebes_whim():
    """A little act that nobody wrote before."""
    try:
        return dreams.whim()
    except (httpx.HTTPError, ValueError, KeyError) as e:
        raise HTTPException(503, "Nothing comes to his mind.") from e


# ---------------------------------------------------------------- what it stands on
class Prop(BaseModel):
    kind: str = Field(max_length=20)
    x: int = Field(ge=0, le=96)
    z: int = Field(ge=0, le=96)
    color: int | None = None


class Ground(BaseModel):
    w: int = Field(ge=base.LOW, le=base.HIGH)
    d: int = Field(ge=base.LOW, le=base.HIGH)
    cells: list[int] = Field(max_length=base.HIGH ** 2)
    smooth: list[int] = Field(max_length=base.HIGH ** 2)
    props: list[Prop] = Field(default_factory=list, max_length=1500)


class Wish(BaseModel):
    wish: str = Field(min_length=2, max_length=600)
    w: int = Field(32, ge=base.LOW, le=base.HIGH)
    d: int = Field(32, ge=base.LOW, le=base.HIGH)


def ground_of(con, pid: str) -> dict | None:
    r = con.execute("SELECT data FROM ground WHERE project_id=?", (pid,)).fetchone()
    return json.loads(r["data"]) if r else None


def laid(con, pid: str, rev: str | None = None) -> list[dict]:
    """The pieces of the base, for a picture or a film."""
    g = ground_of(con, pid)
    return base.lay(con, g, studio.bricks_of(con, rev or studio.project(con, pid)["head_rev"]))["bricks"] if g else []


def set_ground(con, pid: str, g: dict) -> dict:
    out = base.lay(con, base.check(con, g), studio.bricks_of(con, studio.project(con, pid)["head_rev"]))
    with db.write(con):
        con.execute("INSERT INTO ground VALUES (?, ?) ON CONFLICT (project_id) DO UPDATE SET data=excluded.data", (pid, json.dumps(g)))
    return {"ground": g, **out}


@app.get("/api/ground")
def ground_kit():
    with Conn() as con:
        return {"colors": list(base.colors(con).values()), "props": {k: {"size": n, "part": p} for k, (p, n, _) in base.PROPS.items()}, "low": base.LOW, "high": base.HIGH}


@app.get("/api/projects/{pid}/ground")
def get_ground(pid: str):
    with Conn() as con:
        g, bricks = ground_of(con, pid), studio.bricks_of(con, studio.project(con, pid)["head_rev"])
        return {"ground": g, **base.lay(con, g, bricks)} if g else {"ground": None}


@app.put("/api/projects/{pid}/ground")
def put_ground(pid: str, body: Ground):
    with Conn() as con:
        return set_ground(con, pid, body.model_dump())


@app.delete("/api/projects/{pid}/ground")
def drop_ground(pid: str):
    with Conn() as con, db.write(con):
        con.execute("DELETE FROM ground WHERE project_id=?", (pid,))
        return {"ground": None}


@app.post("/api/projects/{pid}/ground/size")
def size_ground(pid: str, w: int, d: int, color: str = "Bright Green"):
    with Conn() as con:
        g, w, d = ground_of(con, pid), min(max(w, base.LOW), base.HIGH), min(max(d, base.LOW), base.HIGH)
        return set_ground(con, pid, base.resize(g, w, d) if g else base.blank(w, d, base.colors(con).get(color, 2)))


@app.post("/api/projects/{pid}/ground/picture")
async def picture_ground(pid: str, request: Request, w: int = 32, d: int = 32, tones: int = 8, smooth: bool = False, behind: int | None = None):
    data = bytearray()
    async for part in request.stream():
        data += part
        if len(data) > 30_000_000:
            raise LedgerError("That picture is over 30 MB.")

    def work():
        with Conn() as con:
            if not (base.LOW <= w <= base.HIGH and base.LOW <= d <= base.HIGH):
                raise LedgerError(f"A base is {base.LOW} to {base.HIGH} studs each way.")
            names = base.colors(con)
            return set_ground(con, pid, base.picture(con, bytes(data), w, d, min(max(tones, 2), 24), behind if behind in names.values() else names["Bright Green"], smooth))
    return await asyncio.to_thread(work)


@app.post("/api/projects/{pid}/ground/draw")
def draw_ground(pid: str, body: Wish):
    with Conn() as con:
        return paint_ground(con, pid, body.wish, body.w, body.d)


# ---------------------------------------------------------------- pictures
class RayIn(BaseModel):
    rev_id: str | None = None
    proposal: str | None = None
    camera: dict
    stage: Literal["dark_tech", "oak_desk", "xray"] = "dark_tech"
    wear: float = Field(0.25, ge=0, le=1)
    turn: float = 0
    samples: int = Field(56, ge=8, le=1024)
    width: int = Field(1280, ge=64, le=3840)
    height: int = Field(720, ge=64, le=2160)
    fstop: float | None = Field(11, ge=0.5, le=64)
    hide: list[str] = Field(default_factory=list, max_length=5000)


def check_camera(camera: dict):
    for k in ("eye", "at"):
        if not (isinstance(camera.get(k), list) and len(camera[k]) == 3 and all(isinstance(v, (int, float)) for v in camera[k])):
            raise LedgerError("The camera needs an eye and a point to look at.")


def shoot(pid: str, job: str, req: dict):
    try:
        for head, image in render.frames(req):
            tell(pid, {**head, "type": "frame", "look": head["type"], "job": job}, image)
            if head["type"] == "final":
                folder = paths.PROJECTS / pid / "renders"
                folder.mkdir(parents=True, exist_ok=True)
                (folder / f"{job}.webp").write_bytes(image)
    except Exception as e:
        tell(pid, {"type": "frame_failed", "job": job, "text": str(e)})


@app.post("/api/projects/{pid}/raytrace")
def raytrace(pid: str, body: RayIn):
    check_camera(body.camera)
    with Conn() as con:
        bricks = studio.scene(con, pid, body.rev_id)["bricks"]
        under = laid(con, pid, body.rev_id)
    if body.proposal and body.proposal in _proposals:
        got = _proposals[body.proposal]
        away = set(got["removed"]) | {b["id"] for b in got["moved"] + got["swapped"]}
        bricks = [b for b in bricks if b["id"] not in away] + got["added"] + list({b["id"]: b for b in got["moved"] + got["swapped"]}.values())
    hidden = set(body.hide)
    job = uuid.uuid4().hex[:12]
    req = {"instances": render.instances([b for b in bricks if b["id"] not in hidden] + under), "camera": {"eye": body.camera["eye"], "at": body.camera["at"], "fov": float(body.camera.get("fov", 30))}, "focus": body.camera.get("focus"),
           **body.model_dump(include={"stage", "wear", "turn", "samples", "width", "height", "fstop"})}
    if not req["instances"]:
        raise LedgerError("There is nothing to photograph yet.")
    later(shoot, pid, job, req)
    return {"job": job}


@app.get("/api/projects/{pid}/renders/{job}.webp")
def picture(pid: str, job: str):
    if not (pid.isalnum() and job.isalnum()):
        raise HTTPException(404)
    file = paths.PROJECTS / pid / "renders" / f"{job}.webp"
    if not file.exists():
        raise HTTPException(404)
    return FileResponse(file, media_type="image/webp")


# ---------------------------------------------------------------- moving it
class Key(BaseModel):
    t: float = Field(ge=0, le=60)
    deg: float = Field(ge=-3600, le=3600)


class Track(BaseModel):
    joint: str = Field(max_length=60)
    turns: int = Field(0, ge=-200, le=200)
    keys: list[Key] = Field(default_factory=list, max_length=200)


class Clip(BaseModel):
    seconds: float = Field(6, ge=0.5, le=60)
    orbit: float = Field(0, ge=-720, le=720)          # degrees the camera travels round the build
    tracks: list[Track] = Field(default_factory=list, max_length=400)


_joints: dict[str, list[dict]] = {}


def part_names(con) -> dict[str, str]:
    return {r["ldraw_id"]: r["name"] for r in con.execute("SELECT ldraw_id, name FROM cat_parts WHERE ldraw_id IS NOT NULL ORDER BY part_id=ldraw_id")}


def joints_in(con, pid: str) -> list[dict]:
    rev = studio.project(con, pid)["head_rev"]
    if rev not in _joints:
        found = motion.moves(studio.bricks_of(con, rev), part_names(con))
        while len(_joints) > 30:
            _joints.pop(next(iter(_joints)))
        _joints[rev] = found
    return _joints[rev]


@app.get("/api/projects/{pid}/motion")
def get_motion(pid: str):
    with Conn() as con:
        r = con.execute("SELECT clip FROM motion WHERE project_id=?", (pid,)).fetchone()
        return {"joints": joints_in(con, pid), "clip": json.loads(r["clip"]) if r else Clip().model_dump()}


@app.put("/api/projects/{pid}/motion")
def put_motion(pid: str, body: Clip):
    with Conn() as con:
        studio.project(con, pid)
        with db.write(con):
            con.execute("INSERT INTO motion VALUES (?, ?) ON CONFLICT (project_id) DO UPDATE SET clip=excluded.clip", (pid, body.model_dump_json()))
        return {"ok": True}


class FilmIn(BaseModel):
    camera: dict
    stage: Literal["dark_tech", "oak_desk", "xray"] = "dark_tech"
    wear: float = Field(0.25, ge=0, le=1)
    turn: float = 0
    fstop: float = Field(11, ge=0.5, le=64)
    width: int = Field(1280, ge=64, le=1920)
    height: int = Field(720, ge=64, le=1080)
    fps: int = Field(24, ge=8, le=60)
    samples: int = Field(24, ge=4, le=256)


def shoot_film(pid: str, job: str, req: dict, count: int, fps: int):
    folder = paths.PROJECTS / pid / "renders"
    folder.mkdir(parents=True, exist_ok=True)
    file = folder / f"{job}.mp4"
    try:
        enc = subprocess.Popen(["ffmpeg", "-loglevel", "error", "-y", "-f", "image2pipe", "-framerate", str(fps), "-c:v", "png", "-i", "-", "-c:v", "libx264", "-crf", "17", "-preset", "slow",
                                "-pix_fmt", "yuv420p", "-movflags", "+faststart", str(file)], stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    except OSError as e:
        return tell(pid, {"type": "film_failed", "job": job, "text": f"The film could not start: {e}"})
    try:
        done, tries, todo = 0, 0, req["frames"]
        while done < count:                            # a renderer that went away is waited for, and the film goes on where it stopped
            try:
                for head, image in render.frames({**req, "frames": todo[done:]}, 3600, 90):
                    png = io.BytesIO()
                    Image.open(io.BytesIO(image)).convert("RGB").save(png, "PNG", compress_level=1)
                    enc.stdin.write(png.getvalue())
                    done += 1
                    tell(pid, {"type": "film", "job": job, "done": done, "of": count, "seconds": head["seconds"]})
            except render.NoRenderer:
                tries += 1
                if tries > 2:
                    raise
                time.sleep(60)
        enc.stdin.close()
        if enc.wait(60):
            raise RuntimeError(enc.stderr.read().decode()[-300:])
        tell(pid, {"type": "film_ready", "job": job, "url": f"/api/projects/{pid}/films/{job}.mp4"})
    except Exception as e:
        enc.kill()
        file.unlink(missing_ok=True)                   # half a film cannot be played
        tell(pid, {"type": "film_failed", "job": job, "text": f"The film stopped: {e}"})


@app.post("/api/projects/{pid}/film")
def film(pid: str, body: FilmIn):
    if not render.alive():
        raise LedgerError("The photoreal renderer on the 3060 laptop does not answer.")
    check_camera(body.camera)
    with Conn() as con:
        bricks, joints = studio.scene(con, pid)["bricks"], joints_in(con, pid)
        under = laid(con, pid)
        row = con.execute("SELECT clip FROM motion WHERE project_id=?", (pid,)).fetchone()
    clip = json.loads(row["clip"]) if row else Clip().model_dump()
    count = max(1, round(clip["seconds"] * body.fps))
    home, frames = {b["id"]: place(b["m"]) for b in bricks}, []
    eye, at = np.array(body.camera["eye"], float), np.array(body.camera["at"], float)
    for f in range(count + 1):                         # one more than is shown, so the last picture is blurred towards the first
        where = {}
        for i, (r, shift) in motion.pose(joints, clip, clip["seconds"] * f / count).items() if clip["tracks"] else ():
            pos, rot = home[i]
            where[i] = [round(float(v), 5) for v in (*(r @ pos + shift), *(r @ rot).reshape(-1))]
        a, d = np.radians(clip.get("orbit", 0) * f / count), eye - at
        frames.append({"m": where, "eye": (at + [d[0] * np.cos(a) + d[2] * np.sin(a), d[1], d[2] * np.cos(a) - d[0] * np.sin(a)]).tolist()})
    job = uuid.uuid4().hex[:12]
    req = {"type": "film", "instances": render.instances(bricks + under), "frames": frames, "camera": {"eye": body.camera["eye"], "at": body.camera["at"], "fov": float(body.camera.get("fov", 30))},
           "focus": body.camera.get("focus"), **body.model_dump(include={"stage", "wear", "turn", "samples", "width", "height", "fstop"})}
    later(shoot_film, pid, job, req, count, body.fps)
    return {"job": job, "frames": count}


@app.get("/api/projects/{pid}/films/{job}.mp4")
def film_file(pid: str, job: str):
    file = paths.PROJECTS / pid / "renders" / f"{job}.mp4"
    if not (pid.isalnum() and job.isalnum() and file.exists()):
        raise HTTPException(404)
    return FileResponse(file, media_type="video/mp4")


# ---------------------------------------------------------------- where the real one stands
class HomeSpot(BaseModel):
    x: float = Field(ge=0, le=1)
    y: float = Field(ge=0, le=1)
    r: float = Field(gt=0.005, le=0.6)


class HomeFilm(BaseModel):
    cut: float = Field(gt=0, le=7200)
    tall: bool = False
    build: HomeSpot
    spot: HomeSpot
    tune: str | None = Field(None, max_length=200)


def reel_of(pid: str, job: str) -> Path:
    if not (pid.isalnum() and re.fullmatch(r"[0-9a-f]{12}", job)):
        raise HTTPException(404)
    return paths.DATA / "reels" / f"{pid}-{job}" / "raw"


@app.get("/api/projects/{pid}/home")
def home_of(pid: str):
    with Conn() as con:
        studio.project(con, pid)
    return homefilm.home(pid)


@app.get("/api/projects/{pid}/home.jpg")
def home_photo(pid: str):
    file = homefilm.room(pid) / "home.jpg"
    if not (pid.isalnum() and file.exists()):
        raise HTTPException(404)
    return FileResponse(file, media_type="image/jpeg")


@app.put("/api/projects/{pid}/home")
async def put_home(pid: str, request: Request):
    with Conn() as con:
        studio.project(con, pid)
    body = bytearray()
    async for some in request.stream():
        body += some
        if len(body) > 40_000_000:
            raise LedgerError("That picture is too big.")
    return await run_in_threadpool(homefilm.keep_photo, pid, bytes(body))


@app.post("/api/projects/{pid}/homefilm")
def home_film_begins(pid: str):
    with Conn() as con:
        studio.project(con, pid)
    for old in (paths.DATA / "reels").glob("*"):            # what a closed page left behind
        if time.time() - old.stat().st_mtime > 6 * 3600:
            shutil.rmtree(old, ignore_errors=True)
    job = uuid.uuid4().hex[:12]
    reel_of(pid, job).parent.mkdir(parents=True)
    return {"job": job}


@app.post("/api/projects/{pid}/homefilm/{job}/reel")
async def home_film_reel(pid: str, job: str, request: Request):
    """The next piece of what the screen filmed."""
    file = reel_of(pid, job)
    if not file.parent.is_dir():
        raise HTTPException(404)
    with file.open("ab") as f:
        async for some in request.stream():
            f.write(some)
            if f.tell() > homefilm.MOST:
                raise LedgerError("This film is getting too long.")
    return {"ok": True}


@app.delete("/api/projects/{pid}/homefilm/{job}")
def home_film_dropped(pid: str, job: str):
    shutil.rmtree(reel_of(pid, job).parent, ignore_errors=True)
    return {"ok": True}


@app.post("/api/projects/{pid}/homefilm/{job}")
def home_film(pid: str, job: str, body: HomeFilm):
    raw = reel_of(pid, job)
    if not raw.exists() or homefilm.home(pid)["photo"] is None:
        raise LedgerError("There is nothing filmed yet, or no photo of the place.")
    (homefilm.room(pid) / "home.json").write_text(body.spot.model_dump_json())
    tune = next((MUSIC / t["file"] for t in tunes() if t["file"] == body.tune), None)

    def cut():
        try:
            homefilm.make(pid, job, raw, body.cut, body.tall, body.build.model_dump(), body.spot.model_dump(), tune, lambda k, n: tell(pid, {"type": "film", "job": job, "done": k, "of": n, "seconds": 0}))
            tell(pid, {"type": "film_ready", "job": job, "url": f"/api/projects/{pid}/films/{job}.mp4"})
        except Exception as e:
            shutil.rmtree(raw.parent, ignore_errors=True)
            tell(pid, {"type": "film_failed", "job": job, "text": f"The film could not be cut: {e}"})
    later(cut)
    return {"job": job}


# ---------------------------------------------------------------- taking it out
@app.get("/api/projects/{pid}/export/{kind}")
def take_out(pid: str, kind: Literal["mpd", "xml", "picklist", "shopping", "buy"]):
    with Conn() as con:
        p = studio.project(con, pid)
        name = "".join(ch if ch.isalnum() or ch in " -_" else "_" for ch in p["name"]) or "build"
        if kind == "mpd":
            return FileResponse(p["mpd_path"], media_type="application/x-ldraw", filename=f"{name}.mpd")
        if kind == "xml":
            rows = [dict(r) for r in con.execute("SELECT part_id, color_id, COUNT(*) AS qty FROM scene_instances WHERE rev_id=? AND part_id<>'with the figure' GROUP BY 1, 2", (p["head_rev"],))]
            return PlainTextResponse(export.bricklink_xml(con, rows), media_type="application/xml", headers={"Content-Disposition": f'attachment; filename="{name}.xml"'})
        if kind == "buy":
            return PlainTextResponse(export.bricklink_xml(con, export.to_buy(con, p["head_rev"])), media_type="application/xml", headers={"Content-Disposition": f'attachment; filename="{name} to buy.xml"'})
        return HTMLResponse(export.pick_html(con, p["head_rev"], p["name"], kind == "shopping"))


@app.websocket("/ws/studio/{pid}")
async def watch(ws: WebSocket, pid: str):
    await ws.accept()
    _watchers.setdefault(pid, set()).add(ws)
    try:
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        pass
    finally:
        _watchers.get(pid, set()).discard(ws)


@app.get("/{path:path}")
def page(path: str, request: Request):
    file = (paths.DIST / path).resolve()
    if path.startswith(("api/", "files/")):
        raise HTTPException(404)
    if path and file.is_file() and file.is_relative_to(paths.DIST.resolve()):
        return FileResponse(file, headers={"Cache-Control": "public, max-age=31536000, immutable"} if path.startswith("assets/") else None)
    index = paths.DIST / "index.html"
    if not index.exists():
        return Response("The page is not built yet: cd frontend && npm run build", 503)
    return FileResponse(index, headers={"Cache-Control": "no-cache"})
