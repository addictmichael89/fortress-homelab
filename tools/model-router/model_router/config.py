import os
from pathlib import Path
from typing import Any, Dict, Optional
import yaml

DEFAULT_ROUTER_YAML = "router.yaml"
DEFAULT_ROUTER_DB = "data/router.db"
DEFAULT_ROUTER_PORT = 9000
DEFAULT_REGISTRY_PORT = 9001
DEFAULT_BEAT_TTL_S = 15.0  # 3 missed 5-second beats

PRIORITY_RANKS: Dict[str, int] = {
    "interactive": 0,
    "family": 1,
    "agent": 2,
    "batch": 3,
}

DEFAULT_PRIORITY_MAX_WAIT_S: Dict[str, float] = {
    "interactive": 30.0,
    "family": 45.0,
    "agent": 120.0,
    "batch": 300.0,
}


class RouterConfig:
    def __init__(
        self,
        router_yaml_path: Optional[str] = None,
        db_path: Optional[str] = None,
        router_port: Optional[int] = None,
        registry_port: Optional[int] = None,
        beat_ttl_s: Optional[float] = None,
        probe_on_startup: bool = True,
    ) -> None:
        self.router_yaml_path = Path(
            router_yaml_path
            or os.environ.get("MODEL_ROUTER_YAML", DEFAULT_ROUTER_YAML)
        )
        self.db_path = Path(
            db_path or os.environ.get("MODEL_ROUTER_DB", DEFAULT_ROUTER_DB)
        )
        # No login in here, so it stays on this machine unless you say otherwise.
        self.host = os.environ.get("MODEL_ROUTER_HOST", "127.0.0.1")
        self.router_port = int(
            router_port or os.environ.get("MODEL_ROUTER_PORT", DEFAULT_ROUTER_PORT)
        )
        self.registry_port = int(
            registry_port
            or os.environ.get("MODEL_ROUTER_REGISTRY_PORT", DEFAULT_REGISTRY_PORT)
        )
        self.beat_ttl_s = float(
            beat_ttl_s or os.environ.get("MODEL_ROUTER_BEAT_TTL_S", str(DEFAULT_BEAT_TTL_S))
        )
        self.probe_on_startup = probe_on_startup

    def load_spec(self) -> Dict[str, Any]:
        default_spec: Dict[str, Any] = {
            "box": "router",
            "role": "switchboard",
            "beat_ttl_s": self.beat_ttl_s,
            "priority_max_wait_s": dict(DEFAULT_PRIORITY_MAX_WAIT_S),
            "tiers": {},
            "boxes": {},
        }
        if not self.router_yaml_path.exists():
            return default_spec
        try:
            raw = (
                yaml.safe_load(self.router_yaml_path.read_text(encoding="utf-8")) or {}
            )
            if not isinstance(raw, dict):
                return default_spec
        except Exception:
            return default_spec

        wait_cfg = dict(DEFAULT_PRIORITY_MAX_WAIT_S)
        if isinstance(raw.get("priority_max_wait_s"), dict):
            for k, v in raw["priority_max_wait_s"].items():
                try:
                    wait_cfg[str(k)] = float(v)
                except (ValueError, TypeError):
                    pass

        return {
            "box": str(raw.get("box", "router")),
            "role": str(raw.get("role", "switchboard")),
            "beat_ttl_s": float(raw.get("beat_ttl_s", self.beat_ttl_s)),
            "priority_max_wait_s": wait_cfg,
            "tiers": raw.get("tiers") if isinstance(raw.get("tiers"), dict) else {},
            "boxes": raw.get("boxes") if isinstance(raw.get("boxes"), dict) else {},
        }
