"""The AI co-builder. The model plans and writes a short script; the canvas and the referee decide whether it holds.

A proposal never changes the build. It comes back as a list of changes that patch() applies when a person says so.
"""
from __future__ import annotations

import base64
import json
import os
import re
import subprocess
from collections import Counter
from dataclasses import asdict

import httpx
import numpy as np

from backend import paths
from backend.canvas import parts as P
from backend.canvas.canvas import BrickCanvas

LLM = os.environ.get("BRICKFORGE_LLM", "http://127.0.0.1:8000/v1/chat/completions")
MODEL = "coder-qwen4"
ROUNDS = 5
PYTHON = paths.ROOT / ".venv" / "bin" / "python"

GUIDE = """You are the builder in a LEGO studio. You change a real build by writing a short Python script. A strict referee checks every
brick you place: it must be a brick that is really free, it may not share space with another, it must join something, and the finished
build must hold under gravity. You cannot see or guess exact fits, so ask the canvas for them.

Units: LDraw units. 20 = one stud across, 8 = one plate high, 24 = one brick high. y points DOWN: a smaller y is higher up.

Your script has these names and nothing to import:
  selected                                         list of the ids the person selected (may be empty)
  canvas.bricks[id]                                 .ldraw_id .part_id .color_id .pos .rot .submodel .role .step
  canvas.box(canvas.bricks[id]) -> (low, high)      the brick's box; low[1] is its top, high[1] its underside
  canvas.spots(part_id, near=[ids], side="top"|"bottom"|"any", limit=12)
        -> list of {pos, rot, joins, grip}: every place that part really fits on those bricks, the best bonded first.
           "top" = the new part sits on their studs, "bottom" = it is clicked on from below.
  canvas.place(part_id, color_id, pos, rot, role="core_structural"|"joint"|"shell"|"detail", submodel="name") -> id
  canvas.remove(id)      canvas.move(id, pos=None, rot=None)      canvas.swap(id, part_id, color_id)
  canvas.buried(id)[id] -> 0 (in plain sight) to 1 (closed in on every side)
  canvas.verify_equilibrium() -> .ok .max_stress (1.0 = a joint lets go) .hot .says()
  Refused                                            raised when something is not allowed; catch it to try the next spot
  print(...)                                         comes back to you if the script fails

Rules of good building:
- Structure first (role core_structural, any colour where it is hidden), then the outside in matching colours.
- Prefer long parts that tie several bricks together (`joins` 2 or more) and overlap the seams below, like a brick wall.
- Use only parts from the free list. Take the colour ids from it too.
- Do what was asked and nothing else. A few well chosen bricks beat many.

Answer with one short sentence saying what you will do, then one ```python block. Example:

I tie the two loose bricks together with a plate across the seam.
```python
done = 0
for s in canvas.spots("3020", near=selected, side="top"):
    if s["joins"] >= 2:
        canvas.place("3020", 72, s["pos"], s["rot"], role="core_structural", submodel=canvas.bricks[selected[0]].submodel)
        done += 1
        break
if not done:
    raise Refused("no 2x4 plate ties the selected bricks")
```"""


KEEP = re.compile(r"(without|don'?t|do not|not|never|keep|leave)\b[^.]*\b(outside|exterior|outer|visible|look|shell|colou?rs?)\b", re.I)


class NoAnswer(RuntimeError):
    """The model could not do it, with the reason in plain words."""


def ask(messages, max_tokens=1800, temperature=0.3, hear=None) -> str:
    """`hear` is told what the model has in mind as soon as it has said so, before it writes the script."""
    body = {"model": MODEL, "messages": messages, "max_tokens": max_tokens, "temperature": temperature, "chat_template_kwargs": {"enable_thinking": False}}
    if hear:
        return _ask_aloud(body, hear)
    r = httpx.post(LLM, json=body, timeout=240)
    r.raise_for_status()
    return re.sub(r"<think>.*?</think>", "", r.json()["choices"][0]["message"]["content"] or "", flags=re.S).strip()


def _ask_aloud(body: dict, hear) -> str:
    text, told = "", 0
    with httpx.stream("POST", LLM, json={**body, "stream": True}, timeout=240) as r:
        r.raise_for_status()
        for row in r.iter_lines():
            if not row.startswith("data: ") or row == "data: [DONE]":
                continue
            more = (json.loads(row[6:]).get("choices") or [{}])[0].get("delta", {}).get("content")
            if not more:
                continue
            text += more
            prose, script, _ = text.partition("```")
            ends = [m.end() for m in re.finditer(r"[.!?](?=\s)|\n", prose)]
            until = len(prose) if script else ends[-1] if ends else 0
            if until > told and (script or until - told > 40):
                if thought := " ".join(prose[told:until].split()).strip("#* "):
                    hear(thought[:220])
                told = until
    return text.strip()


