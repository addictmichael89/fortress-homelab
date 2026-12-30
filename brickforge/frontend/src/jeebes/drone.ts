// Who builds when Jeebes is not there: a drone out of real bricks that lifts every piece off the table and lowers it into place.
import * as THREE from "three";
import type { Viewport, Worker } from "../viewport/Viewport";
import { LDU } from "../viewport/parts";
import { hurry } from "./giant";
import { part, toss } from "./figure";

const HOOK = 60, WIDE = 210;                                // how far the hook hangs below it, and how wide it is, in its own units
/** part, colour, right, up, back, turned */
const FRAME: [string, number, number, number, number, number][] = [
  ["3460", 14, 0, 0, 0, Math.PI / 4], ["3460", 14, 0, -8, 0, -Math.PI / 4], ["4032b", 0, 0, 8, 0, 0], ["4740", 47, 0, 16, 0, 0], ["6141", 36, 0, 24, 0, 0],
  ["4032b", 71, 0, -16, 0, 0], ["3062b", 72, 0, -24, 0, 0], ["6141", 46, 0, -48, 0, 0]];
const TIP = 70 * Math.SQRT1_2;
const TIPS: [number, number, number][] = [[TIP, 8, TIP], [-TIP, 8, -TIP], [TIP, 0, -TIP], [-TIP, 0, TIP]];

