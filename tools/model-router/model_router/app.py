import json
import socket
import time
from contextlib import asynccontextmanager
from typing import Any, Dict, Optional

import psutil
from fastapi import FastAPI, Header, HTTPException, Request
from fastapi.responses import JSONResponse, StreamingResponse

from model_router.router_core import RouterService, RouteExhaustedError


def create_app(service: Optional[RouterService] = None) -> FastAPI:
    svc = service or RouterService()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        await svc.start()
        yield
        await svc.stop()

    app = FastAPI(
        title="Model router & Capability Registry",
        version="1.0.0",
        lifespan=lifespan,
    )
    app.state.router_service = svc

    @app.get("/health")
    async def health() -> Dict[str, Any]:
        status_doc = svc.build_status()
        live_tiers = [t for t, info in status_doc["tiers"].items() if info["available"]]
        return {
            "ok": True,
            "service": "model-router",
            "box": svc.spec.get("box", "router"),
            "hostname": socket.gethostname(),
            "role": "switchboard",
            "ts": round(time.time(), 3),
            "status": "ok",
            "available_tiers": live_tiers,
            "queued_requests": status_doc["queues"]["queued_total"],
            "failovers_count_1h": status_doc["failovers_count_1h"],
        }

    @app.get("/capabilities")
    async def capabilities() -> Dict[str, Any]:
        vm = psutil.virtual_memory()
        status_doc = svc.build_status()
        models_list = []
        for tname, tinfo in status_doc["tiers"].items():
            for ep in tinfo["active_chain"]:
                models_list.append(
                    {
                        "tier": tname,
                        "id": ep["model"],
                        "box": ep["box"],
                        "endpoint": ep["endpoint"],
                        "slots_total": ep["slots_total"],
                        "gen_tps_p50": ep["gen_tps_p50"],
                    }
                )
        return {
            "box": svc.spec.get("box", "router"),
            "role": "switchboard",
            "ts": round(time.time(), 3),
            "cpu_load": round(psutil.cpu_percent(interval=None), 1),
            "ram_free_gb": round(vm.available / (1024.0**3), 2),
            "gpus": [],
            "game_mode": False,
            "streaming": False,
            "models": models_list,
            "status": "ok",
        }

    @app.get("/status")
    async def status() -> Dict[str, Any]:
        return svc.build_status()

    @app.post("/v1/beats")
    async def ingest_beat(request: Request) -> Dict[str, Any]:
        try:
            body = await request.json()
        except Exception:
            raise HTTPException(status_code=400, detail="Invalid JSON beat body")
        if not isinstance(body, dict):
            raise HTTPException(
                status_code=400, detail="Beat payload must be a JSON object"
            )
        return svc.ingest_beat(body)

    @app.delete("/v1/beats/{box}")
    async def delete_beat(box: str) -> Dict[str, Any]:
        return svc.remove_beat(box)

    @app.get("/v1/models")
    async def list_models() -> Dict[str, Any]:
        status_doc = svc.build_status()
        data = []
        now_int = int(time.time())
        for tname, tinfo in status_doc["tiers"].items():
            data.append(
                {
                    "id": tname,
                    "object": "model",
                    "created": now_int,
                    "owned_by": "model-router",
                    "available": tinfo["available"],
                    "active_chain": tinfo["active_chain"],
                }
            )
        return {"object": "list", "data": data}

    def _extract_priority(
        payload: Dict[str, Any], header_priority: Optional[str]
    ) -> str:
        p = (
            (header_priority or payload.get("priority") or "interactive")
            .strip()
            .lower()
        )
        if p not in ("interactive", "family", "agent", "batch"):
            return "interactive"
        return p

    @app.post("/v1/chat/completions")
    async def chat_completions(
        request: Request,
        x_priority: Optional[str] = Header(default=None),
    ):
        try:
            payload = await request.json()
        except Exception:
            return JSONResponse(status_code=400, content={"error": "invalid JSON body"})

        if not isinstance(payload, dict):
            return JSONResponse(
                status_code=400, content={"error": "body must be a JSON object"}
            )

        requested_model = str(payload.get("model") or "fast").strip()
        priority = _extract_priority(payload, x_priority)
        is_stream = bool(payload.get("stream") is True)
        try:
            if is_stream:
                stream_gen, route_meta = await svc.route_stream_request(
                    api_path="/chat/completions",
                    requested_tier_or_model=requested_model,
                    payload=payload,
                    priority=priority,
                )
                headers = {
                    "X-Route": json.dumps(route_meta, separators=(",", ":")),
                    "Cache-Control": "no-cache",
                }
                return StreamingResponse(
                    stream_gen,
                    media_type="text/event-stream",
                    headers=headers,
                )
            else:
                data, route_meta = await svc.route_json_request(
                    api_path="/chat/completions",
                    requested_tier_or_model=requested_model,
                    payload=payload,
                    priority=priority,
                    validate_chat=True,
                )
                headers = {
                    "X-Route": json.dumps(route_meta, separators=(",", ":")),
                }
                return JSONResponse(status_code=200, content=data, headers=headers)
        except RouteExhaustedError as exc:
            return JSONResponse(
                status_code=exc.status_code,
                content={
                    "error": str(exc),
                    "tier": exc.tier,
                    "attempts": exc.attempts,
                },
            )

    @app.post("/v1/embeddings")
    async def embeddings(
        request: Request,
        x_priority: Optional[str] = Header(default=None),
    ):
        try:
            payload = await request.json()
        except Exception:
            return JSONResponse(status_code=400, content={"error": "invalid JSON body"})

        requested_model = str(payload.get("model") or "embed").strip()
        if requested_model in ("", "default"):
            requested_model = "embed"
        priority = _extract_priority(payload, x_priority)

        try:
            data, route_meta = await svc.route_json_request(
                api_path="/embeddings",
                requested_tier_or_model=requested_model,
                payload=payload,
                priority=priority,
                validate_chat=False,
            )
            headers = {
                "X-Route": json.dumps(route_meta, separators=(",", ":")),
            }
            return JSONResponse(status_code=200, content=data, headers=headers)
        except RouteExhaustedError as exc:
            return JSONResponse(
                status_code=exc.status_code,
                content={
                    "error": f"no healthy endpoint for tier {exc.tier}",
                    "tier": exc.tier,
                    "attempts": exc.attempts,
                },
            )

    @app.post("/v1/rerank")
    async def rerank(
        request: Request,
        x_priority: Optional[str] = Header(default=None),
    ):
        try:
            payload = await request.json()
        except Exception:
            return JSONResponse(status_code=400, content={"error": "invalid JSON body"})

        requested_model = str(payload.get("model") or "rerank").strip()
        if requested_model in ("", "default"):
            requested_model = "rerank"
        priority = _extract_priority(payload, x_priority)

        try:
            data, route_meta = await svc.route_json_request(
                api_path="/rerank",
                requested_tier_or_model=requested_model,
                payload=payload,
                priority=priority,
                validate_chat=False,
            )
            headers = {
                "X-Route": json.dumps(route_meta, separators=(",", ":")),
            }
            return JSONResponse(status_code=200, content=data, headers=headers)
        except RouteExhaustedError as exc:
            return JSONResponse(
                status_code=exc.status_code,
                content={
                    "error": f"no healthy endpoint for tier {exc.tier}",
                    "tier": exc.tier,
                    "attempts": exc.attempts,
                },
            )

    return app


# No module-level app: building one opens the database at import time.
# __main__.py builds the app with its own service; use create_app() explicitly elsewhere.
