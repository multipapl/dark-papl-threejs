import {
  Color, CustomBlending, DataTexture, DataUtils, FloatType, GLSL3, HalfFloatType, LinearFilter, Mesh, MeshStandardMaterial, NearestFilter, NoBlending, OneMinusSrcAlphaFactor, RGBAFormat, RedIntegerFormat, RGBAIntegerFormat, RGIntegerFormat, ShaderMaterial,
  SrcAlphaFactor, UnsignedIntType, Vector2, Vector3, WebGLRenderTarget, type DirectionalLight, type IUniform, type Object3D, type PointLight, type Scene, type Texture, type WebGLRenderer,
} from 'three';
import { SKY, SUN } from '../config.ts';
import { layOut, LEAF, TILE, type Atlas } from './charts.ts';
import { PATCH, Patches, WHOLE } from './shadow-maps.ts';
import { SKY_COVER } from './sky-cover.ts';

/**
 * The light that bounces and the light of the sky, worked out while the game runs. Every flat side of the level has texels on one picture
 * (`layOut`), and every texel a fixed set of rays. What each ray hits, another texel or the sky, is found once and kept, and found again only
 * around a door or a lift that moves. From there on a bounce is a sum: what the texels shine back, as the rays see it. That goes round and round,
 * so all bounces come by themselves and a lamp that goes out takes its light along. The same rays always, so nothing is ever noisy or crawls.
 * The air has probes every metre that work the same way, for whoever moves, the haze and the mirrors.
 */
const RAYS = 128; // of a texel and of a probe
const [ACROSS, DOWN] = [8, RAYS / 32]; // they lie in so many texels of their picture, four in each
const LIGHTS = 16; // the sun and 15 lamps. shortcut: the next lamp of a level does not bounce, more bits in `reach` then
const WIDTHS = 3; // copies of the lit picture, each softer than the one before, for rays from farther and farther away
const FAR = 1.5; // metres: what comes from farther away is evened out with the texels around, what is nearer keeps the corners dark
const SHEEN = 0.05; // part of the light that rough stone sends back from its surface, in no colour of its own: little, but dark rooms live on the fourth bounce
const SKIES = 64; // texels of the first row that hold the sky, from straight down to straight up
const NEAR_MOVER = 9; // metres around a door or a lift where the rays are found again
const ROUND = 4; // frames in which all texels are lit and summed up once
const AIR_ROUND = 6; // the same for the probes
const EASE = 0.12; // seconds the shown light takes to most of a change
const TRACED = 160; // tiles whose rays are found again in a frame
const BOUNCES = 24; // rounds while the level loads
const ROW = 1024; // texels of the pictures that are only lists

const LIST = /* glsl */ `
  #define ROUND_ 6.2831853
  uniform highp sampler2D places, charts;
  uniform vec3 shifts[MOVERS];
  vec4 listed(highp sampler2D list, int i) { return texelFetch(list, ivec2(i % ${ROW}, i / ${ROW}), 0); }
  struct Texel { vec3 place, normal, right, up, color; float density; int chart, mover; };
  // Two ways aside of a normal, always the same two for one chart.
  void aside(vec3 n, out vec3 right, out vec3 up) {
    right = normalize(abs(n.y) > 0.9 ? cross(n, vec3(1.0, 0.0, 0.0)) : cross(n, vec3(0.0, 1.0, 0.0)));
    up = cross(n, right);
  }
  Texel texelAt(ivec2 at) {
    Texel t = Texel(vec3(0.0), vec3(0.0), vec3(0.0), vec3(0.0), vec3(0.0), 1.0, -1, -1);
    vec4 place = texelFetch(places, at, 0);
    t.chart = int(place.w);
    if (t.chart < 0) return t;
    vec4 a = listed(charts, t.chart * 2), b = listed(charts, t.chart * 2 + 1);
    t.normal = a.xyz;
    t.mover = int(a.w);
    t.place = place.xyz + (t.mover < 0 ? vec3(0.0) : shifts[t.mover]);
    t.color = b.rgb;
    t.density = b.a;
    aside(t.normal, t.right, t.up);
    return t;
  }`;

