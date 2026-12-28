import { BufferAttribute, BufferGeometry, Data3DTexture, LinearFilter, MathUtils, Mesh, RedFormat, RepeatWrapping, ShaderMaterial, Vector3, type Scene } from 'three';
import { MIST } from '../config.ts';
import { PLACE, SCREEN } from './shadow-maps.ts';

const FARTHEST = 32; // metres, how far out the mist goes

/** Where the mist comes from. With a `fire` it leaves whoever sits there in sight and glows, without one it hides everything. */
export type MistPlace = { around: Vector3; fire?: Vector3 };

export type Mist = {
  /** `swap` changes what must not be seen changing, at the moment the mist is thickest. */
  rise: (place: MistPlace, swap: () => void) => void;
  step: (dt: number) => void;
  readonly busy: boolean;
  /** Still on its way out, or only beginning to clear. */
  readonly thick: boolean;
};

/** Soft random heaps that repeat without a seam. */
export const getNoise = () => (noise ??= makeNoise());
let noise: Data3DTexture | undefined;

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
  uniform float front, back, free, thick, whole, turn, wide, glow, time;
  varying vec2 vUv;

  float heaps(vec3 p) {
    return texture(noise, p).r * 0.55 + texture(noise, p * 2.03 + 0.37).r * 0.3 + texture(noise, p * 4.1 + 0.71).r * 0.15;
  }

  float mistAt(vec3 at, vec3 eye) {
    vec3 p = at - around;
    float angle = turn / (0.6 + length(p.xz) * 0.12), up = max(p.y + 0.9, 0.0), far = length(p.xz) + up * 1.5; // it goes along the floor first, then up
    p.xz = mat2(cos(angle), sin(angle), -sin(angle), cos(angle)) * p.xz;
    float heap = heaps(p * vec3(0.055, 0.085, 0.055) * wide - vec3(0.0, time * 0.012, 0.0)), rough = heap - 0.5;
    // Both of its edges go outwards: the one it comes with and, later, the one it leaves with.
    float here = (1.0 - smoothstep(front * 0.5, front, far + rough * front)) * smoothstep(back * 0.7 - 0.001, back * 1.3 + 0.001, far + rough * back * 1.4);
    // Whoever sits at the fire stays in sight: it is thin around them and on the way there from the eye.
    vec3 way = around - eye, from = at - eye;
    float aside = length(from - way * clamp(dot(from, way) / dot(way, way), 0.0, 1.0));
    float wall = smoothstep(free, free * 1.5 + 0.001, aside + rough * free * 1.6) * (0.35 + heap * 1.3);
    float floor_ = exp(-up / 0.22) * smoothstep(0.0, 0.35, heap) * step(0.01, free);
    return here * ((wall + whole) * thick + floor_ * 7.0);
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

/** Mist that a place breathes out: it rolls outwards, hides a change of the world, and clears outwards after itself. */
export function createMist(scene: Scene): Mist {
  const uniforms = {
    ...SCREEN, noise: { value: getNoise() }, around: { value: new Vector3() }, fire: { value: new Vector3() },
    ...Object.fromEntries(['front', 'back', 'free', 'thick', 'whole', 'turn', 'wide', 'glow', 'time'].map((name) => [name, { value: 1 }])),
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

  // Nothing here ever turns back, or the mist looks like a film played forwards and then backwards.
  const show = () => {
    const { fall, hold, rise } = MIST;
    const come = Math.min(time / fall, 1);
    const gone = Math.max((time - fall - hold) / rise, 0);
    uniforms.around.value.copy(place!.around).y += 0.9;
    uniforms.fire.value.copy(place!.fire ?? place!.around).y += 0.9;
    uniforms.free.value = place!.fire ? 1.25 : 0;
    uniforms.front.value = 0.3 + FARTHEST * come ** 2.5;
    uniforms.back.value = FARTHEST * gone ** 1.7;
    uniforms.thick.value = 3.2 * (1 - MathUtils.smoothstep(gone, 0.55, 1));
    uniforms.whole.value = place!.fire ? 0 : 2 * come ** 4 * (1 - gone) ** 4; // no way through at all, also for an eye right behind the player
    uniforms.turn.value = time * 0.6;
    uniforms.wide.value = 1.7 * Math.exp(-0.28 * time); // the heaps grow and go outwards
    uniforms.glow.value = place!.fire ? 0.4 + 0.75 * Math.exp(-(((time - fall) / 1.1) ** 2)) : 0.12;
    uniforms.time.value = time;
  };

  return {
    rise(where, change) {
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
