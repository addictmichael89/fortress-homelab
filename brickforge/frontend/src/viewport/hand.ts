// Building it yourself: one real brick in your hand, the places where it fits, and the click when it is in.
import * as THREE from "three";
import { flip, LDU, piece, shape } from "./parts";
import type { Body, Viewport } from "./Viewport";

export interface Plan { order: string[]; mates: Record<string, string[]> }
/** What the page shows of it. `missing`: what has to go on before the brick in the hand can. */
export interface Hold { held: string | null; ready: boolean; missing: string[]; near: boolean; laid: number }
interface Aim { x: number; y: number; reach: number }
const UP = new THREE.Vector3(0, 1, 0), GOOD = 0x34f5a4, BAD = 0xff2a1f, HOVER = 0.62, unit = new THREE.Vector3(1, 1, 1);
const a = new THREE.Vector3(), b = new THREE.Vector3(), q = new THREE.Quaternion();
const buzz = (n: number | number[]) => { dispatchEvent(new CustomEvent("buzz", { detail: Array.isArray(n) ? n[0] : n })); try { navigator.vibrate?.(n); } catch { /* no motor */ } };

export class Hand {
  held: Body | null = null;
  /** All that stands is seen through, but for what the brick in the hand clicks onto. */
  clear = false;
  private rank: Map<string, number>; private boxes = new Map<string, THREE.Box3>(); private lay = new Map<string, NonNullable<Body["home"]>>();
  private spots: { body: Body; from: THREE.Vector3 }[] = []; private snap: { body: Body; from: THREE.Vector3 } | null = null; private lost: Body[] = [];
  private at = new THREE.Vector3(); private vel = new THREE.Vector3(); private turn = new THREE.Quaternion();
  private aim: Aim | null = null; private press: { t: number; body: Body; from: THREE.Vector3; start: THREE.Vector3 } | null = null; private wants: Body | null = null;
  private marks = new THREE.Group(); private lamps: { m: THREE.Material & { opacity: number }; low: number; high: number; red: boolean }[] = []; private marked = 0;
  private falls: { body: Body; at: THREE.Vector3; vel: THREE.Vector3; spin: THREE.Vector3; hops: number }[] = [];
  private t = 0; private looked = 0; private rest = 0; private finger: number | null = null; private down: { x: number; y: number; touch: boolean } | null = null;

  constructor(private v: Viewport, readonly plan: Plan, readonly laid: Set<string>, private on: (h: Hold) => void, private noise: (n: "lift" | "tap" | "tumble" | "boing") => void) { this.rank = new Map(plan.order.map((id, k) => [id, k])); }

