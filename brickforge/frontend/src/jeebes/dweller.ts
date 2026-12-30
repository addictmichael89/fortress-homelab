// Jeebes when there is nothing to put together: he lives on the table itself, on the ground, where he was put down or in the places that were drawn for him.
import * as THREE from "three";
import type { Viewport } from "../viewport/Viewport";
import { LDU, loose } from "../viewport/parts";
import { type Figure, mesh, part, STAND, toss } from "./figure";
import { type Area, away, beside, footprint, onFloor, somewhere, type Spot, under, way, within } from "./floor";
import type { Giant, Zone } from "./giant";
import { Life, rnd, type World } from "./life";
import { breaker, racer } from "./props";

const TALL = 112 * LDU, WIDE = 34;
export type Ride = "walk" | "jump" | "portal" | "skate" | "surf" | "bike" | "car";
const RIDES: Ride[] = ["walk", "jump", "portal", "skate", "surf", "bike", "car"];
interface Left { group: THREE.Group; list: THREE.Object3D[]; forget: () => void; at: Spot }
const MOST_LEFT = 3, MOST_BRICKS = 90;                      // builds of his that may stay, and how big those are

export class Dweller extends Life {
  home: Spot = { x: 0, z: 0 };
  private yaw = 0; private aim: number | null = null; private grow = 1; private still_ = 0; private shut = false; private savedShown: Figure["shown"] | null = null; private last_: Ride | null = null; private left: Left[] = [];
  constructor(readonly him: Giant, world: World, private v: Viewport, private scale: () => number, private areas: () => Area[], private zone: () => Zone) { super(him, world); this.size(); }
  private get box() { return this.v.table.box; }
  private get ground() { const b = this.box; return b.isEmpty() ? 0 : b.min.y; }
  private get foot() { return footprint(this.box, WIDE * this.grow * LDU); }
  /** About a third of the build, times what the person makes of it. */
  size() { const s = this.box.isEmpty() ? new THREE.Vector3(6, 6, 6) : this.box.getSize(new THREE.Vector3()); this.grow = Math.min(40, Math.max(0.45, (s.length() * 0.27 * this.scale()) / TALL)); this.him.high = 170; }
  /** A first place: beside the build, on the side of the eye, where he can be seen. */
  settle(at?: Spot) {
    this.size();
    const drawn = this.areas(), f = this.foot, b = this.box, mid = b.isEmpty() ? new THREE.Vector3() : b.getCenter(new THREE.Vector3());
    let to = at ?? null;
    for (const a of drawn.length ? [...drawn].sort(() => Math.random() - 0.5) : []) if (!to || !within(a.edge, to)) { const p = somewhere(a.edge, f); if (p) { to = p; break; } }
    if (!to) {
      const from = this.v.table.from, z = this.zone(), tries = [0.75, -0.75, 0.4, -0.4, 1.1, -1.1, 0].map((a) => { const x = Math.sin(from + a), y = Math.cos(from + a), s = b.isEmpty() ? new THREE.Vector3(2, 0, 2) : b.getSize(new THREE.Vector3()), edge = Math.min(Math.abs(x) > 1e-3 ? s.x / 2 / Math.abs(x) : Infinity, Math.abs(y) > 1e-3 ? s.z / 2 / Math.abs(y) : Infinity) + this.grow * WIDE * LDU * 1.6; return { x: mid.x + x * edge, z: mid.z + y * edge }; });
      to = tries.find((p) => { this.home = p; this.place(); const o = this.him.on(this.v.lens.camera, this.v.lens.el); return o.x - o.wide / 2 > z.l && o.x + o.wide / 2 < z.r && o.top > z.t && o.top + o.tall < z.b; }) ?? tries[0];
    }
    this.home = beside(f, to); this.yaw = this.eye(); this.place();
  }
  private eye() { const c = this.v.lens.camera.position; return Math.atan2(c.x - this.home.x, c.z - this.home.z); }
  private place() { const f = this.him.floor; f.position.set(this.home.x, this.ground, this.home.z); f.rotation.y = this.yaw; f.scale.setScalar(this.grow); f.updateMatrixWorld(true); }
  /** How far he may walk to either side from here: to the edge of his place, and never into the build. */
  private measure() {
    const mine = this.areas().find((a) => within(a.edge, this.home)), f = this.foot, x = Math.cos(this.yaw), z = -Math.sin(this.yaw), unit = this.grow * LDU;
    let far = 0; for (let k = 8; k <= (mine ? 260 : 90); k += 8) { const free = [1, -1].every((s) => { const p = { x: this.home.x + x * s * k * unit, z: this.home.z + z * s * k * unit }; return !under(f, p) && (!mine || within(mine.edge, p)); }); if (!free) break; far = k; }
    this.him.half = Math.max(4, far);
  }
  /** A free spot of the table, near him, where he and what he builds are both in the picture. Where places are drawn for him he stays in those. */
  protected override async spread() {
    this.rebase(); const { camera, el } = this.v.lens, z = this.zone(), f = this.foot, unit = this.grow * LDU, was = { home: this.home, yaw: this.yaw }, c = this.v.controls.target, drawn = this.areas();
    const front = (p: Spot) => this.box.isEmpty() || (p.x - c.x) * (camera.position.x - c.x) + (p.z - c.z) * (camera.position.z - c.z) > 0;          // behind the build nobody sees him
    /** How much of him, his drawing and his build is in the picture from there; 0 where something stands in the way. */
    const seen = (p: Spot) => {
      if (!front(p)) return 0; this.home = p; this.yaw = this.eye(); this.place(); let n = 0;
      for (const d of [-105, -60, 0, 60, 105]) for (const y of [0, 100]) {
        const v = this.him.floor.localToWorld(new THREE.Vector3(d * LDU, y * LDU, 0)), at = { x: v.x, z: v.z };
        if (under(f, at) || (drawn.length && !drawn.some((a) => within(a.edge, at)))) return 0;
        v.project(camera); const x = ((v.x + 1) / 2) * el.clientWidth, h = ((1 - v.y) / 2) * el.clientHeight; if (x > z.l + 8 && x < z.r - 56 && h > z.t && h < z.b) n++;
      }
      return n;
    };
    let to: Spot | null = null, near = Infinity, best = 0;
    for (let r = 0; r <= 24; r++) for (let k = 0; k < (r ? 28 : 1); k++) { const p = r ? { x: c.x + Math.sin(k * 0.2244) * r * 35 * unit, z: c.z + Math.cos(k * 0.2244) * r * 35 * unit } : was.home, d = away(p, was.home), n = seen(p); if (n > best || (n && n === best && d < near)) { best = n; near = d; to = p; } }
    this.home = was.home; this.yaw = was.yaw; this.place();
    if (to && near > 0) { await this.travel("walk", way(f, was.home, to)); this.rebase(); }
    this.measure();
  }
  protected override roomier() {
    const { camera, el } = this.v.lens, p = this.him.pose, x = (d: number) => ((this.him.floor.localToWorld(new THREE.Vector3((p.x + d) * LDU, 0, p.z * LDU)).project(camera).x + 1) / 2) * el.clientWidth, z = this.zone(), here = x(0);
    return x(40) > here === here < (z.l + z.r) / 2 ? 1 : -1;
  }
  /** Where he ended up is where he lives now. */
  private rebase() { const p = this.him.pose, d = p.x * this.grow * LDU; this.home = beside(this.foot, { x: this.home.x + Math.cos(this.yaw) * d, z: this.home.z - Math.sin(this.yaw) * d }); p.x = 0; p.z = 0; }

