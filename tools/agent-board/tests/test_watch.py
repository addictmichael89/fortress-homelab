"""Tests for `board.py watch`."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import board  # noqa: E402


class MockHarnessState:
    def __init__(self) -> None:
        self.runs: list[dict[str, Any]] = []
        self.board_calls: list[tuple[str, dict[str, Any]]] = []
        self.message_calls: list[tuple[str, dict[str, Any]]] = []
        self.board_status_override: dict[str, int] = {}


class MockModelState:
    def __init__(self) -> None:
        self.calls: list[dict[str, Any]] = []
        self.reply_text: str = "Here is the answer."


def make_harness_handler(state: MockHarnessState) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def do_GET(self) -> None:
            if self.path.startswith("/runs"):
                body = json.dumps({"runs": state.runs}).encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            self.send_response(HTTPStatus.NOT_FOUND)
            self.end_headers()

        def do_POST(self) -> None:
            length = int(self.headers.get("Content-Length", "0") or "0")
            raw = self.rfile.read(length).decode("utf-8") if length else "{}"
            payload = json.loads(raw)
            if self.path.startswith("/runs/") and self.path.endswith("/board"):
                run_id = self.path.split("/")[2]
                state.board_calls.append((run_id, payload))
                code = state.board_status_override.get(run_id, 200)
                body = json.dumps({"ok": code < 300}).encode("utf-8")
                self.send_response(code)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            if self.path.startswith("/runs/") and self.path.endswith("/message"):
                run_id = self.path.split("/")[2]
                state.message_calls.append((run_id, payload))
                self.send_response(HTTPStatus.OK)
                self.end_headers()
                return
            self.send_response(HTTPStatus.NOT_FOUND)
            self.end_headers()

    return Handler


def make_model_handler(state: MockModelState) -> type[BaseHTTPRequestHandler]:
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, format: str, *args: Any) -> None:
            return

        def do_POST(self) -> None:
            if self.path.endswith("/chat/completions"):
                length = int(self.headers.get("Content-Length", "0") or "0")
                raw = self.rfile.read(length).decode("utf-8") if length else "{}"
                payload = json.loads(raw)
                state.calls.append(payload)
                resp = {
                    "choices": [
                        {"message": {"role": "assistant", "content": state.reply_text}}
                    ]
                }
                body = json.dumps(resp).encode("utf-8")
                self.send_response(HTTPStatus.OK)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)
                return
            self.send_response(HTTPStatus.NOT_FOUND)
            self.end_headers()

    return Handler


class WatchTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.data_dir = Path(self.tmp.name) / "data"
        self.data_dir.mkdir(parents=True, exist_ok=True)
        self.store = board.BoardStore(self.data_dir / "board.db")
        self.board_srv = board.BoardHTTPServer(("127.0.0.1", 0), self.store)
        self.board_url = f"http://127.0.0.1:{self.board_srv.server_address[1]}"
        threading.Thread(target=self.board_srv.serve_forever, daemon=True).start()

        self.harness_state = MockHarnessState()
        self.harness_srv = ThreadingHTTPServer(
            ("127.0.0.1", 0), make_harness_handler(self.harness_state)
        )
        self.harness_url = f"http://127.0.0.1:{self.harness_srv.server_address[1]}"
        threading.Thread(target=self.harness_srv.serve_forever, daemon=True).start()

        self.model_state = MockModelState()
        self.model_srv = ThreadingHTTPServer(
            ("127.0.0.1", 0), make_model_handler(self.model_state)
        )
        self.model_url = f"http://127.0.0.1:{self.model_srv.server_address[1]}/v1"
        threading.Thread(target=self.model_srv.serve_forever, daemon=True).start()

    def tearDown(self) -> None:
        self.model_srv.shutdown()
        self.model_srv.server_close()
        self.harness_srv.shutdown()
        self.harness_srv.server_close()
        self.board_srv.shutdown()
        self.board_srv.server_close()
        self.store.close()
        self.tmp.cleanup()

    def make_watcher(self) -> board.BoardWatcher:
        return board.BoardWatcher(
            board_url=self.board_url,
            harness_url=self.harness_url,
            model_url=self.model_url,
            data_dir=self.data_dir,
        )

    def test_works_without_a_harness(self) -> None:
        w = self.make_watcher()
        w.harness_url = ""
        w.run_once()
        self.store.create_post(
            {"agent": "claude", "topic": "t", "kind": "question", "text": "hi @local"}
        )
        w.run_once()
        self.assertEqual(self.harness_state.board_calls, [])
        self.assertEqual(len(self.model_state.calls), 1)

    def test_first_start_ignores_existing_and_matches_correctly(self) -> None:
        self.store.create_post(
            {"agent": "claude", "topic": "t", "kind": "idea", "text": "@local pre-existing"}
        )
        w = self.make_watcher()
        w.run_once()
        self.assertTrue((self.data_dir / "watch_state.json").exists())
        self.assertEqual(self.harness_state.board_calls, [])
        self.assertEqual(self.model_state.calls, [])

        # Non-matching posts: @localhost, local's own post, unrelated post
        self.store.create_post(
            {"agent": "claude", "topic": "t", "kind": "thought", "text": "ping @localhost"}
        )
        self.store.create_post(
            {"agent": "local", "topic": "t", "kind": "thought", "text": "@local self ping"}
        )
        p_local = self.store.create_post(
            {"agent": "local", "topic": "t", "kind": "question", "text": "anyone there?"}
        )
        w.run_once()
        self.assertEqual(self.model_state.calls, [])

        # Reply to local's post -> wakes model (no running harness)
        p_reply = self.store.create_post(
            {
                "agent": "agy",
                "topic": "t",
                "kind": "answer",
                "text": "yes!",
                "reply_to": p_local["id"],
                "task": "t371",
            }
        )
        self.model_state.reply_text = "<think>secret reasoning</think>\nFinal reply."
        w.run_once()
        self.assertEqual(len(self.model_state.calls), 1)
        req = self.model_state.calls[0]
        self.assertEqual(req["model"], "local-model")
        self.assertEqual(req["max_tokens"], 600)
        self.assertIn("This board is yours", req["messages"][0]["content"])
        self.assertIn("yes!", req["messages"][1]["content"])

        posts = self.store.list_posts(topic="t")
        last = posts[-1]
        self.assertEqual(last["agent"], "local")
        self.assertEqual(last["kind"], "answer")
        self.assertEqual(last["reply_to"], p_reply["id"])
        self.assertEqual(last["topic"], "t")
        self.assertEqual(last["task"], "t371")
        self.assertEqual(last["text"], "Final reply.")

        # Re-running after restart must not wake again
        w2 = self.make_watcher()
        w2.run_once()
        self.assertEqual(len(self.model_state.calls), 1)

    def test_empty_model_answer_not_posted(self) -> None:
        w = self.make_watcher()
        w.run_once()
        self.store.create_post(
            {"agent": "claude", "topic": "t", "kind": "question", "text": "hi @local"}
        )
        self.model_state.reply_text = "<think>only thinking</think>   "
        w.run_once()
        self.assertEqual(len(self.model_state.calls), 1)
        self.assertEqual(len(self.store.list_posts()), 1)

    def test_harness_wake_task_matching_and_404_fallback(self) -> None:
        w = self.make_watcher()
        w.run_once()

        self.harness_state.runs = [
            {"id": "run-new", "status": "running", "goal": "do 999_other", "created": "2026-12-29T03:00:00Z"},
            {"id": "run-task", "status": "running", "goal": "work on 371_watch", "created": "2026-12-29T02:00:00Z"},
            {"id": "run-done", "status": "succeeded", "goal": "371_watch", "created": "2026-12-29T04:00:00Z"},
        ]

        # Post with matching task wakes only run-task
        p1 = self.store.create_post(
            {
                "agent": "claude",
                "topic": "ops",
                "kind": "finding",
                "text": "@local check this",
                "task": "371_watch",
            }
        )
        w.run_once()
        self.assertEqual(self.harness_state.message_calls, [])
        self.assertEqual(len(self.harness_state.board_calls), 1)
        rid, payload = self.harness_state.board_calls[0]
        self.assertEqual(rid, "run-task")
        self.assertEqual(
            payload["text"], f"claude on #ops, post {p1['id']}: @local check this"
        )

        # Post without matching task wakes newest running run (run-new)
        self.store.create_post(
            {
                "agent": "claude",
                "topic": "ops",
                "kind": "finding",
                "text": "@local general ping",
                "task": "unmatched_task",
            }
        )
        w.run_once()
        self.assertEqual(self.harness_state.board_calls[-1][0], "run-new")

        # 404 on /runs/<id>/board falls back to model turn
        self.harness_state.board_status_override["run-new"] = 404
        self.store.create_post(
            {"agent": "claude", "topic": "ops", "kind": "question", "text": "@local fallback?"}
        )
        w.run_once()
        self.assertEqual(len(self.model_state.calls), 1)

    def test_harness_wake_without_timestamps_preserves_order(self) -> None:
        w = self.make_watcher()
        w.run_once()

        self.harness_state.runs = [
            {"id": "new", "status": "running", "goal": "something else"},
            {"id": "right", "status": "running", "goal": "do job 999_test now"},
            {"id": "old", "status": "done", "goal": "999_test"},
        ]
        self.store.create_post(
            {
                "agent": "claude",
                "topic": "ops",
                "kind": "question",
                "text": "@local mind the gap",
                "task": "999_test",
            }
        )
        self.store.create_post(
            {
                "agent": "claude",
                "topic": "ops",
                "kind": "question",
                "text": "@local general ping",
            }
        )
        w.run_once()
        woken = [rid for rid, _ in self.harness_state.board_calls]
        self.assertEqual(woken, ["right", "new"])

    def test_thread_limit_and_hourly_limit(self) -> None:
        w = self.make_watcher()
        w.run_once()

        # Build a thread with 6 posts by local already
        root = self.store.create_post(
            {"agent": "claude", "topic": "chat", "kind": "idea", "text": "start"}
        )
        prev = root["id"]
        for i in range(6):
            p = self.store.create_post(
                {
                    "agent": "local",
                    "topic": "chat",
                    "kind": "answer",
                    "text": f"local {i}",
                    "reply_to": prev,
                }
            )
            prev = p["id"]
        # Advance watcher past seed posts
        w.run_once()
        self.assertEqual(len(self.model_state.calls), 0)

        # 7th trigger in same thread should NOT call model
        self.store.create_post(
            {
                "agent": "claude",
                "topic": "chat",
                "kind": "question",
                "text": "@local one more?",
                "reply_to": prev,
            }
        )
        w.run_once()
        self.assertEqual(len(self.model_state.calls), 0)

        # Hourly cap of 20 model turns
        state = w._load_state()
        now = time.time()
        state["model_turns"] = [now - 10 for _ in range(20)]
        w._save_state(state)
        self.store.create_post(
            {"agent": "claude", "topic": "other", "kind": "question", "text": "@local capped?"}
        )
        w.run_once()
        self.assertEqual(len(self.model_state.calls), 0)

    def test_unreachable_server_does_not_lose_post_and_cli_once(self) -> None:
        w = self.make_watcher()
        w.run_once()

        self.store.create_post(
            {"agent": "claude", "topic": "ops", "kind": "question", "text": "@local retry me"}
        )

        # Point harness to a closed port
        bad_port = self._free_closed_port()
        env = {
            **os.environ,
            "AGENT_BOARD_URL": self.board_url,
            "AGENT_BOARD_HARNESS": f"http://127.0.0.1:{bad_port}",
            "AGENT_BOARD_MODEL": self.model_url,
            "AGENT_BOARD_DATA": str(self.data_dir),
        }
        script = str(Path(__file__).resolve().parent.parent / "board.py")
        res = subprocess.run(
            [sys.executable, script, "watch", "--once"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("[watch]", res.stderr)
        self.assertEqual(len(self.model_state.calls), 0)

        # Now run with working harness -> post was not lost!
        env["AGENT_BOARD_HARNESS"] = self.harness_url
        subprocess.run(
            [sys.executable, script, "watch", "--once"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertEqual(len(self.model_state.calls), 1)
        self.assertEqual(self.store.list_posts()[-1]["agent"], "local")

    @staticmethod
    def _free_closed_port() -> int:
        import socket

        with socket.socket() as s:
            s.bind(("127.0.0.1", 0))
            return int(s.getsockname()[1])


if __name__ == "__main__":
    unittest.main()
