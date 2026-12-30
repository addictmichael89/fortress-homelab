"""What an assembly has done so far, kept in SQLite (WAL) brick by brick, so it can stop at any moment and go on from the next step.

The model never gets the history. It gets the goal card, which stays the same for the whole build and so stays in its cache, and one short line
about where the build is, written anew from these tables."""
from __future__ import annotations

import json
import sqlite3
import time
import uuid

import numpy as np

from backend import paths

FILE = paths.DATA / "assembler.sqlite"
TABLES = """
CREATE TABLE IF NOT EXISTS runs (run_id TEXT PRIMARY KEY, project_id TEXT, set_num TEXT, title TEXT, goal TEXT NOT NULL, plan TEXT NOT NULL,
    state TEXT NOT NULL DEFAULT 'running' CHECK (state IN ('running','paused','stuck','done')), note TEXT NOT NULL DEFAULT '', began REAL, touched REAL);
CREATE TABLE IF NOT EXISTS laid (run_id TEXT, n INTEGER, step INTEGER, spurt INTEGER, part TEXT, ldraw TEXT, color INTEGER, place TEXT, snaps INTEGER, looks REAL, by TEXT, at REAL,
    PRIMARY KEY (run_id, n)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS steps_done (run_id TEXT, step INTEGER, camera TEXT, looks REAL, says TEXT, PRIMARY KEY (run_id, step)) WITHOUT ROWID;
"""


def connect(file=None) -> sqlite3.Connection:
    con = sqlite3.connect(file or FILE, timeout=30, isolation_level=None)
    con.row_factory = sqlite3.Row
    con.executescript("PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL;" + TABLES)
    return con


def begin(con, project_id: str, set_num: str, title: str, goal: dict, plan: list[dict]) -> str:
    """`goal` is what the thing is; `plan` lists every step: number, book, page, section and the bricks it asks for."""
    run = uuid.uuid4().hex[:12]
    now = time.time()
    con.execute("INSERT INTO runs (run_id, project_id, set_num, title, goal, plan, began, touched) VALUES (?,?,?,?,?,?,?,?)", (run, project_id, set_num, title, json.dumps(goal), json.dumps(plan), now, now))
    return run


def get(con, run: str) -> dict:
    r = con.execute("SELECT * FROM runs WHERE run_id=?", (run,)).fetchone()
    if not r:
        raise KeyError(run)
    return {**dict(r), "goal": json.loads(r["goal"]), "plan": json.loads(r["plan"])}


def latest(con, project_id: str) -> dict | None:
    r = con.execute("SELECT run_id FROM runs WHERE project_id=? ORDER BY began DESC LIMIT 1", (project_id,)).fetchone()
    return get(con, r[0]) if r else None


def mark(con, run: str, state: str, note: str = ""):
    con.execute("UPDATE runs SET state=?, note=?, touched=? WHERE run_id=?", (state, note, time.time(), run))


def lay(con, run: str, step: int, spurt: int, bricks: list[dict]):
    """Saves one spurt, all of it or none."""
    con.execute("BEGIN IMMEDIATE")
    try:
        n = con.execute("SELECT COALESCE(MAX(n), 0) FROM laid WHERE run_id=?", (run,)).fetchone()[0]
        con.executemany("INSERT INTO laid VALUES (?,?,?,?,?,?,?,?,?,?,?,?)", [(run, n + k, step, spurt, b["part"], b["ldraw"], b["color"], json.dumps([round(float(v), 4) for v in (*b["pos"], *np.ravel(b["rot"]))]),
                         b["snaps"], b.get("looks"), b["by"], time.time()) for k, b in enumerate(bricks, 1)])
        con.execute("UPDATE runs SET touched=? WHERE run_id=?", (time.time(), run))
        con.execute("COMMIT")
    except BaseException:
        con.execute("ROLLBACK")
        raise


def finish_step(con, run: str, step: int, camera, looks: float, says: str = ""):
    con.execute("INSERT OR REPLACE INTO steps_done VALUES (?,?,?,?,?)", (run, step, json.dumps(camera), looks, says))


def bricks(con, run: str) -> list[dict]:
    return [{**dict(r), "place": json.loads(r["place"])} for r in con.execute("SELECT * FROM laid WHERE run_id=? ORDER BY n", (run,))]


def resume(con, run: str) -> int:
    """Index in the plan of the step to do next. Bricks of a step that was cut off halfway are taken up again, so a step is always whole."""
    r = get(con, run)
    done = {s[0] for s in con.execute("SELECT step FROM steps_done WHERE run_id=?", (run,))}
    at = next((k for k in range(len(r["plan"])) if k not in done), len(r["plan"]))
    con.execute("DELETE FROM laid WHERE run_id=? AND step>=?", (run, at))
    return at


def goal_card(r: dict) -> str:
    """The part of every prompt that never changes during a build: what is being built, and out of which sections."""
    sections: dict[str, list[int]] = {}
    for k, s in enumerate(r["plan"], 1):
        sections.setdefault(s.get("section") or "the build", []).append(k)
    g = r["goal"]
    lines = [f"THE GOAL: you are building \"{r['title']}\" out of {g['pieces']} loose LEGO bricks, in {len(r['plan'])} steps, following its building book."]
    if g.get("looks"):
        lines.append(f"The finished thing: {g['looks']}")
    lines += ["Its sections: " + "; ".join(f"{name} (steps {min(k)}-{max(k)})" for name, k in sections.items()) + ".",
              "Every brick must really click onto the build, and the build must look like the book's picture before a step counts."]
    return "\n".join(lines)


def where_card(con, r: dict, at: int) -> str:
    """One short line on where the build is, the same length at step 900 as at step 1."""
    down = con.execute("SELECT COUNT(*) FROM laid WHERE run_id=?", (r["run_id"],)).fetchone()[0]
    last = con.execute("SELECT says FROM steps_done WHERE run_id=? AND says<>'' ORDER BY step DESC LIMIT 1", (r["run_id"],)).fetchone()
    section = r["plan"][min(at, len(r["plan"]) - 1)].get("section") or "the build"
    return f"WHERE YOU ARE: step {at + 1} of {len(r['plan'])}, in {section}; {down} of {r['goal']['pieces']} bricks are down." + (f" Just finished: {last[0]}" if last else "")
