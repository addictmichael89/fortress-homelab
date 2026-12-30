"""Runs a builder agent's script on a copy of the build, with no network and no files. Reads one JSON job on stdin, writes one JSON answer."""
import contextlib
import io
import json
import resource
import sys
import traceback
from dataclasses import asdict

resource.setrlimit(resource.RLIMIT_CPU, (150, 150))
resource.setrlimit(resource.RLIMIT_AS, (6 << 30, 6 << 30))

import numpy as np  # noqa: E402

from backend.canvas import referee  # noqa: E402
from backend.canvas.canvas import BrickCanvas, Pool, Refused  # noqa: E402
from backend.canvas.inside import enclosed  # noqa: E402
from backend.canvas.model import Brick, place  # noqa: E402

HIDDEN = 0.8


def main():
    job = json.load(sys.stdin)
    bricks = []
    for b in job["bricks"]:
        pos, rot = place(b["m"])
        bricks.append(Brick(b["id"], b["ldraw"], b["part"], b["color"], pos, rot, b["submodel"], b["role"], b["step"], b["lot"]))
    canvas = BrickCanvas(bricks, Pool(job["pool"], job["anchor"]), job["trusted"])
    before = referee.Verdict(**job["before"])
    said = io.StringIO()
    answer = {"ok": False}
    try:
        with contextlib.redirect_stdout(said):
            with canvas.attempt(before):
                exec(compile(job["script"], "patch.py", "exec"), {"canvas": canvas, "selected": job["selected"], "np": np, "Refused": Refused, "__name__": "patch"})
                if {k: v.twelve() for k, v in canvas.bricks.items()} == {b.id: b.twelve() for b in bricks} and all(
                        canvas.bricks[b.id].lot_id == b.lot_id for b in bricks):
                    raise Refused("the script changed nothing")
                if job["keep_outside"]:
                    was = {b.id: b for b in bricks}
                    fresh = [i for i in canvas.bricks if i not in was]
                    seen = [f"{i} ({canvas.bricks[i].ldraw_id}, hidden {share:.0%})" for i, share in canvas.buried(*fresh).items() if share < HIDDEN]
                    if seen:
                        raise Refused(f"the outside must stay as it is, but these new bricks can be seen: {', '.join(seen[:6])}; canvas.buried(id)[id] must be at least {HIDDEN}")
                    before_shares = enclosed(bricks)
                    touched = [i for i, b in was.items() if before_shares.get(i, 0) < HIDDEN and (i not in canvas.bricks or canvas.bricks[i].color_id != b.color_id or canvas.bricks[i].twelve() != b.twelve())]
                    if touched:
                        raise Refused(f"the outside must stay as it is, but these outer bricks were changed: {', '.join(touched[:6])}")
                answer["verdict"] = asdict(canvas.verify_equilibrium())
                answer["bricks"] = [{"id": b.id, "part": b.part_id, "ldraw": b.ldraw_id, "color": b.color_id, "m": b.twelve(), "submodel": b.submodel, "role": b.role,
                                     "step": b.step, "lot": b.lot_id} for b in canvas.bricks.values()]
        answer["ok"] = True
    except Exception as e:  # the script is somebody else's code: whatever it does wrong goes back to its writer
        line = next((f.lineno for f in reversed(traceback.extract_tb(e.__traceback__)) if f.filename == "patch.py"), None)
        answer["error"] = f"{type(e).__name__}: {e}" + (f" (line {line} of your script)" if line else "")
    answer["said"] = said.getvalue()[-4000:]
    json.dump(answer, sys.stdout, default=float)


main()
