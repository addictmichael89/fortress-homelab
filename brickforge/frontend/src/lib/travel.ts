/**
 * The travel app's own studio. It answers what the service answers, from a pack of models and bricks, and keeps the builds on the
 * device. It checks that bricks do not share space and that a new brick has something to hold on to; gravity it leaves to the
 * real studio. Positions are LDraw's: y points down, the table is y = 0.
 */
import type { Shape } from "./api";
import type { Ghost, Kit as BigKit, Brick, City, Clip, Ground, GroundMap, GroundPart, Item, Joint, Look, Lot, ObjectList, Op, Placed, Prop, Role, Scene } from "./types";

type Row = [ldraw: string, part: string, color: number, m: number[], submodel: string, role: Role, step: number];
interface Model { id: string; title: string; shelf: string; by: string; bricks: Row[]; joints: (Omit<Joint, "bricks"> & { bricks: number[] })[] }
type Size = [number, number];
interface Kit { colors: number[]; props: Record<string, { size: number; part: string }>; low: number; high: number; plates: Record<string, Size>; tiles: Record<string, Size>; made: Record<string, number[]>; carrier: number; grass: number; tints: Record<string, number[]> }
interface Pack {
  colors: { rebrickable: Look[]; ldraw: Record<string, Look> }; ground: Kit; models: Model[]; lots: [string, string, number][]; tunes: { file: string; title: string; by: string }[]; thumbs?: boolean; lines?: Record<string, { text: string; file: string | null }[]>;
  parts: Record<string, { name: string; kind: string; shape: Shape; body: [number[], number[]] | null }>; titles: Record<string, [string, string]>;
}
/** A brick as it is kept. `from` says which dropped model it came with, and which brick of it it is. */
interface Kept extends Placed { from?: [string, number] }
interface Rev { parent: string | null; summary: string; at: number; bricks: Kept[] }
interface Build { id: string; name: string; at: number; status: Scene["project"]["status"]; head: string; revs: Record<string, Rev>; drops: Record<string, { model: string; turn: number[]; to: number[] }>; ground: GroundMap | null; clip: Clip | null; run?: { rev: string; at: number } }

export class Refused extends Error {}
const MOST = 5000, REVS = 40;

// ---------------------------------------------------------------- what is kept on the device
let opened: Promise<IDBDatabase> | null = null;
const db = () => (opened ??= new Promise<IDBDatabase>((yes, no) => {
  const r = indexedDB.open("brickforge", 2);
  r.onupgradeneeded = () => { for (const n of ["builds", "kits"]) if (!r.result.objectStoreNames.contains(n)) r.result.createObjectStore(n, { keyPath: "id" }); };
  r.onsuccess = () => yes(r.result);
  r.onerror = () => no(r.error);
}));
const run = <T,>(mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>, drawer = "builds") => db().then((d) => new Promise<T>((yes, no) => {
  const t = d.transaction(drawer, mode), r = work(t.objectStore(drawer));
  t.oncomplete = () => yes(r.result);
  t.onerror = t.onabort = () => no(t.error?.name === "QuotaExceededError" ? new Refused("This device is full. Delete a build to make room.") : t.error);
}));
let pack: Pack;
const builds = new Map<string, Build>(), byId = new Map<string, Model>();
let loaded: Promise<void> | null = null;
const ready = () => (loaded ??= (async () => {
  const [p, all, saved_] = await Promise.all([fetch("pack/pack.json").then((r) => r.json() as Promise<Pack>), run("readonly", (s) => s.getAll() as IDBRequest<Build[]>), run("readonly", (s) => s.getAll() as IDBRequest<Saved[]>, "kits")]);
  pack = p;
  for (const m of p.models) byId.set(m.id, m);
  for (const k of saved_) { learn(k); if (k.turns_later) turning(k); }
  for (const b of all) builds.set(b.id, b);
  void navigator.storage?.persist?.();
})());

// ---------------------------------------------------------------- the big list, from the studio at home
/** A kit fetched from home: from then on it is on the phone with all it needs. */
interface Saved { id: string; at: number; img: string | null; model: Model; parts: Pack["parts"]; titles: Pack["titles"]; left_out: number; turns_later?: boolean }
const saved = new Map<string, Saved>();
function learn(k: Saved) {
  for (const [p, v] of Object.entries(k.parts)) pack.parts[p] ??= v;
  for (const [p, v] of Object.entries(k.titles)) pack.titles[p] ??= v;
  saved.set(k.id, k);
  byId.set(k.id, k.model);
}
/** What turns in a big kit comes after it, while one already plays with it. */
function turning(k: Saved) {
  void home<{ joints: Model["joints"] }>(`/api/travel/kit/${encodeURIComponent(k.id)}/turns`).then(({ joints }) => {
    k.model.joints = joints; k.turns_later = false;
    return run("readwrite", (s) => s.put(k), "kits");
  }).catch(() => {});                    // asked again at the next start
}
const AWAY = "The big list lives in your studio at home, and it does not answer. Be on your home Wi-Fi.";
export class Away extends Refused {}
async function home<T>(path: string): Promise<T> {
  const r = await fetch(`/home${path}`).catch(() => null);
  if (!r || r.status >= 500 || !r.headers.get("content-type")?.includes("json")) throw new Away(AWAY);
  const out = await r.json().catch(() => null);
  if (!r.ok) throw new Refused(out?.error ?? "That kit is not on the list any more.");
  return out as T;
}
export const isHomeKit = (id: string) => /^(kit|set|home):/.test(id);
const coming = new Map<string, Promise<void>>();
/** Makes sure a kit of the big list is on the phone. */
function know(id: string | undefined, img: string | null = null): Promise<void> {
  if (!id || !isHomeKit(id) || byId.has(id)) return Promise.resolve();
  let p = coming.get(id);
  if (!p) {
    p = home<Omit<Saved, "id" | "at" | "img">>(`/api/travel/kit/${encodeURIComponent(id)}`).then(async (got) => {
      const k: Saved = { ...got, id, at: Date.now(), img };
      (window as unknown as { Phone?: { bring?(parts: string): void } }).Phone?.bring?.(Object.keys(k.parts).filter((x) => !pack.parts[x]).join(" "));
      learn(k);
      if (k.turns_later) turning(k);
      await run("readwrite", (s) => s.put(k), "kits").catch(() => {});          // a full phone still gets to play with it now
    }).finally(() => coming.delete(id));
    coming.set(id, p);
  }
  return p;
}
export const travelKits = {
  list: (q: string, theme: string, offset: number) => home<{ total: number; themes: [string, number][]; rows: BigKit[] }>(`/api/kits?${new URLSearchParams({ q, theme, offset: String(offset) })}`),
  builds: () => home<{ project_id: string; name: string; pieces: number; head_rev: string; box: string | null }[]>("/api/projects"),
  bricks: async (id: string) => (await home<{ bricks: Ghost[] }>(`/api/kits/${id.slice(4)}/bricks`)).bricks,
  /** What it looks like, without keeping it. */
  look: async (id: string): Promise<Ghost[]> => (await home<{ model: Model }>(`/api/travel/kit/${encodeURIComponent(id)}`)).model.bricks.map(([ldraw, , color, m]) => ({ ldraw, color, m })),
  fetch: async (id: string, img: string | null) => { await ready(); await know(id, img); return byId.get(id)!.bricks.length; },
  has: (id: string) => saved.has(id),
};
const save = async (b: Build) => { await run("readwrite", (s) => s.put(b)); builds.set(b.id, b); };
const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

