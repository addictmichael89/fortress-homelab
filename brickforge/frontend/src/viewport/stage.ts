// The three sets a build stands on: their light, their table and their backdrop.
import * as THREE from "three";
import { HDRLoader } from "three/examples/jsm/loaders/HDRLoader.js";
import type { StageName } from "../lib/types";
import { file } from "../lib/where";

interface Setup { env: number; key: number; keyColor: number; fill: number; back: number; table: "slate" | "oak" | "grid"; exposure: number; lamp: [number, number] }
const SETUPS: Record<StageName, Setup> = {
  dark_tech: { env: 0.5, key: 6.4, keyColor: 0xfff4e8, fill: 1.1, back: 0x07090d, table: "slate", exposure: 1.35, lamp: [0.9, 1.1] },
  oak_desk: { env: 0.55, key: 5.6, keyColor: 0xffedd2, fill: 0.2, back: 0x2a1f17, table: "oak", exposure: 1.25, lamp: [0.75, 1.9] },
  xray: { env: 0.7, key: 3.4, keyColor: 0xd8ecff, fill: 1.2, back: 0x05070b, table: "grid", exposure: 1.3, lamp: [1.1, 0.7] },
};
const HORIZON = 2600, SHADED = 700;            // centimetres: how far the lit floor goes, and how far from the middle of the picture things cast shadows

export class Stage {
  readonly key = new THREE.DirectionalLight(0xffffff, 3);
  readonly rim = new THREE.DirectionalLight(0x9cc4ff, 0.6);
  exposure = 1;
  /** Told when the light changes, so the bricks can reflect it more strongly than the table does. */
  onLight: (env: THREE.Texture) => void = () => {};
  private envs = new Map<string, Promise<THREE.Texture>>();
  private tables = new Map<string, THREE.MeshStandardMaterial>();
  private table: THREE.Mesh<THREE.CircleGeometry, THREE.MeshStandardMaterial>;
  private back = { value: new THREE.Color(0x07090d) };
  private reach = { value: 40 };
  private middle = { value: new THREE.Vector3() };
  private size = 10;
  private center = new THREE.Vector3();
  private now: StageName = "dark_tech";
  private azimuth = 0;
  /** The whole floor in the light, to the horizon, instead of a pool of light around the build. */
  private open = false;
  private spot = new THREE.Vector3(); private span = 10;

  constructor(private scene: THREE.Scene, private renderer: THREE.WebGLRenderer) {
    this.key.castShadow = true;
    this.key.shadow.mapSize.set(2048, 2048);
    this.key.shadow.radius = 2.5;
    this.key.shadow.bias = -0.0004;
    this.key.shadow.normalBias = 0.02;
    this.table = new THREE.Mesh(new THREE.CircleGeometry(1, 96), this.surface("grid"));
    this.table.rotation.x = -Math.PI / 2;
    this.table.receiveShadow = true;
    this.table.raycast = () => {};
    scene.add(this.key, this.key.target, this.rim, this.rim.target, this.table);
    scene.background = this.back.value;
  }

  private surface(kind: Setup["table"]): THREE.MeshStandardMaterial {
    const have = this.tables.get(kind);
    if (have) return have;
    const m = new THREE.MeshStandardMaterial({ roughness: kind === "grid" ? 0.62 : 1, color: kind === "grid" ? 0x0b0f16 : 0xffffff });
    if (kind !== "grid") {
      const load = (n: string, color = false) => {
        const t = new THREE.TextureLoader().load(file(`/files/textures/${kind}_${n}.jpg`), () => this.changed());
        t.wrapS = t.wrapT = THREE.RepeatWrapping;
        t.anisotropy = this.renderer.capabilities.getMaxAnisotropy();
        if (color) t.colorSpace = THREE.SRGBColorSpace;
        return t;
      };
      m.map = load("color", true);
      m.normalMap = load("normal");
      m.roughnessMap = load("rough");
      m.normalScale.setScalar(kind === "oak" ? 0.5 : 0.7);
      if (kind === "slate") m.color.setScalar(0.62);
    }
    // Everything is laid out in centimetres from the world's middle and melts into the backdrop, so the table has no edge.
    m.onBeforeCompile = (s) => {
      Object.assign(s.uniforms, { uBack: this.back, uReach: this.reach, uMiddle: this.middle });
      s.vertexShader = s.vertexShader.replace("#include <common>", "#include <common>\nvarying vec3 vGround;")
        .replace("#include <uv_vertex>", `vGround = (modelMatrix * vec4(position, 1.0)).xyz;
          #ifdef USE_MAP
            vMapUv = vGround.xz / ${kind === "oak" ? "42.0" : "55.0"};
          #endif
          #ifdef USE_NORMALMAP
            vNormalMapUv = vGround.xz / ${kind === "oak" ? "42.0" : "55.0"};
          #endif
          #ifdef USE_ROUGHNESSMAP
            vRoughnessMapUv = vGround.xz / ${kind === "oak" ? "42.0" : "55.0"};
          #endif`);
      s.fragmentShader = s.fragmentShader.replace("#include <common>", "#include <common>\nvarying vec3 vGround; uniform vec3 uBack; uniform float uReach; uniform vec3 uMiddle;")
        .replace("#include <color_fragment>", kind === "grid" ? /* glsl */ `#include <color_fragment>
          vec2 g = vGround.xz / 0.8; vec2 w = fwidth(g); vec2 l = abs(fract(g - 0.5) - 0.5) / w;
          vec2 G = g / 8.0; vec2 L = abs(fract(G - 0.5) - 0.5) / fwidth(G);
          float fine = (1.0 - min(min(l.x, l.y), 1.0)) * (1.0 - smoothstep(0.15, 0.6, max(w.x, w.y)));
          diffuseColor.rgb += vec3(0.05, 0.11, 0.17) * fine + vec3(0.05, 0.20, 0.32) * (1.0 - min(min(L.x, L.y), 1.0));` : kind === "slate" ? "#include <color_fragment>\ndiffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11))) * vec3(0.94, 0.98, 1.06), diffuseColor.rgb, 0.12);" : "#include <color_fragment>")
        .replace("#include <opaque_fragment>", /* glsl */ `#include <opaque_fragment>
          float away = smoothstep(0.30, 1.0, distance(vGround.xz, uMiddle.xz) / uReach);
          gl_FragColor.rgb = mix(gl_FragColor.rgb, uBack, away);`);
    };
    m.customProgramCacheKey = () => `table-${kind}`;
    this.tables.set(kind, m);
    return m;
  }