const TRACE = /* glsl */ `
  uniform highp sampler2D nodes, triangles;
  uniform int nodeCount;
  struct Hit { float far; int triangle; vec2 at; bool back; };
  int depth_ = 0; // how many more things the last ray that went through everything came out of than into: it began inside of so many
  bool through = false;
  // What the ray meets first. any_: whether it meets anything, still: only what never moves.
  Hit trace(vec3 from, vec3 way, float far, bool any_, bool still) {
    Hit hit = Hit(far, -1, vec2(0.0), false);
    way += vec3(equal(way, vec3(0.0))) * 1e-7;
    vec3 over = 1.0 / way, start = from;
    int node = ((way.x < 0.0 ? 1 : 0) + (way.y < 0.0 ? 2 : 0) + (way.z < 0.0 ? 4 : 0)) * nodeCount;
    for (int i = 0; i < 4000 && node >= 0; i++) {
      vec4 low = listed(nodes, node * 2), high = listed(nodes, node * 2 + 1);
      if (low.w < 0.0) {
        if (still) break;
        start = from - shifts[int(-low.w) - 1];
        node++;
        continue;
      }
      vec3 a = (low.xyz - start) * over, b = (high.xyz - start) * over, near = min(a, b), last = max(a, b);
      if (max(max(near.x, near.y), max(near.z, 0.0)) > min(min(last.x, last.y), min(last.z, hit.far))) node = int(high.w);
      else if (low.w == 0.0) node++;
      else {
        int leaf = int(low.w), first = leaf / ${LEAF + 1}, count = leaf % ${LEAF + 1};
        for (int k = first; k < first + count; k++) {
          vec3 corner = listed(triangles, k * 4).xyz, one = listed(triangles, k * 4 + 1).xyz, two = listed(triangles, k * 4 + 2).xyz;
          vec3 p = cross(way, two), s = start - corner, q = cross(s, one);
          float det = dot(one, p), scale = 1.0 / det, u = dot(s, p) * scale, v = dot(way, q) * scale, t = dot(two, q) * scale;
          if (det == 0.0 || u < 0.0 || v < 0.0 || u + v > 1.0 || t < 1e-4 || t >= hit.far) continue;
          if (through) {
            depth_ += det < 0.0 ? 1 : -1;
            continue;
          }
          hit = Hit(t, k, vec2(u, v), det < 0.0);
          if (any_) return hit;
        }
        node = int(high.w);
      }
    }
    return hit;
  }

  // Is this place inside of something? Things overlap, so the first side that a ray meets does not tell.
  bool inside(vec3 at, bool still) {
    depth_ = 0;
    through = true;
    trace(at, normalize(vec3(0.013, 1.0, 0.017)), 1e6, false, still);
    through = false;
    return depth_ > 0;
  }

  // Well spread points: each run of 2^n of them is spread evenly, and so are several runs together.
  vec2 spread(uint i) {
    uint x = i, y = 0u;
    x = (x << 16u) | (x >> 16u);
    x = ((x & 0x00ff00ffu) << 8u) | ((x & 0xff00ff00u) >> 8u);
    x = ((x & 0x0f0f0f0fu) << 4u) | ((x & 0xf0f0f0f0u) >> 4u);
    x = ((x & 0x33333333u) << 2u) | ((x & 0xccccccccu) >> 2u);
    x = ((x & 0x55555555u) << 1u) | ((x & 0xaaaaaaaau) >> 1u);
    for (uint v = 1u << 31u; i != 0u; i >>= 1u, v ^= v >> 1u) if ((i & 1u) != 0u) y ^= v;
    return (vec2(x >> 8u, y >> 8u) + 0.5) / 16777216.0;
  }

  // The texel a ray ends on, and which of the copies: the wider the ray is there, the softer. The highest bit says that it is far.
  uint endOf(vec3 from, vec3 way, float width) {
    Hit hit = trace(from, way, 1e6, false, false);
    ivec2 at = ivec2(int((way.y * 0.5 + 0.5) * ${SKIES - 1}.0 + 0.5), 0);
    if (hit.back) at = ivec2(0, 1);
    else if (hit.triangle >= 0) {
      vec4 a = listed(triangles, hit.triangle * 4), b = listed(triangles, hit.triangle * 4 + 1), c = listed(triangles, hit.triangle * 4 + 2), sides = listed(triangles, hit.triangle * 4 + 3);
      at = ivec2(vec2(a.w, b.w) + sides.xy * hit.at.x + sides.zw * hit.at.y);
      float wide = hit.far * width * listed(charts, int(c.w) * 2 + 1).a;
      at.y += (wide < 0.8 ? 0 : wide < 2.5 ? 1 : 2) * textureSize(places, 0).y;
    }
    return uint(at.x) | uint(at.y) << 16u | (hit.far > ${FAR.toFixed(1)} ? 1u << 31u : 0u);
  }`;

/** Where each cell of the air is, and its rays. */
const CELLS = /* glsl */ `
  uniform vec3 probesFrom, probesCells;
  vec3 cellAt(ivec2 at) {
    int wide = int(probesCells.x);
    return probesFrom + vec3(at.x % wide, at.x / wide, at.y) + 0.5;
  }
  vec3 wayOf(vec2 point) {
    float y = 1.0 - 2.0 * point.x, r = sqrt(max(1.0 - y * y, 0.0));
    return vec3(r * cos(6.2831853 * point.y), y, r * sin(6.2831853 * point.y));
  }`;

