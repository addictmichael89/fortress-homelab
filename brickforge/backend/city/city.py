"""Cities: maps filled with kits, builds, objects, and roads, stored independently of projects and ledger."""
from __future__ import annotations

import json
import math
import uuid
from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import HTTPException
from pydantic import BaseModel, BeforeValidator, Field, model_validator

from backend.api import objects
from backend.canvas.canvas import Refused
from backend.ledger import db
from backend.ledger.ledger import LedgerError


def _whole_int(v):
    if isinstance(v, bool) or not isinstance(v, (int, float)) or isinstance(v, float) and not v.is_integer():
        raise ValueError("must be a whole number")
    return int(v)


def _clean_name(v):
    if not isinstance(v, str):
        raise ValueError("must be text")
    s = v.strip()
    if not s or len(s) > 80:
        raise ValueError("name must be 1 to 80 characters")
    return s


def _turn_deg(v):
    n = _whole_int(v)
    if n not in (0, 90, 180, 270):
        raise ValueError("turn must be 0, 90, 180, or 270")
    return n


WholeInt = Annotated[int, BeforeValidator(_whole_int)]
CleanName = Annotated[str, BeforeValidator(_clean_name)]
TurnDeg = Annotated[Literal[0, 90, 180, 270], BeforeValidator(_turn_deg)]

TABLE_SQL = """
CREATE TABLE IF NOT EXISTS cities (
    id      TEXT PRIMARY KEY,
    name    TEXT NOT NULL,
    rev     INTEGER NOT NULL,
    data    TEXT NOT NULL,
    updated TEXT NOT NULL
)
"""


class CityCreate(BaseModel):
    name: CleanName


class CityItem(BaseModel):
    kind: Literal["plan", "set", "build", "official", "bricks", "kit"]
    set_num: str | None = Field(None, max_length=40)
    id: str | None = Field(None, max_length=120)


class CityThing(BaseModel):
    id: CleanName
    item: CityItem
    x: WholeInt
    z: WholeInt
    turn: TurnDeg = 0


class CityPut(BaseModel):
    rev: WholeInt = Field(ge=1)
    name: CleanName
    size: WholeInt = Field(256, ge=64, le=1024)
    things: list[CityThing] = Field(default_factory=list, max_length=400)
    roads: list[tuple[WholeInt, WholeInt]] = Field(default_factory=list, max_length=1024)

    @model_validator(mode="after")
    def _check_bounds(self):
        seen_ids: set[str] = set()
        for t in self.things:
            if t.id in seen_ids:
                raise ValueError(f"duplicate thing id {t.id!r}")
            seen_ids.add(t.id)
            if abs(t.x) > self.size or abs(t.z) > self.size:
                raise ValueError(f"thing {t.id!r} is outside the map")
        limit = math.ceil(self.size / 32)
        dedup_roads: list[tuple[int, int]] = []
        seen_roads: set[tuple[int, int]] = set()
        for col, row in self.roads:
            if not (0 <= col < limit and 0 <= row < limit):
                raise ValueError(f"road square [{col}, {row}] is outside the map")
            if (col, row) not in seen_roads:
                seen_roads.add((col, row))
                dedup_roads.append((col, row))
        self.roads = dedup_roads
        return self


def ensure(con) -> None:
    con.execute(TABLE_SQL)


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def _row_to_city(r) -> dict:
    d = json.loads(r["data"])
    return {
        "id": r["id"],
        "name": r["name"],
        "rev": r["rev"],
        "size": d.get("size", 256),
        "things": d.get("things", []),
        "roads": d.get("roads", []),
    }


def _validate_items(con, things: list[CityThing]) -> None:
    seen: set[tuple[str, str | None, str | None]] = set()
    for t in things:
        key = (t.item.kind, t.item.set_num, t.item.id)
        if key in seen:
            continue
        seen.add(key)
        try:
            if t.item.kind == "kit":
                objects.kit_row(con, t.item.id)          # reading all its bricks at every save would take seconds
                continue
            objects.read(con, [t.item.model_dump()], None)
        except (Refused, LedgerError, ValueError) as e:
            raise HTTPException(400, f"Unknown item: {e}") from e


def list_cities(con) -> list[dict]:
    ensure(con)
    rows = con.execute("SELECT id, name, data, updated FROM cities ORDER BY updated DESC, rowid DESC").fetchall()
    return [
        {
            "id": r["id"],
            "name": r["name"],
            "things": len(json.loads(r["data"]).get("things", ())),
            "updated": r["updated"],
        }
        for r in rows
    ]


def create_city(con, name: str) -> dict:
    ensure(con)
    cid = uuid.uuid4().hex[:12]
    data = {"size": 256, "things": [], "roads": []}
    now = _now()
    with db.write(con):
        con.execute(
            "INSERT INTO cities (id, name, rev, data, updated) VALUES (?, ?, 1, ?, ?)",
            (cid, name, json.dumps(data), now),
        )
    return {"id": cid, "name": name, "rev": 1, **data}


def get_city(con, cid: str) -> dict:
    ensure(con)
    r = con.execute("SELECT id, name, rev, data FROM cities WHERE id=?", (cid,)).fetchone()
    if not r:
        raise HTTPException(404, "No such city.")
    return _row_to_city(r)


def save_city(con, cid: str, body: CityPut) -> dict:
    ensure(con)
    r = con.execute("SELECT rev FROM cities WHERE id=?", (cid,)).fetchone()
    if not r:
        raise HTTPException(404, "No such city.")
    if r["rev"] != body.rev:
        raise HTTPException(409, "This city has moved on since your last look.")
    _validate_items(con, body.things)
    data = {
        "size": body.size,
        "things": [t.model_dump() for t in body.things],
        "roads": [[c, row] for c, row in body.roads],
    }
    now = _now()
    new_rev = body.rev + 1
    with db.write(con):
        cur = con.execute(
            "UPDATE cities SET name=?, rev=?, data=?, updated=? WHERE id=? AND rev=?",
            (body.name, new_rev, json.dumps(data), now, cid, body.rev),
        )
        if cur.rowcount == 0:
            raise HTTPException(409, "This city has moved on since your last look.")
    return {"id": cid, "name": body.name, "rev": new_rev, **data}


def delete_city(con, cid: str) -> dict:
    ensure(con)
    with db.write(con):
        cur = con.execute("DELETE FROM cities WHERE id=?", (cid,))
        if cur.rowcount == 0:
            raise HTTPException(404, "No such city.")
    return {"ok": True}
