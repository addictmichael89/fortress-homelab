// Jeebes is the builder: he fetches the pieces himself, puts them on, and then drives what he built.
import * as THREE from "three";
import { create } from "zustand";
import { api } from "../lib/api";
import { play } from "../lib/sound";
import { celebrate, get, toast, view } from "../lib/store";
import type { Joint } from "../lib/types";
import { flip, LDU, piece } from "../viewport/parts";
import { pose } from "../viewport/pose";
import type { Body, Viewport } from "../viewport/Viewport";
import type { Walker } from "./walker";

export interface Knob { id: string; name: string; spins: boolean; on: boolean }
interface State {
  /** off, looking for the next piece, bringing it, or at the wheel of the finished build */
  stage: "off" | "find" | "carry" | "drive"; busy: boolean;
  trip: number; trips: number; what: { name: string; ldraw: string; color: number; more: number } | null;
  /** Finished, and something on it can move. `flies`: it has a propeller. */
  knobs: Knob[]; rolls: boolean; flies: boolean;
}
const OFF: State = { stage: "off", busy: false, trip: 0, trips: 0, what: null, knobs: [], rolls: false, flies: false };
export const useQuest = create<State>(() => OFF);

// A big set comes in armfuls: about this many trips, however many bricks it has.
const EMPTY = "Open a kit or a build first, then he has something to work on.", TRIPS = 24, KEY = "brickforge-quest", KNOBS = 8;
type Kept = Record<string, { rev: string; trip: number }>;
const kept = (): Kept => { try { return JSON.parse(localStorage.getItem(KEY) ?? "{}"); } catch { return {}; } };
function keep(pid: string, rev: string, trip: number) { const all = kept(); delete all[pid]; if (trip) all[pid] = { rev, trip }; localStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(all).slice(-30)))); }

let walker: Walker | null = null, quest: Quest | null = null, ride: Ride | null = null, turn = 0;
/** Play mode says who walks. Without him there is no quest. */
export function questWalker(w: Walker | null) { if (!w) stopQuest(); walker = w; }

