// Jeebes under your control: walking, jumping, flying in a red cape with a J logo, and third-person camera.
import * as THREE from "three";
import { play } from "../lib/sound";
import { LDU, piece } from "../viewport/parts";
import { biggest } from "./things";
import type { Viewport } from "../viewport/Viewport";
import type { Dweller } from "./dweller";
import { STAND } from "./figure";
import { beside, footprint } from "./floor";
import { Giant } from "./giant";
import { BEAT } from "./life";
import { type At, type JeebesBridge, playInput } from "./play";

const TALL = 112 * LDU;
const COLS = 8;
const ROWS = 10;
const unit = new THREE.Vector3(1, 1, 1);

/** Draws the red LEGO cloth cape texture; with `logo = true`, adds the round yellow emblem and bold red J (no LEGO logo). */
function capeTexture(logo: boolean): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 320;
  const g = c.getContext("2d")!;

  // Red cloth base + subtle fabric weave + stitched hem
  g.fillStyle = "#dd0a14";
  g.fillRect(0, 0, c.width, c.height);
  g.fillStyle = "rgba(0,0,0,0.06)";
  for (let y = 0; y < c.height; y += 6) g.fillRect(0, y, c.width, 2);
  g.fillStyle = "rgba(255,255,255,0.04)";
  for (let x = 0; x < c.width; x += 6) g.fillRect(x, 0, 2, c.height);

  g.strokeStyle = "rgba(115, 0, 8, 0.55)";
  g.lineWidth = 6;
  g.setLineDash([10, 7]);
  g.strokeRect(10, 10, c.width - 20, c.height - 20);
  g.setLineDash([]);

  if (logo) {
    // Round yellow emblem with bold red "J"
    const cx = c.width / 2;
    const cy = c.height * 0.54;
    const r = 64;
    g.beginPath();
    g.arc(cx, cy, r + 5, 0, Math.PI * 2);
    g.fillStyle = "#8f0009";
    g.fill();

    g.beginPath();
    g.arc(cx, cy, r, 0, Math.PI * 2);
    g.fillStyle = "#ffcf00";
    g.fill();

    g.fillStyle = "#dd0a14";
    g.strokeStyle = "#8f0009";
    g.lineWidth = 4;
    g.font = '900 104px "Lilita One", "Arial Black", sans-serif';
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.strokeText("J", cx, cy + 5);
    g.fillText("J", cx, cy + 5);
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  return tex;
}

class Cape {
  readonly mesh: THREE.Mesh;
  private geom: THREE.BufferGeometry;
  private mats: THREE.MeshStandardMaterial[];
  private texs: THREE.CanvasTexture[];
  private pos: Float32Array;
  private prev: Float32Array;
  private topW = 1.1;
  private botW = 1.9;
  private len = 2.9;
  private seeded = false;
  private tmpM = new THREE.Matrix4();
  private tmpInv = new THREE.Matrix4();
  private tmpV = new THREE.Vector3();
  private tmpBack = new THREE.Vector3();
  private tmpVel = new THREE.Vector3();

  constructor(private him: Giant, scene: Viewport) {
    this.texs = [capeTexture(true), capeTexture(false)];
    this.mats = this.texs.map(
      (tex) =>
        new THREE.MeshStandardMaterial({
          map: tex,
          roughness: 0.88,
          metalness: 0,
          side: THREE.FrontSide,
        }),
    );
    this.geom = new THREE.BufferGeometry();
    const n = COLS * ROWS;
    this.pos = new Float32Array(n * 3);
    this.prev = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    for (let j = 0; j < ROWS; j++) {
      for (let i = 0; i < COLS; i++) {
        const k = j * COLS + i;
        uv[k * 2] = i / (COLS - 1);
        uv[k * 2 + 1] = 1 - j / (ROWS - 1);
      }
    }
    const backIdx: number[] = [];
    const frontIdx: number[] = [];
    for (let j = 0; j < ROWS - 1; j++) {
      for (let i = 0; i < COLS - 1; i++) {
        const a = j * COLS + i;
        const b = a + 1;
        const d = a + COLS;
        const e = d + 1;
        backIdx.push(a, d, b, b, d, e);
        frontIdx.push(a, b, d, b, e, d);
      }
    }
    this.geom.setAttribute("position", new THREE.BufferAttribute(this.pos, 3));
    this.geom.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    this.geom.setIndex([...backIdx, ...frontIdx]);
    this.geom.addGroup(0, backIdx.length, 0);
    this.geom.addGroup(backIdx.length, frontIdx.length, 1);
    this.mesh = new THREE.Mesh(this.geom, this.mats);
    this.mesh.castShadow = true;
    this.mesh.receiveShadow = true;
    this.mesh.frustumCulled = false;
    this.mesh.raycast = () => {};
    this.mesh.visible = false;
    scene.add(this.mesh);
  }

  resize(grow: number) {
    this.topW = 24 * LDU * grow;
    this.botW = 36 * LDU * grow;
    this.len = 70 * LDU * grow;
  }

