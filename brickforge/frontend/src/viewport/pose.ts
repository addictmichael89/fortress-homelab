// Where the joints carry the bricks at a moment of the clip. The same sum as backend/canvas/motion.py, in the view's frame.
import * as THREE from "three";
import type { Clip, Joint, Track } from "../lib/types";
import { flip, LDU } from "./parts";

export function angle(track: Track, t: number, seconds: number): number {
  const a = (360 * track.turns * t) / seconds, keys = [...track.keys].sort((x, y) => x.t - y.t);
  if (!keys.length) return a;
  if (t <= keys[0].t) return a + keys[0].deg;
  for (let k = 1; k < keys.length; k++) {
    const p = keys[k - 1], q = keys[k];
    if (t <= q.t) { const x = (t - p.t) / Math.max(q.t - p.t, 1e-6); return a + p.deg + (q.deg - p.deg) * x * x * (3 - 2 * x); }
  }
  return a + keys[keys.length - 1].deg;
}

export function pose(joints: Joint[], clip: Clip, t: number): Map<string, THREE.Matrix4> {
  const tracks = new Map(clip.tracks.map((k) => [k.joint, k])), by = new Map(joints.map((j) => [j.id, j])), done = new Map<string, THREE.Matrix4>();
  const total = (id: string): THREE.Matrix4 => {
    const have = done.get(id);
    if (have) return have;
    const j = by.get(id)!, track = tracks.get(id), m = new THREE.Matrix4();
    if (track) {
      const at = flip(j.at).multiplyScalar(LDU), turn = new THREE.Matrix4().makeRotationAxis(flip(j.axis), THREE.MathUtils.degToRad(angle(track, t, clip.seconds)));
      m.makeTranslation(at.x, at.y, at.z).multiply(turn).multiply(new THREE.Matrix4().makeTranslation(-at.x, -at.y, -at.z));
    }
    if (j.parent && by.has(j.parent)) m.premultiply(total(j.parent));
    done.set(id, m);
    return m;
  };
  const out = new Map<string, THREE.Matrix4>();
  for (const j of [...joints].sort((a, b) => b.bricks.length - a.bricks.length)) { const m = total(j.id); for (const b of j.bricks) out.set(b, m); }
  return out;
}

/** A clip that shows what the build can do: wheels roll, rotors spin, everything on a hinge opens and shuts in turn. */
export function showOff(joints: Joint[]): Clip {
  const swings = joints.filter((j) => j.kind === "hinge" && j.high - j.low >= 25).slice(0, 14), seconds = Math.min(14, 6 + swings.length * 0.6);
  const round = (n: number) => Math.round(n * 100) / 100, open = Math.min(1.4, seconds / 5), gap = swings.length > 1 ? (seconds - 1.2 - open * 2 - 0.9) / (swings.length - 1) : 0;
  const tracks: Track[] = joints.filter((j) => j.kind === "wheel" || j.kind === "rotor").map((j) => {
    const [x, y, z] = j.axis, big = Math.abs(x) > Math.abs(z) ? x : Math.abs(z) > Math.abs(y) ? z : y;       // wheels of one axle roll the same way
    return { joint: j.id, turns: Math.sign(big || 1) * Math.round(seconds * (j.kind === "rotor" ? 2 : 0.8)), keys: [] };
  });
  swings.forEach((j, k) => {
    const t = 0.6 + k * gap, far = Math.abs(j.high) >= Math.abs(j.low) ? Math.min(j.high, 100) : Math.max(j.low, -100);
    tracks.push({ joint: j.id, turns: 0, keys: [{ t: round(t), deg: 0 }, { t: round(t + open), deg: Math.round(far * 0.92) }, { t: round(t + open + 0.9), deg: Math.round(far * 0.92) }, { t: round(Math.min(seconds, t + open * 2 + 0.9)), deg: 0 }] });
  });
  return { seconds: round(seconds), orbit: 360, tracks };
}