function build(id: string): Build {
  const b = builds.get(id);
  if (!b) throw new Refused("No such build.");
  return b;
}
const now = (b: Build) => b.revs[b.head].bricks;
/** Writes the next version and forgets the oldest ones. */
async function commit(b: Build, bricks: Kept[], summary: string, more: Partial<Build> = {}) {
  const was = b.revs[b.head]?.bricks.length ?? 0;          // one kit alone may be of any size
  if (was && bricks.length > MOST && bricks.length > was) throw new Refused(`This scene is full: it holds ${MOST.toLocaleString("en")} bricks. Make a City from the menu, or open this one alone.`);
  const rev = uid(), revs = { ...b.revs, [rev]: { parent: b.head || null, summary, at: Date.now(), bricks } };
  const line = [rev];
  let held_bricks = bricks.length;          // a very big build keeps fewer steps to go back
  for (let r = revs[rev].parent; r && line.length < REVS && (line.length < 3 || (held_bricks += revs[r]?.bricks.length ?? 0) < 120_000); r = revs[r]?.parent ?? null) if (revs[r]) line.push(r); else break;
  const kept = Object.fromEntries(line.map((r) => [r, revs[r]]));
  const last = line[line.length - 1];
  kept[last] = { ...kept[last], parent: null };
  await save({ ...b, ...more, head: rev, revs: kept });
  return { rev_id: rev, pending_statics: false };
}
const fresh = (name: string): Build => { const rev = uid(); return { id: uid(), name, at: Date.now(), status: "draft", head: rev, revs: { [rev]: { parent: null, summary: "New build", at: Date.now(), bricks: [] } }, drops: {}, ground: null, clip: null }; };

// ---------------------------------------------------------------- geometry
const crc = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
function seed(s: string) { let c = 0xffffffff; for (const x of new TextEncoder().encode(s)) c = crc[(c ^ x) & 255] ^ (c >>> 8); return ((c ^ 0xffffffff) >>> 0) % 100000; }
const mod = (a: number, n: number) => ((a % n) + n) % n;
/** A point of a part, where the part stands. */
const at = (m: number[], p: number[]) => [m[0] + m[3] * p[0] + m[4] * p[1] + m[5] * p[2], m[1] + m[6] * p[0] + m[7] * p[1] + m[8] * p[2], m[2] + m[9] * p[0] + m[10] * p[1] + m[11] * p[2]];
const spin = (r: number[], p: number[]) => [r[0] * p[0] + r[1] * p[1] + r[2] * p[2], r[3] * p[0] + r[4] * p[1] + r[5] * p[2], r[6] * p[0] + r[7] * p[1] + r[8] * p[2]];
/** A whole placement turned by `r` and moved by `to`. */
const carry = (r: number[], to: number[], m: number[]) => {
  const p = spin(r, m), out = [p[0] + to[0], p[1] + to[1], p[2] + to[2]];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) out.push(r[i * 3] * m[3 + j] + r[i * 3 + 1] * m[6 + j] + r[i * 3 + 2] * m[9 + j]);
  return out.map((v) => Math.round(v * 1e5) / 1e5 + 0);
};
type Box = [number[], number[]];
function around(m: number[], b: Box): Box {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < 8; k++) at(m, [b[k & 1][0], b[(k >> 1) & 1][1], b[k >> 2][2]]).forEach((v, i) => { lo[i] = Math.min(lo[i], v); hi[i] = Math.max(hi[i], v); });
  return [lo, hi];
}
const boxOf = (b: { ldraw: string; m: number[] }): Box | null => { const s = pack.parts[b.ldraw]?.shape.box; return s ? around(b.m, s) : null; };
const square = (m: number[]) => m.slice(3).every((v) => Math.abs(v - Math.round(v)) < 0.01);
/** The body of a plain brick that stands straight: nothing else may be in there. */
const bodyOf = (b: { ldraw: string; m: number[] }): Box | null => { const s = pack.parts[b.ldraw]?.body; return s && square(b.m) ? around(b.m, s) : null; };
const clash = (a: Box, b: Box, by = 1) => [0, 1, 2].every((k) => a[0][k] < b[1][k] - by && b[0][k] < a[1][k] - by);

function roomy(moved: Kept[], others: Kept[]) {
  const there = others.map((b) => [b, bodyOf(b)] as const).filter((x): x is readonly [Kept, Box] => !!x[1]);
  for (const b of moved) {
    const mine = bodyOf(b), hit = mine && there.find(([, o]) => clash(mine, o));
    if (hit) throw new Refused(`That space is taken: it would overlap ${pack.parts[hit[0].ldraw]?.name ?? "another brick"}.`);
  }
}
function held(b: Kept, others: Kept[]) {
  const s = pack.parts[b.ldraw]?.shape, mine = boxOf(b);
  if (!s || !mine || !bodyOf(b)) return true;                       // clips, pins and tilted parts hold in ways only the real studio checks
  const studs = s.studs.map((p) => at(b.m, p)), holes = s.holes.map((p) => at(b.m, p)), near = (p: number[], q: number[]) => Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) < 2.5;
  return others.some((o) => {
    const box = boxOf(o), t = pack.parts[o.ldraw]?.shape;
    if (!box || !t || !clash(mine, box, -2)) return false;
    return !bodyOf(o) || t.studs.some((p) => { const q = at(o.m, p); return holes.some((h) => near(h, q)); }) || t.holes.some((p) => { const q = at(o.m, p); return studs.some((h) => near(h, q)); });
  });
}

