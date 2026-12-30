/** The photo studio for menus and lists: every build, model and brick shot in 3D with the same light. The first device that needs a picture takes it, the server keeps it for everyone, and each device keeps its own copy. */
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { piece, prepare, toWorld } from "../viewport/parts";
import { useStudio } from "./store";
import { TRAVEL } from "./where";
import type { Ghost } from "./types";

const VERSION = 3, IDLE = 25_000;                           // a new version takes every picture again
const have = new Map<string, Promise<string>>();

let shelf: Promise<IDBDatabase | null> | null = null;
const album = () => (shelf ??= new Promise((yes) => {
  const r = indexedDB.open("brickforge-pictures", VERSION);
  r.onupgradeneeded = () => { for (const n of [...r.result.objectStoreNames]) r.result.deleteObjectStore(n); r.result.createObjectStore("shots"); };
  r.onsuccess = () => yes(r.result);
  r.onerror = () => yes(null);
}));
const kept = async (key: string) => { const d = await album(); return d && new Promise<Blob | null>((yes) => { const r = d.transaction("shots").objectStore("shots").get(key); r.onsuccess = () => yes(r.result ?? null); r.onerror = () => yes(null); }); };
export const place = (key: string) => `/api/pictures/${VERSION}_${key.replace(/[^\w.-]+/g, "_")}.webp`;
const shared = async (key: string) => { if (TRAVEL && !/^(kit|build)\//.test(key)) return null; const r = await fetch((TRAVEL ? "/home" : "") + place(key), { priority: "high" }).catch(() => null); return r?.status === 200 && r.headers.get("content-type")?.startsWith("image/") ? r.blob() : null; };
const share = (key: string, body: Blob) => { if (!TRAVEL) void fetch(place(key), { method: "PUT", body }).catch(() => {}); };
const keep = async (key: string, shot: Blob) => { const d = await album(); if (d) d.transaction("shots", "readwrite").objectStore("shots").put(shot, key); };

class Booth {
  private gl = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: "low-power" });
  private scene = new THREE.Scene();
  private camera = new THREE.PerspectiveCamera(24, 1, 0.1, 4000);
  private key = new THREE.DirectionalLight("#fff6ea", 2.6);
  private floor = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShadowMaterial({ opacity: 0.32 }));
  private paints = new Map<string, THREE.Material>();
  constructor() {
    const gen = new THREE.PMREMGenerator(this.gl);
    this.scene.environment = gen.fromScene(new RoomEnvironment(), 0.03).texture;
    this.scene.environmentIntensity = 0.62;
    gen.dispose();
    this.gl.toneMapping = THREE.NeutralToneMapping;
    this.gl.toneMappingExposure = 1.05;
    this.gl.shadowMap.enabled = true;
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(1024, 1024);
    this.key.shadow.radius = 5;
    this.key.shadow.normalBias = 0.03;
    this.floor.rotation.x = -Math.PI / 2;
    this.floor.receiveShadow = true;
    const cool = new THREE.DirectionalLight("#a9ccff", 0.8);
    cool.position.set(-3, 1.2, -2);
    this.scene.add(this.key, this.key.target, this.floor, cool);
  }
  private paint(color: number, slot: string) {
    const key = slot === "main" ? `${color}` : slot;
    let m = this.paints.get(key);
    if (!m) {
      const look = slot === "main" ? useStudio.getState().looks.get(color) : [...useStudio.getState().looks.values()].find((l) => l.ldraw === +slot.slice(1));
      const metal = look && ["chrome", "metal", "pearl"].includes(look.finish);
      m = new THREE.MeshPhysicalMaterial({ color: look ? new THREE.Color().setRGB(...look.linear) : "#888", roughness: look?.finish === "rubber" ? 0.8 : metal ? 0.3 : 0.2, metalness: metal ? 0.6 : 0, clearcoat: look?.finish === "rubber" ? 0 : 0.4, clearcoatRoughness: 0.12, ...(look?.trans ? { transparent: true, opacity: 0.62 } : {}) });
      this.paints.set(key, m);
    }
    return m;
  }
  async shoot(bricks: Ghost[], w: number, h: number): Promise<Blob> {
    await prepare([...new Set(bricks.map((b) => b.ldraw))]);
    const group = new THREE.Group(), lots = new Map<string, Ghost[]>(), box = new THREE.Box3(), one = new THREE.Vector3(1, 1, 1), m4 = new THREE.Matrix4();
    for (const b of bricks) { const k = `${b.ldraw}/${b.color}`; const l = lots.get(k); if (l) l.push(b); else lots.set(k, [b]); }
    for (const list of lots.values()) for (const p of await piece(list[0].ldraw).catch(() => [])) {
      const mesh = new THREE.InstancedMesh(p.geometry, this.paint(list[0].color, p.slot), list.length);
      p.geometry.boundingBox ?? p.geometry.computeBoundingBox();
      list.forEach((b, k) => { const { pos, quat } = toWorld(b.m); mesh.setMatrixAt(k, m4.compose(pos, quat, one)); box.union(p.geometry.boundingBox!.clone().applyMatrix4(m4)); });
      mesh.castShadow = mesh.receiveShadow = true;
      group.add(mesh);
    }
    if (box.isEmpty()) throw new Error("nothing to show");
    const mid = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3()), r = size.length() / 2;
    // Long things are seen a little more from the side they are long on, flat ones more from above.
    const turn = size.z > size.x * 1.3 ? 0.95 : 0.6, way = new THREE.Vector3(Math.sin(turn), size.y < Math.min(size.x, size.z) * 0.35 ? 0.85 : 0.5, Math.cos(turn)).normalize();
    this.camera.aspect = w / h;
    this.camera.position.copy(mid).addScaledVector(way, r * 8);
    this.camera.lookAt(mid);
    this.camera.updateMatrixWorld();
    // As near as every corner allows, then moved so that the picture is centred on what is seen.
    const up = Math.tan(THREE.MathUtils.degToRad(this.camera.fov / 2)), side = up * this.camera.aspect, turnBack = this.camera.quaternion.clone().invert(), corners = Array.from({ length: 8 }, (_, k) => new THREE.Vector3(k & 1 ? box.max.x : box.min.x, k & 2 ? box.max.y : box.min.y, k & 4 ? box.max.z : box.min.z).sub(mid).applyQuaternion(turnBack));
    const cx = (Math.min(...corners.map((c) => c.x)) + Math.max(...corners.map((c) => c.x))) / 2, cy = (Math.min(...corners.map((c) => c.y)) + Math.max(...corners.map((c) => c.y))) / 2;
    const far = Math.max(...corners.map((c) => Math.max(Math.abs(c.x - cx) / side, Math.abs(c.y - cy) / up) + c.z)) * 1.07;
    this.camera.position.copy(mid).add(new THREE.Vector3(cx, cy, far).applyQuaternion(this.camera.quaternion));
    this.camera.near = Math.max(0.01, far - r * 3); this.camera.far = far + r * 12;
    this.camera.updateProjectionMatrix();
    this.key.position.copy(mid).add(new THREE.Vector3(-0.5, 1.5, 0.9).multiplyScalar(r * 2.4));
    this.key.target.position.copy(mid);
    Object.assign(this.key.shadow.camera, { left: -r * 1.4, right: r * 1.4, top: r * 1.4, bottom: -r * 1.4, near: r * 0.1, far: r * 8 });
    this.key.shadow.camera.updateProjectionMatrix();
    this.floor.position.set(mid.x, box.min.y - r * 0.002, mid.z);
    this.floor.scale.setScalar(r * 12);
    this.scene.add(group);
    this.gl.setPixelRatio(1);
    this.gl.setSize(w, h, false);
    this.gl.render(this.scene, this.camera);
    this.scene.remove(group);
    for (const m of group.children) (m as THREE.InstancedMesh).dispose();
    return new Promise((yes, no) => this.gl.domElement.toBlob((b) => (b ? yes(b) : no(new Error("no picture"))), "image/webp", 0.9));
  }
  close() { for (const m of this.paints.values()) m.dispose(); this.scene.environment?.dispose(); this.gl.dispose(); this.gl.forceContextLoss(); }
}
let booth: Booth | null = null, closing = 0, line: Promise<unknown> = Promise.resolve();

/** The address of a picture: from this visit, from the device, or shot now. One at a time, so that building stays smooth. */
export function picture(key: string, make: () => Ghost[] | Promise<Ghost[]>, w: number, h: number): Promise<string> {
  let p = have.get(key);
  if (!p) {
    p = kept(key).then(async (old) => {
      if (old) return URL.createObjectURL(old);
      const there = await shared(key);
      if (there) { void keep(key, there); return URL.createObjectURL(there); }
      const what = await make();
      return (line = line.catch(() => {}).then(async () => {
        clearTimeout(closing);
        const shot = await (booth ??= new Booth()).shoot(what, w, h);
        closing = window.setTimeout(() => { booth?.close(); booth = null; }, IDLE);
        void keep(key, shot);
        share(key, shot);
        await new Promise((r) => setTimeout(r, 8));
        return URL.createObjectURL(shot);
      })) as Promise<string>;
    });
    p.catch(() => have.delete(key));
    have.set(key, p);
  }
  return p;
}