def run_script(script: str, job: dict, runner="backend.agents.sandbox_runner") -> dict:
    """The script runs in its own namespaces: no network, a read-only view of the program, an empty /tmp, and nothing of the home folder."""
    root = str(paths.ROOT)
    base = subprocess.run([str(PYTHON), "-c", "import sys; print(sys.base_prefix)"], capture_output=True, text=True, check=True).stdout.strip()
    cmd = ["bwrap", "--unshare-all", "--die-with-parent", "--new-session", "--clearenv", "--ro-bind", "/usr", "/usr", "--symlink", "usr/lib64", "/lib64", "--symlink", "usr/lib", "/lib",
           "--symlink", "usr/bin", "/bin", "--proc", "/proc", "--dev", "/dev", "--tmpfs", "/tmp", "--ro-bind", f"{root}/backend", f"{root}/backend", "--ro-bind", f"{root}/.venv", f"{root}/.venv",
           "--ro-bind", str(paths.SKRIDTVIS), str(paths.SKRIDTVIS)]
    if not base.startswith("/usr"):
        cmd += ["--ro-bind", base, base]
    cmd += ["--setenv", "PYTHONPATH", root, "--setenv", "PYTHONDONTWRITEBYTECODE", "1", "--setenv", "HOME", "/tmp", "--chdir", root, str(PYTHON), "-m", runner]
    try:
        run = subprocess.run(cmd, input=json.dumps({**job, "script": script}), capture_output=True, text=True, timeout=170)
    except subprocess.TimeoutExpired:
        return {"ok": False, "error": "the script took longer than its time; look at fewer spots", "said": ""}
    if run.returncode in (-24, -9, 137, 152):                      # its processor time or its memory was used up
        return {"ok": False, "slow": True, "error": "the build is too big to check this way in time; work on a few named bricks only", "said": ""}
    if run.returncode or not run.stdout.strip():
        return {"ok": False, "error": f"the script was stopped ({(run.stderr or 'no reason given').strip()[-300:]})", "said": ""}
    return json.loads(run.stdout)


def _bricks(bricks) -> list[dict]:
    return [{"id": b.id, "part": b.part_id, "ldraw": b.ldraw_id, "color": b.color_id, "m": b.twelve(), "submodel": b.submodel, "role": b.role, "step": b.step, "lot": b.lot_id} for b in bricks]


def pack(prompt, bricks, selected, pool, names, verdict, cross_set, look) -> str:
    """What the model gets to read: the wish, the selected bricks, what is around them, what is strained, what is free."""
    c = BrickCanvas(bricks, pool)
    ids = [i for i in selected if i in c.bricks]
    colour = lambda k: look.get(k, {}).get("name", k)  # noqa: E731
    boxes = {b.id: c.box(b) for b in bricks if P.known(b.ldraw_id)}
    lines = [f"The person asks: {prompt}", "", f"The build has {len(bricks)} bricks. Submodels: {dict(Counter(b.submodel for b in bricks).most_common(12))}."]
    show = ids or sorted(boxes, key=lambda i: boxes[i][0][1])[:40]
    if show and boxes:
        some = [boxes[i] for i in show if i in boxes]
        lo, hi = np.min([b[0] for b in some], axis=0), np.max([b[1] for b in some], axis=0)
        lines += ["", f"{'Selected' if ids else 'Nothing is selected; the highest'} bricks (box {lo.round().tolist()} to {hi.round().tolist()}):"]
        for i in show[:45]:
            b = c.bricks[i]
            lines.append(f"  {i}: {b.ldraw_id} {names.get(b.ldraw_id, '')}, {colour(b.color_id)} ({b.color_id}), centre {((boxes[i][0] + boxes[i][1]) / 2).round().tolist() if i in boxes else '?'}, "
                         f"{b.submodel}/{b.role}, load {verdict.stress.get(i, 0):.2f}")
        around = [i for i, (a, z) in boxes.items() if i not in show and (a < hi + 25).all() and (z > lo - 25).all()]
        if around:
            lines += ["", "Bricks around them:"] + [f"  {i}: {c.bricks[i].ldraw_id} {names.get(c.bricks[i].ldraw_id, '')}, {colour(c.bricks[i].color_id)}, centre {((boxes[i][0] + boxes[i][1]) / 2).round().tolist()}" for i in around[:30]]
        up, down = c.open_studs(show), c.open_studs(show, ("antistud",))
        lines += ["", f"On the listed bricks {len(up)} studs and {len(down)} undersides are open. Bricks with open studs: {dict(Counter(s['brick'] for s in up).most_common(20))}. "
                  f"With open undersides: {dict(Counter(s['brick'] for s in down).most_common(20))}."]
    lines += ["", f"Worst load now: {verdict.max_stress:.2f} of the limit. Strained joints: {[(h['a'], h['b'], h['load']) for h in verdict.hot[:8]]}"]
    lots = [r for r in pool.lots.values() if r["qty_free"] > 0 and P.known(r["ldraw_id"]) and (cross_set or r["set_num"] == pool.anchor)]
    wanted = set(re.findall(r"[a-z]{4,}", prompt.lower()))
    word = lambda r: (r["name"] or "").lower()  # noqa: E731
    useful = lambda r: (sum(w.rstrip("s") in word(r) for w in wanted) * 4 + any(word(r).startswith(k) for k in ("plate ", "brick ", "technic brick", "tile ")) * 3 + min(r["qty_free"], 6) / 6)  # noqa: E731
    lines += ["", f"Free bricks ({'every bag' if cross_set else f'only {pool.anchor}'}), as part id: name: colour id (colour) x count [bag]:"]
    grouped: dict[str, list] = {}
    for r in sorted(lots, key=useful, reverse=True):
        grouped.setdefault(r["part_id"], []).append(r)
    for part, rows in list(grouped.items())[:70]:
        lines.append(f"  {part}: {rows[0]['name']}: " + ", ".join(f"{r['color_id']} ({colour(r['color_id'])}) x{r['qty_free']} [{r['bin_label']}]" for r in rows[:6]))
    return "\n".join(lines)


