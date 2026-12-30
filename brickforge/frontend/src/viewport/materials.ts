// Moulded plastic for the live view: per-brick colour, wear and grain laid on by box projection, and the glow of selection and stress.
import * as THREE from "three";
import { file } from "../lib/where";

export const shared = {
  uWear: { value: 0.25 }, uNoLogo: { value: 0 }, uHeat: { value: 0 }, uTime: { value: 0 },
  tWear: { value: null as THREE.Texture | null }, tScratch: { value: null as THREE.Texture | null }, tGrain: { value: null as THREE.Texture | null },
};

export async function loadSurfaces(anisotropy: number) {
  const load = async (name: string) => {
    const t = await new THREE.TextureLoader().loadAsync(file(`/files/textures/${name}`));
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.anisotropy = anisotropy;
    return t;
  };
  [shared.tWear.value, shared.tScratch.value, shared.tGrain.value] = await Promise.all([load("wear.webp"), load("scratch_n.webp"), load("grain_n.webp")]);
}

const VERTEX_HEAD = /* glsl */ `
attribute vec3 aTint; attribute float aSeed; attribute vec4 aState; attribute float _grain;
varying vec3 vAt; varying vec3 vFace; varying vec3 vTint; flat varying float vSeed; varying vec4 vState; varying float vGrain;
flat varying vec3 vMx; flat varying vec3 vMy; flat varying vec3 vMz;
`;
const VERTEX_BODY = /* glsl */ `
#include <begin_vertex>
vAt = position; vFace = normal; vTint = aTint; vSeed = aSeed; vState = aState; vGrain = _grain;
mat3 toView = mat3(modelViewMatrix) * mat3(instanceMatrix);
vMx = toView[0]; vMy = toView[1]; vMz = toView[2];
`;
const FRAGMENT_HEAD = /* glsl */ `
uniform float uWear, uNoLogo, uHeat, uTime; uniform sampler2D tWear, tScratch, tGrain;
varying vec3 vAt; varying vec3 vFace; varying vec3 vTint; flat varying float vSeed; varying vec4 vState; varying float vGrain;
flat varying vec3 vMx; flat varying vec3 vMy; flat varying vec3 vMz;
vec3 bfWear; vec2 bfUv; int bfAxis;
float bfRand(float n) { return fract(sin(n * 12.9898) * 43758.5453); }
vec3 bfHeat(float t) {
  vec3 a = vec3(0.01, 0.30, 0.16), b = vec3(0.80, 0.50, 0.02), c = vec3(0.85, 0.02, 0.02);
  return t < 0.5 ? mix(a, b, smoothstep(0.0, 0.5, t)) : mix(b, c, smoothstep(0.5, 1.0, t));
}
void bfBox() {
  vec3 a = abs(vFace);
  bfAxis = a.y >= a.x && a.y >= a.z ? 1 : (a.x > a.z ? 0 : 2);
  vec2 p = bfAxis == 1 ? vAt.xz : (bfAxis == 0 ? vAt.zy : vAt.xy);
  float turn = bfRand(vSeed + 3.0) * 6.2832;
  bfUv = mat2(cos(turn), -sin(turn), sin(turn), cos(turn)) * p / 7.0 + vec2(bfRand(vSeed), bfRand(vSeed + 1.0));
  bfWear = texture2D(tWear, bfUv).rgb;
}
`;