type Uniforms = Record<string, IUniform>;

const makePass = (uniforms: Uniforms, movers: number, out: string, body: string, more: object = {}) => new ShaderMaterial({
  glslVersion: GLSL3,
  depthTest: false,
  depthWrite: false,
  blending: NoBlending,
  defines: { MOVERS: Math.max(movers, 1) },
  uniforms,
  vertexShader: PATCH,
  fragmentShader: `precision highp usampler2D;\nlayout(location = 0) out highp ${out} result;\n${body}`,
  ...more,
});

const makeTarget = (width: number, height: number, options: object) => new WebGLRenderTarget(width, height, { depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter, ...options });
const HALF = { type: HalfFloatType, format: RGBAFormat };
const FULL = { type: FloatType, format: RGBAFormat };
const NUMBERS = { type: UnsignedIntType, format: RGBAIntegerFormat, internalFormat: 'RGBA32UI' };
const READ_EVERY = 15; // frames: the eyes take far longer to get used to a place

function makeList(numbers: Float32Array): DataTexture {
  const height = Math.ceil(numbers.length / 4 / ROW);
  const all = new Float32Array(ROW * height * 4);
  all.set(numbers);
  const texture = new DataTexture(all, ROW, height, RGBAFormat, FloatType);
  texture.needsUpdate = true;
  return texture;
}

const EASED = 'uniform highp sampler2D from; uniform float ease; void main() { result = vec4(texelFetch(from, ivec2(gl_FragCoord.xy), 0).rgb, ease); }';
const BLEND = { blending: CustomBlending, blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor };

/** The first so many of a set, which loses them. */
function take<T>(from: Set<T>, count: number): T[] {
  const some = Array.from(from).slice(0, count);
  for (const item of some) from.delete(item);
  return some;
}

function isShown(part: Object3D): boolean {
  return part.visible && (!part.parent || isShown(part.parent));
}

type Moving = { object: Object3D; rest: Vector3; traced: Vector3; tiles: number[]; cells: number[][] };

export class BounceLight {
  /** How bright it is in the air all around the player, a moment ago. */
  around = 0;
  private renderer: WebGLRenderer;
  private atlas: Atlas;
  private movers: Moving[];
  private lamps: { lamp: PointLight; traced: Vector3 }[];
  private sunTraced = new Vector3();
  private patches = new Patches();
  private uniforms: Uniforms;
  private passes: Record<'hits' | 'reach' | 'light' | 'soften' | 'gather' | 'even' | 'ease' | 'walls' | 'cellHits' | 'air' | 'easeAir', { material: ShaderMaterial; target: WebGLRenderTarget }>;
  private tracing = new Set<number>(); // tiles whose rays have to be found again
  private reaching = new Set<number>(); // tiles that have to look for the lights again
  private airing = new Set<number[]>(); // the same for parts of the air
  private turn = 0;
  private reading = false;

