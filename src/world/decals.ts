import {
  BackSide, BoxGeometry, CustomBlending, DataArrayTexture, DstColorFactor, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter,
  LinearMipmapLinearFilter, Mesh, RedFormat, ShaderMaterial, SrcColorFactor, Vector3,
  type BufferGeometry, type Scene,
} from 'three';
import { PLACE, SCREEN } from './shadow-maps.ts';

const MARKS = 600; // at once, a heavy blow leaves about 40
const SPARE = 180; // of them that are always on their way out, the oldest, so that none is gone at once
const FADE = 3; // seconds that takes
const SPLATS = 6; // shapes of a drop that has landed, and behind them
const POOLS = 2; // of what runs together under a body
const SCRAPES = 4; // of what a blade leaves on stone
const SIZE = 256; // texels
const LAYERS = SPLATS + POOLS + SCRAPES;
const SHAPES = { splat: [0, SPLATS], pool: [SPLATS, POOLS], scrape: [SPLATS + POOLS, SCRAPES] };

export type Decals = {
  /** `along` is as long as half of it, `width` half of its width. It is there `wait` seconds from now and takes `seconds` to spread. */
  put: (shape: keyof typeof SHAPES, at: Vector3, normal: Vector3, along: Vector3, width: number, wait?: number, seconds?: number) => void;
  /** All of it goes, within a second. */
  clear: () => void;
  update: (dt: number) => void;
};

/** How thick the blood of each shape is: 0.5 is its edge once it has spread. Behind that, how deep a scrape is. */
function makeShapes(): DataArrayTexture {
  const data = new Uint8Array(SIZE * SIZE * (LAYERS));
  const { random, cos, sin, PI } = Math;
  for (let layer = 0; layer < SPLATS + POOLS; layer++) {
    const blobs: [x: number, y: number, r: number][] = [];
    if (layer < SPLATS) {
      blobs.push([0, 0, 0.13 + random() * 0.05]);
      for (let i = 0; i < 9; i++) { // fingers, thinner outwards
        const [angle, far] = [random() * PI * 2, 0.16 + random() * 0.2];
        for (let t = 0.3; t <= 1; t += 0.175) blobs.push([cos(angle) * far * t, sin(angle) * far * t, 0.05 * (1.15 - t)]);
      }
      for (let i = 0; i < 16; i++) { // what jumped off
        const [angle, far] = [random() * PI * 2, 0.24 + random() * 0.19];
        blobs.push([cos(angle) * far, sin(angle) * far, 0.006 + random() ** 3 * 0.03]);
      }
    } else for (let i = 0; i < 12; i++) blobs.push([(random() - 0.5) * 0.42, (random() - 0.5) * 0.42, 0.07 + random() * 0.08]);
    const wave = [random() * 6, random() * 6, random() * 6, random() * 6];
    for (let i = 0; i < SIZE * SIZE; i++) {
      const [u, v] = [(i % SIZE + 0.5) / SIZE - 0.5, (Math.floor(i / SIZE) + 0.5) / SIZE - 0.5];
      const x = u + sin(v * 31 + wave[0]) * 0.007 + sin(v * 67 + wave[1]) * 0.003;
      const y = v + sin(u * 29 + wave[2]) * 0.007 + sin(u * 71 + wave[3]) * 0.003;
      let sum = 0;
      for (const [bx, by, r] of blobs) sum += (r * r / ((x - bx) ** 2 + (y - by) ** 2 + 1e-6)) ** 2;
      const rim = Math.min((0.5 - Math.max(Math.abs(u), Math.abs(v))) * 16, 1);
      data[layer * SIZE * SIZE + i] = (sum / (1 + sum)) * rim * 255;
    }
  }
  for (let layer = SPLATS + POOLS; layer < LAYERS; layer++) { // a few grooves side by side, from end to end, the middle one the deepest
    const grooves = Array.from({ length: 5 }, (_, i) => ({ v: i ? (random() - 0.5) * 0.6 : 0, wide: i ? 0.015 + random() * 0.03 : 0.07, from: i ? -0.5 + random() * 0.5 : -0.5, to: i ? random() * 0.5 : 0.5, deep: i ? 0.5 + random() * 0.3 : 1 }));
    const rough = Array.from({ length: 4096 }, () => random());
    const grain = (x: number, y: number) => { // soft noise, 0..1
      const [i, j, u, v] = [Math.floor(x), Math.floor(y), x % 1, y % 1];
      const at = (a: number, b: number) => rough[((b & 63) << 6) | (a & 63)];
      return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
    };
    for (let i = 0; i < SIZE * SIZE; i++) {
      const [u, v] = [(i % SIZE + 0.5) / SIZE - 0.5, (Math.floor(i / SIZE) + 0.5) / SIZE - 0.5];
      const bent = v + (grain((u + 0.5) * 5, 7) - 0.5) * 0.05;
      const chipped = grain((u + 0.5) * 22, (v + 0.5) * 40) * 0.6 + grain((u + 0.5) * 60, (v + 0.5) * 60) * 0.4;
      let deep = 0;
      for (const groove of grooves) {
        const ends = Math.min((u - groove.from) * 4, (groove.to - u) * 4, 1);
        if (ends > 0) deep = Math.max(deep, groove.deep * ends * Math.exp(-(((bent - groove.v) / groove.wide) ** 2)));
      }
      data[layer * SIZE * SIZE + i] = Math.min(Math.max(deep * 1.35 - chipped * 0.55, 0), 1) * 255; // stone is not cut evenly, its edges break off
    }
  }
  const texture = new DataArrayTexture(data, SIZE, SIZE, LAYERS);
  texture.format = RedFormat;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}
