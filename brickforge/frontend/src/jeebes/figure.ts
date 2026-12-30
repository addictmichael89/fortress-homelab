// LEGO Jeebes on his strip: a real minifigure out of real parts, moved only at the joints the plastic has.
import * as THREE from "three";
import { DecalGeometry } from "three/examples/jsm/geometries/DecalGeometry.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { useStudio } from "../lib/store";
import type { Ghost } from "../lib/types";
import { plastic } from "../viewport/materials";
import { LDU, loose, piece, toWorld, type Piece } from "../viewport/parts";
import { type Beard, CALM, type Face, FacePrint, type Glasses, type Ink, type Make, type Mark, type Piercing, type Shirt, shirtPrint, tattoo } from "./face";

export interface Look { hat: string; hatColor: number; skin: number; torso: number; arms: number; hips: number; legs: number; shirt: Shirt;
  beard: Beard; chin: string; beardColor: number; glasses: Glasses; marks: Mark[]; pierce: Piercing[]; inkFace: Ink; inkRight: Ink; inkLeft: Ink; inkChest: Ink; worn: string; wornColor: number; held: string; heldColor: number }
export const FIRST: Look = { hat: "62810", hatColor: 308, skin: 14, torso: 1, arms: 1, hips: 0, legs: 1, shirt: "builder", beard: "stubble", chin: "", beardColor: 308, glasses: "none", marks: [], pierce: [],
  inkFace: "none", inkRight: "none", inkLeft: "none", inkChest: "none", worn: "", wornColor: 4, held: "", heldColor: 15 };
/** What was kept before he had a studio: one thing on his face. */
export function dressedAs(kept: Partial<Look> & { face?: string }): Look {
  const { face, ...rest } = kept, was: Record<string, Partial<Look>> = { plain: { beard: "none" }, beard: { beard: "beard" }, tache: { beard: "tache" }, glasses: { beard: "none", glasses: "round" }, shades: { beard: "none", glasses: "shades" }, freckles: { beard: "none", marks: ["freckles"] } };
  return { ...FIRST, ...(face ? was[face] : {}), ...rest };
}
/** Where things that are worn or held sit, from the top of his chest or from his palm: right, down and back, in LDraw units, then turned. */
const SITS: Record<string, [number, number, number, number?, number?, number?]> = { 4736: [0, 0, 0, 0, Math.PI], 4498: [0, 0, 0, 0, Math.PI], 3899: [0, 12, 21], 39144: [0, 12, 0], 11640: [0, -34, 0], 25975: [0, 14, 0] };
/** Where every joint stands. Lengths in LDraw units (he is about 100 tall), turns in radians, arms and legs forward. */
export interface Pose {
  x: number; y: number; z: number; turn: number; lean: number; roll: number; size: number; squash: number;
  headTurn: number; headNod: number; headRoll: number; armR: number; armL: number; handR: number; handL: number; legR: number; legL: number;
}
export const STAND: Pose = { x: 0, y: 0, z: 0, turn: 0, lean: 0, roll: 0, size: 1, squash: 0, headTurn: 0, headNod: 0, headRoll: 0, armR: 0, armL: 0, handR: 0, handL: 0, legR: 0, legL: 0 };
/** What bends. Where he is, which way he faces and how big he is stay exact: other things are laid out by that. */
const SOFT = ["lean", "roll", "squash", "headTurn", "headNod", "headRoll", "armR", "armL", "handR", "handL", "legR", "legL"] as const;
const tip = (a: number, most: number) => most * Math.tanh(a / most);
export type Shown = "whole" | "head" | "face";
const FOV = 12, TALL = 142;                                 // his strip is this many units high
const v3 = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).multiplyScalar(LDU);

function paint(color: number, slot = "main") {
  const looks = useStudio.getState().looks, look = slot === "main" ? looks.get(color) : [...looks.values()].find((l) => l.ldraw === +slot.slice(1));
  const m = plastic(look?.finish ?? "solid", false, look?.linear ?? [0.4, 0.4, 0.4]), wire = m.onBeforeCompile;
  m.onBeforeCompile = (s, r) => { wire.call(m, s, r); s.uniforms.uHeat = { value: 0 }; s.uniforms.uWear = { value: 0.4 }; };      // he is handled a lot, and the stress view is not about him
  if (m.transmission) { m.transmission = 0; m.transparent = true; m.opacity = 0.62; }
  return m;
}
const shade = (color: number) => { const h = useStudio.getState().looks.get(color)?.hex ?? "#888888"; return h.startsWith("#") ? h : `#${h}`; };
/** One brick as a mesh of its own. */
export function mesh(list: Piece[], color: number): THREE.Group {
  const g = new THREE.Group();
  for (const p of list) {
    const own = new THREE.BufferGeometry();
    own.index = p.geometry.index;
    for (const [n, a] of Object.entries(p.geometry.attributes)) own.setAttribute(n, a);
    own.setAttribute("aTint", new THREE.InstancedBufferAttribute(new Float32Array([1, 1, 1]), 3));
    own.setAttribute("aSeed", new THREE.InstancedBufferAttribute(new Float32Array([Math.random() * 50]), 1));
    own.setAttribute("aState", new THREE.InstancedBufferAttribute(new Float32Array(4), 4));
    const m = new THREE.InstancedMesh(own, paint(color, p.slot), 1);
    m.setMatrixAt(0, new THREE.Matrix4());
    m.castShadow = m.receiveShadow = true; m.frustumCulled = false;
    g.add(m);
  }
  return g;
}
/** Takes a thing away for good. Shared shapes stay with the studio. */
export function toss(o: THREE.Object3D) {
  o.removeFromParent();
  o.traverse((m) => { if (m instanceof THREE.InstancedMesh) { (m.material as THREE.Material).dispose(); m.geometry.dispose(); m.dispose(); } });
}
export const part = async (id: string, color: number) => mesh(await piece(id), color);