  show(on: boolean) {
    this.mesh.visible = on;
    if (on && !this.seeded) this.reset();
    if (!on) this.seeded = false;
  }

  reset() {
    this.him.floor.updateWorldMatrix(true, true);
    this.tmpM.copy(this.him.collar.matrixWorld);
    const dy = this.len / (ROWS - 1);
    for (let j = 0; j < ROWS; j++) {
      const w = this.topW + (this.botW - this.topW) * (j / (ROWS - 1));
      for (let i = 0; i < COLS; i++) {
        const lx = (0.5 - i / (COLS - 1)) * w;
        this.tmpV.set(lx / (this.him.floor.scale.x || 1), (-j * dy) / (this.him.floor.scale.y || 1), (-j * 1.4 * LDU)).applyMatrix4(this.tmpM);
        const k = (j * COLS + i) * 3;
        this.pos[k] = this.prev[k] = this.tmpV.x;
        this.pos[k + 1] = this.prev[k + 1] = this.tmpV.y;
        this.pos[k + 2] = this.prev[k + 2] = this.tmpV.z;
      }
    }
    this.seeded = true;
    this.sync();
  }

  step(dt: number, vel: THREE.Vector3, ground: number, grow: number, time: number) {
    if (!this.mesh.visible) return;
    if (!this.seeded) this.reset();
    this.him.floor.updateWorldMatrix(true, true);
    this.tmpM.copy(this.him.collar.matrixWorld);
    this.tmpInv.copy(this.tmpM).invert();

    // Collar backward direction in world space (-Z of collar)
    this.tmpBack.set(0, 0, -1).transformDirection(this.tmpM).normalize();
    const speed = vel.length();
    const s = this.him.floor.scale.x || 1;
    const dy = this.len / (ROWS - 1);

    // Pin row 0 to Jeebes's collar shoulders
    for (let i = 0; i < COLS; i++) {
      const lx = ((0.5 - i / (COLS - 1)) * this.topW) / s;
      this.tmpV.set(lx, 0, 0).applyMatrix4(this.tmpM);
      const k = i * 3;
      this.pos[k] = this.prev[k] = this.tmpV.x;
      this.pos[k + 1] = this.prev[k + 1] = this.tmpV.y;
      this.pos[k + 2] = this.prev[k + 2] = this.tmpV.z;
    }

    // Verlet integration for free cloth particles
    const damp = Math.pow(0.08, dt);
    const grav = -26 * grow * dt * dt;
    const windStr = (10 * grow + speed * 1.1) * dt * dt;
    this.tmpVel.copy(vel).multiplyScalar(-1.6 * dt * dt);

    for (let j = 1; j < ROWS; j++) {
      const waveAmp = (2.2 * grow + speed * 0.35) * (j / (ROWS - 1)) * dt * dt;
      for (let i = 0; i < COLS; i++) {
        const k = (j * COLS + i) * 3;
        const px = this.pos[k], py = this.pos[k + 1], pz = this.pos[k + 2];
        const vx = (px - this.prev[k]) * damp;
        const vy = (py - this.prev[k + 1]) * damp;
        const vz = (pz - this.prev[k + 2]) * damp;
        this.prev[k] = px; this.prev[k + 1] = py; this.prev[k + 2] = pz;

        const flutter = Math.sin(time * 12 - j * 0.65 + i * 0.12) * waveAmp;
        this.pos[k] = px + vx + this.tmpBack.x * (windStr + flutter) + this.tmpVel.x;
        this.pos[k + 1] = py + vy + grav + this.tmpBack.y * (windStr + flutter) + this.tmpVel.y;
        this.pos[k + 2] = pz + vz + this.tmpBack.z * (windStr + flutter) + this.tmpVel.z;
      }
    }

    // Distance constraints + body/ground collision
    const constrain = (a: number, b: number, rest: number, pinA: boolean) => {
      const ak = a * 3, bk = b * 3;
      const dx = this.pos[bk] - this.pos[ak];
      const dy2 = this.pos[bk + 1] - this.pos[ak + 1];
      const dz = this.pos[bk + 2] - this.pos[ak + 2];
      const d = Math.hypot(dx, dy2, dz);
      if (d < 1e-6) return;
      const diff = (d - rest) / d;
      if (pinA) {
        this.pos[bk] -= dx * diff;
        this.pos[bk + 1] -= dy2 * diff;
        this.pos[bk + 2] -= dz * diff;
      } else {
        const h = diff * 0.5;
        this.pos[ak] += dx * h;
        this.pos[ak + 1] += dy2 * h;
        this.pos[ak + 2] += dz * h;
        this.pos[bk] -= dx * h;
        this.pos[bk + 1] -= dy2 * h;
        this.pos[bk + 2] -= dz * h;
      }
    };

    const floorY = ground + 0.08 * grow;
    for (let iter = 0; iter < 4; iter++) {
      for (let j = 0; j < ROWS; j++) {
        const w = this.topW + (this.botW - this.topW) * (j / (ROWS - 1));
        const dxRest = w / (COLS - 1);
        const wNext = this.topW + (this.botW - this.topW) * (Math.min(ROWS - 1, j + 1) / (ROWS - 1));
        const diagRest = Math.hypot(((w + wNext) * 0.5) / (COLS - 1), dy);
        for (let i = 0; i < COLS; i++) {
          const idx = j * COLS + i;
          if (i < COLS - 1 && j > 0) constrain(idx, idx + 1, dxRest, false);
          if (i < COLS - 2 && j > 0) constrain(idx, idx + 2, dxRest * 2, false);
          if (j < ROWS - 1) {
            constrain(idx, idx + COLS, dy, j === 0);
            if (i < COLS - 1) {
              constrain(idx, idx + COLS + 1, diagRest, j === 0);
              constrain(idx + 1, idx + COLS, diagRest, j === 0);
            }
          }
        }
      }
      for (let j = 1; j < ROWS; j++) {
        for (let i = 0; i < COLS; i++) {
          const k = (j * COLS + i) * 3;
          if (this.pos[k + 1] < floorY) this.pos[k + 1] = floorY;
          // Keep cape behind Jeebes's back so it never pokes through his chest (collar space is scaled by grow, in cm)
          this.tmpV.set(this.pos[k], this.pos[k + 1], this.pos[k + 2]).applyMatrix4(this.tmpInv);
          if (this.tmpV.z > 0 && this.tmpV.y < 0.4 && this.tmpV.y > -3.1) {
            this.tmpV.z = -2 * LDU;
            this.tmpV.applyMatrix4(this.tmpM);
            this.pos[k] = this.tmpV.x;
            this.pos[k + 1] = this.tmpV.y;
            this.pos[k + 2] = this.tmpV.z;
          }
        }
      }
    }

    this.sync();
  }

