// Jeebes at the size of the build: he stands beside it, takes the real bricks off the table and presses them in, one after another.
import * as THREE from "three";
import type { Viewport, Worker } from "../viewport/Viewport";
import { LDU } from "../viewport/parts";
import { Figure } from "./figure";
import { type Area, beside, footprint, onFloor, somewhere, type Spot } from "./floor";
import { Gone, Life, rnd, type World } from "./life";

const TALL = 112 * LDU, WIDE = 34;                         // how tall he is at size 1, and half the room he takes, in his own units

export class Giant extends Figure {
  constructor(readonly floor: THREE.Group) { super(floor); }
  /** Where his head and feet are on the screen, in pixels. */
  on(camera: THREE.Camera, el: HTMLElement) {
    const p = this.pose, w = el.clientWidth, h = el.clientHeight, spot = (y: number) => { const v = this.floor.localToWorld(new THREE.Vector3(p.x, p.y + y, p.z).multiplyScalar(LDU)).project(camera); return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h }; };
    const head = spot(108), feet = spot(0), tall = Math.max(30, feet.y - head.y);
    return { x: (head.x + feet.x) / 2, top: head.y, tall, wide: tall * 0.52 };
  }
  /** All of him on the screen, in pixels: hat, raised arms and what is in his hands too. */
  outline(camera: THREE.Camera, el: HTMLElement) {
    const w = el.clientWidth, h = el.clientHeight, out = { l: Infinity, t: Infinity, r: -Infinity, b: -Infinity }, box = new THREE.Box3(), c = new THREE.Vector3();
    this.floor.updateMatrixWorld(true);
    const add = (o: THREE.Object3D) => {
      if (!(o instanceof THREE.Mesh)) return;
      if (o instanceof THREE.InstancedMesh) { if (!o.boundingBox) o.computeBoundingBox(); box.copy(o.boundingBox!); } else { if (!o.geometry.boundingBox) o.geometry.computeBoundingBox(); box.copy(o.geometry.boundingBox!); }
      if (box.isEmpty()) return;
      for (let k = 0; k < 8; k++) {
        c.set(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z).applyMatrix4(o.matrixWorld).project(camera);
        if (c.z > 1) continue;
        const x = ((c.x + 1) / 2) * w, y = ((1 - c.y) / 2) * h; out.l = Math.min(out.l, x); out.r = Math.max(out.r, x); out.t = Math.min(out.t, y); out.b = Math.max(out.b, y);
      }
    };
    this.root.traverseVisible(add); this.shows?.traverseVisible(add);
    return out;
  }
  hit(x: number, y: number, camera: THREE.Camera, el: HTMLElement) { return this.under(x, y, el, camera); }
}

/** Small builds are taken brick by brick. For big ones they warm up and then race, so that even thousands of bricks are done in some minutes. */
export const hurry = ({ down, all }: { down: number; all: number }) => 1 + Math.max(0, all / Math.min(1.6 * all, 60 + all * 0.2) * 1.05 - 1) * Math.min(1, down / 24);
/** A piece of the screen in pixels. */
export interface Zone { l: number; t: number; r: number; b: number }

