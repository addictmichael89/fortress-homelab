import os
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path

GOAL = Path(__file__).with_name("goal")


class GoalTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.dir = Path(self.tmp.name)

    def tearDown(self):
        self.tmp.cleanup()

    def goal(self, *args):
        env = {**os.environ, "GOALS_FILE": str(self.dir / "GOALS.json")}
        r = subprocess.run([sys.executable, str(GOAL), *args], capture_output=True, text=True, env=env)
        return r.returncode, r.stdout + r.stderr

    def test_done_needs_proof(self):
        self.assertEqual(self.goal("add", "net", "house", "Fix the network", "no drops for a week")[0], 0)
        self.assertIn("NOT PROVEN", self.goal("net", "done", "trust me")[1])
        self.assertIn("NOT PROVEN", self.goal("net", "done", "--evidence", "missing.log")[1])
        self.assertEqual(self.goal("validate")[0], 1)
        (self.dir / "real.log").write_text("7 days, 0 drops")
        self.assertIn("net: DONE", self.goal("net", "done", "--evidence", "real.log")[1])
        self.assertEqual(self.goal("validate")[0], 0)
        (self.dir / "real.log").unlink()
        self.assertIn("NOT PROVEN", self.goal("list")[1])

    def test_flags_and_archive(self):
        self.goal("add", "a", "g", "Title", "when")
        self.goal("flag", "a", "test", "try it on the phone", "--link", "https://example.com")
        self.assertIn("try it on the phone  [https://example.com]", self.goal("flags")[1])
        self.goal("a", "done", "--evidence", "https://example.com/log")
        self.assertEqual(self.goal("flags")[1], "")
        self.goal("archive", "a", "--reason", "old")
        self.assertEqual(self.goal("list")[1], "")

    def test_bad_input_is_refused(self):
        self.assertEqual(self.goal("nope", "done")[0], 2)
        self.goal("add", "a", "g", "Title", "when")
        self.assertEqual(self.goal("a", "finished")[0], 2)
        self.assertEqual(self.goal("add", "a", "g", "Title", "when")[0], 2)


if __name__ == "__main__":
    unittest.main()
