// The live build: instanced bricks on springs, picking, snapping, ghosts, and a picture that develops when it rests.
import { N8AOPostPass } from "n8ao";
import { BloomEffect, BrightnessContrastEffect, EffectComposer, EffectPass, HueSaturationEffect, RenderPass, ToneMappingEffect, ToneMappingMode, VignetteEffect } from "postprocessing";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { TransformControls } from "three/examples/jsm/controls/TransformControls.js";
import type { Shape } from "../lib/api";
import type { Brick, City, Clip, Ghost, Item, Joint, Look, Placed, Proposal, StageName, TurnDeg, ViewMode } from "../lib/types";
import { CityStage } from "./city";
import { DevelopPass } from "./develop";
import type { Hand } from "./hand";
import { loadSurfaces, plastic, shared } from "./materials";
import { flip, LDU, piece, prepare, shape, toLdraw, toWorld } from "./parts";
import { pose } from "./pose";
import { Stage } from "./stage";

/** Seconds one brick needs from the build to the table. */
const OFF = 0.85;
export interface Body {
  b: Brick; at: THREE.Vector3; quat: THREE.Quaternion; quatGoal: THREE.Quaternion; mid: THREE.Vector3;
  off: THREE.Vector3; vel: THREE.Vector3; goal: THREE.Vector3; size: number; sizeGoal: number; wait: number; leaving: boolean; glow: number; hover: number; hot: number;
  /** How far the exploded view carries it. */
  burst: THREE.Vector3;
  /** For whoever builds by hand: it is moved by the hand, it is not its turn yet, it stands in the way and is seen through. */
  hand?: boolean; warn?: number; dim?: number;
  /** Lying loose on the table: where, and how it is turned. */
  home?: { off: THREE.Vector3; quat: THREE.Quaternion } | null; trip?: Trip | null;
  /** Coming off the build on its way to the table; below nought it still waits for the ones above it. */
  away?: { t: number; from: THREE.Vector3; turn: THREE.Quaternion; up: number } | null;
}
/** One brick on its way from the table to its place. */
interface Trip { t: number; from: THREE.Vector3; turn: THREE.Quaternion; up: number; side: THREE.Vector3; lean: THREE.Vector3; long: number; heard: boolean;
  /** In somebody's hand: it goes there and stays there until it is put down. */
  hold?: () => THREE.Vector3; done?: () => void }
/** Somebody who does the building, instead of bricks that fly by themselves. */
export interface Worker { lane: number; haste: number; work(ids: string[]): Promise<void>; frame(dt: number): void; room(): THREE.Box3 }
interface Group { meshes: THREE.InstancedMesh[]; ids: string[]; tint: THREE.InstancedBufferAttribute; seed: THREE.InstancedBufferAttribute; state: THREE.InstancedBufferAttribute }
export interface Drop { pos: number[]; rot: number[]; onto: string | null }
export interface Look2Render { eye: number[]; at: number[]; fov: number; focus: number }
export interface Filter { mode: ViewMode; hidden: Set<string>; step: number | null; explode: number; spread: Record<string, number>; wait: Set<string> }
interface End { body: Body; at: THREE.Vector3; axis: THREE.Vector3 }
interface Held { free?: Promise<{ studs: End[]; holes: End[] }>; lotColor: number; ldraw: string; shape: Shape; group: THREE.Group; yaw: number; drop: Drop | null; moving: string[];
  /** Things that already have a way they stand: how, how high over the table, and where their middle is from their origin. */
  stand?: { quat: THREE.Quaternion; high: number; mid: THREE.Vector3; yaw: number }; whole?: boolean }

export interface Events {
  pick(id: string | null, add: boolean): void;
  hover(id: string | null): void;
  moved(moves: { id: string; pos: number[]; rot: number[] }[]): void;
  camera(): void;
  rested(): void;
  progress(done: number, all: number): void;
  time(t: number): void;
  dab(x: number, z: number, first: boolean): void;
  lifted(id: string): void;
  clicked(id: string): void;
}

const REST = 56;                     // frames a resting picture is made of
const UP = new THREE.Vector3(0, 1, 0);
const tmpM = new THREE.Matrix4(), tmpV = new THREE.Vector3(), tmpS = new THREE.Vector3();
const halton = (i: number, b: number) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

const tmp2 = new THREE.Vector2();
export class Viewport {
  readonly camera = new THREE.PerspectiveCamera(30, 1, 0.5, 4000);
  readonly controls: OrbitControls;
  private renderer: THREE.WebGLRenderer;
  private scene = new THREE.Scene();
  private stage: Stage;
  private composer: EffectComposer;
  private develop = new DevelopPass();
  private tone = new ToneMappingEffect({ mode: ToneMappingMode.AGX });
  readonly bodies = new Map<string, Body>();
  private groups = new Map<string, Group>();
  private bricks = new THREE.Group();
  private ghosts = new THREE.Group();
  private outline = new THREE.Group();
  private gizmo: TransformControls;
  private pivot = new THREE.Object3D();
  private looks = new Map<number, Look>();
  private codes: Record<string, Look> = {};
  private materials = new Map<string, THREE.MeshPhysicalMaterial>();
  private edges = new Map<string, THREE.BufferGeometry>();
  private ray = new THREE.Raycaster();
  private mouse = new THREE.Vector2(9, 9);
  private filter: Filter = { mode: "pbr", hidden: new Set(), step: null, explode: 0, spread: {}, wait: new Set() };
  private selected = new Set<string>();
  private hovered: string | null = null;
  private held: Held | null = null;
  private box = new THREE.Box3();
  private flight: { eye: THREE.Vector3; at: THREE.Vector3 } | null = null;
  private frame = 0;
  private last = 0;
  private dirty = true;
  private moving = true;
  private busy = 0;
  private pace = 16;
  private ratio = 1;
  private eased = 1;                  // how coarse the picture had to be to keep up
  private down: { x: number; y: number } | null = null;
  private load = 0;
  private observer: ResizeObserver;
  private quiet = matchMedia("(prefers-reduced-motion: reduce)");
  fstop = 11;
  private waiting = true;              // bricks hang back until the opening makes way
  private cityStage: CityStage | null = null;
  private cityMode = false;
  private citySize = 256;
  private cityRoadStroke: boolean | null = null;
  private cityLastSquare = "";
  private cityHoverId: string | null = null;
  private savedBuildCam: { eye: THREE.Vector3; at: THREE.Vector3; lit: boolean; maxDistance: number } | null = null;
  private stageLit = false;
  cityHandlers: {
    tapGround?: (x: number, z: number) => void;
    hoverGround?: (x: number, z: number) => void;
    pickThing?: (id: string | null) => void;
    roadDown?: (col: number, row: number) => boolean | null;
    roadMove?: (col: number, row: number, target: boolean) => void;
    isRoadMode?: () => boolean;
    isPlacingOrMoving?: () => boolean;
  } = {};

