import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { api, type Shape } from "../lib/api";
import { file } from "../lib/where";
import { sign } from "./mark";

export const LDU = 0.04;                                   // one LDraw unit in the live view's centimetres
export interface Piece { slot: string; geometry: THREE.BufferGeometry }

const loader = new GLTFLoader();
const pieces = new Map<string, Promise<Piece[]>>();
/** How big a part is, once its shape is here. */
export const sizes = new Map<string, THREE.Box3>();
const shapes = new Map<string, Promise<Shape>>();

async function load(part: string): Promise<Piece[]> {
  const gltf = await loader.loadAsync(file(`/api/assets/part/${part}.glb`));
  const out: Piece[] = [];
  gltf.scene.updateMatrixWorld(true);
  gltf.scene.traverse((o) => {
    if (!(o instanceof THREE.Mesh)) return;
    const g = (o.geometry as THREE.BufferGeometry).clone().applyMatrix4(o.matrixWorld).scale(100, 100, 100);
    if (!g.getAttribute("_grain")) g.setAttribute("_grain", new THREE.BufferAttribute(new Float32Array(g.getAttribute("position").count), 1));
    out.push({ slot: ((o.material as THREE.Material).name || "main").replace(/\.\d+$/, ""), geometry: g });
  });
  sign(out);
  for (const p of out) p.geometry.computeBoundingSphere();
  return out;
}

export function piece(part: string): Promise<Piece[]> {
  let p = pieces.get(part);
  if (!p) {
    p = load(part);
    p.catch(() => pieces.delete(part));
    void p.then((all) => { const b = new THREE.Box3(); for (const x of all) { x.geometry.computeBoundingBox(); b.union(x.geometry.boundingBox!); } if (!b.isEmpty()) sizes.set(part, b); }).catch(() => {});
    pieces.set(part, p);
  }
  return p;
}

/** A part for something that will be thrown away: taken from what is loaded, or loaded without being kept. `own` tells which. */
export async function loose(part: string): Promise<{ list: Piece[]; own: boolean }> {
  const there = pieces.get(part);
  return there ? { list: await there, own: false } : { list: await load(part), own: true };
}

export function shape(part: string): Promise<Shape> {
  let p = shapes.get(part);
  if (!p) {
    p = api.shape(part);
    p.catch(() => shapes.delete(part));
    shapes.set(part, p);
  }
  return p;
}

/** Bakes what is missing in one go, then loads everything a few at a time. */
export async function prepare(parts: string[], progress?: (done: number, all: number) => void) {
  const todo = parts.filter((p) => !pieces.has(p));
  if (!todo.length) return;
  progress?.(0, todo.length);
  for (let k = 0; k < todo.length; k += 40) {
    await api.bake(todo.slice(k, k + 40));
    let next = k;
    const end = Math.min(k + 40, todo.length);
    await Promise.all(Array.from({ length: 8 }, async () => {
      while (next < end) await piece(todo[next++]).catch(() => null);
    }));
    progress?.(end, todo.length);
  }
}

// LDraw is y down; the view is y up.
export function toWorld(m: number[]): { pos: THREE.Vector3; quat: THREE.Quaternion } {
  const [x, y, z, a, b, c, d, e, f, g, h, i] = m;
  const r = new THREE.Matrix4().set(a, -b, -c, 0, -d, e, f, 0, -g, h, i, 0, 0, 0, 0, 1);
  return { pos: new THREE.Vector3(x * LDU, -y * LDU, -z * LDU), quat: new THREE.Quaternion().setFromRotationMatrix(r).normalize() };
}

const clean = (v: number) => { const near = Math.round(v * 1e4) / 1e4; return Math.abs(near - Math.round(near)) < 1e-3 ? Math.round(near) + 0 : near; };

export function toLdraw(pos: THREE.Vector3, quat: THREE.Quaternion): { pos: number[]; rot: number[] } {
  const e = new THREE.Matrix4().makeRotationFromQuaternion(quat).elements;           // column-major
  const w = [[e[0], e[4], e[8]], [e[1], e[5], e[9]], [e[2], e[6], e[10]]];
  const s = [1, -1, -1];
  return { pos: [clean(pos.x / LDU), clean(-pos.y / LDU), clean(-pos.z / LDU)], rot: w.flatMap((row, r) => row.map((v, c) => clean(v * s[r] * s[c]))) };
}

export const flip = (v: number[]) => new THREE.Vector3(v[0], -v[1], -v[2]);