  private sync() {
    const attr = this.geom.getAttribute("position") as THREE.BufferAttribute;
    (attr.array as Float32Array).set(this.pos);
    attr.needsUpdate = true;
    this.geom.computeVertexNormals();
  }

  close() {
    this.mesh.removeFromParent();
    this.geom.dispose();
    for (const m of this.mats) m.dispose();
    for (const t of this.texs) t.dispose();
  }
}

/** What he sits on, while he drives. */
export interface Mount { at(): THREE.Vector3; yaw(): number; far: number }

export class Walker {
  /** Something is in his arms. */
  carrying = false;
  private mounted: Mount | null = null;
  private wasFar = 0;
  private put = 0;
  readonly pos: At = { x: 0, y: 0, z: 0 };
  private him: Giant;
  private ownFloor: THREE.Group | null = null;
  private cape: Cape;
  private grow = 1;
  private ground = 0;
  private yaw = 0;
  private vy = 0;
  private fly = false;
  private flyTakeoff = 0;
  private vel = new THREE.Vector3();
  private onGround = true;
  private jumpWas = false;
  private landSquash = 0;
  private walkPhase = 0;
  private blink = 2.2;
  private time = 0;
  private colliders: THREE.Box3[] = [];
  private maxRadius = 150;
  private cityHalf: number | null = null;
  private center = new THREE.Vector3();

  private camYaw = 0;
  private camPitch = 0.34;
  private camDist = 16;
  private actualDist = 16;
  private smoothFocus = new THREE.Vector3();
  private prevCam: { pos: THREE.Vector3; target: THREE.Vector3; enabled: boolean };
  private reduced = matchMedia("(prefers-reduced-motion: reduce)");
  private disposed = false;