  constructor(scene: Scene, renderer: WebGLRenderer, sun: DirectionalLight) {
    this.renderer = renderer;
    scene.updateMatrixWorld();
    const meshes: Mesh[] = [];
    const movers: Object3D[] = [];
    this.lamps = [];
    scene.traverseVisible((part) => {
      if (part.userData.marker === 'door' || part.userData.marker === 'lift') movers.push(part);
      if ((part as PointLight).isPointLight && this.lamps.length < LIGHTS - 1) this.lamps.push({ lamp: part as PointLight, traced: part.getWorldPosition(new Vector3()) });
      if (part instanceof Mesh && part.castShadow && part.material instanceof MeshStandardMaterial && part.material.name !== 'lamp') meshes.push(part);
    });
    const atlas = (this.atlas = layOut(meshes, movers));
    const { width, height, bounds } = atlas;

    const from = bounds.min.clone().floor();
    const cells = bounds.max.clone().sub(from).ceil();
    cells.y += 1;
    const plan = [cells.x * cells.y, cells.z]; // the floors of the air side by side. shortcut: 2048 cells at most, a larger level needs a picture for each part of it
    this.movers = movers.map((object) => {
      const rest = object.getWorldPosition(new Vector3());
      const low = rest.clone().subScalar(NEAR_MOVER).sub(from).floor().max(new Vector3());
      const high = rest.clone().addScalar(NEAR_MOVER).sub(from).ceil().min(cells);
      const rows = Array.from({ length: Math.max(high.y - low.y, 0) }, (_, i) => [((low.y + i) * cells.x + low.x) / plan[0], low.z / plan[1], (high.x - low.x) / plan[0], (high.z - low.z) / plan[1]]);
      return { object, rest, traced: new Vector3(), tiles: this.tilesNear(rest), cells: rows };
    });

    const places = makeTarget(width, height, FULL);
    const walls = makeTarget(plan[0], plan[1], { type: UnsignedIntType, format: RedIntegerFormat, internalFormat: 'R32UI' });
    const hits = makeTarget(width * ACROSS, height * DOWN, NUMBERS);
    const reach = makeTarget(width, height, { type: UnsignedIntType, format: RGIntegerFormat, internalFormat: 'RG32UI' });
    const lit = makeTarget(width, height, HALF);
    const soft = makeTarget(width, height * WIDTHS, HALF);
    const links = makeTarget(width, height, { type: UnsignedIntType, format: RedIntegerFormat, internalFormat: 'R32UI' });
    const sums = makeTarget(width, height, { ...HALF, count: 2 });
    const now = makeTarget(width, height, HALF);
    const shown = makeTarget(width, height, { ...HALF, minFilter: LinearFilter, magFilter: LinearFilter });
    const cellHits = makeTarget(plan[0] * ACROSS, plan[1] * DOWN, NUMBERS);
    const air = makeTarget(plan[0], plan[1] * 7, HALF);
    const shownAir = makeTarget(plan[0], plan[1] * 7, { ...HALF, minFilter: LinearFilter, magFilter: LinearFilter });

    const raw = new DataTexture(atlas.places as Float32Array<ArrayBuffer>, width, height, RGBAFormat, FloatType);
    raw.needsUpdate = true;
    const u: Uniforms = (this.uniforms = {
      nodes: { value: makeList(atlas.nodes) }, triangles: { value: makeList(atlas.triangles) }, charts: { value: makeList(atlas.charts) }, nodeCount: { value: atlas.nodes.length / 64 },
      shifts: { value: Array.from({ length: Math.max(movers.length, 1) }, () => new Vector3()) },
      probesFrom: { value: from }, probesCells: { value: cells },
      sunWay: { value: new Vector3() }, sunLight: { value: new Vector3() },
      lampCount: { value: this.lamps.length },
      lampPlaces: { value: Array.from({ length: LIGHTS - 1 }, () => new Vector3()) }, lampLights: { value: Array.from({ length: LIGHTS - 1 }, () => new Color()) }, lampFades: { value: Array.from({ length: LIGHTS - 1 }, () => new Vector2(1, 2)) },
      zenith: { value: new Color() }, horizon: { value: new Color() }, depths: { value: new Color() },
      ease: { value: 1 },
    });
    const at = (texture: Texture) => ({ value: texture });
    const pass = (target: WebGLRenderTarget, uniforms: Uniforms, out: string, body: string, more?: object) => ({ target, material: makePass({ ...u, ...uniforms }, movers.length, out, body, more) });

    // First of all, which texels lie on something to be seen: covered by a triangle, and not inside of anything else.
    const sound = pass(links, { places: at(raw) }, 'uvec4', `
      ${LIST}
      ${TRACE}
      void main() {
        ivec2 at = ivec2(gl_FragCoord.xy);
        Texel t = texelAt(at);
        result = uvec4(t.chart >= 0 && fract(texelFetch(places, at, 0).w) == 0.0 && !inside(t.place + t.normal * 0.01, t.mover < 0) ? 1 : 0);
      }`);
    // All others go to the nearest of those, or a floor would be dark along a wall that stands on it. Only what goes on past an edge in the open stays.
    const settle = pass(places, { places: at(raw), sound: at(links.texture) }, 'vec4', `
      ${LIST}
      ${TRACE}
      uniform usampler2D sound;
      void main() {
        ivec2 at = ivec2(gl_FragCoord.xy), last = textureSize(places, 0) - 1;
        Texel t = texelAt(at);
        result = vec4(texelFetch(places, at, 0).xyz, t.chart);
        if (t.chart < 0 || texelFetch(sound, at, 0).x == 1u) return;
        float best = 1e6;
        vec3 to = t.place;
        for (int i = 0; i < 81; i++) {
          ivec2 off = ivec2(i % 9, i / 9) - 4, there = clamp(at + off, ivec2(0), last);
          float far = dot(vec2(off), vec2(off));
          if (far >= best || texelFetch(sound, there, 0).x == 0u) continue;
          Texel other = texelAt(there);
          if (other.chart != t.chart) continue;
          best = far;
          to = other.place;
        }
        vec3 from = t.place + t.normal * 0.01, way = to - t.place;
        if (best == 1e6 || !inside(from, t.mover < 0) && trace(from, normalize(way), length(way), true, t.mover < 0).triangle < 0) return;
        result.xyz += way;
      }`);
    // Which of the 24 texels around can be reached from here, along the wall: light must not be evened out through what stands on it.
    const link = pass(links, { places: at(places.texture) }, 'uvec4', `
      ${LIST}
      ${TRACE}
      void main() {
        ivec2 at = ivec2(gl_FragCoord.xy);
        Texel t = texelAt(at);
        uint open = 0u;
        for (int i = 0; i < 25 && t.chart >= 0; i++) {
          ivec2 off = ivec2(i % 5, i / 5) - 2, there = at + off;
          if (off == ivec2(0) || any(lessThan(there, ivec2(0))) || any(greaterThanEqual(there, textureSize(places, 0)))) continue;
          Texel other = texelAt(there);
          if (other.chart != t.chart) continue;
          vec3 way = other.place - t.place;
          float far = length(way);
          if (far < 1e-3 || trace(t.place + t.normal * 0.01, way / far, far, true, t.mover < 0).triangle < 0) open |= 1u << uint(i);
        }
        result = uvec4(open);
      }`);
    const own = { places: at(places.texture) };
    this.passes = {
      hits: pass(hits, own, 'uvec4', `
        ${LIST}
        ${TRACE}
        void main() {
          ivec2 all_ = ivec2(gl_FragCoord.xy), at = all_ / ivec2(${ACROSS}, ${DOWN}), part = all_ % ivec2(${ACROSS}, ${DOWN});
          result = uvec4(1u << 16u); // black
          Texel t = texelAt(at);
          if (t.chart < 0) return;
          // Any four by four texels have sixteen sets of rays that belong together.
          uint first = uint((at.x & 3) + (at.y & 3) * 4) * ${RAYS}u + uint(part.x + part.y * ${ACROSS}) * 4u;
          uvec4 ends;
          for (uint i = 0u; i < 4u; i++) {
            vec2 point = spread(first + i);
            float r = sqrt(point.x), up = sqrt(1.0 - point.x);
            vec3 way = (t.right * cos(ROUND_ * point.y) + t.up * sin(ROUND_ * point.y)) * r + t.normal * up;
            ends[i] = endOf(t.place + t.normal * 0.004, way, ${Math.sqrt(1 / RAYS).toFixed(4)} / sqrt(max(up, 0.1)));
          }
          result = ends;
        }`),
      reach: pass(reach, own, 'uvec4', `
        ${LIST}
        ${TRACE}
        uniform vec3 sunWay, lampPlaces[${LIGHTS - 1}];
        uniform vec2 lampFades[${LIGHTS - 1}];
        uniform int lampCount;
        void main() {
          Texel t = texelAt(ivec2(gl_FragCoord.xy));
          uvec4 all_ = result = uvec4(0u);
          if (t.chart < 0) return;
          for (int i = 0; i <= lampCount; i++) {
            uint open = 0u;
            for (int k = 0; k < 4; k++) {
              vec2 off = (vec2(k & 1, k >> 1) - 0.5) * 0.5 / t.density;
              vec3 from = t.place + t.normal * 0.004 + t.right * off.x + t.up * off.y, way = i == 0 ? sunWay : lampPlaces[i - 1] - from;
              float far = i == 0 ? 1e6 : length(way);
              if (dot(way, t.normal) <= 0.0 || i > 0 && far > lampFades[i - 1].x) continue;
              if (trace(from, i == 0 ? way : way / far, i == 0 ? 1e6 : far - 0.01, true, false).triangle < 0) open++;
            }
            all_[i >> 3] |= open << uint((i & 7) * 4);
          }
          result = all_;
        }`),
      light: pass(lit, { ...own, reach: at(reach.texture), light: at(now.texture) }, 'vec4', `
        ${LIST}
        uniform usampler2D reach;
        uniform highp sampler2D light;
        uniform vec3 sunWay, sunLight, zenith, horizon, depths, lampPlaces[${LIGHTS - 1}], lampLights[${LIGHTS - 1}];
        uniform vec2 lampFades[${LIGHTS - 1}];
        uniform int lampCount;
        void main() {
          ivec2 at = ivec2(gl_FragCoord.xy);
          result = vec4(0.0);
          if (at.y == 0) {
            float y = float(at.x) / ${SKIES - 1}.0 * 2.0 - 1.0;
            result.rgb = mix(mix(horizon, zenith, smoothstep(0.0, 0.45, y)), depths, smoothstep(0.0, -0.5, y)); // as in makeSky
            return;
          }
          Texel t = texelAt(at);
          if (t.chart < 0) return;
          uvec2 open = texelFetch(reach, at, 0).xy;
          vec3 sum = texelFetch(light, at, 0).rgb + sunLight * max(dot(sunWay, t.normal), 0.0) * float(open.x & 15u) * 0.25;
          for (int i = 1; i <= lampCount; i++) {
            float part = float(open[i >> 3] >> uint((i & 7) * 4) & 15u) * 0.25;
            if (part == 0.0) continue;
            vec3 way = lampPlaces[i - 1] - t.place;
            float far = length(way), end = clamp(1.0 - pow(far / lampFades[i - 1].x, 4.0), 0.0, 1.0);
            sum += lampLights[i - 1] * part * max(dot(way, t.normal), 0.0) / far * end * end / (pow(far, lampFades[i - 1].y) + 0.01);
          }
          result = vec4(sum * mix(t.color, vec3(1.0), ${SHEEN}) / 3.14159, 1.0);
        }`),
      soften: pass(soft, { ...own, lit: at(lit.texture) }, 'vec4', `
        uniform highp sampler2D places, lit;
        void main() {
          ivec2 at = ivec2(gl_FragCoord.xy), size = textureSize(places, 0);
          int wide = at.y / size.y;
          at.y %= size.y;
          if (wide == 0 || at.y < ${TILE}) {
            result = texelFetch(lit, at, 0);
            return;
          }
          float chart = texelFetch(places, at, 0).w;
          vec4 sum = vec4(0.0);
          for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
            ivec2 there = at + ivec2(x, y) * wide;
            if (any(lessThan(there, ivec2(0))) || any(greaterThanEqual(there, size)) || texelFetch(places, there, 0).w != chart) continue;
            sum += texelFetch(lit, there, 0) * float((3 - abs(x)) * (3 - abs(y)));
          }
          result = sum / max(sum.a, 1.0);
        }`),
      gather: pass(sums, { hits: at(hits.texture), lit: at(soft.texture) }, 'vec4', `
        layout(location = 1) out highp vec4 far;
        uniform usampler2D hits;
        uniform highp sampler2D lit;
        vec4 near = vec4(0.0);
        void add(uint end) {
          vec4 light = vec4(texelFetch(lit, ivec2(end & 65535u, end >> 16u & 32767u), 0).rgb, 1.0);
          if (end >> 31u == 1u) far += light; else near += light;
        }
        void main() {
          ivec2 first = ivec2(gl_FragCoord.xy) * ivec2(${ACROSS}, ${DOWN});
          far = vec4(0.0);
          for (int i = 0; i < ${RAYS / 4}; i++) {
            uvec4 four = texelFetch(hits, first + ivec2(i % ${ACROSS}, i / ${ACROSS}), 0);
            add(four.x);
            add(four.y);
            add(four.z);
            add(four.w);
          }
          result = near * ${(Math.PI / RAYS).toFixed(6)};
          far *= ${(Math.PI / RAYS).toFixed(6)};
        }`),
      // The sixteen sets of rays of any four by four texels count the same here, so they work like one.
      even: pass(now, { near: at(sums.textures[0]), far: at(sums.textures[1]), links: at(links.texture) }, 'vec4', `
        uniform highp sampler2D near, far;
        uniform usampler2D links;
        void main() {
          ivec2 at = ivec2(gl_FragCoord.xy);
          uint open = texelFetch(links, at, 0).x;
          vec4 own = texelFetch(far, at, 0), sum = own * 4.0;
          for (int i = 0; i < 25; i++) {
            if ((open >> uint(i) & 1u) == 0u) continue;
            ivec2 off = ivec2(i % 5, i / 5) - 2;
            sum += texelFetch(far, at + off, 0) * float((abs(off.x) == 2 ? 1 : 2) * (abs(off.y) == 2 ? 1 : 2));
          }
          result = vec4(texelFetch(near, at, 0).rgb + sum.rgb * own.a / max(sum.a, 1e-4), 1.0);
        }`),
      ease: pass(shown, { from: at(now.texture) }, 'vec4', EASED, BLEND),
      // How far a probe sees to its six sides, five bits for each up to a little more than the next one, and a bit for one that is in the open.
      walls: pass(walls, own, 'uvec4', `
        ${LIST}
        ${TRACE}
        ${CELLS}
        void main() {
          vec3 from = cellAt(ivec2(gl_FragCoord.xy));
          result = uvec4(0u);
          if (inside(from, false)) return;
          uint far = 1u << 30u;
          for (int side = 0; side < 6; side++) {
            vec3 way = vec3(equal(ivec3(side >> 1), ivec3(0, 1, 2))) * ((side & 1) == 0 ? 1.0 : -1.0);
            far |= uint(trace(from, way, 1.24, false, false).far * 25.0) << uint(side * 5);
          }
          result = uvec4(far);
        }`),
      cellHits: pass(cellHits, own, 'uvec4', `
        ${LIST}
        ${TRACE}
        ${CELLS}
        void main() {
          ivec2 all_ = ivec2(gl_FragCoord.xy), at = all_ / ivec2(${ACROSS}, ${DOWN}), part = all_ % ivec2(${ACROSS}, ${DOWN});
          uint first = uint(part.x + part.y * ${ACROSS}) * 4u;
          uvec4 ends;
          for (uint i = 0u; i < 4u; i++) ends[i] = endOf(cellAt(at), wayOf(spread(first + i)), ${Math.sqrt(4 / RAYS).toFixed(4)});
          result = ends;
        }`),
      air: pass(air, { hits: at(cellHits.texture), lit: at(soft.texture) }, 'vec4', `
        ${TRACE.slice(TRACE.indexOf('// Well'), TRACE.indexOf('// The texel'))}
        ${CELLS}
        uniform usampler2D hits;
        uniform highp sampler2D lit;
        // The light that comes to a little square from the sides +x -x +y -y +z -z, and last the average of the six.
        void main() {
          ivec2 at = ivec2(gl_FragCoord.xy);
          int floor_ = int(probesCells.z), side = at.y / floor_;
          ivec2 first = ivec2(at.x, at.y % floor_) * ivec2(${ACROSS}, ${DOWN});
          vec3 sum = vec3(0.0);
          for (int i = 0; i < ${RAYS}; i++) {
            vec3 way = wayOf(spread(uint(i)));
            float part = side == 6 ? (abs(way.x) + abs(way.y) + abs(way.z)) / 6.0 : max((side & 1) == 0 ? way[side >> 1] : -way[side >> 1], 0.0);
            if (part == 0.0) continue;
            uint end = texelFetch(hits, first + ivec2((i >> 2) % ${ACROSS}, (i >> 2) / ${ACROSS}), 0)[i & 3];
            sum += texelFetch(lit, ivec2(end & 65535u, end >> 16u & 32767u), 0).rgb * part;
          }
          result = vec4(sum * ${((4 * Math.PI) / RAYS).toFixed(6)}, 1.0);
        }`),
      easeAir: pass(shownAir, { from: at(air.texture) }, 'vec4', EASED, BLEND),
    };

    for (const { material } of meshes as unknown as { material: MeshStandardMaterial }[]) material.lightMap = shown.texture;
    shown.texture.channel = 1;
    SKY_COVER.probes.value = shownAir.texture;
    SKY_COVER.probeWalls.value = walls.texture;
    SKY_COVER.probesFrom.value.copy(from);
    SKY_COVER.probesCells.value.copy(cells);

    // All of it at once, while the level loads: nobody sees the light grow. In strips, or the card is busy for too long at a time.
    renderer.autoClear = false;
    for (const { material, target } of [sound, settle, link, this.passes.walls]) this.paint(material, target, WHOLE);
    this.look(sun);
    const strips = Array.from({ length: height / TILE }, (_, i) => [0, (i * TILE) / height, 1, TILE / height]);
    for (const { material, target } of [this.passes.hits, this.passes.reach, this.passes.cellHits]) {
      for (const strip of strips) {
        this.paint(material, target, [strip]);
        renderer.getContext().flush();
      }
    }
    for (let i = 0; i < BOUNCES; i++) this.round(WHOLE, i === BOUNCES - 1 ? WHOLE : []);
    for (const { material, target } of [this.passes.ease, this.passes.easeAir]) this.paint(material, target, WHOLE);
    this.reaching.clear();
    renderer.setRenderTarget(null);
    renderer.autoClear = true;
  }

