import { create } from "zustand";
import { biggest } from "../jeebes/things";
import type { Viewport } from "../viewport/Viewport";
import { ApiError, api } from "./api";
import { TRAVEL } from "./where";
import { asked, type Asked } from "./words";
import type { Brick, Brush, ChatLine, ChatStep, Clip, Ground, GroundMap, Item, Joint, Look, Lot, Op, ProjectRow, Proposal, Reach, Scene, StageName, ViewMode } from "./types";

interface Toast { id: number; text: string; bad: boolean; again?: () => void }
interface State {
  looks: Map<number, Look>; projects: ProjectRow[]; scene: Scene | null; picked: Set<string>; hover: string | null;
  mode: ViewMode; stage: StageName; wear: number; azimuth: number; lit: boolean; logo: boolean; fstop: number; explode: number; spread: Record<string, number>;
  hidden: Set<string>; locked: Set<string>; step: number | null; playing: boolean; opening: boolean; gizmo: boolean; carrying: { lot: Lot | null; ids: string[]; items?: Item[]; title?: string } | null;
  assembly: { at: number; of: number; down: number; all: number; section: string; ids: string[]; paused: boolean; busy: boolean } | null; tempo: number;
  apart: boolean; waiting: string[]; queued: number; raining: boolean;
  proposal: Proposal | null; chat: ChatLine[]; steps: ChatStep[]; asking: boolean; reach: Reach; askFirst: boolean; unpack: boolean;
  left: boolean; right: boolean; side: "chat" | "details"; menu: boolean; menuPage: "wardrobe" | "settings" | null; steering: boolean;
  shot: { url: string; look: string; note: string } | null; shooting: boolean; loading: { done: number; all: number } | null; settled: boolean; saving: boolean;
  toasts: Toast[]; live: boolean; free: number; dialog: "new" | "kits" | "home" | null; filming: boolean; built: number; swapping: number; shelf: number;
  book: { set_num: string; id: string; page: number } | null;
  ground: Ground; brush: Brush | null; drawing: boolean; onGround: boolean;
  moving: { joints: Joint[]; clip: Clip } | null; time: number; rolling: boolean; film: { job: string; done: number; of: number; url: string | null } | null;
}
const keep = <T,>(k: string, d: T): T => { try { return { ...d, ...JSON.parse(localStorage.getItem(k) ?? "{}") }; } catch { return d; } };
const remembered = keep("brickforge", { stage: "dark_tech" as StageName, wear: 0.25, azimuth: 0, lit: false, logo: false, fstop: 11, reach: "all" as Reach, askFirst: false, unpack: true, tempo: 1 });

export const useStudio = create<State>(() => ({
  looks: new Map(), projects: [], scene: null, picked: new Set(), hover: null, mode: "pbr", ...remembered, explode: 0, spread: {}, hidden: new Set(), locked: new Set(),
  step: null, playing: false, opening: false, gizmo: false, carrying: null, assembly: null, apart: false, waiting: [], queued: 0, raining: false, proposal: null, chat: [], steps: [], asking: false, left: innerWidth > 1000, right: innerWidth > 1500 && !TRAVEL, side: TRAVEL ? "details" : "chat", menu: false, menuPage: null, steering: false, shot: null, shooting: false, loading: null, settled: false,
  saving: false, toasts: [], live: false, free: 0, dialog: null, filming: false, built: 0, swapping: 0, shelf: 0, book: null, ground: { ground: null }, brush: null, drawing: false, onGround: false, moving: null, time: 0, rolling: false, film: null,
}));
export const get = useStudio.getState;
export const set = useStudio.setState;

export const view: { it: Viewport | null } = { it: null };
let socket: WebSocket | null = null;
let shotJob = "";
let toastId = 0;

export function toast(text: string, bad = false, again?: () => void) {
  const id = ++toastId; text ||= "Something could not be loaded. Reload the page to try again.";       // a picture that fails to load throws an error without words
  set((s) => ({ toasts: [...s.toasts.slice(-3), { id, text, bad, again }] }));
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), bad ? 8000 : 3200);
}
const say = (e: unknown) => toast(e instanceof Error ? e.message : typeof e === "string" ? e : "", true);

export const brick = (id: string | null | undefined): Brick | undefined => (id ? get().scene?.bricks.find((b) => b.id === id) : undefined);
export const lastStep = (s: Scene | null) => s?.bricks.reduce((n, b) => Math.max(n, b.step), 1) ?? 1;

export async function loadProjects() { set({ projects: await api.projects() }); }

export async function refresh(fresh = false) {
  const id = get().scene?.project.project_id;
  if (id) await openProject(id, fresh);
}

