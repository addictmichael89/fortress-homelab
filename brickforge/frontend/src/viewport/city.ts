// 3D city renderer: green baseplate, joined road squares, instanced objects across all copies, and placement ghost.
import * as THREE from "three";
import { api } from "../lib/api";
import type { City, CityThing, Ghost, Item, Look, TurnDeg } from "../lib/types";
import { LDU, piece, prepare, toWorld } from "./parts";

export const STUD_CM = 20 * LDU; // 0.8 cm per stud
export const PLATE_CM = 8 * LDU; // 0.32 cm per plate
const UP = new THREE.Vector3(0, 1, 0);
const tmpM = new THREE.Matrix4();
const tmpV = new THREE.Vector3();
const tmpS = new THREE.Vector3(1, 1, 1);

export interface CityBrick {
  ldraw: string;
  color: number;
  pos: THREE.Vector3;
  quat: THREE.Quaternion;
  seed: number;
}

export interface LoadedCityItem {
  key: string;
  title: string;
  bricks: CityBrick[];
  /** Local bounding box with min.y = 0. */
  box: THREE.Box3;
  /** Local cluster boxes for Walker collisions and finer bounds. */
  clusters: THREE.Box3[];
}

const itemCache = new Map<string, Promise<LoadedCityItem>>();
const loadedItems = new Map<string, LoadedCityItem>();

export function itemKey(item: Item): string {
  return JSON.stringify([item.kind, item.set_num ?? "", item.id ?? ""]);
}

export function getCachedCityItem(item: Item): LoadedCityItem | undefined {
  return loadedItems.get(itemKey(item));
}

function rotateBox2D(box: THREE.Box3, turn: TurnDeg, tx: number, tz: number): THREE.Box3 {
  const minX = box.min.x, maxX = box.max.x, minZ = box.min.z, maxZ = box.max.z;
  let rx0 = minX, rx1 = maxX, rz0 = minZ, rz1 = maxZ;
  if (turn === 90) {
    rx0 = minZ; rx1 = maxZ; rz0 = -maxX; rz1 = -minX;
  } else if (turn === 180) {
    rx0 = -maxX; rx1 = -minX; rz0 = -maxZ; rz1 = -minZ;
  } else if (turn === 270) {
    rx0 = -maxZ; rx1 = -minZ; rz0 = minX; rz1 = maxX;
  }
  const ox = tx * STUD_CM, oz = tz * STUD_CM;
  return new THREE.Box3(
    new THREE.Vector3(rx0 + ox, box.min.y, rz0 + oz),
    new THREE.Vector3(rx1 + ox, box.max.y, rz1 + oz),
  );
}

export function thingWorldBoxes(loaded: LoadedCityItem, x: number, z: number, turn: TurnDeg): THREE.Box3[] {
  return loaded.clusters.map((c) => rotateBox2D(c, turn, x, z));
}

export function thingWorldBounds(loaded: LoadedCityItem, x: number, z: number, turn: TurnDeg): THREE.Box3 {
  return rotateBox2D(loaded.box, turn, x, z);
}