def difference(old: list[dict], new: list[dict]) -> dict:
    """The change as patch() takes it, and as the screen shows it."""
    a, b = {x["id"]: x for x in old}, {x["id"]: x for x in new}
    ops = [{"op": "remove", "id": i} for i in a if i not in b]
    added, moved, swapped = [], [], []
    for i, x in b.items():
        pos, rot = x["m"][:3], x["m"][3:]
        if i not in a:
            added.append(x)
            ops.append({"op": "add", "id": i, "lot_id": x["lot"], "pos": pos, "rot": rot, "role": x["role"], "submodel": x["submodel"], "step": x["step"]})
            continue
        if x["lot"] != a[i]["lot"]:
            swapped.append(x)
            ops.append({"op": "swap", "id": i, "lot_id": x["lot"]})
        if x["m"] != a[i]["m"]:
            moved.append(x)
            ops.append({"op": "move", "id": i, "pos": pos, "rot": rot})
    return {"ops": ops, "added": added, "removed": [i for i in a if i not in b], "moved": moved, "swapped": swapped}


def critic(prompt: str, sheet: bytes | None, change: str, after, tell, like: bytes | None = None) -> dict | None:
    """The model looks at pictures of the result as a stranger would. It may ask for one more round; it cannot pass what the referee refused."""
    if not sheet:
        tell("critic", "The renderer gave no pictures, so nobody looked at this one")
        return None
    kind = "image/webp" if sheet[:4] == b"RIFF" else "image/png"
    text = (f"This contact sheet shows a LEGO build after a change: front, side, top, rear, a three-quarter view, and a view where every brick is painted by its load (green is easy, red is failing). Those load colours are not the bricks' real colours: judge colour only in the other five views.\n"
            f"The person asked for: {prompt}\nWhat was done: {change}\nWorst load: {after['max_stress']:.2f} of the limit.\n"
            "Be a hard judge. Look for lumps, lost symmetry, wrong colours outside, gaps, and whether the wish was met. "
            + ("The second picture shows the real one. Compare outline, proportions, and where each colour is; it has far fewer bricks, so small details may be missing.\n" if like else "")
            + 'Answer only JSON: {"score": 0 to 10 for how surely a stranger would name it, "good": true or false, "says": "one or two plain sentences", "fix": "the one or two changes of shape that would help most, or empty"}')
    try:
        said = ask([{"role": "user", "content": [{"type": "image_url", "image_url": {"url": f"data:{kind};base64,{base64.b64encode(sheet).decode()}"}},
                    *([{"type": "image_url", "image_url": {"url": f"data:image/webp;base64,{base64.b64encode(like).decode()}"}}] if like else []), {"type": "text", "text": text}]}], 400, 0.2)
        found = json.loads(said[said.index("{"):said.rindex("}") + 1])
        score = found.get("score")
        return {"good": bool(found.get("good")), "score": min(10.0, max(0.0, float(score))) if isinstance(score, (int, float)) else 7.0 if found.get("good") else 3.0, "says": str(found.get("says", ""))[:600], "fix": str(found.get("fix") or "")[:600]}
    except (ValueError, KeyError, httpx.HTTPError) as e:
        tell("critic", f"The picture check gave no usable answer ({type(e).__name__}); the referee's checks stand on their own.")
        return None


