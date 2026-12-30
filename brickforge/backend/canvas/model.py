"""A build in memory: bricks with a place, and LDraw text in and out."""
from __future__ import annotations

import re
import zlib
from dataclasses import dataclass, field, replace

import numpy as np

ROLES = ("core_structural", "joint", "shell", "detail")


@dataclass
class Brick:
    id: str
    ldraw_id: str
    part_id: str
    color_id: int                       # Rebrickable's number, as in the ledger
    pos: np.ndarray                     # LDU, LDraw frame (y down)
    rot: np.ndarray                     # 3x3
    submodel: str = "main"
    role: str = "shell"
    step: int = 1
    lot_id: int | None = None
    stress: float = 0.0
    flag: str = "ok"

    def twelve(self) -> list[float]:
        return [round(float(v), 5) + 0.0 for v in (*self.pos, *self.rot.reshape(-1))]

    def copy(self, **changes) -> Brick:
        return replace(self, **{"pos": self.pos.copy(), "rot": self.rot.copy(), **changes})


def seed(brick_id: str) -> int:
    """The number behind a brick's own tint, tilt and scuffs, the same in the browser and in Blender."""
    return zlib.crc32(brick_id.encode()) % 100000


def place(twelve) -> tuple[np.ndarray, np.ndarray]:
    a = np.asarray(twelve, float)
    return a[:3].copy(), a[3:].reshape(3, 3).copy()


def true_turn(r: np.ndarray) -> np.ndarray:
    """A model file rounds its angles, sometimes to three digits. This gives the exact turn it means; a mirrored or stretched part is left as it is."""
    u, size, v = np.linalg.svd(r)
    exact = u @ v
    return exact if np.abs(size - 1).max() < 0.06 and np.linalg.det(exact) > 0 and np.abs(exact - r).max() > 1e-6 else r


@dataclass
class Imported:
    title: str
    parts: list[dict] = field(default_factory=list)      # ldraw_id, code, pos, rot, submodel, step
    skipped: dict[str, int] = field(default_factory=dict)   # what could not be read as a real part: how often


def _name(s: str) -> str:
    return s.strip().lower().replace("\\", "/")


def read_ldraw(text: str, part_exists, most=20000) -> Imported:
    """Spreads an .mpd or .ldr into single parts. Steps run on through submodels in the order a builder meets them."""
    from backend.canvas import parts as P           # here, because the part data takes a while to load and not everybody who has bricks reads files
    blocks: dict[str, list] = {}
    order: list[str] = []
    name = "main"
    for raw in text.lstrip("\ufeff").splitlines():
        t = raw.split()
        if len(t) > 2 and t[0] == "0" and t[1] == "FILE":
            name = _name(" ".join(t[2:]))
            order.append(name)
            blocks[name] = []
        elif len(t) >= 2 and t[0] == "0" and t[1] in ("NOFILE", "!DATA"):
            name = "\0"
        elif t:
            if name not in blocks:
                blocks[name] = []
                order.append(name)
            blocks[name].append((t, raw))
    if not order:
        return Imported("empty")
    title = next((" ".join(t[1:]) for t, _ in blocks[order[0]] if t[0] == "0" and len(t) > 1 and not t[1].startswith(("!", "Name:", "Author"))), order[0])
    out = Imported(re.sub(r"\.(mpd|ldr)$", "", title, flags=re.I))
    step = [1]

    def set_of_bricks(block):
        """True for a part of the file that draws nothing itself and only puts bricks of the library together."""
        lines = [t for t, _ in blocks.get(block, []) if t[0] in "12345"]
        return len(lines) > 1 and all(t[0] == "1" and len(t) > 14 and part_exists(P.moved(_name(" ".join(t[14:])).removesuffix(".dat"))) for t in lines)

    def walk(block, pos, rot, code, group, depth):
        if depth > 40 or len(out.parts) > most:
            raise ValueError("The model is too deep or has too many parts.")
        used = False
        for t, _ in blocks[block]:
            if t[0] == "0":
                if len(t) > 1 and t[1] in ("STEP", "ROTSTEP") and used:
                    step[0] += 1
                    used = False
                continue
            if t[0] != "1" or len(t) < 15:
                continue
            c = int(t[1], 16) if t[1].lower().startswith("0x") else int(t[1])
            c = code if c in (16, 24) else c
            n = np.array(t[2:14], float)
            p, r, target = rot @ n[:3] + pos, rot @ n[3:].reshape(3, 3), _name(" ".join(t[14:]))
            part = P.moved(target.removesuffix(".dat"))
            if target.endswith(".dat") and part_exists(part):
                out.parts.append({"ldraw_id": part, "code": c, "pos": p, "rot": true_turn(r), "submodel": group, "step": step[0]})
                used = True
            elif target.endswith(".dat"):
                # not a shape of the library: the same brick without its print, or under its other number
                if set_of_bricks(target) and depth < 40:        # a wheel with its tyre on, given as one part
                    walk(target, p, r, c, group, depth + 1)
                    used = True
                elif (own := P.twin(part)) and part_exists(own):
                    out.parts.append({"ldraw_id": own, "code": c, "pos": p, "rot": true_turn(r), "submodel": group, "step": step[0]})
                    used = True
                elif target in blocks and depth < 40:           # a group of bricks that is called .dat
                    walk(target, p, r, c, group, depth + 1)
                else:
                    out.skipped[target] = out.skipped.get(target, 0) + 1
            elif target in blocks:
                if used:
                    step[0] += 1
                walk(target, p, r, c, re.sub(r"\.(ldr|mpd|dat)$", "", target) if depth == 0 else group, depth + 1)
                step[0] += 1
                used = False
            else:
                out.skipped[target] = out.skipped.get(target, 0) + 1

    walk(order[0], np.zeros(3), np.eye(3), 16, "main", 0)
    numbers = {s: k + 1 for k, s in enumerate(sorted({p["step"] for p in out.parts}))}
    for p in out.parts:
        p["step"] = numbers[p["step"]]
    return out


def write_ldraw(bricks: list[Brick], title: str, code_of) -> str:
    """An .mpd with one submodel per group and the building steps kept. Opens in BrickLink Studio, LDCad and LDView."""
    groups: dict[str, list[Brick]] = {}
    for b in sorted(bricks, key=lambda b: b.step):
        groups.setdefault(b.submodel, []).append(b)
    clean = lambda s: re.sub(r"[^\w .-]", "_", s)  # noqa: E731
    title = clean(title)
    line = lambda c, twelve, name: f"1 {c} " + " ".join(f"{v:.5f}".rstrip("0").rstrip(".") for v in twelve) + f" {name}"  # noqa: E731
    out = [f"0 FILE {title}.ldr", f"0 {title}", f"0 Name: {title}.ldr", "0 Author: BrickForge", ""]
    identity = (0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1)
    for g in groups:
        out += [line(16, identity, f"{clean(g)}.ldr"), "0 STEP"]
    for g, some in groups.items():
        out += ["", f"0 FILE {clean(g)}.ldr", f"0 {clean(g)}", f"0 Name: {clean(g)}.ldr", "0 Author: BrickForge", ""]
        last = some[0].step
        for b in some:
            if b.step != last:
                out.append("0 STEP")
                last = b.step
            out.append(line(code_of(b.color_id), b.twelve(), f"{b.ldraw_id}.dat"))
        out.append("0 STEP")
    return "\r\n".join(out) + "\r\n"
