// The table seen from above: where Jeebes may be, and how he gets from one place to another without walking through the build.
import * as THREE from "three";
import { LDU } from "../viewport/parts";

/** A place on the table, in the live view's own centimetres. */
export interface Spot { x: number; z: number }
export type Kind = "box" | "round" | "free";
export interface Area { id: number; kind: Kind; edge: Spot[] }
/** One stud, for whoever draws along the studs. */
export const STUD = 20 * LDU;
const KEY = "brickforge-jeebes-map", KEPT = 40;

/** The areas of one build. Every build has its own; the forty last drawn ones are remembered. */
export function areasOf(pid: string): Area[] { try { return (JSON.parse(localStorage.getItem(KEY) ?? "{}") as Record<string, Area[]>)[pid] ?? []; } catch { return []; } }
export function keepAreas(pid: string, areas: Area[]) {
  let all: Record<string, Area[]> = {}; try { all = JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { /* a new book */ }
  delete all[pid]; if (areas.length) all[pid] = areas;
  localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-KEPT))));
}
export const snapped = (p: Spot): Spot => ({ x: Math.round(p.x / STUD) * STUD, z: Math.round(p.z / STUD) * STUD });
/** The outline of what was drawn, from the first touch to the last. */
export function outline(kind: Kind, trail: Spot[]): Spot[] {
  const a = trail[0], b = trail[trail.length - 1];
  if (kind === "box") return [a, { x: b.x, z: a.z }, b, { x: a.x, z: b.z }];
  if (kind === "round") { const r = Math.hypot(b.x - a.x, b.z - a.z); return Array.from({ length: 32 }, (_, k) => ({ x: a.x + Math.cos((k * Math.PI) / 16) * r, z: a.z + Math.sin((k * Math.PI) / 16) * r })); }
  return trail;
}
export const within = (edge: Spot[], p: Spot) => { let odd = false; for (let i = 0, j = edge.length - 1; i < edge.length; j = i++) { const a = edge[i], b = edge[j]; if (a.z > p.z !== b.z > p.z && p.x < ((b.x - a.x) * (p.z - a.z)) / (b.z - a.z) + a.x) odd = !odd; } return odd; };
export const sizeOf = (edge: Spot[]) => Math.abs(edge.reduce((n, a, k) => { const b = edge[(k + 1) % edge.length]; return n + a.x * b.z - b.x * a.z; }, 0)) / 2;
export const away = (a: Spot, b: Spot) => Math.hypot(a.x - b.x, a.z - b.z);

/** The build's footprint with room around it for somebody `wide` across. */
export function footprint(box: THREE.Box3, wide: number) { return box.isEmpty() ? null : { l: box.min.x - wide, r: box.max.x + wide, t: box.min.z - wide, b: box.max.z + wide }; }
type Foot = ReturnType<typeof footprint>;
export const under = (f: Foot, p: Spot) => !!f && p.x > f.l && p.x < f.r && p.z > f.t && p.z < f.b;
/** The nearest place beside the build for somebody who would stand in it. */
export function beside(f: Foot, p: Spot): Spot {
  if (!f || !under(f, p)) return p;
  const ways: [number, Spot][] = [[p.x - f.l, { x: f.l, z: p.z }], [f.r - p.x, { x: f.r, z: p.z }], [p.z - f.t, { x: p.x, z: f.t }], [f.b - p.z, { x: p.x, z: f.b }]];
  return ways.sort((a, b) => a[0] - b[0])[0][1];
}
/** Somewhere in this area that is not in the build. Null when the build covers all of it. */
export function somewhere(edge: Spot[], f: Foot): Spot | null {
  const xs = edge.map((p) => p.x), zs = edge.map((p) => p.z), lo = { x: Math.min(...xs), z: Math.min(...zs) }, hi = { x: Math.max(...xs), z: Math.max(...zs) };
  for (let k = 0; k < 200; k++) { const p = { x: lo.x + Math.random() * (hi.x - lo.x), z: lo.z + Math.random() * (hi.z - lo.z) }; if (within(edge, p) && !under(f, p)) return p; }
  return null;
}
/** Whether the straight way from a to b goes through the build. */
function blocked(f: Foot, a: Spot, b: Spot) {
  if (!f) return false;
  let from = 0, to = 1;
  for (const [p, d, lo, hi] of [[a.x, b.x - a.x, f.l, f.r], [a.z, b.z - a.z, f.t, f.b]]) {
    if (Math.abs(d) < 1e-9) { if (p <= lo + 1e-6 || p >= hi - 1e-6) return false; continue; }
    const s = (lo - p) / d, e = (hi - p) / d; from = Math.max(from, Math.min(s, e)); to = Math.min(to, Math.max(s, e));
  }
  return to - from > 1e-6;
}
/** The way over the table from a to b, round the corners of the build where it has to be. */
export function way(f: Foot, a: Spot, b: Spot): Spot[] {
  if (!f || !blocked(f, a, b)) return [a, b];
  const c: Spot[] = [{ x: f.l, z: f.t }, { x: f.r, z: f.t }, { x: f.r, z: f.b }, { x: f.l, z: f.b }], tries: Spot[][] = [];
  for (let k = 0; k < 4; k++) for (const turn of [1, -1]) { const one = c[k], two = c[(k + turn + 4) % 4]; tries.push([a, one, b], [a, one, two, b]); }
  const long = (p: Spot[]) => p.slice(1).reduce((n, q, k) => n + away(p[k], q), 0);
  return tries.filter((p) => p.slice(1).every((q, k) => !blocked(f, p[k], q))).sort((p, q) => long(p) - long(q))[0] ?? [a, b];
}
/** Where a pointer on the picture points at the table. Towards the horizon it stays within `most` of the middle. */
export function onFloor(at: { x: number; y: number }, lens: { camera: THREE.Camera; el: HTMLElement }, y: number, mid: Spot, most: number): Spot {
  const ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((at.x / lens.el.clientWidth) * 2 - 1, 1 - (at.y / lens.el.clientHeight) * 2), lens.camera);
  const { origin: o, direction: d } = ray.ray, t = d.y < -1e-4 ? (y - o.y) / d.y : Infinity, far = Math.hypot(o.x - mid.x, o.z - mid.z) + most, flat = Math.hypot(d.x, d.z);
  const go = t > 0 && t * flat < far ? t : far / Math.max(flat, 1e-6), p = { x: o.x + d.x * go, z: o.z + d.z * go }, r = away(p, mid);
  return r > most ? { x: mid.x + ((p.x - mid.x) * most) / r, z: mid.z + ((p.z - mid.z) * most) / r } : p;
}