export async function openProject(id: string, fresh = true) {
  try {
    const scene = await api.scene(id), before = get().scene;
    if (fresh || before?.project.project_id !== id) {
      if (get().assembly) stopAssembly();
      set({ picked: new Set(), hidden: new Set(), locked: new Set(), step: null, playing: false, explode: 0, spread: {}, proposal: null, steering: false, shot: null, gizmo: false, moving: null, rolling: false, time: 0, film: null, brush: null, ...waitingFor(id), raining: false });
      grounds.length = 0;
      fresh = true;
      history.replaceState(null, "", `?project=${id}`);
      listen(id);
    }
    const ids = new Set(scene.bricks.map((b) => b.id));
    set((s) => ({ scene, free: scene.free, waiting: s.waiting.every((x) => ids.has(x)) ? s.waiting : s.waiting.filter((x) => ids.has(x)), picked: new Set([...s.picked].filter((x) => ids.has(x))), proposal: s.proposal && scene.rev === before?.rev ? s.proposal : null, shelf: s.shelf + 1 }));
    const under = fresh || scene.rev !== before?.rev ? api.ground(id) : null;
    if (fresh) view.it?.ground([], null);
    await view.it?.show(scene.bricks, fresh);
    if (under) await showGround(await under, fresh);
    if (get().moving && !fresh && scene.rev !== before?.rev) await openMotion();
  } catch (e) { say(e); } finally { set({ loading: null }); }
}

