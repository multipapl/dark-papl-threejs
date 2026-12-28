import { DoubleSide, Mesh, ShaderMaterial, Vector3, type Scene } from 'three';
import { EFFECTS, PHYSICS } from '../config.ts';
import { spread, square } from './blood.ts';
import { instanced } from './decals.ts';
import { getNoise } from './mist.ts';
import { PLACE, SCREEN } from './shadow-maps.ts';
import { SHADOW_MAPS, SUN_REACHES } from './shadows.ts';
import { PROBES, SKY_COVER } from './sky-cover.ts';

const POOL = 400; // clouds and chips at once, the oldest gives way

/** What small things in the air are lit by, white ones. For a vertex shader, with the uniforms of `LIT`. */
export const LIGHT_IN_AIR = `
  ${PROBES}
  ${SUN_REACHES}
  uniform vec3 sunShine;
  vec3 lightInAir(vec3 at) { return probeSide(at, 6.0) * 0.32 + sunShine * 0.4 * sunReaches(at); }`;
export const LIT = { ...SKY_COVER, ...SHADOW_MAPS };

export type Dust = {
  /** Clouds from the floor, `size` metres wide in the end, blown along `way`, m/s. */
  puff: (at: Vector3, way: Vector3, count: number, size: number) => void;
  /** Bits of stone broken off a wall. */
  chip: (at: Vector3, normal: Vector3, count: number) => void;
  update: (dt: number) => void;
};

const VERTEX = /* glsl */ `
  attribute vec3 from, speed;
  attribute vec4 kind; // born, seconds, size, 0 for a chip or else a random number for a cloud
  uniform float time;
  varying vec2 vAt;
  varying vec3 vLight, vSeen;
  varying float vThere, vCloud;
  ${LIGHT_IN_AIR}
  void main() {
    float age = time - kind.x, t = age / kind.y;
    vAt = position.xy;
    vCloud = kind.w;
    vec3 at = from;
    float size = kind.z, turn = kind.w * 40.0;
    if (kind.w > 0.0) {
      at += speed * (1.0 - exp(-age * 3.5)) / 3.5; // the air stops it soon
      size *= 0.45 + 0.55 * sqrt(max(t, 0.0));
      turn += age * (fract(kind.w * 7.0) - 0.5) * 1.2;
      at.y += size * 0.3;
      vThere = smoothstep(0.0, 0.08, t) * pow(1.0 - min(t, 1.0), 1.4);
    } else {
      at += speed * age + vec3(0.0, ${(PHYSICS.gravity / 2).toFixed(1)}, 0.0) * age * age;
      turn = age * 25.0;
      vThere = 1.0;
    }
    vLight = lightInAir(from + vec3(0.0, 0.25, 0.0));
    vec2 side = mat2(cos(turn), sin(turn), -sin(turn), cos(turn)) * position.xy * size;
    if (kind.w > 0.0) side.y *= 0.62; // it keeps low
    vec4 seen = viewMatrix * vec4(at, 1.0) + vec4(side, 0.0, 0.0);
    vSeen = seen.xyz;
    gl_Position = t > 0.0 && t < 1.0 ? projectionMatrix * seen : vec4(2.0, 2.0, 2.0, 1.0);
  }`;

const FRAGMENT = /* glsl */ `
  ${PLACE}
  uniform highp sampler3D noise;
  varying vec2 vAt;
  varying vec3 vLight, vSeen;
  varying float vThere, vCloud;
  void main() {
    float there = 1.0;
    if (vCloud > 0.0) {
      float heap = texture(noise, vec3(vAt * 0.07, vCloud)).r * 0.65 + texture(noise, vec3(vAt * 0.19, vCloud + 0.4)).r * 0.35;
      there = smoothstep(1.0, 0.1, length(vAt) + (heap - 0.5) * 1.7) * vThere * 0.4;
      float ahead = texelFetch(aheadMap, ivec2(gl_FragCoord.xy), 0).r;
      if (ahead != 0.0) there *= clamp((abs(ahead) + vSeen.z) / 0.12 + 0.15, 0.0, 1.0); // no edge where it meets the floor or a leg
      there *= smoothstep(0.4, 1.4, -vSeen.z);
    } else if (abs(vAt.x) + abs(vAt.y) * 1.4 > 1.0) discard;
    if (there < 0.003) discard;
    gl_FragColor = vec4(vec3(0.5, 0.49, 0.46) * vLight * (vCloud > 0.0 ? 2.1 : 0.9), there);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

export function createDust(scene: Scene): Dust {
  const time = { value: 0 };
  const { geometry, own } = instanced(square(), POOL);
  const [from, speed, kind] = [own('from', 3), own('speed', 3), own('kind', 4)];
  const mesh = new Mesh(geometry, new ShaderMaterial({
    uniforms: { ...LIT, ...SCREEN, noise: { value: getNoise() }, time }, vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, side: DoubleSide,
  }));
  mesh.renderOrder = 3;
  mesh.frustumCulled = false;
  mesh.visible = false;
  scene.add(mesh);
  let next = 0;
  let last = 0; // when the last of it is gone

  const add = (at: Vector3, way: Vector3, seconds: number, size: number, cloud: number) => {
    from.setXYZ(next, at.x, at.y, at.z);
    speed.setXYZ(next, way.x, way.y, way.z);
    kind.setXYZW(next, time.value, seconds, size, cloud);
    next = (next + 1) % POOL;
    last = Math.max(last, time.value + seconds);
    for (const attribute of [from, speed, kind]) attribute.needsUpdate = true;
    mesh.visible = true;
  };

  return {
    puff(at, way, count, size) {
      for (let i = 0; i < count * EFFECTS.dust; i++) {
        const out = spread().multiplyScalar(0.5 + Math.random() * 0.7);
        out.y = Math.abs(out.y) * 0.5;
        add(at.clone().addScaledVector(out, size * 0.3), way.clone().multiplyScalar(0.4 + Math.random() * 0.8).add(out), 0.8 + Math.random() * 0.9, (size / 2) * (0.7 + Math.random() * 0.6), 0.01 + Math.random());
      }
    },
    chip(at, normal, count) {
      for (let i = 0; i < count * EFFECTS.dust; i++) add(at, normal.clone().multiplyScalar(0.8 + Math.random() * 1.8).add(spread().multiplyScalar(1.3)), 0.3 + Math.random() * 0.25, 0.006 + Math.random() ** 2 * 0.016, 0);
    },
    update(dt) {
      if (!mesh.visible) return;
      time.value += dt;
      if (time.value < last) return;
      mesh.visible = false;
      time.value = last = 0; // or in an hour it would be too rough for the card
      kind.array.fill(0);
    },
  };
}