/** What he does while the big one goes together. */
export class Foreman extends Life implements Worker {
  private angle = 0;
  private grow = 1;
  private busyHands = false;
  protected breaks = 70;
  constructor(readonly him: Giant, world: World, private v: Viewport, private scale: () => number, private paused: () => boolean, private quick: () => number, private far: () => { down: number; all: number }, private zone: () => Zone, private threw: () => Promise<void>, private areas: () => Area[]) {
    super(him, world);
    this.size();
    this.angle = v.table.from + 0.95;
    this.pickPlace();
    this.stand();
  }
  /** As tall as the build, or as nearly half its length for something long and flat; `scale` is what the person makes of it. */
  size() {
    const s = this.v.table.box.getSize(new THREE.Vector3());
    this.grow = Math.min(40, Math.max(0.8, Math.max(s.y * 1.05, Math.max(s.x, s.z) * 0.45) / TALL) * this.scale());
    this.him.half = 90; this.him.high = 120;
  }
  get haste() { return hurry(this.far()); }
  get lane() { return this.grow * WIDE * 2 * LDU + 0.6; }
  /** Where he was put down, or a place that was drawn for him: he works from there. Without either he walks round the build. */
  private placed: Spot | null = null;
  get where(): Spot { return { x: this.him.floor.position.x, z: this.him.floor.position.z }; }
  private get foot() { return footprint(this.v.table.box, this.grow * this.less * WIDE * LDU); }
  private pickPlace() { const all = this.areas(), a = all[Math.floor(Math.random() * all.length)]; this.placed = a ? somewhere(a.edge, this.foot) : null; }
  /** On the path around the build, at the angle he has now. */
  private stand() {
    if (this.placed) { const box = this.v.table.box, c = box.getCenter(new THREE.Vector3()), p = beside(this.foot, this.placed); this.post.set(p.x, box.isEmpty() ? 0 : box.min.y, p.z); this.angle = Math.atan2(p.x - c.x, p.z - c.z); this.him.floor.rotation.y = this.angle; return; }
    const b = this.v.table.box, mid = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3()), x = Math.sin(this.angle), z = Math.cos(this.angle);
    const edge = Math.min(Math.abs(x) > 1e-3 ? s.x / 2 / Math.abs(x) : Infinity, Math.abs(z) > 1e-3 ? s.z / 2 / Math.abs(z) : Infinity), far = Math.min(edge, Math.hypot(s.x, s.z) / 2) + this.grow * WIDE * LDU + 0.3;
    this.post.set(mid.x + x * far, b.isEmpty() ? 0 : b.min.y, mid.z + z * far);
    this.him.floor.rotation.y = this.angle;
  }
  /** His post beside the build, how far he stands from it now, and how much smaller he is to fit in his space. */
  private post = new THREE.Vector3(); private apart = new THREE.Vector3(); private less = 1; private roam = false;
  /** He never works out of sight: when his post is off the screen or outside the space that was drawn for him, he comes as near to it as he can. */
  private keep(dt: number) {
    const f = this.him.floor, k = 1 - Math.exp(-14 * dt), { camera, el } = this.v.lens, z = this.zone(), want = new THREE.Vector3(), b = this.v.table.box, ray = new THREE.Raycaster();
    if (this.placed && !this.roam) { this.apart.set(0, 0, 0); f.position.copy(this.post); f.scale.setScalar(this.grow * this.less); return; }
    let less = 1; const p = this.him.pose, y = p.y; p.y = 0; f.position.copy(this.post); f.scale.setScalar(this.grow);
    for (let n = 0; n < 4; n++) {
      const at = this.him.on(camera, el), feet = at.top + at.tall, wide = Math.min(at.wide, z.r - z.l), x = Math.min(z.r - wide / 2, Math.max(z.l + wide / 2, at.x)), room = z.b - z.t;
      if (at.tall > room) { less = Math.max(0.12, less * (room / at.tall) * 0.97); f.scale.setScalar(this.grow * less); }
      const low = Math.min(z.b, Math.max(z.t + Math.min(at.tall, room), feet));
      if (Math.abs(x - at.x) < 2 && Math.abs(low - feet) < 2) break;
      ray.setFromCamera(new THREE.Vector2((x / el.clientWidth) * 2 - 1, 1 - (low / el.clientHeight) * 2), camera);
      const hit = ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -this.post.y), new THREE.Vector3());
      if (!hit || hit.distanceTo(this.post) > 60 * this.grow + b.getSize(new THREE.Vector3()).length() * 4) break;
      // Never inside the build: then he comes towards the eye until he is out of it.
      const wall = b.clone().expandByVector(new THREE.Vector3(1, 0, 1).multiplyScalar(this.grow * less * WIDE * 0.8 * LDU)), eye = camera.position.clone().setY(this.post.y).sub(hit), long = eye.length(); eye.normalize();
      for (let d = 0; d < 40 && hit.x > wall.min.x && hit.x < wall.max.x && hit.z > wall.min.z && hit.z < wall.max.z; d++) hit.addScaledVector(eye, long / 40);
      f.position.copy(hit);
    }
    p.y = y; want.copy(f.position).sub(this.post);
    if (this.roam) { this.apart.copy(this.spot).sub(this.post); } else { this.apart.lerp(want, k); }
    this.less += (less - this.less) * k; f.position.copy(this.post).add(this.apart); f.scale.setScalar(this.grow * this.less);
  }
  private spot = new THREE.Vector3();
  // ---- in somebody's hand
  grab() { this.spot.copy(this.him.floor.position); super.grab(); this.roam = true; this.drag = { x: -1, y: 0 }; this.lifted = 26; }
  private lifted = 0;
  private drag = { x: -1, y: 0 };
  hold(at: { x: number; y: number }) { this.drag = at; }
  protected carry(_: { x: number; y: number }, k: number) {
    if (this.drag.x < 0) return;
    const { camera } = this.v.lens, p = this.him.pose, box = this.v.table.box, mid = box.getCenter(new THREE.Vector3()), big = this.grow * this.less * LDU;
    // He hangs over the spot of the table that is pointed at, and that is where he lands.
    const to = beside(this.foot, onFloor(this.drag, this.v.lens, this.post.y, mid, box.getSize(new THREE.Vector3()).length() * 2.5 + 30)), was = this.spot.clone();
    this.spot.x += (to.x - this.spot.x) * k; this.spot.z += (to.z - this.spot.z) * k; this.spot.y = this.post.y; this.lifted = Math.min(this.breaks + 45, this.lifted + 1.2);
    p.y += (this.lifted - p.y) * k * 0.6; p.x += -p.x * k;
    this.angle = Math.atan2(camera.position.x - this.spot.x, camera.position.z - this.spot.z); this.him.floor.rotation.y = this.angle; this.moved = ((this.spot.x - was.x) * Math.cos(this.angle) - (this.spot.z - was.z) * Math.sin(this.angle)) / big;
  }
  private moved = 0;
  protected drift(_: number, dt: number) { return this.moved / Math.max(dt, 0.001); }
  /** He stays where he fell, turns to the build and works from there. A drone that was still on the job is thrown out. */
  protected async back() {
    this.placed = { x: this.spot.x, z: this.spot.z }; const from = this.angle; this.stand(); this.him.pose.turn += from - this.angle; this.roam = false; this.apart.set(0, 0, 0);
    this.him.pose.turn = Math.atan2(Math.sin(this.him.pose.turn), Math.cos(this.him.pose.turn)); await this.go({ x: 0, turn: Math.PI - 0.6 }, 0.25);
    await this.threw(); this.w.home();
  }
  /** The kick that sends the other one flying. `out` lets go of it at the right moment. */
  async kick(out: () => void) {
    this.feel({ mouth: "a", tilt: 1.3 }); await this.go({ squash: 0.16, armR: 0.6, armL: -0.5, legR: -0.6 }, 0.16, "snap");
    this.go({ y: 34, squash: 0, legR: 1.5, legL: -0.4, lean: -0.35, armR: 2.2, armL: 2 }, 0.14, "snap").catch(() => {}); await this.wait(0.1); this.w.sound("bonk"); out();
    await this.go({ y: 0, legR: 0, legL: 0, lean: 0, armR: 0.3, armL: 0.3 }, 0.24, "drop"); this.feel({ mouth: "grin", tilt: 0.6 }); await this.go({ turn: 0, armR: 0.9, armL: 0.9 }, 0.14); await this.go({ armR: 0.4, armL: 0.4 }, 0.12); await this.go({ turn: Math.PI - 0.5, armR: 0, armL: 0 }, 0.16);
  }
  room() {
    const p = this.him.floor.position, w = this.grow * WIDE * LDU;
    if (p.distanceTo(this.post) > w * 2) return this.v.table.box;
    return new THREE.Box3(new THREE.Vector3(p.x - w, p.y, p.z - w), new THREE.Vector3(p.x + w, p.y + TALL * this.grow * 1.12, p.z + w));
  }
  frame(dt: number) {
    const t = Math.min(dt, 0.2);
    const pace = this.busyHands ? this.quick() * Math.min(3, this.haste) : 1;
    this.tick(t * pace); if (!this.held && !this.roam) this.stand(); this.keep(t); this.him.move(t, pace);
  }
  hand = () => this.him.grip.getWorldPosition(new THREE.Vector3());

  /** Around the build on foot. */
  private async round(to: number) {
    const far = to - this.angle, way = Math.sign(far), n = Math.max(1, Math.round((Math.abs(far) * 180) / Math.PI / 13)), from = this.angle;
    if (this.placed || Math.abs(far) < 0.12) return;
    await this.go({ turn: way * 1.35, headTurn: -way * 0.3, armR: 0, armL: 0, lean: 0.06 }, 0.17);
    let t = 0; const long = Math.min(0.26 * n, 3.2), off = this.each((dt) => { t = Math.min(long, t + dt); this.angle = from + (far * t) / long; this.stand(); });
    for (let k = 0; t < long - 0.01; k++) { const a = k % 2 ? 1 : -1; await this.stride(a); }
    off();
    await this.go({ legR: 0, legL: 0, armR: 0, armL: 0, roll: 0, headTurn: 0, lean: 0 }, 0.17);
  }
  /** Where to stand for these bricks: on their side of the build, but never in front of the work or hidden behind it. */
  private side(ids: string[]) {
    const { box, from } = this.v.table, mid = box.getCenter(new THREE.Vector3()), at = new THREE.Vector3();
    for (const id of ids) at.add(this.v.middle(id) ?? mid);
    at.divideScalar(ids.length).sub(mid);
    const near = (a: number) => Math.atan2(Math.sin(a), Math.cos(a)), want = at.setY(0).length() > 0.8 ? near(Math.atan2(at.x, at.z) - from) : near(this.angle - from);
    const off = (want < 0 ? -1 : 1) * Math.min(1.75, Math.max(0.85, Math.abs(want)));
    return this.angle + near(from + off - this.angle);
  }
  /** Whoever picks him up stops the work: what he held goes back to the table, and he goes on with the rest once he is back at his post. */
  async work(ids: string[]) {
    for (;;) {
      while (this.loose) await new Promise((r) => setTimeout(r, 80));
      const left = ids.filter((id) => this.v.lying(id));
      if (!left.length || this.v.worker !== this) return;
      await this.lay(left);
      if (!this.loose) return;
      this.v.unhand(left);
    }
  }
  private async lay(ids: string[]) {
    this.stop(); this.roam = false; this.busy = this.busyHands = this.him.hands = true;
    const p = this.him.pose, haste = this.haste, per = Math.max(1, Math.ceil(ids.length / (haste > 3 ? 1 : haste > 1.8 ? 3 : 6))), landing: Promise<void>[] = [];
    try {
      if (p.y || p.roll) await this.up();
      this.feel({ mouth: "smirk", tilt: 0.6 });
      const to = this.side(ids); if (haste < 1.8 || Math.abs(to - this.angle) > 0.7) await this.round(to);
      for (let k = 0; k < ids.length; k += per) {
        const some = ids.slice(k, k + per), left = (k / per) % 2 ? 0.8 : 0.25, high = (this.v.middle(some[0])!.y - this.him.floor.position.y) / this.grow / LDU;
        // Down to the pile behind him; the bricks hop into his hand.
        await this.go({ turn: 0.5, lean: 0.45, armR: 0.75, armL: left, headNod: 0.2, squash: 0.05, y: 0 }, 0.2, "snap");
        this.w.sound("lift");
        const held = some.map((id, n) => this.v.reach(id, () => this.hand().add(new THREE.Vector3(0, n * 0.35, 0)), 0.26 / Math.min(3, haste)));
        await this.go({ lean: 0.1, armR: 1.5, armL: left * 1.6, headNod: 0, squash: 0 }, 0.26, "soft");
        await Promise.all(held);
        // A look at it, round to the build, and in it goes. What is higher than he can reach, he jumps for.
        if (per === 1 && Math.random() < 0.18) { this.feel({ eyes: "squint", mouth: "o", brow: 0.8 }); await this.go({ armR: 2.1, headRoll: 0.16, handR: 0.8 }, 0.17); await this.wait(0.25); await this.go({ handR: 0, headRoll: 0 }, 0.12); this.feel({ mouth: "smirk", tilt: 0.6 }); }
        const jump = Math.max(0, Math.min(90, high - 88)), arm = Math.max(0.5, Math.min(2.6, 1.55 + (Math.min(high, 100) - 45) / 55));
        if (jump) await this.go({ turn: Math.PI, squash: 0.14, armR: arm * 0.7 }, 0.12, "snap");
        await this.go({ turn: Math.PI, y: jump, squash: 0, lean: 0.24, armR: arm, armL: left }, 0.2, jump ? "snap" : "back");
        landing.push(...some.map((id) => this.v.put(id, 0.5 / Math.min(2.2, haste))));
        if (jump) await this.go({ y: 0 }, 0.17, "drop");
        await this.go({ lean: 0.34, armR: arm - 0.35 }, 0.17, "snap");
      }
      await Promise.all(landing);
      this.feel({}); await this.go({ lean: 0, armR: 0, armL: 0, headNod: 0, turn: Math.PI - 0.5 }, 0.2);
    } catch (e) { if (!(e instanceof Gone)) throw e; } finally { this.busyHands = false; this.him.hands = false; if (!this.loose) this.busy = false; this.rest = rnd(0.6, 2); }
  }
  /** Between two spurts he looks at the work; when it is paused for a while he has time for more. */
  protected async scene() {
    if (this.ordered) return super.scene();
    this.busy = true; const mine = this.turn;
    try {
      if (this.paused() && Math.random() < 0.5) { await this.go({ turn: 0 }, 0.2); await (Math.random() < 0.4 ? this.joke() : Math.random() < 0.5 ? this.dance() : this.wave()); }
      else { this.feel({ look: [0, -0.6], brow: 0.6 }); await this.go({ turn: Math.PI - 0.6, headTurn: rnd(-0.5, 0.5), armR: rnd(0, 0.5), armL: rnd(0, 0.5) }, 0.25); await this.wait(rnd(0.5, 1.2)); }
    } catch (e) { if (!(e instanceof Gone)) console.warn("Jeebes tripped:", e); }
    if (mine === this.turn) { this.busy = false; this.rest = rnd(0.8, 2.5); }
  }
  async enter() {
    this.keep(9); Object.assign(this.him.pose, { y: 260, turn: Math.PI });
    await this.alone(async () => { this.feel({ mouth: "wow", eyes: "wide" }); await this.go({ y: 0, armR: 2.6, armL: 2.6 }, 0.42, "drop"); this.w.sound("drop"); this.him.puff(0, 4, [71, 72, 14], 10, 0.6); await this.go({ squash: 0.16, armR: 0.4, armL: 0.4 }, 0.1, "snap"); this.feel({ mouth: "grin", tilt: 0.4 }); await this.go({ squash: 0, turn: 0 }, 0.2); });
  }
  /** The last brick is in. */
  async bow() {
    await this.alone(async () => {
      await this.round(this.v.table.from + 0.8 + Math.PI * 2 * Math.round((this.angle - this.v.table.from - 0.8) / Math.PI / 2));
      this.feel({ mouth: "grin", eyes: "happy" }); await this.go({ turn: 0 }, 0.2); await this.hop(34, Math.PI * 2); this.feel({ mouth: "grin", eyes: "happy" }); await this.hop(26);
      await this.go({ turn: Math.PI - 0.7, armR: 1.9, armL: 0.4, headTurn: 0.5 }, 0.2); await this.wait(1.2); await this.go({ turn: 0, headTurn: 0 }, 0.2); await this.wave();
    });
  }
  async leave() {
    await this.alone(async () => { await this.go({ squash: 0.16, armR: -0.7, armL: -0.7, turn: 0 }, 0.2, "snap"); this.w.sound("boing"); await this.go({ y: 330, armR: 3, armL: 3, squash: -0.1 }, 0.42, "snap"); this.him.puff(0, 300, [14, 4, 1, 15], 16, 1); });
  }
}