  constructor(
    private v: Viewport,
    private dweller: Dweller | null,
    bridge: JeebesBridge,
    private onMove: (at: At, speed: number) => void,
    private onFlyChange: (fly: boolean) => void,
  ) {
    this.prevCam = {
      pos: v.camera.position.clone(),
      target: v.controls.target.clone(),
      enabled: v.controls.enabled,
    };
    v.controls.enabled = false;

    const city = v.cityInfo;
    const box = city ? city.bounds : v.table.box;
    this.ground = city ? 0 : box.isEmpty() ? 0 : box.min.y;
    if (city) {
      this.center.set(0, 0, 0);
      this.grow = 1;
      this.cityHalf = (city.size / 2) * 20 * LDU;
      this.maxRadius = this.cityHalf * 1.5;
    } else {
      if (!box.isEmpty()) box.getCenter(this.center);
      const size = box.isEmpty() ? new THREE.Vector3(6, 6, 6) : box.getSize(new THREE.Vector3());
      this.grow = Math.min(40, Math.max(0.45, ((biggest(v) || size.length()) * 0.27 * (bridge.high() / 132)) / TALL));
      this.maxRadius = Math.max(90, size.length() * 2.5 + 40);
    }

    if (dweller && !city) {
      this.him = dweller.him;
      dweller.pause(true);
      this.pos.x = dweller.home.x;
      this.pos.z = dweller.home.z;
    } else {
      if (dweller) dweller.pause(true);
      const floor = new THREE.Group();
      this.ownFloor = floor;
      this.him = new Giant(floor);
      v.add(floor);
      void bridge.wardrobe().then((look) => {
        if (!this.disposed) void this.him.dress(look);
      });
    }

    this.cape = new Cape(this.him, v);
    this.cape.resize(this.grow);

    if (city) {
      this.colliders = city.colliders;
      const picked = this.findCitySpawn(city.thingBoxes);
      if (picked) {
        this.pos.x = picked.x;
        this.pos.z = picked.z;
        this.yaw = Math.atan2(picked.cx - this.pos.x, picked.cz - this.pos.z);
      } else {
        this.pos.x = 0;
        this.pos.z = Math.min(8, (this.cityHalf ?? 50) * 0.5);
        this.yaw = Math.PI;
      }
    } else {
      // Fallback collider until exact per-cluster boxes are built
      if (!box.isEmpty()) this.colliders = [box.clone()];
      void this.buildColliders();

      if (!dweller) {
        const size = box.isEmpty() ? new THREE.Vector3(6, 6, 6) : box.getSize(new THREE.Vector3());
        const f = footprint(box, 26 * LDU * this.grow);
        const from = v.table.from;
        const dist = Math.max(size.x, size.z) * 0.65 + 4 * this.grow;
        const spot = beside(f, { x: this.center.x + Math.sin(from) * dist, z: this.center.z + Math.cos(from) * dist });
        this.pos.x = spot.x;
        this.pos.z = spot.z;
      }
    }
    this.pos.y = this.ground;
    this.resolveCollision(this.ground);

    if (!city) {
      // Face toward the build so camera glides right behind him looking forward at the set
      if (!box.isEmpty() && Math.hypot(this.center.x - this.pos.x, this.center.z - this.pos.z) > 0.5) {
        this.yaw = Math.atan2(this.center.x - this.pos.x, this.center.z - this.pos.z);
      } else {
        const look = v.controls.target.clone().sub(v.camera.position);
        this.yaw = Math.atan2(look.x, look.z);
      }
    }
    this.camYaw = this.yaw;
    this.camDist = Math.max(8, Math.min(110, 16 * this.grow));
    this.actualDist = this.camDist;

    const focus = this.focusPoint();
    if (this.reduced.matches) this.smoothFocus.copy(focus);
    else this.smoothFocus.copy(v.controls.target);

    this.syncFigure(0);
    this.updateCamera(1);
    this.onMove({ ...this.pos }, 0);
  }

  private findCitySpawn(thingBoxes: { id: string; box: THREE.Box3 }[]) {
    if (!thingBoxes.length) return null;
    const r = this.radius;
    const limit = (this.cityHalf ?? 100) - r - 1;
    const dists = [4.5, 6.5, 9];
    const dirs: [number, number][] = [[0, 1], [1, 0], [0, -1], [-1, 0]];
    let best: { x: number; z: number; cx: number; cz: number; score: number } | null = null;
    for (const item of thingBoxes) {
      const s = item.box.getSize(new THREE.Vector3());
      const c = item.box.getCenter(new THREE.Vector3());
      const prominence = s.y * 2 + Math.hypot(s.x, s.z);
      for (const d of dists) {
        for (const [dx, dz] of dirs) {
          const halfSpan = dx !== 0 ? s.x / 2 : s.z / 2;
          const x = c.x + dx * (halfSpan + d);
          const z = c.z + dz * (halfSpan + d);
          if (Math.abs(x) > limit || Math.abs(z) > limit) continue;
          const blocked = this.colliders.some(
            (col) => x + r + 0.4 > col.min.x && x - r - 0.4 < col.max.x && z + r + 0.4 > col.min.z && z - r - 0.4 < col.max.z && col.min.y < this.tall,
          );
          if (blocked) continue;
          // Measure clear room behind this spot (along +dx, +dz) for walking back & the third-person camera.
          let clear = 0;
          for (let step = 2; step <= 32; step += 2) {
            const bx = x + dx * step;
            const bz = z + dz * step;
            if (Math.abs(bx) > limit || Math.abs(bz) > limit) break;
            const hit = this.colliders.some(
              (col) => bx + r > col.min.x && bx - r < col.max.x && bz + r > col.min.z && bz - r < col.max.z,
            );
            if (hit) break;
            clear = step;
          }
          const score = clear * 2 + prominence - d * 0.2;
          if (!best || score > best.score) best = { x, z, cx: c.x, cz: c.z, score };
        }
      }
    }
    return best;
  }