class Quest {
  readonly loads: string[][] = []; private piles: THREE.Vector3[] = []; trip = 0; private held: string[] = []; private wide = 0.5; private big = 0; private half = new Map<string, number>(); private dead = false; private beacon = new THREE.Group(); private t = 0;
  constructor(private v: Viewport, private him: Walker, private pid: string, readonly rev: string, order: string[]) {
    const n = Math.max(1, Math.ceil(order.length / TRIPS)); for (let k = 0; k < order.length; k += n) this.loads.push(order.slice(k, k + n));
  }
  private laid() { return new Set(this.loads.slice(0, this.trip).flat()); }
  async begin(trip: number) {
    this.trip = Math.min(trip, this.loads.length - 1); const box = this.v.table.box, mid = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()), g = this.him.size;
    await this.v.sprawl(this.laid(), 0.9); if (this.dead) return;
    // Every armful lies somewhere else around the build, a few seconds' walk away.
    const near = Math.hypot(size.x, size.z) / 2 + 7 * g;
    for (const [k, ids] of this.loads.entries()) {
      const a = k * 2.39996 + 0.7, far = near + ((k * 7) % 5) * 3.2 * g, spot = new THREE.Vector3(mid.x + Math.sin(a) * far, this.him.floor, mid.z + Math.cos(a) * far); this.piles.push(spot);
      let ring = 0, at = 0, deep = 0;
      for (const id of ids) {
        const b = this.v.bodies.get(id); if (!b?.home) continue;
        const one = new THREE.Box3(); for (const p of await piece(b.b.ldraw).catch(() => [])) { p.geometry.boundingBox ?? p.geometry.computeBoundingBox(); one.union(p.geometry.boundingBox!); }
        if (this.dead) return; if (one.isEmpty()) continue;
        const s = one.getSize(new THREE.Vector3()), flat = s.clone().applyQuaternion(b.quatGoal); this.half.set(id, Math.min(Math.hypot(flat.x, flat.z), Math.hypot(s.x, s.z)) / 2);
        const w = Math.hypot(s.x, s.z) * 0.86 + 0.2, c = one.getCenter(new THREE.Vector3()).applyQuaternion(b.home.quat);
        const r = ring ? ring + w / 2 : 0; if (ring) { if (at + w / r > Math.PI * 2) { ring += deep; at = 0; deep = 0; } } deep = Math.max(deep, w);
        const x = spot.x + Math.sin(at) * r - c.x, z = spot.z + Math.cos(at) * r - c.z; at += r ? w / r : 0; if (!ring) { ring = w / 2; deep = 0; }
        b.home.off.x = x - b.at.x; b.home.off.z = z - b.at.z; b.goal.copy(b.home.off);
      }
    }
    const skin = new THREE.MeshBasicMaterial({ color: 0xffcf00, transparent: true, opacity: 0.32, depthWrite: false, toneMapped: false, side: THREE.DoubleSide });
    const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.7 * g, 0.7 * g, 60 * g, 24, 1, true), skin), hoop = new THREE.Mesh(new THREE.TorusGeometry(1.7 * g, 0.12 * g, 10, 40), new THREE.MeshBasicMaterial({ color: 0xffcf00, toneMapped: false }));
    beam.position.y = 30 * g; hoop.rotation.x = Math.PI / 2; hoop.position.y = 0.12 * g; for (const m of [beam, hoop]) { m.raycast = () => {}; this.beacon.add(m); }
    this.v.add(this.beacon); this.v.cast.add(this); this.him.rebuild(); this.tell("find");
  }
  private tell(stage: "find" | "carry", busy = false) {
    const ids = this.loads[this.trip] ?? [], big = ids.map((id) => this.v.bodies.get(id)?.b).filter(Boolean)[0];
    useQuest.setState({ stage, busy, trip: this.trip, trips: this.loads.length, what: big ? { name: big.name, ldraw: big.ldraw, color: big.color, more: ids.length - 1 } : null }); this.v.touch(true);
  }
  /** Where he has to go now: to the pile, or with it to the build. */
  get goal() { return useQuest.getState().stage === "carry" ? this.v.table.box.getCenter(new THREE.Vector3()).setY(this.him.floor) : this.piles[this.trip]; }

  /** Into his hands, from wherever he is. */
  async grab() {
    if (useQuest.getState().stage !== "find" || useQuest.getState().busy) return;
    this.held = this.loads[this.trip].filter((id) => this.v.bodies.get(id)?.home); this.him.carrying = true; this.tell("carry", true); play("lift"); navigator.vibrate?.(14);
    const g = this.him.size; this.wide = Math.min(0.55 * g, 0.9); this.big = Math.max(0, ...this.held.map((id) => this.half.get(id) ?? 0));
    await Promise.all(this.held.map((id, k) => this.v.reach(id, () => this.hands(id, k), 0.35 + Math.min(0.5, k * 0.02))));
    if (!this.dead) this.tell("carry");
  }
  private hands(id: string, k: number) {
    const b = this.v.bodies.get(id)!, a = k * 2.39996, r = k ? this.wide * Math.sqrt(k / Math.max(1, this.held.length)) : 0, c = this.him.arms(this.big);
    return c.set(c.x + Math.sin(a) * r, c.y + (k % 7) * 0.06 * this.him.size, c.z + Math.cos(a) * r).sub(b.mid).add(b.at);
  }
  async place() {
    if (useQuest.getState().stage !== "carry" || useQuest.getState().busy) return;
    this.tell("carry", true); this.him.carrying = false; this.him.swing();
    const ids = this.held, gap = Math.min(0.12, 1.6 / Math.max(1, ids.length)); this.held = [];
    // One after the other, in the order in which they click.
    await Promise.all(ids.map((id, k) => new Promise<void>((done) => setTimeout(() => { if (this.dead) done(); else void this.v.put(id, 0.6).then(done); }, k * gap * 1000))));
    if (this.dead) return;
    this.trip++; navigator.vibrate?.(22);
    if (this.trip >= this.loads.length) { keep(this.pid, this.rev, 0); this.end(); quest = null; useQuest.setState(OFF); celebrate(); toast("You built it!"); void drive(true); return; }
    keep(this.pid, this.rev, this.trip); this.him.rebuild(); this.tell("find");
  }
  frame(dt: number) {
    this.t += dt; const s = useQuest.getState(), at = this.goal; if (!at) return false;
    this.beacon.position.copy(at); this.beacon.children[1].scale.setScalar(1 + 0.12 * Math.sin(this.t * 5)); this.beacon.visible = s.stage === "find";
    if (s.stage === "find" && !s.busy && Math.hypot(at.x - this.him.pos.x, at.z - this.him.pos.z) < 2.6 * this.him.size + 0.6 && this.him.pos.y - this.him.floor < 8 * this.him.size) void this.grab();
    return true;
  }
  end() { this.dead = true; this.him.carrying = false; this.v.cast.delete(this); this.beacon.removeFromParent(); this.beacon.traverse((m) => { if (m instanceof THREE.Mesh) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); } }); this.v.gather(); this.him.rebuild(); }
}