// ---------------------------------------------------------------- reading
const nameOf = (part: string, ldraw: string) => pack.titles[part]?.[0] ?? pack.parts[ldraw]?.name ?? ldraw;
function scene(b: Build): Scene {
  const r = b.revs[b.head], redo = Object.entries(b.revs).filter(([, v]) => v.parent === b.head).sort((x, y) => y[1].at - x[1].at)[0]?.[0] ?? null;
  const bricks: Brick[] = r.bricks.map((x) => ({ id: x.id, part: x.part, ldraw: x.ldraw, color: x.color, m: x.m, submodel: x.submodel, role: x.role, step: x.step, lot: x.lot, set: null, bin: null, stress: 0, flag: "ok", seed: seed(x.id), name: nameOf(x.part, x.ldraw) }));
  return { project: { project_id: b.id, name: b.name, status: b.status, primary_set: null, head_rev: b.head }, rev: b.head, parent: r.parent && b.revs[r.parent] ? r.parent : null, redo, summary: r.summary, author: "you", bricks,
    count: { pieces: bricks.length, from_anchor: bricks.length, borrowed: 0, missing: 0 }, physics: { state: "ok" }, free: pack.lots.length };
}
const lot = (k: number): Lot => { const [ldraw_id, part_id, color_id] = pack.lots[k], [name, category] = pack.titles[part_id] ?? [ldraw_id, "Other"]; return { lot_id: k, set_num: "", bin_label: "", part_id, ldraw_id, color_id, qty_free: 1, qty_total: 1, name, category }; };
const FIRST = ["Bricks", "Plates", "Tiles", "Bricks Sloped", "Bricks Curved", "Bricks Round and Cones", "Plates Round Curved and Dishes", "Wheels and Tyres"], first = (l: Lot) => { const k = FIRST.indexOf(l.category ?? ""); return k < 0 ? 99 : k; };   // what everyone builds with comes first
function lots(q: URLSearchParams) {
  const words = (q.get("q") ?? "").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean), kind = q.get("category"), color = q.get("color_id"), from = +(q.get("offset") ?? 0);
  const tint = new Map(pack.colors.rebrickable.map((l) => [l.id, l.name.toLowerCase()]));
  const all = pack.lots.map((_, k) => lot(k)).filter((l) => (!kind || l.category === kindName(+kind)) && (!color || l.color_id === +color) && words.every((w) => `${l.name} ${l.part_id} ${tint.get(l.color_id)}`.toLowerCase().includes(w)))
    .sort((a, b) => first(a) - first(b) || (a.category ?? "").localeCompare(b.category ?? "") || a.name.localeCompare(b.name, "en", { numeric: true }) || a.color_id - b.color_id);
  return { total_lots: all.length, pieces: all.length, rows: all.slice(from, from + 120) };
}
const kindsOf = () => [...new Set(pack.lots.map(([, p]) => pack.titles[p]?.[1] ?? "Other"))].sort();
const kindName = (k: number) => kindsOf()[k];
const count = <T,>(list: T[]) => { const n = new Map<T, number>(); for (const x of list) n.set(x, (n.get(x) ?? 0) + 1); return n; };

function motion(b: Build): Joint[] {
  const here = new Map(now(b).filter((x) => x.from).map((x) => [x.from!.join("/"), x])), out: Joint[] = [];
  for (const [src, d] of Object.entries(b.drops)) {
    const m = byId.get(d.model);
    if (!m) continue;
    const still = m.bricks.map((row, k) => { const x = here.get(`${src}/${k}`); return x && carry(d.turn, d.to, row[3]).every((v, i) => Math.abs(v - x.m[i]) < 0.02) ? x.id : null; });
    const good = m.joints.filter((j) => j.bricks.every((k) => still[k])), ids = new Set(good.map((j) => j.id));
    for (const j of good) out.push({ ...j, id: `${src}/${j.id}`, at: spin(d.turn, j.at).map((v, i) => v + d.to[i]), axis: spin(d.turn, j.axis), bricks: j.bricks.map((k) => still[k]!), parent: j.parent && ids.has(j.parent) ? `${src}/${j.parent}` : null });
  }
  return out;
}

// ---------------------------------------------------------------- whole objects
interface Thing { title: string; model: string | null; bricks: Omit<Kept, "id">[] }
/** An object in its own frame: feet on the table, middle near the origin, studs on everybody's grid. */
function thing(i: Item): Thing {
  if (i.kind === "official") {
    const m = byId.get(i.id ?? "");
    if (!m) throw new Refused("That model is not in this app.");
    return { title: m.title, model: m.id, bricks: m.bricks.map(([ldraw, part, color, p, submodel, role, step]) => ({ ldraw, part, color, m: p, submodel, role, step, lot: null })) };
  }
  const b = build(i.id ?? ""), all = now(b), boxes = all.map(boxOf).filter((x) => x !== null);
  if (!boxes.length) throw new Refused("There is nothing in it to drop.");
  const seen = count(all.filter((x) => square(x.m)).flatMap((x) => (pack.parts[x.ldraw]?.shape.studs ?? []).map((p) => { const q = at(x.m, p); return `${Math.round(mod(q[0], 20) * 10) / 10 % 20},${Math.round(mod(q[2], 20) * 10) / 10 % 20}`; })));
  const [px, pz] = ([...seen].sort((a, z) => z[1] - a[1])[0]?.[0] ?? "10,10").split(",").map(Number), low = floor(all);
  const off = [0, 2].map((k, n) => { const shift = 10 - [px, pz][n], mid = (Math.min(...boxes.map((x) => x[0][k])) + Math.max(...boxes.map((x) => x[1][k]))) / 2 + shift; return shift - Math.round(mid / 20) * 20; });
  return { title: b.name, model: null, bricks: all.map(({ id: _, from: __, ...x }) => ({ ...x, m: [x.m[0] + off[0], x.m[1] - low, x.m[2] + off[1], ...x.m.slice(3)] })) };
}
/** Where the table is under these bricks. Packed models stand on it at 0; a tilted tyre's box would reach a little below. */
const floor = (all: Kept[]) => (all.some((b) => b.from) ? 0 : Math.max(0, ...all.map((b) => boxOf(b)?.[1][1] ?? 0)));

