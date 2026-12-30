// What Jeebes does all day. Every act is a little scene of poses; between poses he snaps, overshoots and holds, and it is drawn smoothly in between.
import * as THREE from "three";
import type { Ghost, Joint } from "../lib/types";
import { showOff, pose as carried } from "../viewport/pose";
import { LDU } from "../viewport/parts";
import { CALM, type Face } from "./face";
import { Figure, type Limb, type Pose, STAND, mesh, part, toss } from "./figure";
import { loose } from "../viewport/parts";
import { racer } from "./props";

export const BEAT = 1 / 12;
export class Gone extends Error {}
type Ease = "line" | "soft" | "snap" | "back" | "drop";
/** What a clown of plastic carries around: the part, its colour, how big it comes out, and how often it is there. */
const POCKETS: [string, number, number, number][] = [["70501a", 297, 1, 9], ["70501b", 80, 1, 6], ["3069bpw2", 10, 1, 9], ["49661", 14, 1.1, 5], ["71342", 297, 1, 4], ["33085", 14, 1, 3], ["5215", 14, 1, 2], ["35692", 26, 0.9, 2], ["33320", 27, 1, 2], ["15679", 25, 0.9, 2], ["33057", 70, 1, 2], ["33120", 19, 1, 1], ["33078", 320, 1, 2], ["23986", 15, 0.9, 1], ["3069bp73", 15, 1, 2], ["6141", 4, 1, 3], ["35763", 4, 0.8, 1]];
const EASE: Record<Ease, (t: number) => number> = {
  line: (t) => t, soft: (t) => t * t * (3 - 2 * t), snap: (t) => 1 - (1 - t) ** 3,
  back: (t) => { const c = 1.9; return 1 + (c + 1) * (t - 1) ** 3 + c * (t - 1) ** 2; }, drop: (t) => t * t,
};
interface Tween { from: Partial<Pose>; to: Partial<Pose>; at: number; long: number; ease: Ease; done: () => void; fail: (e: Error) => void }
/** `drawing`: the picture he had in his head before he built it. */
export interface Toy { title: string; bricks: Ghost[]; joints: Joint[]; thought?: string; drawing?: string; again?: boolean }
export interface Step { do: string; thing?: string; color?: number; mouth?: string; ride?: string; armR?: number; armL?: number; legR?: number; legL?: number; lean?: number; roll?: number; head?: number; secs?: number; to?: number; high?: number; times?: number }
/** An act that nobody wrote: he made it up himself. */
export interface Whim { title: string; steps: Step[] }
export interface World {
  /** Says a line that fits the act. Comes back at once; what he does goes on meanwhile. */
  say(act: string, note?: string): void;
  toy(wish: string): Promise<Toy>;
  whim(): Promise<Whim>;
  /** The brick that goes into the big build next. */
  next(): { ldraw: string; color: number; name: string } | null;
  sound(name: "tap" | "snap" | "lift" | "drop" | "tumble" | "win" | "boing" | "bonk" | "apart"): void;
  building(): boolean;
  /** He is back on his feet after he was picked up. */
  home(): void;
  /** A cry without words, louder the rougher he is handled: 0 is nothing, 1 is for dear life. */
  yell(rough: number): void;
  /** Shouts something at whoever is shaking him. False when he has no words for it yet. */
  rant(what: string): boolean;
  /** Something silly over his head while he works a thing out, and away with it again. */
  think(): void; thought(): void;
}
export const rnd = (a: number, b: number) => a + Math.random() * (b - a), pick = <T,>(a: readonly T[]) => a[Math.floor(Math.random() * a.length)];
export const ACTS = { admire: "Admire the build", mind: "Build with his mind", jump: "Jump into the build", dance: "Dance", tv: "Watch TV", skate: "Skateboard", surf: "Surf", own: "Build something", sleep: "Take a nap", teach: "Teach a class", joke: "Tell a joke", mutter: "Talk to himself", show: "Show the next brick", bike: "Ride a bike", car: "Drive a car", portal: "Step through a portal", rc: "Drift an RC car", deck: "Tech deck tricks", line: "Ride through portals", whim: "Whatever he feels like" } as const;
export type Act = keyof typeof ACTS;

export class Life {
  protected turn = 0;
  private tweens: Tween[] = [];
  private frames = new Set<(dt: number) => void>();
  private things = new Set<{ clear(): void }>();
  private last: Act[] = [];
  protected rest = 0;
  private wish: string | null = null;
  private asked: Act | null = null;
  protected get ordered() { return this.asked !== null; }
  private blink = 2;
  private calm: Face = { ...CALM };
  /** 0 is a shut mouth. Set while he speaks. */
  talking: { loud: number; bright: number } | null = null;
  busy = false; asleep = false;
  constructor(protected s: Figure, protected w: World) {}

  // ---- time
  tick(dt: number) {
    for (const t of [...this.tweens]) {
      t.at += dt;
      const k = Math.min(1, t.at / t.long), e = EASE[t.ease](k);
      for (const [n, v] of Object.entries(t.to) as [keyof Pose, number][]) this.s.pose[n] = t.from[n]! + (v - t.from[n]!) * e;
      if (k >= 1) { this.tweens.splice(this.tweens.indexOf(t), 1); t.done(); }
    }
    for (const f of [...this.frames]) f(dt);
    this.wear(dt);
    if (!this.busy && (this.rest -= dt) <= 0) void this.scene();
  }
  /** Lids and lips on top of whatever face the scene asked for. */
  private wear(dt: number) {
    const f: Face = { ...this.calm };
    if ((this.blink -= dt) < 0) { if (f.eyes === "open" || f.eyes === "wide") f.eyes = "blink"; if (this.blink < -BEAT * 1.5) this.blink = rnd(1.4, 4.5); }
    if (this.talking) {
      const { loud, bright } = this.talking;
      f.mouth = loud < 0.12 ? "m" : loud > 0.62 ? (bright > 0.5 ? "grin" : "a") : bright > 0.55 ? "e" : bright < 0.3 ? "o" : "a";
      if (loud > 0.75) f.brow += 0.7;
    }
    this.s.face = f;
  }
  protected go(to: Partial<Pose>, long: number, ease: Ease = "back"): Promise<void> {
    const mine = this.turn, from: Partial<Pose> = {};
    for (const n of Object.keys(to) as (keyof Pose)[]) { from[n] = this.s.pose[n]; for (const t of this.tweens) delete t.to[n]; }
    return new Promise<void>((done, fail) => this.tweens.push({ from, to, at: 0, long: Math.max(BEAT, long), ease, done, fail })).then(() => { if (mine !== this.turn) throw new Gone(); });
  }
  protected wait = (long: number) => this.go({}, long, "line");
  protected each(f: (dt: number) => void) { this.frames.add(f); return () => void this.frames.delete(f); }
  protected feel(f: Partial<Face>) { this.calm = { ...CALM, ...f }; }
  /** Something on the stage that leaves with the scene, however it ends. */
  protected bring<T extends THREE.Object3D>(o: T, x: number, y: number, z = 0): T { o.position.set(x * LDU, y * LDU, z * LDU); this.s.scene.add(o); this.things.add({ clear: () => toss(o) }); return o; }
  protected prop(thing: { clear(): void }) { this.things.add(thing); }
  protected end() { this.sweep(); this.feel({}); this.busy = false; }
  private sweep() { this.held = false; this.s.hands = false; this.s.whole(); for (const t of this.things) t.clear(); this.things.clear(); this.frames.clear(); this.asleep = false; }

