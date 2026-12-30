// How big the biggest single thing on the table is. Between ten cars Jeebes stays as big as he is beside one.
import * as THREE from "three";
import { sizes } from "../viewport/parts";
import type { Viewport } from "../viewport/Viewport";

const STUD = 0.8, ONE = new THREE.Vector3(1, 1, 1);
export function biggest(v: Viewport): number {
  const up: number[] = [], boxes: THREE.Box3[] = [], cells = new Map<string, number>(), m = new THREE.Matrix4();
  const root = (k: number): number => { while (up[k] !== k) { up[k] = up[up[k]]; k = up[k]; } return k; };
  for (const b of v.bodies.values()) {
    const own = sizes.get(b.b.ldraw); if (!own || b.leaving) continue;
    const box = own.clone().applyMatrix4(m.compose(b.at, b.quatGoal, ONE)), k = up.length; up.push(k); boxes.push(box);
    // Things that were set down beside each other have at least a stud of table between them.
    for (let x = Math.floor(box.min.x / STUD + 0.05); x < Math.ceil(box.max.x / STUD - 0.05); x++) for (let z = Math.floor(box.min.z / STUD + 0.05); z < Math.ceil(box.max.z / STUD - 0.05); z++) { const c = `${x},${z}`, had = cells.get(c); if (had === undefined) cells.set(c, k); else up[root(k)] = root(had); }
  }
  const whole = new Map<number, THREE.Box3>(); boxes.forEach((b, k) => { const r = root(k); whole.set(r, (whole.get(r) ?? new THREE.Box3()).union(b)); });
  return Math.max(0, ...[...whole.values()].map((b) => b.min.distanceTo(b.max)));
}