  private async buildColliders() {
    if (this.v.cityInfo) return;
    const box = this.v.table.box;
    if (box.isEmpty()) { this.colliders = []; return; }
    const size = box.getSize(new THREE.Vector3());
    const cell = Math.max(0.8, Math.min(2.4, Math.max(size.x, size.z) / 18));
    const cells = new Map<string, THREE.Box3>();
    const one = new THREE.Box3();
    const partBox = new THREE.Box3();
    const posTmp = new THREE.Vector3();
    const m = new THREE.Matrix4();

    for (const body of this.v.bodies.values()) {
      if (body.leaving || body.home || body.sizeGoal < 0.5) continue;
      partBox.makeEmpty();
      const pieces = await piece(body.b.ldraw).catch(() => []);
      if (this.disposed) return;
      m.compose(posTmp.copy(body.at).add(body.burst), body.quatGoal, unit);
      for (const p of pieces) {
        p.geometry.boundingBox ?? p.geometry.computeBoundingBox();
        partBox.union(one.copy(p.geometry.boundingBox!).applyMatrix4(m));
      }
      if (partBox.isEmpty()) continue;

      const gx0 = Math.floor(partBox.min.x / cell);
      const gx1 = Math.floor(partBox.max.x / cell);
      const gz0 = Math.floor(partBox.min.z / cell);
      const gz1 = Math.floor(partBox.max.z / cell);
      if ((gx1 - gx0 + 1) * (gz1 - gz0 + 1) > 100) {
        const key = `big_${cells.size}`;
        cells.set(key, partBox.clone());
        continue;
      }
      for (let gx = gx0; gx <= gx1; gx++) {
        for (let gz = gz0; gz <= gz1; gz++) {
          const key = `${gx},${gz}`;
          const c = cells.get(key) ?? new THREE.Box3();
          const cx0 = Math.max(partBox.min.x, gx * cell);
          const cx1 = Math.min(partBox.max.x, (gx + 1) * cell);
          const cz0 = Math.max(partBox.min.z, gz * cell);
          const cz1 = Math.min(partBox.max.z, (gz + 1) * cell);
          c.expandByPoint(new THREE.Vector3(cx0, partBox.min.y, cz0));
          c.expandByPoint(new THREE.Vector3(cx1, partBox.max.y, cz1));
          cells.set(key, c);
        }
      }
    }
    if (!this.disposed && !this.mounted) this.colliders = [...cells.values()];
  }

  /** The build has changed: its walls are measured again. While he drives there are none. */
  rebuild(all = false) { if (this.mounted && !all) return; void this.buildColliders(); }
  get size() { return this.grow; }
  get floor() { return this.ground; }
  get looking() { return this.camYaw; }
  sticks() { return this.readInput(); }
  /** Where he holds things: in front of his chest. */
  arms(big = 0) { this.him.floor.updateMatrixWorld(true); return this.him.floor.localToWorld(new THREE.Vector3(0, 58 * LDU, 22 * LDU + big / this.grow)); }
  /** He reaches out to put something down. */
  swing() { this.put = 0.45; }
  mount(m: Mount) { if (this.fly) { this.setFly(false); this.onFlyChange(false); } this.mounted = m; this.colliders = []; this.wasFar = this.camDist; this.camDist = Math.max(this.camDist, m.far); this.vel.set(0, 0, 0); this.vy = 0; this.yaw = this.camYaw = m.yaw(); }
  dismount() { if (!this.mounted) return; this.mounted = null; this.camDist = this.wasFar; this.pos.y = this.ground; }

  private get radius() { return 24 * LDU * this.grow; }
  private get tall() { return 108 * LDU * this.grow; }

  private focusPoint() {
    return new THREE.Vector3(this.pos.x, this.pos.y + 76 * LDU * this.grow, this.pos.z);
  }

  setFly(on: boolean) {
    if (this.fly === on || on && this.mounted) return;
    this.fly = on;
    this.cape.show(on);
    if (on) {
      play("lift");
      if (this.pos.y <= this.ground + 0.05) {
        this.vy = Math.max(6, 150 * LDU * this.grow);
        this.flyTakeoff = 0.25;
        this.onGround = false;
      }
    } else {
      play("tap");
    }
    this.v.touch(true);
  }

  steer(dx: number, dy: number, zoom: number) {
    if (dx) this.camYaw -= dx;
    if (dy) this.camPitch = Math.max(-0.2, Math.min(1.25, this.camPitch + dy));
    if (zoom) this.camDist = Math.max(5 * this.grow, Math.min(60 * this.grow, this.camDist * Math.exp(-zoom)));
    this.v.touch(true);
  }