function cells(bricks: { ldraw: string; m: number[] }[], grow = 0) {
  const out = new Map<number, [number, number]>();
  for (const b of bricks) {
    const box = boxOf(b);
    if (box) for (let x = Math.floor(box[0][0] / 20 + 0.05) - grow; x < Math.ceil(box[1][0] / 20 - 0.05) + grow; x++) for (let z = Math.floor(box[0][2] / 20 + 0.05) - grow; z < Math.ceil(box[1][2] / 20 - 0.05) + grow; z++) out.set((x + 5000) * 10000 + z + 5000, [x, z]);
  }
  return out;
}
/** The nearest shift, in studs, that puts an object beside everything that already stands. */
function room(mine: Map<number, [number, number]>, taken: Map<number, unknown>): [number, number] {
  const list = [...mine.values()], free = (dx: number, dz: number) => list.every(([x, z]) => !taken.has((x + dx + 5000) * 10000 + z + dz + 5000));
  if (free(0, 0)) return [0, 0];
  let best: [number, number] | null = null, far = Infinity;
  for (let ring = 1; ring < 200 && ring * ring < far; ring++) for (let k = -ring; k <= ring; k++) for (const [x, z] of [[k, ring], [k, -ring], [ring, k], [-ring, k]] as [number, number][]) if (x * x + z * z < far && free(x, z)) { best = [x, z]; far = x * x + z * z; }
  if (!best) throw new Refused("There is no room left near there. For more, make a City from the menu.");
  return best;
}
async function drop(b: Build, items: Item[], pos: number[], rot: number[] | null, gap = 0) {
  const here = now(b), turn = (rot ?? [1, 0, 0, 0, 1, 0, 0, 0, 1]).map(Math.round), heads = new Set(here.map((x) => x.submodel.split(" · ")[0])), ids = new Set(here.map((x) => x.id)), taken = cells(here, 1 + gap), added: Kept[] = [], drops = { ...b.drops };
  let step = here.reduce((n, x) => Math.max(n, x.step), 0), n = 0, title = "";
  for (const i of items) {
    const t = thing(i), raw = t.bricks.map((x) => ({ ...x, m: carry(turn, [pos[0], floor(here), pos[2]], x.m) })), [dx, dz] = room(cells(raw), taken), src = uid();
    title ||= t.title;
    const name = t.title.slice(0, 40).replace(" · ", " ");
    let own = name;
    for (let k = 2; heads.has(own); k++) own = `${name} ${k}`;
    heads.add(own);
    if (t.model) drops[src] = { model: t.model, turn, to: [pos[0] + dx * 20, floor(here), pos[2] + dz * 20] };
    const first = t.bricks.reduce((a, x) => Math.min(a, x.step), Infinity);
    raw.forEach((x, k) => {
      do n++; while (ids.has(`o${n}`));
      ids.add(`o${n}`);
      added.push({ ...x, id: `o${n}`, m: [x.m[0] + dx * 20, x.m[1], x.m[2] + dz * 20, ...x.m.slice(3)], step: step + x.step - first + 1, submodel: x.submodel === "main" || !x.submodel ? own : `${own} · ${x.submodel}`.slice(0, 60), ...(t.model ? { from: [src, k] as [string, number] } : {}) });
    });
    step = added[added.length - 1].step;
    for (const [k, v] of cells(added.slice(-raw.length), 1 + gap)) taken.set(k, v);
  }
  return { ...(await commit(b, [...here, ...added], `Dropped ${title}`, { drops })), ids: added.map((x) => x.id), title, missed: [] as string[] };
}

async function patch(b: Build, base: string, ops: Op[], summary: string, force: boolean) {
  if (b.head !== base) throw new Refused("The build has moved on. Try again.");
  if (b.status !== "draft") throw new Refused("This build is locked.");
  const gone = new Set(ops.flatMap((o) => (o.op === "remove" ? [o.id] : []))), list = new Map(now(b).filter((x) => !gone.has(x.id)).map((x) => [x.id, x])), touched = new Set<string>();
  const have = (id: string) => { const x = list.get(id); if (!x) throw new Refused("That brick is no longer there."); return x; };
  for (const o of ops) {
    if (o.op === "add") {
      const l = lot(o.lot_id), id = `b${uid().slice(0, 7)}`, x: Kept = { id, ldraw: l.ldraw_id, part: l.part_id, color: l.color_id, m: [...o.pos, ...(o.rot ?? [1, 0, 0, 0, 1, 0, 0, 0, 1])], submodel: o.submodel ?? "main", role: o.role ?? "shell", step: o.step ?? Math.max(1, ...[...list.values()].map((y) => y.step)), lot: o.lot_id };
      if (o.must_join && !force && !held(x, [...list.values()])) throw new Refused("Nothing there can hold it.");
      list.set(id, x); touched.add(id);
    } else if (o.op === "move") { const x = have(o.id); list.set(o.id, { ...x, m: [...(o.pos ?? x.m.slice(0, 3)), ...(o.rot ?? x.m.slice(3))] }); touched.add(o.id); }
    else if (o.op === "swap") { const x = have(o.id), l = lot(o.lot_id); list.set(o.id, { ...x, ldraw: l.ldraw_id, part: l.part_id, color: l.color_id, lot: o.lot_id }); if (l.ldraw_id !== x.ldraw) touched.add(o.id); }
    else if (o.op === "set") { const { op: _, id, ...rest } = o; list.set(id, { ...have(id), ...rest }); }
  }
  const all = [...list.values()];
  if (touched.size) roomy(all.filter((x) => touched.has(x.id)), all.filter((x) => !touched.has(x.id)));
  return commit(b, all, summary || "Changed");
}
function swaps(part: string, color: number): Lot[] {
  const mine = pack.lots.findIndex((l) => l[1] === part), key = mine < 0 ? null : JSON.stringify(pack.parts[pack.lots[mine][0]].shape.box), all = pack.lots.map((l, k) => [l, k] as const).filter(([l]) => l[1] !== part || l[2] !== color);
  const same = all.filter(([l]) => l[1] === part), like = all.filter(([l]) => l[1] !== part && JSON.stringify(pack.parts[l[0]].shape.box) === key).sort((a, z) => +(z[0][2] === color) - +(a[0][2] === color));
  return [...same, ...like].map(([, k]) => lot(k));
}

