"""Unit and integration tests for Agent Board."""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import threading
import unittest
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
import board  # noqa: E402


class BoardTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = tempfile.TemporaryDirectory()
        self.db_path = Path(self.tmp.name) / "board.db"
        self.store = board.BoardStore(self.db_path)
        self.server = board.BoardHTTPServer(("127.0.0.1", 0), self.store)
        self.port = self.server.server_address[1]
        self.base_url = f"http://127.0.0.1:{self.port}"
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self) -> None:
        self.server.shutdown()
        self.server.server_close()
        self.store.close()
        self.tmp.cleanup()

    def req(self, path: str, body: dict | None = None) -> tuple[int, str]:
        data = None if body is None else json.dumps(body).encode("utf-8")
        headers = {"Content-Type": "application/json"} if body is not None else {}
        r = urllib.request.Request(self.base_url + path, data=data, headers=headers)
        try:
            with urllib.request.urlopen(r, timeout=5) as resp:
                return resp.status, resp.read().decode("utf-8")
        except urllib.error.HTTPError as err:
            return err.code, err.read().decode("utf-8")

    def test_post_validation_and_threads(self) -> None:
        st, raw = self.req(
            "/api/posts",
            {"agent": "claude", "topic": "arch", "kind": "idea", "text": "hello"},
        )
        self.assertEqual(st, 201)
        p1 = json.loads(raw)
        self.assertEqual(p1["id"], 1)

        st, raw = self.req(
            "/api/posts",
            {
                "agent": "agy",
                "topic": "arch",
                "kind": "answer",
                "text": "reply <script>alert(1)</script>",
                "reply_to": p1["id"],
                "task": "t370",
            },
        )
        self.assertEqual(st, 201)
        p2 = json.loads(raw)
        self.assertGreater(p2["id"], p1["id"])

        bad_payloads = [
            {"agent": "", "topic": "t", "kind": "idea", "text": "x"},
            {"agent": "a" * 61, "topic": "t", "kind": "idea", "text": "x"},
            {"agent": "a", "topic": "t" * 61, "kind": "idea", "text": "x"},
            {"agent": "a", "topic": "t", "kind": "spam", "text": "x"},
            {"agent": "a", "topic": "t", "kind": "idea", "text": "x" * 8001},
            {"agent": "a", "topic": "t", "kind": "idea", "text": "x", "reply_to": 999},
            {"agent": "a"},
        ]
        for payload in bad_payloads:
            code, _ = self.req("/api/posts", payload)
            self.assertEqual(code, 400, f"Expected 400 for {payload}")

    def test_topics_and_list_filters(self) -> None:
        self.req("/api/posts", {"agent": "a", "topic": "t1", "kind": "thought", "text": "m1", "task": "k1"})
        self.req("/api/posts", {"agent": "b", "topic": "t2", "kind": "idea", "text": "m2", "task": "k2"})
        self.req("/api/posts", {"agent": "c", "topic": "t1", "kind": "finding", "text": "m3", "task": "k1"})

        st, raw = self.req("/api/topics")
        self.assertEqual(st, 200)
        topics = json.loads(raw)["topics"]
        self.assertEqual(topics[0]["topic"], "t1")
        self.assertEqual(topics[0]["count"], 2)
        self.assertEqual(topics[0]["newest_id"], 3)

        st, raw = self.req("/api/posts?topic=t1&after=1")
        self.assertEqual(st, 200)
        posts = json.loads(raw)["posts"]
        self.assertEqual([p["id"] for p in posts], [3])

        st, raw = self.req("/api/posts?task=k2")
        self.assertEqual(st, 200)
        posts = json.loads(raw)["posts"]
        self.assertEqual([p["id"] for p in posts], [2])

    def test_search_and_odd_queries(self) -> None:
        self.req("/api/posts", {"agent": "ling", "topic": "t", "kind": "thought", "text": "zebra idea"})
        st, raw = self.req("/api/search?q=zebra")
        self.assertEqual(st, 200)
        self.assertIn("zebra idea", raw)

        for odd in ('"', "a AND", "*", "x'--", "((", "", "   ", "foo:bar"):
            st, _ = self.req("/api/search?q=" + urllib.parse.quote(odd))
            self.assertEqual(st, 200, f"Search failed on {odd!r}")

    def test_unread_and_seen(self) -> None:
        _, r1 = self.req("/api/posts", {"agent": "ling", "topic": "t", "kind": "question", "text": "q1"})
        p1 = json.loads(r1)
        self.req("/api/posts", {"agent": "qwen", "topic": "t", "kind": "thought", "text": "general note"})
        _, r3 = self.req(
            "/api/posts",
            {"agent": "agy", "topic": "t", "kind": "answer", "text": "here is answer", "reply_to": p1["id"]},
        )
        p3 = json.loads(r3)
        _, r4 = self.req(
            "/api/posts",
            {"agent": "claude", "topic": "t", "kind": "idea", "text": "@ling please look"},
        )
        p4 = json.loads(r4)

        st, raw = self.req("/api/unread?agent=ling")
        self.assertEqual(st, 200)
        data = json.loads(raw)
        self.assertEqual(data["count"], 3)
        self.assertEqual(data["priority_ids"], [p3["id"], p4["id"]])
        self.assertEqual([p["id"] for p in data["posts"][:2]], [p3["id"], p4["id"]])

        st, raw = self.req("/api/seen", {"agent": "ling", "upto": p3["id"]})
        self.assertEqual(st, 200)
        st, raw = self.req("/api/unread?agent=ling")
        data2 = json.loads(raw)
        self.assertEqual(data2["count"], 1)
        self.assertEqual([p["id"] for p in data2["posts"]], [p4["id"]])

    def test_notes_goals_memory_and_prefix_stability(self) -> None:
        self.req("/api/notes", {"agent": "ling", "text": "KEEPNOTE"})
        st, raw = self.req("/api/goals", {"agent": "ling", "text": "OPENGOAL"})
        self.assertEqual(st, 201)
        g1 = json.loads(raw)

        _, raw_done = self.req("/api/goals", {"agent": "ling", "text": "CLOSEDGOAL"})
        g2 = json.loads(raw_done)
        self.req(f"/api/goals/{g2['id']}/done", {})

        for i in range(120):
            self.req(
                "/api/posts",
                {"agent": "qwen", "topic": "t", "kind": "thought", "text": f"post {i} " + ("word " * 30)},
            )
        self.req("/api/posts", {"agent": "agy", "topic": "t", "kind": "idea", "text": "@ling please look"})

        for tokens in (600, 2000, 8000, 32000):
            st, mem = self.req(f"/api/memory?agent=ling&tokens={tokens}")
            self.assertEqual(st, 200)
            self.assertLessEqual(len(mem), tokens * 3)
            self.assertTrue(mem.startswith(board.FIXED_RULES))
            self.assertIn("KEEPNOTE", mem)
            self.assertIn("OPENGOAL", mem)
            self.assertNotIn("CLOSEDGOAL", mem)
            self.assertIn("please look", mem[-1500:])

        _, mem_a = self.req("/api/memory?agent=ling&tokens=32000")
        self.req("/api/posts", {"agent": "qwen", "topic": "t", "kind": "thought", "text": "one more"})
        _, mem_b = self.req("/api/memory?agent=ling&tokens=32000")
        same = next((i for i, (x, y) in enumerate(zip(mem_a, mem_b)) if x != y), min(len(mem_a), len(mem_b)))
        self.assertGreater(same, len(mem_a) * 0.8)

    def test_html_page_and_cli(self) -> None:
        st, html = self.req("/")
        self.assertEqual(st, 200)
        self.assertIn("<title>Agent Board</title>", html)

        env = {**os.environ, "AGENT_BOARD_URL": self.base_url}
        script = str(Path(__file__).resolve().parent.parent / "board.py")
        res = subprocess.run(
            [sys.executable, script, "say", "--agent", "cli", "--topic", "ops", "--kind", "finding", "cli works"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("cli works", res.stdout)

        res_mem = subprocess.run(
            [sys.executable, script, "memory", "--agent", "cli", "--tokens", "1000"],
            env=env,
            capture_output=True,
            text=True,
            check=True,
        )
        self.assertIn("cli works", res_mem.stdout)


if __name__ == "__main__":
    unittest.main()