  /** False while nothing about him changes, so that the picture may rest. */
  frame(dt: number): boolean {
    if (this.shut) return false;
    if (this.v.hand) this.makeWay(dt);
    const was = JSON.stringify(this.him.face), yaw = this.yaw, t = Math.min(dt, 0.1); this.tick(t);
    const want = this.aim ?? this.eye(), off = Math.atan2(Math.sin(want - this.yaw), Math.cos(want - this.yaw));
    if (this.aim !== null || Math.abs(off) > 0.5) this.still_ = 1; if (Math.abs(off) < 0.02) this.still_ = 0;
    if (this.still_) this.yaw += off * (1 - Math.exp(-(this.aim !== null ? 13 : 5) * t));
    this.place(); this.him.move(t);
    return this.busy || this.him.busy || this.him.settling || !!this.talking || yaw !== this.yaw || was !== JSON.stringify(this.him.face);
  }
  /** Somebody builds by hand: he looks on from behind the work and never stands in front of it. */
  private crowd = 0;
  private makeWay(dt: number) {
    if ((this.crowd += dt) < 0.5 || this.him.pose.y > 4) return; this.crowd = 0;
    const { camera, el } = this.v.lens, at = this.v.controls.target, far = camera.position.distanceTo(at), here = new THREE.Vector3(this.home.x, this.ground, this.home.z), me = this.him.on(camera, el);
    if (camera.position.distanceTo(here) > far + 2 || me.x + me.wide / 2 < 0 || me.x - me.wide / 2 > el.clientWidth) return;
    const back = this.eye() + Math.PI, r = Math.max(14, far * 0.75); this.still(); this.him.puff(0, 50, [25, 15], 8, 0.5); this.home = beside(this.foot, { x: at.x + Math.sin(back + 0.5) * r, z: at.z + Math.cos(back + 0.5) * r }); this.yaw = this.eye(); Object.assign(this.him.pose, { x: 0, y: 30, z: 0 }); this.wake(); void this.go({ y: 0 }, 0.3, "drop").catch(() => {});
  }
  vanish() { this.still(); this.shut = true; this.him.floor.visible = false; for (const l of this.left) l.group.visible = false; }
  arrive(at?: Spot) { this.shut = false; this.him.floor.visible = true; for (const l of this.left) l.group.visible = true; this.settle(at); this.wake(); void this.hello(); }
  /** Pauses the autonomous life while the player walks Jeebes around, then resumes where he was left. */
  pause(on: boolean, at?: Spot, yaw?: number) {
    if (on) {
      this.rebase();
      this.still(); this.shut = true; this.him.floor.visible = true;
      this.savedShown = this.him.shown; this.him.shown = "whole";
      Object.assign(this.him.pose, STAND);
    } else {
      this.shut = false;
      if (this.savedShown) { this.him.shown = this.savedShown; this.savedShown = null; }
      if (at) this.home = beside(this.foot, at);
      if (yaw !== undefined) this.yaw = yaw;
      Object.assign(this.him.pose, STAND);
      this.aim = null; this.still_ = 0;
      this.size(); this.place(); this.measure(); this.him.move(0); this.wake();
    }
  }
  async enter() {
    Object.assign(this.him.pose, { y: 230, x: 0, turn: 0 }); this.feel({ mouth: "wow", eyes: "wide" }); await this.go({ y: 0, armR: 2.6, armL: 2.6 }, 0.42, "drop"); this.w.sound("drop"); this.him.puff(0, 4, [71, 72, 14], 9, 0.5);
    await this.go({ squash: 0.16, armR: 0.4, armL: 0.4 }, 0.1, "snap"); this.feel({ mouth: "grin", tilt: 0.4 }); await this.go({ squash: 0, armR: 0, armL: 0 }, 0.2); this.w.say("hello"); await this.wave();
  }

