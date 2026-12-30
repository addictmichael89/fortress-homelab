"""Talks to the Cycles worker on the graphics box."""
from __future__ import annotations

import json
import os
import threading
import time

import zmq

from backend.api import assets

WORKER = os.environ.get("BRICKFORGE_WORKER", "tcp://127.0.0.1:5577")
_busy = threading.Lock()          # one card, one picture at a time


class NoRenderer(RuntimeError):
    pass


def _socket():
    s = zmq.Context.instance().socket(zmq.DEALER)
    s.setsockopt(zmq.LINGER, 0)
    s.connect(WORKER)
    return s


def _wait(s, seconds):
    if not s.poll(int(seconds * 1000)):
        raise NoRenderer("The photoreal renderer on the 3060 laptop does not answer.")
    head, image = s.recv_multipart()
    return json.loads(head), image


def alive(patience=1.5) -> dict | None:
    """Whether the renderer is there. After a rest its card, or the line to it, needs some seconds to wake up."""
    s = _socket()
    try:
        s.send(b'{"type":"ping"}')
        return _wait(s, patience)[0]
    except NoRenderer:
        return None
    finally:
        s.close()


def instances(bricks: list[dict], stress=False) -> list[dict]:
    """Scene bricks as the worker wants them. With `stress`, every brick is painted by its load instead of its colour."""
    look, code = assets.palette(), assets.ldraw_colors()
    extra = {str(k): (c["linear"], c["finish"]) for k, c in code.items()}
    out = []
    for b in bricks:
        c = look.get(b["color"], look[0])
        n = {"id": b["id"], "part": b["ldraw"], "color": c["linear"], "finish": c["finish"], "m": b["m"], "seed": b.get("seed", 0), "extra": {}}
        if stress:
            t = min(1.0, b.get("stress", 0.0))
            n["finish"], n["color"] = "abs", [0.02 + 0.85 * min(1, t * 2), 0.55 * (1 - max(0, t * 2 - 1)) * (1 - 0.35 * t), 0.03]
        else:
            n["extra"] = extra
        out.append(n)
    return out


def frames(req: dict, patience=150, quiet=None):
    """Sends a request, sends the parts the worker lacks, and yields each picture as it comes. `quiet` is the longest wait between two pictures."""
    if not alive(15):
        raise NoRenderer("The photoreal renderer on the 3060 laptop does not answer.")
    parts = {n["part"] for n in req["instances"]}
    failed = assets.bake(parts, 0)
    req = {**req, "instances": [n for n in req["instances"] if n["part"] not in failed]}
    used = {str(c) for c in assets.printed_codes(parts)}
    for n in req["instances"]:
        n["extra"] = {k: v for k, v in n["extra"].items() if k in used}
    if not _busy.acquire(timeout=patience):
        raise NoRenderer("The renderer is still busy with another picture.")
    s = _socket()
    try:
        body = json.dumps(req).encode()
        s.send(body)
        until = time.monotonic() + patience
        while True:
            head, image = _wait(s, min(quiet or patience, max(0.1, until - time.monotonic())))
            if head["type"] == "need":
                names = [f"{p}.lod0.glb" for p in head["parts"]]
                s.send_multipart([json.dumps({"type": "files", "names": names}).encode(), *(assets.file(p, 0).read_bytes() for p in head["parts"])])
                _wait(s, 60)
                s.send(body)
                continue
            if head["type"] == "error":
                raise NoRenderer(f"The renderer stopped: {head['detail']}")
            yield head, image
            if head["type"] == "final":
                return
    finally:
        s.close()
        _busy.release()
