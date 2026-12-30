import asyncio
import json
from pathlib import Path
from typing import Any, Dict, List

import httpx
import pytest
from fastapi.testclient import TestClient

from model_router.app import create_app
from model_router.config import RouterConfig
from model_router.router_core import RouterService


def _write_test_router_yaml(tmp_path: Path) -> Path:
    p = tmp_path / "router.yaml"
    p.write_text(
        """
box: router
role: router
beat_ttl_s: 15.0
priority_max_wait_s:
  interactive: 10.0
  family: 15.0
  agent: 20.0
  batch: 30.0
boxes:
  big-box:
    lan_ip: 192.0.2.10
    role: brain
    state: live
  laptop:
    lan_ip: 192.0.2.11
    role: sprinter
    state: live
  old-tower:
    lan_ip: 192.0.2.12
    role: librarian
    state: live
  mini-pc:
    lan_ip: 192.0.2.13
    role: voice
    state: live
tiers:
  brain:
    endpoints:
      - box: big-box
        model: big-model
        endpoint: http://192.0.2.10:8000/v1
        state: live
        slots_total: 1
        gen_tps_p50: 34.9
        tier_order: 0
      - box: big-box
        model: architect
        endpoint: http://192.0.2.10:8000/v1
        state: live
        slots_total: 1
        gen_tps_p50: 25.3
        tier_order: 1
      - box: old-tower
        model: qwen2.5-7b
        endpoint: http://192.0.2.12:8125/v1
        state: live
        slots_total: 2
        gen_tps_p50: 25.0
        tier_order: 2
        degraded: true
  fast:
    endpoints:
      - box: laptop
        model: qwen3-4b-q4_k_m
        endpoint: http://192.0.2.11:18100/v1
        state: live
        slots_total: 2
        gen_tps_p50: 80.0
        tier_order: 0
      - box: old-tower
        model: qwen2.5-7b
        endpoint: http://192.0.2.12:8125/v1
        state: live
        slots_total: 2
        gen_tps_p50: 35.0
        tier_order: 1
      - box: mini-pc
        model: tiny-4b
        endpoint: http://192.0.2.13:8086/v1
        state: live
        slots_total: 1
        gen_tps_p50: 6.7
        tier_order: 2
  embed:
    endpoints:
      - box: router
        model: bge-small-en-v1.5
        endpoint: http://192.0.2.14:18120/v1
        state: planned
        slots_total: 2
""",
        encoding="utf-8",
    )
    return p


@pytest.mark.asyncio
async def test_50_concurrent_fast_requests_never_exceed_slot_budget(tmp_path: Path) -> None:
    yaml_path = _write_test_router_yaml(tmp_path)
    db_path = tmp_path / "router.db"

    in_flight_by_host: Dict[str, int] = {"192.0.2.11": 0, "192.0.2.12": 0, "192.0.2.13": 0}
    peak_by_host: Dict[str, int] = {"192.0.2.11": 0, "192.0.2.12": 0, "192.0.2.13": 0}
    budgets_by_host: Dict[str, int] = {"192.0.2.11": 2, "192.0.2.12": 2, "192.0.2.13": 1}

    async def mock_handler(request: httpx.Request) -> httpx.Response:
        host = request.url.host
        in_flight_by_host[host] += 1
        if in_flight_by_host[host] > peak_by_host[host]:
            peak_by_host[host] = in_flight_by_host[host]
        assert in_flight_by_host[host] <= budgets_by_host[host], (
            f"Host {host} exceeded slot budget: {in_flight_by_host[host]} > {budgets_by_host[host]}"
        )
        await asyncio.sleep(0.015)
        in_flight_by_host[host] -= 1
        return httpx.Response(
            200,
            json={
                "id": "chatcmpl-test",
                "choices": [
                    {
                        "index": 0,
                        "finish_reason": "stop",
                        "message": {"role": "assistant", "content": f"Handled by {host}"},
                    }
                ],
            },
        )

    transport = httpx.MockTransport(mock_handler)
    cfg = RouterConfig(router_yaml_path=str(yaml_path), db_path=str(db_path), probe_on_startup=False)
    svc = RouterService(config=cfg, http_transport=transport)
    await svc.start()
    try:
        async def _one_call(i: int) -> Dict[str, Any]:
            prio = "interactive" if i % 3 == 0 else ("agent" if i % 3 == 1 else "batch")
            data, meta = await svc.route_json_request(
                api_path="/chat/completions",
                requested_tier_or_model="fast",
                payload={"model": "fast", "messages": [{"role": "user", "content": f"hi {i}"}]},
                priority=prio,
            )
            return meta

        results = await asyncio.gather(*[_one_call(i) for i in range(50)])
        assert len(results) == 50
        for host, peak in peak_by_host.items():
            assert peak <= budgets_by_host[host]
        assert peak_by_host["192.0.2.11"] == 2
    finally:
        await svc.stop()