  async begin() {
    for (const o of this.v.bodies.values()) {
      const box = new THREE.Box3(), m = new THREE.Matrix4().compose(o.at, o.quatGoal, unit);
      for (const p of await piece(o.b.ldraw).catch(() => [])) { p.geometry.boundingBox ?? p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox!.clone().applyMatrix4(m)); }
      this.boxes.set(o.b.id, box.isEmpty() ? new THREE.Box3().setFromCenterAndSize(o.mid, new THREE.Vector3(0.4, 0.4, 0.4)) : box);
    }
    const long = await this.v.sprawl(this.laid);
    for (const o of this.v.bodies.values()) if (o.home) this.lay.set(o.b.id, o.home);
    this.v.add(this.marks); this.v.cast.add(this); this.v.hand = this;
    const el = this.v.lens.el; el.parentElement!.addEventListener("pointerdown", this.pointerDown, true); addEventListener("pointermove", this.pointerMove, true); addEventListener("pointerup", this.pointerUp, true); addEventListener("pointercancel", this.pointerUp, true);
    this.tell(); return long;
  }
  end() {
    const el = this.v.lens.el; el.parentElement!.removeEventListener("pointerdown", this.pointerDown, true); removeEventListener("pointermove", this.pointerMove, true); removeEventListener("pointerup", this.pointerUp, true); removeEventListener("pointercancel", this.pointerUp, true);
    for (const o of this.v.bodies.values()) { o.hand = false; o.warn = 0; o.dim = 0; }
    this.unmark(); this.marks.removeFromParent(); this.v.cast.delete(this); this.v.hand = null; this.v.gather();
  }
  private tell() { this.on({ held: this.held?.b.id ?? null, ready: !!this.held && this.spots.length > 0, missing: this.lost.map((o) => o.b.id), near: !!this.snap, laid: this.laid.size }); this.v.touch(true); }

  // ---- what goes where
  /** What this brick clicks onto that comes before it and is not there yet. While the list is empty it may go on; that way there is always a way to the end. */
  private before(id: string) { const n = this.rank.get(id) ?? 0; return (this.plan.mates[id] ?? []).filter((m) => (this.rank.get(m) ?? 1e9) < n && !this.laid.has(m)); }
  /** The next bricks in line. */
  next(most: number) { const out: string[] = []; for (const id of this.plan.order) { if (this.laid.has(id)) continue; out.push(id); if (out.length >= most) break; } return out; }
  /** From where it comes: onto studs from above, and from below when all it clicks onto is over it. */
  private side(o: Body) { const on = (this.plan.mates[o.b.id] ?? []).filter((m) => this.laid.has(m)).map((m) => this.boxes.get(m)!).filter(Boolean), me = this.boxes.get(o.b.id)!; return on.length && on.every((x) => x.min.y > me.max.y - 5 * LDU) ? UP.clone().negate() : UP.clone(); }
  private spot(o: Body, out = new THREE.Vector3()) { return out.copy(o.at).add(o.burst); }
  private middle(o: Body, out = new THREE.Vector3()) { return this.boxes.get(o.b.id)!.getCenter(out).add(o.burst); }

  /** Into the hand. The same brick again, or none, goes back to the table. */
  take(id: string | null) {
    if (this.press) return;
    const was = this.held; if (was) this.letFall(was);
    this.held = null; this.snap = null; this.wants = null; this.spots = []; this.lost = [];
    const o = id && was?.b.id !== id ? this.v.bodies.get(id) : null;
    if (!o || this.laid.has(o.b.id) || !o.home) { this.unmark(); this.tell(); return; }
    this.falls = this.falls.filter((f) => f.body !== o);
    this.held = o; o.hand = true; o.trip = null; o.away = null; o.wait = 0; this.at.copy(o.at).add(o.off); this.vel.set(0, 9, 0); this.turn.copy(o.quat);
    // Every place where a brick like this one may go now. They are all the same brick, so any will do.
    const same = this.plan.order.filter((x) => !this.laid.has(x)).map((x) => this.v.bodies.get(x)!).filter((x) => x && x.b.ldraw === o.b.ldraw && x.b.color === o.b.color), free = same.filter((x) => !this.before(x.b.id).length);
    this.spots = free.slice(0, 16).map((body) => ({ body, from: this.side(body) }));
    if (!free.length) this.lost = this.before(o.b.id).map((x) => this.v.bodies.get(x)!).filter(Boolean);
    o.warn = free.length ? 0 : 1;
    this.noise("lift"); buzz(free.length ? 14 : [30, 40, 30]); void this.mark(); this.look(false); this.tell();
  }
  private letFall(o: Body) { o.warn = 0; this.falls.push({ body: o, at: this.at.clone(), vel: this.vel.clone().clampLength(0, 22), spin: new THREE.Vector3(Math.random() * 6 - 3, 0, Math.random() * 6 - 3), hops: 0 }); this.noise("tumble"); }
  /** Puts it in where it hangs now, or at the best place when it is not near one. */
  place(any = false) {
    if (!this.held || this.press) return;
    const to = this.snap ?? (any ? this.spots[0] : null);
    if (!to) { if (this.lost.length) { this.vel.add(a.set((Math.random() - 0.5) * 40, 8, 0)); this.noise("boing"); buzz([40, 30, 40]); } return; }
    if (to === this.snap) this.drive(to); else { this.snap = to; this.wants = to.body; }
  }
  private drive(to: { body: Body; from: THREE.Vector3 }) {
    const have = this.held!, o = to.body;
    if (o !== have) {                                       // the twin takes over: it is in the hand now, and this one lies where that one lay
      const mine = have.home!, its = o.home!; const place = (x: Body, h: NonNullable<Body["home"]>, was: Body) => { x.home = { off: was.at.clone().add(h.off).sub(x.at), quat: h.quat }; this.lay.set(x.b.id, x.home); x.goal.copy(x.home.off); };
      place(o, mine, have); place(have, its, o); have.hand = false; have.off.copy(have.home!.off); have.quat.copy(have.home!.quat); have.vel.set(0, 0, 0);
      this.falls = this.falls.filter((f) => f.body !== o); o.hand = true; o.trip = null; o.away = null; o.wait = 0; o.size = 1; this.held = o;
    }
    this.press = { t: 0, body: o, from: to.from, start: this.at.clone() };
  }
  private landed() {
    const o = this.press!.body; this.press = null; this.held = null; this.snap = null; this.wants = null; this.spots = [];
    o.hand = false; o.home = null; o.off.copy(o.burst); o.goal.copy(o.burst); o.quat.copy(o.quatGoal); o.vel.set(0, 0, 0); this.laid.add(o.b.id); this.unmark();
    for (const x of this.v.bodies.values()) if (!x.home && !x.hand) { const d = x.mid.distanceTo(o.mid); if (d < 5) x.vel.y -= (x === o ? 1.6 : 1.1) * (1 - d / 5); }
    buzz(22); this.v.click(o.b.id); this.tell();
  }
  /** Takes the last one off again. */
  undo() {
    if (this.held) return this.take(null);
    const id = [...this.laid].pop(), o = id ? this.v.bodies.get(id) : null; if (!o) return;
    const home = this.lay.get(o.b.id) ?? { off: new THREE.Vector3(6, 0, 6), quat: o.quatGoal.clone() }; this.laid.delete(o.b.id); o.home = home; o.goal.copy(home.off);
    o.away = { t: 0, from: o.off.clone(), turn: o.quat.clone(), up: 2 }; this.noise("lift"); this.tell();
  }

  // ---- the camera, and seeing through what is in the way
  private blockers(eye: THREE.Vector3, o: Body, some?: Set<Body>) {
    const to = this.middle(o, b), way = a.copy(to).sub(eye), far = way.length(), ray = new THREE.Ray(eye, way.clone().normalize()), near = new Set(this.plan.mates[o.b.id] ?? []), hit = new THREE.Vector3(), box = new THREE.Box3(); let n = 0;
    for (const id of this.laid) { const x = this.v.bodies.get(id); if (!x || near.has(id)) continue; box.copy(this.boxes.get(id)!).translate(x.burst).expandByScalar(0.25); const p = ray.intersectBox(box, hit); if (p && p.distanceTo(eye) < far - 0.3) { n++; some?.add(x); } }
    return n;
  }
  /** Looks at the place where the brick goes, from a side where it can be seen. Whoever turns the view himself keeps it, as long as the place is in the picture. */
  look(always = true) {
    const o = this.spots[0]?.body ?? this.lost[0]; if (!o) { if (always) this.v.frameAll(); return; }
    const cam = this.v.camera, m = this.middle(o), seen = m.clone().project(cam), size = this.v.size, off = Math.abs(seen.x) > 0.86 || seen.y > 0.8 || seen.y < -0.42, own = performance.now() - this.v.handled < 9000, px = (4 / m.distanceTo(cam.position)) * size.height;
    if (!always && (own ? !off : !off && px > 60 && this.blockers(cam.position, o) < 3)) return;
    const now = cam.position.clone().sub(this.v.controls.target).normalize(), turn = Math.atan2(now.x, now.z), box = this.boxes.get(o.b.id)!.clone().translate(o.burst); let best = now, least = Infinity;
    for (const k of this.plan.mates[o.b.id] ?? []) if (this.laid.has(k)) box.union(this.boxes.get(k)!.clone().translate(this.v.bodies.get(k)!.burst));
    const under = this.side(o).y < 0, wide = Math.max(9, box.getSize(a).length() * 1.7);
    for (const high of under ? [0.08, 0.2] : [0.5, 0.72, 0.95]) for (let k = 0; k < 16; k++) { const w = turn + (k / 16) * Math.PI * 2, dir = new THREE.Vector3(Math.sin(w) * Math.cos(high), Math.sin(high), Math.cos(w) * Math.cos(high)), s = this.blockers(m.clone().addScaledVector(dir, 60), o) * 0.6 + dir.angleTo(now); if (s < least) { least = s; best = dir; } }
    this.v.watch(new THREE.Box3().setFromCenterAndSize(box.getCenter(new THREE.Vector3()), new THREE.Vector3(wide, wide * 0.5, wide).multiplyScalar(0.7)), best);
  }
  private through() {
    const dim = new Set<Body>(), o = this.held && !this.press ? (this.snap?.body ?? this.spots[0]?.body ?? this.lost[0]) : null, near = new Set(o ? this.plan.mates[o.b.id] : []);
    if (o) { this.blockers(this.v.camera.position, o, dim); if (this.clear) for (const id of this.laid) if (!near.has(id)) dim.add(this.v.bodies.get(id)!); }
    else if (this.clear) for (const id of this.laid) dim.add(this.v.bodies.get(id)!);
    for (const x of this.v.bodies.values()) x.dim = dim.has(x) ? 1 : 0;
  }

  // ---- the places, lit up
  private unmark() { this.marked++; this.lamps = []; for (const o of [...this.marks.children]) { o.removeFromParent(); o.traverse((m) => { if (m instanceof THREE.InstancedMesh) m.dispose(); if (m instanceof THREE.Mesh || m instanceof THREE.LineSegments) (m.material as THREE.Material).dispose(); }); } }
  private async mark() {
    this.unmark(); const mine = this.marked, red = !this.spots.length, list = red ? this.lost : this.spots.map((s) => s.body), holder = this.held!;
    const at: THREE.Vector3[] = [], axis: THREE.Vector3[] = [];
    // The studs it will click onto: green when they are there, red where they are still missing.
    for (const o of red ? [holder] : list.slice(0, 6)) for (const id of this.plan.mates[o.b.id] ?? []) { const m = this.v.bodies.get(id); if (m && this.laid.has(id) !== red) await this.touching(o, m, at, axis); }
    if (mine !== this.marked) return;
    const form = new THREE.CylinderGeometry(6.4 * LDU, 6.4 * LDU, 0.6 * LDU, 24), skin = new THREE.MeshBasicMaterial({ color: red ? BAD : GOOD, transparent: true, opacity: 0.8, toneMapped: false, depthTest: false }), rings = new THREE.InstancedMesh(form, skin, Math.max(1, at.length)); rings.count = at.length; rings.frustumCulled = false; rings.renderOrder = 6; rings.raycast = () => {};
    at.forEach((p, k) => rings.setMatrixAt(k, new THREE.Matrix4().compose(p, new THREE.Quaternion().setFromUnitVectors(UP, axis[k]), unit))); this.marks.add(rings); this.lamps.push({ m: skin, low: red ? 0.15 : 0.35, high: red ? 0.95 : 0.8, red });
    for (const [n, o] of list.slice(0, 16).entries()) {
      const g = new THREE.Group(), look = new THREE.MeshBasicMaterial({ color: red ? BAD : GOOD, transparent: true, opacity: 0.2, toneMapped: false, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1 }), line = new THREE.LineBasicMaterial({ color: red ? BAD : n ? GOOD : 0xffffff, transparent: true, opacity: 0.9, toneMapped: false, depthTest: false });
      for (const p of await piece(o.b.ldraw).catch(() => [])) { const m = new THREE.Mesh(p.geometry, look); m.raycast = () => {}; g.add(m); }
      const e = new THREE.LineSegments(await this.v.edge(o.b.ldraw), line); e.raycast = () => {}; e.renderOrder = 7; g.add(e);
      if (mine !== this.marked) { look.dispose(); line.dispose(); return; }
      g.position.copy(this.spot(o)); g.quaternion.copy(o.quatGoal); g.userData.body = o; this.marks.add(g); this.lamps.push({ m: look, low: 0.1, high: n && !red ? 0.24 : 0.42, red }, { m: line, low: 0.35, high: n && !red ? 0.6 : 1, red });
    }
    this.v.touch(true);
  }
  private async touching(o: Body, m: Body, at: THREE.Vector3[], axis: THREE.Vector3[]) {
    const [f, g] = await Promise.all([shape(o.b.ldraw).catch(() => null), shape(m.b.ldraw).catch(() => null)]); if (!f || !g) return;
    const ends = (x: Body, list: number[][]) => list.map((s) => ({ p: flip(s).multiplyScalar(LDU).applyQuaternion(x.quatGoal).add(x.at), n: flip(s.slice(3)).applyQuaternion(x.quatGoal) }));
    for (const [mine, its] of [[ends(o, f.holes), ends(m, g.studs)], [ends(o, f.studs), ends(m, g.holes)]]) for (const e of mine) if (its.some((x) => x.p.distanceToSquared(e.p) < (3 * LDU) ** 2)) { at.push(e.p.clone().add(o.burst)); axis.push(e.n.lengthSq() ? e.n.normalize() : UP); }
  }
  /** The build was pulled apart or put back: the lights go along. */
  moved() { if (this.held) void this.mark(); }

  // ---- the pointer
  private local(e: { clientX: number; clientY: number }) { const r = this.v.lens.el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  private onScreen(p: THREE.Vector3) { const s = a.copy(p).project(this.v.camera), z = this.v.size; return { x: ((s.x + 1) / 2) * z.width, y: ((1 - s.y) / 2) * z.height, seen: s.z < 1 }; }
  private pointerDown = (e: PointerEvent) => {
    if (e.target !== this.v.lens.el || !e.isPrimary || e.button) return;
    const p = this.local(e), touch = e.pointerType === "touch"; this.down = { ...p, touch };
    if (!touch || !this.held) return;
    const s = this.onScreen(this.at); if (Math.hypot(s.x - p.x, s.y - p.y) > 92) return;       // beside the brick a finger turns the view
    e.stopImmediatePropagation(); e.preventDefault(); this.finger = e.pointerId; this.aim = { x: p.x, y: p.y - 58, reach: 66 };
  };
  private pointerMove = (e: PointerEvent) => {
    if (e.pointerType === "touch" ? e.pointerId !== this.finger : e.buttons && e.target !== this.v.lens.el) return;
    const p = this.local(e); if (this.finger !== null) this.aim = { x: p.x, y: p.y - 58, reach: 66 }; else if (e.pointerType !== "touch") this.aim = e.target === this.v.lens.el ? { ...p, reach: 48 } : null;
  };
  private pointerUp = (e: PointerEvent) => {
    if (e.pointerId === this.finger) { this.finger = null; const still = this.down && Math.hypot(this.local(e).x - this.down.x, this.local(e).y - this.down.y) < 9; this.down = null; if (this.snap && !this.wants) this.place(); else if (still && e.type === "pointerup") this.tap(this.local(e), 40); this.aim = null; return; }
    const from = this.down; this.down = null; if (!from || e.type !== "pointerup" || e.target !== this.v.lens.el) return;
    const p = this.local(e); if (Math.hypot(p.x - from.x, p.y - from.y) > 7) return;
    if (this.snap && !this.wants && !from.touch) this.place(); else this.tap(p, from.touch ? 62 : 48);
  };
  /** A touch on a lit place brings the brick there; a touch on a brick on the table takes that one. */
  private tap(p: { x: number; y: number }, reach: number) {
    if (this.press) return;
    if (this.held) { const to = this.nearest({ ...p, reach }); if (to) { this.snap = to; this.wants = to.body; return; } }
    const id = this.v.under(p); if (id && !this.laid.has(id) && this.v.bodies.get(id)?.home) this.take(id); else if (this.held && this.lost.length) this.place();
  }
  private nearest(p: Aim) { let best: Hand["snap"] = null, least = p.reach; for (const s of this.spots) { const at = this.onScreen(this.middle(s.body, b)); if (!at.seen) continue; const d = Math.hypot(at.x - p.x, at.y - p.y) / (s === this.snap ? 1.45 : 1); if (d < least) { least = d; best = s; } } return best; }

  // ---- every picture
  frame(dt: number): boolean {
    this.t += dt; const o = this.held;
    for (const f of [...this.falls]) this.fall(f, dt);
    if (this.t - this.looked > 0.15) { this.looked = this.t; this.through(); const r = this.v.lens.el.getBoundingClientRect(), bar = document.querySelector(".handbar")?.getBoundingClientRect(); this.rest = (bar ? bar.top : r.bottom) - r.top - Math.min(110, r.height * 0.13); }
    const beat = 0.5 + 0.5 * Math.sin(this.t * 6.5), slow = 0.5 + 0.5 * Math.sin(this.t * 4); for (const l of this.lamps) l.m.opacity = l.low + (l.high - l.low) * (l.red ? beat : slow);
    if (!o) return this.falls.length > 0 && (this.v.touch(true), true);
    if (this.press) {
      const p = this.press, end = this.spot(p.body, b); p.t = Math.min(1, p.t + dt / 0.15); const k = p.t * p.t; this.at.copy(p.start).lerp(end, k); this.turn.slerp(p.body.quatGoal, 1 - Math.exp(-40 * dt));
      this.write(p.body, this.turn); if (p.t >= 1) this.landed(); this.v.touch(true); return true;
    }
    if (!this.wants) { const s = this.aim ? this.nearest(this.aim) : null; if (s !== this.snap) { this.snap = s; if (s) { this.noise("tap"); buzz(9); } this.tell(); } }
    const cam = this.v.camera, size = this.v.size, goal = new THREE.Vector3(), face = this.snap?.body ?? this.spots[0]?.body ?? o;
    if (this.snap) goal.copy(this.spot(this.snap.body, b)).addScaledVector(this.snap.from, HOVER + 0.07 * Math.sin(this.t * 5));
    else {
      // At the depth of the place it goes to, and always in front of what stands there.
      const p = this.aim ?? { x: size.width / 2, y: this.rest || size.height * 0.62 }, ray = new THREE.Raycaster(); ray.setFromCamera(new THREE.Vector2((p.x / size.width) * 2 - 1, 1 - (p.y / size.height) * 2), cam);
      const ahead = cam.getWorldDirection(new THREE.Vector3()), deep = this.middle(this.spots[0]?.body ?? this.lost[0] ?? o, b).sub(cam.position).dot(ahead), box = new THREE.Box3(), hit = new THREE.Vector3(), own = this.boxes.get(o.b.id)!, big = own.getSize(a).length() / 2, middle = own.getCenter(new THREE.Vector3()).sub(o.at).applyQuaternion(q.copy(this.turn).multiply(o.quatGoal.clone().invert())); let far = deep / Math.max(0.2, ray.ray.direction.dot(ahead));
      for (const id of this.laid) { const x = this.v.bodies.get(id); if (!x || x.dim) continue; const h = ray.ray.intersectBox(box.copy(this.boxes.get(id)!).translate(x.burst), hit); if (h) far = Math.min(far, h.distanceTo(cam.position) - big); }
      goal.copy(cam.position).addScaledVector(ray.ray.direction, Math.max(4, far - 1.4)).sub(middle); goal.y += 0.09 * Math.sin(this.t * 2.6);
      const floor = this.v.table.box.min.y + 0.3 + (o.at.y - own.min.y); goal.y = Math.max(goal.y, floor);
    }
    const stiff = this.snap ? 420 : 210, drag = this.snap ? 34 : 24;
    for (let left = dt; left > 0; left -= 1 / 120) { const h = Math.min(left, 1 / 120); this.vel.addScaledVector(a.copy(goal).sub(this.at), stiff * h).multiplyScalar(Math.exp(-drag * h)); this.at.addScaledVector(this.vel, h); }
    // It hangs from the hand: it leans back a little when it is pulled along.
    const lean = this.snap ? 0 : Math.min(0.45, this.vel.length() * 0.016), over = new THREE.Vector3(this.vel.z, 0, -this.vel.x), wish = face.quatGoal.clone(); if (lean > 0.002 && over.lengthSq() > 1e-6) wish.premultiply(q.setFromAxisAngle(over.normalize(), lean));
    if (this.lost.length) wish.premultiply(q.setFromAxisAngle(UP, Math.sin(this.t * 17) * 0.035));
    this.turn.slerp(wish, 1 - Math.exp(-(this.snap ? 22 : 10) * dt)); this.write(o, this.turn);
    if (this.wants && this.at.distanceTo(goal) < 0.45 && this.snap) { this.wants = null; this.drive(this.snap); }
    this.v.touch(true); return true;
  }
  private write(o: Body, turn: THREE.Quaternion) { o.off.copy(this.at).sub(o.at); o.quat.copy(turn); o.vel.set(0, 0, 0); o.size = o.sizeGoal; }
  private fall(f: Hand["falls"][number], dt: number) {
    const o = f.body, home = o.home; if (!home || o === this.held) { this.falls.splice(this.falls.indexOf(f), 1); return; }
    const to = a.copy(o.at).add(home.off); f.vel.y -= 60 * dt; f.at.addScaledVector(f.vel, dt); f.at.x += (to.x - f.at.x) * (1 - Math.exp(-3.2 * dt)); f.at.z += (to.z - f.at.z) * (1 - Math.exp(-3.2 * dt));
    o.quat.multiply(q.setFromEuler(new THREE.Euler(f.spin.x * dt, 0, f.spin.z * dt))); if (f.hops) o.quat.slerp(home.quat, 1 - Math.exp(-9 * dt));
    if (f.at.y <= to.y) { f.at.y = to.y; if (f.vel.y < -4) this.noise("tap"); f.vel.y *= -0.34; f.vel.x *= 0.5; f.vel.z *= 0.5; f.hops++; }
    o.off.copy(f.at).sub(o.at); o.size = o.sizeGoal;
    if (f.hops > 2) { o.hand = false; this.falls.splice(this.falls.indexOf(f), 1); }           // its spring brings it home the last bit
  }
  room() { return new THREE.Box3(); }
}