  private resolveCollision(prevY: number) {
    if (this.pos.y < this.ground) {
      this.pos.y = this.ground;
      if (this.vy < 0) this.vy = 0;
    }

    const r = this.radius;
    if (this.cityHalf !== null) {
      const lim = Math.max(0, this.cityHalf - r);
      this.pos.x = Math.max(-lim, Math.min(lim, this.pos.x));
      this.pos.z = Math.max(-lim, Math.min(lim, this.pos.z));
    } else {
      const dxCenter = this.pos.x - this.center.x;
      const dzCenter = this.pos.z - this.center.z;
      const distCenter = Math.hypot(dxCenter, dzCenter);
      if (distCenter > this.maxRadius) {
        this.pos.x = this.center.x + (dxCenter / distCenter) * this.maxRadius;
        this.pos.z = this.center.z + (dzCenter / distCenter) * this.maxRadius;
      }
    }
    const h = this.tall;
    for (let pass = 0; pass < 3; pass++) {
      for (const c of this.colliders) {
        if (this.pos.x + r <= c.min.x || this.pos.x - r >= c.max.x || this.pos.z + r <= c.min.z || this.pos.z - r >= c.max.z) continue;
        if (this.pos.y >= c.max.y - 0.04 || this.pos.y + h <= c.min.y + 0.04) continue;

        if (this.fly && prevY >= c.max.y - 0.14 && this.vy <= 0) {
          this.pos.y = c.max.y;
          this.vy = 0;
          continue;
        }

        const cx = Math.max(c.min.x, Math.min(c.max.x, this.pos.x));
        const cz = Math.max(c.min.z, Math.min(c.max.z, this.pos.z));
        const dx = this.pos.x - cx;
        const dz = this.pos.z - cz;
        const d2 = dx * dx + dz * dz;
        if (d2 >= r * r) continue;

        if (d2 > 1e-8) {
          const d = Math.sqrt(d2);
          const push = r - d;
          this.pos.x += (dx / d) * push;
          this.pos.z += (dz / d) * push;
        } else {
          const left = this.pos.x - c.min.x;
          const right = c.max.x - this.pos.x;
          const front = this.pos.z - c.min.z;
          const back = c.max.z - this.pos.z;
          const m = Math.min(left, right, front, back);
          if (m === left) this.pos.x = c.min.x - r;
          else if (m === right) this.pos.x = c.max.x + r;
          else if (m === front) this.pos.z = c.min.z - r;
          else this.pos.z = c.max.z + r;
        }
      }
    }
  }

  private readInput() {
    const k = playInput.keys;
    let mx = (k.has("d") || k.has("arrowright") ? 1 : 0) - (k.has("a") || k.has("arrowleft") ? 1 : 0);
    let mz = (k.has("w") || k.has("arrowup") ? 1 : 0) - (k.has("s") || k.has("arrowdown") ? 1 : 0);
    mx += playInput.stickX + playInput.padX;
    mz += playInput.stickY + playInput.padY;
    const len = Math.hypot(mx, mz);
    if (len > 1) { mx /= len; mz /= len; }
    const run = k.has("shift") || len > 0.92;
    const jump = k.has(" ") || playInput.touchJump || playInput.padJump;
    const down = k.has("c") || k.has("control") || playInput.touchDown || playInput.padDown;
    return { mx, mz, run, jump, down };
  }