export class Drone implements Worker {
  readonly body = new THREE.Group();
  private air = new THREE.Group(); private props: THREE.Group[] = []; private lamp = new THREE.PointLight("#ff3b30", 0, 30);
  private jobs: { from: THREE.Vector3; to: () => THREE.Vector3; t: number; long: number; done: (ok: boolean) => void }[] = [];
  private grow = 1; private t = 0; private turn = 0; private last = new THREE.Vector3(); private tilt = new THREE.Vector2(); private out: { v: THREE.Vector3; spin: THREE.Vector3; left: number; done: () => void } | null = null;
  readonly lane = 0;
  constructor(private v: Viewport, private quick: () => number, private far: () => { down: number; all: number }) { this.body.add(this.air); this.air.add(this.lamp); }
  async make() {
    const at = (o: THREE.Object3D, x: number, y: number, z: number, turn = 0) => { o.position.set(x * LDU, y * LDU, z * LDU); o.rotation.y = turn; return o; };
    for (const [id, color, x, y, z, turn] of FRAME) this.air.add(at(await part(id, color), x, y, z, turn));
    for (const [n, [x, y, z]] of TIPS.entries()) {
      for (let h = y; h <= 8; h += 8) this.air.add(at(await part("6141", 0), x, h, z));
      const p = new THREE.Group(); p.add(await part("2479", n % 2 ? 72 : 4)); this.air.add(at(p, x, 16, z)); this.props.push(p);
    }
    this.lamp.position.y = 30 * LDU;
    const s = this.v.table.box.getSize(new THREE.Vector3()); this.grow = Math.min(12, Math.max(0.3, (Math.max(s.x, s.y, s.z) * 0.3) / (WIDE * LDU))); this.body.scale.setScalar(this.grow);
    this.body.position.copy(this.rest()).y += 60 * this.grow; this.last.copy(this.body.position);
  }
  private rest() { const b = this.v.table.box, m = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3()); return new THREE.Vector3(m.x + Math.sin(this.t * 0.6) * s.x * 0.3, b.max.y + (HOOK + 40) * LDU * this.grow + 1, m.z + Math.cos(this.t * 0.45) * s.z * 0.3); }
  get haste() { return hurry(this.far()); }
  room() { const b = this.v.table.box, r = (WIDE / 2) * LDU * this.grow; return b.expandByVector(new THREE.Vector3(r * 0.4, 0, r * 0.4)).expandByPoint(new THREE.Vector3(0, b.max.y + (HOOK + 50) * LDU * this.grow, 0).setX((b.min.x + b.max.x) / 2).setZ((b.min.z + b.max.z) / 2)); }
  private hook = () => this.body.position.clone().add(new THREE.Vector3(0, -HOOK * LDU * this.grow, 0));
  /** Flies there; false when it was called off on the way. */
  private fly(to: () => THREE.Vector3, long: number) { for (const j of this.jobs.splice(0)) j.done(false); return new Promise<boolean>((done) => this.jobs.push({ from: this.body.position.clone(), to, t: 0, long, done })); }
  private run = 0;
  stop() { this.run++; for (const j of this.jobs.splice(0)) j.done(false); }
  async work(ids: string[]) {
    this.stop(); const mine = this.run, haste = this.haste, per = haste > 1.8 || ids.length < 7 ? 1 : 2, up = HOOK * LDU * this.grow, landing: Promise<void>[] = [], pace = Math.min(2.4, haste);
    for (let k = 0; k < ids.length; k += per) {
      const some = ids.slice(k, k + per), lies = this.v.lies(some[0]), goal = this.v.middle(some[0]);
      if (!lies || !goal) continue;
      if (!(await this.fly(() => lies.clone().setY(lies.y + up + 1.6 * this.grow + 0.6), (0.3 + Math.min(0.35, lies.distanceTo(this.body.position) * 0.008)) / pace)) || mine !== this.run) return;
      const held = Promise.all(some.map((id, n) => this.v.reach(id, () => this.hook().add(new THREE.Vector3(0, -0.5 - n * 0.6, 0)), 0.24 / pace)));
      await held; if (mine !== this.run) return;
      if (!(await this.fly(() => goal.clone().setY(goal.y + up + 1.4 + this.grow), (0.42 + Math.min(0.4, lies.distanceTo(goal) * 0.01)) / pace)) || mine !== this.run) return;
      landing.push(...some.map((id) => this.v.put(id, 0.5 / pace)));
    }
    await Promise.all(landing);
  }
  frame(dt: number) {
    const t = Math.min(dt, 0.1); this.t += t; const p = this.body.position;
    for (const [n, o] of this.props.entries()) o.rotation.y += (n % 2 ? -1 : 1) * t * (this.out ? 9 : 34);
    this.lamp.intensity = Math.sin(this.t * 6) > 0.4 ? 5 * this.grow * this.grow : 0; this.lamp.distance = 12 * this.grow;
    if (this.out) {
      const o = this.out; o.v.y -= 9 * this.grow * t; p.addScaledVector(o.v, t); this.air.rotation.x += o.spin.x * t; this.air.rotation.y += o.spin.y * t; this.air.rotation.z += o.spin.z * t;
      if ((o.left -= t) <= 0) { this.out = null; o.done(); } return;
    }
    const j = this.jobs[0];
    if (j) { j.t = Math.min(1, j.t + (t * this.quick()) / j.long); const e = j.t * j.t * (3 - 2 * j.t), to = j.to(), far = j.from.distanceTo(to); p.copy(j.from).lerp(to, e).y += Math.sin(e * Math.PI) * far * 0.12; if (j.t >= 1) { this.jobs.shift(); j.done(true); } }
    else p.lerp(this.rest(), 1 - Math.exp(-1.6 * t));
    const go = p.clone().sub(this.last).divideScalar(Math.max(t, 0.001) * this.grow * 12); this.last.copy(p);
    this.tilt.lerp(new THREE.Vector2(THREE.MathUtils.clamp(go.x, -0.5, 0.5), THREE.MathUtils.clamp(go.z, -0.5, 0.5)), 1 - Math.exp(-7 * t)); this.turn += t * 0.15;
    this.air.rotation.set(this.tilt.y, this.turn, -this.tilt.x, "XZY"); this.air.position.y = Math.sin(this.t * 3.1) * 2 * LDU;
  }
  enter() { return this.fly(() => this.rest(), 0.9).then(() => {}); }
  async leave() { this.stop(); const high = this.body.position.clone().add(new THREE.Vector3(0, 40 * this.grow, 0)); await this.fly(() => high, 0.9); }
  /** Kicked out: it tumbles off through the air. */
  thrown(from: THREE.Vector3) { this.stop(); const v = this.body.position.clone().sub(from).setY(0).normalize().multiplyScalar(26 * this.grow); v.y = 12 * this.grow; return new Promise<void>((done) => { this.out = { v, spin: new THREE.Vector3(9, 4, 13), left: 1.5, done }; }); }
  close() { this.stop(); this.body.removeFromParent(); for (const o of [...this.air.children]) { if (this.props.includes(o as THREE.Group)) for (const c of [...o.children]) toss(c); toss(o); } }
}