// ---------------------------------------------------------------- the base
const blank = (w: number, d: number): GroundMap => ({ w, d, cells: Array(w * d).fill(pack.ground.grass), smooth: Array(w * d).fill(0), props: [] });
function resize(g: GroundMap, w: number, d: number): GroundMap {
  const pickX = Array.from({ length: w }, (_, i) => Math.min(g.w - 1, Math.max(0, i + Math.floor((g.w - w) / 2)))), pickZ = Array.from({ length: d }, (_, i) => Math.min(g.d - 1, Math.max(0, i + Math.floor((g.d - d) / 2))));
  const cut = (a: number[]) => pickZ.flatMap((z) => pickX.map((x) => a[z * g.w + x])), half = (a: number) => Math.floor(a / 2) + mod(a, 2), sx = half(w - g.w), sz = half(d - g.d);
  return { w, d, cells: cut(g.cells), smooth: cut(g.smooth), props: g.props.map((p) => ({ ...p, x: p.x + sx, z: p.z + sz })).filter((p) => { const n = pack.ground.props[p.kind].size; return p.x >= 0 && p.z >= 0 && p.x <= w - n && p.z <= d - n; }) };
}
/** Covers equal cells with the biggest pieces that were made in that colour; -1 stays open. */
function cover(kind: Int32Array, w: number, d: number, sizes: Record<string, Size>, any = false): [string, number, number, number, number][] {
  const ways = Object.entries(sizes).flatMap(([p, [a, b]]) => (a === b ? [[p, a, b]] : [[p, a, b], [p, b, a]]) as [string, number, number][]).sort((x, y) => y[1] * y[2] - x[1] * x[2] || y[1] - x[1]);
  const left = kind.slice(), out: [string, number, number, number, number][] = [], made = Object.fromEntries(Object.keys(sizes).map((p) => [p, new Set(pack.ground.made[p])]));
  const fits = (x: number, z: number, a: number, b: number, k: number) => { if (x + a > w || z + b > d) return false; for (let j = z; j < z + b; j++) for (let i = x; i < x + a; i++) if (left[j * w + i] !== k) return false; return true; };
  for (let z = 0; z < d; z++) for (let x = 0; x < w; x++) {
    const k = left[z * w + x];
    if (k < 0) continue;
    const way = ways.find(([p, a, b]) => (made[p].has(k) || (any && a * b === 1)) && fits(x, z, a, b, k));
    if (!way) throw new Refused("There is no piece of that colour that fits.");
    for (let j = z; j < z + way[2]; j++) left.fill(-1, j * w + x, j * w + x + way[1]);
    out.push([way[0], x, z, way[1], way[2]]);
  }
  return out;
}
function lay(g: GroundMap, bricks: Kept[]): Ground {
  const { w, d } = g, kit = pack.ground, boxes = bricks.map((b) => [b, boxOf(b)] as const).filter((x): x is readonly [Kept, Box] => !!x[1]), y0 = floor(bricks);
  let y = y0, px = 10, pz = 10, mx = 0, mz = 0;
  const feet = new Map<string, number>(), stand: [string[], Box][] = [];
  if (boxes.length) {
    mx = (Math.min(...boxes.map(([, b]) => b[0][0])) + Math.max(...boxes.map(([, b]) => b[1][0]))) / 2;
    mz = (Math.min(...boxes.map(([, b]) => b[0][2])) + Math.max(...boxes.map(([, b]) => b[1][2]))) / 2;
    for (const [b, box] of boxes) {
      if (box[1][1] < y0 - 3) continue;
      const mine = new Set<string>();
      if (square(b.m) && Math.abs(b.m[7]) > 0.99) for (const h of pack.parts[b.ldraw].shape.holes) { if (Math.abs(h[4]) < 0.99) continue; const q = at(b.m, h); if (q[1] > y0 - 5) mine.add(`${Math.round(mod(q[0], 20) * 10) / 10 % 20},${Math.round(mod(q[2], 20) * 10) / 10 % 20}`); }
      for (const f of mine) feet.set(f, (feet.get(f) ?? 0) + 1);
      stand.push([[...mine], box]);
    }
    const best = [...feet].sort((a, b) => b[1] - a[1])[0];
    if (best) [px, pz] = best[0].split(",").map(Number);
  }
  const x0 = px + 20 * Math.round((mx - px - 10 * (w - 1)) / 20), z0 = pz + 20 * Math.round((mz - pz - 10 * (d - 1)) / 20), smooth = g.smooth.map(Boolean), under = new Set<number>();
  for (const [mine, [lo, hi]] of stand) {
    if (mine.length === 1 && mine[0] === `${px},${pz}`) continue;
    const c = (v: number, o: number, top: number) => Math.min(top, Math.max(0, Math.floor((v - o + 10) / 20)));
    for (let z = c(lo[2] + 1, z0, d); z < c(hi[2] + 19, z0, d); z++) for (let x = c(lo[0] + 1, x0, w); x < c(hi[0] + 19, x0, w); x++) under.add((d - 1 - z) * w + x);
  }
  if (feet.size) for (const k of under) smooth[k] = true; else if ([...under].some((k) => !smooth[k])) y += 4;      // wheels run over the tops of the studs
  const near = (x: number, z: number, n: number) => [x0 + 20 * x + 10 * (n - 1), z0 + 20 * (d - 1 - z) - 10 * (n - 1)], taken = new Set<number>(), props: [Prop, string, number, number][] = [];
  for (const q of g.props) {
    const { size: n, part } = kit.props[q.kind], [cx, cz] = near(q.x, q.z, n), b = pack.parts[part].shape.box!, r = (b[1][0] - b[0][0]) / 2 - 3, mine: number[] = [];
    for (let z = q.z; z < q.z + n; z++) for (let x = q.x; x < q.x + n; x++) mine.push(z * w + x);
    if (q.x < 0 || q.z < 0 || q.x + n > w || q.z + n > d || mine.some((k) => taken.has(k)) || boxes.some(([, o]) => o[1][1] > y0 - 170 && o[0][0] < cx + r && o[1][0] > cx - r && o[0][2] < cz + r && o[1][2] > cz - r)) continue;
    for (const k of mine) { taken.add(k); smooth[k] = false; }
    props.push([q, part, cx, cz]);
  }
  const out: (Brick & { layer: "top" | "carrier" | "prop" })[] = [];
  const put = (part: string, color: number, x: number, h: number, z: number, turned: boolean, layer: "top" | "carrier" | "prop") => out.push({ id: `g${out.length}`, part, ldraw: part, color, m: [x, h, z, ...(turned ? [0, 0, 1, 0, 1, 0, -1, 0, 0] : [1, 0, 0, 0, 1, 0, 0, 0, 1])], submodel: "Ground", role: "detail", step: 1, lot: null, set: null, bin: null, stress: 0, flag: "ok", seed: seed(`${part}${Math.round(x)}${Math.round(z)}`), name: pack.parts[part].name, layer });
  const spread = (list: ReturnType<typeof cover>, sizes: Record<string, Size>, color: (x: number, z: number) => number) => { for (const [p, x, z, a, b] of list) put(p, color(x, z), x0 + 20 * x + 10 * (a - 1), y, z0 + 20 * (d - 1 - z) - 10 * (b - 1), sizes[p][0] !== a || sizes[p][1] !== b, "top"); };
  const tiled = new Set(kit.made["3070b"]), ink = (x: number, z: number) => g.cells[z * w + x], plain = Int32Array.from(g.cells, (c, k) => (!smooth[k] || !tiled.has(c) ? c : -1)), sleek = Int32Array.from(g.cells, (c, k) => (smooth[k] && tiled.has(c) ? c : -1));
  spread(cover(plain, w, d, kit.plates), kit.plates, ink);
  spread(cover(sleek, w, d, kit.tiles), kit.tiles, ink);
  // The carrier's joints fall between the top layer's, so one ties the other together.
  for (const [p, X, Z, a, b] of cover(new Int32Array(w * d).fill(kit.carrier), w, d, kit.plates)) { const x = w - X - a, z = d - Z - b; put(p, kit.carrier, x0 + 20 * x + 10 * (a - 1), y + 8, z0 + 20 * (d - 1 - z) - 10 * (b - 1), kit.plates[p][0] !== a || kit.plates[p][1] !== b, "carrier"); }
  for (const [q, part, cx, cz] of props) { const t = kit.tints[q.kind]; put(part, q.color ?? t[seed(`${q.x},${q.z}`) % t.length], cx, y - pack.parts[part].shape.box![1][1], cz, seed(`${q.z},${q.x}`) % 2 === 1, "prop"); }
  const parts: GroundPart[] = [...count(out.map((b) => `${b.part}/${b.color}`))].sort((a, b) => b[1] - a[1]).map(([k, need]) => { const [part, c] = k.split("/"); return { part, color: +c, name: pack.parts[part].name, need, own: need }; });
  return { ground: g, bricks: out, parts, need: out.length, own: out.length, at: [x0, y, z0] };
}
const oklab = ([r, g, b]: number[]) => {
  const l = Math.cbrt(.4122214708 * r + .5363325363 * g + .0514459929 * b), m = Math.cbrt(.2119034982 * r + .6806995451 * g + .1073969566 * b), s = Math.cbrt(.0883024619 * r + .2817188376 * g + .6299787005 * b);
  return [.2104542553 * l + .793617785 * m - .0040720468 * s, 1.9779984951 * l - 2.428592205 * m + .4505937099 * s, .0259040371 * l + .7827717662 * m - .8086757660 * s];
};
const winner = (list: number[]) => [...count(list)].reduce((a, b) => (b[1] > a[1] ? b : a))[0];
/** Somebody's picture as plates: cropped to the base, few colours, clean edges and no lone specks. */
async function picture(blob: Blob, w: number, d: number, tones: number, smooth: boolean): Promise<GroundMap> {
  const img = await createImageBitmap(blob).catch(() => { throw new Refused("That file is not a picture this can read."); }), fine = 5, W = w * fine, D = d * fine, c = new OffscreenCanvas(W, D), x = c.getContext("2d", { willReadFrequently: true })!, k = Math.max(W / img.width, D / img.height);
  x.imageSmoothingQuality = "high";
  x.drawImage(img, (W - img.width * k) / 2, (D - img.height * k) / 2, img.width * k, img.height * k);
  img.close();
  const raw = x.getImageData(0, 0, W, D).data, inks = pack.ground.colors, look = new Map(pack.colors.rebrickable.map((l) => [l.id, l])), ink = inks.map((i) => oklab(look.get(i)!.linear)), line = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4), n = W * D, far = new Float32Array(n * inks.length), seen: number[] = [];
  for (let p = 0; p < n; p++) {
    if (raw[p * 4 + 3] < 128) continue;
    seen.push(p);
    const a = oklab([0, 1, 2].map((i) => line(raw[p * 4 + i] / 255)));
    ink.forEach((o, i) => { far[p * inks.length + i] = (a[0] - o[0]) ** 2 + (a[1] - o[1]) ** 2 + (a[2] - o[2]) ** 2; });
  }
  // the few colours that together come closest to the picture, picked one by one
  const best = new Float32Array(n).fill(Infinity), chosen: number[] = [];
  let sum = Infinity;
  while (seen.length && chosen.length < Math.min(tones, inks.length)) {
    const gain = inks.map((_, i) => seen.reduce((s, p) => s + Math.min(best[p], far[p * inks.length + i]), 0)), i = gain.indexOf(Math.min(...gain));
    if (chosen.includes(i) || sum - gain[i] < 0.0002 * seen.length) break;
    chosen.push(i); sum = gain[i];
    for (const p of seen) best[p] = Math.min(best[p], far[p * inks.length + i]);
  }
  const vis = new Set(seen), dot = (p: number) => (vis.has(p) ? inks[chosen.reduce((a, i) => (far[p * inks.length + i] < far[p * inks.length + a] ? i : a), chosen[0])] : pack.ground.grass);
  const cells = Array.from({ length: w * d }, (_, q) => winner(Array.from({ length: fine * fine }, (_, j) => dot((Math.floor(q / w) * fine + Math.floor(j / fine)) * W + (q % w) * fine + (j % fine)))));
  const clean = cells.map((v, q) => {
    const cx = q % w, cz = Math.floor(q / w), round: number[] = [];
    for (let i = -1; i < 2; i++) for (let j = -1; j < 2; j++) if (i || j) round.push(cells[Math.min(d - 1, Math.max(0, cz + i)) * w + Math.min(w - 1, Math.max(0, cx + j))]);
    return round.includes(v) || round.every((o) => o === round[0]) ? v : winner(round);          // an eye or a star in an even field is meant to be there
  });
  return { w, d, cells: clean, smooth: Array(w * d).fill(+smooth), props: [] };
}
async function reground(b: Build, ground: GroundMap | null): Promise<Ground> { await save({ ...b, ground }); return ground ? lay(ground, now(b)) : { ground: null }; }

