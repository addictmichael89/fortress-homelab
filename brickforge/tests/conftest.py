import sqlite3

import pytest
from backend import paths
from backend.ledger import db

SHELF = ("kits", "kit_links", "scene_instances", "project_revisions", "borrow_events", "allocations", "projects", "owned_lots", "owned_sets")


@pytest.fixture(autouse=True)
def nobody_s_files(tmp_path, monkeypatch):
    """Whatever a test writes, it never lands in the real studio's folder."""
    monkeypatch.setattr(paths, "DATA", tmp_path)


@pytest.fixture(scope="session")
def catalogue(tmp_path_factory):
    """The real Rebrickable catalogue without anybody's shelf."""
    file = tmp_path_factory.mktemp("ledger") / "base.sqlite"
    src, dst = sqlite3.connect(paths.SHARED / "brickforge.sqlite"), sqlite3.connect(file)
    src.backup(dst)
    db.init(dst)                                  # the live file may not have the newest tables yet
    dst.executescript("PRAGMA foreign_keys=OFF;" + "".join(f"DELETE FROM {t};" for t in SHELF))
    src.close()
    dst.close()
    return file


@pytest.fixture
def con(catalogue):
    """That catalogue with a shelf that is empty again after the test."""
    c = db.connect(catalogue)
    db.init(c)
    yield c
    c.execute("PRAGMA foreign_keys=OFF")
    for t in SHELF:
        c.execute(f"DELETE FROM {t}")
    c.close()