  // ---- in somebody's hand: he hangs over the spot of the table that is pointed at, and that is where he lands
  private finger: { x: number; y: number } | null = null; private up_ = 0; private moved = 0;
  grab() { this.rebase(); this.finger = null; this.up_ = 26; super.grab(); this.aim = null; }
  hold(at: { x: number; y: number }) { this.finger = at; }
  protected carry(_: { x: number; y: number }, k: number) {
    if (!this.finger) return;
    const b = this.box, mid = b.isEmpty() ? new THREE.Vector3() : b.getCenter(new THREE.Vector3()), to = beside(this.foot, onFloor(this.finger, this.v.lens, this.ground, mid, b.getSize(new THREE.Vector3()).length() * 2.5 + 30)), p = this.him.pose, c = this.v.lens.camera.position;
    const old = { ...this.home }; this.home = { x: old.x + (to.x - old.x) * k, z: old.z + (to.z - old.z) * k }; this.up_ = Math.min(175, this.up_ + 1.4);
    p.x += -p.x * k; p.y += (this.up_ - p.y) * k * 0.6;
    const face = Math.atan2(c.x - this.home.x, c.z - this.home.z); this.yaw = face; this.moved = ((this.home.x - old.x) * Math.cos(face) - (this.home.z - old.z) * Math.sin(face)) / (this.grow * LDU);
  }
  protected drift(_: number, dt: number) { return this.moved / Math.max(dt, 0.001); }
  /** He stays where he fell. */
  protected async back() { this.rebase(); this.measure(); this.w.home(); }