  // ---- being picked up
  held = false;
  /** How he is being shaken: how fast right now (0 to 1), how often he was jerked back and forth, and what he has already complained about. */
  private shake = { rough: 0, now: 0, jolts: 0, at: 0, x: 0, y: 0, vx: 0, vy: 0, out: 0, seen: false, cry: 0, talk: 0, peak: 0, told: new Set<string>() };
  /** Where the hand is on the screen, in pixels. Its speed is what he feels, however near or far the camera is. */
  feelHand(x: number, y: number) {
    const s = this.shake, t = performance.now(), dt = (t - s.at) / 1000; if (!this.held) return;
    if (s.seen && dt < 0.004) return;
    if (s.seen && dt < 0.25) {
      const vx = (x - s.x) / dt, vy = (y - s.y) / dt, k = 1 - Math.exp(-dt * 40); const ox = s.vx, oy = s.vy; s.vx += (vx - s.vx) * k; s.vy += (vy - s.vy) * k; const fast = Math.hypot(s.vx, s.vy); s.now = Math.min(1, fast / 2400);
      if ((Math.sign(s.vx) !== Math.sign(ox) && Math.abs(vx) > 420) || (Math.sign(s.vy) !== Math.sign(oy) && Math.abs(vy) > 420)) { s.jolts++; if (s.jolts > 1) this.shed(1 + Math.round(Math.random() * 1.6 * (0.4 + s.rough))); }
    } else s.vx = s.vy = 0;
    s.x = x; s.y = y; s.at = t; s.seen = true;
  }
  /** Something falls out of his pockets. They are deep, but not without end. */
  private shed(n: number) {
    const s = this.shake, all = POCKETS.reduce((a, p) => a + p[3], 0);
    for (; n > 0 && s.out < 34; n--) {
      s.out++; let r = Math.random() * all; const [id, color, size] = POCKETS.find((p) => (r -= p[3]) < 0) ?? POCKETS[0], v = new THREE.Vector3(s.vx * 0.05 + rnd(-70, 70), rnd(40, 190), rnd(10, 110));
      void part(id, color).then((o) => { if (this.gone) return toss(o); o.scale.setScalar(size * 1.15); this.s.spill(o, v); if (Math.random() < 0.6) this.w.sound(pick(["tap", "snap", "drop"] as const)); }).catch(() => 0);
    }
  }
  protected gone = false;
  /** What he has to say about it: once each while he is held, and never two things on top of each other. */
  private protest(dt: number) {
    const s = this.shake; s.now *= Math.exp(-dt * 5); s.rough += (s.now - s.rough) * (1 - Math.exp(-dt * (s.now > s.rough ? 9 : 2.2))); s.peak = Math.max(s.peak * Math.exp(-dt * 0.25), s.rough); s.cry -= dt; s.talk -= dt;
    const say = (what: string) => { if (s.told.has(what) || s.talk > 0) return; if (!this.w.rant(what)) { s.talk = 0.5; return; } s.told.add(what); s.talk = 9; s.cry = 4; };
    if (s.jolts >= 34 && s.told.has("shaken")) say("gaveup"); else if (s.jolts >= 5 && s.rough > 0.3) say("shaken"); else if (s.peak > 0.45 && s.rough < 0.16) say("eased"); else if (s.rough > 0.5 && s.jolts < 6) say("toofast");
    if (s.cry <= 0 && s.rough > 0.12 && !this.talking) { this.w.yell(s.rough); s.cry = rnd(1.5, 2.8) - s.rough * 0.7; }
    this.feel(s.rough > 0.55 ? { mouth: "a", eyes: "wide", brow: 1.6, tilt: -1 } : s.rough > 0.2 ? { mouth: "wow", eyes: "wide", brow: 1.1 } : s.jolts > 8 ? { mouth: "flat", eyes: "squint", tilt: -0.6 } : { mouth: s.told.has("eased") ? "frown" : "o", eyes: "wide", brow: 0.7 });
  }
  /** Dropped from higher than this, in his own units, he falls to pieces. */
  protected breaks = 150;
  private way = { x: 0, y: 0 };
  /** True from the moment he is picked up until he is back on his feet. */
  loose = false;
  grab() {
    const p = this.s.pose; this.stop(); this.busy = this.held = this.loose = true; this.way = { x: p.x, y: p.y };
    this.feel({ mouth: "wow", eyes: "wide", brow: 1 }); this.w.sound("lift"); this.w.say("held");
    this.shake = { ...this.shake, rough: 0, now: 0, jolts: 0, vx: 0, vy: 0, out: 0, seen: false, cry: 2.2, talk: 1.5, peak: 0, told: new Set() }; for (const [id] of POCKETS) void part(id, 15).then(toss).catch(() => 0);      // so that they are there when they are needed
    let t = 0, swing = 0, fast = 0;
    this.each((dt) => {
      this.protest(dt); const wild = 0.35 + this.shake.rough * 1.1;
      const k = 1 - Math.exp(-18 * dt), was = p.x; t += dt; this.carry(this.way, k);
      const pull = Math.max(-0.9, Math.min(0.9, this.drift(was, dt) * 0.0016)); fast += ((-pull - swing) * 90 - fast * 7) * dt; swing += fast * dt;
      const kick = Math.sin(t * 15) * Math.min(1.6, wild + 0.3); Object.assign(p, { roll: swing, legR: 0.55 * kick, legL: -0.55 * kick, armR: 2.7 + 0.45 * wild * Math.sin(t * 19), armL: 2.7 - 0.45 * wild * Math.sin(t * 17), headNod: 0.15 * Math.sin(t * 6), headTurn: 0.35 * Math.sin(t * 3.1), lean: 0, squash: -0.03, size: 1 });
      p.turn += (0 - p.turn) * k;
    });
  }
  /** Where the hand that holds him is, in his own units. */
  hold(at: { x: number; y: number }) { this.way = at; }
  protected carry(to: { x: number; y: number }, k: number) { const p = this.s.pose; p.x += (to.x - p.x) * k; p.y += (to.y - p.y) * k; }
  protected drift(was: number, dt: number) { return (this.s.pose.x - was) / Math.max(dt, 0.001); }
  async drop() {
    if (!this.held) return;
    this.held = false; this.frames.clear();
    const s = this.s, p = s.pose, high = p.y, mine = this.turn; let v = 0;
    try {
      this.feel({ mouth: "a", eyes: "wide", brow: 1 });
      const off = this.each((dt) => { v -= 620 * dt; p.y = Math.max(0, p.y + v * dt); const kick = Math.sin(p.y * 0.12); p.legR = 0.5 * kick; p.legL = -0.5 * kick; p.roll *= 1 - Math.min(1, dt * 4); });
      while (p.y > 0) await this.wait(0.01);
      off(); this.w.sound("drop");
      if (high < 40) { this.feel({ mouth: "flat", tilt: 0.5 }); await this.go({ squash: 0.2, legR: 0, legL: 0, roll: 0, armR: 0.5, armL: 0.5, headNod: 0.2, headTurn: 0 }, 0.09, "snap"); await this.go({ squash: 0, armR: 0, armL: 0, headNod: 0 }, 0.25); }
      else if (high < this.breaks) {
        s.puff(p.x, 4, [71, 72, 15], 8, 0.5); this.w.say("dropped", "It was not very high. You stumbled a few steps and stayed on your feet.");
        const way = Math.random() < 0.5 ? -1 : 1; this.feel({ mouth: "wow", eyes: "wide", brow: 1 });
        await this.go({ squash: 0.18, legR: 0, legL: 0, roll: 0, armR: 0.4, armL: 0.4, headNod: 0.3 }, 0.08, "snap"); await this.go({ squash: 0, turn: way * 1.1 }, 0.1);
        for (let k = 0; k < 4; k++) { const a = k % 2 ? 1 : -1; this.w.sound("tap"); await this.go({ x: this.inside(p.x + way * (13 - k * 2)), y: 4, lean: 0.55 - k * 0.12, legR: 0.8 * a, legL: -0.8 * a, armR: 1.6 + a, armL: 1.6 - a, roll: 0.16 * a }, 0.12, "snap"); await this.go({ y: 0 }, 0.06, "drop"); }
        this.feel({ mouth: "o", eyes: "squint" }); await this.go({ lean: -0.2, legR: 0, legL: 0, armR: 0.8, armL: 0.8, roll: 0, turn: 0, headNod: 0 }, 0.18); await this.go({ lean: 0, armR: 0, armL: 0 }, 0.18);
      } else await this.mend(Math.min(1.35, 0.75 + (high - this.breaks) / 700));
      this.feel({ mouth: "flat", tilt: 1 }); await this.go({ headTurn: 0.5, armR: 0.9, armL: 0.9 }, 0.14); await this.go({ headTurn: -0.5, armR: 0.3, armL: 0.3 }, 0.14); await this.go({ headTurn: 0, armR: 0, armL: 0 }, 0.12);
      if (this.shake.jolts > 9) {                           // the table goes on turning for a while
        this.feel({ mouth: "o", eyes: "squint", tilt: -1 }); let w = 0; const off = this.each((dt) => { w += dt; p.headTurn = 0.4 * Math.sin(w * 5); p.headRoll = 0.13 * Math.cos(w * 5); p.roll = 0.13 * Math.sin(w * 3.4); p.lean = 0.1 * Math.cos(w * 3.4); });
        for (let k = 0; k < 6; k++) { this.w.sound("tap"); await this.go({ x: this.inside(p.x + rnd(-11, 11)), legR: k % 2 ? 0.3 : -0.3, legL: k % 2 ? -0.3 : 0.3, armR: rnd(0.4, 1.3), armL: rnd(0.4, 1.3) }, 0.33); } off(); await this.go({ headTurn: 0, headRoll: 0, roll: 0, lean: 0, legR: 0, legL: 0, armR: 0, armL: 0 }, 0.2);
      }
      await this.back();
    } catch (e) { if (!(e instanceof Gone)) console.warn("Jeebes fell badly:", e); }
    if (mine === this.turn) { this.loose = false; this.busy = false; this.rest = 0.5; this.feel({}); }
  }
  /** Home again after he was put down somewhere. */
  protected async back() { const x = this.inside(this.s.pose.x); if (Math.abs(x - this.s.pose.x) > 4) await this.walk(x, 2.4); this.w.home(); }
  /** He lies about in pieces. His arms go round and put him together again. */
  private async mend(hard: number) {
    const s = this.s, p = s.pose; Object.assign(p, STAND, { x: p.x, z: p.z });
    s.shatter(hard); s.puff(p.x, 10, [71, 15, 14], 10, 0.8); const l = s.limbs!;
    for (const [k, n] of ["snap", "drop", "tap", "snap", "tap"].entries()) { await this.wait(0.05 + 0.05 * k); this.w.sound(n as "snap"); }
    this.w.say("dropped", "You fell from high up and broke into all of your pieces. Your arms have to put you together.");
    await this.wait(1.1); this.feel({ mouth: "o", eyes: "wide", look: [-1, 0] }); await this.wait(0.5); this.feel({ mouth: "flat", eyes: "wide", look: [1, 0] }); await this.wait(0.45);
    const calm = new THREE.Quaternion(), nought = new THREE.Vector3();
    /** One or more limbs glide to where they should be, in an arc or in little hops. */
    const slide = async (list: [Limb, THREE.Vector3, THREE.Quaternion][], long: number, arc: number, hops = 1) => {
      const from = list.map(([b]) => ({ d: b.d.clone(), q: b.q.clone() })); let t = 0; for (const [b] of list) b.free = false;
      const off = this.each((dt) => { t = Math.min(1, t + dt / long); const e = t * t * (3 - 2 * t); list.forEach(([b, d, q], n) => { b.d.copy(from[n].d).lerp(d, e).y += Math.abs(Math.sin(e * Math.PI * hops)) * arc * LDU; b.q.copy(from[n].q).slerp(q, e); if (hops > 1) b.q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.sin(e * Math.PI * hops * 2) * 0.35 * (1 - e * e * e))); }); });
      while (t < 1) await this.wait(0.01); off();
    };
    const beside = (arm: Limb, of: THREE.Vector3, side: number) => { const d = of.clone().add(new THREE.Vector3(side * 11 * LDU, 5 * LDU, 7 * LDU)).sub(Figure.mid(arm)).add(arm.d), low = arm.low - (arm.up + arm.home.y + arm.mid.y); d.y = Math.max(d.y, low); return d; };
    const lying = new THREE.Quaternion().setFromEuler(new THREE.Euler(-1.1, 0, 0.3));
    for (const [what, arm, side] of [[l.legR, l.armR, -1], [l.legL, l.armL, 1], [l.hips, l.armR, -1], [l.torso, l.armL, 1]] as const) {
      const there = Figure.mid(what), far = there.distanceTo(Figure.mid(arm)) / LDU, hops = Math.max(2, Math.round(far / 26));
      await slide([[arm, beside(arm, there, side), lying]], Math.min(0.8, 0.13 * hops), 9, hops); this.w.sound("lift");
      const at = what.d.clone(); what.d.copy(nought); const goal = beside(arm, Figure.mid(what), side); what.d.copy(at);
      await slide([[what, nought, calm], [arm, goal, lying]], 0.42, 18); this.w.sound("snap");
    }
    this.feel({ mouth: "smile", look: [0, 1] });
    await slide([[l.armR, nought, calm]], 0.34, 16); this.w.sound("snap"); await slide([[l.armL, nought, calm]], 0.34, 16); this.w.sound("snap");
    // His own hands bring the head, and screw it on.
    const lap = new THREE.Vector3(0, -42 * LDU, 17 * LDU); await Promise.all([this.go({ armR: 0.9, armL: 0.9, lean: 0.2 }, 0.3), slide([[l.head, lap, calm]], 0.42, 26)]);
    await Promise.all([this.go({ armR: 2.5, armL: 2.5, lean: 0 }, 0.36, "soft"), slide([[l.head, new THREE.Vector3(0, 5 * LDU, 0), calm]], 0.36, 2)]);
    let t = 0; const screw = this.each((dt) => { t = Math.min(1, t + dt / 0.5); l.head.d.set(0, 5 * LDU * (1 - t), 0); l.head.q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), t * Math.PI * 4); }); while (t < 1) await this.wait(0.01); screw(); this.w.sound("snap");
    if (s.look.hat) { await slide([[l.hat, new THREE.Vector3(0, 14 * LDU, 0), calm]], 0.4, 24); await slide([[l.hat, nought, calm]], 0.12, 0); this.w.sound("snap"); }
    s.whole(); this.feel({ mouth: "grin" }); await this.go({ armR: 0, armL: 0, squash: 0.08 }, 0.14, "snap"); await this.go({ squash: 0 }, 0.12);
  }

  // ---- being directed
  stop() { this.turn++; this.loose = false; for (const t of this.tweens.splice(0)) t.fail(new Gone()); this.sweep(); this.busy = false; this.rest = 0.2; }
  still() { this.stop(); Object.assign(this.s.pose, STAND, { x: this.s.pose.x }); this.feel({}); this.talking = null; this.rest = Infinity; }
  wake() { this.rest = 0.3; }
  ask(act: Act) { this.stop(); this.asked = act; }
  order(wish: string) { this.stop(); this.wish = wish; this.asked = "own"; }
  hello() { return this.alone(() => this.enter()); }
  /** A scene that was not picked by himself. When another one took over in the meantime, that one goes on. */
  protected async alone(scene: () => Promise<void>) { this.stop(); this.busy = true; const mine = this.turn; try { if (this.s.pose.y || this.s.pose.roll) await this.up(); await scene(); } catch (e) { if (!(e instanceof Gone)) console.warn("Jeebes tripped:", e); } if (mine === this.turn) { this.feel({}); this.busy = false; this.rest = rnd(2, 5); } }
  /** A tap on him: he jumps out of his skin, and turns to you. */
  async poke() { if (!this.busy || this.asleep) await this.alone(() => this.startle()); }
  dressed() { if (!this.busy) void this.alone(() => this.twirl()); }

  protected async scene() {
    this.busy = true;
    const s = this.s, mine = this.turn, asked = this.asked;
    this.asked = null;
    try {
      if (s.shown !== "whole") await this.bust();
      else {
        const can = (Object.keys(ACTS) as Act[]).filter((a) => !this.last.includes(a) && (a !== "show" || this.w.next()) && (a !== "mind" || this.w.building()));
        // While he is putting the big one together, the brick in hand is what he likes to show.
        const act = asked ?? (!this.last.includes("whim") && Math.random() < 0.22 ? "whim" : this.w.building() && !this.last.includes("show") && this.w.next() && Math.random() < 0.45 ? "show" : pick(can));
        this.last = [act, ...this.last].slice(0, 4);
        await this.up();
        if (!asked) await this.fidget();
        await this[act]();
        await this.up();
      }
    } catch (e) { if (!(e instanceof Gone)) console.warn("Jeebes tripped:", e); }
    if (mine !== this.turn) return;
    this.sweep(); this.feel({}); this.busy = false;
    this.rest = this.asked ? 0.1 : rnd(2, 7);
  }

  // ---- how he moves
  protected up = () => this.go({ ...STAND, x: this.s.pose.x }, 0.3);
  protected inside = (x: number) => Math.max(-this.s.half, Math.min(this.s.half, x));
  /** One step: legs and arms swing through without a stop, and the body is highest halfway. */
  protected async stride(a: number, long = 0.26, rock = 0.07) {
    this.w.sound("tap");
    void this.go({ legR: 0.62 * a, legL: -0.62 * a, armR: -0.55 * a, armL: 0.55 * a, roll: rock * a }, long, "soft").catch(() => 0);
    await this.go({ y: 3 }, long / 2, "soft"); await this.go({ y: 0 }, long / 2, "soft");
  }
  /** Stiff legs from the hip, the body rocking over the foot that stands. */
  protected async walk(to: number, quick = 1) {
    const p = this.s.pose, far = to - p.x, way = Math.sign(far);
    if (Math.abs(far) < 6) return;
    await this.go({ turn: way * 1.25, headTurn: -way * 0.35 }, 0.17);
    const n = Math.max(1, Math.round(Math.abs(far) / 27)), long = 0.25 / quick;
    for (let k = 0; k < n; k++) {
      const a = k % 2 ? 1 : -1, x = p.x + (to - p.x) / (n - k);
      void this.go({ x }, long, "line").catch(() => 0);
      await this.stride(a, long);
    }
    await this.go({ legR: 0, legL: 0, armR: 0, armL: 0, roll: 0, turn: 0, headTurn: 0, lean: 0 }, 0.2);
  }
  protected async hop(up = 26, spin = 0) {
    await this.go({ squash: 0.12, lean: 0.12, armR: -0.7, armL: -0.7 }, 0.14, "snap");
    void this.go({ squash: -0.07, armR: 2.7, armL: 2.7, lean: 0, turn: this.s.pose.turn + spin }, 0.17, "snap").catch(() => 0);
    await this.go({ y: up }, 0.2, "snap"); await this.go({ y: 0 }, 0.17, "drop");
    this.w.sound("tap");
    await this.go({ squash: 0.14, armR: 0.3, armL: 0.3 }, 0.09, "snap"); await this.go({ squash: 0, turn: this.s.pose.turn - spin }, 0.17);
    if (spin) this.s.pose.turn = 0;
  }
  async enter() {
    const s = this.s, side = pick([-1, 1]);
    Object.assign(s.pose, STAND, { x: side * (s.half + 90) });
    this.feel({ mouth: "grin" });
    await this.walk(side * s.half * rnd(0.3, 0.6), 1.2);
    this.w.say("hello"); await this.wave();
  }
  protected async wave() { for (let k = 0; k < 3; k++) { await this.go({ armR: 2.9, handR: 0.7, headRoll: 0.12, roll: -0.05 }, 0.17); await this.go({ armR: 2.5, handR: -0.7, headRoll: 0.04 }, 0.17); } await this.go({ armR: 0, handR: 0, headRoll: 0, roll: 0 }, 0.25); }
  private async startle() { this.feel({ eyes: "wide", mouth: "wow", brow: 1.4 }); this.w.sound("boing"); this.w.say("poked"); await this.hop(this.s.shown === "whole" ? 34 : 18); this.feel({ mouth: "smirk", tilt: 0.5 }); await this.wait(0.8); this.feel({}); }
  private async twirl() { this.feel({ mouth: "grin", eyes: "happy" }); this.w.say("dress"); if (this.s.shown === "whole") await this.hop(16, Math.PI * 2); else await this.go({ headTurn: 0.6 }, 0.2); await this.go({ headTurn: 0, armR: 1.2, armL: -0.4 }, 0.2); await this.wait(0.7); await this.up(); this.feel({}); }
  /** The small things a body does while the head thinks. */
  protected async fidget() {
    for (let k = Math.floor(rnd(1, 4)); k > 0; k--) await pick([
      async () => { const t = rnd(-0.9, 0.9); this.feel({ look: [t, 0] }); await this.go({ headTurn: t }, 0.17); await this.wait(rnd(0.4, 1.1)); await this.go({ headTurn: 0 }, 0.17); this.feel({}); },
      async () => { this.feel({ look: [0, -1], mouth: "flat", brow: 0.8 }); await this.go({ armR: 2.35, handR: 0.5, headRoll: -0.12 }, 0.2); for (let i = 0; i < 4; i++) await this.go({ handR: i % 2 ? 0.5 : -0.3 }, 0.09, "line"); await this.go({ armR: 0, handR: 0, headRoll: 0 }, 0.2); this.feel({}); },
      async () => { await this.go({ roll: 0.08, headRoll: -0.1 }, 0.25); await this.wait(0.5); await this.go({ roll: 0, headRoll: 0 }, 0.2); },
      async () => { this.feel({ eyes: "happy", mouth: "o" }); for (let i = 0; i < 4; i++) { await this.go({ headNod: 0.12, roll: i % 2 ? 0.04 : -0.04 }, 0.17); await this.go({ headNod: -0.05 }, 0.17); } await this.go({ headNod: 0, roll: 0 }, 0.17); this.feel({}); },
    ])();
  }
  /** Only a head, or only a face: it looks about, hops, rolls and nods. */
  private async bust() {
    await pick([
      async () => { const t = rnd(-0.8, 0.8); this.feel({ look: [t, 0] }); await this.go({ headTurn: t }, 0.17); await this.wait(rnd(0.6, 1.6)); await this.go({ headTurn: 0 }, 0.17); },
      async () => { const to = this.inside(this.s.pose.x + rnd(-130, 130)), n = 4, from = this.s.pose.x; this.feel({ mouth: "grin", eyes: "happy" }); for (let k = 1; k <= n; k++) { void this.go({ x: from + ((to - from) * k) / n, headRoll: k % 2 ? 0.2 : -0.2 }, 0.3, "line").catch(() => 0); await this.go({ y: 16 }, 0.15, "snap"); await this.go({ y: 0 }, 0.15, "drop"); this.w.sound("tap"); } await this.go({ headRoll: 0 }, 0.17); },
      async () => { this.w.say(pick(["mutter", "joke"])); this.feel({ mouth: "smirk", tilt: 0.4 }); for (let i = 0; i < 6; i++) await this.go({ headNod: i % 2 ? 0.1 : -0.06, headRoll: rnd(-0.1, 0.1) }, 0.25); await this.go({ headNod: 0, headRoll: 0 }, 0.2); },
      async () => { this.feel({ eyes: "wide", mouth: "wow" }); await this.go({ headTurn: Math.PI * 2 }, 0.6, "soft"); this.s.pose.headTurn = 0; this.feel({ eyes: "wink", mouth: "grin" }); await this.wait(0.7); },
    ])();
  }

  // ---- the scenes
  protected async admire() {
    await this.walk(this.inside(rnd(-110, 110)));
    this.feel({ mouth: "smile", brow: 1, look: [0, -1] });
    await this.go({ turn: Math.PI - 0.5, headNod: -0.35, armR: 0.5, armL: 0.5, handR: 1.2, handL: -1.2 }, 0.3);
    this.w.say("admire"); await this.wait(1.4);
    await this.go({ headTurn: 0.5 }, 0.25); await this.wait(0.8); await this.go({ headTurn: -0.4, roll: 0.05 }, 0.25); await this.wait(0.9);
    this.feel({ eyes: "wink", mouth: "grin" }); await this.go({ turn: 0, headNod: 0, headTurn: 0, armR: 2.2, handR: 0.8, armL: 0 }, 0.25); await this.wait(0.9);
  }
  private async mind() {
    await this.walk(this.inside(rnd(-90, 90)));
    this.feel({ eyes: "squint", mouth: "flat", tilt: 1.2 }); this.w.say("mind");
    await this.go({ turn: Math.PI + 0.45, armR: 2.5, armL: 2.5, handR: -0.6, handL: 0.6, lean: 0.08 }, 0.25);
    for (let k = 0; k < 22; k++) await this.go({ x: this.s.pose.x + (k % 2 ? 2.5 : -2.5), headRoll: rnd(-0.06, 0.06) }, BEAT, "line");
    this.feel({ eyes: "wide", mouth: "grin", brow: 1.2 }); await this.go({ turn: 0.2, armR: 2.9, armL: 2.9, lean: -0.08, headRoll: 0 }, 0.2); await this.wait(0.9);
  }
  protected async jump() {
    const p = this.s.pose, c = [14, 4, 25, 15];
    await this.walk(this.inside(rnd(-60, 60)), 1.3);
    this.feel({ mouth: "grin", tilt: 0.6 });
    await this.go({ turn: Math.PI - 0.3, armR: -0.8, armL: -0.8, lean: 0.25, squash: 0.16 }, 0.3); await this.wait(0.35);
    const x = p.x, high = this.s.high * 0.8; this.w.sound("boing");
    void this.go({ size: 0.25, x: x * 0.4, roll: 9.4 }, 0.67, "line").catch(() => 0);
    await this.go({ y: high, armR: 3, armL: 3, lean: 0, squash: -0.12 }, 0.67, "snap");
    this.s.puff(p.x, high, c, 14, 0.6); this.w.sound("tumble"); p.size = 0; p.roll = 0; await this.wait(1.5);
    this.s.puff(p.x, high, c, 18, 1); this.w.sound("bonk"); this.feel({ eyes: "wide", mouth: "wow", brow: 1.5 });
    Object.assign(p, { size: 1, y: high, turn: 0, squash: 0 }); const side = pick([-1, 1]);
    void this.go({ x: this.inside(x + side * 130), roll: -side * (Math.PI * 2 + Math.PI / 2) }, 0.5, "line").catch(() => 0);
    await this.go({ y: 9, armR: 2, armL: 1.2, legR: 0.6, legL: -0.3 }, 0.5, "drop"); this.w.sound("drop"); this.s.puff(p.x, 4, [71, 72], 8, 0.5);
    this.feel({ eyes: "squint", mouth: "frown", tilt: -1 }); await this.wait(0.9);
    p.roll = -side * (Math.PI / 2); await this.go({ roll: 0, y: 0, armR: 0, armL: 0, legR: 0, legL: 0 }, 0.35);
    this.w.say("back"); this.feel({ mouth: "smirk", tilt: 1 }); await this.go({ turn: side * 0.4, headTurn: -0.3, armR: 1.7, handR: 0.4 }, 0.2); await this.wait(1.6);
  }
  protected async dance() {
    await this.walk(this.inside(rnd(-0.6, 0.6) * this.s.half), 1.2);
    this.w.say("dance"); this.feel({ mouth: "grin", eyes: "happy" });
    const moves: (() => Promise<void>)[] = [
      async () => { for (const k of [1, -1, 1, -1]) await this.go({ armR: k > 0 ? 2.9 : 0.2, armL: k > 0 ? 0.2 : 2.9, roll: k * 0.14, headRoll: -k * 0.16, y: 0 }, 0.25); },                 // point
      async () => { for (const k of [1, -1, 1, -1]) { void this.go({ y: 7 }, 0.12, "snap").catch(() => 0); await this.go({ legR: k * 0.75, legL: -k * 0.75, armR: 1.5, armL: 1.5, turn: k * 0.35 }, 0.17); await this.go({ y: 0, legR: 0, legL: 0 }, 0.12, "drop"); } },
      async () => { await this.go({ armR: 1.5, armL: 1.5 }, 0.17); for (let k = 1; k <= 8; k++) await this.go({ turn: (k * Math.PI) / 4, headTurn: 0 }, 0.12, "snap"); this.s.pose.turn = 0; },             // the robot goes round
      async () => { for (const k of [1, -1, 1, -1]) await this.go({ x: this.inside(this.s.pose.x + k * 26), armR: 1 + k * 0.9, armL: 1 - k * 0.9, handR: k, handL: k, headNod: k * 0.14, turn: k * 0.5 }, 0.25); },
      async () => { await this.hop(30, Math.PI * 2); this.feel({ mouth: "grin", eyes: "happy" }); },
      async () => { await this.go({ y: 13, roll: 1.35, armL: 3, armR: 0.4 }, 0.25); for (let k = 0; k < 8; k++) await this.go({ turn: k * 0.8, legR: k % 2 ? 0.9 : -0.4, legL: k % 2 ? -0.4 : 0.9 }, 0.12, "line"); this.s.pose.turn = 0; await this.go({ roll: 0, y: 0, legR: 0, legL: 0 }, 0.25); },
    ];
    for (let k = 0, old = -1; k < 6; k++) { let i; do i = Math.floor(rnd(0, moves.length)); while (i === old); old = i; await moves[i](); }
    await this.go({ ...STAND, x: this.s.pose.x, armR: 3, armL: 1.3, roll: -0.12 }, 0.2); await this.wait(0.8);
  }
  private async seat(x: number, color = 4) { const o = this.bring(await part("3001", color), x, 24, -6); o.rotation.y = Math.PI / 2; this.w.sound("snap"); return o; }
  private async tv() {
    const x = this.inside(rnd(-0.5, 0.3) * this.s.half); await this.walk(x);
    const mine = this.turn, box = new THREE.Group(), el = document.createElement("canvas"); el.width = 128; el.height = 96;
    for (let k = 0; k < 3; k++) { const b = await part("3010", 0); b.position.y = (k + 1) * 24 * LDU; box.add(b); }
    for (const a of [-1, 1]) { const b = await part("3957", 71); b.position.set(a * 10 * LDU, 92 * LDU, 0); b.rotation.z = -a * 0.35; box.add(b); }
    if (mine !== this.turn) throw new Gone();
    const c = el.getContext("2d")!, map = new THREE.CanvasTexture(el); map.colorSpace = THREE.SRGBColorSpace; map.magFilter = THREE.NearestFilter;
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(66 * LDU, 50 * LDU), new THREE.MeshBasicMaterial({ map })); screen.position.set(0, 38 * LDU, 10.2 * LDU); box.add(screen);
    const glow = new THREE.PointLight("#9fd0ff", 5, 7); glow.position.set(0, 40 * LDU, 40 * LDU); box.add(glow);
    let t = 0, show = 0;
    const colors = ["#dd0a14", "#ffcf00", "#0a6fe0", "#00913a", "#f26a00"];
    this.things.add({ clear: () => { map.dispose(); screen.geometry.dispose(); screen.material.dispose(); } });
    this.each((dt) => {                                     // three programmes, all with bricks in the leading part
      t += dt; const q = (v: number) => Math.round(v / 8) * 8;
      c.fillStyle = show === 0 ? "#7fd0ff" : show === 1 ? "#101830" : "#ffe08a"; c.fillRect(0, 0, 128, 96);
      if (show === 0) { c.fillStyle = "#00913a"; c.fillRect(0, 72, 128, 24); for (let k = 0; k < 3; k++) { c.fillStyle = colors[k]; const a = q((t * 34 + k * 52) % 170) - 32; c.fillRect(a, 56, 32, 16); c.fillRect(a + 8, 48, 16, 8); c.fillStyle = "#111"; c.fillRect(a, 72, 8, 8); c.fillRect(a + 24, 72, 8, 8); } }
      else if (show === 1) { c.fillStyle = "#fff"; for (let k = 0; k < 18; k++) c.fillRect(q((k * 53 + t * 40 * (1 + (k % 3))) % 136), (k * 37) % 96, 3, 3); c.fillStyle = "#c8ccd2"; const y = q(40 + Math.sin(t * 2) * 16); c.fillRect(48, y, 32, 16); c.fillStyle = "#dd0a14"; c.fillRect(40, y + 4, 8, 8); }
      else for (let k = 0; k < 5; k++) { c.fillStyle = colors[k]; const h = q(20 + Math.abs(Math.sin(t * 5 + k)) * 56); c.fillRect(8 + k * 24, 96 - h, 16, h); }
      map.needsUpdate = true;
    });
    const tv = this.bring(box, x + 150, 200); tv.rotation.y = -0.75; void this.fall(tv, 0);
    await this.seat(x); await this.go({ turn: 1, legR: Math.PI / 2, legL: Math.PI / 2, y: 6, headTurn: 0 }, 0.25);
    this.w.say("tv");
    for (let k = 0; k < 3; k++) {
      this.feel(pick([{ mouth: "grin", eyes: "happy" }, { mouth: "wow", eyes: "wide", brow: 1 }, { mouth: "flat", eyes: "squint" }] as Partial<Face>[]));
      for (let i = Math.floor(rnd(5, 12)); i > 0; i--) await this.go({ headNod: rnd(-0.08, 0.08), headRoll: rnd(-0.08, 0.08), roll: rnd(-0.03, 0.03) }, 0.42);
      show = (show + 1) % 3; await this.go({ armR: 1.6 }, 0.17); this.w.sound("tap"); await this.go({ armR: 0.3 }, 0.17);         // zap
    }
    await this.go({ legR: 0, legL: 0, y: 0, headNod: 0 }, 0.25); this.s.fling(box, new THREE.Vector3(6, 7, 0)); this.w.sound("tumble"); await this.wait(0.8);
  }
  private async fall(o: THREE.Object3D, to: number) { let v = 0; await new Promise<void>((done) => { const off = this.each((dt) => { v += 1500 * LDU * dt; o.position.y -= v * dt; if (o.position.y <= to * LDU) { o.position.y = to * LDU; if (v > 3) { v *= -0.3; this.w.sound("drop"); } else { off(); done(); } } }); }); }
  /** Whether a toy of his may drive there, in his own units. */
  protected free(x: number, z: number) { return Math.abs(x) < Math.max(70, this.s.half) && Math.abs(z) < 34; }
  /** He stands there with the remote control, and a little racer drifts round him. */
  protected async rc() {
    const s = this.s, p = s.pose, mine = this.turn, paint = pick([4, 14, 25, 27, 322, 26]), car = await racer(paint), box = new THREE.Group(), pad = await part("3023", 0), wand = await part("3957", 71);
    if (mine !== this.turn) { toss(car.body); toss(pad); toss(wand); throw new Gone(); }
    const size = 0.36, g = this.bring(new THREE.Group(), p.x + 44, 0, 30); g.add(car.body); g.scale.setScalar(size);
    pad.rotation.x = 0.5; wand.position.set(10 * LDU, 14 * LDU, -4 * LDU); wand.scale.setScalar(0.42); box.add(pad, wand); this.bring(box, p.x, 54, 25); this.w.sound("snap");
    this.w.say("rc", "the car is on the floor, the remote control in your hands"); this.feel({ mouth: "smirk", tilt: 0.7 });
    await this.go({ armR: 1.35, armL: 1.35, lean: 0.06, legR: 0, legL: 0 }, 0.25);
    const at = new THREE.Vector2(p.x + 50, 30), v = new THREE.Vector2(), goal = new THREE.Vector2(), home = p.x; let a = 0, slip = 0, smoke = 0, t = 0, leg = 0, high = 0, up = 0, roll = 0, calm = false;
    const next = () => { leg++; for (let n = 0; n < 24; n++) { const w = leg * 2.1 + rnd(-0.5, 0.5), r = rnd(66, 140); goal.set(home + Math.cos(w) * r, Math.sin(w) * r); if (this.free(goal.x, goal.y) && Math.hypot(goal.x - at.x, goal.y - at.y) > 40) return; } goal.set(home + (leg % 2 ? 62 : -62), 30); };
    next();
    this.each((dt) => {
      t += dt; const to = Math.atan2(goal.y - at.y, goal.x - at.x); let off = Math.atan2(Math.sin(to - a), Math.cos(to - a)); if (Math.hypot(goal.x - at.x, goal.y - at.y) < 26 && !calm) { next(); off = 0; }
      const fast = calm ? 0 : 235, hard = Math.min(1, Math.abs(off) / 1.1), grip = 6.5 - 5.2 * hard; a += Math.max(-1, Math.min(1, off * 2)) * 5.4 * dt * (calm ? 0 : 1);
      v.x += (Math.cos(a) * fast - v.x) * Math.min(1, grip * dt); v.y += (Math.sin(a) * fast - v.y) * Math.min(1, grip * dt);
      const x = at.x + v.x * dt, z = at.y + v.y * dt, near = Math.hypot(x - p.x, z) < 46;
      if (!near && (this.free(x, z) || !this.free(at.x, at.y))) at.set(x, z); else { v.multiplyScalar(-0.35); if (near) { const w = Math.atan2(at.y, at.x - p.x); at.set(p.x + Math.cos(w) * 47, Math.sin(w) * 47); } next(); }
      slip = Math.abs(-Math.sin(a) * v.x + Math.cos(a) * v.y); if (high || up) { up -= 620 * dt; high = Math.max(0, high + up * dt); if (!high) { up = 0; roll = 0; this.w.sound("tap"); } }
      g.position.set(at.x * LDU, high * LDU, at.y * LDU); g.rotation.set(high ? (roll += 9 * dt) : 0, -a, slip > 60 ? 0.05 : 0);
      for (const w of car.wheels) w.rotation.z -= (v.length() / (17 * size)) * dt; for (const f of car.front) f.rotation.y = Math.max(-0.6, Math.min(0.6, -off));
      if ((smoke -= dt) < 0 && slip > 70 && !high) { smoke = 0.1; s.puff(at.x - Math.cos(a) * 18, 3, [15, 71], 1, 0.22); }
      const eye = Math.atan2(at.x - p.x, Math.max(6, at.y + 30)); p.turn += (eye * 0.75 - p.turn) * Math.min(1, 7 * dt); p.headTurn += (eye * 0.4 - p.headTurn) * Math.min(1, 9 * dt); p.headNod = 0.14;
      box.position.set((p.x + Math.sin(p.turn) * 25) * LDU, (54 + p.y) * LDU, (p.z + Math.cos(p.turn) * 25) * LDU); box.rotation.set(0, p.turn, -off * 0.25, "YXZ");
    });
    for (let k = 0, n = Math.floor(rnd(16, 26)); k < n; k++) {
      await this.go({ armR: rnd(1.15, 1.5), armL: rnd(1.15, 1.5), roll: rnd(-0.09, 0.09), headRoll: rnd(-0.12, 0.12) }, 0.32);
      if (slip > 90) this.feel({ mouth: pick(["grin", "wow", "o"] as const), eyes: pick(["wide", "happy", "squint"] as const), brow: 1 });
      if (k % 7 === 5) { up = 250; high = 0.1; this.w.sound("boing"); this.feel({ mouth: "wow", eyes: "wide", brow: 1.3 }); }
    }
    const crash = Math.random() < 0.45; calm = true; await this.wait(0.35);
    if (crash) {                                            // right into his feet
      this.frames.clear(); const from = g.position.clone(); let k = 0; g.rotation.set(0, -Math.atan2(-from.z, p.x * LDU - from.x), 0); this.feel({ mouth: "a", eyes: "wide", brow: 1.5 });
      const off = this.each((dt) => { k = Math.min(1, k + dt / 0.3); g.position.lerpVectors(from, new THREE.Vector3((p.x + 8) * LDU, 0, 10 * LDU), k * k); }); await this.go({ armR: 2.6, armL: 2.6, turn: 0, headTurn: 0 }, 0.3, "snap"); off();
      this.w.sound("bonk"); s.fling(g, new THREE.Vector3(rnd(-6, 6), 12, 6)); s.fling(box, new THREE.Vector3(3, 15, 3)); void this.go({ roll: Math.PI / 2 }, 0.32, "drop").catch(() => 0); await this.go({ y: 24 }, 0.14, "snap"); await this.go({ y: 9 }, 0.2, "drop"); this.w.sound("drop"); s.puff(p.x, 4, [71, 72, paint], 9, 0.5);
      this.feel({ mouth: "frown", eyes: "squint", tilt: -1 }); await this.wait(1.1); this.feel({ mouth: "smirk" }); await this.go({ roll: 0, y: 0, armR: 0, armL: 0 }, 0.35);
    } else { s.fling(box, new THREE.Vector3(-3, 15, -2)); this.feel({ mouth: "grin", eyes: "happy" }); await this.go({ turn: 0, headTurn: 0, armR: 2.9, armL: 2.9 }, 0.2, "snap"); await this.hop(22); await this.go({ lean: 0.6, armR: 0.3, armL: -0.4 }, 0.25); await this.wait(0.5); }
  }
  /** Sitting down with a tech deck: flips, spins and grinds for one hand. */
  protected async deck() {
    const s = this.s, p = s.pose, mine = this.turn, paint = pick([4, 25, 322, 27, 26]), board = await part("42511c01", paint), top = await part("3035", 71), ramp = await part("3037", 4), rail = await part("3010", 14), foot = [await part("3001", 72), await part("3001", 72)];
    if (mine !== this.turn) { for (const o of [board, top, ramp, rail, ...foot]) toss(o); throw new Gone(); }
    const x = p.x, table = new THREE.Group(); foot.forEach((f, k) => { f.position.set((k ? 1 : -1) * 48 * LDU, 24 * LDU, 0); table.add(f); }); top.position.y = 32 * LDU; table.add(top); ramp.position.set(-52 * LDU, 56 * LDU, 0); ramp.rotation.y = -Math.PI / 2; rail.position.set(30 * LDU, 56 * LDU, -12 * LDU); table.add(ramp, rail); this.bring(table, x, 0, 50); this.w.sound("snap");
    await this.seat(x); this.w.sound("snap"); await this.go({ y: 6, legR: Math.PI / 2, legL: Math.PI / 2, armR: 1.35, armL: 0.7, headNod: 0.28, lean: 0.12 }, 0.28);
    const b = new THREE.Box3().setFromObject(board), c = b.getCenter(new THREE.Vector3()), z = b.getSize(new THREE.Vector3()), flat = new THREE.Group(), g = this.bring(new THREE.Group(), x, 40, 46), deck = { x: 0, y: 0, pitch: 0, yaw: 0, roll: 0 }; board.position.sub(new THREE.Vector3(c.x, b.min.y, c.z)); flat.add(board); if (z.z > z.x) flat.rotation.y = Math.PI / 2; g.add(flat); g.scale.setScalar(0.5);
    this.w.say("deck"); this.feel({ mouth: "smirk", tilt: 0.4, look: [0, 1] });
    const flow = { from: { ...deck }, to: { ...deck }, t: 1, long: 1, arc: 0, turns: { pitch: 0, yaw: 0, roll: 0 } };
    this.each((dt) => { flow.t = Math.min(1, flow.t + dt / flow.long); const e = flow.t * flow.t * (3 - 2 * flow.t); for (const k of ["x", "y", "pitch", "yaw", "roll"] as const) deck[k] = flow.from[k] + (flow.to[k] - flow.from[k]) * e;
      const hop = Math.sin(flow.t * Math.PI) * flow.arc; g.position.set((x + deck.x) * LDU, (33 + deck.y + hop) * LDU, 50 * LDU); g.rotation.set(deck.roll + flow.turns.roll * e, deck.yaw + flow.turns.yaw * e, deck.pitch + flow.turns.pitch * e + (flow.arc ? Math.cos(flow.t * Math.PI) * 0.4 : 0), "YZX");
      p.armR += (1.28 + (deck.y + hop) * 0.012 - p.armR) * Math.min(1, dt * 18); p.turn += (deck.x * 0.006 - p.turn) * Math.min(1, dt * 8); });
    const slide = async (to: Partial<typeof deck>, long: number, arc = 0, turns: Partial<typeof flow.turns> = {}) => { flow.from = { ...deck }; flow.to = { ...deck, ...to }; flow.t = 0; flow.long = long; flow.arc = arc; flow.turns = { pitch: 0, yaw: 0, roll: 0, ...turns }; if (arc) this.w.sound("tap"); await this.wait(long + 0.02); if (arc) this.w.sound("snap"); };
    const full = Math.PI * 2, tricks: [string, () => Promise<void>][] = [
      ["kickflip", async () => slide({ x: deck.x + rnd(-12, 12) }, 0.5, 34, { roll: full })], ["heelflip", async () => slide({}, 0.5, 34, { roll: -full })], ["shove it", async () => slide({}, 0.5, 26, { yaw: full })], ["tre flip", async () => slide({}, 0.62, 44, { roll: full, yaw: full })],
      ["ramp", async () => { await slide({ x: 4, y: 0 }, 0.25); await slide({ x: -46, y: 17, pitch: -0.7 }, 0.32); await slide({ x: -8, y: 0, pitch: 0 }, 0.6, 46, { pitch: -full }); }], ["grind", async () => { await slide({ x: -14 }, 0.2); await slide({ x: 8, y: 26, yaw: 0 }, 0.3, 14); this.w.sound("lift"); await slide({ x: 52, y: 26 }, 0.6); await slide({ x: 20, y: 0 }, 0.35, 12); }],
    ];
    for (let k = 0, old = "", n = Math.floor(rnd(5, 9)); k < n; k++) { const one = pick(tricks.filter(([w]) => w !== old)); old = one[0]; await slide({ x: deck.x + (deck.x > 0 ? -18 : 18) }, 0.28); await one[1](); this.feel(pick([{ mouth: "grin", eyes: "happy" }, { mouth: "o", eyes: "squint", look: [0, 1] }, { mouth: "smirk", tilt: 0.5 }] as Partial<Face>[])); await this.go({ headRoll: rnd(-0.15, 0.15), headNod: rnd(0.15, 0.3) }, 0.2); }
    this.feel({ mouth: "wow", eyes: "wide", brow: 1.2 }); await slide({ x: 0, y: 60 }, 0.6, 40, { roll: full * 2, yaw: full }); this.frames.clear();
    if (Math.random() < 0.5) { this.w.sound("bonk"); s.fling(g, new THREE.Vector3(rnd(-4, 4), 9, 9)); await this.go({ headNod: -0.35, squash: 0.1 }, 0.1, "snap"); this.feel({ mouth: "flat", eyes: "squint", tilt: 1 }); await this.go({ squash: 0, headNod: 0 }, 0.25); await this.wait(0.8); }
    else { await this.go({ armR: 3, armL: 3 }, 0.12, "snap"); this.w.sound("snap"); this.feel({ mouth: "grin", eyes: "happy" }); await this.wait(0.9); s.fling(g, new THREE.Vector3(5, 13, 0)); }
    await this.go({ y: 0, legR: 0, legL: 0, armR: 0, armL: 0, lean: 0, turn: 0, headNod: 0 }, 0.25); this.w.sound("tumble"); s.fling(table, new THREE.Vector3(pick([-9, 9]), 6, 8));
  }
  protected line() { return Math.random() < 0.5 ? this.skate() : this.surf(); }
  /** He does whatever he just thought up, move by move. */
  protected async whim() {
    const mine = this.turn; let act: Whim | null = null; void this.w.whim().then((a) => (act = a), () => (act = { title: "", steps: [] }));
    while (!act) await this.fidget(); if (mine !== this.turn) throw new Gone();
    const { title, steps } = act as Whim, s = this.s, p = s.pose, on = p.x; let held: THREE.Object3D | null = null; if (title) this.w.say("whim", title);
    const let_ = (v: THREE.Vector3) => { if (held) { s.fling(held, v); held = null; } }; this.prop({ clear: () => { if (held) toss(held); } });
    for (const q of steps) {
      const long = q.secs ?? 0.35, far = this.inside(on + (q.to ?? 0) * Math.min(150, s.half)), times = Math.round(q.times ?? 1);
      if (q.do === "pose") { const to: Partial<Pose> = {}; for (const k of ["armR", "armL", "legR", "legL", "lean", "roll"] as const) if (q[k] !== undefined) to[k] = q[k]; if (q.head !== undefined) to.headTurn = q.head; if (held) { to.armR = Math.max(2.3, to.armR ?? 2.7); to.armL = Math.max(2.3, to.armL ?? 2.7); } await this.go({ ...to, y: Math.abs(to.roll ?? p.roll) > 1 ? 10 : 0 }, long); }
      else if (q.do === "hop") { this.w.sound("boing"); await this.hop(q.high ?? 26); }
      else if (q.do === "spin") { const n = Math.min(4, times); await this.go({ turn: Math.PI * 2 * n }, 0.4 + 0.22 * n, "soft"); p.turn = 0; }
      else if (q.do === "flip") { const n = Math.min(3, times), way = pick([-1, 1]), high = Math.max(50, q.high ?? 60), t = 0.24 + n * 0.08; await this.go({ squash: 0.16, armR: -0.7, armL: -0.7 }, 0.12, "snap"); this.w.sound("boing"); void this.go({ roll: p.roll + way * Math.PI * 2 * n }, t * 2, "line").catch(() => 0); await this.go({ y: high, squash: 0, armR: 2.6, armL: 2.6 }, t, "snap"); await this.go({ y: 0 }, t, "drop"); p.roll = 0; this.w.sound("tap"); s.puff(p.x, 3, [71, 15], 5, 0.3); await this.go({ squash: 0.14, armR: held ? 2.7 : 0.4, armL: held ? 2.7 : 0.4 }, 0.09, "snap"); await this.go({ squash: 0 }, 0.14); }
      else if (q.do === "walk") await this.walk(far, 1.4);
      else if (q.do === "slide") { this.w.sound("lift"); await this.go({ x: far, lean: -0.25, legR: 0.5, legL: -0.2 }, Math.max(0.3, long)); await this.go({ lean: 0, legR: 0, legL: 0 }, 0.15); }
      else if (q.do === "face") this.feel({ mouth: (q.mouth ?? "grin") as Face["mouth"], eyes: q.mouth === "wow" ? "wide" : q.mouth === "grin" ? "happy" : q.mouth === "flat" ? "squint" : "open", brow: q.mouth === "wow" ? 1.2 : 0.3, tilt: q.mouth === "smirk" ? 0.8 : q.mouth === "frown" ? -1 : 0 });
      else if (q.do === "puff") { s.puff(p.x, p.y + 60, [q.color ?? 14, 15], 12, 0.8); this.w.sound("tumble"); }
      else if (q.do === "wait") await this.wait(Math.min(1, long));
      else if (q.do === "grab") {
        let_(new THREE.Vector3(5, 11, -3)); const o = await part(q.thing ?? "3001", q.color ?? 4).catch(() => null); if (mine !== this.turn) { if (o) toss(o); throw new Gone(); } if (!o) continue;
        const b = new THREE.Box3().setFromObject(o), z = b.getSize(new THREE.Vector3()), g = new THREE.Group(); o.position.sub(b.getCenter(new THREE.Vector3()).setY(b.min.y)); g.add(o); if (z.z > z.x * 1.3) o.parent!.rotation.y = Math.PI / 2; g.scale.setScalar(Math.min(1.2, (110 * LDU) / Math.max(z.x, z.y, z.z))); s.overhead.add(g); held = g; let t = 0;
        const off = this.each((dt) => { t = Math.min(1, t + dt / 0.35); g.position.y = (1 - t) ** 2 * 120 * LDU; }); await this.go({ armR: 2.75, armL: 2.75 }, 0.36); off(); g.position.y = 0; this.w.sound("snap");
      }
      else if (q.do === "throw") { await this.go({ lean: -0.3, armR: 3, armL: 3 }, 0.18); this.w.sound("boing"); let_(new THREE.Vector3(rnd(-9, 9), 13, 7)); await this.go({ lean: 0.35, armR: 1.3, armL: 1.3 }, 0.12, "snap"); await this.go({ lean: 0 }, 0.2); }
      else if (q.do === "juggle") {
        let_(new THREE.Vector3(4, 12, 0)); const n = Math.max(3, Math.min(6, times)), all = await Promise.all(Array.from({ length: n }, (_, k) => part(q.thing === "3001" || !q.thing ? "3005" : q.thing, [q.color ?? 4, 14, 322, 25, 15, 27][k]).catch(() => part("3005", 4)))); if (mine !== this.turn) { all.forEach(toss); throw new Gone(); }
        const ring = all.map((o) => { const g = this.bring(new THREE.Group(), p.x, 60, 24), z = new THREE.Box3().setFromObject(o).getSize(new THREE.Vector3()); g.add(o); g.scale.setScalar(Math.min(1, (34 * LDU) / Math.max(z.x, z.y, z.z))); return g; }); let t = 0;
        const off = this.each((dt) => { t += dt; ring.forEach((g, k) => { const w = (t * 0.95 + k / n) % 1, right = w < 0.5, u = (w * 2) % 1; g.position.set((p.x + (right ? -22 + 44 * u : 22 - 44 * u)) * LDU, (right ? 58 + 4 * (52 + n * 7) * u * (1 - u) : 58 - 12 * u * (1 - u)) * LDU, 26 * LDU); g.rotation.set(t * 6 + k, t * 4, 0); }); });
        this.feel({ mouth: "o", eyes: "wide", look: [0, -1] }); for (let k = 0; k < 9; k++) await this.go({ armR: k % 2 ? 1.75 : 1.2, armL: k % 2 ? 1.2 : 1.75, headRoll: k % 2 ? 0.08 : -0.08, headNod: -0.18 }, 0.26); off(); this.w.sound("tumble"); for (const g of ring) s.fling(g, new THREE.Vector3(rnd(-5, 5), rnd(4, 11), rnd(0, 5))); await this.go({ armR: 1.4, armL: 1.4, headNod: 0.2, headRoll: 0 }, 0.15);
      }
      else if (q.do === "ride") { let_(new THREE.Vector3(5, 11, -3)); await this.up(); await this[(["skate", "surf", "bike", "car"] as const).find((r) => r === q.ride) ?? "skate"](); if (!title) this.feel({ mouth: "grin" }); }
      else if (q.do === "portal") { let_(new THREE.Vector3(5, 11, -3)); await this.up(); await this.portal(); }
    }
    let_(new THREE.Vector3(rnd(-7, 7), 12, 5)); await this.up(); this.feel({ mouth: "grin", eyes: "happy" }); await this.go({ lean: 0.6, armR: 0.3, armL: -0.4 }, 0.25); await this.wait(0.5);
  }
  protected bike() { return this.skate(); } protected car() { return this.skate(); } protected portal() { return this.jump(); }
  protected async skate() {
    const s = this.s, way = pick([-1, 1]);
    await this.walk(this.inside(-way * s.half * 0.6), 1.3);
    const board = this.bring(await part("42511c01", pick([4, 25, 322])), s.pose.x, 0), size = new THREE.Box3().setFromObject(board), high = (size.max.y - size.min.y) / LDU, long = size.max.x - size.min.x, wide = size.max.z - size.min.z;
    const deck = -size.min.y, flat = wide > long ? Math.PI / 2 : 0;
    board.rotation.y = flat; this.w.sound("drop"); this.w.say("skate"); this.feel({ mouth: "grin", tilt: 0.4 });
    await this.hop(24); await this.go({ y: high * 0.8, turn: way * 1.1, armR: 1, armL: 1, lean: 0.1, legR: 0.25, legL: -0.25 }, 0.17);
    let v = 0, trail = 0;
    this.each((dt) => {
      v = Math.min(430, v + 520 * dt); s.pose.x += way * v * dt;
      if (way * s.pose.x > s.half + 120) s.pose.x = -way * (s.half + 120);
      board.position.set(s.pose.x * LDU, deck + (s.pose.y - high * 0.8) * LDU, 0); board.rotation.x = 0;
      if ((trail -= dt) < 0) { trail = 0.17; s.puff(s.pose.x - way * 22, 3, [71, 15], 2, 0.22); }
    });
    for (let k = 0; k < 5; k++) { await this.go({ lean: 0.3, roll: way * 0.1, armR: 1.6, armL: 0.6 }, 0.42); if (k % 2) { this.w.sound("boing"); await this.go({ y: high * 0.8 + 52, armR: 2.8, armL: 2.8, roll: 0 }, 0.25, "snap"); await this.go({ y: high * 0.8, armR: 1, armL: 1 }, 0.25, "drop"); this.w.sound("drop"); } else await this.go({ lean: -0.08, roll: -way * 0.08, armR: 0.6, armL: 1.6 }, 0.42); }
    while (Math.abs(s.pose.x) > s.half * 0.7) await this.wait(BEAT);
    this.frames.clear(); s.fling(board, new THREE.Vector3(way * 9, 3, 0)); void this.go({ x: this.inside(s.pose.x + way * 40) }, 0.3, "snap").catch(() => 0); await this.go({ y: 0, turn: 0, legR: 0, legL: 0, lean: 0 }, 0.3); await this.wave();
  }
  protected async surf() {
    const s = this.s, way = pick([-1, 1]), blue = [322, 1, 41, 15];
    await this.walk(this.inside(-way * s.half * 0.5));
    const mine = this.turn, stud = await loose("6141"), board = await part("90397", pick([25, 4, 14, 27]));
    if (mine !== this.turn) throw new Gone();
    const n = 54, sea = this.bring(new THREE.Group(), 0, 0), drops = Array.from({ length: n }, (_, k) => { const m = mesh(stud.list, blue[k % 9 === 0 ? 3 : k % 3]); m.scale.setScalar(1.5); sea.add(m); return m; });
    this.bring(board, s.pose.x, 0); const size = new THREE.Box3().setFromObject(board), sz = size.getSize(new THREE.Vector3()), flat = sz.x >= sz.z && sz.x >= sz.y;
    let t = 0, x = s.pose.x, grow = 0;
    const wave = (a: number) => (34 + 14 * Math.sin(t * 2.2)) * Math.exp(-(((a - x + way * 30) / 105) ** 2)) * grow;
    const quiet = this.each((dt) => {
      t += dt; grow = Math.min(1, grow + dt * 1.6); x += way * 135 * grow * dt;
      drops.forEach((m, k) => { const row = k % 3, a = x + ((Math.floor(k / 3) / (n / 3)) - 0.5) * 380, y = wave(a) * (1 - row * 0.3) + 3 * Math.sin(a * 0.06 + t * 7 + row); m.position.set(a * LDU, Math.max(1, y) * LDU, (row - 1) * 20 * LDU); m.rotation.set(Math.sin(t * 5 + k) * 0.3, t + k, Math.cos(a * 0.03 + t * 4) * 0.4); });
      const y = wave(x) + 8; s.pose.x = x; s.pose.y = y + 4; board.position.set(x * LDU, y * LDU, 0.2);
      board.rotation.set(0, flat ? 0 : Math.PI / 2, way * 0.14 + Math.sin(t * 3) * 0.08); s.pose.roll = -way * 0.12 + Math.sin(t * 3) * 0.1;
    });
    this.w.say("surf"); this.feel({ mouth: "grin", eyes: "happy" });
    await this.go({ turn: way * 1.35, lean: 0.12, armR: 1.4, armL: 1.4, legR: 0.45, legL: -0.45 }, 0.25);
    while (way * x < s.half - 30) await this.go({ armR: rnd(0.9, 1.9), armL: rnd(0.9, 1.9), headRoll: rnd(-0.12, 0.12) }, 0.25);
    quiet(); this.w.sound("tumble"); for (const m of drops) s.fling(m, new THREE.Vector3(rnd(-5, 5), rnd(2, 9), 0)); s.fling(board, new THREE.Vector3(way * 4, 9, 0));
    await this.go({ y: 0, roll: 0, turn: 0, legR: 0, legL: 0, lean: 0, armR: 0, armL: 0 }, 0.3); await this.wait(0.6);
  }
  private async sleep() {
    await this.go({ armR: 2.8, armL: 2.8, headNod: -0.3 }, 0.4); this.feel({ eyes: "blink", mouth: "wow" }); await this.wait(0.7);
    const p = this.s.pose; this.bring(await part("3022", 15), p.x - 88, 8, 0); this.w.sound("snap");
    this.feel({ eyes: "blink", mouth: "flat" }); await this.go({ y: 12, roll: Math.PI / 2, x: this.inside(p.x), armR: 0.2, armL: 0.5, headNod: 0, turn: 0.25 }, 0.4, "drop"); this.w.sound("drop");
    this.asleep = true;
    for (let k = 0, n = Math.floor(rnd(6, 12)); k < n; k++) { this.feel({ eyes: "blink", mouth: "o" }); await this.go({ squash: -0.03, headRoll: 0.05 }, 0.9, "soft"); if (k % 2) this.s.puff(p.x - 60, 60, [15], 1, 0.4); this.feel({ eyes: "blink", mouth: "m" }); await this.go({ squash: 0.02, headRoll: 0 }, 0.9, "soft"); }
    this.asleep = false; this.feel({ eyes: "wide", mouth: "wow", brow: 1.4 }); this.w.sound("boing"); await this.go({ y: 0, roll: 0, squash: 0 }, 0.25); this.w.say("sleep"); await this.go({ headTurn: 0.6 }, 0.17); await this.go({ headTurn: -0.6 }, 0.25); await this.wait(0.5);
  }
  private async teach() {
    const x = this.inside(rnd(-0.5, 0.2) * this.s.half); await this.walk(x);
    const board = new THREE.Group(); for (let k = 0; k < 3; k++) { const b = await part("3001", k === 1 ? 2 : 2); b.position.y = (k + 1) * 24 * LDU; board.add(b); }
    this.bring(board, x - 74, 0, -14); this.w.sound("snap");
    const class_ = await Promise.all([4, 14, 1, 25].map((c) => part("3003", c)));
    class_.forEach((b, k) => { this.bring(b, x + 90 + k * 52, 24, 6); b.rotation.y = rnd(-0.3, 0.3); });
    let t = 0; this.each((dt) => { t += dt; class_.forEach((b, k) => { b.position.y = (24 + Math.max(0, Math.sin(t * 3 + k * 1.9)) ** 8 * 14) * LDU; }); });       // one of them cannot sit still
    this.w.say("teach"); this.feel({ mouth: "smile", tilt: 0.5, brow: 0.6 });
    for (let k = 0; k < 7; k++) { await this.go(k % 2 ? { turn: -0.8, armR: 1.9, armL: 0, headTurn: 0.4 } : { turn: 0.8, armL: 1.5, armR: 0.3, headTurn: 0, headNod: 0.08 }, 0.25); await this.wait(rnd(0.5, 1)); }
    this.w.sound("tumble"); for (const b of class_) this.s.fling(b, new THREE.Vector3(rnd(1, 6), rnd(5, 9), 0)); this.feel({ eyes: "happy", mouth: "grin" }); await this.go({ turn: 0, armL: 0, armR: 2.6, handR: 0.5 }, 0.2); await this.wait(1);
  }
  protected async joke() { this.w.say("joke"); this.feel({ mouth: "smirk", brow: 0.8 }); for (let k = 0; k < 8; k++) await this.go({ armR: rnd(0.4, 1.7), armL: rnd(0.2, 1.4), headRoll: rnd(-0.12, 0.12), turn: rnd(-0.3, 0.3) }, 0.42); this.feel({ eyes: "wink", mouth: "grin" }); await this.go({ armR: 1.5, armL: 1.5, handR: 1.2, handL: -1.2, headRoll: 0.2, turn: 0 }, 0.17); await this.wait(1.1); }
  protected async mutter() { this.w.say("mutter"); for (let k = 0; k < 3; k++) { this.feel({ look: [k % 2 ? 1 : -1, 0.4], mouth: "flat", tilt: k - 1 }); await this.walk(this.inside(this.s.pose.x + (k % 2 ? -1 : 1) * rnd(50, 110)), 0.8); await this.go({ armR: 1.9, handR: 0.6, headNod: 0.15 }, 0.2); await this.wait(0.7); await this.go({ armR: 0, headNod: 0 }, 0.2); } }
  private async show() {
    const b = this.w.next(); if (!b) return;
    const mine = this.turn, got = await loose(b.ldraw), brick = new THREE.Group(), inner = mesh(got.list, b.color); if (mine !== this.turn) throw new Gone();
    brick.add(inner); const box = new THREE.Box3().setFromObject(inner), size = box.getSize(new THREE.Vector3()).divideScalar(LDU), s = Math.min(1.5, Math.max(1, 26 / Math.max(size.x, size.y, size.z)), 92 / Math.max(size.x, size.z), 46 / size.y);
    inner.position.copy(box.getCenter(new THREE.Vector3())).negate().setY(-box.min.y); brick.scale.setScalar(s); if (size.z > size.x) inner.rotation.y = 0;
    await this.go({ lean: 0.5, armR: 0.9, armL: 0.9, squash: 0.08 }, 0.2); this.w.sound("lift");
    this.s.overhead.add(brick); this.things.add({ clear: () => { toss(brick); if (got.own) got.list.forEach((p) => p.geometry.dispose()); } });
    this.feel({ mouth: "grin", brow: 1 }); await this.go({ lean: 0, armR: 2.75, armL: 2.75, squash: 0 }, 0.25); this.w.say("show", b.name);
    for (let k = 1; k <= 12; k++) { brick.rotation.y = (k * Math.PI) / 6; await this.go({ roll: k % 2 ? 0.05 : -0.05 }, 0.2, "snap"); }
    this.feel({ eyes: "squint", mouth: "flat", tilt: 1 }); await this.go({ lean: -0.25, roll: 0 }, 0.2); this.s.fling(brick, new THREE.Vector3(-this.s.pose.x * LDU * 0.5, 22, -4)); this.w.sound("boing");
    await this.go({ lean: 0.3, armR: 1.5, armL: 1.5 }, 0.12, "snap"); this.feel({ mouth: "smile", look: [0, -1], brow: 1 }); await this.go({ lean: 0, headNod: -0.3 }, 0.2); await this.wait(0.8);
  }
  /** His own thing: thought up, put together brick by brick, shown off with everything that moves, and swept away for good. */
  /** Whether this build of his may stay where it stands. */
  protected stays(_: { group: THREE.Group; list: THREE.Object3D[]; forget: () => void }) { return false; }
  /** Goes where there is room to build something. */
  protected async spread() { /* on his strip he always has it */ }
  /** The side of him with more room to be seen: 1 or -1. */
  protected roomier() { return this.s.pose.x > 0 ? -1 : 1; }
  private async own() {
    const wish = this.wish ?? "", s = this.s, time = rnd(14, 48); this.wish = null;                  // he gives himself a random while for it
    if (wish) this.w.say("order", `he asked for: ${wish}`);
    const mine = this.turn; let ready: Toy | null = null, lost = "";
    void this.w.toy(wish).then((t) => (ready = t), (e: Error) => (lost = e.message));
    this.feel({ look: [0, -1], mouth: "flat", brow: 0.8 });
    for (let k = 0; !ready && !lost; k++) { if (k % 14 === 8) this.w.think(); await this.go({ armR: k % 2 ? 2.2 : 2, headRoll: k % 2 ? 0.1 : -0.1, handR: 0.6 }, 0.3); if (k % 9 === 8) { await this.go({ armR: 0 }, 0.2); await this.walk(this.inside(-s.pose.x * 0.6 + rnd(-60, 60)), 0.9); } }
    this.w.thought();
    if (lost) { if (wish) this.w.say("lost", lost); this.feel({ mouth: "frown", tilt: -1 }); await this.go({ armR: 1.4, armL: 1.4, handR: 1.3, handL: -1.3, headRoll: 0.2 }, 0.2); await this.wait(1.6); return; }
    const toy = ready!; this.feel({ mouth: "grin", eyes: "wide", brow: 1.4 }); this.w.sound("win"); await this.go({ armR: 3, headRoll: 0 }, 0.17); await this.wait(0.4);
    await this.spread(); this.feel({ mouth: "grin", eyes: "wide", brow: 1.4 });
    let sheet: THREE.Object3D | null = null;
    if (toy.drawing) {                                      // the picture out of his head, held up so that you see what it is going to be
      const map = await new THREE.TextureLoader().loadAsync(toy.drawing).catch(() => null); if (mine !== this.turn) { map?.dispose(); throw new Gone(); }
      if (map) {
        map.colorSpace = THREE.SRGBColorSpace; const paper = new THREE.Group(), face = new THREE.Mesh(new THREE.PlaneGeometry(74 * LDU, 74 * LDU), new THREE.MeshBasicMaterial({ map, toneMapped: false })), back = new THREE.Mesh(new THREE.BoxGeometry(80 * LDU, 80 * LDU, 1.2 * LDU), new THREE.MeshStandardMaterial({ color: "#f7f1df", roughness: 0.9 }));
        face.position.z = 0.8 * LDU; paper.add(back, face); paper.position.set(p0(s), 128 * LDU, 8 * LDU); s.scene.add(paper); sheet = s.shows = paper; this.things.add({ clear: () => { s.shows = null; paper.removeFromParent(); map.dispose(); for (const m of [face, back]) { m.geometry.dispose(); m.material.dispose(); } } });
        this.w.say("dream", `${toy.title}. ${toy.thought ?? ""}${toy.again ? " You built it once before, from memory." : ""}`); this.w.sound("lift"); let t = 0; const off = this.each((dt) => { t = Math.min(1, t + dt / 0.35); paper.scale.setScalar(Math.max(0.01, 1 - (1 - t) ** 3)); paper.position.x = p0(s); });
        for (let k = 0; k < 9; k++) await this.go({ armR: 2.75, armL: 2.75, roll: k % 2 ? 0.05 : -0.05, headRoll: k % 2 ? -0.06 : 0.06 }, 0.42); off();
      }
    }
    const got = await s.small(toy.bricks, 120, 88); if (mine !== this.turn) { got.forget(); throw new Gone(); }
    const mess = { clear: got.forget }; this.things.add(mess);
    const way = this.roomier(), edge = Math.max(s.half - got.wide / 2, Math.abs(s.pose.x) + got.wide / 2 + 48), x = Math.max(-edge, Math.min(edge, s.pose.x + way * (got.wide / 2 + 48))), n = got.list.length, home = got.list.map((m) => ({ p: m.position.clone(), q: m.quaternion.clone() }));
    if (sheet) { const page = sheet, from = page.position.clone(), to = new THREE.Vector3((s.pose.x - way * 58) * LDU, 38 * LDU, -6 * LDU); let t = 0; const off = this.each((dt) => { t = Math.min(1, t + dt / 0.4); page.position.lerpVectors(from, to, t * t * (3 - 2 * t)); page.scale.setScalar(1 - 0.12 * t); page.rotation.x = -0.12 * t; if (t >= 1) off(); }); }      // it stands beside him while he works from it
    got.group.position.set(x * LDU, 0, 0); s.scene.add(got.group); got.group.updateMatrixWorld(true); for (const m of got.list) m.visible = false;
    if (!wish && !toy.drawing) this.w.say("own", `${toy.title}, ${n} bricks`);
    await this.go({ ...STAND, x: s.pose.x, turn: way * 0.9 }, 0.2); this.feel({ mouth: "smirk", tilt: 0.6, look: [way * 0.5, 0.6] });
    const fly: { m: THREE.Object3D; from: THREE.Vector3; to: (typeof home)[number]; t: number }[] = [];
    this.each((dt) => { for (const f of [...fly]) { f.t = Math.min(1, f.t + dt / 0.33); const e = f.t * f.t * (3 - 2 * f.t); f.m.position.lerpVectors(f.from, f.to.p, e); f.m.position.y += (Math.sin(e * Math.PI) * 46 * LDU) / got.group.scale.y; f.m.rotation.set((1 - e) * 5, (1 - e) * 4, 0); if (f.t >= 1) { f.m.position.copy(f.to.p); f.m.quaternion.copy(f.to.q); fly.splice(fly.indexOf(f), 1); this.w.sound(n > 60 && fly.length ? "tap" : "snap"); } } });
    const hand = new THREE.Vector3(), beat = Math.max(BEAT * 2, Math.min(0.5, time / n)), many = Math.max(1, Math.ceil(beat * n / time));
    for (let k = 0, swing = 0; k < n; swing++) {
      await this.go({ lean: 0.42, armR: 0.7, armL: swing % 2 ? 0.7 : 0.2, headNod: 0.2 }, beat / 2, "snap");
      s.grip.getWorldPosition(hand); got.group.worldToLocal(hand);
      for (let j = 0; j < many && k < n; j++, k++) { const m = got.list[k]; m.position.copy(hand); m.visible = true; fly.push({ m, from: hand.clone(), to: home[k], t: -j * 0.12 }); }
      await this.go({ lean: 0.05, armR: 1.7, armL: swing % 2 ? 1.7 : 0.4, headNod: 0 }, beat / 2, "snap");
      if (swing % 14 === 13) { this.feel({ eyes: "squint", mouth: "o", tilt: 0.8 }); await this.go({ headRoll: 0.25, lean: 0, armR: 2.2 }, 0.2); await this.wait(0.6); this.feel({ mouth: "smirk", tilt: 0.6, look: [way * 0.5, 0.6] }); await this.go({ headRoll: 0 }, 0.12); }
    }
    while (fly.length) await this.wait(BEAT);
    this.feel({ mouth: "grin", eyes: "happy" }); this.w.sound("win"); await this.hop(28);
    // What can move, moves. What has wheels also goes for a drive.
    const moves = toy.joints.filter((j) => j.kind !== "turn"), rolls = toy.joints.filter((j) => j.kind === "wheel").length >= 2;
    this.w.say(moves.length ? "drive" : "proud", `${toy.title}, ${n} bricks${moves.length ? ", it has " + [...new Set(moves.map((j) => (j.kind === "hinge" ? "parts on hinges" : j.kind + "s")))].join(" and ") : ""}`);
    if (moves.length) {
      const clip = showOff(toy.joints); let t = 0, v = 0; clip.seconds = Math.max(4, clip.seconds);
      const box = new THREE.Box3().setFromObject(got.group), along = box.max.x - box.min.x >= box.max.z - box.min.z;
      if (rolls && !along) { for (let k = 0; k < 3; k++) { got.group.rotation.y += Math.PI / 6; await this.wait(BEAT); } }
      this.each((dt) => { t = (t + dt) % clip.seconds; const at = carried(toy.joints, clip, t); got.list.forEach((m, k) => { const g = at.get(String(k)); if (g) { m.matrix.compose(home[k].p, home[k].q, m.scale); const off = off0(home[k].p, toy.bricks[k]); m.matrix.premultiply(new THREE.Matrix4().makeTranslation(off.x, off.y, off.z).multiply(g).multiply(new THREE.Matrix4().makeTranslation(-off.x, -off.y, -off.z))); m.matrix.decompose(m.position, m.quaternion, m.scale); } });
        if (rolls) { v += (Math.sin(t * 1.1) * 120 - v) * Math.min(1, dt * 4); got.group.position.x = Math.max(-s.half * LDU, Math.min(s.half * LDU, got.group.position.x + v * LDU * dt)); } });
      for (let k = 0; k < 18; k++) { const to = got.group.position.x / LDU - s.pose.x; await this.go({ turn: Math.max(-1, Math.min(1, to / 90)), armR: k % 2 ? 2.8 : 1.9, armL: k % 2 ? 1.9 : 2.8, y: 0 }, 0.33); }
    } else { for (let k = 0; k < 4; k++) { await this.go({ armL: way > 0 ? 1.7 : 0, armR: way > 0 ? 0 : 1.7, headTurn: k % 2 ? way * 0.4 : -way * 0.3 }, 0.25); await this.wait(0.8); } }
    await this.wait(1.2); this.frames.clear();
    if (this.stays(got)) { this.things.delete(mess); this.feel({ mouth: "grin", eyes: "happy" }); await this.wave(); return; }
    this.feel({ tilt: 1.2, mouth: "grin" }); const at = got.group.position.x / LDU; await this.walk(this.inside(at - Math.sign(at - s.pose.x || 1) * (got.wide / 2 + 20)), 1.8);
    const kick = Math.sign(at - s.pose.x || 1); await this.go({ turn: kick * 1.3, legR: -0.7, lean: -0.1 }, 0.2); await this.go({ legR: 1.4, lean: -0.3 }, 0.12, "snap");
    this.w.sound("apart"); this.w.sound("tumble"); for (const m of [...got.list]) s.fling(m, new THREE.Vector3(kick * rnd(2, 15), rnd(2, 14), rnd(-3, 5)));
    await this.go({ legR: 0, lean: 0, turn: 0 }, 0.25); this.feel({ eyes: "happy", mouth: "smile" }); await this.go({ armR: 1.2, armL: 1.2, handR: 0.8 }, 0.12); await this.go({ armR: 0.8, armL: 0.8, handR: -0.8 }, 0.12); await this.wait(1.6);
  }
}
const p0 = (s: Figure) => s.pose.x * LDU;
/** How far the small build was shifted to stand on the floor: the joints are told in the kit's own place. */
function off0(p: THREE.Vector3, b: Ghost) { return new THREE.Vector3(p.x - b.m[0] * LDU, p.y + b.m[1] * LDU, p.z + b.m[2] * LDU); }
