import json
import sqlite3
import threading
import time
from pathlib import Path
from typing import Any, Dict, List


class RouterDatabase:
    """
    Thread-safe SQLite store for capability beats and 1-hour failover history.
    """

    def __init__(self, db_path: Path) -> None:
        self.db_path = db_path
        self._lock = threading.Lock()
        self._init_db()

    def _connect(self) -> sqlite3.Connection:
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        conn = sqlite3.connect(str(self.db_path), timeout=10.0, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_db(self) -> None:
        with self._lock:
            conn = self._connect()
            try:
                conn.execute("PRAGMA journal_mode=WAL;")
                conn.execute("""
                    CREATE TABLE IF NOT EXISTS beats (
                        box TEXT PRIMARY KEY,
                        received_at REAL NOT NULL,
                        payload_json TEXT NOT NULL
                    );
                    """)
                conn.execute("""
                    CREATE TABLE IF NOT EXISTS failovers (
                        id INTEGER PRIMARY KEY AUTOINCREMENT,
                        ts REAL NOT NULL,
                        tier TEXT NOT NULL,
                        from_box TEXT NOT NULL,
                        from_model TEXT NOT NULL,
                        from_endpoint TEXT NOT NULL,
                        to_box TEXT,
                        to_model TEXT,
                        to_endpoint TEXT,
                        reason TEXT NOT NULL
                    );
                    """)
                conn.execute(
                    "CREATE INDEX IF NOT EXISTS idx_failovers_ts ON failovers(ts);"
                )
                conn.commit()
            finally:
                conn.close()

    def upsert_beat(
        self, box: str, received_at: float, payload: Dict[str, Any]
    ) -> None:
        raw = json.dumps(payload, default=str)
        with self._lock:
            conn = self._connect()
            try:
                conn.execute(
                    """
                    INSERT INTO beats (box, received_at, payload_json)
                    VALUES (?, ?, ?)
                    ON CONFLICT(box) DO UPDATE SET
                        received_at = excluded.received_at,
                        payload_json = excluded.payload_json;
                    """,
                    (box, received_at, raw),
                )
                conn.commit()
            finally:
                conn.close()

    def delete_beat(self, box: str) -> bool:
        with self._lock:
            conn = self._connect()
            try:
                cur = conn.execute("DELETE FROM beats WHERE box = ?;", (box,))
                conn.commit()
                return cur.rowcount > 0
            finally:
                conn.close()

    def load_all_beats(self) -> Dict[str, Dict[str, Any]]:
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    "SELECT box, received_at, payload_json FROM beats;"
                ).fetchall()
                out: Dict[str, Dict[str, Any]] = {}
                for r in rows:
                    try:
                        payload = json.loads(r["payload_json"])
                        out[str(r["box"])] = {
                            "received_at": float(r["received_at"]),
                            "payload": payload,
                        }
                    except Exception:
                        continue
                return out
            finally:
                conn.close()

    def record_failover(
        self,
        tier: str,
        from_box: str,
        from_model: str,
        from_endpoint: str,
        to_box: str,
        to_model: str,
        to_endpoint: str,
        reason: str,
        ts: float | None = None,
    ) -> None:
        now = ts if ts is not None else time.time()
        with self._lock:
            conn = self._connect()
            try:
                conn.execute(
                    """
                    INSERT INTO failovers (
                        ts, tier, from_box, from_model, from_endpoint,
                        to_box, to_model, to_endpoint, reason
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?);
                    """,
                    (
                        now,
                        tier,
                        from_box,
                        from_model,
                        from_endpoint,
                        to_box,
                        to_model,
                        to_endpoint,
                        reason[:300],
                    ),
                )
                # Prune failovers older than 24 hours to keep DB compact
                conn.execute("DELETE FROM failovers WHERE ts < ?;", (now - 86400.0,))
                conn.commit()
            finally:
                conn.close()

    def get_recent_failovers(self, window_s: float = 3600.0) -> List[Dict[str, Any]]:
        cutoff = time.time() - window_s
        with self._lock:
            conn = self._connect()
            try:
                rows = conn.execute(
                    """
                    SELECT id, ts, tier, from_box, from_model, from_endpoint,
                           to_box, to_model, to_endpoint, reason
                    FROM failovers
                    WHERE ts >= ?
                    ORDER BY ts DESC;
                    """,
                    (cutoff,),
                ).fetchall()
                return [dict(r) for r in rows]
            finally:
                conn.close()
