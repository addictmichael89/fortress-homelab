import type { Book, BookSet, CatSet, ChatLine, ChatStep, City, CityRow, CityThing, Clip, Ghost, Ground, GroundKit, GroundMap, Idea, Item, Joint, Kit, Look, Lot, ObjectList, Op, OwnedSet, ProjectRow, Reach, Scene, Spot } from "./types";

import type { Whim } from "../jeebes/life";
import { answer } from "./travel";
import { TRAVEL } from "./where";

export class ApiError extends Error {
  constructor(message: string, readonly status = 0) {
    super(message);
  }
}

async function call<T>(url: string, method = "GET", body?: unknown, signal?: AbortSignal): Promise<T> {
  if (TRAVEL) return (await answer(url, method, body)) as T;
  const r = await fetch(url, { method, signal, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const out = await r.json().catch((e) => { if (signal?.aborted) throw e; return null; });
  if (!r.ok) throw new ApiError(out?.error ?? (typeof out?.detail === "string" ? out.detail : `The studio service answered ${r.status}.`), r.status);
  return out as T;
}
const qs = (o: Record<string, string | number | null | undefined>) =>
  new URLSearchParams(Object.entries(o).filter(([, v]) => v !== "" && v != null).map(([k, v]) => [k, String(v)])).toString();

type Saved = { rev_id: string; pending_statics: boolean };
export interface Shape { box: [number[], number[]] | null; studs: number[][]; holes: number[][] }
export interface Filters { bins: string[]; categories: { id: number; name: string; n: number }[]; colors: { id: number; n: number }[] }

export interface Assembly { run: string; state: string; at: number; of: number; all: number; down: string[]; goal: string; rev?: string }
export interface Spurt { done: boolean; at: number; of: number; step?: number; section?: string; ids?: string[] }

export const api = {
  assembly: (id: string) => call<Assembly | null>(`/api/projects/${id}/assembly`),
  assemble: (id: string, fresh: boolean) => call<Assembly>(`/api/projects/${id}/assembly`, "POST", { fresh }),
  buildOrder: (id: string) => call<{ rev: string; order: string[]; mates: Record<string, string[]> }>(`/api/projects/${id}/assembly/order`),
  spurt: (id: string, landed: number | null) => call<Spurt>(`/api/projects/${id}/assembly/next`, "POST", { landed }, AbortSignal.timeout(20000)),
  colors: () => call<{ rebrickable: Look[]; ldraw: Record<string, Look> }>("/api/colors"),
  health: () => call<{ renderer: object | null; free: number }>("/api/health"),
  sets: () => call<OwnedSet[]>("/api/sets"),
  kits: (q: string, theme: string, offset: number) => call<{ total: number; themes: [string, number][]; rows: Kit[] }>(`/api/kits?${qs({ q, theme, offset })}`),
  kitBricks: (id: string) => call<{ bricks: Ghost[] }>(`/api/kits/${id.slice(4)}/bricks`),
  searchSets: (q: string) => call<CatSet[]>(`/api/sets/search?${qs({ q })}`),
  ingest: (set_num: string, mine = true) => call<{ set_num: string; name: string }>("/api/sets/ingest", "POST", { set_num, mine }),
  mine: (n: string, mine: boolean) => call(`/api/sets/${encodeURIComponent(n)}/mine?${qs({ mine: String(mine) })}`, "POST"),
  dropSet: (n: string) => call(`/api/sets/${encodeURIComponent(n)}`, "DELETE"),
  leftovers: (o: { q?: string; bin_label?: string; category?: string; color_id?: string; project?: string; offset?: number }) =>
    call<{ total_lots: number; pieces: number; rows: Lot[] }>(`/api/vault/leftovers?${qs(o)}`),
  filters: () => call<Filters>("/api/vault/filters"),
  ideas: (prompt: string, anchor_set: string | null) => call<Idea[]>("/api/vault/recommend", "POST", { prompt, anchor_set }),
  swaps: (part_id: string, color_id: number, anchor: string | null) => call<Lot[]>(`/api/vault/swaps?${qs({ part_id, color_id, anchor })}`),
  shape: (p: string) => call<Shape>(`/api/assets/shape/${p}`),
  bake: (parts: string[]) => call<{ failed: Record<string, string> }>("/api/assets/bake", "POST", { parts }),
  projects: () => call<ProjectRow[]>("/api/projects"),
  models: (n: string) => call<{ file: string; title: string; author: string }[]>(`/api/models/${encodeURIComponent(n)}`),
  open: async (f: File) => {
    const r = await fetch("/api/open", { method: "POST", body: f }), d = await r.json().catch(() => null);
    if (!r.ok) throw new Error(d?.detail ?? "That file did not open.");
    return (d as { ldraw: string }).ldraw;
  },
  create: (o: { name?: string; primary_set?: string | null; official?: boolean; model_file?: string; ldraw?: string; plan?: string; kit?: number }) =>
    call<Saved & { project_id: string; skipped?: Record<string, number> }>("/api/projects", "POST", o),
  scene: (id: string) => call<Scene>(`/api/projects/${id}`),
  remove: (id: string) => call(`/api/projects/${id}`, "DELETE"),
  status: (id: string, status: string) => call(`/api/projects/${id}/status`, "POST", { status }),
  patch: (id: string, base_rev: string, ops: Op[], summary = "", force = false) => call<Saved>(`/api/projects/${id}/patch`, "POST", { base_rev, ops, summary, force }),
  objects: () => call<ObjectList>("/api/objects"),
  objectShape: (items: Item[], project?: string) => call<{ title: string; bricks: Ghost[] }>("/api/objects/preview", "POST", { items, project }),
  drop: (id: string, base_rev: string, items: Item[], pos: number[], rot: number[], gap = 0) => call<Saved & { ids: string[]; title: string; missed: string[] }>(`/api/projects/${id}/drop`, "POST", { base_rev, items, pos, rot, gap }),
  go: (id: string, rev_id: string) => call<Saved>(`/api/projects/${id}/go`, "POST", { rev_id }),
  jeebes: () => call<Record<string, string | number>>("/api/jeebes"),
  dress: (look: object) => call("/api/jeebes", "PUT", look),
  /** What he would wear to look like the person on this photo. */
  jeebesLike: async (photo: string) => {
    const r = await fetch("/api/jeebes/like", { method: "POST", body: await (await fetch(photo)).blob() }), out = await r.json().catch(() => null);
    if (!r.ok) throw new ApiError(out?.error ?? out?.detail ?? `The studio service answered ${r.status}.`);
    return out as object;
  },
  jeebesLine: (body: { act: string; heard?: string; pid: string | null; note?: string; down?: number; all?: number; before: string[] }) => call<{ text: string; sound?: string | null }>("/api/jeebes/line", "POST", body),
  jeebesToy: (wish: string) => call<{ title: string; bricks: Ghost[]; joints: Joint[]; thought?: string; drawing?: string; again?: boolean }>(`/api/jeebes/own?${qs({ wish })}`),
  jeebesWhim: () => call<Whim>("/api/jeebes/whim"),
  chat: () => call<{ messages: ChatLine[]; busy: boolean; steps: ChatStep[] }>("/api/chat"),
  say: (body: { text: string; client: string; pid: string | null; selected: string[]; reach: Reach; ask_first: boolean; picture?: string }) => call<ChatLine>("/api/chat", "POST", body),
  stopChat: () => call("/api/chat/stop", "POST"),
  clearChat: () => call("/api/chat", "DELETE"),
  bucket: () => call<{ night: string; theme: string; kinds: number; pieces: number }[]>("/api/bucket"),
  apply: (id: string, job: string) => call<Saved>(`/api/projects/${id}/proposals/${job}/apply`, "POST"),
  look: (n: string) => call<{ set_num: string; box: boolean; books: Book[] }>(`/api/books/${encodeURIComponent(n)}/look`),
  openBook: (n: string, book: string) => call<Book>(`/api/books/${encodeURIComponent(n)}/${encodeURIComponent(book)}`, "POST"),
  books: () => call<BookSet[]>("/api/books"),
  fetchBooks: (n: string) => call<Book[]>(`/api/books/${encodeURIComponent(n)}`, "POST"),
  motion: (id: string) => call<{ joints: Joint[]; clip: Clip }>(`/api/projects/${id}/motion`),
  saveMotion: (id: string, clip: Clip) => call(`/api/projects/${id}/motion`, "PUT", clip),
  groundKit: () => call<GroundKit>("/api/ground"),
  ground: (id: string) => call<Ground>(`/api/projects/${id}/ground`),
  saveGround: (id: string, g: GroundMap) => call<Ground>(`/api/projects/${id}/ground`, "PUT", g),
  dropGround: (id: string) => call<Ground>(`/api/projects/${id}/ground`, "DELETE"),
  sizeGround: (id: string, w: number, d: number) => call<Ground>(`/api/projects/${id}/ground/size?${qs({ w, d })}`, "POST"),
  drawGround: (id: string, wish: string, w: number, d: number) => call<Ground & { lines: string }>(`/api/projects/${id}/ground/draw`, "POST", { wish, w, d }),
  async pictureGround(id: string, file: Blob, w: number, d: number, tones: number, smooth: boolean): Promise<Ground> {
    const url = `/api/projects/${id}/ground/picture?${qs({ w, d, tones, smooth: String(smooth) })}`;
    if (TRAVEL) return (await answer(url, "POST", file)) as Ground;
    const r = await fetch(url, { method: "POST", body: file }), out = await r.json().catch(() => null);
    if (!r.ok) throw new ApiError(out?.error ?? `The studio service answered ${r.status}.`);
    return out;
  },
  home: (id: string) => call<{ photo: number | null; spot: Spot | null }>(`/api/projects/${id}/home`),
  keepHome: async (id: string, photo: Blob) => { const r = await fetch(`/api/projects/${id}/home`, { method: "PUT", body: photo }), j = await r.json().catch(() => ({})); if (!r.ok) throw new Error(j.detail ?? j.error ?? "That picture did not come through."); return j as { photo: number; spot: Spot | null }; },
  homeFilm: (id: string) => call<{ job: string }>(`/api/projects/${id}/homefilm`, "POST"),
  reel: async (id: string, job: string, piece: Blob) => { const r = await fetch(`/api/projects/${id}/homefilm/${job}/reel`, { method: "POST", body: piece }); if (!r.ok) throw new Error("The film did not reach the studio."); },
  cutFilm: (id: string, job: string, body: object) => call(`/api/projects/${id}/homefilm/${job}`, "POST", body),
  dropFilm: (id: string, job: string) => call(`/api/projects/${id}/homefilm/${job}`, "DELETE"),
  film: (id: string, body: object) => call<{ job: string; frames: number }>(`/api/projects/${id}/film`, "POST", body),
  raytrace: (id: string, body: object) => call<{ job: string }>(`/api/projects/${id}/raytrace`, "POST", body),
  cities: () => call<CityRow[]>("/api/cities"),
  createCity: (name: string) => call<City>("/api/cities", "POST", { name }),
  city: (id: string) => call<City>(`/api/cities/${encodeURIComponent(id)}`),
  saveCity: (id: string, body: { rev: number; name: string; size: number; things: CityThing[]; roads: [number, number][] }) =>
    call<City>(`/api/cities/${encodeURIComponent(id)}`, "PUT", body),
  deleteCity: (id: string) => call(`/api/cities/${encodeURIComponent(id)}`, "DELETE"),
};
