import asyncio
import copy
import json
import logging
import os
import re
import time
from typing import Any, AsyncIterator, Dict, List, Optional, Tuple

import httpx

from model_router.config import DEFAULT_PRIORITY_MAX_WAIT_S, RouterConfig
from model_router.db import RouterDatabase
from model_router.scheduler import PrioritySlotScheduler

log = logging.getLogger("model_router")


def _normalize_openai_base(endpoint: str) -> str:
    ep = endpoint.rstrip("/")
    if ep.endswith("/v1"):
        return ep
    return f"{ep}/v1"


def _endpoint_key(box: str, endpoint: str, model_id: str = "") -> str:
    """
    Concurrency slot key:
    - For llama-swap or single-GPU servers on a box+port, slots are shared across the server URL.
    - Include box and base URL so all models on the same llama-swap / llama-server share its slot budget,
      unless distinct ports are used.
    """
    base = _normalize_openai_base(endpoint)
    return f"{box}@{base}"


def _extract_usable_content(data: Dict[str, Any]) -> Tuple[bool, str]:
    """
    Validate OpenAI chat completion JSON payload.
    Returns (is_valid, failure_reason).
    Empty output, or an unterminated <think> with no content or tool_calls, is a failure.
    """
    choices = data.get("choices")
    if not isinstance(choices, list) or not choices:
        return False, "missing_choices"
    first = choices[0] if isinstance(choices[0], dict) else {}
    msg = first.get("message") if isinstance(first.get("message"), dict) else {}
    tool_calls = msg.get("tool_calls")
    if isinstance(tool_calls, list) and len(tool_calls) > 0:
        return True, ""

    raw_content = str(msg.get("content") or "")
    # Strip <think>...</think> blocks if embedded in content
    cleaned = re.sub(r"<think>[\s\S]*?</think>\s*", "", raw_content)
    if "<think>" in cleaned and "</think>" not in cleaned:
        cleaned = cleaned.split("<think>", 1)[0]
    cleaned = cleaned.strip()

    if not cleaned:
        finish = str(first.get("finish_reason") or "")
        if finish == "length":
            return False, "empty_output_budget_exhausted"
        return False, "empty_output"
    return True, ""


def _auth_headers(cand: Dict[str, Any]) -> Dict[str, str]:
    """Bearer token for endpoints that need one ; the token lives in the env, not router.yaml."""
    name = cand.get("auth_env")
    token = os.environ.get(str(name), "").strip() if name else ""
    return {"Authorization": f"Bearer {token}"} if token else {}


class RouteExhaustedError(RuntimeError):
    def __init__(
        self,
        tier: str,
        message: str,
        attempts: List[Dict[str, Any]],
        status_code: int = 503,
    ) -> None:
        super().__init__(message)
        self.tier = tier
        self.attempts = attempts
        self.status_code = status_code


