"""Cities: save, load, stale revision conflict, limits, validation, deletion, and project isolation."""
from __future__ import annotations

import shutil

import pytest
from fastapi.testclient import TestClient

from backend import paths
from backend.api.app import app
from backend.api import studio
from backend.canvas import plans
from backend.ledger import db, ledger

SET = "10698-1"


@pytest.fixture
def client(catalogue, tmp_path, monkeypatch):
    if not (plans.FOLDER / SET).exists():
        pytest.skip("needs the plans of this set")
    db_file = tmp_path / "brickforge.sqlite"
    shutil.copy2(catalogue, db_file)
    monkeypatch.setattr(paths, "DB", db_file)
    monkeypatch.setattr(paths, "PROJECTS", tmp_path / "projects")
    con = db.connect(db_file)
    db.init(con)
    ledger.add_set(con, SET)
    studio.create(con, "Keep Me", SET)
    con.close()
    with TestClient(app) as c:
        yield c


def _project_snapshot(client: TestClient) -> tuple:
    projects = client.get("/api/projects").json()
    sets = client.get("/api/sets").json()
    return projects, sets


def test_city_save_load_rev_and_project_isolation(client):
    before = _project_snapshot(client)

    r = client.post("/api/cities", json={"name": "Bricktown"})
    assert r.status_code == 200
    c = r.json()
    assert c["name"] == "Bricktown"
    assert c["rev"] == 1
    assert c["size"] == 256
    assert c["things"] == []
    assert c["roads"] == []

    listed = client.get("/api/cities").json()
    assert len(listed) == 1
    assert listed[0]["id"] == c["id"]
    assert listed[0]["things"] == 0

    got = client.get(f"/api/cities/{c['id']}")
    assert got.status_code == 200
    assert got.json() == c

    payload = {
        "rev": c["rev"],
        "name": "Bricktown",
        "size": 256,
        "things": [
            {"id": "t1", "item": {"kind": "plan", "set_num": SET, "id": "frog"}, "x": -12, "z": 8, "turn": 90}
        ],
        "roads": [[0, 0], [1, 0], [1, 1]],
    }
    saved = client.put(f"/api/cities/{c['id']}", json=payload)
    assert saved.status_code == 200
    c2 = saved.json()
    assert c2["rev"] == 2
    assert len(c2["things"]) == 1
    assert c2["roads"] == [[0, 0], [1, 0], [1, 1]]

    # Old rev gives 409
    stale = client.put(f"/api/cities/{c['id']}", json=payload)
    assert stale.status_code == 409

    # Listing reflects updated thing count
    listed2 = client.get("/api/cities").json()
    assert listed2[0]["things"] == 1

    # No project or ledger state changed
    assert _project_snapshot(client) == before


def test_city_limits_and_bad_input(client):
    c = client.post("/api/cities", json={"name": "Limits"}).json()
    cid, rev = c["id"], c["rev"]

    # Blank name -> 422
    assert client.post("/api/cities", json={"name": "   "}).status_code == 422

    # Bad size -> 422
    assert client.put(f"/api/cities/{cid}", json={"rev": rev, "name": "Limits", "size": 32, "things": [], "roads": []}).status_code == 422
    assert client.put(f"/api/cities/{cid}", json={"rev": rev, "name": "Limits", "size": 9999, "things": [], "roads": []}).status_code == 422

    # Fractional coords -> 422
    assert client.put(f"/api/cities/{cid}", json={
        "rev": rev, "name": "Limits", "size": 256,
        "things": [{"id": "t1", "item": {"kind": "plan", "set_num": SET, "id": "frog"}, "x": 1.5, "z": 0, "turn": 0}],
        "roads": [],
    }).status_code == 422

    # Invalid turn -> 422
    assert client.put(f"/api/cities/{cid}", json={
        "rev": rev, "name": "Limits", "size": 256,
        "things": [{"id": "t1", "item": {"kind": "plan", "set_num": SET, "id": "frog"}, "x": 0, "z": 0, "turn": 45}],
        "roads": [],
    }).status_code == 422

    # Over 400 things -> 422
    too_many = [
        {"id": f"t{i}", "item": {"kind": "plan", "set_num": SET, "id": "frog"}, "x": 0, "z": 0, "turn": 0}
        for i in range(401)
    ]
    assert client.put(f"/api/cities/{cid}", json={
        "rev": rev, "name": "Limits", "size": 256, "things": too_many, "roads": [],
    }).status_code == 422

    # Road square outside map -> 422
    assert client.put(f"/api/cities/{cid}", json={
        "rev": rev, "name": "Limits", "size": 256, "things": [], "roads": [[8, 0]],
    }).status_code == 422

    # Unknown item -> clear 4xx
    unk = client.put(f"/api/cities/{cid}", json={
        "rev": rev, "name": "Limits", "size": 256,
        "things": [{"id": "t1", "item": {"kind": "plan", "set_num": SET, "id": "no_such_thing"}, "x": 0, "z": 0, "turn": 0}],
        "roads": [],
    })
    assert 400 <= unk.status_code < 500

    # Exactly 400 things succeeds
    exact_400 = too_many[:400]
    ok = client.put(f"/api/cities/{cid}", json={
        "rev": rev, "name": "Limits", "size": 256, "things": exact_400, "roads": [],
    })
    assert ok.status_code == 200
    assert len(ok.json()["things"]) == 400


def test_city_delete_and_404(client):
    before = _project_snapshot(client)
    c = client.post("/api/cities", json={"name": "Gone"}).json()
    cid = c["id"]

    assert client.delete(f"/api/cities/{cid}").status_code == 200
    assert client.get(f"/api/cities/{cid}").status_code == 404
    assert client.delete(f"/api/cities/{cid}").status_code == 404
    assert _project_snapshot(client) == before