// ---------------------------------------------------------------- the front desk
export const travelModels = async () => { await ready(); return pack.models.map((m) => ({ id: m.id, title: m.title, shelf: m.shelf, pieces: m.bricks.length, by: m.by })); };
export async function travelTunes() { await ready(); return pack.tunes; }
// ---------------------------------------------------------------- putting it together, and Jeebes
/** The order a build goes together in: step by step as its maker drew it, and from the table up; a few bricks at a time. */
function spurtsOf(bricks: Kept[]) {
  const line = [...bricks].sort((a, b) => a.step - b.step || b.m[1] - a.m[1] || a.m[0] + a.m[2] - b.m[0] - b.m[2]), out: Kept[][] = [];
  for (const b of line) { const last = out[out.length - 1]; if (last && last.length < 5 && last[0].step === b.step && last[0].submodel === b.submodel) last.push(b); else out.push([b]); }
  return out;
}
/** The order for somebody who builds it alone, and which bricks click onto which: a stud of one in a hole of the other. */
function byHand(b: Build) {
  const line = spurtsOf(now(b)).flat(), holes = new Map<string, string[]>(), mates: Record<string, string[]> = Object.fromEntries(line.map((x) => [x.id, []]));
  const ends = (x: Kept, kind: "studs" | "holes") => (pack.parts[x.ldraw]?.shape?.[kind] ?? []).map(([a, c, d]) => { const m = x.m; return [m[0] + m[3] * a + m[4] * c + m[5] * d, m[1] + m[6] * a + m[7] * c + m[8] * d, m[2] + m[9] * a + m[10] * c + m[11] * d].map((n) => Math.round(n / 2)).join(); });
  for (const x of line) for (const k of ends(x, "holes")) (holes.get(k) ?? holes.set(k, []).get(k)!).push(x.id);
  for (const x of line) for (const k of new Set(ends(x, "studs"))) for (const o of holes.get(k) ?? []) if (o !== x.id && !mates[x.id].includes(o)) { mates[x.id].push(o); mates[o].push(x.id); }
  return { rev: b.head, order: line.map((x) => x.id), mates };
}
async function assembled(b: Build, start: boolean, fresh: boolean, landed: number | null) {
  const plan = spurtsOf(now(b));
  if (!plan.length) throw new Refused("There are no bricks to assemble yet.");
  let at = b.run?.rev === b.head && !(start && (fresh || b.run.at >= plan.length)) ? b.run.at : 0;
  if (landed === at && at < plan.length) at++;
  await save({ ...b, run: { rev: b.head, at } });
  if (start) return { run: b.head, state: "running", at, of: plan.length, all: now(b).length, down: plan.slice(0, at).flat().map((x) => x.id), goal: "" };
  return at >= plan.length ? { done: true, at, of: plan.length } : { done: false, at, of: plan.length, step: plan[at][0].step, section: plan[at][0].submodel, ids: plan[at].map((x) => x.id) };
}
/** One of the lines he recorded for the road; none he said lately. */
function line(act: string, before: string[]) {
  const all = pack.lines?.[act] ?? pack.lines?.mutter ?? [], fresh = all.filter((l) => !before.includes(l.text)), from = fresh.length ? fresh : all, l = from[Math.floor(Math.random() * from.length)];
  return l ? { text: l.text, sound: l.file ? `pack/jeebes/${l.file}` : null } : { text: "" };
}
function toy(wish: string) {
  const want = (wish.toLowerCase().match(/[a-z0-9]+/g) ?? []).filter((w) => !/^(an?|the|me|us|my|please|of|for|with|and|little|small|tiny|lego|some|own|cool|nice)$/.test(w));
  const fit = pack.models.filter((m) => m.bricks.length >= 12 && m.bricks.length < 200 && (!wish || want.length && want.every((w) => `${m.title} ${m.shelf}`.toLowerCase().includes(w.replace(/s$/, ""))))), m = fit[Math.floor(Math.random() * fit.length)];
  if (!m) throw new Refused("He does not know that one on the road.");
  const row = m.bricks.map((_, k) => k).sort((a, b) => m.bricks[b][3][1] - m.bricks[a][3][1]), at = new Map(row.map((k, n) => [k, String(n)]));
  return { title: m.title, bricks: row.map((k) => ({ ldraw: m.bricks[k][0], color: m.bricks[k][2], m: m.bricks[k][3] })), joints: m.joints.map((j) => ({ ...j, bricks: j.bricks.map((k) => at.get(k)!) })) };
}

