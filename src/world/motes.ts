import {
  AdditiveBlending, BufferAttribute, Color, DoubleSide, DynamicDrawUsage, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, ShaderMaterial, Vector3,
  type Scene,
} from 'three';
import { MIST } from '../config.ts';
import { addGlowSprite, getMarkAssets } from './ground-mark.ts';

const POOL = 240; // that fly at once, the oldest gives way
const JOINTS = 16; // of a tail
const TAIL = 0.13; // of the way

/** What flies to the player: how many motes, how long each is on its way, how wide they start and how high they rise first. */
const LOOKS = {
  kill: { color: 0xffa040, size: 1.5, time: 1.25, spread: 0.32, rise: 0.75, body: 0.3 },
  remnant: { color: 0xff4a30, size: 1.5, time: 1.15, spread: 0.7, rise: 0.9, body: 0.1 },
  pickup: { color: 0xffd090, size: 1.3, time: 0.7, spread: 0.12, rise: 0.25, body: 0 },
};

export type Motes = {
  /** Sends motes from a place to the player, `wait` seconds from now. `worth` of them shows in the corner once they arrive. */
  send: (look: keyof typeof LOOKS, from: () => Vector3, worth?: number, wait?: number) => void;
  /** Fireflies appear around a fire while mist rolls out of it, circle it, rise and scatter. They never turn back. */
  wake: (fire: Vector3) => void;
  /** A few sparks of warmth rise from somebody. */
  warm: (feet: Vector3) => void;
  /** What has been earned but is still on its way. */
  readonly coming: number;
  update: (dt: number, chest: Vector3) => void;
};

// Where a mote is follows from its age alone, so its tail is the same way a little earlier and nothing is kept between frames.
const VERTEX = /* glsl */ `
  attribute vec3 from, color;
  attribute vec4 chance; // four random numbers
  attribute vec4 goal; // 1: a firefly around this place, 0: on its way to the player
  attribute vec4 kind; // born, seconds on its way, size, height it rises to
  uniform float time;
  uniform vec3 chest;
  varying vec2 vAt;
  varying vec3 vColor;
  varying float vHead, vBright;

  vec3 wayAt(float t) {
    t = clamp(t, 0.0, 1.0);
    if (goal.w > 0.5) {
      vec3 off = from - goal.xyz;
      float round_ = -t * (0.7 + 0.9 * chance.y); // the way the mist turns
      off.xz = mat2(cos(round_), sin(round_), -sin(round_), cos(round_)) * off.xz * (1.0 + t * (0.5 + 0.9 * chance.z));
      off.y += kind.w * t * (0.4 + chance.w);
      vec3 stray = sin(t * (5.0 + 4.0 * chance.wxy) + chance.xyz * 40.0) * vec3(0.16, 0.12, 0.16);
      return goal.xyz + off + stray;
    }
    float pull = t * t * t * (1.6 - 0.6 * t), turn = chance.x * 6.2832 + t * (3.0 + 3.0 * chance.y) * (chance.w < 0.5 ? 1.0 : -1.0);
    vec3 free = from + vec3(cos(turn) * 0.14, kind.w * (0.45 + 0.75 * chance.z) * (1.0 - pow(1.0 - t, 2.5)), sin(turn) * 0.14);
    vec3 along = chest - from, aside = normalize(vec3(-along.z, 0.0, along.x) + 1e-4);
    float arc = sin(3.14159 * pull) * (chance.y - 0.5) * min(length(along), 4.0) * 0.5;
    return mix(free, chest + (chance.xyz - 0.5) * vec3(0.24, 0.4, 0.24), pull) + aside * arc;
  }

  void main() {
    float t = (time - kind.x) / kind.y;
    bool alive = t > 0.0 && t < 1.0 + ${TAIL};
    vAt = position.xy;
    vHead = position.z;
    vBright = smoothstep(0.0, 0.12, t) * (0.75 + 0.25 * sin(time * 17.0 + chance.x * 40.0));
    if (goal.w > 0.5) vBright = smoothstep(0.0, 0.25, t) * (1.0 - smoothstep(0.5, 1.0, t)) * (0.7 + 0.3 * sin(time * 5.0 + chance.x * 40.0));
    vColor = color;
    vec3 at;
    if (vHead > 0.5) {
      float radius = 0.075 * kind.z * (0.4 + chance.w) * (1.0 - smoothstep(0.94, 1.0, t));
      at = wayAt(t) + (vec3(viewMatrix[0].x, viewMatrix[1].x, viewMatrix[2].x) * position.x + vec3(viewMatrix[0].y, viewMatrix[1].y, viewMatrix[2].y) * position.y) * radius;
    } else {
      float then = t - position.x * ${TAIL};
      at = wayAt(then);
      vec3 across = cross(wayAt(then + 0.004) - wayAt(then - 0.004), cameraPosition - at);
      at += across / max(length(across), 1e-6) * position.y * 0.017 * kind.z * (0.4 + chance.w) * (1.0 - position.x);
    }
    gl_Position = alive ? projectionMatrix * viewMatrix * vec4(at, 1.0) : vec4(2.0, 2.0, 2.0, 1.0);
  }`;