/** Checks if placing `item` at (x, z, turn) would go off the map or overlap any existing thing. */
export function cityOverlaps(
  item: Item,
  x: number,
  z: number,
  turn: TurnDeg,
  others: CityThing[],
  size: number,
  ignoreId?: string,
): boolean {
  const loaded = getCachedCityItem(item);
  if (!loaded) return true;
  const half = (size / 2) * STUD_CM;
  const myBounds = thingWorldBounds(loaded, x, z, turn);
  const eps = 0.05; // ~1.25 LDU tolerance so adjacent stud-to-stud placement is allowed
  if (myBounds.min.x < -half - eps || myBounds.max.x > half + eps || myBounds.min.z < -half - eps || myBounds.max.z > half + eps) {
    return true;
  }
  const myBoxes = thingWorldBoxes(loaded, x, z, turn);
  for (const o of others) {
    if (o.id === ignoreId) continue;
    const otherLoaded = getCachedCityItem(o.item);
    if (!otherLoaded) continue;
    const ob = thingWorldBounds(otherLoaded, o.x, o.z, o.turn);
    if (
      myBounds.max.x - eps <= ob.min.x || myBounds.min.x + eps >= ob.max.x ||
      myBounds.max.z - eps <= ob.min.z || myBounds.min.z + eps >= ob.max.z ||
      myBounds.max.y - eps <= ob.min.y || myBounds.min.y + eps >= ob.max.y
    ) {
      continue;
    }
    const otherBoxes = thingWorldBoxes(otherLoaded, o.x, o.z, o.turn);
    for (const a of myBoxes) {
      for (const b of otherBoxes) {
        if (
          a.max.x - eps > b.min.x && a.min.x + eps < b.max.x &&
          a.max.z - eps > b.min.z && a.min.z + eps < b.max.z &&
          a.max.y - eps > b.min.y && a.min.y + eps < b.max.y
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

async function loadItem(item: Item): Promise<LoadedCityItem> {
  const key = itemKey(item);
  const res = await api.objectShape([item]);
  const list: Ghost[] = res.bricks;
  await prepare([...new Set(list.map((b) => b.ldraw))]);

  const raw: CityBrick[] = [];
  const fullBox = new THREE.Box3();
  const one = new THREE.Box3();
  const brickBoxes: THREE.Box3[] = [];

  for (let idx = 0; idx < list.length; idx++) {
    const b = list[idx];
    const { pos, quat } = toWorld(b.m);
    const pieces = await piece(b.ldraw).catch(() => []);
    const pb = new THREE.Box3();
    tmpM.compose(pos, quat, tmpS);
    for (const p of pieces) {
      p.geometry.boundingBox ?? p.geometry.computeBoundingBox();
      pb.union(one.copy(p.geometry.boundingBox!).applyMatrix4(tmpM));
    }
    if (!pb.isEmpty()) {
      fullBox.union(pb);
      brickBoxes.push(pb);
    }
    raw.push({ ldraw: b.ldraw, color: b.color, pos, quat, seed: (idx * 2654435761) % 100000 });
  }

  // Stand every item cleanly on y = 0.
  const yShift = fullBox.isEmpty() ? 0 : -fullBox.min.y;
  if (Math.abs(yShift) > 1e-5) {
    for (const b of raw) b.pos.y += yShift;
    fullBox.translate(new THREE.Vector3(0, yShift, 0));
    for (const bb of brickBoxes) bb.translate(new THREE.Vector3(0, yShift, 0));
  }

  // Merge brick boxes into spatial clusters (~4x4 studs x 3 bricks) for fast accurate overlap & Walker colliders.
  const cellXZ = 4 * STUD_CM;
  const cellY = 3 * 24 * LDU;
  const clusterMap = new Map<string, THREE.Box3>();
  for (const bb of brickBoxes) {
    const mid = bb.getCenter(tmpV);
    const k = `${Math.floor(mid.x / cellXZ)},${Math.floor(mid.y / cellY)},${Math.floor(mid.z / cellXZ)}`;
    const cur = clusterMap.get(k);
    if (cur) cur.union(bb);
    else clusterMap.set(k, bb.clone());
  }
  const clusters = clusterMap.size ? [...clusterMap.values()] : [fullBox.clone()];

  const out: LoadedCityItem = { key, title: res.title, bricks: raw, box: fullBox, clusters };
  loadedItems.set(key, out);
  return out;
}

export function ensureCityItem(item: Item): Promise<LoadedCityItem> {
  const key = itemKey(item);
  let p = itemCache.get(key);
  if (!p) {
    p = loadItem(item).catch((e) => {
      itemCache.delete(key);
      throw e;
    });
    itemCache.set(key, p);
  }
  return p;
}

// ---------------------------------------------------------------- procedural LEGO ground & joined road textures
interface GroundTex {
  color: THREE.CanvasTexture;
  normal: THREE.CanvasTexture;
}
let cachedGroundTex: GroundTex | null = null;
const roadTextures = new Map<number, THREE.CanvasTexture>();

function groundTextures(): GroundTex {
  if (cachedGroundTex) return cachedGroundTex;
  const tiles = 16; // 16 x 16 studs per repeat
  const pxPerStud = 32;
  const S = tiles * pxPerStud; // 512

  const col = document.createElement("canvas");
  col.width = col.height = S;
  const cg = col.getContext("2d")!;
  cg.fillStyle = "#2b8a3e";
  cg.fillRect(0, 0, S, S);

  // Subtle 16x16 baseplate seam
  cg.strokeStyle = "rgba(0, 28, 8, 0.24)";
  cg.lineWidth = 2;
  cg.strokeRect(1, 1, S - 2, S - 2);

  // Heightmap for stud normal generation
  const hMap = new Float32Array(S * S);
  const studR = pxPerStud * 0.31;
  for (let r = 0; r < tiles; r++) {
    for (let c = 0; c < tiles; c++) {
      const cx = (c + 0.5) * pxPerStud;
      const cy = (r + 0.5) * pxPerStud;

      // Subtle color variation per stud
      cg.fillStyle = "rgba(255,255,255,0.07)";
      cg.beginPath();
      cg.arc(cx - 1.5, cy - 1.5, studR * 0.95, 0, Math.PI * 2);
      cg.fill();

      cg.strokeStyle = "rgba(0,0,0,0.16)";
      cg.lineWidth = 1.6;
      cg.beginPath();
      cg.arc(cx, cy, studR, 0, Math.PI * 2);
      cg.stroke();

      const x0 = Math.max(0, Math.floor(cx - studR - 3));
      const x1 = Math.min(S - 1, Math.ceil(cx + studR + 3));
      const y0 = Math.max(0, Math.floor(cy - studR - 3));
      const y1 = Math.min(S - 1, Math.ceil(cy + studR + 3));
      for (let py = y0; py <= y1; py++) {
        for (let px = x0; px <= x1; px++) {
          const d = Math.hypot(px - cx, py - cy);
          if (d < studR) {
            const bevel = Math.min(1, (studR - d) / 2.2);
            hMap[py * S + px] = bevel * 0.85;
          }
        }
      }
    }
  }

  const norm = document.createElement("canvas");
  norm.width = norm.height = S;
  const ng = norm.getContext("2d")!;
  const img = ng.createImageData(S, S);
  const strength = 2.2;
  for (let y = 0; y < S; y++) {
    const ym = (y - 1 + S) % S;
    const yp = (y + 1) % S;
    for (let x = 0; x < S; x++) {
      const xm = (x - 1 + S) % S;
      const xp = (x + 1) % S;
      const dx = (hMap[y * S + xp] - hMap[y * S + xm]) * strength;
      const dy = (hMap[yp * S + x] - hMap[ym * S + x]) * strength;
      const len = Math.hypot(dx, dy, 1);
      const k = (y * S + x) * 4;
      img.data[k] = Math.round(((-dx / len) * 0.5 + 0.5) * 255);
      img.data[k + 1] = Math.round(((dy / len) * 0.5 + 0.5) * 255);
      img.data[k + 2] = Math.round(((1 / len) * 0.5 + 0.5) * 255);
      img.data[k + 3] = 255;
    }
  }
  ng.putImageData(img, 0, 0);

  const colorTex = new THREE.CanvasTexture(col);
  colorTex.colorSpace = THREE.SRGBColorSpace;
  colorTex.wrapS = colorTex.wrapT = THREE.RepeatWrapping;
  colorTex.anisotropy = 8;

  const normalTex = new THREE.CanvasTexture(norm);
  normalTex.wrapS = normalTex.wrapT = THREE.RepeatWrapping;
  normalTex.anisotropy = 8;

  cachedGroundTex = { color: colorTex, normal: normalTex };
  return cachedGroundTex;
}

/** Mask bits: 1=N (-Z), 2=E (+X), 4=S (+Z), 8=W (-X). */
function roadTexture(mask: number): THREE.CanvasTexture {
  const cached = roadTextures.get(mask);
  if (cached) return cached;

  const S = 512;
  const margin = 64; // 4 studs shoulder on unconnected sides
  const roadW = S - margin * 2; // 384 px = 24 studs
  const edge = margin + 18;
  const mid = S / 2;

  const N = (mask & 1) !== 0;
  const E = (mask & 2) !== 0;
  const S_ = (mask & 4) !== 0;
  const W = (mask & 8) !== 0;

  const c = document.createElement("canvas");
  c.width = c.height = S;
  const g = c.getContext("2d")!;

  // Light grey LEGO sidewalk/curb base
  g.fillStyle = "#9aa0a6";
  g.fillRect(0, 0, S, S);

  // Subtle sidewalk tile seams
  g.strokeStyle = "rgba(0,0,0,0.12)";
  g.lineWidth = 3;
  g.strokeRect(1.5, 1.5, S - 3, S - 3);

  // Dark grey asphalt body + connected arms
  g.fillStyle = "#52575d";
  g.fillRect(margin, margin, roadW, roadW);
  if (N) g.fillRect(margin, 0, roadW, margin + 2);
  if (E) g.fillRect(S - margin - 2, margin, margin + 2, roadW);
  if (S_) g.fillRect(margin, S - margin - 2, roadW, margin + 2);
  if (W) g.fillRect(0, margin, margin + 2, roadW);

  // White edge lines
  g.strokeStyle = "#f5f5f0";
  g.lineWidth = 12;
  g.lineCap = "round";
  g.lineJoin = "round";

  const strokeLine = (x1: number, y1: number, x2: number, y2: number) => {
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();
  };
  const strokeCorner = (x1: number, y1: number, cx: number, cy: number, x2: number, y2: number) => {
    g.beginPath();
    g.moveTo(x1, y1);
    g.quadraticCurveTo(cx, cy, x2, y2);
    g.stroke();
  };

  if (!N) strokeLine(W ? 0 : edge, edge, E ? S : S - edge, edge);
  if (!S_) strokeLine(W ? 0 : edge, S - edge, E ? S : S - edge, S - edge);
  if (!W) strokeLine(edge, N ? 0 : edge, edge, S_ ? S : S - edge);
  if (!E) strokeLine(S - edge, N ? 0 : edge, S - edge, S_ ? S : S - edge);

  // Inner corner connectors where two adjacent roads meet
  if (N && E) strokeCorner(S - edge, 0, S - edge, edge, S, edge);
  if (E && S_) strokeCorner(S, S - edge, S - edge, S - edge, S - edge, S);
  if (S_ && W) strokeCorner(edge, S, edge, S - edge, 0, S - edge);
  if (W && N) strokeCorner(0, edge, edge, edge, edge, 0);

  // White dashed center stripes
  g.strokeStyle = "#f5f5f0";
  g.lineWidth = 11;
  g.lineCap = "butt";
  const count = (N ? 1 : 0) + (E ? 1 : 0) + (S_ ? 1 : 0) + (W ? 1 : 0);

  const dashed = (x1: number, y1: number, x2: number, y2: number, offset = 15) => {
    g.save();
    g.setLineDash([34, 30]);
    g.lineDashOffset = offset;
    g.beginPath();
    g.moveTo(x1, y1);
    g.lineTo(x2, y2);
    g.stroke();
    g.restore();
  };

  if (count === 2 && N && S_) {
    dashed(mid, 0, mid, S);
  } else if (count === 2 && E && W) {
    dashed(0, mid, S, mid);
  } else if (count === 2) {
    // Smooth 90-degree corner center stripe
    const [x1, y1] = N ? [mid, 0] : E ? [S, mid] : S_ ? [mid, S] : [0, mid];
    const [x2, y2] = W && !N ? [0, mid] : S_ && !E ? [mid, S] : E && !S_ ? [S, mid] : [mid, 0];
    // Pick the two distinct connected endpoints cleanly
    const pts: [number, number][] = [];
    if (N) pts.push([mid, 0]);
    if (E) pts.push([S, mid]);
    if (S_) pts.push([mid, S]);
    if (W) pts.push([0, mid]);
    g.save();
    g.setLineDash([32, 26]);
    g.lineDashOffset = 14;
    g.beginPath();
    g.moveTo(pts[0][0], pts[0][1]);
    g.quadraticCurveTo(mid, mid, pts[1][0], pts[1][1]);
    g.stroke();
    g.restore();
    void x1; void y1; void x2; void y2;
  } else if (count === 1) {
    if (N) dashed(mid, 0, mid, mid + 32);
    if (E) dashed(S, mid, mid - 32, mid);
    if (S_) dashed(mid, S, mid, mid - 32);
    if (W) dashed(0, mid, mid + 32, mid);
  } else if (count === 3) {
    // T-junction: straight through on the opposite pair + branch line
    if (N && S_) {
      dashed(mid, 0, mid, S);
      if (E) dashed(mid + 48, mid, S, mid);
      if (W) dashed(mid - 48, mid, 0, mid);
    } else {
      dashed(0, mid, S, mid);
      if (N) dashed(mid, mid - 48, mid, 0);
      if (S_) dashed(mid, mid + 48, mid, S);
    }
  } else if (count === 4) {
    // 4-way crossing: center dashed leads + crisp intersection stop/crosswalk bars
    dashed(mid, 0, mid, margin + 10);
    dashed(mid, S, mid, S - margin - 10);
    dashed(0, mid, margin + 10, mid);
    dashed(S, mid, S - margin - 10, mid);
  } else {
    // Isolated square: subtle parking/helipad square outline
    g.strokeStyle = "rgba(245, 245, 240, 0.55)";
    g.lineWidth = 8;
    g.strokeRect(edge + 28, edge + 28, S - 2 * (edge + 28), S - 2 * (edge + 28));
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.anisotropy = 8;
  roadTextures.set(mask, tex);
  return tex;
}

// ---------------------------------------------------------------- CityStage in the 3D Viewport
interface ThingMeta {
  id: string;
  worldBox: THREE.Box3;
  clusters: THREE.Box3[];
}

export class CityStage {
  readonly root = new THREE.Group();
  private groundGroup = new THREE.Group();
  private roadGroup = new THREE.Group();
  private bricksGroup = new THREE.Group();
  private ghostGroup = new THREE.Group();

  private thingsMeta: ThingMeta[] = [];
  private instGroups: {
    meshes: THREE.InstancedMesh[];
    thingIds: string[];
    state: THREE.InstancedBufferAttribute;
  }[] = [];
  private currentSize = 0;
  private syncTurn = 0;
  private ghostTurn = 0;
  private ghostKey = "";
  private ghostValid: boolean | null = null;
  private groundColorMat: THREE.MeshStandardMaterial | null = null;
  private groundSideMat: THREE.MeshStandardMaterial | null = null;
  private roadMats = new Map<number, THREE.MeshStandardMaterial>();
  private roadPlaneGeo = new THREE.PlaneGeometry(32 * STUD_CM, 32 * STUD_CM);

  constructor(
    private looks: Map<number, Look>,
    private getMaterial: (finish: string, slot: string) => THREE.MeshPhysicalMaterial,
    private onChanged: () => void,
  ) {
    this.roadPlaneGeo.rotateX(-Math.PI / 2);
    this.root.add(this.groundGroup, this.roadGroup, this.bricksGroup, this.ghostGroup);
  }

  private roadMaterial(mask: number): THREE.MeshStandardMaterial {
    let m = this.roadMats.get(mask);
    if (!m) {
      m = new THREE.MeshStandardMaterial({
        map: roadTexture(mask),
        roughness: 0.34,
        metalness: 0.02,
      });
      this.roadMats.set(mask, m);
    }
    return m;
  }

  private buildGround(size: number) {
    if (this.currentSize === size && this.groundGroup.children.length) return;
    this.currentSize = size;
    for (const c of [...this.groundGroup.children]) {
      this.groundGroup.remove(c);
      if (c instanceof THREE.Mesh) c.geometry.dispose();
    }

    const span = size * STUD_CM;
    const tex = groundTextures();
    tex.color.repeat.set(size / 16, size / 16);
    tex.normal.repeat.set(size / 16, size / 16);

    if (!this.groundColorMat) {
      this.groundColorMat = new THREE.MeshStandardMaterial({
        map: tex.color,
        normalMap: tex.normal,
        normalScale: new THREE.Vector2(0.75, 0.75),
        roughness: 0.35,
        metalness: 0.02,
      });
    }
    if (!this.groundSideMat) {
      this.groundSideMat = new THREE.MeshStandardMaterial({ color: 0x1d682d, roughness: 0.38 });
    }

    const topGeo = new THREE.PlaneGeometry(span, span);
    topGeo.rotateX(-Math.PI / 2);
    const top = new THREE.Mesh(topGeo, this.groundColorMat);
    top.position.y = 0;
    top.receiveShadow = true;
    top.raycast = () => {};

    const slabGeo = new THREE.BoxGeometry(span, PLATE_CM, span);
    const slab = new THREE.Mesh(slabGeo, this.groundSideMat);
    slab.position.y = -PLATE_CM / 2 - 0.002;
    slab.receiveShadow = true;
    slab.raycast = () => {};

    this.groundGroup.add(slab, top);
  }

  private buildRoads(city: City) {
    for (const c of [...this.roadGroup.children]) this.roadGroup.remove(c);
    if (!city.roads.length) return;

    const set = new Set(city.roads.map(([col, row]) => `${col},${row}`));
    const byMask = new Map<number, [number, number][]>();
    for (const [col, row] of city.roads) {
      const mask =
        (set.has(`${col},${row - 1}`) ? 1 : 0) |
        (set.has(`${col + 1},${row}`) ? 2 : 0) |
        (set.has(`${col},${row + 1}`) ? 4 : 0) |
        (set.has(`${col - 1},${row}`) ? 8 : 0);
      const list = byMask.get(mask) ?? [];
      list.push([col, row]);
      byMask.set(mask, list);
    }

    const half = (city.size / 2) * STUD_CM;
    const tile = 32 * STUD_CM;
    for (const [mask, list] of byMask) {
      const m = new THREE.InstancedMesh(this.roadPlaneGeo, this.roadMaterial(mask), list.length);
      m.receiveShadow = true;
      m.raycast = () => {};
      list.forEach(([col, row], idx) => {
        tmpM.makeTranslation(-half + col * tile + tile / 2, 0.006, -half + row * tile + tile / 2);
        m.setMatrixAt(idx, tmpM);
      });
      m.instanceMatrix.needsUpdate = true;
      this.roadGroup.add(m);
    }
  }

  async sync(city: City, picked: string | null, hoverId: string | null) {
    const turn = ++this.syncTurn;
    this.buildGround(city.size);
    this.buildRoads(city);

    // Load every distinct item once
    const unique = new Map<string, Item>();
    for (const t of city.things) {
      const k = itemKey(t.item);
      if (!unique.has(k)) unique.set(k, t.item);
    }
    const loaded = new Map<string, LoadedCityItem>();
    await Promise.all(
      [...unique.entries()].map(async ([k, item]) => {
        const l = await ensureCityItem(item).catch(() => null);
        if (l) loaded.set(k, l);
      }),
    );
    if (turn !== this.syncTurn) return;

    // Group every brick across all copies by (ldraw | finish)
    interface PlacedBrick {
      thingId: string;
      color: number;
      seed: number;
      matrix: THREE.Matrix4;
    }
    const buckets = new Map<string, PlacedBrick[]>();
    const meta: ThingMeta[] = [];

    for (const t of city.things) {
      const itemData = loaded.get(itemKey(t.item));
      if (!itemData) continue;
      const yaw = (t.turn * Math.PI) / 180;
      const thingQuat = new THREE.Quaternion().setFromAxisAngle(UP, yaw);
      const thingOffset = new THREE.Vector3(t.x * STUD_CM, 0, t.z * STUD_CM);

      meta.push({
        id: t.id,
        worldBox: thingWorldBounds(itemData, t.x, t.z, t.turn),
        clusters: thingWorldBoxes(itemData, t.x, t.z, t.turn),
      });

      for (const b of itemData.bricks) {
        const finish = this.looks.get(b.color)?.finish ?? "abs";
        const gk = `${b.ldraw}|${finish}`;
        const pos = b.pos.clone().applyQuaternion(thingQuat).add(thingOffset);
        const quat = thingQuat.clone().multiply(b.quat);
        const matrix = new THREE.Matrix4().compose(pos, quat, tmpS);
        const list = buckets.get(gk) ?? [];
        list.push({ thingId: t.id, color: b.color, seed: b.seed, matrix });
        buckets.set(gk, list);
      }
    }

    const nextGroups: typeof this.instGroups = [];
    for (const [gk, list] of buckets) {
      const [part, finish] = gk.split("|");
      const pieces = await piece(part).catch(() => []);
      if (turn !== this.syncTurn) {
        for (const ng of nextGroups) for (const m of ng.meshes) { m.geometry.dispose(); m.dispose(); }
        return;
      }
      const n = list.length;
      const tint = new THREE.InstancedBufferAttribute(new Float32Array(n * 3), 3);
      const seedAttr = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
      const state = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
      state.setUsage(THREE.DynamicDrawUsage);
      const thingIds: string[] = [];

      list.forEach((entry, idx) => {
        thingIds.push(entry.thingId);
        tint.setXYZ(idx, ...(this.looks.get(entry.color)?.linear ?? [0.5, 0.5, 0.5]));
        seedAttr.setX(idx, (entry.seed % 1000) / 10);
      });

      const meshes: THREE.InstancedMesh[] = [];
      for (const p of pieces) {
        const g = new THREE.BufferGeometry();
        for (const name of ["position", "normal", "_grain"]) g.setAttribute(name, p.geometry.getAttribute(name));
        g.setIndex(p.geometry.index);
        g.boundingSphere = p.geometry.boundingSphere;
        g.boundingBox = p.geometry.boundingBox;
        g.setAttribute("aTint", tint);
        g.setAttribute("aSeed", seedAttr);
        g.setAttribute("aState", state);

        const m = new THREE.InstancedMesh(g, this.getMaterial(finish, p.slot), n);
        if (meshes.length) m.instanceMatrix = meshes[0].instanceMatrix;
        else list.forEach((entry, idx) => m.setMatrixAt(idx, entry.matrix));
        m.instanceMatrix.needsUpdate = true;
        const clear = m.material instanceof THREE.MeshPhysicalMaterial && m.material.transmission > 0.5;
        m.castShadow = !clear;
        m.receiveShadow = true;
        m.frustumCulled = false;
        m.userData.cityGroupIdx = nextGroups.length;
        meshes.push(m);
      }
      nextGroups.push({ meshes, thingIds, state });
    }

    for (const old of this.instGroups) {
      for (const m of old.meshes) {
        this.bricksGroup.remove(m);
        m.geometry.dispose();
        m.dispose();
      }
    }
    this.instGroups = nextGroups;
    this.thingsMeta = meta;
    for (const g of nextGroups) this.bricksGroup.add(...g.meshes);
    this.highlight(picked, hoverId);
    this.onChanged();
  }

  highlight(picked: string | null, hoverId: string | null) {
    for (const g of this.instGroups) {
      for (let i = 0; i < g.thingIds.length; i++) {
        const id = g.thingIds[i];
        g.state.setXYZW(i, id === picked ? 1 : 0, id === hoverId ? 1 : 0, 0, 0);
      }
      g.state.needsUpdate = true;
    }
    this.onChanged();
  }

  async setGhost(item: Item | null, x: number, z: number, turn: TurnDeg, valid: boolean) {
    if (!item) {
      this.ghostTurn++;
      this.clearGhost();
      return;
    }
    const key = itemKey(item);
    if (key !== this.ghostKey) {
      const myTurn = ++this.ghostTurn;
      this.clearGhost();
      const loaded = await ensureCityItem(item).catch(() => null);
      if (!loaded || myTurn !== this.ghostTurn) return;
      this.ghostKey = key;
      this.ghostValid = null;

      const byKind = new Map<string, CityBrick[]>();
      for (const b of loaded.bricks) {
        const k = `${b.ldraw}|${b.color}`;
        const list = byKind.get(k) ?? [];
        list.push(b);
        byKind.set(k, list);
      }
      for (const same of byKind.values()) {
        const baseColor = new THREE.Color().setRGB(...(this.looks.get(same[0].color)?.linear ?? [0.5, 0.5, 0.5]));
        const mat = new THREE.MeshPhysicalMaterial({
          color: baseColor,
          roughness: 0.25,
          transparent: true,
          opacity: 0.76,
          emissive: 0x0bbf7a,
          emissiveIntensity: 0.16,
        });
        mat.userData.baseColor = baseColor.clone();
        for (const p of await piece(same[0].ldraw).catch(() => [])) {
          if (myTurn !== this.ghostTurn) { mat.dispose(); return; }
          const m = new THREE.InstancedMesh(p.geometry, mat, same.length);
          same.forEach((b, idx) => {
            tmpM.compose(b.pos, b.quat, tmpS);
            m.setMatrixAt(idx, tmpM);
          });
          m.instanceMatrix.needsUpdate = true;
          m.frustumCulled = false;
          m.raycast = () => {};
          this.ghostGroup.add(m);
        }
      }
    }

    this.ghostGroup.visible = true;
    this.ghostGroup.position.set(x * STUD_CM, 0, z * STUD_CM);
    this.ghostGroup.rotation.set(0, (turn * Math.PI) / 180, 0);

    if (this.ghostValid !== valid) {
      this.ghostValid = valid;
      for (const o of this.ghostGroup.children) {
        if (o instanceof THREE.Mesh && o.material instanceof THREE.MeshPhysicalMaterial) {
          if (valid) {
            o.material.color.copy(o.material.userData.baseColor as THREE.Color);
            o.material.emissive.setHex(0x0bbf7a);
            o.material.emissiveIntensity = 0.16;
            o.material.opacity = 0.76;
          } else {
            o.material.color.setHex(0xff3030);
            o.material.emissive.setHex(0xff0000);
            o.material.emissiveIntensity = 0.55;
            o.material.opacity = 0.72;
          }
        }
      }
    }
    this.onChanged();
  }

  private clearGhost() {
    this.ghostKey = "";
    this.ghostValid = null;
    this.ghostGroup.visible = false;
    for (const o of [...this.ghostGroup.children]) {
      this.ghostGroup.remove(o);
      if (o instanceof THREE.InstancedMesh) o.dispose();
      if (o instanceof THREE.Mesh) (o.material as THREE.Material).dispose();
    }
    this.onChanged();
  }

  hitThing(ray: THREE.Ray): string | null {
    const raycaster = new THREE.Raycaster(ray.origin, ray.direction);
    const hits = raycaster.intersectObjects(this.bricksGroup.children, false);
    for (const h of hits) {
      const idx = h.object.userData.cityGroupIdx as number | undefined;
      if (idx === undefined || h.instanceId === undefined) continue;
      const id = this.instGroups[idx]?.thingIds[h.instanceId];
      if (id) return id;
    }
    return null;
  }

  hitGround(ray: THREE.Ray): { x: number; z: number } | null {
    const p = ray.intersectPlane(new THREE.Plane(UP, 0), new THREE.Vector3());
    if (!p || !this.currentSize) return null;
    const half = (this.currentSize / 2) * STUD_CM;
    if (p.x < -half || p.x > half || p.z < -half || p.z > half) return null;
    return { x: Math.round(p.x / STUD_CM), z: Math.round(p.z / STUD_CM) };
  }

  hitSquare(ray: THREE.Ray): [number, number] | null {
    const p = ray.intersectPlane(new THREE.Plane(UP, 0), new THREE.Vector3());
    if (!p || !this.currentSize) return null;
    const half = (this.currentSize / 2) * STUD_CM;
    if (p.x < -half || p.x > half || p.z < -half || p.z > half) return null;
    const tile = 32 * STUD_CM;
    const limit = Math.ceil(this.currentSize / 32);
    const col = Math.min(limit - 1, Math.max(0, Math.floor((p.x + half) / tile)));
    const row = Math.min(limit - 1, Math.max(0, Math.floor((p.z + half) / tile)));
    return [col, row];
  }

  bounds(size = this.currentSize || 256): THREE.Box3 {
    const half = (size / 2) * STUD_CM;
    const b = new THREE.Box3(new THREE.Vector3(-half, -PLATE_CM, -half), new THREE.Vector3(half, 4, half));
    for (const m of this.thingsMeta) b.union(m.worldBox);
    return b;
  }

  colliders(): THREE.Box3[] {
    return this.thingsMeta.flatMap((m) => m.clusters);
  }

  thingBoxes(): { id: string; box: THREE.Box3 }[] {
    return this.thingsMeta.map((m) => ({ id: m.id, box: m.worldBox }));
  }

  dispose() {
    this.syncTurn++;
    this.ghostTurn++;
    this.clearGhost();
    for (const g of this.instGroups) {
      for (const m of g.meshes) {
        m.geometry.dispose();
        m.dispose();
      }
    }
    this.instGroups = [];
    for (const c of [...this.groundGroup.children]) {
      this.groundGroup.remove(c);
      if (c instanceof THREE.Mesh) c.geometry.dispose();
    }
    this.roadPlaneGeo.dispose();
    this.groundColorMat?.dispose();
    this.groundSideMat?.dispose();
    for (const m of this.roadMats.values()) m.dispose();
    this.roadMats.clear();
  }
}
