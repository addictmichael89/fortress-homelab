"""The one way to open the ledger."""
import sqlite3
from contextlib import contextmanager
from pathlib import Path

from backend import paths

SCHEMA = Path(__file__).with_name("schema.sql").read_text()


def connect(path: Path | None = None) -> sqlite3.Connection:
    path = path or paths.DB
    path.parent.mkdir(parents=True, exist_ok=True)
    con = sqlite3.connect(path, timeout=30, isolation_level=None, check_same_thread=False)
    con.row_factory = sqlite3.Row
    con.execute("PRAGMA journal_mode=WAL")
    con.execute("PRAGMA foreign_keys=ON")
    con.execute("PRAGMA synchronous=NORMAL")
    return con


def init(con: sqlite3.Connection) -> None:
    con.executescript(SCHEMA)
    if "kit_id" not in {r[1] for r in con.execute("PRAGMA table_info(projects)")}:        # a ledger from before 1.5
        con.execute("ALTER TABLE projects ADD COLUMN kit_id INTEGER")


@contextmanager
def write(con: sqlite3.Connection):
    """One change to the ledger: all of it happens or none of it."""
    con.execute("BEGIN IMMEDIATE")
    try:
        yield con
    except BaseException:
        con.execute("ROLLBACK")
        raise
    con.execute("COMMIT")