  constructor(private el: HTMLElement, private on: Events) {
    this.renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: "high-performance", stencil: false, depth: false });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.domElement.className = "canvas";
    el.appendChild(this.renderer.domElement);
    this.stage = new Stage(this.scene, this.renderer);
    this.stage.changed = () => this.touch();
    this.stage.onLight = (env) => { this.env = env; for (const m of this.materials.values()) this.gloss(m); };
    this.scene.add(this.bricks, this.below, this.ghosts, this.outline, this.pivot);
    this.camera.position.set(26, 17, 30);

    const dom = this.renderer.domElement;
    dom.addEventListener("pointerdown", this.brushDown);
    dom.addEventListener("pointermove", this.brushMove);
    dom.addEventListener("pointerup", this.brushUp);
    dom.addEventListener("pointercancel", this.brushUp);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    Object.assign(this.controls, { enableDamping: true, dampingFactor: 0.085, rotateSpeed: 0.75, zoomSpeed: 0.9, zoomToCursor: true, maxPolarAngle: Math.PI * 0.62, minDistance: 3, maxDistance: 600 });
    this.controls.target.set(0, 2, 0);
    this.controls.addEventListener("start", () => { this.flight = null; this.handled = performance.now(); this.on.camera(); });
    this.controls.addEventListener("change", () => this.touch());

    this.gizmo = new TransformControls(this.camera, this.renderer.domElement);
    this.gizmo.setSize(0.75);
    this.scene.add(this.gizmo.getHelper());
    this.gizmo.addEventListener("dragging-changed", (e) => { this.controls.enabled = !e.value; if (!e.value) this.dropGizmo(); });
    this.gizmo.addEventListener("change", () => this.touch());
    this.gizmo.addEventListener("objectChange", () => this.dragGizmo());

    this.composer = new EffectComposer(this.renderer, { frameBufferType: THREE.HalfFloatType, multisampling: 4 });
    this.composer.addPass(new RenderPass(this.scene, this.camera));
    const ao = new N8AOPostPass(this.scene, this.camera, 1, 1);
    Object.assign(ao.configuration, { aoRadius: 1.1, distanceFalloff: 0.8, intensity: 2.2, halfRes: true, gammaCorrection: false, transparencyAware: false });
    ao.setQualityMode("Medium");
    this.composer.addPass(ao);
    this.composer.addPass(new EffectPass(this.camera, new BloomEffect({ intensity: 0.22, luminanceThreshold: 1.1, luminanceSmoothing: 0.4, mipmapBlur: true, radius: 0.6 }), this.tone, new BrightnessContrastEffect({ brightness: -0.015, contrast: 0.12 }), new HueSaturationEffect({ saturation: 0.04 }), new VignetteEffect({ darkness: 0.42, offset: 0.28 })));
    this.composer.addPass(this.develop);

    const c = this.renderer.domElement;
    c.addEventListener("pointermove", this.pointerMove);
    c.addEventListener("pointerdown", (e) => { this.down = { x: e.clientX, y: e.clientY }; });
    c.addEventListener("pointerup", this.pointerUp);
    c.addEventListener("pointerleave", () => { this.mouse.set(9, 9); this.setHover(null); });
    this.observer = new ResizeObserver(() => this.resize());
    this.observer.observe(el);
    this.resize();
    this.frame = requestAnimationFrame(this.tick);
  }

  async start(looks: Look[], codes: Record<string, Look>, stage: StageName) {
    looks.forEach((l) => this.looks.set(l.id, l));
    this.codes = codes;
    await Promise.all([loadSurfaces(this.renderer.capabilities.getMaxAnisotropy()), this.setStage(stage)]);
    this.touch();
  }

  dispose() {
    cancelAnimationFrame(this.frame);
    this.observer.disconnect();
    this.controls.dispose();
    this.gizmo.dispose();
    this.composer.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }

  // ------------------------------------------------------------ settings
  setLit(all: boolean) {
    this.stageLit = all;
    this.stage.lightAll(this.cityMode || all);
    this.touch();
  }
  get isCity() { return this.cityMode; }
  get cityInfo() {
    if (!this.cityMode || !this.cityStage) return null;
    return {
      size: this.citySize,
      colliders: this.cityStage.colliders(),
      thingBoxes: this.cityStage.thingBoxes(),
      bounds: this.cityStage.bounds(this.citySize),
    };
  }
  async enterCity(city: City) {
    if (!this.cityMode) {
      this.savedBuildCam = {
        eye: this.camera.position.clone(),
        at: this.controls.target.clone(),
        lit: this.stageLit,
        maxDistance: this.controls.maxDistance,
      };
      this.bricks.visible = false;
      this.below.visible = false;
      this.ghosts.visible = false;
      this.outline.visible = false;
      this.gizmo.getHelper().visible = false;
      this.gizmo.detach();
      this.cityMode = true;
    }
    this.citySize = city.size;
    this.controls.maxDistance = Math.max(1500, city.size * 6);
    this.camera.far = Math.max(4000, city.size * 12);
    this.camera.updateProjectionMatrix();
    this.stage.lightAll(true);
    if (!this.cityStage) {
      this.cityStage = new CityStage(this.looks, (f, s) => this.material(f, s), () => this.touch());
      this.scene.add(this.cityStage.root);
    }
    await this.cityStage.sync(city, null, null);
    const b = this.cityStage.bounds(city.size);
    this.stage.fit(b);
    this.fly(b, true, new THREE.Vector3(0.56, 0.54, 0.63).normalize());
    this.touch();
  }
  async syncCity(city: City, picked: string | null, hoverId: string | null) {
    if (!this.cityMode || !this.cityStage) return;
    this.citySize = city.size;
    await this.cityStage.sync(city, picked, hoverId);
    this.stage.fit(this.cityStage.bounds(city.size));
    this.touch();
  }
  highlightCity(picked: string | null, hoverId: string | null) {
    this.cityStage?.highlight(picked, hoverId);
  }
  setCityGhost(item: Item | null, x: number, z: number, turn: TurnDeg, valid: boolean) {
    return this.cityStage?.setGhost(item, x, z, turn, valid);
  }
  frameCity() {
    if (!this.cityMode || !this.cityStage) return;
    this.fly(this.cityStage.bounds(this.citySize), false, new THREE.Vector3(0.56, 0.54, 0.63).normalize());
  }
  leaveCity() {
    if (!this.cityMode) return;
    this.cityMode = false;
    this.cityRoadStroke = null;
    this.cityLastSquare = "";
    this.cityHoverId = null;
    if (this.cityStage) {
      this.scene.remove(this.cityStage.root);
      this.cityStage.dispose();
      this.cityStage = null;
    }
    this.bricks.visible = true;
    this.below.visible = true;
    this.ghosts.visible = true;
    this.outline.visible = true;
    this.gizmo.getHelper().visible = true;
    this.camera.far = 4000;
    this.camera.updateProjectionMatrix();
    this.settle();
    const saved = this.savedBuildCam;
    this.savedBuildCam = null;
    if (saved) {
      this.controls.maxDistance = saved.maxDistance;
      this.stage.lightAll(saved.lit);
      this.restoreCamera(saved.eye, saved.at);
    } else {
      this.controls.maxDistance = 600;
      this.stage.lightAll(this.stageLit);
    }
    this.touch();
  }
  async setStage(s: StageName) { await this.stage.set(s); this.touch(); }
  setWear(v: number) { shared.uWear.value = v; this.touch(); }
  setLogo(on: boolean) { shared.uNoLogo.value = on ? 0 : 1; this.touch(); }
  setAzimuth(deg: number) { this.stage.turn(deg); for (const m of this.materials.values()) m.envMapRotation.copy(this.scene.environmentRotation); this.touch(); }

  // ------------------------------------------------------------ the build
  async show(bricks: Brick[], fresh: boolean) {
    const turn = ++this.load;
    await prepare([...new Set(bricks.map((b) => b.ldraw))], (d, a) => this.on.progress(d, a));
    if (turn !== this.load) return;
    const now = new Set(bricks.map((b) => b.id));
    if (fresh) this.bodies.clear();
    const first = this.bodies.size === 0;
    for (const [id, body] of this.bodies) if (!now.has(id)) { body.leaving = true; body.sizeGoal = 0; }
    const low = Math.min(...bricks.map((b) => -b.m[1])), high = Math.max(...bricks.map((b) => -b.m[1]));
    for (const b of bricks) {
      const { pos, quat } = toWorld(b.m), have = this.bodies.get(b.id);
      const g = await piece(b.ldraw).catch(() => []);
      const mid = g[0]?.geometry.boundingSphere?.center.clone().applyQuaternion(quat).add(pos) ?? pos.clone();
      if (have && !have.leaving) {
        have.off.add(have.at).sub(pos);
        Object.assign(have, { b, at: pos, quatGoal: quat, mid });
      } else {
        const wait = this.quiet.matches ? 0 : first ? 0.1 + 0.75 * ((-b.m[1] - low) / Math.max(1, high - low)) + (b.seed % 100) / 900 : (b.seed % 100) / 700;
        this.bodies.set(b.id, { b, at: pos, quat: quat.clone(), quatGoal: quat, mid, off: new THREE.Vector3(0, this.quiet.matches ? 0 : first ? 5 : 4, 0), vel: new THREE.Vector3(), goal: new THREE.Vector3(), burst: new THREE.Vector3(), size: 0, sizeGoal: 1, wait, leaving: false, glow: 0, hover: 0, hot: 0 });
      }
    }
    if (turn !== this.load) return;
    await this.measure(bricks);
    this.settle();
    await this.regroup();
    if (turn !== this.load) return;
    this.aim();
    if (fresh) this.frameAll(true);
    this.setSelected(this.selected);
  }

  private async measure(bricks: Brick[]) {
    this.box.copy(await this.bounds(bricks.flatMap((b) => { const o = this.bodies.get(b.id); return o ? [{ ldraw: b.ldraw, pos: o.at, quat: o.quatGoal }] : []; })));
  }
  private async bounds(list: { ldraw: string; pos: THREE.Vector3; quat: THREE.Quaternion }[]) {
    const all = new THREE.Box3(), one = new THREE.Box3(), m = new THREE.Matrix4(), unit = new THREE.Vector3(1, 1, 1);
    for (const b of list) for (const p of await piece(b.ldraw).catch(() => [])) {
      if (!p.geometry.boundingBox) p.geometry.computeBoundingBox();
      all.union(one.copy(p.geometry.boundingBox!).applyMatrix4(m.compose(b.pos, b.quat, unit)));
    }
    return all;
  }

  private env: THREE.Texture | null = null;
  private gloss(m: THREE.MeshPhysicalMaterial) {
    m.envMap = this.env;
    m.envMapIntensity = 0.95;
    m.envMapRotation.copy(this.scene.environmentRotation);
    m.needsUpdate = true;
  }

  private finish(color: number) { return this.looks.get(color)?.finish ?? "abs"; }
  private material(finish: string, slot: string) {
    const key = `${finish}/${slot}`;
    let m = this.materials.get(key);
    if (!m) {
      const fixed = slot === "main" ? null : this.codes[slot.slice(1)];
      m = fixed ? plastic(fixed.finish, false, fixed.linear) : plastic(finish, slot === "main", [0.02, 0.02, 0.02]);
      this.gloss(m);
      this.materials.set(key, m);
    }
    return m;
  }

  /** One instanced mesh per part, finish and plastic. */
  private async regroup() {
    const want = new Map<string, Body[]>();
    for (const body of this.bodies.values()) {
      const key = `${body.b.ldraw}|${this.finish(body.b.color)}`;
      (want.get(key) ?? want.set(key, []).get(key)!).push(body);
    }
    const next = new Map<string, Group>();
    for (const [key, list] of want) {
      const batch = await this.batch(key, list.map((x) => x.b));
      next.set(key, { ...batch, ids: list.map((x) => x.b.id) });
    }
    for (const g of this.groups.values()) for (const m of g.meshes) { this.bricks.remove(m); m.geometry.dispose(); m.dispose(); }
    this.groups = next;
    for (const g of next.values()) this.bricks.add(...g.meshes);
    this.write();
    this.touch();
  }

  private async batch(key: string, list: Brick[]) {
      const [part, finish] = key.split("|");
      const pieces = await piece(part).catch(() => []);
      const n = list.length;
      const tint = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3), seed = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
      const state = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
      state.setUsage(THREE.DynamicDrawUsage);
      list.forEach((b, k) => { tint.setXYZ(k, ...(this.looks.get(b.color)?.linear ?? [0.5, 0.5, 0.5])); seed.setX(k, (b.seed % 1000) / 10); });
      const meshes: THREE.InstancedMesh[] = [];
      for (const p of pieces) {
        const g = new THREE.BufferGeometry();
        for (const name of ["position", "normal", "_grain"]) g.setAttribute(name, p.geometry.getAttribute(name));
        g.setIndex(p.geometry.index);
        g.boundingSphere = p.geometry.boundingSphere;
        g.boundingBox = p.geometry.boundingBox;
        g.setAttribute("aTint", tint);
        g.setAttribute("aSeed", seed);
        g.setAttribute("aState", state);
        const m = new THREE.InstancedMesh(g, this.material(finish, p.slot), n);
        if (meshes.length) m.instanceMatrix = meshes[0].instanceMatrix;
        m.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        const clear = m.material instanceof THREE.MeshPhysicalMaterial && m.material.transmission > 0.5;
        m.castShadow = !clear;
        m.receiveShadow = true;
        m.frustumCulled = false;
        m.userData.key = key;
        meshes.push(m);
      }
      return { meshes, tint, seed, state };
  }

  // ------------------------------------------------------------ the base under it
  private below = new THREE.Group();
  private floor: { at: number[]; w: number; d: number } | null = null;
  private lower = new THREE.Box3();
  private tiles: { mesh: THREE.InstancedMesh[]; at: THREE.Matrix4[]; wait: number[] }[] = [];
  private laid = new Set<string>();
  private rise = 0;
  private groundTurn = 0;

  /** Lays the base. What was there already stays; new pieces drop in, spreading from the middle. */
  async ground(bricks: Brick[], floor: { at: number[]; w: number; d: number } | null, frame = false) {
    const turn = ++this.groundTurn;
    await prepare([...new Set(bricks.map((b) => b.ldraw))], (d, a) => this.on.progress(d, a));
    const sets = new Map<string, Brick[]>();
    for (const b of bricks) { const key = `${b.ldraw}|${this.finish(b.color)}`; (sets.get(key) ?? sets.set(key, []).get(key)!).push(b); }
    const name = (b: Brick) => `${b.ldraw}|${b.color}|${b.m.join()}`, now = new Set<string>(), tiles: typeof this.tiles = [];
    const mx = floor ? floor.at[0] + 10 * (floor.w - 1) : 0, mz = floor ? floor.at[2] + 10 * (floor.d - 1) : 0, wide = floor ? 10 * Math.hypot(floor.w, floor.d) : 1;
    for (const [key, list] of sets) {
      const { meshes } = await this.batch(key, list);
      const at = list.map((b) => { const { pos, quat } = toWorld(b.m); return new THREE.Matrix4().compose(pos, quat, new THREE.Vector3(1, 1, 1)); });
      const whole = this.laid.size === 0;
      const wait = list.map((b) => { const n = name(b); now.add(n); return this.quiet.matches || this.laid.has(n) ? -1 : whole ? 0.75 * (Math.hypot(b.m[0] - mx, b.m[2] - mz) / wide) + (b.seed % 100) / 700 : (b.seed % 100) / 900; });
      tiles.push({ mesh: meshes, at, wait });
    }
    if (turn !== this.groundTurn) { for (const t of tiles) for (const m of t.mesh) { m.geometry.dispose(); m.dispose(); } return; }
    for (const m of [...this.below.children] as THREE.InstancedMesh[]) { this.below.remove(m); m.geometry.dispose(); m.dispose(); }
    this.tiles = tiles;
    this.laid = now;
    this.floor = floor;
    this.rise = 0;
    this.lower.makeEmpty();
    if (floor) this.lower.set(flip([floor.at[0] - 10, floor.at[1] + 16, floor.at[2] + 20 * floor.d - 10]).multiplyScalar(LDU), flip([floor.at[0] + 20 * floor.w - 10, floor.at[1] - 4, floor.at[2] - 10]).multiplyScalar(LDU));
    for (const t of tiles) { if (t.mesh.length) this.below.add(...t.mesh); }
    this.risen();
    this.settle();
    if (frame && floor) this.frameAll();
    this.touch(true);
  }
  private settle() { this.stage.fit(this.box.clone().union(this.lower)); }
  /** Writes where the pieces of the base are while they land. True while some still move. */
  private risen(): boolean {
    let live = false;
    for (const { mesh, at, wait } of this.tiles) {
      if (!mesh[0]) continue;
      at.forEach((m, k) => {
        const t = wait[k] < 0 ? 1 : Math.min(1, Math.max(0, (this.rise - wait[k]) / 0.34)), e = 1 - (1 - t) ** 3;
        if (t < 1) live = true;
        tmpM.copy(m);
        if (t < 1) { tmpM.elements[13] += (1 - e) * 1.6; const s = Math.min(1, t * 4); for (const i of [0, 1, 2, 4, 5, 6, 8, 9, 10]) tmpM.elements[i] *= s; }
        mesh[0].setMatrixAt(k, tmpM);
      });
      mesh[0].instanceMatrix.needsUpdate = true;
    }
    return live;
  }
  /** While on, dragging over the base paints instead of turning the view. */
  painting = false;
  playing = false;
  private stroke = "";
  private cell(e: { clientX: number; clientY: number }): [number, number] | null {
    if (!this.floor) return null;
    this.locate(e);
    this.ray.setFromCamera(this.mouse, this.camera);
    const { at, w, d } = this.floor, p = this.ray.ray.intersectPlane(new THREE.Plane(UP, at[1] * LDU), new THREE.Vector3());
    if (!p) return null;
    const x = Math.round((p.x / LDU - at[0]) / 20), z = d - 1 - Math.round((-p.z / LDU - at[2]) / 20);
    return x >= 0 && z >= 0 && x < w && z < d ? [x, z] : null;
  }
  private brushDown = (e: PointerEvent) => {
    if (this.playing || e.button !== 0) return;
    if (this.cityMode && this.cityHandlers.isRoadMode?.()) {
      this.locate(e);
      this.ray.setFromCamera(this.mouse, this.camera);
      const sq = this.cityStage?.hitSquare(this.ray.ray);
      if (!sq) return;
      e.stopImmediatePropagation();
      this.renderer.domElement.setPointerCapture(e.pointerId);
      const target = this.cityHandlers.roadDown?.(sq[0], sq[1]);
      if (target !== null && target !== undefined) {
        this.cityRoadStroke = target;
        this.cityLastSquare = sq.join();
      }
      return;
    }
    if (!this.painting) return;
    const c = this.cell(e);
    if (!c) return;                                   // beside the base the view still turns
    e.stopImmediatePropagation();
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.stroke = c.join();
    this.on.dab(c[0], c[1], true);
  };
  private brushMove = (e: PointerEvent) => {
    if (this.cityRoadStroke !== null) {
      e.stopImmediatePropagation();
      this.locate(e);
      this.ray.setFromCamera(this.mouse, this.camera);
      const sq = this.cityStage?.hitSquare(this.ray.ray);
      if (!sq || sq.join() === this.cityLastSquare) return;
      const [a, b] = this.cityLastSquare.split(",").map(Number), n = Math.max(Math.abs(sq[0] - a), Math.abs(sq[1] - b));
      for (let k = 1; k <= n; k++) {
        this.cityHandlers.roadMove?.(Math.round(a + ((sq[0] - a) * k) / n), Math.round(b + ((sq[1] - b) * k) / n), this.cityRoadStroke);
      }
      this.cityLastSquare = sq.join();
      return;
    }
    if (!this.stroke) return;
    e.stopImmediatePropagation();
    const c = this.cell(e);
    if (!c || c.join() === this.stroke) return;
    const [a, b] = this.stroke.split(",").map(Number), n = Math.max(Math.abs(c[0] - a), Math.abs(c[1] - b));
    for (let k = 1; k <= n; k++) this.on.dab(Math.round(a + ((c[0] - a) * k) / n), Math.round(b + ((c[1] - b) * k) / n), false);       // a quick hand leaves no gaps
    this.stroke = c.join();
  };
  private brushUp = (e: PointerEvent) => {
    if (this.cityRoadStroke !== null) { this.cityRoadStroke = null; this.cityLastSquare = ""; e.stopImmediatePropagation(); return; }
    if (this.stroke) { this.stroke = ""; e.stopImmediatePropagation(); }
  };

  // ------------------------------------------------------------ what is shown, and where
  setFilter(f: Filter) { const was = this.filter.wait; this.filter = f; this.aim(was); }

  private visible(b: Brick) {
    const f = this.filter;
    if (f.wait.has(b.id) || f.hidden.has(b.submodel) || (f.step !== null && b.step > f.step)) return false;
    return f.mode !== "core" || b.role === "core_structural" || b.role === "joint";
  }

  /** Gives every brick the place it should spring to. */
  private aim(waited?: Set<string>) {
    const { explode, spread, step } = this.filter;
    const mid = this.box.getCenter(new THREE.Vector3()), floor = this.box.min.y;
    const sums = new Map<string, { at: THREE.Vector3; n: number; low: number }>();
    if (explode > 0) for (const { b, mid: m } of this.bodies.values()) {
      const s = sums.get(b.submodel) ?? sums.set(b.submodel, { at: new THREE.Vector3(), n: 0, low: Infinity }).get(b.submodel)!;
      s.at.add(m); s.n++; s.low = Math.min(s.low, m.y);
    }
    let landing = 0;
    for (const body of this.bodies.values()) {
      if (body.leaving) continue;
      const see = this.visible(body.b), was = body.sizeGoal === 1;
      const s = sums.get(body.b.submodel);
      body.burst.set(0, 0, 0);
      if (s) {
        const c = tmpV.copy(s.at).divideScalar(s.n), own = spread[body.b.submodel] ?? 1;
        body.burst.set((c.x - mid.x) * 1.05 + (body.mid.x - c.x) * 0.75, (s.low - floor) * 0.7 + (body.mid.y - s.low) * 1.7, (c.z - mid.z) * 1.05 + (body.mid.z - c.z) * 0.75).multiplyScalar(explode * own);
      }
      body.goal.copy(body.burst);
      if (body.home) { body.goal.copy(body.home.off); body.sizeGoal = see ? 1 : 0; continue; }
      body.sizeGoal = see ? 1 : 0;
      if (see && !was && (step !== null || waited?.has(body.b.id)) && !this.quiet.matches) {        // a building step, or a brick dropped by hand: it falls into place
        body.off.copy(body.goal).add(new THREE.Vector3(0, 4.5, 0));
        body.vel.set(0, 0, 0);
        body.size = 0;
        body.wait = Math.min(landing++ * 0.055, 1.1);
      }
    }
    this.hand?.moved();
    this.touch(true);
  }

  private advance(dt: number): boolean {
    let live = false;
    const gone: string[] = [];
    const heat = this.filter.mode === "stress" ? 1 : 0;
    if (Math.abs(shared.uHeat.value - heat) > 0.002) { shared.uHeat.value += (heat - shared.uHeat.value) * (1 - Math.exp(-9 * dt)); live = true; } else shared.uHeat.value = heat;
    const still = this.quiet.matches;
    for (const body of this.bodies.values()) {
      if (body.wait > 0) { body.wait -= dt; live = true; continue; }
      if (body.hand) { live = true; continue; }
      if (body.trip) { body.away = null; live = true; this.travelling(body, dt); continue; }
      const { off, vel, goal, away } = body;
      if (away) {
        live = true; away.t += dt;
        const t = Math.min(1, Math.max(0, away.t / OFF)), go = t * t * (3 - 2 * t), over = Math.max(0, (t - 0.18) / 0.82), side = over * over * (3 - 2 * over);      // up first, so it does not go through its neighbours
        off.copy(away.from).lerp(goal, side).y = away.from.y + (goal.y - away.from.y) * t ** 3 + Math.sin(Math.PI * t ** 0.8) * away.up;
        body.quat.copy(away.turn).slerp(body.home?.quat ?? body.quatGoal, go);
        body.size = body.sizeGoal;
        if (t >= 1) { body.away = null; off.copy(goal); }
        continue;
      }
      for (let left = dt; left > 0; left -= 1 / 120) {
        const h = Math.min(left, 1 / 120);
        vel.addScaledVector(tmpV.copy(goal).sub(off), 210 * h).multiplyScalar(Math.exp(-21 * h));
        off.addScaledVector(vel, h);
      }
      if (still || (off.distanceToSquared(goal) < 1e-6 && vel.lengthSq() < 1e-4)) { off.copy(goal); vel.set(0, 0, 0); } else live = true;
      const facing = body.home?.quat ?? body.quatGoal, turn = body.quat.angleTo(facing);
      if (turn > 0.0005 && !still) { body.quat.slerp(facing, 1 - Math.exp(-13 * dt)); live = true; } else body.quat.copy(facing);
      const ease = (now: number, to: number, speed: number) => { const d = to - now; if (Math.abs(d) < 0.003 || still) return to; live = true; return now + d * (1 - Math.exp(-speed * dt)); };
      body.size = ease(body.size, body.sizeGoal, 16);
      body.glow = ease(body.glow, this.selected.has(body.b.id) ? 1 : 0, 14);
      body.hover = ease(body.hover, this.hovered === body.b.id ? 1 : 0, 18);
      body.hot = ease(body.hot, body.b.stress, 10);
      if (body.leaving && body.size === 0) gone.push(body.b.id);
    }
    if (gone.length) { gone.forEach((id) => this.bodies.delete(id)); void this.regroup(); }
    return live;
  }

  // ------------------------------------------------------------ putting it together, brick by brick
  /** Light thrown back by the brick in the air, in its own colour. It is always there, only dark, so that no shader has to be made again. */
  private glint = new THREE.PointLight(0xffffff, 0, 16, 2);
  private landed: (() => void) | null = null;
  tempo = 1;
  worker: Worker | null = null;
  /** Everyone who moves beside the build, also those who are on their way out. */
  readonly cast = new Set<{ frame(dt: number): boolean | void }>();
  get assembling() { return !!this.landed; }

  /** Takes the bricks that are not in the build yet off it, the top ones first, and lays them around it on the table, sorted by colour, each lying its own way. Gives the seconds that takes. */
  async sprawl(down: Set<string>, most = 3.2): Promise<number> {
    const loose = [...this.bodies.values()].filter((b) => !b.leaving && !down.has(b.b.id)), floor = this.box.min.y, mid = this.box.getCenter(new THREE.Vector3()), size = this.box.getSize(new THREE.Vector3());
    for (const b of this.bodies.values()) if (down.has(b.b.id)) this.letGo(b);
    loose.sort((a, b) => a.b.color - b.b.color || a.b.ldraw.localeCompare(b.b.ldraw));
    let ring = Math.hypot(size.x, size.z) / 2 + 2.2 + (this.worker?.lane ?? 0), angle = 0.9, deep = 0;
    const reach = new THREE.Box3().copy(this.box), unit = new THREE.Box3();
    for (const body of loose) {
      unit.makeEmpty();
      for (const p of await piece(body.b.ldraw).catch(() => [])) { if (!p.geometry.boundingBox) p.geometry.computeBoundingBox(); unit.union(p.geometry.boundingBox!); }
      if (unit.isEmpty()) continue;
      const s = unit.getSize(new THREE.Vector3()), wide = Math.hypot(s.x, s.z) * 0.86 + 0.35, some = (body.b.seed % 1000) / 1000, need = wide / ring;
      if (angle + need > 0.9 + Math.PI * 2) { angle = 0.9; ring += deep + 0.25; deep = 0; }
      const a = angle + need / 2, r = ring + wide / 2;
      angle += need; deep = Math.max(deep, wide);
      const quat = new THREE.Quaternion().setFromAxisAngle(UP, some * Math.PI * 2), c = unit.getCenter(new THREE.Vector3()).applyQuaternion(quat);
      const at = new THREE.Vector3(mid.x + Math.sin(a) * r - c.x, floor - unit.min.y, mid.z + Math.cos(a) * r - c.z);
      body.home = { off: at.clone().sub(body.at), quat };
      body.trip = null;
      reach.expandByPoint(at);
    }
    const near = this.box.clone().expandByVector(new THREE.Vector3(9, 3, 9)), all = this.box.clone().union(this.lower).union(reach.intersect(near));
    this.stage.fit(this.worker ? all.union(this.worker.room()) : all);
    if (!this.glint.parent) this.scene.add(this.glint);
    const off = loose.filter((b) => b.home).sort((a, b) => b.mid.y - a.mid.y), last = this.quiet.matches ? 0 : Math.min(most, off.length * 0.05), top = this.top();
    if (last) off.forEach((b, k) => { b.away = { t: -(k / off.length) * last, from: b.off.clone(), turn: b.quat.clone(), up: Math.max(1.4, top - b.mid.y + 0.8) + b.home!.off.length() * 0.05 }; b.vel.set(0, 0, 0); });
    this.aim();
    return last ? last + OFF : 0;
  }

  /** Whether every brick of the build is here to be moved. */
  has(ids: string[]) { return ids.every((id) => this.bodies.has(id)) && !this.waiting; }
  /** Shows the build with the loose bricks around it. */
  watchTable() { const box = this.box.clone().expandByVector(new THREE.Vector3(3.5, 0, 3.5)); this.fly(this.worker ? box.union(this.worker.room()) : box, false, new THREE.Vector3(0.62, 0.62, 0.78).normalize()); }
  handled = -1e9;
  /** Somebody at the screen is building it brick by brick. */
  hand: Hand | null = null;
  watch(box: THREE.Box3, way: THREE.Vector3) { this.fly(box, false, way); if (this.flight) { const low = this.flight.eye.distanceTo(this.flight.at) * 0.06; this.flight.eye.y -= low; this.flight.at.y -= low; } }
  /** The camera from a stick: round, up and down, nearer; or `slide` it along. */
  steer(x: number, y: number, near: number, slide: boolean) {
    if (this.seen) return;
    this.flight = null; this.handled = performance.now(); const to = this.controls.target, arm = this.camera.position.clone().sub(to), s = new THREE.Spherical().setFromVector3(arm);
    if (slide) { const k = s.radius * 0.35, by = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0).multiplyScalar(x * k).addScaledVector(new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1), -y * k); to.add(by); this.camera.position.add(by); }
    else { s.theta -= x; s.phi = Math.min(this.controls.maxPolarAngle, Math.max(Math.max(0.02, this.controls.minPolarAngle), s.phi - y)); s.radius = Math.min(this.controls.maxDistance, Math.max(this.controls.minDistance || 1, s.radius * Math.exp(-near))); this.camera.position.copy(to).add(arm.setFromSpherical(s)); }
    this.on.camera(); this.touch(true);
  }
  click(id: string) { this.on.clicked(id); }
  /** The brick at this point of the picture. */
  under(p: { x: number; y: number }) { const was = this.mouse.clone(); this.mouse.set((p.x / this.el.clientWidth) * 2 - 1, 1 - (p.y / this.el.clientHeight) * 2); const id = this.hit()?.id ?? null; this.mouse.copy(was); return id; }
  /** Keeps the work in the middle of the picture, close by. Whoever turns the view himself keeps it for a while. */
  private follow(coming: Body[]) {
    if (performance.now() - this.handled < 9000) return;
    const box = new THREE.Box3();
    for (const b of coming) box.expandByPoint(b.mid);
    const work = box.getCenter(new THREE.Vector3()), near = Math.max(7, box.getSize(new THREE.Vector3()).length());
    for (const b of this.bodies.values()) if (!b.home && !b.leaving && b.mid.distanceTo(work) < near) box.expandByPoint(b.mid);
    box.expandByVector(new THREE.Vector3(3.4, 1.6, 3.4));
    this.fly(this.worker ? box.union(this.worker.room()) : box, false);
    if (this.flight) { const low = this.flight.eye.distanceTo(this.flight.at) * 0.085; this.flight.eye.y -= low; this.flight.at.y -= low; }      // the panel covers the lower edge
  }
  /** Brings these bricks in one after the other. Done when the last one has clicked. */
  async bringIn(ids: string[]): Promise<void> {
    const list = ids.map((id) => this.bodies.get(id)).filter((b): b is Body => !!b?.home);
    if (!list.length) return Promise.resolve();
    if (this.quiet.matches) { for (const b of list) { b.home = null; this.on.clicked(b.b.id); } this.aim(); return Promise.resolve(); }
    this.follow(list);
    // Whoever builds may be sent away or relieved halfway: the next one, or the bricks themselves, go on with what is left.
    let left = list;
    while (this.worker && left.length) {
      const who = this.worker;
      await who.work(left.map((b) => b.b.id));
      while (left.some((b) => b.home && b.trip && !b.trip.hold)) await new Promise((r) => setTimeout(r, 30));
      left = left.filter((b) => b.home);
      if (who === this.worker) break;
    }
    if (left.length) await this.alone(left);
  }
  private alone(list: Body[]): Promise<void> {
    const top = this.top();
    list.forEach((b, k) => {
      const from = b.at.clone().add(b.off), far = from.distanceTo(b.at), side = new THREE.Vector3(b.at.z - from.z, 0, from.x - b.at.x).normalize(), some = (b.b.seed % 97) / 97 - 0.5;
      b.wait = (k * 0.42) / this.tempo;
      b.trip = { t: 0, from, turn: b.quat.clone(), up: Math.max(top + 1.6 - Math.max(from.y, b.at.y), 1.8) + far * 0.06, side: side.multiplyScalar(some * Math.min(far * 0.35, 5)), lean: new THREE.Vector3(b.at.z - from.z, 0, from.x - b.at.x).normalize(), long: 1.15 + Math.min(far, 40) * 0.018, heard: false };
    });
    this.touch(true);
    return new Promise((done) => { this.landed = done; });
  }
  // For the one who builds: what lies where, a brick into the hand, and out of it to its place.
  add(o: THREE.Object3D) { this.scene.add(o); this.touch(); }
  /** Something that was in somebody's hands now stands on the table by itself. */
  stand(o: THREE.Object3D) { this.scene.attach(o); this.touch(); }
  /** The whole table from straight above, with room around the build; or back to where the eye was. */
  plan(on: boolean, also: { x: number; z: number }[] = []) {
    if (on) {
      this.seen = { eye: this.camera.position.clone(), at: this.controls.target.clone() }; this.controls.enabled = false;
      const b = this.box.isEmpty() ? new THREE.Box3(new THREE.Vector3(-6, 0, -6), new THREE.Vector3(6, 0, 6)) : this.box.clone(), s = b.getSize(new THREE.Vector3()), r = Math.max(8, Math.hypot(s.x, s.z) * 0.75);
      this.fly(b.expandByVector(new THREE.Vector3(r, 0, r)), false, new THREE.Vector3(0, 1, 0.001).normalize());
    } else { this.controls.enabled = true; if (also.length) { const b = this.box.clone(), low = b.isEmpty() ? 0 : b.min.y; for (const p of also) b.expandByPoint(new THREE.Vector3(p.x, low, p.z)); this.fly(b, false, this.seen ? this.seen.eye.clone().sub(this.seen.at).normalize() : undefined); } else if (this.seen) this.flight = this.seen; this.seen = null; this.touch(true); }
  }
  private seen: { eye: THREE.Vector3; at: THREE.Vector3 } | null = null;
  get lens() { return { camera: this.camera as THREE.Camera, el: this.renderer.domElement as HTMLElement }; }
  get table() { return { box: this.box.clone(), from: Math.atan2(this.camera.position.x - this.controls.target.x, this.camera.position.z - this.controls.target.z) }; }
  middle(id: string) { return this.bodies.get(id)?.mid.clone() ?? null; }
  /** Where a loose brick lies now. */
  lies(id: string) { const b = this.bodies.get(id); return b ? b.at.clone().add(b.off) : null; }
  reach(id: string, hold: () => THREE.Vector3, long: number): Promise<void> {
    const b = this.bodies.get(id);
    if (!b?.home) return Promise.resolve();
    return new Promise((done) => { b.trip = { t: 0, from: b.at.clone().add(b.off), turn: b.quat.clone(), up: 0, side: new THREE.Vector3(), lean: new THREE.Vector3(1, 0, 0), long, heard: false, hold, done }; this.touch(true); });
  }
  put(id: string, long: number): Promise<void> {
    const b = this.bodies.get(id);
    if (!b?.trip) return Promise.resolve();
    const from = b.at.clone().add(b.off), far = from.distanceTo(b.at), lean = new THREE.Vector3(b.at.z - from.z, 0, from.x - b.at.x).normalize();
    return new Promise((done) => { b.trip = { t: 0, from, turn: b.quat.clone(), up: 0.7 + far * 0.18, side: new THREE.Vector3(), lean, long, heard: true, done }; this.touch(true); });
  }
  /** Whether this brick still has to be picked up: not in its place, and not on its way there. */
  lying(id: string) { const b = this.bodies.get(id); return !!b?.home && !(b.trip && !b.trip.hold); }
  /** What was in somebody's hand goes back to where it lay on the table. */
  unhand(ids: string[]) { for (const id of ids) { const b = this.bodies.get(id), done = b?.trip?.done; if (b?.trip?.hold) { b.trip = null; b.vel.set(0, 0, 0); done?.(); } } this.touch(true); }
  private letGo(b: Body) { const done = b.trip?.done; b.away = null; b.trip = null; b.home = null; done?.(); }
  /** Ends every trip at once: the bricks in the air are put down in their places. */
  hurry() { for (const b of this.bodies.values()) if (b.trip) { this.letGo(b); b.wait = 0; } this.landed?.(); this.landed = null; this.aim(); }
  /** Leaves assembling: every brick goes to its place. */
  gather() { for (const b of this.bodies.values()) this.letGo(b); this.landed = null; this.glint.intensity = 0; this.settle(); this.aim(); }
  private top() { let y = this.box.min.y; for (const b of this.bodies.values()) if (!b.home && !b.leaving) y = Math.max(y, b.mid.y); return y; }

  private travelling(body: Body, dt: number) {
    const trip = body.trip!, { at, off, vel } = body;
    if (!trip.heard) { trip.heard = true; this.on.lifted(body.b.id); }
    trip.t = Math.min(1, trip.t + (dt * this.tempo) / trip.long);
    if (trip.hold) {
      const e = trip.t * trip.t * (3 - 2 * trip.t);
      off.copy(trip.from).lerp(trip.hold(), e).sub(at).y += Math.sin(e * Math.PI) * (1 + trip.from.distanceTo(at) * 0.05);
      vel.set(0, 0, 0); body.size = 1; body.quat.copy(trip.turn).slerp(body.quatGoal, e);
      if (trip.t >= 1 && trip.done) { const done = trip.done; trip.done = undefined; done(); }
      return;
    }
    const t = trip.t, smooth = (a: number, b: number) => { const x = Math.min(1, Math.max(0, (t - a) / (b - a))); return x * x * x * (x * (x * 6 - 15) + 10); };
    // Up off the table, over in a curve, a breath above the studs, then pressed home.
    const go = smooth(0.08, 0.72), rise = smooth(0, 0.42), press = Math.max(0, (t - 0.84) / 0.16) ** 2.4, hover = 1.15;
    const p = tmpV.copy(trip.from).lerp(tmpS.copy(at).setY(at.y + hover), go).addScaledVector(trip.side, Math.sin(go * Math.PI));
    p.y += Math.sin(Math.PI * Math.min(1, rise * 0.5 + go * 0.5)) * trip.up * 0.62 + Math.sin(t * 21) * 0.025 * (1 - press) * go;
    p.y = Math.max(p.y - hover * press, press > 0 ? at.y : -1e9);
    off.copy(p).sub(at);
    vel.set(0, 0, 0);
    const speed = Math.sin(go * Math.PI);
    body.quat.copy(trip.turn).slerp(body.quatGoal, smooth(0.16, 0.74)).premultiply(new THREE.Quaternion().setFromAxisAngle(trip.lean, -0.3 * speed));
    body.size = 1;
    const c = this.looks.get(body.b.color)?.linear ?? [1, 1, 1];
    this.glint.color.setRGB(0.35 + c[0] * 0.65, 0.35 + c[1] * 0.65, 0.35 + c[2] * 0.65);
    this.glint.position.copy(at).add(off).y += 2.4;
    this.glint.intensity = 15 * Math.min(1, t * 5) * (1 - press * 0.4);
    if (t < 1) return;
    off.set(0, 0, 0);
    body.quat.copy(body.quatGoal);
    body.home = null;
    body.trip = null;
    body.goal.set(0, 0, 0);                                    // or its spring would pull it back to the table
    // The push goes through the bricks around it.
    for (const o of this.bodies.values()) if (!o.home && !o.trip) { const d = o.mid.distanceTo(body.mid); if (d < 5) o.vel.y -= (o === body ? 1.6 : 1.1) * (1 - d / 5); }
    this.on.clicked(body.b.id);
    trip.done?.();
    if (![...this.bodies.values()].some((b) => b.trip)) { this.glint.intensity = 0; const done = this.landed; this.landed = null; done?.(); }
  }

  private matrix(body: Body, out: THREE.Matrix4) {
    const s = body.size;
    // Bricks grow out of their own middle, not out of their stud.
    tmpV.copy(body.at).add(body.off);
    if (s < 1) tmpV.lerp(tmpS.copy(body.mid).add(body.off), 1 - s);
    out.compose(tmpV, body.quat, tmpS.setScalar(Math.max(s, 0)));
    const carried = this.poses?.get(body.b.id);
    return carried ? out.premultiply(carried) : out;
  }

  private write() {
    const bad = (b: Brick) => (b.flag === "collision" || b.flag === "floating" || b.flag === "unstable" ? 1 : 0);
    for (const g of this.groups.values()) {
      const m = g.meshes[0];
      if (!m) continue;
      g.ids.forEach((id, k) => {
        const body = this.bodies.get(id);
        if (!body) { m.setMatrixAt(k, tmpM.makeScale(0, 0, 0)); return; }
        m.setMatrixAt(k, this.matrix(body, tmpM));
        g.state.setXYZW(k, body.glow, body.dim ? -1 : body.hover, body.hot, body.warn ? 2.2 : this.hand ? 0 : bad(body.b));
      });
      m.instanceMatrix.needsUpdate = g.state.needsUpdate = true;
      for (const x of g.meshes) x.boundingSphere = null;
    }
    this.outline.children.forEach((o) => {
      const body = this.bodies.get(o.userData.id);
      o.visible = !!body && body.size > 0.9;
      if (body) this.matrix(body, o.matrix);
    });
  }

  // ------------------------------------------------------------ moving parts
  private poses: Map<string, THREE.Matrix4> | null = null;
  private clip: { joints: Joint[]; clip: Clip } | null = null;
  private clock = 0;
  private rolling = false;
  setMotion(m: { joints: Joint[]; clip: Clip } | null, t: number, rolling: boolean) {
    this.clip = m;
    this.rolling = rolling && !!m;
    if (!rolling || !m) this.clock = t;
    this.poses = m ? pose(m.joints, m.clip, this.clock) : null;
    this.touch(true);
  }
  /** Somebody drives the build: where every brick is carried, or nothing. */
  setPoses(m: Map<string, THREE.Matrix4> | null) { this.clip = null; this.rolling = false; this.poses = m; this.touch(true); }
  private roll(dt: number) {
    const { joints, clip } = this.clip!, was = this.clock;
    this.clock = (this.clock + dt) % clip.seconds;
    this.poses = pose(joints, clip, this.clock);
    if (clip.orbit) {
      const by = THREE.MathUtils.degToRad((clip.orbit * dt) / clip.seconds);
      this.camera.position.sub(this.controls.target).applyAxisAngle(UP, by).add(this.controls.target);
    }
    if (Math.floor(was * 12) !== Math.floor(this.clock * 12)) this.on.time(this.clock);
    this.write();
    this.dirty = true;
  }

  // ------------------------------------------------------------ choosing
  setSelected(ids: Set<string>) {
    this.selected = ids;
    this.outline.clear();
    if (ids.size <= 80) for (const id of ids) {
      const body = this.bodies.get(id);
      if (body) void this.edge(body.b.ldraw).then((g) => {
        if (!this.selected.has(id) || this.outline.children.some((o) => o.userData.id === id)) return;
        const o = new THREE.LineSegments(g, this.line(0x4fd1ff, 0.85));
        o.matrixAutoUpdate = false;
        o.userData.id = id;
        o.raycast = () => {};
        this.outline.add(o);
        this.touch(true);
      });
    }
    if (this.gizmo.object) this.setGizmo(true);
    this.touch(true);
  }

  private lines = new Map<string, THREE.LineBasicMaterial>();
  private line(color: number, opacity: number) {
    const key = `${color}/${opacity}`;
    return this.lines.get(key) ?? this.lines.set(key, new THREE.LineBasicMaterial({ color, transparent: true, opacity, toneMapped: false })).get(key)!;
  }
  async edge(part: string) {
    let g = this.edges.get(part);
    if (!g) {
      const all = (await piece(part).catch(() => [])).map((p) => {
        const plain = new THREE.BufferGeometry();
        // Without the letters on the studs: their edges would drown the outline.
        const at = p.geometry.getAttribute("position"), grain = p.geometry.getAttribute("_grain"), ix = p.geometry.index!;
        const keep: number[] = [];
        for (let k = 0; k < ix.count; k += 3) if (grain.getX(ix.getX(k)) < 1.5) keep.push(ix.getX(k), ix.getX(k + 1), ix.getX(k + 2));
        plain.setAttribute("position", at);
        plain.setIndex(keep);
        return new THREE.EdgesGeometry(plain, 32).getAttribute("position").array as Float32Array;
      });
      const flat = new Float32Array(all.reduce((n, a) => n + a.length, 0));
      let k = 0;
      for (const a of all) { flat.set(a, k); k += a.length; }
      g = new THREE.BufferGeometry().setAttribute("position", new THREE.BufferAttribute(flat, 3));
      this.edges.set(part, g);
    }
    return g;
  }

  private hit(): { id: string; at: THREE.Vector3; normal: THREE.Vector3 } | null {
    this.ray.setFromCamera(this.mouse, this.camera);
    const skip = new Set(this.held?.moving);
    for (const h of this.ray.intersectObjects(this.bricks.children, false)) {
      const id = this.groups.get(h.object.userData.key)?.ids[h.instanceId!];
      const body = id ? this.bodies.get(id) : undefined;
      if (!id || !body || body.size < 0.5 || skip.has(id)) continue;
      return { id, at: h.point, normal: h.face!.normal.clone().applyQuaternion(body.quat) };
    }
    return null;
  }
  private setHover(id: string | null) {
    if (id === this.hovered) return;
    this.hovered = id;
    this.renderer.domElement.style.cursor = this.held ? "grabbing" : id ? "pointer" : "";
    this.on.hover(id);
    this.touch(true);
  }
  private locate(e: { clientX: number; clientY: number }) {
    const r = this.renderer.domElement.getBoundingClientRect();
    this.mouse.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  }
  private pointerMove = (e: PointerEvent) => {
    this.locate(e);
    if (this.hand || this.playing) return;
    if (this.cityMode) {
      this.ray.setFromCamera(this.mouse, this.camera);
      if (this.cityHandlers.isPlacingOrMoving?.()) {
        const g = this.cityStage?.hitGround(this.ray.ray);
        if (g) this.cityHandlers.hoverGround?.(g.x, g.z);
        this.renderer.domElement.style.cursor = g ? "crosshair" : "";
      } else if (!e.buttons && !this.cityHandlers.isRoadMode?.()) {
        const hitId = this.cityStage?.hitThing(this.ray.ray) ?? null;
        if (hitId !== this.cityHoverId) {
          this.cityHoverId = hitId;
          this.renderer.domElement.style.cursor = hitId ? "pointer" : "";
        }
      }
      return;
    }
    if (this.held) void this.carry();
    else if (!e.buttons && !this.gizmo.dragging) this.setHover(this.hit()?.id ?? null);
  };
  private pointerUp = (e: PointerEvent) => {
    const still = this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 5;
    this.down = null;
    if (!still || this.hand || this.playing || e.button !== 0 || this.held || this.gizmo.dragging || this.gizmo.axis) return;
    this.locate(e);
    if (this.cityMode) {
      this.ray.setFromCamera(this.mouse, this.camera);
      if (this.cityHandlers.isPlacingOrMoving?.()) {
        const g = this.cityStage?.hitGround(this.ray.ray);
        if (g) this.cityHandlers.tapGround?.(g.x, g.z);
      } else if (!this.cityHandlers.isRoadMode?.()) {
        const hitId = this.cityStage?.hitThing(this.ray.ray) ?? null;
        this.cityHandlers.pickThing?.(hitId);
      }
      return;
    }
    this.on.pick(this.hit()?.id ?? null, e.shiftKey || e.ctrlKey || e.metaKey);
  };

  // ------------------------------------------------------------ carrying a brick, from the vault or from the build
  async hold(ldraw: string, color: number, moving: string[] = []) {
    const [pieces, form] = await Promise.all([piece(ldraw), shape(ldraw)]);
    const first = moving[0] ? this.bodies.get(moving[0]) : undefined, all = moving.flatMap((id) => this.bodies.get(id) ?? []);
    let group: THREE.Group, stand: Held["stand"];
    if (first) {
      const box = await this.bounds(all.map((o) => ({ ldraw: o.b.ldraw, pos: o.at, quat: o.quatGoal }))), back = new THREE.Matrix4().compose(first.at, first.quatGoal, new THREE.Vector3(1, 1, 1)).invert();
      group = await this.shades(all.map((o) => ({ ldraw: o.b.ldraw, color: o.b.color, at: new THREE.Matrix4().compose(o.at, o.quatGoal, new THREE.Vector3(1, 1, 1)).premultiply(back) })));
      const yaw = Math.round(new THREE.Euler().setFromQuaternion(first.quatGoal, "YXZ").y / (Math.PI / 2));
      stand = { quat: first.quatGoal.clone(), high: first.at.y - box.min.y, mid: box.getCenter(new THREE.Vector3()).sub(first.at), yaw };
    } else {
      group = new THREE.Group();
      const skin = this.shade(color);
      for (const p of pieces) { const m = new THREE.Mesh(p.geometry, skin); m.castShadow = true; m.raycast = () => {}; group.add(m); }
    }
    if (all.length < 2) group.add(new THREE.LineSegments(await this.edge(ldraw), this.line(0x34f5a4, 0.8)));
    this.release();
    this.take({ lotColor: color, ldraw, shape: form, group, yaw: 0, drop: null, moving, stand });
    for (const o of all) o.sizeGoal = 0;
  }
  /** Takes a whole model in hand. It is moved over the table by whole studs. */
  async holdObject(list: Ghost[]) {
    await prepare([...new Set(list.map((b) => b.ldraw))], (d, a) => this.on.progress(d, a));
    const at = list.map((b) => ({ ldraw: b.ldraw, ...toWorld(b.m) })), unit = new THREE.Vector3(1, 1, 1);
    const [group, box] = await Promise.all([this.shades(list.map((b, k) => ({ ldraw: b.ldraw, color: b.color, at: new THREE.Matrix4().compose(at[k].pos, at[k].quat, unit) }))), this.bounds(at)]);
    this.release();
    this.take({ lotColor: 0, ldraw: "", shape: { box: null, studs: [], holes: [] }, group, yaw: 0, drop: null, moving: [], whole: true });
    const room = this.room(), wide = box.getSize(new THREE.Vector3()).length();
    if (room.isEmpty()) this.fly(box.clone().expandByScalar(wide * 0.12));
    else if (wide > room.getSize(new THREE.Vector3()).length() * 0.6) this.fly(room.expandByVector(box.getSize(new THREE.Vector3()).multiply(new THREE.Vector3(0.7, 0, 0.7))));
    if (Math.abs(this.mouse.x) > 1 || Math.abs(this.mouse.y) > 1) this.mouse.set(0, 0);
    await this.carry();
  }
  private take(h: Held) {
    h.group.visible = false;
    this.ghosts.add(h.group);
    this.held = h;
    this.controls.enabled = false;
    void this.carry();
    this.touch(true);
  }
  private shade(color: number) {
    const c = new THREE.Color().setRGB(...(this.looks.get(color)?.linear ?? [0.5, 0.5, 0.5]));
    return new THREE.MeshPhysicalMaterial({ color: c, roughness: 0.2, transparent: true, opacity: 0.82, emissive: 0x0bbf7a, emissiveIntensity: 0.12 });
  }
  /** See-through copies of many bricks, moved as one. */
  private async shades(list: { ldraw: string; color: number; at: THREE.Matrix4 }[]) {
    const kinds = new Map<string, typeof list>(), out = new THREE.Group();
    for (const b of list) { const k = `${b.ldraw}|${b.color}`; (kinds.get(k) ?? kinds.set(k, []).get(k)!).push(b); }
    for (const same of kinds.values()) {
      const skin = this.shade(same[0].color);
      for (const p of await piece(same[0].ldraw).catch(() => [])) {
        const m = new THREE.InstancedMesh(p.geometry, skin, same.length);
        same.forEach((b, k) => m.setMatrixAt(k, b.at));
        m.castShadow = true;
        m.frustumCulled = false;
        m.raycast = () => {};
        out.add(m);
      }
    }
    return out;
  }
  /** The same bricks with the one first that the others are carried by: the lowest upright one that can stand on studs. */
  foot(ids: string[]) {
    const list = ids.flatMap((id) => this.bodies.get(id) ?? []), up = (b: Body) => tmpV.copy(UP).applyQuaternion(b.quatGoal).y > 0.99;
    list.sort((a, b) => Number(up(b)) - Number(up(a)) || a.at.y - b.at.y);
    return list.map((b) => b.b.id);
  }
  carryTo(e: { clientX: number; clientY: number }) { this.locate(e); return this.carry(); }
  turnHeld() { if (this.held) { this.held.yaw = (this.held.yaw + 1) % 4; void this.carry(); } }
  get holding() { return this.held !== null; }

  /** Lets go. Returns where the brick is, or null when it is over nothing. */
  release(): Drop | null {
    const h = this.held;
    if (!h) return null;
    this.held = null;
    this.ghosts.remove(h.group);
    h.group.traverse((o) => { if (o instanceof THREE.InstancedMesh) o.dispose(); if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose(); });
    for (const id of h.moving) { const b = this.bodies.get(id); if (b) b.sizeGoal = 1; }
    this.controls.enabled = true;
    this.touch(true);
    return h.drop;
  }

  /** Every stud and hole in the build that nothing is pressed onto. */
  private async free(skip: Set<string>) {
    const ends = { studs: [] as End[], holes: [] as End[] };
    await Promise.all([...this.bodies.values()].map(async (body) => {
      const form = skip.has(body.b.id) ? null : await shape(body.b.ldraw).catch(() => null);
      if (form) for (const k of ["studs", "holes"] as const) for (const s of form[k]) ends[k].push({ body, at: flip(s).multiplyScalar(LDU).applyQuaternion(body.quatGoal).add(body.at), axis: flip(s.slice(3)).applyQuaternion(body.quatGoal) });
    }));
    const key = (e: End) => e.at.toArray().map((v) => Math.round(v / LDU)).join();
    const studs = new Set(ends.studs.map(key)), holes = new Set(ends.holes.map(key));
    return { studs: ends.studs.filter((e) => !holes.has(key(e))), holes: ends.holes.filter((e) => !studs.has(key(e))) };
  }

  private async carry() {
    const h = this.held;
    if (!h) return;
    const inside = Math.abs(this.mouse.x) <= 1 && Math.abs(this.mouse.y) <= 1;
    const hit = inside ? this.hit() : null;
    const mid = h.shape.box ? flip(h.shape.box[0]).add(flip(h.shape.box[1])).multiplyScalar(LDU / 2) : new THREE.Vector3();
    let best: { pos: THREE.Vector3; quat: THREE.Quaternion; far: number } | null = null, onto = hit?.id ?? null;
    if (hit) {
      const body = this.bodies.get(hit.id)!;
      const under = hit.normal.y < -0.5;
      let square = body;
      const mine = under ? h.shape.studs : h.shape.holes, all = await (h.free ??= this.free(new Set(h.moving)));
      if (this.held !== h) return;
      // The nearest free stud of the brick pointed at; when all of its own are covered, the nearest one beside it.
      const open = under ? all.holes : all.studs, own = open.filter((s) => s.body === body);
      let near = own.length ? Infinity : (50 * LDU) ** 2, spot: THREE.Vector3 | null = null, axis = UP;
      for (const s of own.length ? own : open) {
        const d = s.at.distanceToSquared(hit.at);
        if (d < near) { near = d; spot = s.at; axis = s.axis; square = s.body; }
      }
      if (spot) {
        onto = square.b.id;
        // Straight studs keep the brick square to its neighbour; studs on a side turn it with them.
        const base = Math.abs(axis.y) > 0.99 ? new THREE.Quaternion().setFromAxisAngle(UP, new THREE.Euler().setFromQuaternion(square.quatGoal, "YXZ").y) : new THREE.Quaternion().setFromUnitVectors(UP.clone().applyQuaternion(square.quatGoal), axis).multiply(square.quatGoal);
        const quat = base.multiply(new THREE.Quaternion().setFromAxisAngle(UP, ((h.yaw + (h.stand?.yaw ?? 0)) * Math.PI) / 2));
        for (const s of mine) {
          const pos = spot.clone().sub(flip(s).multiplyScalar(LDU).applyQuaternion(quat));
          const far = mid.clone().applyQuaternion(quat).add(pos).distanceToSquared(hit.at);
          if (!best || far < best.far) best = { pos, quat, far };
        }
      }
    }
    if (!best && inside) {
      const floor = this.box.isEmpty() ? 0 : this.box.min.y;
      const p = this.ray.ray.intersectPlane(new THREE.Plane(UP, -floor), new THREE.Vector3());
      if (p) {
        const yaw = new THREE.Quaternion().setFromAxisAngle(UP, (h.yaw * Math.PI) / 2), unit = 20 * LDU, quat = h.stand ? yaw.clone().multiply(h.stand.quat) : yaw;
        const c = (h.stand?.mid ?? mid).clone().applyQuaternion(yaw), high = h.stand?.high ?? (h.shape.box ? h.shape.box[1][1] * LDU : 0);
        // On the grid of what already stands: one of its studs, and one of the held thing's, say where between the lines that is.
        const all = await (h.free ??= this.free(new Set(h.moving)));
        if (this.held !== h) return;
        const like = all.studs.find((s) => Math.abs(s.axis.y) > 0.99)?.at ?? new THREE.Vector3(unit / 2, 0, unit / 2), own = h.shape.holes[0] ?? h.shape.studs[0];
        const q = h.whole ? new THREE.Vector3(unit / 2, 0, unit / 2).applyQuaternion(quat) : own ? flip(own).multiplyScalar(LDU).applyQuaternion(quat) : like;
        const snap = (v: number, own: number, to: number) => Math.round((v + own - to) / unit) * unit + to - own;
        best = { pos: new THREE.Vector3(snap(p.x - c.x, q.x, like.x), floor + high, snap(p.z - c.z, q.z, like.z)), quat, far: 0 };
        onto = null;
      }
    }
    h.group.visible = !!best;
    h.drop = null;
    if (best) {
      h.group.userData.goal = best;
      if (!h.group.userData.seen) { h.group.position.copy(best.pos); h.group.quaternion.copy(best.quat); h.group.userData.seen = true; }
      h.drop = { ...toLdraw(best.pos, best.quat), onto };
    }
    this.setHover(onto);
    this.touch(true);
  }

  /** The new places of bricks carried as one: the first one's drop, and the others turned and shifted with it. */
  together(drop: Drop, ids: string[]): { id: string; pos: number[]; rot: number[] }[] {
    const first = this.bodies.get(ids[0])!;
    const { pos, quat } = toWorld([...drop.pos, ...drop.rot]);
    const turn = quat.clone().multiply(first.quatGoal.clone().invert());
    return ids.map((id) => { const b = this.bodies.get(id)!; return { id, ...toLdraw(b.at.clone().sub(first.at).applyQuaternion(turn).add(pos), turn.clone().multiply(b.quatGoal)) }; });
  }

  /** A quarter turn of the selection around its own middle, kept on the stud grid. */
  quarter(ids: string[]): { id: string; pos: number[]; rot: number[] }[] {
    const list = ids.map((i) => this.bodies.get(i)!).filter(Boolean);
    const mid = list.reduce((v, b) => v.add(b.mid), new THREE.Vector3()).divideScalar(list.length), half = 10 * LDU;
    if (list.length > 1) { mid.x = Math.round(mid.x / half) * half; mid.z = Math.round(mid.z / half) * half; }
    const turn = new THREE.Quaternion().setFromAxisAngle(UP, Math.PI / 2);
    return list.map((b) => ({ id: b.b.id, ...toLdraw(b.at.clone().sub(mid).applyQuaternion(turn).add(mid), turn.clone().multiply(b.quatGoal)) }));
  }

  // ------------------------------------------------------------ the gizmo
  setGizmo(on: boolean) {
    const list = [...this.selected].map((i) => this.bodies.get(i)).filter((b): b is Body => !!b);
    if (!on || !list.length) { this.gizmo.detach(); this.touch(); return; }
    this.pivot.position.copy(list.reduce((v, b) => v.add(b.mid), new THREE.Vector3()).divideScalar(list.length));
    this.pivot.userData.from = this.pivot.position.clone();
    this.gizmo.attach(this.pivot);
    this.touch();
  }
  private shift() {
    const d = this.pivot.position.clone().sub(this.pivot.userData.from), side = 10 * LDU, tall = 8 * LDU;
    return d.set(Math.round(d.x / side) * side, Math.round(d.y / tall) * tall, Math.round(d.z / side) * side);
  }
  private dragGizmo() {
    const d = this.shift();
    for (const id of this.selected) this.bodies.get(id)?.goal.copy(d);
    this.touch(true);
  }
  private dropGizmo() {
    const d = this.shift();
    if (d.lengthSq() < 1e-6) { this.aim(); this.setGizmo(true); return; }
    this.on.moved([...this.selected].map((id) => this.bodies.get(id)).filter((b): b is Body => !!b).map((b) => ({ id: b.b.id, ...toLdraw(b.at.clone().add(d), b.quatGoal) })));
  }
  /** After a refusal: everything springs back. */
  back() { this.aim(); if (this.gizmo.object) this.setGizmo(true); }

  // ------------------------------------------------------------ what the AI proposes
  async propose(p: Proposal | null) {
    for (const o of [...this.ghosts.children]) if (o.userData.proposal) this.ghosts.remove(o);
    if (!p) { this.touch(true); return; }
    await prepare([...new Set([...p.added, ...p.moved, ...p.swapped].map((b) => b.ldraw))]);
    const put = async (b: Placed, color: number) => {
      const { pos, quat } = toWorld(b.m), g = new THREE.Group();
      const skin = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, depthTest: false, toneMapped: false });
      for (const x of await piece(b.ldraw).catch(() => [])) { const m = new THREE.Mesh(x.geometry, skin); m.renderOrder = 5; m.raycast = () => {}; g.add(m); }
      const rim = new THREE.LineSegments(await this.edge(b.ldraw), new THREE.LineBasicMaterial({ color, transparent: true, opacity: 0.95, depthTest: false, toneMapped: false }));
      rim.renderOrder = 6;
      g.add(rim);
      g.position.copy(pos);
      g.quaternion.copy(quat);
      g.userData = { proposal: true, skin };
      this.ghosts.add(g);
    };
    await Promise.all([...p.added.map((b) => put(b, 0x10f0a0)), ...p.moved.map((b) => put(b, 0xffb020)), ...p.swapped.map((b) => put(b, 0xffb020))]);
    for (const id of p.removed) {
      const body = this.bodies.get(id);
      if (!body) continue;
      const o = new THREE.LineSegments(await this.edge(body.b.ldraw), new THREE.LineBasicMaterial({ color: 0xff2348, transparent: true, depthTest: false, toneMapped: false }));
      o.position.copy(body.at);
      o.quaternion.copy(body.quatGoal);
      o.renderOrder = 6;
      o.userData = { proposal: true };
      this.ghosts.add(o);
    }
    this.touch(true);
  }

  // ------------------------------------------------------------ the camera
  private fly(box: THREE.Box3, now = false, way?: THREE.Vector3) {
    if (box.isEmpty()) return;
    const mid = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()).length();
    const look = way ?? this.camera.position.clone().sub(this.controls.target).normalize();
    const narrow = Math.min(1, this.camera.aspect);
    const far = Math.max(5, (size * 0.56) / Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)) / narrow);
    const eye = mid.clone().addScaledVector(look, far);
    if (now || this.quiet.matches) { this.camera.position.copy(eye); this.controls.target.copy(mid); } else this.flight = { eye, at: mid };
    this.on.camera();
    this.touch(true);
  }
  /** The space the bricks take where they are going, exploded or not. */
  private room() {
    if (!this.filter.explode) return this.box.clone().union(this.lower);
    const box = new THREE.Box3();
    for (const b of this.bodies.values()) if (b.sizeGoal) box.expandByPoint(tmpV.copy(b.mid).add(b.goal));
    return box.expandByScalar(1);
  }
  frameAll(now = false) { this.fly(this.room(), now, now ? new THREE.Vector3(0.68, 0.46, 0.78).normalize() : undefined); }
  restoreCamera(eye: THREE.Vector3, at: THREE.Vector3) {
    if (this.quiet.matches) { this.camera.position.copy(eye); this.controls.target.copy(at); this.flight = null; }
    else this.flight = { eye: eye.clone(), at: at.clone() };
    this.on.camera();
    this.touch(true);
  }
  look(way: "front" | "side" | "top" | "hero") {
    this.fly(this.room(), false, { front: new THREE.Vector3(0, 0.12, 1), side: new THREE.Vector3(1, 0.12, 0), top: new THREE.Vector3(0, 1, 0.001), hero: new THREE.Vector3(0.68, 0.46, 0.78) }[way].normalize());
  }
  frameSelected() {
    if (!this.selected.size) return this.frameAll();
    const box = new THREE.Box3();
    for (const id of this.selected) { const b = this.bodies.get(id); if (b) box.expandByPoint(b.mid.clone().add(b.goal).addScalar(1.6)).expandByPoint(b.mid.clone().add(b.goal).addScalar(-1.6)); }
    this.fly(box);
  }
  /** The camera in metres, as the Cycles worker takes it. */
  view(): Look2Render {
    this.sharpen();
    const m = (v: THREE.Vector3) => [v.x / 100, v.y / 100, v.z / 100];
    return { eye: m(this.camera.position), at: m(this.controls.target), fov: this.camera.fov, focus: this.focus.distanceTo(this.camera.position) / 100 };
  }
  get size() { return { width: this.el.clientWidth, height: this.el.clientHeight }; }

  /** What is on the screen now, small, as WebP without its data-URL head. */
  snapshot(wide = 768): string {
    this.composer.render(0);
    const from = this.renderer.domElement, c = document.createElement("canvas");
    c.width = wide;
    c.height = Math.round((wide * from.height) / from.width);
    c.getContext("2d")!.drawImage(from, 0, 0, c.width, c.height);
    return c.toDataURL("image/webp", 0.86).split(",")[1];
  }

  // ------------------------------------------------------------ the loop
  begin() { this.waiting = false; this.touch(true); }

  /** Something changed: draw again. With `live`, springs may have to move too. */
  touch(live = false) {
    this.dirty = true;
    if (live) this.moving = true;
  }

  private resize() {
    const w = Math.max(1, this.el.clientWidth), h = Math.max(1, this.el.clientHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2) * this.ratio);
    this.composer.setSize(w, h);
    this.touch();
  }

  private tick = (t: number) => {
    this.frame = requestAnimationFrame(this.tick);
    const dt = Math.min((t - this.last) / 1000, 0.05), raw = t - this.last;
    this.last = t;
    if (document.hidden) return;
    if (this.flight) {
      const k = 1 - Math.exp(-6.5 * dt), { eye, at } = this.flight;
      this.camera.position.lerp(eye, k);
      this.controls.target.lerp(at, k);
      if (this.camera.position.distanceTo(eye) < 0.02) this.flight = null;
      this.dirty = true;
    }
    if (this.rolling) this.roll(dt);
    for (const c of this.cast) if (c.frame(dt) !== false) this.dirty = true;
    if (!this.playing) this.controls.update();
    if (this.moving && !this.waiting) {
      this.rise += dt;
      const landing = this.tiles.length > 0 && this.rise < 1.6 && this.risen();
      this.moving = this.advance(dt) || landing;
      this.write();
      this.dirty = true;
    }
    const ghosts = this.ghosts.children.length > 0;
    if (ghosts) {
      const goal = this.held?.group.userData.goal as { pos: THREE.Vector3; quat: THREE.Quaternion } | undefined;
      if (goal) {
        const k = 1 - Math.exp(-26 * dt);
        this.held!.group.position.lerp(goal.pos, k);
        this.held!.group.quaternion.slerp(goal.quat, k);
      }
      for (const o of this.ghosts.children) if (o.userData.skin) o.userData.skin.opacity = 0.24 + 0.12 * Math.sin(t / 260);
      this.dirty = true;
    }
    if (this.dirty) {
      this.dirty = false;
      this.develop.count = 0;
      shared.uTime.value = t / 1000;
      this.adapt(raw);
    } else if (this.develop.count >= REST) return;
    else if (this.busy > 0 && this.ratio < 1) { this.busy = 0; this.ratio = 1; this.resize(); this.dirty = false; }
    this.draw();
    if (this.develop.count === REST) this.on.rested();
  };

  /** On a slow graphics chip the picture gets a little coarser while it moves, and sharp again when it rests. */
  private adapt(raw: number) {
    this.busy++;
    if (this.busy < 6 || raw > 200 || this.waiting) return;           // the opening's own work says nothing about this picture
    if (this.busy === 6 && this.eased < this.ratio) { this.ratio = this.eased; this.pace = 16; return this.resize(); }       // what this chip could not keep up with before, it cannot now
    this.pace += (raw - this.pace) * 0.08;
    const least = this.filming ? 0.8 : 0.6;
    if (this.pace > 24 && this.ratio > least) { this.eased = this.ratio = Math.max(least, this.ratio - 0.1); this.pace = 16; this.resize(); }
  }

  private focus = new THREE.Vector3();
  /** Focuses on what is in the middle of the picture. */
  private sharpen() {
    const was = this.mouse.clone();
    this.mouse.set(0, 0);
    const hit = this.hit();
    this.mouse.copy(was);
    const ahead = this.camera.getWorldDirection(tmpV);
    const far = (hit ? hit.at : this.controls.target).clone().sub(this.camera.position).dot(ahead);
    this.focus.copy(this.camera.position).addScaledVector(ahead, Math.max(1, far));
  }

  /** Gets every picture of the table while a film is made. */
  filming: ((picture: HTMLCanvasElement) => void) | null = null;
  /** Where the build stands on the screen, or on the part of it that a film of this shape takes. */
  onScreen(shape: number) {
    this.camera.updateMatrixWorld();
    const { width, height } = this.size, room = this.room(), lo = new THREE.Vector2(9, 9), hi = new THREE.Vector2(-9, -9);
    for (let k = 0; k < 8; k++) { const p = new THREE.Vector3(k & 1 ? room.max.x : room.min.x, k & 2 ? room.max.y : room.min.y, k & 4 ? room.max.z : room.min.z).project(this.camera); lo.min(tmp2.set(p.x, -p.y)); hi.max(tmp2.set(p.x, -p.y)); }
    const x = Math.max(1, width / height / shape), y = Math.max(1, shape / (width / height)), fit = (v: number) => Math.min(1, Math.max(0, v));
    return { x: fit(0.5 + ((lo.x + hi.x) / 4) * x), y: fit(0.5 + ((lo.y + hi.y) / 4) * y), r: Math.min(0.6, Math.max(0.02, ((hi.x - lo.x) / 4) * x)) };
  }

  private draw() {
    const n = this.develop.count, cam = this.camera, from = cam.position.clone();
    this.renderer.toneMappingExposure = this.stage.exposure;
    if (n === 1) this.sharpen();
    this.stage.follow(cam.position, this.controls.target);
    if (n > 0) {
      const { width, height } = this.size;
      cam.setViewOffset(width, height, halton(n, 2) - 0.5, halton(n, 3) - 0.5, width, height);
      const a = halton(n, 5) * Math.PI * 2, r = Math.sqrt(halton(n, 7));
      this.stage.aim(Math.cos(a) * r, Math.sin(a) * r);
      // The lens: the eye moves over the aperture while it keeps looking at the focus point. A 50 mm at this f-stop, in centimetres.
      const far = this.focus.distanceTo(cam.position), open = Math.min(5 / this.fstop / 2, (far * 0.045) / this.fstop) * Math.sqrt(halton(n, 11)), b = halton(n, 13) * Math.PI * 2;
      cam.updateMatrixWorld();
      cam.position.addScaledVector(tmpV.setFromMatrixColumn(cam.matrixWorld, 0), Math.cos(b) * open).addScaledVector(tmpS.setFromMatrixColumn(cam.matrixWorld, 1), Math.sin(b) * open);
      // A shifted lens keeps its direction; the picture is slid back so that the focus point stays where it is.
      const dx = Math.cos(b) * open, dy = Math.sin(b) * open, unit = height / (2 * far * Math.tan(THREE.MathUtils.degToRad(cam.fov / 2)));
      cam.setViewOffset(width, height, halton(n, 2) - 0.5 - dx * unit, halton(n, 3) - 0.5 + dy * unit, width, height);
    } else this.stage.aim();
    this.composer.render(0);
    this.filming?.(this.renderer.domElement);
    if (n > 0) {
      cam.clearViewOffset();
      cam.position.copy(from);
      cam.lookAt(this.controls.target);
      cam.updateMatrixWorld();
    }
  }
}
