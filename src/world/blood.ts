import RAPIER from '@dimforge/rapier3d-compat';
import {
  BackSide, BoxGeometry, BufferAttribute, CustomBlending, DataArrayTexture, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter,
  LinearMipmapLinearFilter, Mesh, RedFormat, ShaderMaterial, SrcColorFactor, Vector3, ZeroFactor,
  type BufferGeometry, type Scene,
} from 'three';
import { IMPACT, PHYSICS } from '../config.ts';
import { PLACE, SCREEN } from './shadow-maps.ts';
import { PROBES, SKY_COVER } from './sky-cover.ts';

const DROPS = 400; // in the air at once
const MARKS = 600; // on the level, a heavy blow leaves about 40
const SPARE = 180; // of them that are always on their way out, the oldest, so that none is gone at once
const FADE = 3; // seconds that takes
const SPLATS = 6; // shapes of a drop that has landed, and behind them
const POOLS = 2; // of what runs together under a body
const SIZE = 256; // texels
const STEP = 0.05; // seconds between two rays along the way of a drop
const LONGEST = 1.2; // seconds in the air

export type Blood = {
  /** Blood flies from a wound, mostly along `way` (1 long), and stays where it lands. */
  splash: (at: Vector3, way: Vector3, power: number) => void;
  /** A pool grows on the floor below. */
  pool: (at: Vector3) => void;
  /** All of it goes, within a second. */
  clear: () => void;
  update: (dt: number) => void;
};

/** How thick the blood of each shape is: 0.5 is its edge once it has spread. */
function makeShapes(): DataArrayTexture {
  const data = new Uint8Array(SIZE * SIZE * (SPLATS + POOLS));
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
  const texture = new DataArrayTexture(data, SIZE, SIZE, SPLATS + POOLS);
  texture.format = RedFormat;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.magFilter = LinearFilter;
  texture.generateMipmaps = true;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}
let shapes: DataArrayTexture | undefined;

const DROP_VERTEX = /* glsl */ `
  attribute vec3 from, speed;
  attribute vec4 kind; // born, seconds in the air, size, 1 for a puff of the finest drops
  uniform float time;
  varying vec2 vAt;
  varying vec3 vLight;
  varying float vPuff, vThere;
  ${PROBES}
  void main() {
    float age = time - kind.x, t = age / kind.y;
    vAt = position.xy;
    vPuff = kind.w;
    vec3 pull = vec3(0.0, ${PHYSICS.gravity.toFixed(1)}, 0.0), at, across, along;
    if (vPuff > 0.5) {
      at = from + speed * (1.0 - exp(-age * 9.0)) / 9.0 + pull * age * age * 0.08;
      along = vec3(viewMatrix[0].y, viewMatrix[1].y, viewMatrix[2].y) * kind.z * (0.35 + 0.65 * sqrt(max(t, 0.0)));
      across = vec3(viewMatrix[0].x, viewMatrix[1].x, viewMatrix[2].x) * length(along);
      vThere = (1.0 - t) * (1.0 - t) * 0.5;
    } else {
      at = from + speed * age + pull * age * age * 0.5;
      vec3 now = speed + pull * age;
      along = normalize(now + 1e-5) * clamp(length(now) * 0.008, kind.z, 0.07);
      across = cross(along, cameraPosition - at);
      across *= kind.z * 0.8 / max(length(across), 1e-6);
      vThere = 1.0;
    }
    // Lit by the air it flies through, and never quite black: a hit has to be seen in the dark too.
    vLight = probeSide(from, 6.0) * 0.55 + 0.05;
    at += along * position.y + across * position.x;
    gl_Position = t > 0.0 && t < 1.0 ? projectionMatrix * viewMatrix * vec4(at, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  }`;