let shapes: DataArrayTexture | undefined;

// A mark is a flat box. Every pixel of the level that is inside it gets the mark, so it bends over steps and ends at an edge.
const MARK_VERTEX = /* glsl */ `
  attribute vec4 middle; // and its shape
  attribute vec4 facing; // and how many seconds it fades before it is gone
  attribute vec3 along; // as long as half of the mark
  attribute vec4 kind; // born, seconds it spreads, half of its width, gone
  uniform float time;
  flat varying vec4 vMiddle, vKind, vFacing;
  flat varying vec3 vAlong, vAcross;
  void main() {
    vMiddle = middle;
    vKind = kind;
    vFacing = facing;
    vAlong = along / dot(along, along);
    vec3 across = normalize(cross(facing.xyz, along)) * kind.z;
    vAcross = across / dot(across, across);
    vec3 at = middle.xyz + along * position.x + across * position.y + facing.xyz * position.z * 0.12;
    gl_Position = time > kind.x && time < kind.w ? projectionMatrix * viewMatrix * vec4(at, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  }`;

const MARK_FRAGMENT = /* glsl */ `
  ${PLACE}
  uniform highp sampler2DArray shapes;
  uniform float time;
  flat varying vec4 vMiddle, vKind, vFacing;
  flat varying vec3 vAlong, vAcross;
  void main() {
    ivec2 pixel = ivec2(gl_FragCoord.xy);
    float ahead = texelFetch(aheadMap, pixel, 0).r;
    if (ahead <= 0.0) discard; // the sky, or somebody who stands in it
    vec3 seen = placeAt(pixel, ahead), off = (toWorld * vec4(seen, 1.0)).xyz - vMiddle.xyz;
    vec2 at = vec2(dot(off, vAlong), dot(off, vAcross));
    if (max(abs(at.x), abs(at.y)) > 1.0 || abs(dot(off, vFacing.xyz)) > 0.12) discard;
    if (dot(mat3(toWorld) * texelFetch(facingMap, pixel, 0).xyz, vFacing.xyz) < 0.5) discard;

    float lod = log2(max(pixelAt(seen) * 0.7 * length(vAcross) * ${(SIZE / 2).toFixed(1)}, 1.0));
    float thick = textureLod(shapes, vec3(at * 0.5 + 0.5, vMiddle.w), lod).r;
    if (vMiddle.w > ${SPLATS + POOLS}.0 - 0.5) { // a scrape: pale dust, and dark where it is deep
      float left = min((vKind.w - time) / vFacing.w, 1.0) * step(vKind.x, time);
      vec3 stone = mix(vec3(1.0), vec3(1.17, 1.16, 1.13), smoothstep(0.02, 0.3, thick));
      gl_FragColor = vec4(mix(vec3(1.0), mix(stone, vec3(0.68), smoothstep(0.45, 0.95, thick)), left) * 0.5, 1.0);
      return;
    }
    float spread = 1.0 - pow(1.0 - min((time - vKind.x) / vKind.y, 1.0), 3.0), edge = mix(0.97, 0.5, spread);
    float there = smoothstep(edge - 0.1, edge + 0.1, thick) * min((vKind.w - time) / vFacing.w, 1.0);
    if (there <= 0.0) discard;
    // It takes light from what it lies on, so it is lit as that is. It dries: darker and brown.
    float dry = smoothstep(4.0, 40.0, time - vKind.x);
    vec3 stays = mix(mix(vec3(0.68, 0.13, 0.1), vec3(0.5, 0.05, 0.04), smoothstep(edge, 0.95, thick)), vec3(0.4, 0.13, 0.1), dry * 0.8);
    gl_FragColor = vec4(mix(vec3(1.0), stays, there) * 0.5, 1.0);
  }`;