/** A limb that has come off: how far it is from its place, how it is turned, and how it flies. */
export interface Limb { g: THREE.Group; up: number; home: THREE.Vector3; base: THREE.Quaternion | null; mid: THREE.Vector3; low: number; d: THREE.Vector3; q: THREE.Quaternion; v: THREE.Vector3; spin: THREE.Vector3; free: boolean }
export type Limbs = Record<"legR" | "legL" | "hips" | "torso" | "armR" | "armL" | "head" | "hat", Limb>;
interface Bit { o: THREE.Object3D; v: THREE.Vector3; spin: THREE.Vector3; until: number; size?: number; low?: number }

/** His body, wherever he stands: on his strip or beside the big build. `scene` is the floor under him, in LDraw's units times LDU. */
export class Figure {
  readonly pose: Pose = { ...STAND };
  face: Face = { ...CALM };
  look: Look = FIRST;
  shown: Shown = "whole";
  /** He needs both hands. */
  hands = false;
  /** Half the width he can walk, in units, and how high he can jump. */
  half = 300; high = 300;
  /** Something he holds up for everybody to see: nothing may lie over it. */
  shows: THREE.Object3D | null = null;
  protected root = new THREE.Group(); private upper = new THREE.Group(); private head = new THREE.Group(); private skull = new THREE.Group();
  private armR = new THREE.Group(); private armL = new THREE.Group(); private handR = new THREE.Group(); private handL = new THREE.Group();
  private legR = new THREE.Group(); private legL = new THREE.Group(); private hips = new THREE.Group(); private torso = new THREE.Group(); private hat = new THREE.Group();
  readonly grip = new THREE.Group(); readonly collar = new THREE.Group(); private palm = new THREE.Group(); private neck = new THREE.Group(); private chin = new THREE.Group(); private inks: THREE.Mesh[] = []; readonly overhead = new THREE.Group();
  private print = new FacePrint(); private mask: THREE.Mesh; private shirt: THREE.Mesh;
  private bits: Bit[] = [];
  private stud: Piece[] = [];
  private dressed = 0;
  constructor(readonly scene: THREE.Object3D) {
    scene.add(this.root);
    const at = (g: THREE.Group, into: THREE.Object3D, x: number, y: number, z: number) => { g.position.copy(v3(x, y, z)); into.add(g); };
    at(this.legR, this.root, 0, 28, 0); at(this.legL, this.root, 0, 28, 0); at(this.upper, this.root, 0, 28, 0);
    at(this.hips, this.upper, 0, 12, 0); at(this.torso, this.upper, 0, 44, 0); at(this.head, this.upper, 0, 68, 0); at(this.overhead, this.upper, 0, 82, 6);
    this.head.add(this.skull, this.hat);
    // Arms and hands stand where LDraw's own figures have them; the shoulder then turns about its peg.
    const place = (side: number) => {
      const t = side * 0.1708, arm = new THREE.Group(), turn = side < 0 ? this.armR : this.armL, hand = side < 0 ? this.handR : this.handL;
      at(arm, this.upper, side * 15.552, 35, 0); arm.rotation.z = t; arm.add(turn);
      const a = toWorld([side * 15.552, 9, 0, Math.cos(t), -Math.sin(-t) * 1, 0, -Math.sin(t) * -1, Math.cos(t), 0, 0, 0, 1]);
      const s = side < 0 ? 1 : -1, h = toWorld([side * 23.6904, 26.774, -9.8982, 0.985, -0.1202 * s, 0.1202 * s, 0.17 * s, 0.6964, -0.6964, 0, 0.707, 0.707]);
      const back = arm.quaternion.clone().invert();
      hand.position.copy(h.pos).sub(a.pos).applyQuaternion(back);
      const wrist = new THREE.Group(); wrist.position.copy(hand.position); wrist.quaternion.copy(back).multiply(h.quat); hand.position.set(0, 0, 0);
      wrist.add(hand); turn.add(wrist);
    };
    place(-1); place(1);
    this.grip.position.copy(v3(0, 0.8, 9.9)); this.handR.add(this.grip); this.palm.position.copy(this.grip.position); this.handL.add(this.palm); this.collar.position.copy(v3(0, -1, -10.5)); this.torso.add(this.collar); this.torso.add(this.neck); this.head.add(this.chin); this.chin.position.copy(v3(0, -24, 0));

    const print = (g: THREE.BufferGeometry, map: THREE.Texture | null) => { const m = new THREE.Mesh(g, new THREE.MeshPhysicalMaterial({ map, transparent: true, roughness: 0.24, polygonOffset: true, polygonOffsetFactor: -2, side: THREE.FrontSide })); m.receiveShadow = true; return m; };
    this.mask = print(new THREE.CylinderGeometry(13.09 * LDU, 13.09 * LDU, 16 * LDU, 64, 1, true, -1.1, 2.2), this.print.texture);
    this.mask.position.copy(v3(0, -12, 0)); this.head.add(this.mask);
    const chest = new THREE.BufferGeometry(), w = (y: number) => 15 + (y / 32) * 4;
    chest.setAttribute("position", new THREE.Float32BufferAttribute([-w(0.6), -0.6, 10.06, w(0.6), -0.6, 10.06, -w(31.6), -31.6, 10.06, w(31.6), -31.6, 10.06].map((n) => n * LDU), 3));
    chest.setAttribute("uv", new THREE.Float32BufferAttribute([0.1, 1, 0.9, 1, 0, 0, 1, 0], 2)); chest.setIndex([0, 2, 1, 1, 2, 3]); chest.computeVertexNormals();
    this.shirt = print(chest, null); this.torso.add(this.shirt);
  }
  async dress(look: Look) {
    const mine = ++this.dressed, may = (id: string, color: number) => (id ? part(id, color).catch(() => null) : Promise.resolve(null));
    const [head, torso, hips, legR, legL, armR, armL, handR, handL, hat, chin, worn, held, stud] = await Promise.all([part("3626c", look.skin), part("973", look.torso), part("3815", look.hips), part("3816", look.legs), part("3817", look.legs),
      part("3818", look.arms), part("3819", look.arms), part("3820", look.skin), part("3820", look.skin), may(look.hat, look.hatColor), may(look.chin, look.beardColor), may(look.worn, look.wornColor), may(look.held, look.heldColor), piece("6141").catch(() => [] as Piece[])]);
    await document.fonts.load('40px "Lilita One"').catch(() => 0);
    if (mine !== this.dressed) { for (const m of [head, torso, hips, legR, legL, armR, armL, handR, handL, hat, chin, worn, held]) if (m) toss(m); return; }
    this.stud = stud;
    for (const [m, id] of [[worn, look.worn], [held, look.held]] as const) if (m) { const [x, y, z, a = 0, b = 0, c = 0] = SITS[id] ?? [0, 0, 0]; m.position.copy(v3(x, y, z)); m.rotation.set(a, b, c); }
    for (const [g, m] of [[this.skull, head], [this.torso, torso], [this.hips, hips], [this.legR, legR], [this.legL, legL], [this.armR, armR], [this.armL, armL], [this.handR, handR], [this.handL, handL], [this.hat, hat], [this.chin, chin], [this.neck, worn], [this.palm, held]] as const) {
      for (const o of [...g.children]) if (o.name === "plastic") toss(o);
      if (m) { m.name = "plastic"; g.add(m); }
    }
    for (const o of this.inks.splice(0)) { o.removeFromParent(); o.geometry.dispose(); (o.material as THREE.MeshPhysicalMaterial).map?.dispose(); (o.material as THREE.Material).dispose(); }
    for (const [g, m, ink, side] of [[this.armR, armR, look.inkRight, -1], [this.armL, armL, look.inkLeft, 1]] as const) if (ink !== "none") this.mark(g, m, ink, side);
    const skin = shade(look.skin), cloth = this.shirt.material as THREE.MeshPhysicalMaterial; cloth.map?.dispose(); cloth.map = shirtPrint(look.shirt, look.inkChest, skin); cloth.needsUpdate = true;
    this.make = { beard: look.chin ? "none" : look.beard, glasses: look.glasses, marks: look.marks, pierce: look.pierce, ink: look.inkFace, hair: shade(look.beardColor) };
    this.look = look;
  }
  private make: Make = { beard: "none", glasses: "none", marks: [], pierce: [], ink: "none", hair: "#3b2414" };
  /** A tattoo on the outside of an upper arm. It follows the round of the plastic. */
  private mark(arm: THREE.Group, of: THREE.Group, ink: Ink, side: number) {
    const el = document.createElement("canvas"); el.width = el.height = 256; tattoo(el.getContext("2d")!, ink, 128, 128, 236);
    const map = new THREE.CanvasTexture(el); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 8;
    const paint = new THREE.MeshPhysicalMaterial({ map, transparent: true, roughness: 0.3, polygonOffset: true, polygonOffsetFactor: -3, depthWrite: false });
    const box = new THREE.Box3(), one = new THREE.Box3();
    const shapes = of.children.map((o) => (o as THREE.InstancedMesh).geometry); for (const g of shapes) { g.computeBoundingBox(); box.union(one.copy(g.boundingBox!)); }
    const at = new THREE.Vector3(side < 0 ? box.min.x : box.max.x, box.max.y - 9.5 * LDU, box.min.z * 0.5 + box.max.z * 0.5); at.z = 0;
    for (const g of shapes) {
      const plain = new THREE.BufferGeometry(); plain.index = g.index; plain.setAttribute("position", g.attributes.position); plain.setAttribute("normal", g.attributes.normal);
      const cut = new DecalGeometry(new THREE.Mesh(plain), at, new THREE.Euler(0, (side * Math.PI) / 2, 0), new THREE.Vector3(10 * LDU, 10 * LDU, 12 * LDU));
      if (!cut.attributes.position?.count) { cut.dispose(); continue; }
      const o = new THREE.Mesh(cut, paint); this.inks.push(o); arm.add(o);
    }
  }
  /** What of him is under the pointer. */
  protected under(x: number, y: number, el: HTMLElement, camera: THREE.Camera): "hat" | "face" | "shirt" | "legs" | null {
    const b = el.getBoundingClientRect(), ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(((x - b.left) / b.width) * 2 - 1, 1 - ((y - b.top) / b.height) * 2), camera);
    let best: { d: number; what: "hat" | "face" | "shirt" | "legs" } | null = null;
    for (const [g, what] of [[this.hat, "hat"], [this.skull, "face"], [this.torso, "shirt"], [this.armR, "shirt"], [this.armL, "shirt"], [this.hips, "legs"], [this.legR, "legs"], [this.legL, "legs"]] as const) {
      const hit = g.visible && ray.ray.intersectBox(new THREE.Box3().setFromObject(g), new THREE.Vector3());
      if (hit) { const d = hit.distanceTo(ray.ray.origin); if (!best || d < best.d) best = { d, what }; }
    }
    return best?.what ?? null;
  }
  puff(x: number, y: number, colors: number[], n = 12, push = 1) {
    if (!this.stud.length) return;
    for (let k = 0; k < n; k++) {
      const o = mesh(this.stud, colors[k % colors.length]), a = Math.random() * 6.283, s = (0.5 + Math.random()) * push;
      o.position.copy(v3(x, y, 4)); o.rotation.set(Math.random() * 6, Math.random() * 6, 0); this.scene.add(o);
      this.bits.push({ o, v: v3(Math.cos(a) * 130 * s, 90 + Math.abs(Math.sin(a)) * 210 * s, (Math.random() - 0.3) * 60), spin: new THREE.Vector3(Math.random() * 14, Math.random() * 14, 0), until: 1.3 + Math.random() * 0.5 });
    }
  }
  /** Lets go of a thing: it flies off and is gone. */
  fling(o: THREE.Object3D, v: THREE.Vector3) { this.scene.attach(o); this.bits.push({ o, v, spin: new THREE.Vector3(Math.random() * 9 - 4, Math.random() * 9 - 4, Math.random() * 9 - 4), until: 1.6 }); }
  /** Something falls out of his pockets. It belongs to the table from then on, and lies there for a while wherever he is carried. */
  spill(o: THREE.Object3D, v: THREE.Vector3) {
    const into = this.scene.parent; if (!into) return toss(o);
    const p = this.pose, size = this.scene.scale.x, from = this.scene.localToWorld(v3(p.x + (Math.random() - 0.5) * 20, p.y + 34, p.z + 9)); into.add(o); o.position.copy(from); o.scale.multiplyScalar(size); o.rotation.set(Math.random() * 6, Math.random() * 6, 0);
    this.bits.push({ o, v: v.multiplyScalar(LDU * size), spin: new THREE.Vector3(Math.random() * 16 - 8, Math.random() * 16 - 8, 0), until: 7 + Math.random() * 4, size, low: this.scene.position.y });
  }
  get busy() { return this.bits.length > 0 || this.acts.length > 0; }
  limbs: Limbs | null = null;
  // ---- changing clothes, so that you see it happen
  private shoved = new Map<THREE.Object3D, { home: THREE.Vector3; off: THREE.Vector3; spin: THREE.Vector3; size: number }>();
  private acts: { t: number; long: number; f: (k: number) => void; done: () => void }[] = [];
  private changing = 0;
  private shove(o: THREE.Object3D) { let s = this.shoved.get(o); if (!s) this.shoved.set(o, s = { home: o.position.clone(), off: new THREE.Vector3(), spin: new THREE.Vector3(), size: 1 }); return s; }
  private act(long: number, f: (k: number) => void) { f(0); return new Promise<void>((done) => this.acts.push({ t: 0, long, f, done })); }
  private settle() { for (const a of this.acts.splice(0)) a.done(); for (const [o, s] of this.shoved) { o.position.copy(s.home); o.scale.setScalar(1); } this.shoved.clear(); for (const r of this.rings.splice(0)) { r.removeFromParent(); r.geometry.dispose(); (r.material as THREE.Material).dispose(); } this.reach = 0; }
  private rings: THREE.Mesh<THREE.TorusGeometry, THREE.MeshBasicMaterial>[] = [];
  /** How far his arms are up at his head, on top of his pose. */
  private reach = 0;
  private portal(color: string, wide: number, at: THREE.Vector3) { const r = new THREE.Mesh(new THREE.TorusGeometry(wide * LDU, 1.9 * LDU, 12, 48), new THREE.MeshBasicMaterial({ color, toneMapped: false })); r.position.copy(at); r.rotation.x = Math.PI / 2 - 0.3; r.scale.setScalar(0.01); this.root.add(r); this.rings.push(r); return r; }
  /** Puts on what is new, each time in another way. `ping` is for the sounds. */
  async equip(look: Look, ping: (n: "snap" | "lift" | "boing" | "drop" | "tumble" | "tap") => void = () => {}) {
    const was = this.look, not = (...k: (keyof Look)[]) => k.some((n) => JSON.stringify(was[n]) !== JSON.stringify(look[n])), mine = ++this.changing;
    this.settle();
    if (this.limbs || !this.stud.length) return this.dress(look);
    const hat = not("hat", "hatColor"), chin = not("chin") || (look.chin && not("beardColor")), worn = not("worn", "wornColor"), held = not("held", "heldColor"), body = this.shown === "whole" && not("torso", "arms", "shirt", "inkChest", "inkRight", "inkLeft"), legs = this.shown === "whole" && not("legs", "hips"), face = not("beard", "glasses", "marks", "pierce", "inkFace", "skin", "beardColor");
    // Everything new is fetched before anything old goes.
    await Promise.all([look.hat, look.chin, look.worn, look.held].filter(Boolean).map((id) => piece(id).catch(() => null)));
    if (mine !== this.changing) return;
    const armR = this.armR.parent!, armL = this.armL.parent!, way = Math.random() < 0.5 ? -1 : 1, ease = (k: number) => k * k * (3 - 2 * k), snap = (k: number) => 1 - (1 - k) ** 3, bounce = (k: number) => (k < 0.7 ? 1 - (k / 0.7) ** 2 : Math.sin(((k - 0.7) / 0.3) * Math.PI) * 0.1);
    const out: Promise<void>[] = [], back: (() => Promise<void>)[] = [], y = (o: THREE.Object3D, v: number) => { this.shove(o).off.y = v * LDU; };
    /** One loose thing goes and another comes, in one of four ways. */
    const swap = (g: THREE.Group, high: number, wide: number, hands: boolean) => {
      const s = this.shove(g), style = Math.floor(Math.random() * (hands ? 4 : 3)), old = g.children.find((o) => o.name === "plastic");
      if (style === 0) {                                    // off it pops, and the next one falls from the sky
        out.push(this.act(0.14, (k) => { s.off.y = 9 * LDU * snap(k); }).then(() => { ping("boing"); if (old) this.fling(old, v3(way * 90, 210, 60)); s.off.y = 0; }));
        back.push(() => this.act(0.46, (k) => { s.off.y = 95 * LDU * bounce(k); s.spin.y = (1 - snap(k)) * 5; }));
      } else if (style === 1) {                             // through one portal and out of another
        const at = new THREE.Vector3(0, (high + 34) * LDU, 0), a = this.portal("#2f9bff", wide, at); ping("lift");
        out.push(this.act(0.34, (k) => { a.scale.setScalar(Math.max(0.01, snap(Math.min(1, k * 2)))); a.rotation.z += 0.2; const e = ease(Math.max(0, k * 1.6 - 0.6)); s.off.y = 30 * LDU * e; s.size = Math.max(0.01, 1 - e); }));
        back.push(async () => { a.material.color.set("#ff8a1f"); await this.act(0.5, (k) => { const e = ease(Math.min(1, k * 1.5)); s.off.y = 30 * LDU * (1 - e); s.size = Math.max(0.01, e); s.spin.y = (1 - e) * 7; a.rotation.z -= 0.2; a.scale.setScalar(Math.max(0.01, k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4)); }); });
      } else if (style === 2) {                             // knocked off by the new one that flies in from the side
        out.push(this.act(0.05, () => {}));
        back.push(() => { if (old && old.parent !== g) this.scene.add(old); return this.act(0.36, (k) => { s.off.x = -way * 150 * LDU * (1 - snap(k)); s.off.y = 14 * LDU * Math.sin(k * Math.PI); s.spin.z = way * (1 - k) * 4; }); });
        out[out.length - 1] = out[out.length - 1].then(() => { if (old) { ping("tap"); this.fling(old, v3(way * 190, 120, 20)); } });
      } else {                                              // taken off by hand, and the next one put on by hand
        ping("lift"); out.push(this.act(0.3, (k) => { this.reach = snap(k); s.off.y = 16 * LDU * ease(Math.max(0, k * 2 - 1)); }).then(() => { if (old) this.fling(old, v3(way * 130, 170, 120)); s.off.y = 0; }));
        back.push(() => this.act(0.62, (k) => { const e = ease(k); this.reach = k < 0.3 ? 1 - k * 2 : k < 0.75 ? 0.4 + ((k - 0.3) / 0.45) * 0.6 : 1 - (k - 0.75) / 0.25; s.off.set(0, (-46 * (1 - e) + 22 * Math.sin(e * Math.PI)) * LDU, 24 * LDU * (1 - e)); }));
      }
    };
    if (hat && this.shown !== "face") swap(this.hat, 74, 17, this.shown === "whole");
    if (chin) swap(this.chin, 60, 17, false);
    if (this.shown === "whole") { if (worn) swap(this.neck, 60, 24, false); if (held) swap(this.palm, 44, 14, false); }
    if (body) {                                             // his head hops up, the old chest slides out from under it, the new one in
      const parts = [this.torso, armR, armL].map((o) => this.shove(o)); ping("lift");
      out.push(this.act(0.3, (k) => { y(this.head, 26 * snap(k)); this.shove(this.head).spin.y = Math.sin(k * 6) * 0.3; const e = ease(Math.max(0, k * 1.5 - 0.5)); parts.forEach((s, n) => { s.off.x = way * (190 + n * 26) * e * LDU; s.spin.z = -way * e * (0.6 + n * 0.5); }); }));
      back.push(() => this.act(0.46, (k) => { const e = snap(Math.min(1, k * 1.45)); parts.forEach((s, n) => { s.off.x = -way * (190 + n * 26) * (1 - e) * LDU; s.spin.z = way * (1 - e) * (0.6 + n * 0.5); }); y(this.head, 26 * (k < 0.7 ? 1 : 1 - ((k - 0.7) / 0.3) ** 2)); this.shove(this.head).spin.y = 0; }));
    }
    if (legs) {                                             // he jumps out of his trousers and lands in the next ones
      const low = [this.legR, this.legL].map((o) => this.shove(o)), hip = this.shove(this.hips); ping("boing");
      out.push(this.act(0.32, (k) => { y(this.upper, 44 * snap(k)); const e = ease(Math.max(0, k * 1.6 - 0.6)); low.forEach((s, n) => { s.off.x = (n ? 1 : -1) * 170 * e * LDU; s.spin.z = (n ? -1 : 1) * e * 3; }); hip.off.set(0, -44 * snap(k) * LDU, -120 * e * LDU); }));
      back.push(() => this.act(0.5, (k) => { const e = snap(Math.min(1, k * 1.6)); low.forEach((s, n) => { s.off.x = (n ? -1 : 1) * 170 * (1 - e) * LDU; s.spin.z = (n ? 1 : -1) * (1 - e) * 3; }); const u = 44 * (k < 0.62 ? 1 : 1 - ((k - 0.62) / 0.38) ** 2); y(this.upper, u); hip.off.set(0, -u * LDU, -120 * (1 - e) * LDU); }));
    }
    if (face && !body) { const h = this.shove(this.head); out.push(this.act(0.24, (k) => { h.spin.y = Math.PI * k * k; h.off.y = 5 * LDU * k; })); back.push(() => this.act(0.4, (k) => { h.spin.y = Math.PI * (1 + 3 * snap(k)); h.off.y = 5 * LDU * (1 - k); })); }      // it changes at the back of his head
    await Promise.all(out);
    if (mine !== this.changing) return;
    await this.dress(look);
    if (mine !== this.changing) return;
    if (hat || chin || worn || held) this.puff(this.pose.x, this.pose.y + (hat || chin ? 86 : 60), [look.hatColor, 14, 15], 4, 0.5);
    await Promise.all(back.map((f) => f()));
    if (mine !== this.changing) return;
    ping("snap"); this.settle();
    if (body || legs) await this.act(0.2, (k) => { this.bump = Math.sin(k * Math.PI) * 0.1; }); this.bump = 0;
  }
  private bump = 0;
  private stir(dt: number) {
    for (const a of [...this.acts]) { a.t = Math.min(1, a.t + dt / a.long); a.f(a.t); if (a.t >= 1) { this.acts.splice(this.acts.indexOf(a), 1); a.done(); } }
    for (const [o, s] of this.shoved) { o.position.copy(s.home).add(s.off); o.scale.setScalar(s.size); if (s.spin.lengthSq()) o.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(s.spin.x, s.spin.y, s.spin.z))); }
    if (this.reach) { this.armR.rotation.x -= this.reach * (2.7 + this.armR.rotation.x); this.armL.rotation.x -= this.reach * (2.7 + this.armL.rotation.x); }
    if (this.bump) { this.root.scale.y *= 1 - this.bump; }
  }
  /** He comes apart into what a minifigure is made of. */
  shatter(hard: number) {
    this.changing++; this.settle(); this.whole(); this.move(0);
    this.upper.add(this.hat); this.hat.position.copy(this.head.position);
    const box = new THREE.Box3(), one = new THREE.Box3(), size = new THREE.Vector3();
    const limb = (g: THREE.Group, up: number, base: boolean): Limb => {
      const back = new THREE.Matrix4(); g.updateWorldMatrix(true, true); back.copy(g.matrixWorld).invert(); box.makeEmpty();
      g.traverse((o) => { if (o instanceof THREE.InstancedMesh) { o.geometry.boundingBox ?? o.geometry.computeBoundingBox(); box.union(one.copy(o.geometry.boundingBox!).applyMatrix4(new THREE.Matrix4().multiplyMatrices(back, o.matrixWorld))); } });
      if (box.isEmpty()) box.set(new THREE.Vector3(-0.1, -0.1, -0.1), new THREE.Vector3(0.1, 0.1, 0.1));
      box.getSize(size);
      const a = Math.random() * 6.283, push = (90 + Math.random() * 130) * hard * LDU;
      return { g, up, home: g.position.clone(), base: base ? g.quaternion.clone() : null, mid: box.getCenter(new THREE.Vector3()), low: Math.min(size.x, size.y, size.z) * 0.56, d: new THREE.Vector3(), q: new THREE.Quaternion(),
        v: new THREE.Vector3(Math.cos(a) * push, (70 + Math.random() * 190) * hard * LDU, Math.sin(a) * push * 0.32), spin: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(22), free: true };
    };
    const up = this.upper.position.y;
    this.limbs = { legR: limb(this.legR, 0, true), legL: limb(this.legL, 0, true), hips: limb(this.hips, up, true), torso: limb(this.torso, up, true), armR: limb(this.armR.parent as THREE.Group, up, true), armL: limb(this.armL.parent as THREE.Group, up, true), head: limb(this.head, up, false), hat: limb(this.hat, up, true) };
  }
  /** Where the middle of a limb is, from between his feet. */
  static mid(l: Limb) { return l.home.clone().add(l.mid).add(l.d).setY(l.up + l.home.y + l.mid.y + l.d.y); }
  whole() {
    if (!this.limbs) return;
    for (const l of Object.values(this.limbs)) { l.g.position.copy(l.home); if (l.base) l.g.quaternion.copy(l.base); }
    this.limbs = null; this.head.add(this.hat); this.hat.position.set(0, 0, 0); this.hat.quaternion.identity();
  }
  private scatter(dt: number) {
    const turn = new THREE.Quaternion(), off = new THREE.Vector3();
    for (const l of Object.values(this.limbs!)) {
      if (l.free) {
        l.v.y -= 620 * LDU * dt; l.d.addScaledVector(l.v, dt);
        const fast = l.spin.length(); if (fast > 0.01) l.q.premultiply(turn.setFromAxisAngle(off.copy(l.spin).divideScalar(fast), fast * dt));
        const under = l.low - (l.up + l.home.y + l.mid.y + l.d.y);
        if (under > 0) { l.d.y += under; l.v.y = l.v.y < -1.2 ? -l.v.y * 0.36 : 0; l.v.x *= 0.7; l.v.z *= 0.7; l.spin.multiplyScalar(0.55); }
      }
      if (l.base) l.g.quaternion.copy(l.base);
      l.g.position.copy(l.home).add(l.d).add(l.mid).sub(off.copy(l.mid).applyQuaternion(l.q)); l.g.quaternion.premultiply(l.q);
    }
  }
  /** Every brick of a small build, scaled so that it stands beside him. Each is a mesh of its own, to be put down one by one. */
  async small(bricks: Ghost[], wide: number, tall: number) {
    const ids = [...new Set(bricks.map((b) => b.ldraw))], got = new Map((await Promise.all(ids.map(async (id) => [id, await loose(id)] as const))));
    const group = new THREE.Group(), box = new THREE.Box3(), list = bricks.map((b) => { const m = mesh(got.get(b.ldraw)!.list, b.color), at = toWorld(b.m); m.position.copy(at.pos); m.quaternion.copy(at.quat); group.add(m); return m; });
    group.updateMatrixWorld(true);
    const one = new THREE.Box3();
    for (const [k, m] of list.entries()) for (const p of got.get(bricks[k].ldraw)!.list) { p.geometry.boundingBox ?? p.geometry.computeBoundingBox(); box.union(one.copy(p.geometry.boundingBox!).applyMatrix4(m.matrix)); }
    const size = box.getSize(new THREE.Vector3()).divideScalar(LDU), mid = box.getCenter(new THREE.Vector3()), s = Math.min(1, wide / Math.max(size.x, size.z), tall / size.y);
    for (const m of list) m.position.sub(new THREE.Vector3(mid.x, box.min.y, mid.z));
    group.scale.setScalar(s);
    return { group, list, wide: Math.max(size.x, size.z) * s, tall: size.y * s, forget: () => { toss(group); for (const g of got.values()) if (g.own) g.list.forEach((p) => p.geometry.dispose()); } };
  }
  /** The joints as they are seen. They follow the pose within a few hundredths of a second, so that a new move never starts with a jerk. */
  private seen: Record<string, [number, number]> = {};
  settling = false;
  private follow(dt: number): Pose {
    const p = { ...this.pose }, k = dt > 0 ? 1 - Math.exp(-dt / 0.028) : 1; this.settling = false;
    for (const n of SOFT) {
      const s = (this.seen[n] ??= [p[n], p[n]]); s[0] += (p[n] - s[0]) * k; s[1] += (s[0] - s[1]) * k;
      if (Math.abs(p[n] - s[1]) > 0.004) this.settling = true;
      p[n] = s[1];
    }
    return p;
  }
  /** Puts every joint where the pose says. `pace`: how much faster than usual he works. No time at all puts him there at once. */
  move(dt: number, pace = 1) {
    const p = this.follow(dt * Math.max(1, pace)), alone = this.shown !== "whole";
    this.root.position.copy(v3(p.x, p.y - (alone ? 72 * 1.75 : 0), p.z)); this.root.rotation.set(0, p.turn, p.roll, "YXZ");
    this.root.scale.set(p.size * (1 + p.squash * 0.5), p.size * (1 - p.squash), p.size * (1 + p.squash * 0.5)).multiplyScalar(alone ? 1.75 : 1);
    this.root.visible = p.size > 0.02;
    this.upper.rotation.set(alone ? 0 : p.lean, 0, 0); this.legR.rotation.x = -p.legR; this.legL.rotation.x = -p.legL;
    // A hand sits in the sleeve with a round peg: it turns about that peg and no other way, or the peg comes out.
    this.armR.rotation.x = -p.armR; this.armL.rotation.x = -p.armL; this.handR.rotation.z = p.handR; this.handL.rotation.z = p.handL;
    // The head turns on its stud. It tips no further than the collar hides.
    this.head.rotation.set(tip(p.headNod, 0.17), p.headTurn, tip(p.headRoll, 0.13), "YXZ");
    for (const g of [this.torso, this.hips, this.legR, this.legL, this.armR, this.armL, this.overhead]) g.visible = !alone;
    this.skull.visible = true; this.hat.visible = this.shown !== "face"; this.chin.visible = true;
    this.palm.visible = !this.grip.children.length && !this.hands;               // what he holds goes away while he needs his hands
    this.print.draw(this.face, this.make);
    for (const o of this.shoved.keys()) if (![this.head, this.upper].includes(o as THREE.Group)) { if (o === this.armR.parent || o === this.armL.parent) o.rotation.set(0, 0, o === this.armR.parent ? -0.1708 : 0.1708); else if (o === this.legR || o === this.legL) { o.rotation.y = o.rotation.z = 0; } else o.rotation.set(0, 0, 0); }
    if (this.limbs) this.scatter(dt); else if (this.acts.length || this.shoved.size || this.bump) this.stir(dt);
    for (const b of this.bits) {
      const size = b.size ?? 1, low = (b.low ?? 0) + 0.1 * size;
      b.v.y -= 620 * LDU * size * dt; b.o.position.addScaledVector(b.v, dt);
      if (b.o.position.y < low && b.v.y < 0) { b.o.position.y = low; b.v.y *= b.v.y < -1.2 * size ? -0.35 : 0; b.v.x *= 0.6; b.spin.multiplyScalar(0.4); }
      b.o.rotation.x += b.spin.x * dt; b.o.rotation.y += b.spin.y * dt; b.until -= dt;
      if (b.until < 0.3) b.o.scale.multiplyScalar(0.72);
      if (b.until <= 0) toss(b.o);
    }
    this.bits = this.bits.filter((b) => b.until > 0);
  }
  close() { this.changing++; this.settle(); for (const b of this.bits) toss(b.o); this.bits = []; this.scene.traverse((o) => { if (o instanceof THREE.InstancedMesh) { (o.material as THREE.Material).dispose(); o.geometry.dispose(); } }); this.print.texture.dispose(); for (const o of this.inks) { o.geometry.dispose(); (o.material as THREE.MeshPhysicalMaterial).map?.dispose(); (o.material as THREE.Material).dispose(); } (this.shirt.material as THREE.MeshPhysicalMaterial).map?.dispose(); }
}