const DROP_FRAGMENT = /* glsl */ `
  varying vec2 vAt;
  varying vec3 vLight;
  varying float vPuff, vThere;
  void main() {
    float r = dot(vAt, vAt);
    float there = vPuff > 0.5 ? exp(-r * 4.0) - 0.018 : 1.0 - smoothstep(0.55, 1.0, r);
    if (there <= 0.0) discard;
    gl_FragColor = vec4(vec3(0.42, 0.012, 0.01) * vLight, there * vThere);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

// A mark is a flat box. Every pixel of the level that is inside it gets the blood, so it bends over steps and ends at an edge.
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
    float spread = 1.0 - pow(1.0 - min((time - vKind.x) / vKind.y, 1.0), 3.0), edge = mix(0.97, 0.5, spread);
    float there = smoothstep(edge - 0.1, edge + 0.1, thick) * min((vKind.w - time) / vFacing.w, 1.0);
    if (there <= 0.0) discard;
    // It takes light from what it lies on, so it is lit as that is. It dries: darker and brown.
    float dry = smoothstep(4.0, 40.0, time - vKind.x);
    vec3 stays = mix(mix(vec3(0.68, 0.13, 0.1), vec3(0.5, 0.05, 0.04), smoothstep(edge, 0.95, thick)), vec3(0.4, 0.13, 0.1), dry * 0.8);
    gl_FragColor = vec4(mix(vec3(1.0), stays, there), 1.0);
  }`;