  frame(dt: number): boolean {
    if (this.disposed) return false;
    const t = Math.min(dt, 0.05);
    this.time += t;
    if (this.flyTakeoff > 0) this.flyTakeoff = Math.max(0, this.flyTakeoff - t);
    if (this.put > 0) this.put = Math.max(0, this.put - t);
    if (this.mounted) return this.riding(t);

    const { mx, mz, run, jump, down } = this.readInput();
    const fwdX = Math.sin(this.camYaw), fwdZ = Math.cos(this.camYaw);
    const rightX = -fwdZ, rightZ = fwdX;
    const dirX = fwdX * mz + rightX * mx;
    const dirZ = fwdZ * mz + rightZ * mx;
    const inputMag = Math.min(1, Math.hypot(mx, mz));

    const prevX = this.pos.x, prevY = this.pos.y, prevZ = this.pos.z;

    if (this.fly) {
      const topSpeed = (run ? 380 : 220) * LDU * this.grow;
      const targetVx = dirX * topSpeed;
      const targetVz = dirZ * topSpeed;
      const vSpeed = Math.max(4.5, 190 * LDU * this.grow);
      let targetVy = (jump ? 1 : 0) * vSpeed - (down ? 1 : 0) * vSpeed;
      if (this.flyTakeoff > 0 && targetVy <= 0) targetVy = this.vy;

      const accel = 1 - Math.exp(-9 * t);
      this.vel.x += (targetVx - this.vel.x) * accel;
      this.vel.z += (targetVz - this.vel.z) * accel;
      this.vel.y += (targetVy - this.vel.y) * (this.flyTakeoff > 0 ? accel * 0.4 : accel);

      // Substep motion to prevent tunnelling through thin walls
      const steps = Math.max(1, Math.ceil((this.vel.length() * t) / Math.max(0.2, this.radius * 0.5)));
      const sub = t / steps;
      for (let i = 0; i < steps; i++) {
        const yBefore = this.pos.y;
        this.pos.x += this.vel.x * sub;
        this.pos.y += this.vel.y * sub;
        this.pos.z += this.vel.z * sub;
        this.resolveCollision(yBefore);
      }

      if (this.pos.y <= this.ground + 0.02 && this.flyTakeoff <= 0 && (down || this.vel.y < -0.5)) {
        this.pos.y = this.ground;
        this.vel.y = 0;
        this.vy = 0;
        this.fly = false;
        this.onGround = true;
        this.landSquash = 0.16;
        this.cape.show(false);
        this.him.puff(0, 4, [71, 72, 15], 6, 0.35);
        play("tap");
        this.onFlyChange(false);
      }
    } else {
      const walkSpeed = (run ? 290 : 145) * LDU * this.grow;
      const targetVx = dirX * walkSpeed;
      const targetVz = dirZ * walkSpeed;
      const accel = 1 - Math.exp(-14 * t);
      this.vel.x += (targetVx - this.vel.x) * accel;
      this.vel.z += (targetVz - this.vel.z) * accel;

      const jumpPressed = jump && !this.jumpWas;
      this.jumpWas = jump;
      if (jumpPressed && this.onGround) {
        this.vy = Math.max(8, 360 * LDU * this.grow);
        this.onGround = false;
        play("boing");
      }

      const gravity = 980 * LDU * this.grow;
      this.vy -= gravity * t;
      this.vel.y = this.vy;

      const steps = Math.max(1, Math.ceil((Math.hypot(this.vel.x, this.vel.z) * t) / Math.max(0.2, this.radius * 0.5)));
      const sub = t / steps;
      for (let i = 0; i < steps; i++) {
        const yBefore = this.pos.y;
        this.pos.x += this.vel.x * sub;
        this.pos.y += this.vy * sub;
        this.pos.z += this.vel.z * sub;
        this.resolveCollision(yBefore);
      }

      if (this.pos.y <= this.ground + 0.005) {
        if (!this.onGround && this.vy < -2) {
          this.landSquash = 0.18;
          this.him.puff(0, 4, [71, 72, 15], 5, 0.35);
          play("drop");
        }
        this.pos.y = this.ground;
        this.vy = 0;
        this.onGround = true;
      } else {
        this.onGround = false;
      }
    }

    if (this.landSquash > 0) this.landSquash = Math.max(0, this.landSquash - t * 1.4);

    // The pose is new in every picture: on twos he looked choppy beside a view that glides
    const horizSpeed = Math.hypot(this.vel.x, this.vel.z);
    if (inputMag > 0.05 && horizSpeed > 0.2) {
      const targetYaw = Math.atan2(dirX, dirZ);
      const diff = Math.atan2(Math.sin(targetYaw - this.yaw), Math.cos(targetYaw - this.yaw));
      this.yaw += diff * (1 - Math.exp(-12 * t));
    }

    if (!this.fly && this.onGround && horizSpeed > 0.25) {
      if (this.walkPhase === 0) this.walkPhase = 0.85;
      this.walkPhase += (horizSpeed / (this.grow * LDU * 113)) * t * Math.PI * 2;       // two steps with his short stiff legs carry him this far
    } else if (!this.fly && this.onGround) {
      this.walkPhase = 0;
    }

    this.applyPose(t, horizSpeed, run);

    this.syncFigure(t);
    this.cape.step(t, new THREE.Vector3(this.pos.x - prevX, this.pos.y - prevY, this.pos.z - prevZ).divideScalar(Math.max(t, 1e-4)), this.ground, this.grow, this.time);

    const movedCam = this.updateCamera(t);
    const speed = Math.hypot(this.pos.x - prevX, this.pos.y - prevY, this.pos.z - prevZ) / Math.max(t, 1e-4);
    this.onMove({ ...this.pos }, speed);

    return this.fly || !this.onGround || horizSpeed > 0.05 || this.landSquash > 0 || movedCam || this.him.busy || this.him.settling || this.blink < 0;
  }

  private riding(t: number): boolean {
    const m = this.mounted!, at = m.at(), was = this.yaw;
    Object.assign(this.pos, { x: at.x, y: at.y - 24 * LDU * this.grow, z: at.z });
    this.yaw = m.yaw(); this.camYaw += Math.atan2(Math.sin(this.yaw - was), Math.cos(this.yaw - was));          // the view turns along with the wheel
    const i = this.readInput();
    Object.assign(this.him.pose, STAND, { legR: 1.5, legL: 1.5, armR: 1.15 + i.mx * 0.25, armL: 1.15 - i.mx * 0.25, lean: -i.mz * 0.06, headTurn: -i.mx * 0.35 });
    this.him.face = { mouth: Math.abs(i.mz) > 0.5 ? "grin" : "smile", eyes: Math.abs(i.mz) > 0.9 ? "wide" : "open", brow: 0.3, tilt: 0, look: [0, 0] };
    this.syncFigure(t); this.updateCamera(t); this.onMove({ ...this.pos }, 0);
    return true;
  }

  private applyPose(t: number, horizSpeed: number, run: boolean) {
    this.walkPose(t, horizSpeed, run);
    if (this.carrying) Object.assign(this.him.pose, { armR: 1.3, armL: 1.3 });
    else if (this.put > 0) Object.assign(this.him.pose, { armR: 1.9, armL: 1.9, lean: 0.2 });
  }

