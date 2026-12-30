import os
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

GUARD = Path(__file__).with_name("clean-guard")


class GuardTest(unittest.TestCase):
    """Every test runs in a pretend home folder. Your real one is not touched."""

    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.home = Path(self.tmp.name).resolve()
        self.put("notes.txt")
        self.guard("--init")

    def tearDown(self):
        self.tmp.cleanup()

    def put(self, rel, hours_old=5, text="x"):
        p = self.home / rel
        p.parent.mkdir(parents=True, exist_ok=True)
        p.write_text(text)
        t = time.time() - hours_old * 3600
        os.utime(p, (t, t))
        return p

    def guard(self, *args):
        env = {k: v for k, v in os.environ.items() if k != "CLEAN_GUARD_ROOTS"}
        env["HOME"] = str(self.home)
        r = subprocess.run([sys.executable, str(GUARD), *args], capture_output=True, text=True, env=env)
        self.assertEqual(r.returncode, 0, r.stderr)
        return r.stdout

    def test_moves_clutter_and_undo_puts_it_back(self):
        bak = self.put("code/app.py.bak_2", text="old")
        real = self.put("code/app.py", text="real")
        loose = self.put("test output 2.txt")
        fresh = self.put("code/new.py.orig", hours_old=0)
        self.assertIn("2 file(s). Nothing was touched", self.guard())
        self.assertTrue(bak.exists() and loose.exists())
        self.assertIn("moved 2 file(s)", self.guard("--apply"))
        self.assertFalse(bak.exists() or loose.exists())
        self.assertTrue(real.exists() and fresh.exists() and (self.home / "notes.txt").exists())
        undo = next(self.home.glob(".agent-scratch/unsorted/*/undo.sh"))
        subprocess.run(["bash", str(undo)], check=True)
        self.assertEqual(bak.read_text(), "old")
        self.assertTrue(loose.exists())

    def test_leaves_open_files_and_folders_alone(self):
        p = self.put("code/busy.log.old")
        self.put("newproject/readme.txt")
        with p.open():
            out = self.guard("--apply")
        if os.path.isdir("/proc"):
            self.assertTrue(p.exists())
        self.assertIn("new folder in home (not moved): newproject", out)
        self.assertTrue((self.home / "newproject").is_dir())


if __name__ == "__main__":
    unittest.main()
