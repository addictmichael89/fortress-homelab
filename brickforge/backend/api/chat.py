"""The chat's hands: what each tool of the master builder does, and the conversation's memory."""
from __future__ import annotations

import json
import re
import threading
import time
from dataclasses import dataclass, field
from difflib import SequenceMatcher

import httpx
import numpy as np

from backend.agents import builder, chat, shaper
from backend.api import ideas, objects, studio
from backend.canvas.canvas import Refused, turn
from backend.ground import base
from backend.ledger import books, db, export, ledger, omr, shelf
from backend.ledger.ledger import LedgerError

# A build may only shrink when somebody said so in this very message.
AWAY = re.compile(r"\b(remove|delete|clear|erase|empty|throw|take\b.*\b(out|away|off)|get rid|start (over|again|fresh)|from scratch|brand new|replace|swap|instead|different one|smaller|fewer|less)\b", re.I)
MEND = re.compile(r"\b(fix|repair|mend|correct|finish|improve|broken|wrong|close|not (done |quite |really )?right|missing|messed|again)\b", re.I)
NEW = re.compile(r"\b(build|make|design|create)\b (me |us )?(a|an|another|some|one|\d+)\b", re.I)
AGAIN = re.compile(r"\b(again|from scratch|start over|rebuild)\b", re.I)
KEEP = 400                 # messages kept
VIEWS = {"explode": ("explode", 1), "together": ("explode", 0), "play the build": ("play", True), "normal view": ("mode", "pbr"), "core view": ("mode", "core"), "stress view": ("mode", "stress"), "photo": ("photo", True),
         "frame it": ("frame", True), "dark stage": ("stage", "dark_tech"), "oak desk": ("stage", "oak_desk"), "xray stage": ("stage", "xray")}


@dataclass
class Hands:
    """What the web service lends to a turn."""
    connect: object                 # -> a ledger connection as a context manager
    tell: object                    # (event) to every open studio
    saved: object                   # (pid, out) after a revision was written
    change: object                  # (pid, prompt, selected, reach, picture, say) -> a proposal
    apply: object                   # (proposal id) -> writes it
    sheet: object                   # (bricks, stress) -> six pictures or None
    paint: object                   # (con, pid, wish, w, d)