def propose(prompt, bricks, selected, pool, trusted, before, names, look, cross_set, picture, sheet_of, tell) -> dict:
    """prompt -> a checked change. `tell(kind, text)` reports each step; `sheet_of(bricks, stress)` draws the critic's pictures or returns None."""
    if not cross_set:
        for r in pool.lots.values():
            if r["set_num"] != pool.anchor:
                r["qty_free"] = 0
    start = _bricks(bricks)
    job = {"bricks": start, "pool": list(pool.lots.values()), "anchor": pool.anchor, "trusted": sorted(trusted), "before": asdict(before), "keep_outside": bool(KEEP.search(prompt)), "selected": [i for i in selected if any(b.id == i for b in bricks)]}
    first: list | str = pack(prompt, bricks, selected, pool, names, before, cross_set, look)
    if job["keep_outside"]:
        first += ("\n\nTHE OUTSIDE MUST STAY AS IT IS. Every new brick has to be hidden: after placing one, check canvas.buried(id)[id] >= 0.8, and remove it and try the next spot if not. "
                  "Look for spots on the inner bricks, on top of floors and between walls, with small parts too (1x2, 1x3, 1x4, 2x2 plates and bricks). Loop over several parts and many spots (limit=60).")
    if picture:
        first = [{"type": "image_url", "image_url": {"url": f"data:image/webp;base64,{picture}"}}, {"type": "text", "text": first + "\n\nThe picture is what the person sees now."}]
    talk = [{"role": "system", "content": GUIDE}, {"role": "user", "content": first}]
    best, looked, n, looks, slow = None, False, 0, 0, 0
    while n < ROUNDS:
        n += 1
        tell("plan", f"Round {n}: writing the change")
        said = ask(talk, temperature=0.3 + 0.1 * min(looks + n - 1, 4))
        code = re.search(r"```(?:python)?\s*\n(.*?)```", said, re.S)
        plan = said.split("```")[0].strip()[:400]
        if not code:
            talk += [{"role": "assistant", "content": said}, {"role": "user", "content": "There was no ```python block. Answer with one sentence and one script."}]
            continue
        tell("script", plan or "Trying a change")
        got = run_script(code[1], job)
        if not got["ok"] and "changed nothing" in got["error"] and got["said"] and looks < 2:
            looks, n = looks + 1, n - 1                             # it only looked around: that is allowed twice, and what it saw is kept
            tell("thought", "Now I know how it is put together")
            talk += [{"role": "assistant", "content": said}, {"role": "user", "content": f"This is what you printed:\n{got['said'][-3000:]}\n\nYou have looked enough. The next script must MAKE the change with canvas.place, canvas.swap, canvas.move or canvas.remove."}]
            continue
        if got.get("slow") and (slow := slow + 1) > 1:
            raise NoAnswer(f"This build has {len(bricks)} bricks, too many to rework in one go. Tap the part you mean, then ask again. Nothing was changed.")
        if not got["ok"]:
            tell("referee", got["error"])
            talk += [{"role": "assistant", "content": said}, {"role": "user", "content": f"The canvas undid it: {got['error']}\nYour prints: {got['said'] or 'none'}\nFix the script. Use canvas.spots and try several spots or parts."}]
            talk = talk[:2] + talk[-6:]
            continue
        change = difference(start, got["bricks"])
        best = {**change, "plan": plan, "script": code[1], "verdict": got["verdict"], "rounds": n, "critic": None}
        tell("referee", f"It holds: {len(change['added'])} added, {len(change['removed'])} removed, worst load {got['verdict']['max_stress']:.2f}")
        if looked:
            break
        looked = True
        tell("critic", "Drawing six views for the picture check")
        view = critic(prompt, sheet_of(got["bricks"], got["verdict"]["stress"]), plan, got["verdict"], tell)
        best["critic"] = view
        if not view or view["good"] or not view["fix"]:
            break
        tell("critic", view["says"])
        talk += [{"role": "assistant", "content": said}, {"role": "user", "content": f"It holds, but the picture check says: {view['says']} Fix: {view['fix']}\nWrite the whole script again, better. It starts from the original build."}]
    if best is None:
        raise NoAnswer("No change passed the checks in five tries. Select a smaller area, name the parts to use, or allow other bags. Nothing was changed.")
    return best