const FRAGMENT = /* glsl */ `
  varying vec2 vAt;
  varying vec3 vColor;
  varying float vHead, vBright;
  void main() {
    float heat, light;
    if (vHead > 0.5) {
      float r = min(length(vAt), 1.0);
      heat = smoothstep(0.26, 0.05, r);
      light = heat + pow(1.0 - r, 2.5) * 0.5;
    } else {
      float edge = 1.0 - vAt.y * vAt.y;
      heat = edge * pow(1.0 - vAt.x, 4.0) * 0.6;
      light = edge * pow(1.0 - vAt.x, 1.4) * 0.8;
    }
    gl_FragColor = vec4(min(vColor + heat * 0.35, 1.0) * light * vBright, 1.0);
  }`;

export function createMotes(scene: Scene): Motes {
  const geometry = new InstancedBufferGeometry();
  // The tail: how far back, which side, 0. The head: a square around it, 1.
  const [corners, faces]: [number[], number[]] = [[], []];
  for (let i = 0; i <= JOINTS; i++) corners.push(i / JOINTS, -1, 0, i / JOINTS, 1, 0);
  for (let i = 0; i < JOINTS; i++) faces.push(...[0, 1, 2, 2, 1, 3].map((corner) => i * 2 + corner));
  faces.push(...[0, 1, 2, 2, 1, 3].map((corner) => corners.length / 3 + corner));
  corners.push(-1, -1, 1, 1, -1, 1, -1, 1, 1, 1, 1, 1);
  geometry.setAttribute('position', new BufferAttribute(new Float32Array(corners), 3));
  geometry.setIndex(faces);
  const own = (name: string, size: number) => {
    const attribute = new InstancedBufferAttribute(new Float32Array(POOL * size), size).setUsage(DynamicDrawUsage);
    geometry.setAttribute(name, attribute);
    return attribute;
  };
  const [from, color, chance, goal, kind] = [own('from', 3), own('color', 3), own('chance', 4), own('goal', 4), own('kind', 4)];
  geometry.instanceCount = POOL;
  const forget = () => {
    kind.array.fill(1e6); // born some day
    kind.needsUpdate = true;
  };
  forget();

  const uniforms = { time: { value: 0 }, chest: { value: new Vector3() } };
  const material = new ShaderMaterial({
    uniforms, vertexShader: VERTEX, fragmentShader: FRAGMENT,
    transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false, blending: AdditiveBlending,
  });
  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false; // it is where its motes are
  mesh.renderOrder = 6;
  mesh.visible = false;
  // The body stands before it, so only a rim of light is seen around the one who takes them in.
  const rim = addGlowSprite(getMarkAssets().glowTex, 0xffa550, 1.5, 2.1, 0);
  rim.visible = false;
  scene.add(mesh, rim);

  let next = 0;
  let warm = 0;
  let waiting: { look: keyof typeof LOOKS; from: () => Vector3; worth: number; wait: number }[] = [];
  let stirred = 0; // when the last of those around a fire is gone
  let arrivals: { at: number; worth: number }[] = []; // one for each mote

  const changed = () => {
    for (const attribute of [from, color, chance, goal, kind]) attribute.needsUpdate = true;
    mesh.visible = true;
  };

  const launch = (name: keyof typeof LOOKS, at: Vector3, worth: number) => {
    const look = LOOKS[name];
    const count = Math.min(Math.max(Math.round(2.2 * Math.sqrt(worth)), 7), 45);
    const tint = new Color(look.color).convertLinearToSRGB(); // it goes to the screen as it is
    const now = uniforms.time.value;
    for (let i = 0; i < count; i++) {
      const [angle, aside] = [Math.random() * Math.PI * 2, Math.sqrt(Math.random()) * look.spread];
      const born = now + (i / count) * look.time * 0.45;
      const long = look.time * (0.85 + Math.random() * 0.3);
      from.setXYZ(next, at.x + Math.cos(angle) * aside, at.y + Math.random() * look.body, at.z + Math.sin(angle) * aside);
      color.setXYZ(next, tint.r, tint.g, tint.b);
      chance.setXYZW(next, Math.random(), Math.random(), Math.random(), Math.random());
      goal.setXYZW(next, 0, 0, 0, 0);
      kind.setXYZW(next, born, long, look.size, look.rise);
      arrivals.push({ at: born + long, worth: worth / count });
      next = (next + 1) % POOL;
    }
    changed();
  };

  /** Fireflies around a place: within `least` and `least + wide` metres, the last is gone after `all` seconds. */
  const rise = (fire: Vector3, count: number, least: number, wide: number, all: number) => {
    const now = uniforms.time.value;
    const tint = new Color(0xff9a38).convertLinearToSRGB();
    for (let i = 0; i < count; i++) {
      const [angle, aside] = [Math.random() * Math.PI * 2, least + Math.random() * wide];
      const long = all * (0.4 + Math.random() * 0.25);
      const born = now + (i / count) * (all - long); // new ones appear while the first go out
      from.setXYZ(next, fire.x + Math.cos(angle) * aside, fire.y + 0.1 + Math.random() * 1.3, fire.z + Math.sin(angle) * aside);
      color.setXYZ(next, tint.r, tint.g, tint.b);
      chance.setXYZW(next, Math.random(), Math.random(), Math.random(), Math.random());
      goal.setXYZW(next, fire.x, fire.y, fire.z, 1);
      kind.setXYZW(next, born, long, 1.1, 1.1);
      next = (next + 1) % POOL;
      stirred = Math.max(stirred, born + long);
    }
    changed();
  };

  return {
    send(look, start, worth = 0, wait = 0) {
      if (wait) waiting.push({ look, from: start, worth, wait });
      else launch(look, start(), worth);
    },
    wake(fire) {
      rise(fire, 90, 0.5, 3.5, MIST.fall + MIST.hold + MIST.rise);
    },
    warm(feet) {
      rise(feet, 16, 0.2, 0.25, 1.9);
    },
    get coming() {
      return Math.max(Math.ceil([...waiting, ...arrivals].reduce((sum, { worth }) => sum + worth, 0) - 0.001), 0);
    },
    update(dt, chest) {
      if (!waiting.length && !mesh.visible) return;
      uniforms.time.value += dt;
      uniforms.chest.value.copy(chest);
      waiting = waiting.filter((one) => {
        one.wait -= dt;
        if (one.wait <= 0) launch(one.look, one.from(), one.worth);
        return one.wait > 0;
      });
      const now = uniforms.time.value;
      const before = arrivals.length;
      arrivals = arrivals.filter(({ at }) => at > now);
      warm = Math.min(warm * Math.exp(-5 * dt) + (before - arrivals.length) * 0.12, 0.55);
      rim.position.copy(chest);
      rim.material.opacity = warm;
      rim.visible = arrivals.length > 0 || warm > 0.01;
      mesh.visible = rim.visible || stirred > now;
      if (!mesh.visible && !waiting.length) {
        uniforms.time.value = stirred = 0; // or in an hour it would be too rough for the card
        forget();
      }
    },
  };
}