function listen(id: string) {
  if (TRAVEL) return set({ live: true });
  socket?.close();
  const ws = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/ws/studio/${id}`);
  ws.binaryType = "arraybuffer";
  socket = ws;
  ws.onopen = () => { set({ live: true }); void loadChat(); };
  ws.onclose = () => {
    if (socket !== ws) return;
    set({ live: false });
    setTimeout(() => { if (socket === ws) { listen(id); void refresh(); } }, 2500);
  };
  ws.onmessage = (m) => {
    if (typeof m.data !== "string") {
      const raw = m.data as ArrayBuffer, n = new DataView(raw).getUint32(0, true);
      const head = JSON.parse(new TextDecoder().decode(new Uint8Array(raw, 4, n)));
      if (head.job !== shotJob) return;
      const old = get().shot?.url;
      set({ shot: { url: URL.createObjectURL(new Blob([new Uint8Array(raw, 4 + n)], { type: "image/webp" })), look: head.look, note: `${head.samples} samples · ${head.seconds}s` }, shooting: head.look !== "final" });
      if (old) setTimeout(() => URL.revokeObjectURL(old), 1500);
      return;
    }
    const e = JSON.parse(m.data);
    if (e.type === "revision") { if (e.rev !== get().scene?.rev && !get().saving) void refresh(); }
    else if (e.type === "physics") { if (e.rev === get().scene?.rev) void refresh(); }
    else if (e.type === "status") void refresh();
    else if (e.type === "chat") heard(e.message, e.busy);
    else if (e.type === "chat_step") set((x) => ({ asking: true, steps: [...x.steps.slice(-40), e.step] }));
    else if (e.type === "do") { if (e.client === CLIENT) doing = doing.then(() => obey(e.what, e.value)).catch(say); }
    else if (e.type === "proposal") { set({ proposal: e.proposal }); void view.it?.propose(e.proposal); }
    else if (e.type === "frame_failed") { if (e.job === shotJob) { set({ shooting: false }); toast(e.text, true); } }
    else if (e.type === "film") { if (get().film?.job === e.job) set({ film: { job: e.job, done: e.done, of: e.of, url: null } }); }
    else if (e.type === "film_ready") { if (get().film?.job === e.job) set((s) => ({ film: { ...s.film!, url: e.url } })); }
    else if (e.type === "film_failed") { if (get().film?.job === e.job) set({ film: null }); toast(e.text, true); }
    else if (e.type === "problem") toast(e.text, true);
  };
}

// ---------------------------------------------------------------- changing the build
export async function patch(ops: Op[], summary: string, force = false): Promise<boolean> {
  const s = get().scene;
  if (!s || !ops.length || get().saving) return false;
  if (s.project.status !== "draft") { toast("This build is locked. Unlock it to change it.", true); view.it?.back(); return false; }
  const held = ops.find((o) => "id" in o && get().locked.has(brick(o.id)?.submodel ?? ""));
  if (held && "id" in held) { toast(`${brick(held.id)?.submodel} is locked in the tree.`, true); view.it?.back(); return false; }
  set({ saving: true });
  try {
    await api.patch(s.project.project_id, s.rev, ops, summary, force);
    await refresh();
    return true;
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e), weak = !force && /hold|fall|tip|stress|load|connected|floating/i.test(text) && !/space|overlap/i.test(text);
    toast(text, true, weak ? () => void patch(ops, summary, true) : undefined);
    view.it?.back();
    return false;
  } finally { set({ saving: false }); }
}

export const remove = () => void patch([...get().picked].map((id) => ({ op: "remove", id })), `Removed ${get().picked.size}`);
export const rotate = () => { const ids = [...get().picked]; if (view.it?.holding) view.it.turnHeld(); else if (ids.length && view.it) void patch(view.it.quarter(ids).map((m) => ({ op: "move", ...m })), "Turned"); };
export async function travel(to: string | null) {
  const s = get().scene;
  if (!s || !to) return;
  try { await api.go(s.project.project_id, to); await refresh(); } catch (e) { say(e); }
}

export async function grab() {
  const ids = view.it?.foot([...get().picked]) ?? [], b = brick(ids[0]);
  if (!b || get().scene?.project.status !== "draft") return;
  set({ carrying: { lot: null, ids } });
  await view.it?.hold(b.ldraw, b.color, ids).catch((e) => { set({ carrying: null }); say(e); });
}
export async function carryLot(lot: Lot, e: { clientX: number; clientY: number }) {
  if (!get().scene) { toast("Open or start a project first.", true); return; }
  set({ carrying: { lot, ids: [] } });
  try { await view.it?.hold(lot.ldraw_id, lot.color_id); view.it?.carryTo(e); } catch (x) { set({ carrying: null }); say(x); }
}
export function cancelCarry() { const big = get().carrying?.items; view.it?.release(); set({ carrying: null }); if (big && get().scene?.bricks.length) view.it?.frameAll(); }
export async function putDown() {
  const c = get().carrying, v = view.it, s = get().scene;
  if (!c || !v || !s) return;
  if (c.items) { await lifting; if (get().carrying !== c) return; }        // let go before it was loaded
  const spot = v.release();
  set({ carrying: null });
  if (!spot) return;
  if (c.items) return void (await dropObject(c.items, spot));
  if (c.lot) {
    const near = brick(spot.onto);
    await patch([{ op: "add", lot_id: c.lot.lot_id, pos: spot.pos, rot: spot.rot, submodel: near?.submodel ?? "main", step: near ? Math.max(near.step, 1) : undefined, role: "shell", must_join: !!near }], `Added ${c.lot.name}`);
  } else await patch(v.together(spot, c.ids).map((m) => ({ op: "move", ...m })), "Moved");
}

// ---------------------------------------------------------------- whole objects
let lifting: Promise<void> = Promise.resolve();
/** Takes a whole model in hand. Without a build that can be changed it gets a scene of its own. */
export async function carryObject(items: Item[], title: string) {
  if (get().carrying) cancelCarry();
  const mine = { lot: null, ids: [], items, title };
  set({ carrying: mine });
  lifting = (async () => {
    try {
      if (get().scene?.project.status !== "draft") { await newScene(); set({ carrying: mine }); }
      const got = await api.objectShape(items, get().scene!.project.project_id);
      if (get().carrying === mine) await view.it?.holdObject(got.bricks);
      if (get().carrying !== mine) view.it?.release();
    } catch (e) { if (get().carrying === mine) cancelCarry(); say(e); } finally { set({ loading: null }); }
  })();
  await lifting;
}
async function dropObject(items: Item[], spot: { pos: number[]; rot: number[] }) {
  const s = get().scene, apart = get().apart;
  if (!s || get().saving) return;
  set({ saving: true });
  try {
    const r = await api.drop(s.project.project_id, s.rev, items, spot.pos, spot.rot);
    if (apart) set((x) => ({ waiting: [...x.waiting, ...r.ids], queued: (x.waiting.length ? x.queued : 0) + r.ids.length, step: null, playing: false }));
    await refresh();
    if (!s.bricks.length || items[0].kind === "set") view.it?.frameAll();
    if (r.missed.length) toast(`Left out ${r.missed.join(", ")}: those bricks are already in use.`);
    if (apart) dropNext(); else toast(`${r.title}: ${r.ids.length} bricks. Double-click it to pick it all up.`);
  } catch (e) { say(e); } finally { set({ saving: false }); }
}
export async function newScene() {
  await loadProjects();
  const names = new Set(get().projects.map((p) => p.name));
  let name = "My scene";
  for (let n = 2; names.has(name); n++) name = `My scene ${n}`;
  const set_num = (await api.objects()).sets[0]?.set_num ?? null;
  await openProject((await api.create({ name, primary_set: set_num })).project_id);
}
/** Studs of free table between two things, so that Jeebes fits through at the size he has there. */
const lane = (v: Viewport) => Math.min(30, Math.max(4, Math.ceil((biggest(v) / 0.8) * 0.25)));
/** Puts an object beside what already stands in the scene, without carrying it there. Without a scene it gets one; a locked build comes along into a new one. */
export async function addToScene(items: Item[]): Promise<boolean> {
  if (get().saving) return false;
  const old = get().scene, flat = [1, 0, 0, 0, 1, 0, 0, 0, 1];
  try {
    if (old?.project.status !== "draft") {
      await newScene();
      if (old?.bricks.length) { const s = get().scene!; await api.drop(s.project.project_id, s.rev, [{ kind: "build", id: old.project.project_id }], [0, 0, 0], flat).then(() => refresh()).catch(() => {}); }        // its bricks may all be in use: then the new one stands alone
    }
    const s = get().scene!; set({ saving: true });
    const r = await api.drop(s.project.project_id, s.rev, items, [0, 0, 0], flat, view.it ? lane(view.it) : 4);
    await refresh(); view.it?.frameAll(); void loadProjects();
    toast(`${r.title} is in your scene.`);
    return true;
  } catch (e) { say(e); return false; } finally { set({ saving: false }); }
}
/** What to put into a scene for a set of the catalogue: its model, all models of its book, or its bricks. It comes onto the shelf first. */
export async function setItem(set_num: string, owned: boolean, mine = false): Promise<Item> {
  if (!owned) await api.ingest(set_num, mine);
  void api.fetchBooks(set_num).then(() => set((x) => ({ shelf: x.shelf + 1 }))).catch(() => {});
  const own = (await api.objects()).sets.find((x) => x.set_num === set_num);
  return own?.models.length ? { kind: "official", set_num, id: own.models[0].id } : { kind: own?.plans.length ? "set" : "bricks", set_num };
}
/** A set of the catalogue, ready to play with: on the shelf, its model open, or all its bricks on the table when nobody ever drew one. */
export async function getSet(s: { set_num: string; name: string; has_model: boolean; owned?: boolean }, mine = false) {
  const before = get().scene?.project.name;
  if (!s.owned) await api.ingest(s.set_num, mine);
  void api.fetchBooks(s.set_num).then(() => set((x) => ({ shelf: x.shelf + 1 }))).catch(() => {});        // not every set has its books online
  const own = (await api.objects()).sets.find((x) => x.set_num === s.set_num);
  if (own?.models.length) {
    const r = await api.create({ primary_set: s.set_num, official: true, model_file: own.models[0].id });
    await loadProjects();
    await openProject(r.project_id);
    arrive(before);
    toast(`${s.name} is on your shelf and built${own.models.length > 1 ? `. ${own.models.length} models: the others are under Objects` : ""}`);
    return;
  }
  const r = await api.create({ name: s.name, primary_set: s.set_num }), whole = own?.plans.length ? "set" : "bricks";
  await api.drop(r.project_id, r.rev_id, [{ kind: whole, set_num: s.set_num }], [0, 0, 0], [1, 0, 0, 0, 1, 0, 0, 0, 1]);
  await loadProjects();
  await openProject(r.project_id);
  arrive(before);
  toast(whole === "set" ? `${s.name} is on your shelf and built` : `${s.name} is on your shelf. Nobody has drawn it in 3D yet, so here are all its bricks to build with`);
}
// ---------------------------------------------------------------- the live assembly
let turnOf = 0;
/** Who puts it together. Jeebes signs up for it; without him the bricks fly by themselves. */
export interface Crew { come(): Promise<void>; done(): Promise<void>; go(): void }
let crew: Crew | null = null;
export const hire = (c: Crew | null) => { crew = c; };
/** Takes the build apart, lays its bricks on the table and lets it be put together in spurts. It goes on where it stopped unless `fresh`. With `wait` the bricks stay on the table until somebody says go. */
export async function assemble(fresh = false, wait = false) {
  const s = get(), id = s.scene?.project.project_id, v = view.it, mine = ++turnOf;
  if (!id || !v) return;
  try {
    const a = await api.assemble(id, fresh), down = new Set(a.down);
    if (mine !== turnOf) return;
    set({ assembly: { at: a.at, of: a.of, down: down.size, all: a.all, section: "", ids: [], paused: wait, busy: true }, step: null, playing: false, steering: false, explode: 0, picked: new Set(), gizmo: false, mode: "pbr", left: false, right: false });
    const every = s.scene!.bricks.map((b) => b.id);
    while (mine === turnOf && (get().loading || !v.has(every))) await new Promise((r) => setTimeout(r, 100));      // a big kit is still being moulded
    if (mine !== turnOf) return;
    await crew?.come();
    if (mine !== turnOf) return;
    const long = await v.sprawl(down);
    v.watchTable();
    await new Promise((r) => setTimeout(r, 450 + long * 1000));
    if (mine !== turnOf) return;
    await spurts(id, mine, null);
  } catch (e) { say(e); stopAssembly(); }
}
/** Saves what landed and gets the next bricks. A lost line is tried again until it is back; saving the same bricks twice does no harm. */
async function nextUp(id: string, mine: number, landed: number | null) {
  for (let tries = 0; ; tries++) {
    try {
      const next = await api.spurt(id, landed);
      if (tries && mine === turnOf) toast("The studio is back. On with the build!");
      return next;
    } catch (e) {
      if (mine !== turnOf) return null;
      if (e instanceof ApiError) throw e;
      if (!tries) toast("Lost the line to the studio. Every brick so far is kept, and the build goes on as soon as it answers.");
      await new Promise((r) => setTimeout(r, Math.min(10000, 1000 * 2 ** tries)));
      if (mine !== turnOf) return null;
    }
  }
}
async function spurts(id: string, mine: number, landed: number | null) {
  let next = await nextUp(id, mine, landed);
  for (;;) {
    if (!next || mine !== turnOf || get().scene?.project.project_id !== id) return;
    if (next.done) { set((x) => ({ assembly: null, built: x.built + 1 })); view.it?.gather(); view.it?.frameAll(); toast("Every brick is in. It is finished!"); celebrate(); void crew?.done(); return; }
    while (get().assembly?.paused && mine === turnOf) await new Promise((r) => setTimeout(r, 120));
    if (mine !== turnOf) return;
    const { at, of, section = "" } = next, ids = next.ids!;
    set((x) => ({ assembly: x.assembly && { ...x.assembly, at, of, section, ids, busy: true } }));
    await view.it?.bringIn(ids);
    if (mine !== turnOf) return;
    landed = at;
    const saved = nextUp(id, mine, landed);               // saved while the hand goes back to the table
    set((x) => ({ assembly: x.assembly && { ...x.assembly, down: x.assembly.down + ids.length, ids: [], busy: false } }));
    [next] = await Promise.all([saved, new Promise((r) => setTimeout(r, 850 / get().tempo / (view.it?.worker?.haste ?? 1)))]);
    while (get().assembly?.paused && mine === turnOf) await new Promise((r) => setTimeout(r, 120));
  }
}
/** The names somebody may call the open build by: its own, and what it is made of. */
const named = () => { const s = get().scene; return s ? [s.project.name, ...new Set(s.bricks.map((b) => b.submodel.split(" · ")[0]))] : []; };
/** Does what was said to the build that stands there. False when it was about something else. */
export function heed(text: string): Asked | null {
  const s = get().scene, want = s?.bricks.length ? asked(text, named()) : null;
  if (want) direct(want, /\b(again|from scratch|start over|rebuild)\b/i.test(text));
  return want;
}
/** While it is being built, "build it" only means go on; otherwise all of it comes apart first. */
export function direct(want: Asked, again = false) {
  if (want !== "apart" && !again && get().assembly) { if (get().assembly!.paused) pauseAssembly(); return; }
  void assemble(want !== "on", want === "apart");
}
const loose = (b: Brick) => b.submodel.includes(" bricks · ");
/** A thing that was just put on the table comes together before your eyes. Loose rows and giants just lie there. */
export function arrive(before: string | undefined) {
  const now = get().scene;
  if (!now) return;
  if (before && before !== now.project.name) toast(`${before} is safe in My builds`);
  if (now.bricks.length > 1 && now.bricks.length <= (get().unpack ? 4000 : 0) && now.bricks.filter(loose).length < now.bricks.length / 2) void assemble(true);
}
/** The same for something the builder adds to a scene: only the new bricks fly, what stood there stays. */
async function flyIn(ids: string[]) {
  const v = view.it, id = pid(), mine = ++turnOf, fresh = new Set(ids);
  await refresh();
  if (!v || !id || ids.length > 1500) { v?.frameAll(); return; }
  const all = get().scene!.bricks, list = all.filter((b) => fresh.has(b.id)).sort((a, b) => a.step - b.step || b.m[1] - a.m[1]);
  while (mine === turnOf && (get().loading || !v.has(ids))) await new Promise((r) => setTimeout(r, 100));
  if (mine !== turnOf) return;
  const size = Math.max(3, Math.min(6, Math.ceil(list.length / 24))), of = Math.ceil(list.length / size);
  set({ assembly: { at: 0, of, down: 0, all: list.length, section: "", ids: [], paused: false, busy: true }, step: null, playing: false, steering: false, explode: 0, picked: new Set(), gizmo: false, mode: "pbr" });
  await crew?.come();
  if (mine !== turnOf) return;
  const long = await v.sprawl(new Set(all.filter((b) => !fresh.has(b.id)).map((b) => b.id)), 1.2);
  v.watchTable();
  await new Promise((r) => setTimeout(r, 300 + long * 1000));
  for (let at = 0; at < of; at++) {
    if (mine !== turnOf || pid() !== id) return;
    const some = list.slice(at * size, (at + 1) * size).map((b) => b.id);
    set((x) => ({ assembly: x.assembly && { ...x.assembly, at, ids: some, busy: true } }));
    await v.bringIn(some);
    if (mine !== turnOf) return;
    set((x) => ({ assembly: x.assembly && { ...x.assembly, down: x.assembly.down + some.length, ids: [], busy: false } }));
    await new Promise((r) => setTimeout(r, 350 / get().tempo / (v.worker?.haste ?? 1)));
    while (get().assembly?.paused && mine === turnOf) await new Promise((r) => setTimeout(r, 120));
  }
  set({ assembly: null }); v.gather(); v.frameAll(); celebrate(); void crew?.done();
}
let cheer = () => {};
export const onFinished = (f: () => void) => { cheer = f; };
export const celebrate = () => cheer();
export const pauseAssembly = () => set((s) => ({ assembly: s.assembly && { ...s.assembly, paused: !s.assembly.paused } }));
/** Puts the picture back to the whole build. What was done is kept, so it can go on later. */
export function stopAssembly() { turnOf++; set({ assembly: null }); view.it?.gather(); crew?.go(); }
export const setTempo = (tempo: number) => { set({ tempo }); if (view.it) view.it.tempo = tempo; };

/** The next brick of what is being dropped piece by piece. */
export const dropNext = () => set((s) => ({ waiting: s.waiting.slice(1), raining: s.raining && s.waiting.length > 1 }));
export const dropRest = () => set({ waiting: [], raining: false });
/** Leaves it as far as it has come: the bricks still in hand go back to the shelf. */
export async function dropNoMore() {
  const ids = get().waiting;
  set({ raining: false });
  await patch(ids.map((id) => ({ op: "remove", id })), `Left ${ids.length} out`, true);
}
const WAITS = "brickforge-waiting";
const waits = (): Record<string, { waiting: string[]; queued: number }> => { try { return JSON.parse(localStorage.getItem(WAITS) ?? "{}"); } catch { return {}; } };
function waitingFor(id: string) { return waits()[id] ?? { waiting: [], queued: 0 }; }

/** Every brick of the object this brick belongs to. */
export function whole(id: string) {
  const head = (x: string) => x.split(" · ")[0], mine = head(brick(id)?.submodel ?? "");
  return get().scene?.bricks.filter((b) => head(b.submodel) === mine).map((b) => b.id) ?? [];
}
let last = { id: "", at: 0 };
export const pick = (id: string | null, add = false) => {
  const twice = id !== null && last.id === id && performance.now() - last.at < 400;
  last = { id: id ?? "", at: performance.now() };
  if (twice) set((s) => ({ picked: new Set([...(add ? s.picked : []), ...whole(id)]) })); else pickOne(id, add);
};
const pickOne = (id: string | null, add: boolean) => set((s) => {
  if (!id) return add ? {} : { picked: new Set() };
  const n = new Set(add ? s.picked : []);
  if (add && s.picked.has(id)) n.delete(id); else n.add(id);
  return { picked: n };
});

// ---------------------------------------------------------------- what it stands on
const grounds: (GroundMap | null)[] = [];                    // what it looked like before each change
const pid = () => get().scene?.project.project_id;
async function showGround(g: Ground, frame = false) {
  set({ ground: g });
  await view.it?.ground(g.ground ? g.bricks : [], g.ground ? { at: g.at, w: g.ground.w, d: g.ground.d } : null, frame);
}
/** Runs a change of the base and shows what came of it. */
export async function reground(work: (id: string) => Promise<Ground>, remember = true): Promise<void> {
  const id = pid(), was = get().ground.ground;
  if (!id) return;
  try {
    const g = await work(id);
    if (pid() !== id) return;
    if (remember) { grounds.push(was); if (grounds.length > 60) grounds.shift(); }
    clearShot();
    await showGround(g, !was);
  } catch (e) { say(e); if (was) set({ ground: { ...get().ground } }); }
}
export const canUnground = () => grounds.length > 0;
export const unground = () => { if (grounds.length) { const g = grounds.pop()!; void reground((id) => (g ? api.saveGround(id, g) : api.dropGround(id)), false); } };

let stroke: GroundMap | null = null, sending = false, again = false;
/** One touch of the brush on a stud. The map changes at once; the pieces are laid as fast as the service can. */
export function dab(x: number, z: number, first: boolean, kit: Record<string, { size: number }>) {
  const s = get(), b = s.brush, g = s.ground;
  if (!b || !g.ground || x < 0 || z < 0 || x >= g.ground.w || z >= g.ground.d) return;
  if (first) { grounds.push(g.ground); stroke = { ...g.ground, cells: [...g.ground.cells], smooth: [...g.ground.smooth], props: [...g.ground.props] }; }
  const m = stroke;
  if (!m) return;
  const cell = (cx: number, cz: number) => { if (cx >= 0 && cz >= 0 && cx < m.w && cz < m.d) { m.cells[cz * m.w + cx] = b.color; m.smooth[cz * m.w + cx] = +b.smooth; } };
  const span = (p: { kind: string }) => kit[p.kind]?.size ?? 1;
  if (b.tool === "paint") { const o = Math.floor((b.size - 1) / 2); for (let i = 0; i < b.size; i++) for (let j = 0; j < b.size; j++) cell(x - o + i, z - o + j); }
  else if (b.tool === "fill") {
    if (!first) return;
    const at = z * m.w + x, c = m.cells[at], sm = m.smooth[at], todo = [at];
    if (c === b.color && sm === +b.smooth) return;
    const seen = new Set(todo);
    while (todo.length) {
      const k = todo.pop()!, cx = k % m.w, cz = (k - cx) / m.w;
      cell(cx, cz);
      for (const [a, e] of [[cx + 1, cz], [cx - 1, cz], [cx, cz + 1], [cx, cz - 1]]) { const n = e * m.w + a; if (a >= 0 && e >= 0 && a < m.w && e < m.d && !seen.has(n) && m.cells[n] === c && m.smooth[n] === sm) { seen.add(n); todo.push(n); } }
    }
  } else if (b.tool === "plant") {
    const n = kit[b.prop]?.size ?? 1, px = Math.min(Math.max(x - Math.floor((n - 1) / 2), 0), m.w - n), pz = Math.min(Math.max(z - Math.floor((n - 1) / 2), 0), m.d - n);
    if (m.props.some((p) => px < p.x + span(p) && p.x < px + n && pz < p.z + span(p) && p.z < pz + n)) return;
    m.props.push({ kind: b.prop, x: px, z: pz, color: null });
  } else m.props = m.props.filter((p) => !(x >= p.x && x < p.x + span(p) && z >= p.z && z < p.z + span(p)));
  set({ ground: { ...g, ground: { ...m } } });
  void send();
}
async function send() {
  if (sending) { again = true; return; }
  sending = true;
  do {
    again = false;
    const now = stroke, id = pid();
    if (!now || !id) break;
    try {
      const g = await api.saveGround(id, now);
      if (pid() !== id || !g.ground) break;
      set({ ground: { ...g, ground: stroke && again ? { ...stroke } : g.ground } });
      clearShot();
      await view.it?.ground(g.bricks, { at: g.at, w: g.ground.w, d: g.ground.d });
    } catch (e) { say(e); break; }
  } while (again);
  sending = false;
}

// ---------------------------------------------------------------- moving it
export async function openMotion() {
  const id = get().scene?.project.project_id;
  if (!id) return;
  try { const m = await api.motion(id); if (get().scene?.project.project_id === id) set({ moving: m, time: 0, rolling: false, explode: 0, step: null, gizmo: false, mode: get().mode === "cycles" ? "pbr" : get().mode }); } catch (e) { say(e); }
}
export const closeMotion = () => set({ moving: null, rolling: false, time: 0 });
let saving = 0;
export function setClip(clip: Clip) {
  const s = get(), id = s.scene?.project.project_id;
  if (!s.moving || !id) return;
  set({ moving: { ...s.moving, clip } });
  clearTimeout(saving);
  saving = window.setTimeout(() => void api.saveMotion(id, clip).catch(say), 500);
}
export async function shootFilm() {
  const s = get(), v = view.it, id = s.scene?.project.project_id;
  if (!v || !id || !s.moving) return;
  try {
    await api.saveMotion(id, s.moving.clip);
    const r = await api.film(id, { camera: v.view(), stage: s.stage, wear: s.wear, turn: s.azimuth, fstop: s.fstop });
    set({ film: { job: r.job, done: 0, of: r.frames, url: null } });
  } catch (e) { say(e); }
}

// ---------------------------------------------------------------- pictures and the AI
/** The travel app's photo: what is on the screen, into the phone's gallery. */
export function keepPhoto() {
  const name = get().scene?.project.name ?? "BrickForge", app = (window as unknown as { Phone?: { savePhoto(name: string, webp: string): boolean } }).Phone;
  set({ picked: new Set() });
  requestAnimationFrame(() => { const data = view.it?.snapshot(1600); if (!data) return; if (app) { const kept = app.savePhoto(name, data); toast(kept ? "Photo saved in your gallery" : "The photo could not be saved.", !kept); } else Object.assign(document.createElement("a"), { href: `data:image/webp;base64,${data}`, download: `${name}.webp` }).click(); });
}
export async function shoot(samples = 64) {
  const s = get(), v = view.it;
  if (!s.scene?.bricks.length || !v) return;
  const { width, height } = v.size, big = Math.min(1, 1600 / width);
  const hide = s.scene.bricks.filter((b) => s.hidden.has(b.submodel) || (s.step !== null && b.step > s.step) || s.waiting.includes(b.id)).map((b) => b.id);
  set({ shooting: true });
  try {
    shotJob = (await api.raytrace(s.scene.project.project_id, { rev_id: s.scene.rev, proposal: s.proposal?.id ?? null, camera: v.view(), stage: s.stage, wear: s.wear, turn: s.azimuth, fstop: s.fstop, samples, hide,
      width: Math.round((width * big) / 2) * 2, height: Math.round((height * big) / 2) * 2 })).job;
  } catch (e) { set({ shooting: false }); say(e); }
}
export function clearShot() { const u = get().shot?.url; shotJob = ""; if (u || get().shooting) { set({ shot: null, shooting: false }); if (u) setTimeout(() => URL.revokeObjectURL(u), 600); } }

const CLIENT = Math.random().toString(36).slice(2);
let doing: Promise<unknown> = Promise.resolve(), watching = 0;
export async function loadChat() {
  try {
    const c = await api.chat(), was = get().asking;
    set({ chat: c.messages, asking: c.busy, steps: c.steps });
    if (was && !c.busy) await follow(c.messages[c.messages.length - 1]);
    watch(c.busy);
  } catch { /* the next look finds it */ }
}
/** Looks again now and then while the builder works, in case the line to the studio dropped. */
function watch(busy: boolean) { clearTimeout(watching); if (busy) watching = window.setTimeout(() => void loadChat(), 4000); }
function heard(m: ChatLine, busy: boolean) {
  set((s) => ({ chat: [...s.chat.filter((x) => x.id !== m.id), m], asking: busy, steps: busy ? s.steps : [] }));
  watch(busy);
  if (!busy) doing = doing.then(() => follow(m)).catch(say);
}
/** Shows what the builder made: its scene, when that is another one, and the newest bricks. */
async function follow(m: ChatLine | undefined) { if (!mine || !m?.after || !m.pid) return; mine = false; if (get().scene?.project.project_id !== m.pid) await openProject(m.pid); else if (get().scene?.rev !== m.after && !get().assembly) await refresh(); }
let mine = false;
async function obey(what: string, value: any) {
  const v = view.it;
  if (what === "open") { await loadProjects(); await openProject(value); }
  else if (what === "kit") { await loadProjects(); await openProject(value); if (get().unpack && (get().scene?.bricks.length ?? 9999) <= 4000) void assemble(true); }
  else if (what === "assemble") direct(value.want, value.again);
  else if (what === "queue") { const ids = value as string[]; await refresh(); set((s) => ({ waiting: [...s.waiting, ...ids], queued: (s.waiting.length ? s.queued : 0) + ids.length })); }
  else if (what === "fly") void flyIn(value as string[]).catch((e) => { say(e); stopAssembly(); });      // the talk goes on meanwhile
  else if (what === "show") { await refresh(); v?.frameAll(); }
  else if (what === "ground") { const id = pid(); if (id) { clearShot(); await showGround(await api.ground(id), true); } }
  else if (what === "explode") set({ explode: value });
  else if (what === "play") set({ playing: true, step: 1, steering: true });
  else if (what === "mode") set({ mode: value });
  else if (what === "stage") set({ stage: value });
  else if (what === "photo") { set({ mode: "cycles" }); await shoot(); }
  else if (what === "frame") v?.frameAll();
  else if (what === "shelf") set((s) => ({ shelf: s.shelf + 1 }));
}
/** Sends a wish to the master builder. False when it did not arrive, so that the words can stay in the box. */
export async function ask(text: string, photo?: string): Promise<boolean> {
  const s = get(), rows = s.scene?.bricks.filter(loose).length ?? 0;
  if (!photo && !s.picked.size && rows * 2 <= (s.scene?.bricks.length ?? 0) && heed(text)) return true;        // plain enough to do at once
  discard();
  mine = true;
  set({ asking: true, steps: [] });
  try {
    const m = await api.say({ text, client: CLIENT, pid: s.scene?.project.project_id ?? null, selected: [...s.picked], reach: s.reach, ask_first: s.askFirst, picture: photo ?? (s.scene?.bricks.length ? view.it?.snapshot() : undefined) });
    set((x) => ({ chat: [...x.chat.filter((c) => c.id !== m.id), m].sort((a, b) => a.id - b.id) }));
    watch(true);
    return true;
  } catch (e) { say(e); mine = false; await loadChat(); return false; }
}
export async function takeBack(m: ChatLine) {
  if (!m.pid || !m.before) return;
  if (get().scene?.project.project_id !== m.pid) await openProject(m.pid);
  await travel(m.before);
}
export function discard() { if (get().proposal) { set({ proposal: null }); void view.it?.propose(null); } }
export async function applyProposal() {
  const s = get();
  if (!s.scene || !s.proposal) return;
  set({ saving: true });
  try {
    await api.apply(s.scene.project.project_id, s.proposal.id);
    const n = s.proposal;
    set({ proposal: null });
    await view.it?.propose(null);
    await refresh();
    toast(`Applied: ${n.added.length} added, ${n.removed.length} removed`);
  } catch (e) { say(e); } finally { set({ saving: false }); }
}

export async function setStatus(status: "draft" | "built_digital" | "built_physical") {
  const s = get().scene;
  if (!s) return;
  try { await api.status(s.project.project_id, status); await refresh(); } catch (e) { say(e); }
}

useStudio.subscribe((s, old) => {
  const id = s.scene?.project.project_id;
  if (id && s.waiting !== old.waiting && id === old.scene?.project.project_id) {
    const all = waits();
    if (s.waiting.length) all[id] = { waiting: s.waiting, queued: s.queued }; else delete all[id];
    localStorage.setItem(WAITS, JSON.stringify(all));
  }
  if (s.stage !== old.stage || s.wear !== old.wear || s.azimuth !== old.azimuth || s.lit !== old.lit || s.logo !== old.logo || s.fstop !== old.fstop || s.reach !== old.reach || s.askFirst !== old.askFirst || s.unpack !== old.unpack || s.tempo !== old.tempo)
    localStorage.setItem("brickforge", JSON.stringify({ stage: s.stage, wear: s.wear, azimuth: s.azimuth, lit: s.lit, logo: s.logo, fstop: s.fstop, reach: s.reach, askFirst: s.askFirst, unpack: s.unpack, tempo: s.tempo }));
});