const UP = new THREE.Vector3(0, 1, 0), CLEAR = new Set([47, 46]), RED = new Set([36]);          // the glass of headlamps, and of tail lamps
const swapped = (): Record<string, 1> => { try { return JSON.parse(localStorage.getItem("brickforge-front") ?? "{}"); } catch { return {}; } };
/** The finished build under his seat: wheels roll as far as it goes, and every hinge and rotor listens to its button. */
class Ride {
  private home = new THREE.Vector3(); private at = new THREE.Vector3(); private yaw = 0; private speed = 0; private lean = 0; private rolled = 0; private ahead = new THREE.Vector3(0, 0, 1); private seat = new THREE.Vector3(); private long = 4;
  private wheels: { id: string; r: number; way: number }[] = []; private knobs = new Map<string, { joints: Joint[]; deg: number; to: number; spins: boolean; speed: number }>(); private room: number;
  readonly rolls: boolean; readonly flies: boolean; private blades = new Set<string>(); private wide = 2;
  constructor(private v: Viewport, private him: Walker, private joints: Joint[], boxes: Map<string, THREE.Box3>, readonly parts: Set<string>, private pid: string) {
    const box = [...boxes.values()].reduce((a, b) => a.union(b), new THREE.Box3()), size = box.getSize(new THREE.Vector3()), ground = box.min.y, level = (j: Joint) => Math.abs(flip(j.axis).normalize().y) < 0.35, whole = (j: Joint) => j.bricks.reduce((b, id) => b.union(boxes.get(id) ?? new THREE.Box3()), new THREE.Box3()); box.getCenter(this.home).setY(ground); this.long = Math.max(size.x, size.z);
    // A wheel stands on the ground and turns about a level axle.
    const low = joints.filter((j) => (j.kind === "wheel" || j.kind === "turn") && level(j)).map((j) => ({ j, y: flip(j.at).y * LDU - ground, box: whole(j) })).filter((w) => w.y > 0.1 && !w.box.isEmpty() && w.box.min.y - ground < Math.max(0.35, size.y * 0.06) && (w.box.max.y - w.box.min.y) / 2 > w.y * 0.6);
    const axle = low.reduce((s, w) => { const a = flip(w.j.axis).normalize(); return s.addScaledVector(a, a.dot(s) < 0 ? -1 : 1); }, new THREE.Vector3()).setY(0);
    // Blades: what is called so, or something wide and flat that turns on top of it all.
    const props = joints.filter((j) => { if (j.kind !== "turn" && j.kind !== "rotor") return false; if (/propell|rotor|blade/i.test(j.name)) return true; const b = whole(j).getSize(new THREE.Vector3()); if (j.kind === "rotor" && Math.max(b.x, b.y, b.z) > this.long * 0.25) return true; return !level(j) && flip(j.at).y * LDU - ground > size.y * 0.45 && Math.max(b.x, b.z) > this.long * 0.45 && b.y < Math.max(b.x, b.z) * 0.6; });
    const lift = props.some((j) => !level(j)), flat = props.find(level), nose = flat && flip(flat.axis).normalize(); this.blades = new Set(props.map((j) => j.id));
    this.rolls = low.length >= 2 && axle.lengthSq() > 0.01; this.flies = props.length > 0;
    if (this.rolls) this.ahead.crossVectors(axle.normalize(), UP).normalize(); else if (nose) this.ahead.copy(nose).setY(0).normalize(); else this.ahead.set(size.x > size.z ? 1 : 0, 0, size.x > size.z ? 0 : 1);
    if (nose && this.flies) { const to = whole(flat!).getCenter(new THREE.Vector3()).sub(this.home).setY(0); if (to.dot(this.ahead) < 0 !== lift) this.ahead.negate(); }          // a propeller is at the front, but on a helicopter it is the tail
    else {
      // Which end is the front: its lamps, and what somebody called the parts there.
      const said = new Map<string, string>(); for (const j of joints) for (const id of j.bricks) said.set(id, j.name); let ahead = 0;
      for (const [id, b] of boxes) { const o = v.bodies.get(id)!.b, f = b.getCenter(new THREE.Vector3()).sub(this.home).dot(this.ahead) / this.long, s = `${o.submodel} ${said.get(id) ?? ""}`; if (Math.abs(f) < 0.12) continue; const way = Math.sign(f), lamp = Math.abs(f) > 0.3; ahead += way * ((/front|hood|bonnet|headl|bucket|\barm\b/i.test(s) ? 1 : 0) - (/rear|back|trunk|boot|tail|exhaust/i.test(s) ? 1 : 0) + (lamp && CLEAR.has(o.color) ? 2 : 0) - (lamp && RED.has(o.color) ? 2 : 0)); }
      if (ahead < 0) this.ahead.negate();
    }
    if (swapped()[pid]) this.ahead.negate();
    const across = UP.clone().cross(this.ahead); this.wheels = low.map((w) => ({ id: w.j.id, r: w.y, way: Math.sign(flip(w.j.axis).dot(across)) || 1 }));
    // One button for all that has one name; the biggest parts first.
    const rolling = new Set(this.wheels.map((w) => w.id)), ofPart = new Set([...parts].map((id) => v.bodies.get(id)!.b.name)), groups = new Map<string, Joint[]>();
    /** A name somebody gave it, or where it sits on the build. */
    const name = (j: Joint) => {
      const n = j.name.replace(/^\S+ - /, "").trim(); if (n && !ofPart.has(n) && ![...ofPart].some((x) => x.startsWith(n))) return n[0].toUpperCase() + n.slice(1);
      const to = whole(j).getCenter(new THREE.Vector3()).sub(this.home), f = to.dot(this.ahead) / this.long, a = to.dot(across) / this.long, where = [f > 0.12 ? "front" : f < -0.12 ? "back" : "", a > 0.08 ? "left" : a < -0.08 ? "right" : ""].filter(Boolean).join(" ") || (to.y - size.y / 2 > 0 ? "top" : "middle");
      if (this.blades.has(j.id) && !level(j)) return "Top blades";
      return `${where[0].toUpperCase()}${where.slice(1)} ${this.blades.has(j.id) ? "blades" : j.kind === "hinge" ? "flap" : "turn"}`;
    };
    this.wide = (Math.abs(across.x) * size.x + Math.abs(across.z) * size.z) / 2;
    for (const j of joints) if (!rolling.has(j.id) && (j.kind === "hinge" ? j.high - j.low >= 15 : this.blades.has(j.id) || j.bricks.length > 3)) groups.set(j.id, [j]);
    const used = new Map<string, number>();
    for (const [id, js] of [...groups].sort((a, b) => (this.blades.has(b[0]) ? 1e6 : b[1][0].bricks.length) - (this.blades.has(a[0]) ? 1e6 : a[1][0].bricks.length)).slice(0, KNOBS)) { const j = js[0], n = name(j), k = (used.get(n) ?? 0) + 1; used.set(n, k); this.knobs.set(id, { joints: js, deg: 0, to: 0, spins: this.blades.has(j.id) || j.low <= -180 && j.high >= 180, speed: 0 }); this.names.set(id, k > 1 ? `${n} ${k}` : n); }
    // He sits on the highest brick near the middle.
    let top = ground; const reach = Math.max(1.2, Math.min(size.x, size.z) * 0.2); for (const b of boxes.values()) if (b.min.x < this.home.x + reach && b.max.x > this.home.x - reach && b.min.z < this.home.z + reach && b.max.z > this.home.z - reach) top = Math.max(top, b.max.y);
    this.seat.set(0, top - ground, 0); this.room = this.long * 2.5 + 40;
    if (this.rolls || this.flies) him.mount({ at: () => this.spot(), yaw: () => Math.atan2(this.ahead.x, this.ahead.z) + this.yaw, far: this.long * 1.5 + 8 * him.size });
    v.cast.add(this);
  }
  private names = new Map<string, string>();
  list(): Knob[] { return [...this.knobs].map(([id, k]) => ({ id, name: this.names.get(id)!, spins: k.spins, on: k.spins ? k.to !== 0 : k.to !== 0 })); }
  /** The build's middle and which way it points, for the map and for tests. */
  get place() { return { x: this.home.x + this.at.x, y: this.at.y, z: this.home.z + this.at.z, yaw: this.yaw, rolled: this.rolled }; }
  private spot() { return this.seat.clone().applyAxisAngle(UP, this.yaw).add(this.home).add(this.at); }
  /** A hinge goes to its other end, a rotor starts or stops. */
  press(id: string) {
    const k = this.knobs.get(id); if (!k) return; const j = k.joints[0];
    if (k.spins) k.to = k.to ? 0 : 420; else k.to = k.to ? 0 : (Math.abs(j.high) >= Math.abs(j.low) ? Math.min(j.high, 110) : Math.max(j.low, -110));
    play(k.to ? "lift" : "tap"); navigator.vibrate?.(10); useQuest.setState({ knobs: this.list() }); this.v.touch(true);
  }
  turnAround() { this.ahead.negate(); for (const w of this.wheels) w.way = -w.way; const all = swapped(); if (all[this.pid]) delete all[this.pid]; else all[this.pid] = 1; localStorage.setItem("brickforge-front", JSON.stringify(all)); play("boing"); this.v.touch(true); }
  frame(dt0: number) {
    const dt = Math.min(dt0, 0.05); let live = false;
    if (this.rolls || this.flies) {
      const i = this.him.sticks(), g = this.him.size, most = (i.run ? 34 : 20) * Math.max(g, this.long / 14), want = i.mz * most, up = this.flies ? (i.jump ? 1 : 0) - (i.down ? 1 : 0) : 0;
      this.speed += (want - this.speed) * (1 - Math.exp(-(Math.abs(want) < Math.abs(this.speed) ? 3.2 : 1.9) * dt));
      const air = this.at.y > 0.05, hold = this.flies && (air || !this.rolls) ? 1 : Math.min(1, Math.abs(this.speed) / (most * 0.22)) * (this.speed < 0 ? -1 : 1);
      this.yaw -= i.mx * hold * 1.7 * dt; this.lean += (i.mx * hold * (air ? 0.3 : 0.05) - this.lean) * (1 - Math.exp(-6 * dt));
      this.at.addScaledVector(this.ahead.clone().applyAxisAngle(UP, this.yaw), this.speed * dt); this.at.y = Math.max(0, Math.min(this.room, this.at.y + up * most * 0.5 * dt));
      const out = Math.hypot(this.at.x, this.at.z); if (out > this.room) { this.at.x *= this.room / out; this.at.z *= this.room / out; this.speed *= 0.8; }
      if (!air) this.rolled += this.speed * dt;
      live = Math.abs(this.speed) > 0.02 || !!up || !!i.mx;
    }
    for (const k of this.knobs.values()) {
      if (k.spins) { k.speed += (k.to - k.speed) * (1 - Math.exp(-2.5 * dt)); k.deg = (k.deg + k.speed * dt) % 360; if (Math.abs(k.speed) > 1) live = true; }
      else if (Math.abs(k.to - k.deg) > 0.2) { const step = 130 * dt; k.deg += Math.max(-step, Math.min(step, k.to - k.deg)); live = true; } else k.deg = k.to;
    }
    if (this.flies && this.at.y > 0.05) for (const [id, k] of this.knobs) if (this.blades.has(id) && !k.to) this.press(id);       // in the air the propeller turns
    const tracks = [...this.wheels.map((w) => ({ joint: w.id, turns: 0, keys: [{ t: 0, deg: THREE.MathUtils.radToDeg(this.rolled / w.r) * w.way }] })), ...[...this.knobs].flatMap(([, k]) => k.joints.map((j) => ({ joint: j.id, turns: 0, keys: [{ t: 0, deg: k.deg }] })))];
    const parts = pose(this.joints, { seconds: 1, orbit: 0, tracks }, 0), all = new Map<string, THREE.Matrix4>(), turn = new THREE.Quaternion().setFromAxisAngle(UP, this.yaw).multiply(new THREE.Quaternion().setFromAxisAngle(this.ahead, this.lean));
    const whole = new THREE.Matrix4().compose(this.home.clone().add(this.at), turn, new THREE.Vector3(1, 1, 1)).multiply(new THREE.Matrix4().makeTranslation(-this.home.x, -this.home.y, -this.home.z));
    for (const id of this.parts) { const p = parts.get(id); all.set(id, p ? whole.clone().multiply(p) : whole); }
    this.v.setPoses(all); return live;
  }
  end() { this.v.cast.delete(this); this.v.setPoses(null); const by = UP.clone().cross(this.ahead).multiplyScalar(this.wide + 2.2 * this.him.size); this.him.dismount(); this.him.pos.x = this.home.x + by.x; this.him.pos.z = this.home.z + by.z; this.him.rebuild(true); }
}