  /** Called when a texture arrives late. */
  changed: () => void = () => {};

  private light(name: StageName): Promise<THREE.Texture> {
    let p = this.envs.get(name);
    if (!p) {
      p = new HDRLoader().loadAsync(file(`/files/hdri/${name}_1k.hdr`)).then((hdr) => {
        const gen = new THREE.PMREMGenerator(this.renderer);
        const out = gen.fromEquirectangular(hdr).texture;
        hdr.dispose();
        gen.dispose();
        return out;
      });
      this.envs.set(name, p);
    }
    return p;
  }

  async set(name: StageName) {
    this.now = name;
    const s = SETUPS[name];
    const env = await this.light(name);
    if (this.now !== name) return;
    this.scene.environment = env;
    this.onLight(env);
    this.sky();
    this.key.color.set(s.keyColor);
    this.key.intensity = s.key;
    this.rim.intensity = s.fill;
    this.back.value.set(s.back);
    this.exposure = s.exposure;
    this.table.material = this.surface(s.table);
    this.aim();
    this.changed();
  }

  turn(degrees: number) {
    this.azimuth = THREE.MathUtils.degToRad(degrees);
    this.scene.environmentRotation.y = this.azimuth;
    this.aim();
  }

  fit(box: THREE.Box3) {
    if (box.isEmpty()) box = new THREE.Box3(new THREE.Vector3(-4, 0, -4), new THREE.Vector3(4, 2, 4));
    box.getCenter(this.center);
    this.size = Math.max(6, box.getSize(new THREE.Vector3()).length());
    this.table.position.set(this.center.x, box.min.y - 0.003, this.center.z);
    this.floor();
    this.aim();
  }

  private floor() {
    this.reach.value = this.open ? HORIZON : 26 + this.size * 5;
    this.middle.value.copy(this.center);
    this.table.scale.setScalar(this.reach.value * (this.open ? 1.1 : 2.2));
  }

  /** Out there is no pool of light to look into, so the floor itself gets more of the sky. */
  private sky() { this.scene.environmentIntensity = SETUPS[this.now].env * (this.open ? 2.6 : 1); }

  lightAll(all: boolean) { this.open = all; this.sky(); this.floor(); this.aim(); }

  /** Lit all over, the shadows go where the eye looks: one shadow picture over a whole city would be too coarse. Moved in steps, so that shadow edges do not crawl. */
  follow(eye: THREE.Vector3, at: THREE.Vector3) {
    if (!this.open) return;
    const far = eye.distanceTo(at), span = Math.min(SHADED, Math.max(12, 2 ** (Math.ceil(Math.log2(far * 1.1) * 2) / 2))), step = span / 8;
    this.span = span;
    this.spot.set(Math.round(at.x / step) * step, this.center.y, Math.round(at.z / step) * step);
  }

  /** Where the key light stands. `dx, dy` in -1..1 move it across its softbox, which is how the resting picture gets soft shadows. */
  aim(dx = 0, dy = 0) {
    const [height, side] = SETUPS[this.now].lamp;
    const mid = this.open ? this.spot : this.center, wide = this.open ? this.span : this.size, a = this.azimuth + side, far = Math.max(wide, this.size) * 2.4;
    const way = new THREE.Vector3(Math.sin(a) * Math.cos(height), Math.sin(height), Math.cos(a) * Math.cos(height));
    const across = new THREE.Vector3(way.z, 0, -way.x).normalize(), up = new THREE.Vector3().crossVectors(way, across);
    this.key.position.copy(mid).addScaledVector(way, far).addScaledVector(across, dx * far * 0.15).addScaledVector(up, dy * far * 0.15);
    this.key.target.position.copy(mid);
    this.rim.position.copy(mid).add(new THREE.Vector3(-way.x * far, far * 0.45, -way.z * far));
    this.rim.target.position.copy(mid);
    const c = this.key.shadow.camera, r = this.open ? wide : wide * 0.85;
    if (c.right !== r || c.far !== far * 2 + r) {
      this.key.shadow.normalBias = 0.02 * Math.max(1, r / 60);
      c.left = c.bottom = -r;
      c.right = c.top = r;
      c.near = 0.1;
      c.far = far * 2 + r;
      c.updateProjectionMatrix();
    }
    for (const o of [this.key, this.key.target, this.rim, this.rim.target]) o.updateMatrixWorld();
  }
}
