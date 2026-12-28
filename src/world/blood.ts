import RAPIER from '@dimforge/rapier3d-compat';
import { BufferAttribute, BufferGeometry, DoubleSide, Mesh, ShaderMaterial, Vector3, type Scene } from 'three';
import { IMPACT, PHYSICS } from '../config.ts';
import { flat, instanced, type Decals } from './decals.ts';
import { PROBES, SKY_COVER } from './sky-cover.ts';

const DROPS = 400; // in the air at once
const STEP = 0.05; // seconds between two rays along the way of a drop
const LONGEST = 1.2; // seconds in the air

export type Blood = {
  /** Blood flies from a wound, mostly along `way` (1 long), and stays where it lands. */
  splash: (at: Vector3, way: Vector3, power: number) => void;
  /** A pool grows on the floor below. */
  pool: (at: Vector3) => void;
  update: (dt: number) => void;
};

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

/** From -1 to 1 both ways. */
export const square = () => {
  const geometry = new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3));
  geometry.setIndex([0, 1, 2, 2, 1, 3]);
  return geometry;
};

export const spread = () => new Vector3().randomDirection();

export function createBlood(scene: Scene, physics: RAPIER.World, decals: Decals): Blood {
  const time = { value: 0 };

  const air = instanced(square(), DROPS);
  const [from, speed, kind] = [air.own('from', 3), air.own('speed', 3), air.own('kind', 4)];
  const drops = new Mesh(air.geometry, new ShaderMaterial({
    uniforms: { ...SKY_COVER, time }, vertexShader: DROP_VERTEX, fragmentShader: DROP_FRAGMENT, transparent: true, depthWrite: false, side: DoubleSide,
  }));
  drops.renderOrder = 4;

  drops.frustumCulled = false;
  drops.visible = false;
  scene.add(drops);

  let nextDrop = 0;
  let lastDrop = 0; // when the last one in the air is gone

  const fly = (at: Vector3, way: Vector3, seconds: number, size: number, puff = 0) => {
    from.setXYZ(nextDrop, at.x, at.y, at.z);
    speed.setXYZ(nextDrop, way.x, way.y, way.z);
    kind.setXYZW(nextDrop, time.value, seconds, size, puff);
    nextDrop = (nextDrop + 1) % DROPS;
    lastDrop = Math.max(lastDrop, time.value + seconds);
  };

  /** The level, which stands still, between two points. */
  const meet = (at: Vector3, move: Vector3) => physics.castRayAndGetNormal(new RAPIER.Ray(at, move), 1, true, RAPIER.QueryFilterFlags.ONLY_FIXED);

  return {
    splash(at, way, power) {
      power *= IMPACT.blood;
      if (power <= 0) return;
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
        decals.put('splat', place, normal, flat(pace, normal, width / steep), width, seconds, 0.12);
      }
      for (const attribute of [from, speed, kind]) attribute.needsUpdate = true;
      drops.visible = true;
    },
    pool(at) {
      const hit = IMPACT.blood > 0 && meet(at.clone().setY(at.y + 0.4), new Vector3(0, -1.6, 0));
      if (!hit) return;
      const normal = new Vector3().copy(hit.normal);
      const width = 0.6 + Math.random() * 0.25;
      decals.put('pool', at.clone().setY(at.y + 0.4 - 1.6 * hit.timeOfImpact), normal, flat(spread(), normal, width), width, 0, 9);
    },
    update(dt) {
      if (!drops.visible) return;
      time.value += dt;
      if (time.value < lastDrop) return;
      drops.visible = false;
      time.value = lastDrop = 0; // or in an hour it would be too rough for the card
      kind.array.fill(0);
    },
  };
}