/** The thing that can move and stands closest to him: all bricks that hold together. On a full map the houses stay where they are. */
function nearest(joints: Joint[], mates: Record<string, string[]>, boxes: Map<string, THREE.Box3>, him: { x: number; y: number; z: number }, size: number): Set<string> | null {
  const up = new Map([...boxes.keys()].map((id) => [id, id])), root = (id: string): string => { while (up.get(id) !== id) { up.set(id, up.get(up.get(id)!)!); id = up.get(id)!; } return id; }, tie = (a: string, b: string) => { if (up.has(a) && up.has(b)) up.set(root(a), root(b)); };
  for (const [id, list] of Object.entries(mates)) for (const m of list) tie(id, m); for (const j of joints) for (const id of j.bricks) tie(j.bricks[0], id);
  // Clips, bars and axles: bricks that sit in each other hold each other. What only stands on something does not.
  const row = [...boxes].map(([id, b]) => ({ id, b })).sort((a, b) => a.b.min.x - b.b.min.x), deep = (a: THREE.Box3, b: THREE.Box3, k: "x" | "y" | "z") => Math.min(a.max[k], b.max[k]) - Math.max(a.min[k], b.min[k]) > 5 * LDU;
  row.forEach((a, k) => { for (let n = k + 1; n < row.length && row[n].b.min.x < a.b.max.x; n++) { const c = row[n]; if (deep(a.b, c.b, "x") && deep(a.b, c.b, "y") && deep(a.b, c.b, "z")) tie(a.id, c.id); } });
  const things = new Map<string, { ids: Set<string>; box: THREE.Box3 }>(); for (const [id, box] of boxes) { const r = root(id), t = things.get(r) ?? { ids: new Set<string>(), box: new THREE.Box3() }; t.ids.add(id); t.box.union(box); things.set(r, t); }
  // A small loose bit inside a big thing, like a tyre on its rim, belongs to it.
  const list = [...things.values()].sort((a, b) => b.ids.size - a.ids.size); for (let k = list.length - 1; k > 0; k--) { const s = list[k], c = s.box.getCenter(new THREE.Vector3()), big = list.slice(0, k).find((t) => t.ids.size > s.ids.size * 4 && t.box.containsPoint(c)); if (big) { for (const id of s.ids) big.ids.add(id); big.box.union(s.box); list.splice(k, 1); } }
  const moves = list.filter((t) => joints.some((j) => t.ids.has(j.bricks[0]))), at = new THREE.Vector3(him.x, him.y, him.z);
  // Wheels come first: next to a car and a house with a door, it is the car he means, unless it stands on the other side of the map.
  const wheels = (t: { ids: Set<string> }) => joints.filter((j) => j.kind === "wheel" && t.ids.has(j.bricks[0])).length > 1, far = (t: { ids: Set<string>; box: THREE.Box3 }) => t.box.distanceToPoint(at) + (wheels(t) ? 0 : 14 * size);
  return moves.sort((a, b) => far(a) - far(b))[0]?.ids ?? null;
}

