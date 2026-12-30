// The bigger toys he plays with, out of real parts: a racer, and water that breaks over his head.
import * as THREE from "three";
import { LDU, loose } from "../viewport/parts";
import { mesh, part } from "./figure";

export interface Racer { body: THREE.Group; wheels: THREE.Object3D[]; front: THREE.Object3D[] }
/** A LEGO car that points along +x. He sits in it, or steers a small one from afar. */
export async function racer(paint: number): Promise<Racer> {
  const body = new THREE.Group(), wheels: THREE.Object3D[] = [], front: THREE.Object3D[] = [];
  const add = async (id: string, color: number, x: number, y: number, z: number, turn = 0) => { const o = await part(id, color); o.position.set(x * LDU, y * LDU, z * LDU); o.rotation.y = turn; body.add(o); };
  await add("3035", 0, 0, 22, 0); await add("3001", paint, 60, 46, 0, Math.PI / 2); await add("3001", paint, -70, 46, 0, Math.PI / 2); await add("3010", paint, 0, 46, 34); await add("3010", paint, 0, 46, -34); await add("3829c01", 0, 34, 46, 0, -Math.PI / 2);
  for (const z of [-24, 24]) { await add("3005", 46, 70, 70, z); await add("3005", 36, -70, 70, z); }
  for (const x of [-52, 52]) for (const z of [-1, 1]) {
    const w = new THREE.Group(), steer = new THREE.Group();
    for (const [id, c] of [["6014b", 15], ["6015", 0]] as const) { const g = await part(id, c), b = new THREE.Box3().setFromObject(g), s = b.getSize(new THREE.Vector3()), q = new THREE.Group(); g.position.sub(b.getCenter(new THREE.Vector3())); q.add(g); if (s.y < s.z * 0.9 && s.y < s.x * 0.9) q.rotation.x = Math.PI / 2; else if (s.x < s.y * 0.9) q.rotation.y = Math.PI / 2; w.add(q); }
    steer.position.set(x * LDU, 17 * LDU, z * 52 * LDU); steer.add(w); body.add(steer); wheels.push(w); if (x > 0) front.push(steer);
  }
  return { body, wheels, front };
}

/** Many loose round studs that move as one thing, drawn in a few strokes however many there are. */
export async function swarm(colors: number[], n: number) {
  const { list } = await loose("6141"), group = new THREE.Group(), each = Math.ceil(n / colors.length), at = new THREE.Matrix4();
  const heaps = colors.map((c) => { const one = mesh(list, c), all = one.children.map((o) => { const m = o as THREE.InstancedMesh, g = m.geometry, i = new THREE.InstancedMesh(g, m.material, each); g.setAttribute("aTint", new THREE.InstancedBufferAttribute(new Float32Array(each * 3).fill(1), 3)); g.setAttribute("aSeed", new THREE.InstancedBufferAttribute(new Float32Array(each).map(() => Math.random() * 50), 1)); g.setAttribute("aState", new THREE.InstancedBufferAttribute(new Float32Array(each * 4), 4)); i.instanceMatrix.setUsage(THREE.DynamicDrawUsage); i.frustumCulled = false; i.castShadow = m.castShadow; i.receiveShadow = m.receiveShadow; group.add(i); return { i, own: m.matrix.clone() }; }); return all; });
  return {
    group, n: each * colors.length,
    set(k: number, m: THREE.Matrix4) { for (const h of heaps[k % colors.length]) h.i.setMatrixAt(Math.floor(k / colors.length), at.copy(m).multiply(h.own)); },
    done() { for (const h of heaps) for (const { i } of h) i.instanceMatrix.needsUpdate = true; },
  };
}

/** A breaking wave of studs that runs along +x beside whoever rides it. `run` is told the time and how far it has risen. */
export async function breaker() {
  const row = 13, long = 22, s = await swarm([322, 1, 41, 15], row * long + 30), m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), e = new THREE.Euler(), one = new THREE.Vector3(1, 1, 1);
  return {
    group: s.group,
    run(t: number, up: number) {
      for (let k = 0; k < s.n; k++) {
        if (k < row * long) {
          // Across: up the wall and over in a curl. Along: highest just behind him, flat at the far end.
          const a = Math.floor(k / row), b = (k % row) / (row - 1), flow = (a + ((t * 3.2) % 1)) / long, x = 130 - flow * 290, high = up * Math.exp(-(((x + 35) / 85) ** 2)) * (1 + 0.08 * Math.sin(t * 2.3)), curl = b * 3.7, r = 58 * high;
          p.set(x, Math.max(1.5, 3 + r * (1 - Math.cos(curl)) + 2.5 * Math.sin(x * 0.07 + t * 6 + b * 3)), -62 + b * 26 * (1 - high) + Math.sin(curl) * r * 0.9 + (b > 0.75 ? (b - 0.75) * 70 * high : 0)); e.set(curl, t + k, 0);
        } else { const j = k - row * long, w = (t * 1.7 + j * 0.37) % 1; p.set(-25 - w * 95 + 9 * Math.sin(j * 5), 6 + 90 * w * (1 - w) * up * (0.5 + (j % 5) / 5), (j % 2 ? 1 : -1) * (10 + w * 34)); e.set(t * 6 + j, t * 4, 0); }
        s.set(k, m.compose(p.multiplyScalar(LDU), q.setFromEuler(e), one));
      }
      s.done();
    },
  };
}