/** A shape drawn `count` times, and a maker of what each of them has of its own. */
export function instanced(shape: BufferGeometry, count: number) {
  const geometry = new InstancedBufferGeometry();
  geometry.setIndex(shape.index);
  geometry.setAttribute('position', shape.getAttribute('position'));
  geometry.instanceCount = count;
  const own = (name: string, size: number) => {
    const attribute = new InstancedBufferAttribute(new Float32Array(count * size), size).setUsage(DynamicDrawUsage);
    geometry.setAttribute(name, attribute);
    return attribute;
  };
  return { geometry, own };
}

/** `way` laid along a surface, `length` long. */
export function flat(way: Vector3, normal: Vector3, length: number): Vector3 {
  const lies = way.clone().addScaledVector(normal, -way.dot(normal));
  if (lies.lengthSq() < 1e-6) lies.set(normal.y, normal.z, normal.x).cross(normal);
  return lies.setLength(length);
}

/** What stays on the level: blood and the scrapes of blades. */
export function createDecals(scene: Scene): Decals {
  const time = { value: 0 };
  const { geometry, own } = instanced(new BoxGeometry(2, 2, 2), MARKS);
  const [middle, facing, along, life] = [own('middle', 4), own('facing', 4), own('along', 3), own('kind', 4)];
  const marks = new Mesh(geometry, new ShaderMaterial({
    uniforms: { ...SCREEN, time, shapes: { value: (shapes ??= makeShapes()) } }, vertexShader: MARK_VERTEX, fragmentShader: MARK_FRAGMENT,
    transparent: true, depthTest: false, depthWrite: false, side: BackSide, // the eye may be inside the box
    blending: CustomBlending, blendSrc: DstColorFactor, blendDst: SrcColorFactor, // what is there, times twice the mark: a half changes nothing
  }));
  marks.renderOrder = -1; // under everything else that is not solid
  marks.frustumCulled = false;
  marks.visible = false;
  scene.add(marks);
  let next = 0;
  let gone = Infinity; // when all of it is

  return {
    put(shape, at, normal, stretch, width, wait = 0, seconds = 0.01) {
      const [first, count] = SHAPES[shape];
      middle.setXYZW(next, at.x, at.y, at.z, first + Math.floor(Math.random() * count));
      facing.setXYZW(next, normal.x, normal.y, normal.z, FADE);
      along.setXYZ(next, stretch.x, stretch.y, stretch.z);
      life.setXYZW(next, time.value + wait, seconds, width, 1e6);
      const old = (next + SPARE) % MARKS;
      life.setW(old, Math.min(life.getW(old), time.value + FADE));
      next = (next + 1) % MARKS;
      for (const attribute of [middle, facing, along, life]) attribute.needsUpdate = true;
      marks.visible = true;
      gone = Infinity;
    },
    clear() {
      gone = time.value + FADE;
      for (let i = 0; i < MARKS; i++) {
        if (life.getW(i) <= gone) continue; // it is fading already
        life.setW(i, time.value + 0.8);
        facing.setW(i, 0.8);
      }
      life.needsUpdate = facing.needsUpdate = true;
    },
    update(dt) {
      if (!marks.visible) return;
      time.value += dt;
      if (time.value <= gone) return;
      marks.visible = false;
      time.value = 0; // or in an hour it would be too rough for the card
      gone = Infinity;
      life.array.fill(0);
    },
  };
}