  /** Takes over the lights and the doors as they are now, and says where the rays have to be found again. */
  private look(sun: DirectionalLight): void {
    const { uniforms: u, tracing } = this;
    for (const [name, color] of [['zenith', SKY.zenith], ['horizon', SKY.horizon], ['depths', SKY.depths]] as const) u[name].value.set(color).multiplyScalar(SUN.ambient);
    u.sunWay.value.subVectors(sun.position, sun.target.position).normalize();
    u.sunLight.value.setFromColor(sun.color).multiplyScalar(sun.intensity);
    let turned = this.sunTraced.distanceTo(u.sunWay.value) > 1e-4;
    if (turned) this.sunTraced.copy(u.sunWay.value);
    this.lamps.forEach(({ lamp, traced }, i) => {
      const at = lamp.getWorldPosition(u.lampPlaces.value[i]);
      u.lampLights.value[i].copy(lamp.color).multiplyScalar(isShown(lamp) ? lamp.intensity : 0);
      u.lampFades.value[i].set(lamp.distance || 1000, lamp.decay);
      if (at.distanceTo(traced) < 0.1) return; // a fire that only trembles
      traced.copy(at);
      turned = true;
    });
    if (turned) for (let tile = 0; tile < (this.atlas.width * this.atlas.height) / TILE ** 2; tile++) this.reaching.add(tile);
    this.movers.forEach(({ object, rest, traced, tiles, cells }, i) => {
      const shift = object.getWorldPosition(u.shifts.value[i]).sub(rest);
      if (shift.distanceTo(traced) < 1e-3 || tiles.some((tile) => tracing.has(tile))) return;
      traced.copy(shift);
      for (const tile of tiles) tracing.add(tile);
      for (const row of cells) this.airing.add(row);
    });
  }