function instanced(shape: BufferGeometry, count: number) {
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

const spread = () => new Vector3().randomDirection();

export function createBlood(scene: Scene, physics: RAPIER.World): Blood {
  const time = { value: 0 };

  const square = new InstancedBufferGeometry();
  square.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
  square.setIndex([0, 1, 2, 2, 1, 3]);
  const air = instanced(square, DROPS);
  const [from, speed, kind] = [air.own('from', 3), air.own('speed', 3), air.own('kind', 4)];
  const drops = new Mesh(air.geometry, new ShaderMaterial({
    uniforms: { ...SKY_COVER, time }, vertexShader: DROP_VERTEX, fragmentShader: DROP_FRAGMENT, transparent: true, depthWrite: false, side: DoubleSide,
  }));
  drops.renderOrder = 4;

  const ground = instanced(new BoxGeometry(2, 2, 2), MARKS);
  const [middle, facing, along, life] = [ground.own('middle', 4), ground.own('facing', 4), ground.own('along', 3), ground.own('kind', 4)];
  const marks = new Mesh(ground.geometry, new ShaderMaterial({
    uniforms: { ...SCREEN, time, shapes: { value: (shapes ??= makeShapes()) } }, vertexShader: MARK_VERTEX, fragmentShader: MARK_FRAGMENT,
    transparent: true, depthTest: false, depthWrite: false, side: BackSide, // the eye may be inside the box
    blending: CustomBlending, blendSrc: ZeroFactor, blendDst: SrcColorFactor, // it only takes light away
  }));
  marks.renderOrder = -1; // under everything else that is not solid

  for (const mesh of [drops, marks]) {
    mesh.frustumCulled = false;
    mesh.visible = false;
    scene.add(mesh);
  }

  let [nextDrop, nextMark] = [0, 0];
  let lastDrop = 0; // when the last one in the air is gone
  let gone = Infinity; // when everything on the level is

  const fly = (at: Vector3, way: Vector3, seconds: number, size: number, puff = 0) => {
    from.setXYZ(nextDrop, at.x, at.y, at.z);
    speed.setXYZ(nextDrop, way.x, way.y, way.z);
    kind.setXYZW(nextDrop, time.value, seconds, size, puff);
    nextDrop = (nextDrop + 1) % DROPS;
    lastDrop = Math.max(lastDrop, time.value + seconds);
  };

  const mark = (at: Vector3, normal: Vector3, stretch: Vector3, width: number, shape: number, born: number, seconds: number) => {
    middle.setXYZW(nextMark, at.x, at.y, at.z, shape);
    facing.setXYZW(nextMark, normal.x, normal.y, normal.z, FADE);
    along.setXYZ(nextMark, stretch.x, stretch.y, stretch.z);
    life.setXYZW(nextMark, born, seconds, width, 1e6);
    const old = (nextMark + SPARE) % MARKS;
    life.setW(old, Math.min(life.getW(old), time.value + FADE));
    nextMark = (nextMark + 1) % MARKS;
    for (const attribute of [middle, facing, along, life]) attribute.needsUpdate = true;
    marks.visible = true;
    gone = Infinity;
  };

  /** The level, which stands still, between two points. */
  const meet = (at: Vector3, move: Vector3) => physics.castRayAndGetNormal(new RAPIER.Ray(at, move), 1, true, RAPIER.QueryFilterFlags.ONLY_FIXED);

  /** Along the surface, as long as `length`. */
  const flat = (way: Vector3, normal: Vector3, length: number) => {
    const lies = way.clone().addScaledVector(normal, -way.dot(normal));
    if (lies.lengthSq() < 1e-4) lies.set(normal.y, normal.z, normal.x).cross(normal);
    return lies.setLength(length);
  };

  return {
    splash(at, way, power) {
      power *= IMPACT.blood;
      if (power <= 0) return;
      const now = time.value;
      for (let i = 0; i < 7; i++) fly(at.clone().add(spread().multiplyScalar(0.07)), way.clone().multiplyScalar(2.5).add(spread().multiplyScalar(1.6)), 0.3 + Math.random() * 0.2, 0.17 * Math.sqrt(power) * (0.7 + Math.random() * 0.6), 1);
      for (let i = 0; i < 28 * power; i++) {
        const start = way.clone().multiplyScalar(0.3 + Math.random() ** 2 * 3.8).add(spread().multiplyScalar(0.4 + Math.random() * 1.3));
        start.y += Math.random() * 1.6;
        const size = 0.004 + Math.random() ** 3 * 0.014;
        // Its whole way is known at once: where it lands the mark waits for it.
        const [place, pace] = [at.clone(), start.clone()];
        let seconds = 0;
        let hit: ReturnType<typeof meet> = null;
        while (!hit && seconds < LONGEST) {
          const move = pace.clone().multiplyScalar(STEP);
          move.y += (PHYSICS.gravity * STEP * STEP) / 2;
          hit = meet(place, move);
          const part = hit ? hit.timeOfImpact : 1;
          place.addScaledVector(move, part);
          seconds += STEP * part;
          pace.y += PHYSICS.gravity * STEP * part;
        }
        fly(at, start, Math.max(seconds, 0.02), size);
        if (!hit) continue;
        const normal = new Vector3().copy(hit.normal);
        const steep = Math.max(Math.abs(pace.dot(normal)) / pace.length(), 0.35); // a drop that comes in low is drawn out
        const width = size * (11 + Math.random() * 11);
        mark(place, normal, flat(pace, normal, width / steep), width, Math.floor(Math.random() * SPLATS), now + seconds, 0.12);
      }
      for (const attribute of [from, speed, kind]) attribute.needsUpdate = true;
      drops.visible = true;
    },
    pool(at) {
      const hit = IMPACT.blood > 0 && meet(at.clone().setY(at.y + 0.4), new Vector3(0, -1.6, 0));
      if (!hit) return;
      const normal = new Vector3().copy(hit.normal);
      const width = 0.6 + Math.random() * 0.25;
      mark(at.clone().setY(at.y + 0.4 - 1.6 * hit.timeOfImpact), normal, flat(spread(), normal, width), width, SPLATS + Math.floor(Math.random() * POOLS), time.value, 9);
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
      if (!drops.visible && !marks.visible) return;
      time.value += dt;
      drops.visible = time.value < lastDrop;
      if (time.value > gone) marks.visible = false;
      if (drops.visible || marks.visible) return;
      time.value = lastDrop = 0; // or in an hour it would be too rough for the card
      gone = Infinity;
      kind.array.fill(0);
      life.array.fill(0);
    },
  };
}
