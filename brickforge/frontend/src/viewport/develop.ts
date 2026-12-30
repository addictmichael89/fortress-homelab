import { Pass } from "postprocessing";
import * as THREE from "three";

/** Averages the frames of a resting picture. The viewport moves the lamp and the lens a little for each one, which adds up to soft shadows, clean edges and a real lens. */
export class DevelopPass extends Pass {
  count = 0;
  private sum: [THREE.WebGLRenderTarget, THREE.WebGLRenderTarget];
  private mix: THREE.ShaderMaterial;
  private show: THREE.ShaderMaterial;

  constructor() {
    super("DevelopPass");
    const target = () => new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    this.sum = [target(), target()];
    const vertexShader = "varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 1.0, 1.0); }";
    this.mix = new THREE.ShaderMaterial({
      uniforms: { tNew: { value: null }, tOld: { value: null }, uShare: { value: 1 } }, vertexShader, depthTest: false, depthWrite: false, toneMapped: false,
      fragmentShader: "varying vec2 vUv; uniform sampler2D tNew, tOld; uniform float uShare; void main() { gl_FragColor = uShare >= 1.0 ? texture2D(tNew, vUv) : mix(texture2D(tOld, vUv), texture2D(tNew, vUv), uShare); }",
    });
    this.show = new THREE.ShaderMaterial({
      uniforms: { tSum: { value: null } }, vertexShader, depthTest: false, depthWrite: false, toneMapped: false,
      // Half a step of noise keeps the dark backdrop from banding.
      fragmentShader: `varying vec2 vUv; uniform sampler2D tSum;
        void main() { vec3 c = texture2D(tSum, vUv).rgb; float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5; gl_FragColor = vec4(c + n / 255.0, 1.0); }`,
    });
    this.fullscreenMaterial = this.mix;
  }

  override setSize(w: number, h: number) {
    this.sum.forEach((t) => t.setSize(w, h));
    this.count = 0;
  }

  override render(renderer: THREE.WebGLRenderer, input: THREE.WebGLRenderTarget | null) {
    this.fullscreenMaterial = this.mix;
    this.mix.uniforms.tNew.value = input!.texture;
    this.mix.uniforms.tOld.value = this.sum[0].texture;
    this.mix.uniforms.uShare.value = 1 / (this.count + 1);
    renderer.setRenderTarget(this.sum[1]);
    renderer.render(this.scene, this.camera);
    this.sum.reverse();
    this.count++;
    this.fullscreenMaterial = this.show;
    this.show.uniforms.tSum.value = this.sum[0].texture;
    renderer.setRenderTarget(null);
    renderer.render(this.scene, this.camera);
  }

  override dispose() {
    super.dispose();
    this.sum.forEach((t) => t.dispose());
    this.show.dispose();
  }
}
