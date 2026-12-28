import { AdditiveBlending, BufferAttribute, BufferGeometry, Points, ShaderMaterial, Vector2, type Scene, type WebGLRenderer } from 'three';
import { EFFECTS } from '../config.ts';
import { LIGHT_IN_AIR, LIT } from './dust.ts';

const COUNT = 1400;
const BOX = [16, 7, 16]; // metres around the eye. Whoever leaves on one side comes in on the other

const VERTEX = /* glsl */ `
  uniform float time;
  uniform float screenHeight;
  varying vec3 vLight;
  ${LIGHT_IN_AIR}
  void main() {
    vec3 box = vec3(${BOX.map((side) => side.toFixed(1)).join(', ')}), chance = fract(position * 91.7);
    vec3 drift = vec3(0.09, -0.025, 0.05) * time + sin(time * (0.15 + 0.3 * chance.zxy) + chance * 6.28) * vec3(0.22, 0.12, 0.22);
    vec3 off = mod(position * box + drift - cameraPosition, box) - box * 0.5, at = cameraPosition + off;
    vec4 seen = viewMatrix * vec4(at, 1.0);
    float wide = (0.003 + 0.006 * chance.x * chance.x) * projectionMatrix[1][1] * screenHeight * 0.5 / max(-seen.z, 0.1); // pixels
    vec3 edge = 1.0 - smoothstep(0.35, 0.5, abs(off) / box);
    float glint = 0.55 + 0.45 * sin(time * (1.0 + 2.0 * chance.y) + chance.z * 6.28); // they turn, and catch the light now and then
    vLight = lightInAir(at) * glint * edge.x * edge.y * edge.z * min(wide * wide / 6.0, 1.0) * smoothstep(0.5, 1.5, -seen.z);
    gl_PointSize = clamp(wide, 2.5, 7.0);
    gl_Position = projectionMatrix * seen;
  }`;

const FRAGMENT = /* glsl */ `
  uniform float amount;
  varying vec3 vLight;
  void main() {
    float there = smoothstep(1.0, 0.2, length(gl_PointCoord - 0.5) * 2.0);
    gl_FragColor = vec4(vLight * there * amount, 1.0);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

/** Specks that hang in the air. They are seen where there is light: in the beams of the sun and near a fire. */
export function createAir(scene: Scene): { update: (dt: number) => void } {
  const uniforms = { ...LIT, time: { value: 0 }, amount: { value: 0 }, screenHeight: { value: 1 } };
  const specks = new Points(
    new BufferGeometry().setAttribute('position', new BufferAttribute(Float32Array.from({ length: COUNT * 3 }, () => Math.random()), 3)),
    new ShaderMaterial({ uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, blending: AdditiveBlending }),
  );
  specks.frustumCulled = false;
  specks.renderOrder = 0;
  const size = new Vector2();
  specks.onBeforeRender = (renderer: WebGLRenderer) => void (uniforms.screenHeight.value = renderer.getDrawingBufferSize(size).y);
  scene.add(specks);
  return {
    update(dt) {
      uniforms.time.value = (uniforms.time.value + dt) % 3600;
      uniforms.amount.value = 0.9 * EFFECTS.air;
      specks.visible = EFFECTS.air > 0;
    },
  };
}