@dataclass
class Turn:
    hands: Hands
    client: str
    pid: str | None
    selected: list[str]
    reach: str                      # set, all or any
    ask_first: bool
    picture: str | None
    text: str = ""                  # what the person said
    seen: bool = False              # whether the real kits were looked at in this turn
    steps: list[dict] = field(default_factory=list)
    stop: threading.Event = field(default_factory=threading.Event)
    before: tuple | None = None     # (project, revision) before the first change
    after: tuple | None = None
    proposal: str | None = None
    link: str | None = None

    def say(self, kind: str, text: str):
        if self.stop.is_set():
            raise chat.Stopped
        step = {"kind": kind, "text": text}
        self.steps.append(step)
        self.hands.tell({"type": "chat_step", "step": step})

    def do(self, what: str, value):
        """Something only the browser that asked can do."""
        self.hands.tell({"type": "do", "client": self.client, "what": what, "value": value})

    # ------------------------------------------------------------ the scene
    def _open(self, con):
        """The project to work in; a new one when there is none that can be changed."""
        p = con.execute("SELECT * FROM projects WHERE project_id=?", (self.pid,)).fetchone() if self.pid else None
        if not p or p["status"] != "draft":
            self._new(con, "My scene")
            p = studio.project(con, self.pid)
        return p

    def _new(self, con, name: str):
        taken, own, n = {r[0] for r in con.execute("SELECT name FROM projects")}, name, 1
        while own in taken:
            n += 1
            own = f"{name} {n}"
        first = con.execute("SELECT set_num FROM owned_sets WHERE is_sample=0 AND set_num IN (SELECT set_num FROM cat_sets) ORDER BY added_at LIMIT 1").fetchone()
        self.pid, self.selected = studio.create(con, own, first[0] if first else None)["project_id"], []
        self.do("open", self.pid)

    def _wrote(self, was: str, out: dict):
        self.before = self.before if self.before and self.before[0] == self.pid else (self.pid, was)
        self.after = (self.pid, out["rev_id"])
        self.hands.saved(self.pid, out)

    @staticmethod
    def _heads(bricks) -> dict[str, list]:
        out: dict[str, list] = {}
        for b in bricks:
            out.setdefault(b.submodel.split(objects.APART)[0], []).append(b)
        return out

    def _object(self, bricks, name: str) -> tuple[str, list]:
        heads, want = self._heads(bricks), (name or "").strip().lower()
        if want in ("selected", "selection", "") and self.selected:
            ids = set(self.selected)
            return "the selected bricks", [b for b in bricks if b.id in ids]
        if want in ("everything", "all", "the build"):
            return "everything", list(bricks)
        best = max(heads, key=lambda h: _like(want, h), default=None)
        if best is None or _like(want, best) < 0.5 and len(heads) > 1:
            raise Refused(f"there is no {name!r} in the scene; it holds {', '.join(heads) or 'nothing'}")
        return best, heads[best]

    def notes(self) -> str:
        with self.hands.connect() as con:
            p = con.execute("SELECT * FROM projects WHERE project_id=?", (self.pid,)).fetchone() if self.pid else None
            lines = []
            if p:
                bricks = studio.bricks_of(con, p["head_rev"])
                heads = self._heads(bricks)
                lines.append(f"Open scene: {p['name']!r}, {'can be changed' if p['status'] == 'draft' else 'locked'}, {len(bricks)} bricks. Objects in it: "
                             + (", ".join(f"{h} ({len(b)})" for h, b in list(heads.items())[:25]) or "none, it is empty") + ".")
                v = studio.report_of(con, p["head_rev"])
                if v and bricks:
                    lines.append(f"Check: {'sound' if v.ok else 'has faults'}, heaviest joint at {v.max_stress:.0%} of its limit, weight {v.grams:.0f} g."
                                 + (f" {len(v.collisions)} pairs share space." if v.collisions else "") + (f" {len(v.floating)} groups are joined to nothing." if v.floating else "") + (" It tips over." if v.unstable else ""))
                if self.selected:
                    ids, names = set(self.selected), {}
                    for b in bricks:
                        if b.id in ids:
                            names[b.part_id] = names.get(b.part_id, 0) + 1
                    lines.append(f"Selected: {len(self.selected)} bricks.")
            else:
                lines.append("No scene is open.")
            sets = ledger.report(con)
            lines.append("On the shelf: " + ", ".join(f"{s['name']} ({s['set_num']}, {s['free']} of {s['pieces']} bricks free)" for s in sets[:20]) + ".")
            lines.append("Ready-made models: " + ", ".join(m[0] for m in self._models(con)[:80]) + ".")
            lines.append({"set": "New things use only bricks of the scene's own set.", "all": "New things use the free bricks of every set on the shelf.", "any": "New things may use any brick, also ones that are not on the shelf."}[self.reach])
        return "\n".join(lines)

    @staticmethod
    def _models(con) -> list[tuple[str, dict]]:
        out, got = [], objects.listed(con)
        for s in got["sets"]:
            out += [(p["title"], {"kind": "plan", "set_num": s["set_num"], "id": p["id"]}) for p in s["plans"]]
            if s["plans"]:
                out.append((f"{s['name']}, all its models", {"kind": "set", "set_num": s["set_num"]}))
            out += [(m["title"], {"kind": "official", "set_num": s["set_num"], "id": m["id"]}) for m in s["models"]]
            out.append((f"{s['name']}, all its loose bricks", {"kind": "bricks", "set_num": s["set_num"]}))
        return out + [(b["name"], {"kind": "build", "id": b["project_id"]}) for b in got["builds"]]

    # ------------------------------------------------------------ the tools
    def act(self, name: str, a: dict) -> str:
        work = getattr(self, f"t_{name}", None)
        if not work:
            return f"FAILED: there is no tool {name}"
        try:
            with self.hands.connect() as con:
                return work(con, a)
        except (Refused, LedgerError, builder.NoAnswer) as e:
            self.say("problem", str(e)[:200])
            return f"FAILED: {e}"
        except httpx.HTTPError as e:
            return f"FAILED: the network gave no answer ({type(e).__name__})"
        except (ValueError, TypeError, KeyError) as e:
            return f"FAILED: {type(e).__name__}: {e}"

    def _stand(self, con, title: str, objs, author: str, piecewise: bool) -> dict:
        p = self._open(con)
        with studio.lock(self.pid):
            rev = studio.project(con, self.pid)["head_rev"]
            out = objects.stand(con, self.pid, rev, studio.bricks_of(con, rev), title, objs, author=author)
        if piecewise:
            self.do("queue", out["ids"])
        self._wrote(rev, out)
        loose = any(" bricks · " in b.submodel for _, some in objs for b in some)
        self.do("show" if piecewise or loose else "fly", out["ids"])
        return {**out, "name": p["name"]}

    def t_build(self, con, a):
        what = str(a["what"])[:600]
        real = shelf.meant(con, what)
        if not real["sure"]:                                  # the person's own words count too, not only how they were passed on
            said = shelf.meant(con, self.text[:200])
            real = said if said["sure"] or not real["set"] else real
        if real["kits"] and real["sure"] and not self.seen and (NEW.search(self.text) or not MEND.search(self.text)):
            self.seen = True                                  # said once; who then still wants his own design gets it
            raise Refused("this exists as a real kit, drawn brick by brick: " + "; ".join(f"{r['id']} = {r['title']}, {r['pieces']} bricks" for r in real["kits"][:4]) + ". Use open_kit, unless the person asked for a design of your own")
        self._open(con)
        if MEND.search(self.text) and not NEW.search(self.text) and not AWAY.search(self.text) and studio.bricks_of(con, studio.project(con, self.pid)["head_rev"]):
            raise Refused("the person wants the build that stands there made better, not a new one beside it. Use change_build, or say honestly that it did not work")
        bricks = studio.bricks_of(con, studio.project(con, self.pid)["head_rev"])
        pool = studio.pool_for(con, self.pid, bricks)
        reach = self.reach if self.reach != "set" or pool.anchor else "all"
        if not shaper.shelf(pool, shaper.colours(con), reach):
            reach = "any"                                    # every brick is in use: better a model with a shopping list than no model
            self.say("build", "All your own bricks are in use, so this one uses bricks to buy")
        said, new = shaper.design(what, con, pool, reach, self.hands.sheet, self.say, like=self._box(real["set"]))
        title = re.sub(r"^(please |build |make |me |us |a |an |the |small |little |big |cute |simple |lego )+", "", what.lower()).split(",")[0].split(" with ")[0].split(".")[0].strip()[:32].capitalize() or "Creation"
        out = self._stand(con, title, [(title, new)], "agent_core", bool(a.get("piece_by_piece")))
        return f"DONE: {title} stands in the scene, {len(out['ids'])} bricks. {said}"

    def _box(self, found: dict | None) -> bytes | None:
        """The picture of the real thing, when LEGO made one."""
        if not found:
            return None
        self.say("look", f"Looking at the box of {found['name']}")
        try:
            return (books.SHELF / found["set_num"] / "box.webp").read_bytes() if books.look(found["set_num"])["box"] else None
        except (httpx.HTTPError, OSError):
            return None

    def t_find_kits(self, con, a):
        got = shelf.meant(con, str(a["words"])[:120], 8)
        self.seen = True
        lines = [f"{r['id']} = {r['title']}, {r['pieces']} bricks" + (f", {r['year']}" if r["year"] else "") + (f", {r['missing']} bricks have no shape yet" if r.get("missing") else "") + (", some bricks float" if r.get("shaky") else "") for r in got["kits"]]
        if lines:
            return "Best first: " + "; ".join(lines)
        return "NO KIT of that." + (f" LEGO made {got['set']['name']} ({got['set']['set_num']}, {got['set']['num_parts']} bricks), but nobody has drawn it in 3D. `build` can design it after the picture on its box." if got["set"] else "")

    def t_open_kit(self, con, a):
        kind, _, number = str(a["kit"]).strip().partition(":")
        self.say("build", "Getting the kit off the shelf")
        if kind == "kit" and number.isdigit():
            k, ldraw = shelf.text(con, int(number))
            out = studio.import_text(con, k["title"], ldraw, k["set_num"])
            con.execute("UPDATE projects SET kit_id=? WHERE project_id=?", (int(number), out["project_id"]))
        elif kind == "set":
            if not con.execute("SELECT 1 FROM owned_sets WHERE set_num=?", (number,)).fetchone():
                ledger.add_set(con, number, is_sample=True)
            out = studio.import_official(con, number, None)
        else:
            raise Refused("that is no kit; take an id that find_kits gave")
        self.pid, self.selected, self.before, self.after = out["project_id"], [], None, None
        self.hands.saved(self.pid, out)
        self.do("kit", self.pid)
        p = studio.project(con, self.pid)
        return f"DONE: {p['name']} is open, {len(studio.bricks_of(con, p['head_rev']))} bricks, and Jeebes begins to put it together now."

    def t_assemble(self, con, a):
        p = studio.project(con, self.pid) if self.pid else None
        bricks = studio.bricks_of(con, p["head_rev"]) if p else []
        if not bricks:
            raise Refused("nothing stands in the scene yet; open a kit or build something first")
        if sum(" bricks" + objects.APART in b.submodel for b in bricks) > len(bricks) / 2:
            raise Refused("these are loose bricks in rows, and there is no plan of the finished thing")
        want = {"only take it apart": "apart", "go on where it stopped": "on"}.get(str(a.get("how")), "build")
        self.say("build", "Taking it apart" if want != "on" else "Going on")
        self.do("assemble", {"want": want, "again": bool(AGAIN.search(self.text))})
        return f"DONE: {p['name']}, {len(bricks)} bricks: " + {"apart": "it comes apart and its bricks stay on the table until the person says go.", "on": "Jeebes goes on where he stopped.", "build": "it comes apart and Jeebes puts it together again now."}[want]

    def t_change_build(self, con, a):
        p = self._open(con)
        if MEND.search(self.text) and (new := studio.renew(con, self.pid)):
            self.say("build", "This kit was opened from a faulty drawing. The repaired one goes in")
            self._wrote(p["head_rev"], new)
            return f"DONE: the kit was drawn wrongly when it was opened; the repaired drawing stands there now, {new['bricks']} bricks. Undo brings the old one back."
        ids = self.selected
        if not ids and a.get("object"):
            ids = [b.id for b in self._object(studio.bricks_of(con, p["head_rev"]), a["object"])[1]]
        got = self.hands.change(self.pid, str(a["what"])[:1500], ids, self.reach, self.picture, self.say)
        whole = len(studio.bricks_of(con, got["base_rev"]))
        if len(got["removed"]) > max(12, 0.2 * whole) and len(got["added"]) < len(got["removed"]) and not AWAY.search(self.text):
            raise Refused(f"that change would have taken {len(got['removed'])} of the {whole} bricks away, and nobody asked for that. The build was left as it is")
        n = f"{len(got['added'])} bricks added, {len(got['removed'])} removed, {len(got['moved']) + len(got['swapped'])} moved or swapped, heaviest joint {got['load_after']:.0%}"
        if self.ask_first:
            self.proposal = got["id"]
            self.hands.tell({"type": "proposal", "proposal": {k: v for k, v in got.items() if k != "ops"}})
            return f"READY, waiting for the person to press Keep it: {got['plan']} {n}."
        self._wrote(got["base_rev"], self.hands.apply(got["id"]))
        self.selected = [i for i in self.selected if i not in got["removed"]]
        return f"DONE: {got['plan']} {n}."

    def t_drop_model(self, con, a):
        want, models = str(a["name"]).lower(), self._models(con)
        title, item = max(models, key=lambda m: _like(want, m[0]))
        if _like(want, title) < 0.5:
            raise Refused(f"there is no ready-made model called {a['name']!r}")
        self._open(con)
        self.say("build", f"Putting in {title}")
        here = studio.bricks_of(con, studio.project(con, self.pid)["head_rev"])
        title, objs, missed = objects.read(con, [item], studio.pool_for(con, self.pid, here))
        out = self._stand(con, title, objs, "user", bool(a.get("piece_by_piece")))
        if item["kind"] == "bricks":
            return f"DONE: {len(out['ids'])} loose bricks lie on the table in rows. NOTHING is assembled and it does not look like the thing: there is no building plan for it here. Tell the person exactly that."
        return f"DONE: {title} is in the scene, {len(out['ids'])} bricks." + (f" Left out because their bricks are in use: {', '.join(missed)}." if missed else "")

    def t_remove_object(self, con, a):
        p = self._open(con)
        bricks = studio.bricks_of(con, p["head_rev"])
        name, some = self._object(bricks, str(a["object"]))
        if not AWAY.search(self.text):
            raise Refused(f"the person did not ask to take {name} away, so it stays. Do what they asked, or say honestly that it did not work")
        out = studio.patch(con, self.pid, p["head_rev"], [{"op": "remove", "id": b.id} for b in some], f"AI: took out {name}", "user", True)
        self._wrote(p["head_rev"], out)
        return f"DONE: {name} is gone, {len(some)} bricks are back on the shelf."

    def t_move_object(self, con, a):
        p = self._open(con)
        name, some = self._object(studio.bricks_of(con, p["head_rev"]), str(a["object"]))
        r = turn(round(float(a.get("turns") or 0)) % 4)
        mid = np.round(np.mean([b.pos for b in some], axis=0) / 20) * 20 * (1, 0, 1)
        by = np.array([round(float(a.get("right") or 0)) * 20, 0, round(float(a.get("back") or 0)) * 20])
        ops = [{"op": "move", "id": b.id, "pos": (r @ (b.pos - mid) + mid + by).tolist(), "rot": (r @ b.rot).reshape(-1).tolist()} for b in some]
        self._wrote(p["head_rev"], studio.patch(con, self.pid, p["head_rev"], ops, f"AI: moved {name}"))
        return f"DONE: {name} moved."

    def t_make_base(self, con, a):
        self._open(con)
        w, d = (min(base.HIGH, max(base.LOW, round(float(a.get(k) or 32)))) for k in ("wide", "deep"))
        self.say("build", "Drawing the ground")
        self.hands.paint(con, self.pid, str(a["looks"])[:600], w, d)
        self.do("ground", self.pid)
        return f"DONE: a base of {w} by {d} studs lies under the build."

    def t_new_scene(self, con, a):
        self._new(con, str(a.get("name") or "My scene")[:60])
        return "DONE: a new empty scene is open."

    def t_show(self, _con, a):
        if a["what"] not in VIEWS:
            raise Refused(f"cannot show {a['what']!r}")
        self.do(*VIEWS[a["what"]])
        return "DONE."

    def t_undo(self, con, _a):
        p = self._open(con)
        r = con.execute("SELECT parent_rev FROM project_revisions WHERE rev_id=?", (p["head_rev"],)).fetchone()
        if not r or not r["parent_rev"]:
            raise Refused("there is nothing to undo")
        self._wrote(p["head_rev"], studio.go_to(con, self.pid, r["parent_rev"]))
        return "DONE: the last change is undone."

    def t_find_bricks(self, con, a):
        words = [w for w in re.findall(r"[\w/]+", str(a["words"]).lower()) if w not in ("a", "the", "bricks", "of")]
        rows = con.execute("SELECT c.name, k.name AS colour, SUM(v.qty_free) AS n, v.bin_label FROM v_leftovers v JOIN cat_parts c USING (part_id) JOIN cat_colors k ON k.id=v.color_id GROUP BY 1, 2, 4 ORDER BY 3 DESC").fetchall()
        hues = {w for r in rows for w in re.findall(r"[a-z]+", r["colour"].lower())}
        tint = " ".join(w for w in [*re.findall(r"[a-z]+", str(a.get("colour") or "").lower()), *words] if w in hues)
        words = [w for w in words if w not in hues]
        hit = [r for r in rows if all(w.rstrip("s") in r["name"].lower() for w in words) and all(w in r["colour"].lower() for w in tint.split())]
        if not hit:
            return "NOTHING on the shelf fits those words. Try fewer or other words before you say there is none."
        return f"{sum(r['n'] for r in hit)} free bricks fit. " + "; ".join(f"{r['n']} × {r['name']} in {r['colour']} ({r['bin_label']})" for r in hit[:14])

    def t_find_sets(self, con, a):
        rows = ledger.search_sets(con, str(a["words"]), 8)
        have = omr.index()
        return "; ".join(f"{r['set_num']} {r['name']}, {r['year']}, {r['num_parts']} bricks{', has a 3D model' if r['set_num'] in have else ''}" for r in rows) or "NOTHING in the catalogue fits that."

    def t_add_set(self, con, a):
        out = ledger.add_set(con, str(a["set_num"]), is_sample=a.get("mine") is not True)
        self.do("shelf", out["set_num"])
        return f"DONE: {out['name']} is on the shelf, {out['pieces']} bricks. " + ("It has a 3D model to drop in." if out["set_num"] in omr.index() else "It has no 3D model, but its bricks can be laid out and used.")

    def t_shopping_list(self, con, _a):
        rows = export.to_buy(con, self._open(con)["head_rev"])
        if not rows:
            return "Nothing to buy: every brick of this build is on the shelf."
        self.link = f"/api/projects/{self.pid}/export/shopping"
        return f"DONE, a button under your answer opens the list: {sum(r['qty'] for r in rows)} pieces of {len(rows)} kinds. Most of all " + ", ".join(f"{r['qty']} × {r['name']} in {r['color']}" for r in rows[:6])

    def t_ideas(self, con, a):
        got = ideas.recommend(con, None, str(a.get("about") or ""), limit=5)
        return "; ".join(f"{x['name']} ({x['set_num']}): {x['share']:.0%} of its {x['pieces']} bricks are free" for x in got) or "NOTHING close enough."