/** Maps full of things. They only name what stands on them, so the phone's small drawer is big enough. */
const DRAWER = "brickforge-cities";
function cities(method: string, id: string, body: any) {
  const all = JSON.parse(localStorage.getItem(DRAWER) ?? "[]") as (City & { updated: string })[], c = all.find((x) => x.id === id);
  const keep = (list: typeof all) => { try { localStorage.setItem(DRAWER, JSON.stringify(list)); } catch { throw new Refused("This device is full. Delete a city to make room."); } };
  if (!id && method === "GET") return all.map((x) => ({ id: x.id, name: x.name, things: x.things.length, updated: x.updated })).sort((a, b) => b.updated.localeCompare(a.updated));
  const updated = new Date().toISOString();
  if (!id && method === "POST") { const made = { id: uid(), name: String(body.name).trim().slice(0, 80) || "My city", rev: 1, size: 256, things: [], roads: [], updated }; keep([...all, made]); return made; }
  if (!c) throw new Refused("No such city.");
  if (method === "PUT") { const next = { ...c, name: body.name, size: body.size, things: body.things, roads: body.roads, rev: c.rev + 1, updated }; keep(all.map((x) => (x.id === id ? next : x))); return next; }
  if (method === "DELETE") { keep(all.filter((x) => x.id !== id)); return { ok: true }; }
  return c;
}