/** Starts fetching: from the first piece, or where he left off. */
export async function startQuest(fresh = false) {
  const s = get(), v = view.it, him = walker, pid = s.scene?.project.project_id; if (!v || !him || useQuest.getState().busy) return;
  if (!pid || !v.bodies.size) return toast(EMPTY);
  stopQuest(); const mine = ++turn; useQuest.setState({ ...OFF, stage: "find", busy: true });
  try {
    const plan = await api.buildOrder(pid); if (mine !== turn) return;
    const order = plan.order.filter((id) => v.bodies.has(id)); if (!order.length) { useQuest.setState(OFF); return toast(EMPTY); }
    const was = kept()[pid]; quest = new Quest(v, him, pid, plan.rev, order); await quest.begin(!fresh && was?.rev === plan.rev ? was.trip : 0);
  } catch (e) { if (mine === turn) { stopQuest(); toast((e as Error).message, true); } }
}
/** At the wheel. `quietly`: nothing is said when nothing on the build can move. */
export async function drive(quietly = false) {
  const s = get(), v = view.it, him = walker, pid = s.scene?.project.project_id; if (!v || !him || ride) return;
  if (!pid || !v.bodies.size) { if (!quietly) toast(EMPTY); return; }
  stopQuest(); const mine = ++turn; useQuest.setState({ ...OFF, stage: "drive", busy: true });
  try {
    const [{ joints }, plan] = await Promise.all([api.motion(pid), api.buildOrder(pid)]), boxes = new Map<string, THREE.Box3>(), one = new THREE.Vector3(1, 1, 1);
    for (const o of v.bodies.values() as Iterable<Body>) { const b = new THREE.Box3(), m = new THREE.Matrix4().compose(o.at, o.quatGoal, one); for (const p of await piece(o.b.ldraw).catch(() => [])) { p.geometry.boundingBox ?? p.geometry.computeBoundingBox(); b.union(p.geometry.boundingBox!.clone().applyMatrix4(m)); } if (!b.isEmpty()) boxes.set(o.b.id, b); }
    if (mine !== turn) return;
    const mine1 = nearest(joints, plan.mates, boxes, him.pos, him.size), own = joints.filter((j) => j.bricks.some((id) => mine1?.has(id))), near = new Map([...boxes].filter(([id]) => mine1?.has(id)));
    if (!mine1 || !own.length) { useQuest.setState(OFF); if (!quietly) toast("Nothing on this build can move. Try a car, a digger or a plane."); return; }
    ride = new Ride(v, him, own, near, mine1, pid); play("lift"); useQuest.setState({ stage: "drive", busy: false, knobs: ride.list(), rolls: ride.rolls, flies: ride.flies }); v.touch(true);
  } catch (e) { if (mine === turn) { useQuest.setState(OFF); toast((e as Error).message, true); } }
}
export function stopQuest() { turn++; quest?.end(); quest = null; ride?.end(); ride = null; if (useQuest.getState().stage !== "off") useQuest.setState(OFF); }
export const pressKnob = (id: string) => ride?.press(id);
export const turnAround = () => ride?.turnAround();
/** The one button: into his hands, or onto the build. */
export function questGo() { if (!quest) return; if (useQuest.getState().stage === "find") void quest.grab(); else void quest.place(); }
/** For the round map: him, which way the view looks, the build and where to go, in the scene's own measure. */
export function radar() { if (!walker) return null; const v = view.it!, box = v.table.box; return { him: { ...walker.pos }, look: walker.looking, size: walker.size, box, goal: quest?.goal ?? null, car: ride?.place ?? null }; }