def _like(a: str, b: str) -> float:
    a, b = a.lower().strip(), b.lower().strip()
    if not a or not b:
        return 0.0
    if a == b:
        return 2.0
    wa, wb = set(re.findall(r"\w+", a)) - {"the", "a", "my"}, set(re.findall(r"\w+", b)) - {"the", "a", "my"}
    return max(SequenceMatcher(None, a, b).ratio(), len(wa & wb) / max(1, min(len(wa), len(wb))) - 0.02 * abs(len(wa) - len(wb)))


# ---------------------------------------------------------------- the conversation
_now: Turn | None = None
_gate = threading.Lock()


def history(con) -> dict:
    rows = con.execute("SELECT * FROM (SELECT * FROM chat ORDER BY id DESC LIMIT 80) ORDER BY id").fetchall()
    return {"messages": [_row(r) for r in rows], "busy": _now is not None, "steps": list(_now.steps) if _now else []}


def _row(r) -> dict:
    return {"id": r["id"], "at": r["at"], "role": r["role"], "text": r["text"], **json.loads(r["data"])}


def _note(con, role: str, text: str, data: dict) -> dict:
    with db.write(con):
        n = con.execute("INSERT INTO chat (at, role, text, data) VALUES (?,?,?,?)", (time.time(), role, text, json.dumps(data))).lastrowid
        con.execute("DELETE FROM chat WHERE id <= ?", (n - KEEP,))
    return _row(con.execute("SELECT * FROM chat WHERE id=?", (n,)).fetchone())