@pytest.mark.asyncio
async def test_failover_and_game_mode(tmp_path: Path) -> None:
    yaml_path = _write_test_router_yaml(tmp_path)
    db_path = tmp_path / "router.db"

    laptop_up = False
    big_hits = 0

    def mock_handler(request: httpx.Request) -> httpx.Response:
        nonlocal big_hits
        host = request.url.host
        if host == "192.0.2.11":
            if not laptop_up:
                raise httpx.ConnectError("laptop llama-server stopped")
            return httpx.Response(
                200,
                json={"choices": [{"finish_reason": "stop", "message": {"content": "from laptop"}}]},
            )
        if host == "192.0.2.10":
            big_hits += 1
            return httpx.Response(
                200,
                json={"choices": [{"finish_reason": "stop", "message": {"content": "from big_box"}}]},
            )
        if host == "192.0.2.12":
            return httpx.Response(
                200,
                json={"choices": [{"finish_reason": "stop", "message": {"content": "from old-tower"}}]},
            )
        return httpx.Response(500)

    transport = httpx.MockTransport(mock_handler)
    cfg = RouterConfig(router_yaml_path=str(yaml_path), db_path=str(db_path), probe_on_startup=False)
    svc = RouterService(config=cfg, http_transport=transport)
    app = create_app(service=svc)

    with TestClient(app) as client:
        # 1. With laptop stopped (laptop_up=False), fast request fails over to the old tower within 1 retry
        resp = client.post(
            "/v1/chat/completions",
            json={"model": "fast", "messages": [{"role": "user", "content": "ping"}]},
        )
        assert resp.status_code == 200
        body = resp.json()
        assert body["choices"][0]["message"]["content"] == "from old-tower"
        assert body["x_route"]["box"] == "old-tower"
        assert body["x_route"]["failover_count"] == 1

        status_doc = client.get("/status").json()
        assert status_doc["failovers_count_1h"] >= 1
        assert status_doc["failovers_last_hour"][0]["from_box"] == "laptop"
        assert status_doc["failovers_last_hour"][0]["to_box"] == "old-tower"

        # 2. Turn game_mode ON for big-box via POST /v1/beats -> zero requests reach the big box
        beat_resp = client.post(
            "/v1/beats",
            json={
                "box": "big-box",
                "role": "brain",
                "ts": 1764572400.0,
                "cpu_load": 55.0,
                "ram_free_gb": 60.0,
                "gpus": [],
                "game_mode": True,
                "streaming": False,
                "models": [],
                "status": "busy",
            },
        )
        assert beat_resp.status_code == 200

        brain_resp = client.post(
            "/v1/chat/completions",
            json={"model": "brain", "messages": [{"role": "user", "content": "plan this"}]},
        )
        assert brain_resp.status_code == 200
        brain_body = brain_resp.json()
        assert big_hits == 0
        assert brain_body["x_route"]["box"] == "old-tower"
        assert brain_body["x_route"]["degraded"] is True

        # 3. Verify embed tier returns clear 503 when only planned endpoints exist
        emb_resp = client.post(
            "/v1/embeddings",
            json={"model": "embed", "input": "hello world"},
        )
        assert emb_resp.status_code == 503
        assert "no healthy endpoint for tier embed" in emb_resp.json()["error"]


@pytest.mark.asyncio
async def test_stream_fails_over_and_only_tiers_is_respected(tmp_path: Path) -> None:
    yaml_path = _write_test_router_yaml(tmp_path)
    text = yaml_path.read_text(encoding="utf-8")
    text = text.replace("role: librarian", "role: librarian\n    only_tiers: [brain]")
    yaml_path.write_text(text, encoding="utf-8")

    def mock_handler(request: httpx.Request) -> httpx.Response:
        if request.url.host == "192.0.2.11":
            return httpx.Response(503)
        return httpx.Response(200, content=b'data: {"choices":[{"delta":{"content":"hi"}}]}\n\ndata: [DONE]\n\n')

    cfg = RouterConfig(router_yaml_path=str(yaml_path), db_path=str(tmp_path / "r.db"), probe_on_startup=False)
    svc = RouterService(config=cfg, http_transport=httpx.MockTransport(mock_handler))
    await svc.start()
    try:
        _, cands = svc.resolve_candidates("fast")
        assert [c["box"] for c in cands] == ["laptop", "mini-pc"]
        gen, meta = await svc.route_stream_request("/chat/completions", "fast", {"messages": []})
        body = b"".join([chunk async for chunk in gen])
        assert b'"hi"' in body
        assert meta["box"] == "mini-pc" and meta["failover_count"] == 1
        snap = svc.scheduler.snapshot()["endpoints"]
        assert all(e["in_flight"] == 0 for e in snap.values())
    finally:
        await svc.stop()
