// Our own F on one stud of every brick, where the maker's name would stand. The same mark as in the opening.
import * as THREE from "three";
import type { Piece } from "./parts";

const LDU = 0.04, LETTER = 2, HIGH = 7.7 / 32;              // _grain 2 marks letters; the F is drawn 32 high
const F = [[21, 16], [45, 16], [45, 23.5], [29.5, 23.5], [29.5, 30], [42, 30], [42, 37.2], [29.5, 37.2], [29.5, 48], [21, 48]].map(([x, y]) => new THREE.Vector2((x - 33) * HIGH * LDU, (32 - y) * HIGH * LDU));

export function sign(pieces: Piece[]) {
  // The foremost stud of those that look up the highest.
  let best: { p: Piece; k: number; score: number } | null = null;
  for (const p of pieces) {
    const at = p.geometry.getAttribute("position"), n = p.geometry.getAttribute("normal"), g = p.geometry.getAttribute("_grain");
    for (let k = 0; k < at.count; k++) if (g.getX(k) > 1.5) { const score = (n.getY(k) > 0.9 ? 1000 : 0) + Math.round(at.getY(k) / LDU) * 100 + at.getZ(k) / LDU - (at.getX(k) / LDU) * 0.01; if (!best || score > best.score) best = { p, k, score }; }
  }
  if (!best) return;
  const geo = best.p.geometry, at = geo.getAttribute("position"), nor = geo.getAttribute("normal"), g = geo.getAttribute("_grain"), seed = new THREE.Vector3().fromBufferAttribute(at, best.k), v = new THREE.Vector3();
  // Its letters are what hangs together with that corner by small steps; the next stud is a big one away.
  const near: { k: number; v: THREE.Vector3 }[] = [];
  for (let k = 0; k < at.count; k++) if (g.getX(k) > 1.5 && v.fromBufferAttribute(at, k).distanceTo(seed) < 13 * LDU) near.push({ k, v: v.clone() });
  const mine = new Set<number>(), edge = [seed]; let rest = near;
  while (edge.length) { const e = edge.pop()!, far: typeof near = []; for (const x of rest) if (x.v.distanceTo(e) < 2.6 * LDU) { mine.add(x.k); if (x.v.distanceTo(e) > 0.2 * LDU) edge.push(x.v); } else far.push(x); rest = far; }
  const box = new THREE.Box3(), up = new THREE.Vector3();
  for (const k of mine) { box.expandByPoint(v.fromBufferAttribute(at, k)); up.add(v.fromBufferAttribute(nor, k)); }
  up.normalize(); const abs = [Math.abs(up.x), Math.abs(up.y), Math.abs(up.z)], main = abs.indexOf(Math.max(...abs));
  up.set(0, 0, 0).setComponent(main, Math.sign(new THREE.Vector3().fromBufferAttribute(nor, best.k).getComponent(main)) || 1);
  const head = main === 1 ? new THREE.Vector3(0, 0, -up.y) : new THREE.Vector3(0, 1, 0), right = new THREE.Vector3().crossVectors(head, up), mid = box.getCenter(new THREE.Vector3());
  const low = Math.min(box.min.dot(up), box.max.dot(up)); mid.addScaledVector(up, low - mid.dot(up) - 0.2 * LDU);
  const f = new THREE.ExtrudeGeometry(new THREE.Shape(F), { depth: 0.62 * LDU, bevelEnabled: true, bevelThickness: 0.1 * LDU, bevelSize: 0.1 * LDU, bevelSegments: 1 }).applyMatrix4(new THREE.Matrix4().makeBasis(right, head, up).setPosition(mid));
  const old = geo.index!.array, keep: number[] = [];
  for (let k = 0; k < old.length; k += 3) if (!(mine.has(old[k]) && mine.has(old[k + 1]) && mine.has(old[k + 2]))) keep.push(old[k], old[k + 1], old[k + 2]);
  const from = at.count, more = f.getAttribute("position").count;
  for (let k = 0; k < more; k++) keep.push(from + k);
  for (const [name, a] of Object.entries(geo.attributes)) {
    const size = a.itemSize, all = new Float32Array((from + more) * size); for (let k = 0; k < from; k++) for (let c = 0; c < size; c++) all[k * size + c] = a.getComponent(k, c);
    const add = f.getAttribute(name); for (let k = 0; k < more; k++) for (let c = 0; c < size; c++) all[(from + k) * size + c] = name === "_grain" ? LETTER : add ? add.getComponent(k, c) : 0;
    geo.setAttribute(name, new THREE.BufferAttribute(all, size));
  }
  geo.setIndex(keep); f.dispose();
}