function patch(m: THREE.MeshPhysicalMaterial, own: boolean, wearAmount: number) {
  m.defines = { ...m.defines, BF_OWN: own ? 1 : 0 };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, { uTakes: { value: wearAmount } });
    s.vertexShader = s.vertexShader.replace("#include <common>", `#include <common>\n${VERTEX_HEAD}`).replace("#include <begin_vertex>", VERTEX_BODY);
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\nuniform float uTakes;\n${FRAGMENT_HEAD}`)
      .replace("#include <color_fragment>", /* glsl */ `#include <color_fragment>
        if (uNoLogo > 0.5 && vGrain > 1.5) discard;
        if (vState.y < -0.5 && fract(52.9829189 * fract(dot(floor(gl_FragCoord.xy), vec2(0.06711056, 0.00583715)))) > 0.2) discard;      // it stands in the way: a fine screen of it is left
        bfBox();
        #if BF_OWN == 1
          diffuseColor.rgb *= vTint * (1.0 + (bfRand(vSeed + 7.0) - 0.5) * 0.035);
        #endif
        diffuseColor.rgb *= 1.0 - bfWear.r * uWear * uTakes * 0.10;
        diffuseColor.rgb = mix(diffuseColor.rgb, bfHeat(clamp(vState.z, 0.0, 1.0)), uHeat);`)
      .replace("#include <roughnessmap_fragment>", /* glsl */ `#include <roughnessmap_fragment>
        float bfGrain = vGrain > 0.5 && vGrain < 1.5 ? 1.0 : 0.0;
        roughnessFactor = clamp(roughnessFactor + uTakes * (bfWear.r * (0.05 + 0.34 * uWear) + bfWear.g * 0.35 * uWear) + bfGrain * 0.26 + uHeat * 0.15, 0.03, 1.0);`)
      .replace("#include <normal_fragment_maps>", /* glsl */ `#include <normal_fragment_maps>
        vec2 bfBump = (texture2D(tScratch, bfUv).xy * 2.0 - 1.0) * uWear * uTakes * 0.55
                    + (texture2D(tGrain, bfUv * 1.7).xy * 2.0 - 1.0) * (bfGrain * 0.42 + 0.012);
        vec3 bfT = bfAxis == 0 ? vMz : vMx, bfB = bfAxis == 1 ? vMz : vMy;
        normal = normalize(normal + normalize(bfT) * bfBump.x + normalize(bfB) * bfBump.y);`)
      .replace("#include <clearcoat_normal_fragment_begin>", "vec3 clearcoatNormal = normal;")
      .replace("#include <emissivemap_fragment>", /* glsl */ `#include <emissivemap_fragment>
        float bfRim = pow(1.0 - clamp(dot(normalize(vViewPosition), normal), 0.0, 1.0), 2.2);
        totalEmissiveRadiance += vec3(0.05, 0.62, 1.0) * vState.x * (0.05 + bfRim * (0.85 + 0.15 * sin(uTime * 3.0)));
        totalEmissiveRadiance += vec3(0.9) * max(vState.y, 0.0) * (0.015 + bfRim * 0.22);
        totalEmissiveRadiance += vec3(1.0, 0.03, 0.05) * vState.w * (0.10 + bfRim * 0.9) * (0.75 + 0.25 * sin(uTime * 5.0));`);
  };
  m.customProgramCacheKey = () => `bf-${own}`;
  return m;
}

/** `own` materials take each brick's colour; the others are a print or a second plastic with a fixed one. */
export function plastic(finish: string, own: boolean, linear: [number, number, number] = [1, 1, 1]): THREE.MeshPhysicalMaterial {
  const color = own ? new THREE.Color(1, 1, 1) : new THREE.Color().setRGB(...linear);
  const base = { color, ior: 1.53, specularIntensity: 1 };
  const make = (o: THREE.MeshPhysicalMaterialParameters, takes = 1) => patch(new THREE.MeshPhysicalMaterial({ ...base, ...o }), own, takes);
  switch (finish) {
    case "trans": case "glitter":
      return make({ roughness: finish === "glitter" ? 0.16 : 0.035, transmission: 1, thickness: 0.35, ior: 1.45, attenuationDistance: 6, dispersion: 0.12 }, 0.45);
    case "chrome": return make({ roughness: 0.05, metalness: 1 }, 0.5);
    case "metal": return make({ roughness: 0.3, metalness: 0.85 }, 0.7);
    case "pearl": return make({ roughness: 0.34, metalness: 0.38, sheen: 0.25, sheenRoughness: 0.4 }, 0.8);
    case "rubber": return make({ roughness: 0.78, specularIntensity: 0.5 }, 0.35);
    case "milky": return make({ roughness: 0.28, transmission: 0.35, thickness: 1 }, 0.7);
    default: return make({ roughness: 0.17 });
  }
}
