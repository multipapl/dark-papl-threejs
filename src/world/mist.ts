import { BufferAttribute, BufferGeometry, Data3DTexture, LinearFilter, Mesh, RedFormat, RepeatWrapping, ShaderMaterial, Vector3, type Scene } from 'three';
import { MIST } from '../config.ts';
import { PLACE, SCREEN } from './shadow-maps.ts';

const FARTHEST = 26; // metres from the place where the mist begins to close in

/** What the mist closes in on. With a `fire` it leaves whoever sits there in sight and glows, without one it hides everything. */
export type MistPlace = { around: Vector3; fire?: Vector3 };

export type Mist = {
  /** `swap` changes what must not be seen changing, at the moment the mist is thickest. */
  close: (place: MistPlace, swap: () => void) => void;
  step: (dt: number) => void;
  readonly busy: boolean;
  /** Still closing in, or only beginning to lift. */
  readonly thick: boolean;
};

/** Soft random heaps that repeat without a seam. */
function makeNoise(): Data3DTexture {
  const size = 32;
  const texture = new Data3DTexture(Uint8Array.from({ length: size ** 3 }, () => Math.random() * 256), size, size, size);
  texture.format = RedFormat;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.wrapS = texture.wrapT = texture.wrapR = RepeatWrapping;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

const FRAGMENT = /* glsl */ `
  ${PLACE}
  #define STEPS 56
  uniform highp sampler3D noise;
  uniform vec3 around, fire;
  uniform float reach, thick, whole, low, turn, wide, glow, time;
  varying vec2 vUv;

  float heaps(vec3 p) {
    return texture(noise, p).r * 0.55 + texture(noise, p * 2.03 + 0.37).r * 0.3 + texture(noise, p * 4.1 + 0.71).r * 0.15;
  }

  float mistAt(vec3 at, vec3 eye) {
    // It is free of mist around the place and on the way there from the eye.
    vec3 way = around - eye, from = at - eye;
    float aside = length(from - way * clamp(dot(from, way) / dot(way, way), 0.0, 1.0));
    vec3 p = at - around;
    float angle = turn / (0.6 + length(p.xz) * 0.12);
    p.xz = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * p.xz;
    float heap = heaps(p * vec3(0.055, 0.085, 0.055) * wide - vec3(0.0, time * 0.012, 0.0));
    float wall = smoothstep(reach, reach * 1.5, aside + (heap - 0.5) * reach * 1.6) * (0.35 + heap * 1.3);
    float floor_ = exp(-max(p.y + 0.9, 0.0) / 0.22) * low * smoothstep(0.25, 0.6, heap + low * 0.25);
    return (wall + whole) * thick + floor_ * 7.0;
  }

  void main() {
    vec3 way = mat3(toWorld) * placeAt(vUv, textureLod(aheadMap, vUv, 0.0).r), eye = toWorld[3].xyz;
    float range = length(way);
    way = normalize(way);
    float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float clear = 1.0, before = 0.0, last = 0.0;
    vec3 light = vec3(0.0);
    for (int i = 0; i < STEPS; i++) {
      // The same steps for every pixel, whatever stands behind, or the walls would show through as ripples. Each goes evenly from the mist of the one
      // before into its own. 24 metres in all.
      float t = min(before * 1.045 + 0.1, range);
      vec3 at = eye + way * t, to = fire - at;
      float mist = mistAt(at, eye), stays = exp(-(mist + last) * 0.5 * (t - before));
      before = t;
      last = mist;
      float near = dot(to, to);
      // The fire reaches less far into thick mist: that gives the heaps a lit and a dark side.
      float lit = glow * exp(-mistAt(at + to * min(0.5 / sqrt(near + 0.01), 1.0), eye) * 0.35) / (1.0 + near * 0.22);
      light += clear * (1.0 - stays) * (vec3(0.085, 0.11, 0.12) + vec3(1.0, 0.44, 0.13) * lit);
      clear *= stays;
      if (clear < 0.004 || t >= range) break;
    }
    clear = max(clear - 0.004, 0.0) / 0.996;
    gl_FragColor = vec4(light + (jitter - 0.5) / 255.0, 1.0 - clear);
  }`;

/** Mist that rolls in from all sides, hides a change of the world and is blown away. */
export function createMist(scene: Scene): Mist {
  const uniforms = {
    ...SCREEN, noise: { value: makeNoise() }, around: { value: new Vector3() }, fire: { value: new Vector3() },
    ...Object.fromEntries(['reach', 'thick', 'whole', 'low', 'turn', 'wide', 'glow', 'time'].map((name) => [name, { value: 1 }])),
  } as Record<string, { value: any }>;
  const mesh = new Mesh(
    new BufferGeometry().setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3)),
    new ShaderMaterial({
      uniforms, fragmentShader: FRAGMENT,
      vertexShader: 'varying vec2 vUv; void main() { vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      transparent: true, premultipliedAlpha: true, depthTest: false, depthWrite: false, toneMapped: false,
    }),
  );
  mesh.frustumCulled = false;
  mesh.renderOrder = 1; // over the level, under the flames, the motes and the sparks: those are not in the distances it reads
  scene.add(mesh);
  mesh.visible = false;

  let place: MistPlace | undefined;
  let swap: (() => void) | undefined;
  let time = 0;

  const show = () => {
    const { fall, hold, rise } = MIST;
    const closing = time < fall;
    const open = closing ? 1 - time / fall : Math.max((time - fall - hold) / rise, 0);
    const lifted = time - fall; // seconds, below 0 it still closes in
    const least = place!.fire ? 1.25 : 0.3;
    const shown = 1 - open;
    uniforms.around.value.copy(place!.around).y += 0.9;
    uniforms.fire.value.copy(place!.fire ?? place!.around).y += 0.9;
    uniforms.reach.value = least * (FARTHEST / least) ** (closing ? open : 1 - (1 - open) ** 1.6);
    uniforms.thick.value = 3.2 * Math.min(shown * 4, 1) * (closing ? 1 : Math.min(shown * 1.6, 1));
    uniforms.whole.value = place!.fire ? 0 : shown ** 4 * 2;
    uniforms.low.value = place!.fire ? (closing ? shown ** 2 : shown ** 3) : 0;
    uniforms.turn.value = time * 0.68;
    uniforms.wide.value = closing ? 1 + 0.5 * shown : 1.5 - 0.9 * Math.min(open * 1.5, 1) ** 0.6; // the heaps come nearer, and are blown apart
    uniforms.glow.value = place!.fire ? 0.55 + 0.35 * shown + 1.1 * Math.exp(-Math.abs(lifted) * (lifted < 0 ? 5.3 : 2)) : 0.12;
    uniforms.time.value = time;
  };

  return {
    close(where, change) {
      swap?.(); // never lost
      [place, swap, time] = [where, change, 0];
      mesh.visible = true;
      show();
    },
    step(dt) {
      if (!place) return;
      time += dt;
      if (swap && time >= MIST.fall) {
        const change = swap;
        swap = undefined;
        change();
      }
      if (time >= MIST.fall + MIST.hold + MIST.rise) {
        place = undefined;
        mesh.visible = false;
      } else show();
    },
    get busy() { return place !== undefined; },
    get thick() { return place !== undefined && time < MIST.fall + MIST.hold + MIST.rise * 0.3; },
  };
}