  // ---- his day
  protected async scene() {
    this.rebase(); this.aim = null; this.measure();
    const drawn = this.areas(), here = drawn.find((a) => within(a.edge, this.home)), others = drawn.filter((a) => a !== here);
    if (!this.ordered && this.him.shown === "whole" && others.length && Math.random() < (here ? 0.4 : 1)) {
      this.busy = true; const mine = this.turn;
      try { await this.travel(this.next()); } catch { /* somebody wanted something else */ }
      if (mine === this.turn) { this.end(); this.rest = rnd(0.6, 2.5); }
      return;
    }
    if (!this.ordered && this.left.length && Math.random() < 0.16) { const mine = this.turn; this.busy = true; try { await this.tidy(); } catch { /* interrupted */ } if (mine === this.turn) { this.end(); this.rest = rnd(1, 4); } return; }
    await super.scene();
  }
  private next(): Ride { const can = RIDES.filter((r) => r !== this.last_); return (this.last_ = can[Math.floor(Math.random() * can.length)]); }
  protected skate() { return this.travel("skate"); } protected surf() { return this.travel("surf"); } protected bike() { return this.travel("bike"); } protected car() { return this.travel("car"); } protected portal() { return this.travel("portal"); }
  /** Where to: another of his places, or when there is just one or none, a ride that ends where it began. */
  private goal(): Spot[] {
    const f = this.foot, drawn = this.areas(), others = drawn.filter((a) => !within(a.edge, this.home)).sort(() => Math.random() - 0.5);
    for (const a of others) { const p = somewhere(a.edge, f); if (p) return way(f, this.home, p); }
    if (drawn.length) { const p = somewhere(drawn[0].edge, f), q = somewhere(drawn[0].edge, f); return p && q ? [...way(f, this.home, p), ...way(f, p, q).slice(1)] : [this.home]; }
    const r = this.grow * 150 * LDU, a = this.eye(), at = (s: number, d: number) => beside(f, { x: this.home.x + Math.sin(a + s) * r * d, z: this.home.z + Math.cos(a + s) * r * d }), stops = [this.home, at(1.4, 1), at(0, 0.8), at(-1.4, 1), this.home];
    return stops.slice(1).reduce<Spot[]>((all, p, k) => [...all, ...way(f, stops[k], p).slice(1)], [this.home]);
  }
  private async travel(how: Ride, path = (this.rebase(), this.goal())) {
    const p = this.him.pose, end = path[path.length - 1];
    if (path.length < 2) return;
    if (how === "portal") return this.through(end);
    const long = path.slice(1).reduce((n, q, k) => n + away(path[k], q), 0) / (this.grow * LDU), fast = { walk: 95, jump: 210, skate: 300, surf: 210, bike: 260, car: 360 }[how];
    if (long < 8) return;
    const thing = how === "walk" || how === "jump" ? null : await this.vehicle(how);
    if (thing) { this.w.say(how === "car" ? "drive" : how, how === "car" ? "You drive your own LEGO car over the table." : ""); this.w.sound("snap"); await this.hop(24); await this.go({ y: thing.seat, turn: thing.side, ...thing.sit }, 0.2); }
    this.feel({ mouth: "grin", tilt: 0.4 });
    let far = 0, leg = 1, done = 0, speed = 0, puff = 0; const legs = path.slice(1).map((q, k) => away(path[k], q)), all = legs.reduce((a, b) => a + b, 0), unit = this.grow * LDU;
    const off = this.each((dt) => {
      const rest = (all - far) / unit; speed = Math.min(fast, speed + fast * 2.2 * dt, 40 + rest * 3.2); far = Math.min(all, far + speed * unit * dt);
      while (leg < legs.length && far - done > legs[leg - 1]) { done += legs[leg - 1]; leg++; }
      const a = path[leg - 1], b = path[leg], t = legs[leg - 1] ? Math.min(1, (far - done) / legs[leg - 1]) : 1;
      this.home = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }; if (away(a, b) > 1e-3) this.aim = Math.atan2(-(b.z - a.z), b.x - a.x);
      thing?.run(dt, speed); if (thing && (puff -= dt) < 0) { puff = 0.2; this.him.puff(-24, 3, how === "surf" ? [15, 322] : [71, 15], 2, 0.2); }
    });
    if (how === "walk") for (let k = 0; far < all - 1e-4; k++) { const a = k % 2 ? 1 : -1; void this.go({ turn: Math.PI / 2 }, 0.14, "soft").catch(() => 0); await this.stride(a, 0.26, 0); }
    else if (how === "jump") while (far < all - 1e-4) { await this.go({ turn: Math.PI / 2, squash: 0.12, armR: -0.7, armL: -0.7 }, 0.09, "snap"); this.w.sound("boing"); await this.go({ y: 60, squash: -0.05, armR: 2.7, armL: 2.7, lean: 0.2 }, 0.24, "snap"); await this.go({ y: 0, lean: 0, armR: 0.4, armL: 0.4 }, 0.2, "drop"); this.w.sound("tap"); }
    else for (let k = 0; far < all - 1e-4; k++) {
      await this.go(thing!.pose(k), 0.26);
      if (how === "skate" && k % 4 === 3 && all - far > 120 * unit) { this.w.sound("boing"); await this.go({ y: thing!.seat + 46, armR: 2.7, armL: 2.7 }, 0.24, "snap"); await this.go({ y: thing!.seat }, 0.2, "drop"); this.w.sound("tap"); }
    }
    off(); this.home = end; this.aim = null;
    if (thing) { this.him.scene.attach(thing.group); this.him.fling(thing.group, new THREE.Vector3(6, 6, 0)); this.w.sound("tumble"); }
    await this.go({ y: 0, turn: 0, lean: 0, roll: 0, legR: 0, legL: 0, armR: 0, armL: 0, headTurn: 0 }, 0.28); await this.wave(); p.x = 0;
  }
  /** What he rides, out of real parts. It stands under him and points the way he goes. */
  private async vehicle(how: Ride): Promise<{ group: THREE.Group; seat: number; side: number; sit: Partial<Record<"legR" | "legL" | "armR" | "armL" | "lean", number>>; pose: (k: number) => Partial<Record<"armR" | "armL" | "lean" | "roll" | "legR" | "legL" | "headRoll", number>>; run: (dt: number, speed: number) => void }> {
    const mine = this.turn, group = new THREE.Group(), body = new THREE.Group(), wheels: THREE.Object3D[] = []; group.add(body);
    const flat = async (id: string, color: number) => { const g = await part(id, color), o = new THREE.Group(); o.add(g); const b = new THREE.Box3().setFromObject(o), s = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3()); g.position.sub(new THREE.Vector3(c.x, b.min.y, c.z)); if (s.z > s.x) o.rotation.y = Math.PI / 2; return { o, long: Math.max(s.x, s.z) / LDU, high: s.y / LDU }; };
    const colors = [4, 14, 25, 27, 322, 2], paint = colors[Math.floor(Math.random() * colors.length)]; let seat = 0, wave: Awaited<ReturnType<typeof breaker>> | null = null;
    if (how === "skate" || how === "surf") { const b = await flat(how === "skate" ? "42511c01" : "90397", paint); body.add(b.o); seat = how === "skate" ? b.high * 0.75 : 12; if (how === "surf") { body.position.y = 8 * LDU; body.rotation.z = 0.1; wave = await breaker(); group.add(wave.group); } }
    else if (how === "bike") { const b = await flat("36934", paint); b.o.position.y = 7 * LDU; body.add(b.o); for (const x of [-1, 1]) { const w = new THREE.Group(), g = await part("92851", 0); const c = new THREE.Box3().setFromObject(g), m = c.getCenter(new THREE.Vector3()), s = c.getSize(new THREE.Vector3()); g.position.sub(m); if (s.x < s.z) { const q = new THREE.Group(); q.add(g); q.rotation.y = Math.PI / 2; w.add(q); } else w.add(g); w.position.set(x * b.long * 0.34 * LDU, (Math.max(s.x, s.y, s.z) / 2), 0); body.add(w); wheels.push(w); } seat = 13; }
    else {
      const r = await racer(paint); body.add(r.body); wheels.push(...r.wheels);
      seat = 24;
    }
    if (mine !== this.turn) { toss(group); throw new Error("too late"); }
    this.bring(group, 0, 0); let t = 0; const round = how === "bike" ? 14 : 17;
    return {
      group, seat, side: how === "skate" || how === "surf" ? 1.1 : Math.PI / 2,
      sit: how === "car" ? { legR: Math.PI / 2, legL: Math.PI / 2, armR: 1.2, armL: 1.2 } : how === "bike" ? { legR: 0.9, legL: 0.5, armR: 1.35, armL: 1.35, lean: 0.12 } : { legR: 0.25, legL: -0.25, armR: 1, armL: 1, lean: 0.1 },
      pose: (k) => how === "car" ? { armR: 1.1 + (k % 2) * 0.25, armL: 1.35 - (k % 2) * 0.25, headRoll: k % 2 ? 0.06 : -0.06 } : how === "bike" ? { legR: k % 2 ? 1.2 : 0.35, legL: k % 2 ? 0.35 : 1.2 } : { armR: rnd(0.8, 1.9), armL: rnd(0.8, 1.9), roll: rnd(-0.1, 0.1) },
      run: (dt, speed) => { t += dt; for (const w of wheels) w.rotation.z -= (speed / round) * dt; wave?.run(t, Math.min(1, t / 0.9)); if (how === "surf") body.rotation.x = Math.sin(t * 3) * 0.08; },
    };
  }
  protected free(x: number, z: number) {
    const u = this.grow * LDU, c = Math.cos(this.yaw), n = Math.sin(this.yaw), p = { x: this.home.x + (x * c + z * n) * u, z: this.home.z + (z * c - x * n) * u }, mine = this.areas().find((a) => within(a.edge, this.home));
    return !under(this.foot, p) && (!mine || within(mine.edge, p));
  }
  /** One long ride over the whole table: into a portal on a skateboard, out of the next one on a wave, and on. */
  protected async line() {
    this.rebase();
    const f = this.foot, p = this.him.pose, unit = this.grow * LDU, mine = this.turn, from = { ...this.home }, drawn = this.areas(), legs = Math.floor(rnd(4, 8)), stud = await loose("6141"), kinds: Ride[] = ["skate", "surf", "skate", "bike", "surf"], start = Math.floor(rnd(0, kinds.length)); if (mine !== this.turn) return;
    const gate = (color: number, at: Spot, way: number) => { const g = new THREE.Group(), side = new THREE.Vector3(); for (let k = 0; k < 28; k++) { const m = mesh(stud.list, k % 3 ? color : 15); m.rotation.x = Math.PI / 2; g.add(m); } g.position.set(at.x, this.ground, at.z); side.set(Math.sin(way), 0, Math.cos(way)); g.rotation.y = way; g.scale.setScalar(0.01); this.v.add(g); this.prop({ clear: () => toss(g) }); let t = 0; const w = color === 25 ? 1 : -1; this.each((dt) => { t += dt; g.scale.setScalar(Math.max(0.01, Math.min(1, t / 0.3) * this.grow)); g.children.forEach((m, k) => { const q = (k / 28) * Math.PI * 2 + w * t * 2.6; m.position.set(Math.cos(q) * 40 * LDU, (66 + Math.sin(q) * 64) * LDU, 0); }); }); return g; };
    /** A straight stretch across his view, clear of the build. */
    const stretch = (): [Spot, Spot] => {
      const eye = this.eye();
      for (let n = 0; n < 30; n++) {
        const c = drawn.length ? somewhere(drawn[Math.floor(Math.random() * drawn.length)].edge, f) ?? from : beside(f, { x: from.x + rnd(-150, 150) * unit, z: from.z + rnd(-150, 150) * unit }), a = eye + rnd(-0.6, 0.6), s = Math.random() < 0.5 ? 1 : -1, r = rnd(110, 170) * unit * (1 - n / 45), A = { x: c.x - Math.cos(a) * r * s, z: c.z + Math.sin(a) * r * s }, B = { x: c.x + Math.cos(a) * r * s, z: c.z - Math.sin(a) * r * s };
        if (way(f, A, B).length === 2 && !under(f, A) && !under(f, B) && (!drawn.length || drawn.some((d) => within(d.edge, A) && within(d.edge, B)))) return [A, B];
      }
      const r = 60 * unit; return [{ x: from.x - Math.cos(eye) * r, z: from.z + Math.sin(eye) * r }, { x: from.x + Math.cos(eye) * r, z: from.z - Math.sin(eye) * r }];
    };
    this.w.say("line"); this.feel({ mouth: "grin", tilt: 0.4 });
    for (let k = 0, thing: Awaited<ReturnType<Dweller["vehicle"]>> | null = null; k < legs; k++) {
      const how = kinds[(start + k) % kinds.length], [a, b] = k ? stretch() : [this.home, stretch()[1]] as [Spot, Spot], path = way(f, a, b), last = k === legs - 1, head = Math.atan2(-(path[path.length - 1].z - path[path.length - 2].z), path[path.length - 1].x - path[path.length - 2].x), next = await this.vehicle(how); if (mine !== this.turn) return;
      if (thing) { toss(thing.group); } thing = next; this.home = { ...a }; const first = Math.atan2(-(path[1].z - a.z), path[1].x - a.x);
      const out = k ? gate(322, a, first + Math.PI / 2) : null, into = last ? null : gate(25, b, head + Math.PI / 2);
      if (k) { this.yaw = this.aim = first; Object.assign(p, { size: 0.05, y: thing.seat, turn: thing.side, ...thing.sit }); this.w.sound("bonk"); thing.group.scale.setScalar(0.05); } else { this.aim = first; this.w.sound("snap"); await this.hop(24); await this.go({ y: thing.seat, turn: thing.side, ...thing.sit }, 0.2); }
      const parts = path.slice(1).map((q, n) => away(path[n], q)), all = parts.reduce((x, y) => x + y, 0), fast = how === "surf" ? 230 : 300; let far = 0, speed = k ? fast : 60; const ride = thing;
      const off = this.each((dt) => {
        speed = Math.min(fast, speed + 420 * dt, last ? 45 + ((all - far) / unit) * 3 : fast); far = Math.min(all, far + speed * unit * dt); let n = 0, d = far; while (n < parts.length - 1 && d > parts[n]) d -= parts[n++];
        const s = path[n], e = path[n + 1], t = parts[n] ? Math.min(1, d / parts[n]) : 1; this.home = { x: s.x + (e.x - s.x) * t, z: s.z + (e.z - s.z) * t }; if (parts[n] > 1e-3) this.aim = Math.atan2(-(e.z - s.z), e.x - s.x);
        const grown = Math.min(k ? Math.min(1, 0.05 + far / unit / 34) : 1, last ? 1 : Math.max(0.05, Math.min(1, (all - far) / unit / 30))); p.size = grown; ride.group.scale.setScalar(grown); ride.run(dt, speed);
      });
      for (let n = 0; far < all - 1e-4; n++) { await this.go(ride.pose(n), 0.24); if (how === "skate" && n % 3 === 1 && (all - far) / unit > 130) { this.w.sound("boing"); const spin = p.turn; void this.go({ turn: spin + Math.PI * 2 }, 0.44, "line").catch(() => 0); await this.go({ y: ride.seat + 52, armR: 2.7, armL: 2.7 }, 0.24, "snap"); await this.go({ y: ride.seat }, 0.2, "drop"); p.turn = spin; this.w.sound("tap"); } }
      off(); if (out) out.visible = false;
      if (into) { this.w.sound("win"); p.size = 0; ride.group.visible = false; await this.wait(0.12); into.visible = false; }
      else { this.home = beside(f, b); this.aim = null; this.him.fling(ride.group, new THREE.Vector3(6, 6, 0)); this.w.sound("tumble"); }
    }
    p.size = 1; await this.go({ y: 0, turn: 0, lean: 0, roll: 0, legR: 0, legL: 0, armR: 0, armL: 0, headTurn: 0, headRoll: 0 }, 0.28); this.feel({ mouth: "grin", eyes: "happy" }); await this.wave(); p.x = 0;
  }
  /** In at one ring of studs and out at another. */
  private async through(to: Spot) {
    const mine = this.turn, stud = await loose("6141"); if (mine !== this.turn) return;
    const ring = (color: number, at: Spot) => { const g = new THREE.Group(); for (let k = 0; k < 26; k++) { const m = mesh(stud.list, k % 3 ? color : 15), a = (k / 26) * Math.PI * 2; m.position.set(Math.cos(a) * 34 * LDU, (62 + Math.sin(a) * 60) * LDU, 0); m.rotation.x = Math.PI / 2; g.add(m); } g.position.set(at.x, this.ground, at.z); g.rotation.y = Math.atan2(this.v.lens.camera.position.x - at.x, this.v.lens.camera.position.z - at.z); g.scale.setScalar(0.01); this.v.add(g); this.prop({ clear: () => toss(g) }); return g; };
    const a = ring(25, this.home), b = ring(322, to); let t = 0; const off = this.each((dt) => { t += dt; const s = Math.min(1, t / 0.3) * this.grow; for (const [g, w] of [[a, 1], [b, -1]] as const) { g.scale.setScalar(Math.max(0.01, s)); g.children.forEach((m, k) => { const q = (k / 26) * Math.PI * 2 + w * t * 2.4; m.position.set(Math.cos(q) * 34 * LDU, (62 + Math.sin(q) * 60) * LDU, 0); }); } });
    this.w.say("portal"); this.w.sound("win"); this.feel({ mouth: "wow", eyes: "wide" }); await this.wait(0.6); this.feel({ mouth: "grin", tilt: 0.6 });
    await this.go({ z: 34 }, 0.2); await this.go({ turn: Math.PI, armR: -0.6, armL: -0.6, squash: 0.12 }, 0.2, "snap"); this.w.sound("boing"); await this.go({ z: 0, y: 14, squash: 0, size: 0.05, armR: 2.7, armL: 2.7 }, 0.26, "snap");
    this.him.puff(0, 60, [25, 15], 12, 0.6); this.him.pose.size = 0; await this.wait(0.35);
    this.home = to; this.yaw = this.eye(); Object.assign(this.him.pose, { turn: 0, z: 0, y: 14 }); this.him.puff(0, 60, [322, 15], 12, 0.6); this.w.sound("bonk");
    await this.go({ size: 1, z: 40, y: 20 }, 0.24, "snap"); await this.go({ y: 0, armR: 0.5, armL: 0.5 }, 0.16, "drop"); this.w.sound("tap"); await this.wait(0.4); off();
    const d = 40 * this.grow * LDU; this.home = beside(this.foot, { x: to.x + Math.sin(this.yaw) * d, z: to.z + Math.cos(this.yaw) * d }); this.him.pose.z = 0; toss(a); toss(b); await this.go({ armR: 0, armL: 0 }, 0.2);
  }

  // ---- what he built stays for a while, or not
  protected stays(got: { group: THREE.Group; list: THREE.Object3D[]; forget: () => void }): boolean {
    if (got.list.length > MOST_BRICKS || this.left.length >= MOST_LEFT || Math.random() < 0.45) return false;
    this.v.stand(got.group); this.left.push({ ...got, at: { x: got.group.position.x, z: got.group.position.z } }); return true;
  }
  /** He goes back to something he left, and it goes to pieces. */
  private async tidy() {
    const l = this.left[Math.floor(Math.random() * this.left.length)], f = this.foot, near = beside(f, { x: l.at.x + Math.sin(this.eye()) * this.grow * 50 * LDU, z: l.at.z + Math.cos(this.eye()) * this.grow * 50 * LDU }), path = way(f, this.home, near);
    this.feel({ mouth: "smirk", tilt: 0.8 });
    for (const [k, b] of path.slice(1).entries()) { const a = path[k], n = Math.max(1, Math.round(away(a, b) / (this.grow * LDU) / 27)); this.aim = Math.atan2(-(b.z - a.z), b.x - a.x); for (let i = 1; i <= n; i++) { const s = i % 2 ? 1 : -1; void this.go({ turn: Math.PI / 2 }, 0.18, "soft").catch(() => 0); let t = i - 1; const off = this.each((dt) => { t = Math.min(i, t + dt / 0.2); this.home = { x: a.x + ((b.x - a.x) * t) / n, z: a.z + ((b.z - a.z) * t) / n }; }); await this.stride(s, 0.2, 0); off(); this.home = { x: a.x + ((b.x - a.x) * i) / n, z: a.z + ((b.z - a.z) * i) / n }; } }
    this.aim = null; await this.go({ turn: Math.PI, legR: -0.7, legL: 0, y: 0 }, 0.25); await this.go({ legR: 1.4, lean: -0.3 }, 0.12, "snap"); this.w.sound("apart"); this.w.sound("tumble");
    this.left = this.left.filter((x) => x !== l); this.him.scene.attach(l.group); for (const m of [...l.list]) this.him.fling(m, new THREE.Vector3(rnd(-9, 9), rnd(3, 14), rnd(-12, -2))); l.forget();
    await this.go({ legR: 0, lean: 0, turn: 0 }, 0.25);
  }
  close() { this.gone = true; this.stop(); for (const l of this.left) l.forget(); this.left = []; this.him.floor.removeFromParent(); this.him.close(); }
}