  /** Lights these parts of the picture anew and sums up what comes to them and to those parts of the air. */
  private round(patches: number[][], air: number[][]): void {
    const { light, soften, gather, even, air: breathe } = this.passes;
    this.paint(light.material, light.target, patches);
    this.paint(soften.material, soften.target, patches.flatMap(([x, y, w, h]) => Array.from({ length: WIDTHS }, (_, i) => [x, (i + y) / WIDTHS, w, h / WIDTHS])));
    this.paint(gather.material, gather.target, patches);
    this.paint(even.material, even.target, patches);
    this.paint(breathe.material, breathe.target, air);
  }

  private paint(material: ShaderMaterial, target: WebGLRenderTarget, patches: number[][]): void {
    if (!patches.length) return;
    this.renderer.setRenderTarget(target);
    this.patches.paint(this.renderer, material, patches);
  }

  /** The tiles that have texels near to this place, the nearest first. */
  private tilesNear(place: Vector3): number[] {
    const { places, width } = this.atlas;
    const nearest = new Map<number, number>();
    for (let i = 0; i < places.length / 4; i++) {
      if (places[i * 4 + 3] < 0) continue;
      const far = Math.hypot(places[i * 4] - place.x, places[i * 4 + 1] - place.y, places[i * 4 + 2] - place.z);
      if (far > NEAR_MOVER) continue;
      const tile = Math.floor((i % width) / TILE) + Math.floor(i / width / TILE) * (width / TILE);
      nearest.set(tile, Math.min(nearest.get(tile) ?? Infinity, far));
    }
    return [...nearest].sort(([, a], [, b]) => a - b).map(([tile]) => tile);
  }