export async function answer(url: string, method: string, body: any): Promise<unknown> {
  await ready();
  const { pathname, searchParams: q } = new URL(url, "http://studio"), [, , head, id = "", what, deed] = pathname.split("/").map(decodeURIComponent), key = `${method} ${head}`;
  if (key === "GET colors") return pack.colors;
  if (key === "GET sets") return [];
  if (key === "GET vault") {
    if (id === "filters") return { bins: [], categories: kindsOf().map((name, k) => ({ id: k, name, n: pack.lots.filter(([, p]) => (pack.titles[p]?.[1] ?? "Other") === name).length })), colors: [...count(pack.lots.map((l) => l[2]))].sort((a, b) => b[1] - a[1]).map(([c, n]) => ({ id: c, n })) };
    return id === "swaps" ? swaps(q.get("part_id") ?? "", +(q.get("color_id") ?? 0)) : lots(q);
  }
  if (key === "GET assets") { const s = pack.parts[what]?.shape; if (!s) throw new Refused("no shape data"); return s; }
  if (key === "POST assets") return { failed: {} };
  if (key === "GET chat") return { messages: [], busy: false, steps: [] };
  if (key === "GET ground") { const { colors, props, low, high } = pack.ground; return { colors, props, low, high }; }
  if (key === "GET objects") {
    const kept = [...saved.values()].sort((a, b) => b.at - a.at), shelves = [...new Set(pack.models.map((m) => m.shelf))];
    return { sets: [...(kept.length ? [{ set_num: "saved", name: "Saved from the big list", img: null, pieces: 0, plans: [], models: kept.map((k) => ({ id: k.id, title: k.model.title, pieces: k.model.bricks.length, img: k.img ?? undefined })) }] : []), ...shelves.map((s) => ({ set_num: s, name: s, img: null, pieces: 0, plans: [], models: pack.models.filter((m) => m.shelf === s).map((m) => ({ id: m.id, title: m.title, pieces: m.bricks.length, img: pack.thumbs ? `pack/thumbs/${m.id}.webp` : undefined })) }))],
      builds: [...builds.values()].filter((b) => now(b).length).map((b) => ({ project_id: b.id, name: b.name, pieces: now(b).length, head_rev: b.head })) } satisfies ObjectList;
  }
  if (key === "POST objects") {
    for (const i of body.items as Item[]) await know(i.id); const all = (body.items as Item[]).map(thing); return { title: all[0].title, bricks: all.flatMap((t) => t.bricks.map(({ ldraw, color, m }) => ({ ldraw, color, m }))) }; }
  if (key === "GET jeebes" && id === "whim") return { title: "", steps: [] };
  if (key === "GET jeebes") return id === "own" ? toy(q.get("wish") ?? "") : JSON.parse(localStorage.getItem("brickforge-wardrobe") ?? "{}");
  if (key === "PUT jeebes") { localStorage.setItem("brickforge-wardrobe", JSON.stringify(body)); return body; }
  if (key === "POST jeebes") return line(body.act, body.before);
  if (head === "cities") return cities(method, id, body);
  if (head !== "projects") throw new Refused("That needs the studio at home.");
  if (!id) {
    if (method === "GET") return [...builds.values()].sort((a, b) => b.at - a.at).map((b) => ({ project_id: b.id, name: b.name, status: b.status, primary_set: null, pieces: now(b).length, physics_ok: 1, head_rev: b.head, revisions: Object.keys(b.revs).length }));
    await know(body.model_file);
    const model = body.model_file ? byId.get(body.model_file) : null, names = new Set([...builds.values()].map((b) => b.name)), want = (body.name || model?.title || "My build").slice(0, 60);
    let name = want;
    for (let k = 2; names.has(name); k++) name = `${want} ${k}`;
    const b = fresh(name);
    await save(b);
    const r = model ? await drop(b, [{ kind: "official", id: model.id }], [0, 0, 0], null) : { rev_id: b.head };
    return { project_id: b.id, rev_id: r.rev_id, pending_statics: false };
  }
  const b = build(id);
  switch (`${method} ${what ?? ""}`) {
    case "GET ": return scene(b);
    case "DELETE ": await run("readwrite", (s) => s.delete(id)); builds.delete(id); return { ok: true };
    case "POST status": await save({ ...b, status: body.status }); return {};
    case "POST patch": return patch(b, body.base_rev, body.ops, body.summary, body.force);
    case "POST drop": for (const i of body.items as Item[]) await know(i.id); return drop(b, body.items, body.pos, body.rot, body.gap);
    case "POST go": if (!b.revs[body.rev_id]) throw new Refused("That version is gone."); await save({ ...b, head: body.rev_id }); return { rev_id: body.rev_id, pending_statics: false };
    case "GET assembly": if (deed === "order") return byHand(b); return b.run ? { rev: b.run.rev, state: "running", at: b.run.at, of: spurtsOf(now(b)).length } : null;
    case "POST assembly": return assembled(b, deed !== "next", !!body.fresh, body.landed ?? null);
    case "GET motion": return { joints: motion(b), clip: b.clip ?? { seconds: 6, orbit: 0, tracks: [] } };
    case "PUT motion": await save({ ...b, clip: body }); return { ok: true };
    case "GET ground": return b.ground ? lay(b.ground, now(b)) : { ground: null };
    case "PUT ground": return reground(b, body);
    case "DELETE ground": return reground(b, null);
    case "POST ground": {
      const size = (k: string) => Math.min(pack.ground.high, Math.max(pack.ground.low, +(q.get(k) ?? 32))), w = size("w"), d = size("d");
      if (deed === "size") return reground(b, b.ground ? resize(b.ground, w, d) : blank(w, d));
      if (deed === "picture") return reground(b, await picture(body, w, d, +(q.get("tones") ?? 8), q.get("smooth") === "true"));
    }
  }
  throw new Refused("That needs the studio at home.");
}