  private walkPose(t: number, horizSpeed: number, run: boolean) {
    const p = this.him.pose;
    if ((this.blink -= t) < 0) {
      this.him.face = { ...this.him.face, eyes: "blink" };
      if (this.blink < -BEAT * 1.5) this.blink = 1.6 + Math.random() * 2.8;
    } else if (this.fly) {
      const fast = horizSpeed > 180 * LDU * this.grow;
      this.him.face = { mouth: fast ? "grin" : "smile", eyes: fast ? "wide" : "open", brow: fast ? 0.8 : 0.2, tilt: 0.4, look: [0, 0] };
    } else {
      this.him.face = { mouth: horizSpeed > 1 ? "grin" : "smile", eyes: "open", brow: 0, tilt: 0, look: [0, 0] };
    }

    if (this.fly) {
      const fastSpeed = 240 * LDU * this.grow;
      const frac = Math.min(1, horizSpeed / Math.max(1, fastSpeed));
      p.lean = 0.08 + 1.28 * frac;
      p.legR = -1.32 * frac + (1 - frac) * 0.14;
      p.legL = -1.26 * frac - (1 - frac) * 0.14;
      p.armR = 0.35 + 2.55 * frac;
      p.armL = 0.35 - 0.55 * frac;
      p.handR = 0;
      p.handL = 0;
      p.roll = 0;
      p.headNod = -0.17 * frac;
      p.headTurn = 0;
      p.squash = 0;
      p.y = 10 * frac;
      return;
    }

    if (!this.onGround) {
      p.lean = 0.14;
      p.legR = 0.55;
      p.legL = -0.38;
      p.armR = 2.3;
      p.armL = -0.45;
      p.roll = 0;
      p.headNod = -0.1;
      p.squash = -0.05;
      p.y = 0;
      return;
    }

    if (horizSpeed > 0.35) {
      const s = Math.sin(this.walkPhase);
      const amp = run ? 0.9 : 0.78;
      p.legR = s * amp;
      p.legL = -s * amp;
      p.armR = -s * (amp * 0.85);
      p.armL = s * (amp * 0.85);
      p.roll = s * (run ? 0.09 : 0.06);
      p.lean = run ? 0.16 : 0.06;
      p.headNod = 0;
      p.squash = this.landSquash;
      p.y = Math.abs(s) * (run ? 4.5 : 3);
    } else {
      Object.assign(p, STAND, { squash: this.landSquash });
    }
  }

  private syncFigure(dt: number) {
    const f = this.him.floor;
    f.position.set(this.pos.x, this.pos.y, this.pos.z);
    f.rotation.set(0, this.yaw, 0);
    f.scale.setScalar(this.grow);
    f.visible = true;
    this.him.move(dt);
  }

  private updateCamera(dt: number): boolean {
    const focus = this.focusPoint();
    const k = this.reduced.matches ? 1 : 1 - Math.exp(-10 * dt);
    const prevEye = this.v.camera.position.clone();
    this.smoothFocus.lerp(focus, k);

    const horiz = Math.cos(this.camPitch) * this.camDist;
    const offset = new THREE.Vector3(-Math.sin(this.camYaw) * horiz, Math.sin(this.camPitch) * this.camDist, -Math.cos(this.camYaw) * horiz);
    const desiredEye = this.smoothFocus.clone().add(offset);
    const minY = this.ground + 0.45;
    if (desiredEye.y < minY) desiredEye.y = minY;

    // Pull closer when part of the build sits between Jeebes and the camera
    const toEye = desiredEye.clone().sub(this.smoothFocus);
    const fullDist = Math.max(0.1, toEye.length());
    const ray = new THREE.Ray(this.smoothFocus, toEye.clone().divideScalar(fullDist));
    const hit = new THREE.Vector3();
    let bestDist = fullDist;
    for (const c of this.colliders) {
      if (ray.intersectBox(c, hit)) {
        const d = hit.distanceTo(this.smoothFocus);
        if (d > 0.25 && d < bestDist) bestDist = d;
      }
    }
    const wantDist = bestDist < fullDist ? Math.max(3.6 * this.grow, bestDist - 0.5) : fullDist;
    const pullRate = wantDist < this.actualDist ? 18 : 7;
    this.actualDist = this.reduced.matches ? wantDist : this.actualDist + (wantDist - this.actualDist) * (1 - Math.exp(-pullRate * dt));

    const finalEye = this.smoothFocus.clone().addScaledVector(ray.direction, this.actualDist);
    if (finalEye.y < minY) finalEye.y = minY;

    this.v.camera.position.copy(finalEye);
    this.v.controls.target.copy(this.smoothFocus);
    this.v.camera.lookAt(this.smoothFocus);
    return prevEye.distanceToSquared(finalEye) > 1e-6;
  }

  close() {
    this.disposed = true;
    this.cape.close();
    if (this.dweller) {
      this.dweller.pause(false, { x: this.pos.x, z: this.pos.z }, this.yaw);
    } else if (this.ownFloor) {
      this.ownFloor.removeFromParent();
      this.him.close();
    }
    this.v.controls.enabled = this.prevCam.enabled;
    if (this.reduced.matches) {
      this.v.camera.position.copy(this.prevCam.pos);
      this.v.controls.target.copy(this.prevCam.target);
    } else {
      this.v.restoreCamera(this.prevCam.pos, this.prevCam.target);
    }
  }
}