class RouterService:
    def __init__(
        self,
        config: Optional[RouterConfig] = None,
        http_transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> None:
        self.config = config or RouterConfig()
        self.http_transport = http_transport
        self.db = RouterDatabase(self.config.db_path)
        self.scheduler = PrioritySlotScheduler()

        self._client: Optional[httpx.AsyncClient] = None
        self._beats: Dict[str, Dict[str, Any]] = {}
        self._dynamic_tiers: Dict[str, List[Dict[str, Any]]] = {}
        self._endpoint_health_overrides: Dict[str, bool] = {}
        self._rerank_probed_ok: Optional[bool] = None
        self._sweeper_task: Optional[asyncio.Task[None]] = None
        self._stop_event = asyncio.Event()

        self.spec = self.config.load_spec()
        self._init_from_db_and_spec()

    def _init_from_db_and_spec(self) -> None:
        # Load persisted beats from SQLite
        persisted = self.db.load_all_beats()
        for box, record in persisted.items():
            self._beats[box] = record
            self._apply_beat_to_scheduler(box, record["payload"])

        # Register static live endpoints from router.yaml into scheduler
        tiers_cfg = self.spec.get("tiers", {})
        for tier_name, t_info in tiers_cfg.items():
            if not isinstance(t_info, dict):
                continue
            for ep in t_info.get("endpoints", []):
                if not isinstance(ep, dict):
                    continue
                if str(ep.get("state", "live")).lower() != "live":
                    continue
                box = str(ep.get("box", "unknown"))
                url = str(ep.get("endpoint", ""))
                slots = int(ep.get("slots_total", 1))
                key = _endpoint_key(box, url, str(ep.get("model", "")))
                self.scheduler.ensure_endpoint(key, box, url, slots)

    def _apply_beat_to_scheduler(self, box: str, payload: Dict[str, Any]) -> None:
        models = payload.get("models")
        if not isinstance(models, list):
            return
        for m in models:
            if not isinstance(m, dict):
                continue
            state = str(m.get("state", "live")).lower()
            if state == "planned":
                continue
            ep_url = str(m.get("endpoint", ""))
            if not ep_url:
                continue
            # If the beat reports 127.0.0.1 or localhost, rewrite to the box's known LAN IP
            ep_url = self._resolve_box_url(box, ep_url, payload)
            m["resolved_endpoint"] = ep_url
            slots_total = int(m.get("slots_total", 1))
            slots_busy = int(m.get("slots_busy", 0))
            key = _endpoint_key(box, ep_url, str(m.get("id", "")))
            self.scheduler.update_remote_slots(
                key, box, ep_url, slots_total, slots_busy
            )

    def _resolve_box_url(
        self, box: str, ep_url: str, beat_payload: Optional[Dict[str, Any]] = None
    ) -> str:
        if "127.0.0.1" not in ep_url and "localhost" not in ep_url:
            return ep_url
        lan_ip: Optional[str] = None
        if beat_payload and beat_payload.get("lan_ip"):
            lan_ip = str(beat_payload["lan_ip"])
        if not lan_ip:
            boxes_cfg = self.spec.get("boxes", {})
            if isinstance(boxes_cfg.get(box), dict):
                lan_ip = boxes_cfg[box].get("lan_ip")
        if lan_ip:
            return ep_url.replace("127.0.0.1", lan_ip).replace("localhost", lan_ip)
        return ep_url

    async def start(self) -> None:
        self._client = httpx.AsyncClient(
            transport=self.http_transport,
            timeout=httpx.Timeout(120.0, connect=3.0),
        )
        if self.config.probe_on_startup:
            await self.probe_optional_tiers()
        self._stop_event.clear()
        self._sweeper_task = asyncio.create_task(self._sweeper_loop())

    async def stop(self) -> None:
        self._stop_event.set()
        if self._sweeper_task is not None:
            self._sweeper_task.cancel()
            try:
                await self._sweeper_task
            except asyncio.CancelledError:
                pass
        if self._client is not None:
            await self._client.aclose()
            self._client = None

    async def _sweeper_loop(self) -> None:
        while not self._stop_event.is_set():
            try:
                await asyncio.sleep(2.0)
                self.sweep_stale_beats()
            except asyncio.CancelledError:
                break
            except Exception as exc:
                log.error("Sweeper error: %s", exc)

    def sweep_stale_beats(self, now: Optional[float] = None) -> None:
        ts_now = now if now is not None else time.time()
        ttl = float(self.spec.get("beat_ttl_s", self.config.beat_ttl_s))
        for box, rec in list(self._beats.items()):
            age = ts_now - float(rec.get("received_at", 0.0))
            payload = rec.get("payload", {})
            if age > ttl and isinstance(payload, dict):
                payload["status"] = "down"
                payload["stale"] = True

    async def probe_optional_tiers(self) -> None:
        """
        Probe rerank candidates at startup with one tiny request.
        If a rerank endpoint does not return valid JSON rankings, mark it unavailable.
        """
        if self._client is None:
            return
        tiers_cfg = self.spec.get("tiers", {})
        rerank_cfg = tiers_cfg.get("rerank", {})
        endpoints = (
            rerank_cfg.get("endpoints", []) if isinstance(rerank_cfg, dict) else []
        )
        any_ok = False
        for ep in endpoints:
            if (
                not isinstance(ep, dict)
                or str(ep.get("state", "live")).lower() != "live"
            ):
                continue
            box = str(ep.get("box", "unknown"))
            base_url = _normalize_openai_base(str(ep.get("endpoint", "")))
            model_id = str(ep.get("model", "rerank"))
            key = _endpoint_key(box, base_url, model_id)
            try:
                resp = await self._client.post(
                    f"{base_url}/rerank",
                    json={
                        "model": model_id,
                        "query": "ping",
                        "documents": ["pong"],
                    },
                    timeout=3.0,
                )
                if resp.status_code == 200:
                    body = resp.json()
                    if isinstance(body, dict) and ("results" in body or "data" in body):
                        self._endpoint_health_overrides[key] = True
                        any_ok = True
                    else:
                        self._endpoint_health_overrides[key] = False
                else:
                    self._endpoint_health_overrides[key] = False
            except Exception:
                self._endpoint_health_overrides[key] = False
        self._rerank_probed_ok = any_ok

    def ingest_beat(
        self, payload: Dict[str, Any], now: Optional[float] = None
    ) -> Dict[str, Any]:
        ts_now = now if now is not None else time.time()
        box = str(payload.get("box") or payload.get("node_id") or "unknown")
        payload_copy = copy.deepcopy(payload)
        payload_copy["box"] = box
        payload_copy["stale"] = False

        self._beats[box] = {
            "received_at": ts_now,
            "payload": payload_copy,
        }
        self._apply_beat_to_scheduler(box, payload_copy)
        self.db.upsert_beat(box, ts_now, payload_copy)

        # Also support dynamic tier registrations sent in a beat
        if isinstance(payload_copy.get("register_tiers"), dict):
            for t_name, ep_list in payload_copy["register_tiers"].items():
                if isinstance(ep_list, list):
                    cleaned_eps: List[Dict[str, Any]] = []
                    for ep in ep_list:
                        if isinstance(ep, dict):
                            ep_c = dict(ep)
                            ep_box = str(ep_c.get("box", box))
                            ep_url = self._resolve_box_url(
                                ep_box, str(ep_c.get("endpoint", "")), payload_copy
                            )
                            ep_c["box"] = ep_box
                            ep_c["endpoint"] = ep_url
                            slots = int(ep_c.get("slots_total", 1))
                            key = _endpoint_key(
                                ep_box, ep_url, str(ep_c.get("model", ""))
                            )
                            self.scheduler.ensure_endpoint(key, ep_box, ep_url, slots)
                            cleaned_eps.append(ep_c)
                    self._dynamic_tiers[str(t_name)] = cleaned_eps

        return {"ok": True, "box": box, "received_at": ts_now}

    def remove_beat(self, box: str) -> Dict[str, Any]:
        self._beats.pop(box, None)
        # Remove any dynamic tiers owned exclusively by this box
        for t_name in list(self._dynamic_tiers.keys()):
            rem = [e for e in self._dynamic_tiers[t_name] if e.get("box") != box]
            if rem:
                self._dynamic_tiers[t_name] = rem
            else:
                self._dynamic_tiers.pop(t_name, None)
        deleted = self.db.delete_beat(box)
        return {"ok": True, "box": box, "deleted": deleted}

    def is_box_in_game_mode(self, box: str) -> bool:
        rec = self._beats.get(box)
        if not rec:
            return False
        payload = rec.get("payload", {})
        return bool(payload.get("game_mode") is True)

    def is_box_down(self, box: str, now: Optional[float] = None) -> bool:
        self.sweep_stale_beats(now=now)
        rec = self._beats.get(box)
        if not rec:
            # If we have never received a beat from this box, treat static config as eligible
            # until beats arrive or unless explicitly marked down.
            return False
        payload = rec.get("payload", {})
        if payload.get("status") == "down" or payload.get("stale") is True:
            return True
        return False

    def _get_live_beat_model(self, box: str, model_id: str) -> Optional[Dict[str, Any]]:
        rec = self._beats.get(box)
        if not rec:
            return None
        payload = rec.get("payload", {})
        models = payload.get("models", [])
        if not isinstance(models, list):
            return None
        for m in models:
            if isinstance(m, dict) and str(m.get("id")) == model_id:
                return m
        return None

    def resolve_candidates(
        self,
        requested_model_or_tier: str,
        priority: str = "interactive",
    ) -> Tuple[str, List[Dict[str, Any]]]:
        """
        Resolve a requested tier name (e.g. `fast`, `brain`, `coder`, `research`, `tiny`, `embed`, `rerank`)
        or explicit model ID into an ordered list of healthy candidate
        endpoints.
        Placement rules:
        1. Filter out `state: planned`.
        2. Filter out boxes that are `down` (missed >=3 beats) or whose model status in the beat is `down`.
        3. Respect game_mode: if a box has `game_mode: true` (say, the gaming PC), exclude it so zero
           requests reach it while a game is running.
        4. Sort primary candidates by:
           - tier sequence / role priority (primary before degraded fallbacks unless same rank)
           - availability of free slots right now (`free_slots > 0`)
           - highest `gen_tps_p50` (from live beat or config)
        """
        tiers_cfg = self.spec.get("tiers", {})
        raw_list: List[Dict[str, Any]] = []
        tier_name = requested_model_or_tier

        if requested_model_or_tier in self._dynamic_tiers:
            raw_list = list(self._dynamic_tiers[requested_model_or_tier])
        elif requested_model_or_tier in tiers_cfg and isinstance(
            tiers_cfg[requested_model_or_tier], dict
        ):
            raw_list = list(tiers_cfg[requested_model_or_tier].get("endpoints", []))
        else:
            # Explicit model ID lookup across all configured tiers and live beats
            matched_eps: List[Dict[str, Any]] = []
            seen_keys = set()
            for t_key, t_val in tiers_cfg.items():
                if not isinstance(t_val, dict):
                    continue
                for ep in t_val.get("endpoints", []):
                    if (
                        isinstance(ep, dict)
                        and str(ep.get("model")) == requested_model_or_tier
                    ):
                        k = (ep.get("box"), ep.get("endpoint"), ep.get("model"))
                        if k not in seen_keys:
                            seen_keys.add(k)
                            matched_eps.append(ep)
                            tier_name = t_key
            # Also search live beats for explicit model ID
            for box, rec in self._beats.items():
                payload = rec.get("payload", {})
                for m in payload.get("models", []):
                    if (
                        isinstance(m, dict)
                        and str(m.get("id")) == requested_model_or_tier
                    ):
                        ep_url = m.get("resolved_endpoint") or self._resolve_box_url(
                            box, str(m.get("endpoint", "")), payload
                        )
                        k = (box, ep_url, requested_model_or_tier)
                        if k not in seen_keys:
                            seen_keys.add(k)
                            matched_eps.append(
                                {
                                    "box": box,
                                    "model": requested_model_or_tier,
                                    "endpoint": ep_url,
                                    "state": m.get("state", "live"),
                                    "slots_total": m.get("slots_total", 1),
                                    "gen_tps_p50": m.get("gen_tps_p50"),
                                    "tier_order": 0,
                                }
                            )
                            tier_name = str(m.get("tier") or requested_model_or_tier)
            raw_list = matched_eps

        candidates: List[Dict[str, Any]] = []
        for idx, ep in enumerate(raw_list):
            if not isinstance(ep, dict):
                continue
            state = str(ep.get("state", "live")).lower()
            if state != "live":
                continue

            box = str(ep.get("box", "unknown"))
            model_id = str(ep.get("model", requested_model_or_tier))
            ep_url = self._resolve_box_url(box, str(ep.get("endpoint", "")))
            if not ep_url:
                continue

            # A box can be kept for certain tiers only: `only_tiers: [math, science]` in router.yaml
            box_cfg = self.spec.get("boxes", {}).get(box)
            only = box_cfg.get("only_tiers") if isinstance(box_cfg, dict) else None
            if only and tier_name not in only:
                continue

            # Game mode rule: zero requests reach a box with game_mode=True
            if self.is_box_in_game_mode(box):
                continue

            # Box heartbeat status check
            if self.is_box_down(box):
                continue

            key = _endpoint_key(box, ep_url, model_id)
            if self._endpoint_health_overrides.get(key) is False:
                continue

            beat_m = self._get_live_beat_model(box, model_id)
            if beat_m is not None:
                if str(beat_m.get("status", "ok")).lower() == "down":
                    continue
                slots_total = int(
                    beat_m.get("slots_total") or ep.get("slots_total") or 1
                )
                tps = beat_m.get("gen_tps_p50")
                if tps is None:
                    tps = ep.get("gen_tps_p50")
            else:
                slots_total = int(ep.get("slots_total") or 1)
                tps = ep.get("gen_tps_p50")

            tps_val = float(tps) if tps is not None else 0.0
            slot_state = self.scheduler.ensure_endpoint(key, box, ep_url, slots_total)
            free_now = 1 if slot_state.can_acquire_now() else 0
            tier_order = int(ep.get("tier_order", idx))
            degraded = bool(ep.get("degraded", False))

            candidates.append(
                {
                    "key": key,
                    "box": box,
                    "model": model_id,
                    "endpoint": _normalize_openai_base(ep_url),
                    "slots_total": slots_total,
                    "free_now": free_now,
                    "gen_tps_p50": tps_val,
                    "tier_order": tier_order,
                    "degraded": degraded,
                    "timeout_s": float(ep.get("timeout_s", 120.0)),
                    "auth_env": ep.get("auth_env"),
                }
            )

        # Sort candidates:
        # 1. Non-degraded before degraded
        # 2. Has free slot right now (1 before 0) within same tier_order group, OR sort by tier_order then tps
        # Specifically: among endpoints with same tier_order, prefer free_now=1 and highest gen_tps_p50.
        candidates.sort(
            key=lambda c: (
                1 if c["degraded"] else 0,
                c["tier_order"],
                -c["free_now"],
                -c["gen_tps_p50"],
            )
        )
        return tier_name, candidates

    async def route_json_request(
        self,
        api_path: str,
        requested_tier_or_model: str,
        payload: Dict[str, Any],
        priority: str = "interactive",
        validate_chat: bool = True,
    ) -> Tuple[Dict[str, Any], Dict[str, Any]]:
        """
        Route a non-streaming POST request (`/v1/chat/completions`, `/v1/embeddings`, `/v1/rerank`)
        across the resolved failover chain with per-endpoint slot acquisition and priority queuing.
        Returns (response_json, route_metadata).
        """
        if self._client is None:
            self._client = httpx.AsyncClient(
                transport=self.http_transport,
                timeout=httpx.Timeout(120.0, connect=3.0),
            )

        tier_name, candidates = self.resolve_candidates(
            requested_tier_or_model, priority=priority
        )
        if not candidates:
            raise RouteExhaustedError(
                tier=tier_name,
                message=f"no healthy endpoint for tier {requested_tier_or_model}",
                attempts=[],
                status_code=503,
            )

        wait_map = self.spec.get("priority_max_wait_s", DEFAULT_PRIORITY_MAX_WAIT_S)
        max_wait_s = float(wait_map.get(priority.lower(), 30.0))

        attempts: List[Dict[str, Any]] = []
        remaining = list(candidates)
        prev_failed_cand: Optional[Dict[str, Any]] = None
        last_reason = "unknown"

        while remaining:
            candidate_keys = [c["key"] for c in remaining]
            try:
                acquired_key, queued_ms = await self.scheduler.acquire(
                    candidate_keys=candidate_keys,
                    priority=priority,
                    max_wait_s=max_wait_s,
                )
            except TimeoutError as exc:
                attempts.append({"error": str(exc), "priority": priority})
                raise RouteExhaustedError(
                    tier=tier_name,
                    message=f"queue timeout waiting for tier {requested_tier_or_model}",
                    attempts=attempts,
                    status_code=429,
                )

            # Match the acquired key back to candidate metadata
            cand = next(
                (c for c in remaining if c["key"] == acquired_key), remaining[0]
            )
            if prev_failed_cand is not None:
                self.db.record_failover(
                    tier=tier_name,
                    from_box=prev_failed_cand["box"],
                    from_model=prev_failed_cand["model"],
                    from_endpoint=prev_failed_cand["endpoint"],
                    to_box=cand["box"],
                    to_model=cand["model"],
                    to_endpoint=cand["endpoint"],
                    reason=last_reason,
                )
                prev_failed_cand = None

            req_body = copy.deepcopy(payload)
            req_body["model"] = cand["model"]
            req_body.pop("priority", None)
            target_url = f"{cand['endpoint']}{api_path}"

            t_start = time.monotonic()
            had_err = False
            try:
                resp = await self._client.post(
                    target_url,
                    json=req_body,
                    headers=_auth_headers(cand),
                    timeout=cand["timeout_s"],
                )
                elapsed_ms = round((time.monotonic() - t_start) * 1000.0, 2)

                if resp.status_code >= 500 or resp.status_code in (408, 429):
                    had_err = True
                    last_reason = f"http_{resp.status_code}"
                    attempts.append(
                        {
                            "box": cand["box"],
                            "model": cand["model"],
                            "endpoint": cand["endpoint"],
                            "http": resp.status_code,
                            "reason": last_reason,
                            "elapsed_ms": elapsed_ms,
                        }
                    )
                    prev_failed_cand = cand
                    remaining = [
                        c
                        for c in remaining
                        if c["key"] != cand["key"] or c["model"] != cand["model"]
                    ]
                    continue

                if resp.status_code >= 400:
                    # 4xx client error (unless model not found 404 on that backend)
                    if resp.status_code == 404:
                        had_err = True
                        last_reason = "http_404"
                        attempts.append(
                            {
                                "box": cand["box"],
                                "model": cand["model"],
                                "endpoint": cand["endpoint"],
                                "http": 404,
                                "reason": last_reason,
                            }
                        )
                        prev_failed_cand = cand
                        remaining = [
                            c
                            for c in remaining
                            if not (
                                c["key"] == cand["key"] and c["model"] == cand["model"]
                            )
                        ]
                        continue
                    resp.raise_for_status()

                data = resp.json()
                if validate_chat:
                    ok_content, fail_reason = _extract_usable_content(data)
                    if not ok_content:
                        had_err = True
                        last_reason = fail_reason
                        attempts.append(
                            {
                                "box": cand["box"],
                                "model": cand["model"],
                                "endpoint": cand["endpoint"],
                                "http": resp.status_code,
                                "reason": fail_reason,
                                "elapsed_ms": elapsed_ms,
                            }
                        )
                        prev_failed_cand = cand
                        remaining = [
                            c
                            for c in remaining
                            if not (
                                c["key"] == cand["key"] and c["model"] == cand["model"]
                            )
                        ]
                        continue

                route_meta = {
                    "tier": tier_name,
                    "requested": requested_tier_or_model,
                    "box": cand["box"],
                    "model": cand["model"],
                    "endpoint": cand["endpoint"],
                    "priority": priority,
                    "degraded": cand["degraded"],
                    "queued_ms": queued_ms,
                    "elapsed_ms": elapsed_ms,
                    "failover_count": len(attempts),
                    "attempts": attempts,
                }
                if isinstance(data, dict):
                    data["x_route"] = route_meta
                return data, route_meta

            except (httpx.HTTPError, ValueError) as exc:
                had_err = True
                last_reason = f"{exc.__class__.__name__}"
                attempts.append(
                    {
                        "box": cand["box"],
                        "model": cand["model"],
                        "endpoint": cand["endpoint"],
                        "reason": f"{exc.__class__.__name__}: {exc}"[:160],
                    }
                )
                prev_failed_cand = cand
                remaining = [
                    c
                    for c in remaining
                    if not (c["key"] == cand["key"] and c["model"] == cand["model"])
                ]
                continue
            finally:
                await self.scheduler.release(cand["key"], had_error=had_err)

        if prev_failed_cand is not None:
            self.db.record_failover(
                tier=tier_name,
                from_box=prev_failed_cand["box"],
                from_model=prev_failed_cand["model"],
                from_endpoint=prev_failed_cand["endpoint"],
                to_box="none",
                to_model="none",
                to_endpoint="none",
                reason=last_reason,
            )

        raise RouteExhaustedError(
            tier=tier_name,
            message=f"all endpoints failed for tier {requested_tier_or_model}",
            attempts=attempts,
            status_code=502,
        )

    async def route_stream_request(
        self,
        api_path: str,
        requested_tier_or_model: str,
        payload: Dict[str, Any],
        priority: str = "interactive",
    ) -> Tuple[AsyncIterator[bytes], Dict[str, Any]]:
        """
        Route a streaming (`stream: true`) request.
        Fails over automatically if an endpoint fails BEFORE the first chunk is received.
        Holds the endpoint's slot semaphore until the stream finishes or the client disconnects.
        """
        if self._client is None:
            self._client = httpx.AsyncClient(
                transport=self.http_transport,
                timeout=httpx.Timeout(120.0, connect=3.0),
            )

        tier_name, candidates = self.resolve_candidates(
            requested_tier_or_model, priority=priority
        )
        if not candidates:
            raise RouteExhaustedError(
                tier=tier_name,
                message=f"no healthy endpoint for tier {requested_tier_or_model}",
                attempts=[],
                status_code=503,
            )

        wait_map = self.spec.get("priority_max_wait_s", DEFAULT_PRIORITY_MAX_WAIT_S)
        max_wait_s = float(wait_map.get(priority.lower(), 30.0))

        attempts: List[Dict[str, Any]] = []
        remaining = list(candidates)
        prev_failed_cand: Optional[Dict[str, Any]] = None
        last_reason = "unknown"

        while remaining:
            candidate_keys = [c["key"] for c in remaining]
            try:
                acquired_key, queued_ms = await self.scheduler.acquire(
                    candidate_keys=candidate_keys,
                    priority=priority,
                    max_wait_s=max_wait_s,
                )
            except TimeoutError as exc:
                attempts.append({"error": str(exc), "priority": priority})
                raise RouteExhaustedError(
                    tier=tier_name,
                    message=f"queue timeout waiting for tier {requested_tier_or_model}",
                    attempts=attempts,
                    status_code=429,
                )

            cand = next(
                (c for c in remaining if c["key"] == acquired_key), remaining[0]
            )
            req_body = copy.deepcopy(payload)
            req_body["model"] = cand["model"]
            req_body["stream"] = True
            req_body.pop("priority", None)
            target_url = f"{cand['endpoint']}{api_path}"

            stream_ctx = self._client.stream(
                "POST",
                target_url,
                json=req_body,
                headers=_auth_headers(cand),
                timeout=cand["timeout_s"],
            )
            try:
                resp = await stream_ctx.__aenter__()
                if resp.status_code >= 400:
                    await stream_ctx.__aexit__(None, None, None)
                    await self.scheduler.release(cand["key"], had_error=True)
                    last_reason = f"http_{resp.status_code}"
                    attempts.append(
                        {
                            "box": cand["box"],
                            "model": cand["model"],
                            "endpoint": cand["endpoint"],
                            "http": resp.status_code,
                            "reason": last_reason,
                        }
                    )
                    prev_failed_cand = cand
                    remaining = [
                        c
                        for c in remaining
                        if not (c["key"] == cand["key"] and c["model"] == cand["model"])
                    ]
                    continue

                byte_iter = resp.aiter_bytes()
                first_chunk = await byte_iter.__anext__()
            except (StopAsyncIteration, httpx.HTTPError) as exc:
                try:
                    await stream_ctx.__aexit__(type(exc), exc, exc.__traceback__)
                except Exception:
                    pass
                await self.scheduler.release(cand["key"], had_error=True)
                last_reason = (
                    "empty_stream"
                    if isinstance(exc, StopAsyncIteration)
                    else exc.__class__.__name__
                )
                attempts.append(
                    {
                        "box": cand["box"],
                        "model": cand["model"],
                        "endpoint": cand["endpoint"],
                        "reason": last_reason,
                    }
                )
                prev_failed_cand = cand
                remaining = [
                    c
                    for c in remaining
                    if not (c["key"] == cand["key"] and c["model"] == cand["model"])
                ]
                continue

            if prev_failed_cand is not None:
                self.db.record_failover(
                    tier=tier_name,
                    from_box=prev_failed_cand["box"],
                    from_model=prev_failed_cand["model"],
                    from_endpoint=prev_failed_cand["endpoint"],
                    to_box=cand["box"],
                    to_model=cand["model"],
                    to_endpoint=cand["endpoint"],
                    reason=last_reason,
                )

            route_meta = {
                "tier": tier_name,
                "requested": requested_tier_or_model,
                "box": cand["box"],
                "model": cand["model"],
                "endpoint": cand["endpoint"],
                "priority": priority,
                "degraded": cand["degraded"],
                "queued_ms": queued_ms,
                "failover_count": len(attempts),
            }

            async def _stream_generator() -> AsyncIterator[bytes]:
                had_stream_err = False

                try:
                    yield first_chunk
                    async for chunk in byte_iter:
                        yield chunk
                except Exception as exc:
                    had_stream_err = True
                    err_event = json.dumps(
                        {"error": f"stream interrupted: {exc.__class__.__name__}"}
                    )
                    yield f"data: {err_event}\n\n".encode("utf-8")
                finally:
                    try:
                        await stream_ctx.__aexit__(None, None, None)
                    except Exception:
                        pass
                    await self.scheduler.release(cand["key"], had_error=had_stream_err)

            return _stream_generator(), route_meta

        if prev_failed_cand is not None:
            self.db.record_failover(
                tier=tier_name,
                from_box=prev_failed_cand["box"],
                from_model=prev_failed_cand["model"],
                from_endpoint=prev_failed_cand["endpoint"],
                to_box="none",
                to_model="none",
                to_endpoint="none",
                reason=last_reason,
            )

        raise RouteExhaustedError(
            tier=tier_name,
            message=f"all endpoints failed for streaming tier {requested_tier_or_model}",
            attempts=attempts,
            status_code=502,
        )

    def build_status(self) -> Dict[str, Any]:
        self.sweep_stale_beats()
        now = time.time()
        boxes_status: Dict[str, Any] = {}

        # Include all configured boxes plus any dynamic beats
        configured_boxes = self.spec.get("boxes", {})
        all_box_names = sorted(
            set(list(configured_boxes.keys()) + list(self._beats.keys()))
        )
        for bname in all_box_names:
            cfg_b = (
                configured_boxes.get(bname, {})
                if isinstance(configured_boxes.get(bname), dict)
                else {}
            )
            rec = self._beats.get(bname)
            if rec is not None:
                age_s = round(max(0.0, now - float(rec["received_at"])), 2)
                payload = rec["payload"]
                boxes_status[bname] = {
                    "box": bname,
                    "role": payload.get("role") or cfg_b.get("role", "worker"),
                    "lan_ip": cfg_b.get("lan_ip") or payload.get("lan_ip"),
                    "status": payload.get("status", "ok"),
                    "last_beat_age_s": age_s,
                    "game_mode": bool(payload.get("game_mode", False)),
                    "streaming": bool(payload.get("streaming", False)),
                    "cpu_load": payload.get("cpu_load"),
                    "ram_free_gb": payload.get("ram_free_gb"),
                    "gpus": payload.get("gpus", []),
                    "models": payload.get("models", []),
                }
            else:
                boxes_status[bname] = {
                    "box": bname,
                    "role": cfg_b.get("role", "worker"),
                    "lan_ip": cfg_b.get("lan_ip"),
                    "status": cfg_b.get("state", "unknown"),
                    "last_beat_age_s": None,
                    "game_mode": False,
                    "streaming": False,
                    "models": [],
                }

        tiers_status: Dict[str, Any] = {}
        all_tier_names = sorted(
            set(
                list(self.spec.get("tiers", {}).keys())
                + list(self._dynamic_tiers.keys())
            )
        )
        for tname in all_tier_names:
            _, healthy_cands = self.resolve_candidates(tname)
            tiers_status[tname] = {
                "available": len(healthy_cands) > 0,
                "healthy_endpoints": len(healthy_cands),
                "active_chain": [
                    {
                        "box": c["box"],
                        "model": c["model"],
                        "endpoint": c["endpoint"],
                        "slots_total": c["slots_total"],
                        "free_now": bool(c["free_now"]),
                        "gen_tps_p50": c["gen_tps_p50"],
                        "degraded": c["degraded"],
                    }
                    for c in healthy_cands
                ],
            }

        failovers_last_hour = self.db.get_recent_failovers(window_s=3600.0)
        sched_snap = self.scheduler.snapshot()

        return {
            "ok": True,
            "ts": round(now, 3),
            "router_box": self.spec.get("box", "router"),
            "boxes": boxes_status,
            "tiers": tiers_status,
            "queues": sched_snap,
            "failovers_last_hour": failovers_last_hour,
            "failovers_count_1h": len(failovers_last_hour),
        }