/** The strip along the bottom: his own little theatre, with its own light and camera. */
export class Stage extends Figure {
  private gl: THREE.WebGLRenderer;
  private world: THREE.Scene;
  private camera = new THREE.PerspectiveCamera(FOV, 1, 1, 400);
  private sun = new THREE.DirectionalLight("#fff4e2", 3);
  private px = 1;
  constructor(readonly el: HTMLCanvasElement) {
    const world = new THREE.Scene();
    super(world); this.world = world;
    this.gl = new THREE.WebGLRenderer({ canvas: el, alpha: true, antialias: true, powerPreference: "low-power" });
    this.gl.toneMapping = THREE.NeutralToneMapping; this.gl.toneMappingExposure = 1.08;
    this.gl.shadowMap.enabled = true; this.gl.shadowMap.type = THREE.PCFShadowMap;
    const gen = new THREE.PMREMGenerator(this.gl);
    world.environment = gen.fromScene(new RoomEnvironment(), 0.03).texture; world.environmentIntensity = 0.55;
    gen.dispose();
    this.sun.castShadow = true; this.sun.shadow.mapSize.set(1024, 1024); this.sun.shadow.radius = 4; this.sun.shadow.normalBias = 0.02;
    Object.assign(this.sun.shadow.camera, { left: -14, right: 14, top: 14, bottom: -6, near: 1, far: 60 });
    const rim = new THREE.DirectionalLight("#9cc4ff", 1.5); rim.position.set(-6, 5, -8);
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(400, 60), new THREE.ShadowMaterial({ opacity: 0.42 }));
    floor.rotation.x = -Math.PI / 2; floor.receiveShadow = true;
    world.add(this.sun, this.sun.target, rim, floor);
  }
  /** `strip` is how high his place is in pixels; the canvas is higher, so that he can jump. */
  resize(w: number, h: number, strip: number) {
    if (!w || !h) return;
    this.px = strip / TALL;
    this.gl.setPixelRatio(Math.min(3, Math.max(2, devicePixelRatio))); this.gl.setSize(w, h, false);
    const seen = h / this.px, far = (seen / 2 / Math.tan(THREE.MathUtils.degToRad(FOV / 2))) * LDU, mid = (seen / 2 - 9) * LDU;
    this.camera.aspect = w / h; this.camera.near = far * 0.6; this.camera.far = far * 1.5;
    this.camera.position.set(0, mid + far * 0.09, far); this.camera.lookAt(0, mid, 0); this.camera.updateProjectionMatrix();
    this.half = Math.max(40, w / this.px / 2 - 26); this.high = seen - 20;
  }
  /** Where he is, in pixels from the left and from the bottom of the canvas. */
  get spot() { const p = this.pose, tall = this.shown === "whole" ? 112 * p.size : 74; return { x: this.el.clientWidth / 2 + p.x * this.px, y: (p.y + 9) * this.px, tall: tall * this.px, wide: 56 * p.size * this.px }; }
  /** From pixels on the canvas to where he would be with the top of his head there. */
  hang(x: number, y: number) { return { x: (x - this.el.clientWidth / 2) / this.px, y: Math.max(0, (this.el.clientHeight - y) / this.px - 9 - 86) }; }
  touched(x: number, y: number) { return this.under(x, y, this.el, this.camera); }
  draw(dt: number) {
    this.move(dt);
    const x = this.pose.x * LDU; this.sun.position.set(x + 5, 13, 11); this.sun.target.position.set(x, 1.5, 0);
    this.gl.render(this.world, this.camera);
  }
  close() { super.close(); this.world.environment?.dispose(); this.gl.dispose(); this.gl.forceContextLoss(); }
}
