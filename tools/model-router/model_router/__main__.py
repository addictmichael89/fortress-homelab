import asyncio
import logging
import uvicorn

from model_router.app import create_app
from model_router.config import RouterConfig
from model_router.router_core import RouterService

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)
log = logging.getLogger("model_router")


async def serve_both_ports() -> None:
    cfg = RouterConfig()
    svc = RouterService(config=cfg)
    fastapi_app = create_app(service=svc)

    config_router = uvicorn.Config(
        fastapi_app,
        host=cfg.host,
        port=cfg.router_port,
        log_level="info",
        access_log=False,
    )
    config_registry = uvicorn.Config(
        fastapi_app,
        host=cfg.host,
        port=cfg.registry_port,
        log_level="info",
        access_log=False,
        lifespan="off",  # Lifespan is managed by the primary server instance
    )

    server_router = uvicorn.Server(config_router)
    server_registry = uvicorn.Server(config_registry)

    log.info(
        "Starting Model router on :%d and Capability Registry on :%d",
        cfg.router_port,
        cfg.registry_port,
    )
    await asyncio.gather(
        server_router.serve(),
        server_registry.serve(),
    )


def main() -> None:
    asyncio.run(serve_both_ports())


if __name__ == "__main__":
    main()