  private patchOf = (tile: number): number[] => {
    const [across, up] = [this.atlas.width / TILE, this.atlas.height / TILE];
    return [(tile % across) / across, Math.floor(tile / across) / up, 1 / across, 1 / up];
  };

  /** Asks the card how bright it is around the player, and high above everything. The answer comes some frames later, but to fetch it costs a moment each time. */
  private async read(player: Vector3): Promise<void> {
    this.reading = true;
    const { probesFrom, probesCells } = this.uniforms;
    const cells = probesCells.value as Vector3;
    const [x, y, z] = player.clone().sub(probesFrom.value).floor().clamp(new Vector3(), cells.clone().subScalar(1));
    const [here, sky] = await Promise.all([[x + y * cells.x, z], [(cells.y - 1) * cells.x, 0]].map(async ([column, row]) => {
      const light = await this.renderer.readRenderTargetPixelsAsync(this.passes.easeAir.target, column, row + 6 * cells.z, 1, 1, new Uint16Array(4)) as Uint16Array;
      return Array.from(light, DataUtils.fromHalfFloat);
    }));
    this.around = 0.2126 * here[0] + 0.7152 * here[1] + 0.0722 * here[2];
    SKY_COVER.openSky.value = sky[2];
    this.reading = false;
  }

  /** A part of a round. Moves the light on by this many seconds. */
  step(sun: DirectionalLight, player: Vector3, seconds: number): void {
    const { renderer, uniforms: u, passes } = this;
    const { autoClear } = renderer;
    renderer.autoClear = false;
    this.look(sun);

    const tiles = take(this.tracing, TRACED);
    this.paint(passes.hits.material, passes.hits.target, tiles.map(this.patchOf));
    this.paint(passes.reach.material, passes.reach.target, [...tiles, ...take(this.reaching, 512 - TRACED)].map(this.patchOf));
    const cells = take(this.airing, 2);
    for (const { material, target } of [passes.walls, passes.cellHits]) this.paint(material, target, cells);

    const [part, airPart] = [this.turn % ROUND, this.turn % AIR_ROUND];
    this.round([[0, part / ROUND, 1, 1 / ROUND]], [[0, airPart / AIR_ROUND, 1, 1 / AIR_ROUND]]);
    u.ease.value = 1 - Math.exp(-seconds / EASE);
    for (const { material, target } of [passes.ease, passes.easeAir]) this.paint(material, target, WHOLE);
    this.turn++;
    if (!this.reading && this.turn % READ_EVERY === 1) void this.read(player);

    renderer.setRenderTarget(null);
    renderer.autoClear = autoClear;
  }
}