def clear(con):
    with db.write(con):
        con.execute("DELETE FROM chat")


def stop():
    if _now:
        _now.stop.set()


def begin(hands: Hands, text: str, **turn) -> dict:
    global _now
    with _gate:
        if _now:
            raise Refused("I am still busy with your last wish. Press stop to end it.")
        now = _now = Turn(hands, text=text, **turn)
    try:
        with hands.connect() as con:
            past = [{"role": "user" if r["role"] == "you" else "assistant", "content": r["text"][:900]} for r in con.execute("SELECT * FROM (SELECT * FROM chat ORDER BY id DESC LIMIT 12) ORDER BY id")]
            while past and past[0]["role"] != "user":
                past.pop(0)
            mine = _note(con, "you", text, {})
    except BaseException:
        _now = None
        raise
    hands.tell({"type": "chat", "message": mine, "busy": True})
    threading.Thread(target=_run, args=(now, text, past), daemon=True).start()
    return mine


def _run(now: Turn, text: str, past: list[dict]):
    global _now
    bad = False
    try:
        said = chat.talk(text, past, now.notes, now.picture, now.act, now.say)
    except chat.Stopped:
        said = "Stopped." + (" What was already done stays; Undo takes it back." if now.after else "")
    except httpx.HTTPError as e:
        said, bad = f"The AI model gave no answer ({type(e).__name__}). It may be loading; try again in a minute.", True
    except Exception as e:
        said, bad = f"Something broke on my side: {type(e).__name__}: {e}", True
    data = {"steps": [s for s in now.steps if s["kind"] != "think"][-30:], "bad": bad, "proposal": now.proposal, "link": now.link}
    if now.after and now.before and now.before[0] == now.after[0] and now.before[1] != now.after[1]:
        data |= {"pid": now.after[0], "before": now.before[1], "after": now.after[1]}
    _now = None
    with now.hands.connect() as con:
        now.hands.tell({"type": "chat", "message": _note(con, "ai", said, data), "busy": False})
