import {
  ExternalTexture, GLSL3, MathUtils, Matrix3, Matrix4, NearestFilter, NoBlending, OrthographicCamera, PerspectiveCamera, RGBAIntegerFormat, ShaderChunk, ShaderMaterial, Sphere, UnsignedIntType, Vector2, Vector3, Vector4, WebGLRenderTarget,
  type Box3, type DirectionalLight, type Material, type Mesh, type Object3D, type PointLight, type Scene, type WebGLProgramParametersWithUniforms, type WebGLRenderer,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SHADOWS } from '../config.ts';
import { Figures } from './figure-shadows.ts';
import { Painter, standIn } from './painter.ts';
import { edges, LAMPS, Layers, makeCells, makePack, paintDepth, Patches, PLACE, SCREEN, sizeOf, SOFTER, turnTo, WHOLE } from './shadow-maps.ts';

/**
 * The shadows of the sun and of every lamp. What stands still lies in one array of depth maps, drawn once. Each layer is SIDE texels wide:
 * - the first `LEVELS` are the sun: squares around the player, each with twice the texel of the one before;
 * - then one for each lamp: the six sides of a cube, and under them the same sides again and again in half the size.
 * Whoever moves is not in them but has maps of their own, see `Figures`: a map knows only what is nearest to the light, so behind the
 * soft edge of a wall's shadow nobody else would throw any.
 * Four depths lie in one texel of the texture, so that the shaders read four at once.
 *
 * The edge is worked out and not guessed: a texel of the map hides exactly that part of the light which it covers as seen from
 * the surface, so an edge is sharp where things touch and softens with the distance. No noise anywhere. To make it cheap,
 * `cells` knows for each 16 x 16 texels whether they are one plane, or how near and how far they reach. Most of the picture is
 * decided by four of those, only the soft edges read the map itself.
 *
 * All of it is worked out once for each pixel of the screen (`shade`), what is open of every light in one texture, and the materials read only that.
 */
const SIDE = 3456;
const FACE = 1152;
const CELL = 16; // texels
const REACH = 6; // texels an edge is softened over at most, no more than half a cell; with fewer a long soft edge shows the steps of the map as waves
const LEVELS = 7;
const SIZES = 4; // of a lamp's sides, each half of the one before
const SMALLER = 8; // the size of a lamp's map that the processor looks into: one texel of so many
const SMALL = FACE / SMALLER;
const LAYERS = LEVELS + LAMPS;
const STEP = 288; // texels a level of the sun moves by at once, a whole number of cells of the next level too
const INSIDE = SIDE / 2 - STEP / 2 - CELL; // texels from the player to where a level surely ends
const WIDER = 96 / 84; // a side of the cube sees a little more than its 90 degrees, so an edge can be softened across the border
const NEAR = 0.15;
const THIN = 0.03; // metres, the thinnest thing of a level

/** The six ways a lamp looks: along, and what is up. The shader has the same in `lampAt`. */
const FACES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((way) => {
  const along = new Vector3().fromArray(way);
  const up = new Vector3(0, way[1] ? 0 : 1, way[1] ? 1 : 0);
  return { along, up, side: new Vector3().crossVectors(along, up), turn: turnTo(along, up) };
});

/** What the shaders read. */
export const SHADOW_MAPS = {
  shadowMaps: { value: null as ExternalTexture | null },
  shadowCells: { value: null as ExternalTexture | null },
  sunTurn: { value: new Matrix3() }, // from the world to: right, up and away as the sun sees it
  sunLevels: { value: Array.from({ length: LEVELS }, () => new Vector4()) }, // the middle, where the depth begins, and 1 / its range
  sunMiddle: { value: new Vector2() }, // the player
  sunTexel: { value: 1 }, // metres, of the first level
  sunSpread: { value: 0 }, // metres an edge softens by in a metre
  lampCount: { value: 0 },
  lampPlaces: { value: Array.from({ length: LAMPS }, () => new Vector4()) }, // and how far it shines
  lampDrift: { value: Array.from({ length: LAMPS }, () => new Vector4()) }, // how far it is from where its map was drawn, and its size
  lampLayers: { value: new Array<number>(LAMPS).fill(0) },
};

/**
 * What the materials read, four layers as large as the screen: the root of how much every pixel gets of each lamp, then of the sun, then of the light
 * from all around (`Picture`). The root, or a soft edge in the dark would show steps. In the last layer how far the pixel is and which way it faces.
 */
export const OPEN = {
  openMap: { value: null as ExternalTexture | null },
};

const READ = /* glsl */ `
  uniform mat3 sunTurn;
  uniform vec4 sunLevels[${LEVELS}];
  uniform vec2 sunMiddle;
  uniform float sunTexel;
`;

/** For the haze: is the sun seen from this point in the air? */
export const SUN_REACHES = /* glsl */ `
  uniform highp usampler2DArray shadowMaps;
  ${READ}
  float sunReaches(vec3 place) {
    vec3 p = sunTurn * place;
    vec2 aside = abs(p.xy - sunMiddle) / sunTexel;
    int level = clamp(int(ceil(log2(max(aside.x, aside.y) / ${INSIDE}.0))), 2, ${LEVELS - 1});
    vec4 l = sunLevels[level];
    vec2 at = (p.xy - l.xy) / (sunTexel * exp2(float(level))) + ${SIDE / 2}.0;
    return step((p.z - l.z) * l.w, float(texelFetch(shadowMaps, ivec3(clamp(ivec2(at) / 2, 0, ${SIDE / 2 - 1}), level), 0)[(int(at.x) & 1) + (int(at.y) & 1) * 2]) / 65535.0 + 3.0 / 65535.0);
  }`;

const LIGHTS = /* glsl */ `
  ${READ}
  ${edges(CELL, REACH)}
  uniform float sunSpread;
  uniform int lampCount;
  uniform vec4 lampPlaces[${LAMPS}];
  uniform vec4 lampDrift[${LAMPS}];
  uniform int lampLayers[${LAMPS}];

  Spot sunAt(int level, vec3 p, vec3 n, float least) {
    vec4 l = sunLevels[level];
    float texel = sunTexel * exp2(float(level));
    return sunSpot(ivec3(0, 0, level), 0, ${SIDE}, (p.xy - l.xy) / texel + ${SIDE / 2}.0, n, p.z - l.z, l.w, texel, sunSpread, least, 0.0);
  }

  Spot lampAt(int size, int lamp, int face, vec3 q, vec3 n, vec3 drift, float least) {
    int small = ${FACE} / size;
    ivec2 corner = ivec2(face % 3, face / 3) * size + (small == 1 ? ivec2(0) : ivec2(${FACE * 3} - ${FACE * 6} / small, ${FACE * 2}));
    return lampSpot(ivec3(corner, lampLayers[lamp]), 0, size, small, ${WIDER.toFixed(6)}, ${NEAR}, lampPlaces[lamp].w, q, n, lampDrift[lamp].w, least, 0.0, drift.xy);
  }

  uint known = 0u, taken = 0u; // lights that the places around agree on, and those of them that need no more than that, a bit for each
  float apart = 0.0; // metres between those
  uvec3 bytes = uvec3(0u); // what is open of each light, 255 is all

  void put(int slot, float open) {
    uint value = uint(sqrt(clamp(open, 0.0, 1.0)) * 255.0 + 0.5) << uint((slot & 3) * 8);
    if (slot < 4) bytes.x |= value;
    else if (slot < 8) bytes.y |= value;
    else bytes.z |= value;
  }

  // Finds what is open of each lamp, and of the sun. Whatever faces away is dark: then no bright line stays at the foot of a wall.
  void openLights(vec3 place, vec3 side, float pixel) {
    // Which of them have to be looked at. No shadow is thinner than twice the least edge, or than what the level is
    // built of, so none can hide between places nearer to each other than that.
    uint todo = 0u;
    vec3 sunPlace = sunTurn * place, sunSide = sunTurn * side;
    vec2 aside = abs(sunPlace.xy - sunMiddle) / sunTexel;
    float away = max(aside.x, aside.y) / ${INSIDE}.0;
    float sunLeast = max(2.5 * sunTexel * max(1.0, 2.0 * away), pixel); // reaches what the next level can do just where that takes over: no seam
    int sunFirst = max(int(ceil(log2(away))), 0);
    if (sunFirst < 4 && (sunPlace.z - sunLevels[0].z) * sunLevels[0].w > 1.0) sunFirst = 4; // the mountains around
    if (sunSide.z <= AWAY) {
      if (sunFirst >= ${LEVELS}) put(${LAMPS}, 1.0);
      else if ((known >> ${LAMPS} & 1u) == 1u && apart < max(1.9 * sunLeast, ${THIN})) taken |= 1u << ${LAMPS};
      else todo |= 1u << ${LAMPS};
    }
    for (int i = 0; i < lampCount; i++) {
      vec3 d = place - lampPlaces[i].xyz, a = abs(d);
      float far = dot(d, d), ahead = max(max(a.x, a.y), a.z);
      if (far > lampPlaces[i].w * lampPlaces[i].w || dot(d, side) > AWAY * sqrt(far)) continue;
      if (ahead < ${NEAR}) put(i, 1.0);
      else if ((known >> i & 1u) == 1u && apart < max(1.9 * 2.5 * ahead * ${((2 * WIDER) / FACE).toFixed(6)}, ${THIN})) taken |= 1u << i;
      else todo |= 1u << i;
    }

    #ifdef QUICK
      if (todo != 0u) discard;
    #else
    // One loop for all of them: the card works on many places at once, and so none waits for the slowest at every light.
    bool sun = false, fresh = true;
    int slot = 0, face = 0, level = 0, first = 0;
    vec3 p = vec3(0.0), n = vec3(0.0), drift = vec3(0.0);
    float hidden = 0.0, covered = 0.0, limit = 0.0;
    for (int turn = 0; turn < 120; turn++) {
      if (fresh) {
        if (todo == 0u) break;
        slot = int(floatBitsToUint(float(todo & (~todo + 1u))) >> 23) - 127; // the lowest bit
        todo &= todo - 1u;
        fresh = false;
        sun = slot == ${LAMPS};
        hidden = covered = 0.0;
        limit = 1e9; // in metres for the sun: its maps differ in range
        if (sun) {
          p = sunPlace;
          n = sunSide;
          level = ${LEVELS - 1};
          first = sunFirst;
        } else {
          vec3 d = place - lampPlaces[slot].xyz, a = abs(d), shift = lampDrift[slot].xyz;
          int axis = a.x >= a.y && a.x >= a.z ? 0 : a.y >= a.z ? 1 : 2;
          float way = (axis == 0 ? d.x : axis == 1 ? d.y : d.z) < 0.0 ? -1.0 : 1.0;
          #define TO_FACE(v) (axis == 0 ? vec3(v.z * way, v.y, v.x * way) : axis == 1 ? vec3(v.x * way, v.z, v.y * way) : vec3(-v.x * way, v.y, v.z * way))
          face = axis * 2 + (way < 0.0 ? 1 : 0);
          p = TO_FACE(d);
          n = TO_FACE(side);
          drift = TO_FACE(shift);
          level = ${SIZES - 1};
          first = 0;
        }
      }

      Spot s;
      if (sun) s = sunAt(level, p, n, sunLeast);
      else s = lampAt(${FACE} >> level, slot, face, p, n, drift, pixel);
      fresh = look(s, sun ? sunLevels[level].w : 1.0, first, level, hidden, covered, limit);
      if (fresh) put(slot, 1.0 - max(hidden, covered));
    }
    #endif
  }
`;

const BITS = 'uvec4(0u, 8u, 16u, 24u)';

/**
 * Works it out for the screen, in three turns: first for every fourth pixel each way, then for every second, then for all. A light that is
 * the same in the four places around, on the same flat surface, is so between them too: only the edges are looked at pixel by pixel.
 * That loop costs the card much even where there is nothing to do in it. So a `quick` shader without it goes first, over all that is easy,
 * and lies in front of the other one.
 */
const makeShade = (step: 4 | 2 | 1, quick = false) => new ShaderMaterial({
  glslVersion: GLSL3,
  defines: quick ? { QUICK: '' } : {},
  depthWrite: quick,
  blending: NoBlending,
  uniforms: { ...SHADOW_MAPS, ...SCREEN, roughMap: { value: null } },
  vertexShader: `void main() { gl_Position = vec4(position.xy, ${quick ? '0.0' : '0.5'}, 1.0); }`,
  fragmentShader: /* glsl */ `
    ${LIGHTS}
    ${PLACE}
    uniform highp usampler2D roughMap;
    ${step === 1 ? [0, 1, 2, 3].map((i) => `layout(location = ${i}) out highp vec4 open${i};`).join('\n    ') : 'out highp uvec4 result;'}

    uvec4 work() {
      ivec2 at = ivec2(gl_FragCoord.xy) * ${step};
      uvec4 result = uvec4(0u);
      float ahead = texelFetch(aheadMap, at, 0).r;
      if (ahead == 0.0) return result;
      ${step === 4 ? '' : `ivec2 corner = ivec2(gl_FragCoord.xy) / 2, part = ivec2(gl_FragCoord.xy) & 1;
      uvec4 a = texelFetch(roughMap, corner, 0);
      if (part == ivec2(0)) return a;`}
      vec3 p = placeAt(at, ahead), facing = texelFetch(facingMap, at, 0).xyz;
      // The way it faces laid flat, as an octahedron.
      vec3 thin = facing / (abs(facing.x) + abs(facing.y) + abs(facing.z));
      vec2 flat_ = thin.z < 0.0 ? (1.0 - abs(thin.yx)) * mix(vec2(-1.0), vec2(1.0), step(0.0, thin.xy)) : thin.xy;
      uvec2 way = min(uvec2(flat_ * 127.5 + 128.0), 255u);
      result.w = uint(clamp((log2(-p.z) + 4.0) / 16.0, 0.0, 1.0) * 65535.0) | way.x << 16 | way.y << 24;
      ${step === 4 ? '' : `uvec4 bits = ${BITS};
      vec4 between[3] = vec4[3](vec4(0.0), vec4(0.0), vec4(0.0));
      if (all(lessThan(corner + 1, textureSize(roughMap, 0)))) {
        uvec4 b = texelFetch(roughMap, corner + ivec2(1, 0), 0), c = texelFetch(roughMap, corner + ivec2(0, 1), 0), d = texelFetch(roughMap, corner + 1, 0);
        uvec4 sides = uvec4(a.w, b.w, c.w, d.w);
        vec4 far = exp2(vec4(sides & 65535u) / 65535.0 * 16.0 - 4.0), near = 1.0 / far;
        vec2 half_ = vec2(part) * 0.5;
        float here = mix(mix(near.x, near.y, half_.x), mix(near.z, near.w, half_.x), half_.y) * -p.z - 1.0; // a flat surface is straight in this
        // On the many small sides of a body only what is the same in all four places is believed.
        float same = all(equal(sides >> 16u, uvec4(result.w >> 16u))) && abs(here) < 0.001 ? ${SAME}.0 : 0.5;
        if (abs(here) < 0.01) {
            vec2 pixel = ${2 * step * 2}.0 * vec2(fromClip[0][0], fromClip[1][1]) / vec2(textureSize(aheadMap, 0));
            // The longer side of the four: what is wider than that cannot pass between them.
            vec2 most = vec2(max(abs(far.x - far.y), abs(far.z - far.w)), max(abs(far.x - far.z), abs(far.y - far.w)));
            apart = sqrt(max(dot(vec2(pixel.x * far.x, most.x), vec2(pixel.x * far.x, most.x)), dot(vec2(pixel.y * far.x, most.y), vec2(pixel.y * far.x, most.y))));
            ${['x', 'y', 'z'].map((part, k) => `{
              vec4 a_ = vec4((uvec4(a.${part}) >> bits) & 255u), b_ = vec4((uvec4(b.${part}) >> bits) & 255u), c_ = vec4((uvec4(c.${part}) >> bits) & 255u), d_ = vec4((uvec4(d.${part}) >> bits) & 255u);
              vec4 off = max(max(a_, b_), max(c_, d_)) - min(min(a_, b_), min(c_, d_));
              between[${k}] = mix(mix(a_, b_, half_.x), mix(c_, d_, half_.x), half_.y);
              known |= (off.x < same ? 1u : 0u) << ${k * 4} | (off.y < same ? 2u : 0u) << ${k * 4} | (off.z < same ? 4u : 0u) << ${k * 4} | (off.w < same ? 8u : 0u) << ${k * 4};
            }`).join('\n          ')}
        }
      }`}
      openLights((toWorld * vec4(p, 1.0)).xyz, mat3(toWorld) * facing, pixelAt(p));
      ${step === 4 ? 'result.xyz = bytes;' : ['x', 'y', 'z'].map((part, k) => `{
        uvec4 where = (uvec4(taken) >> uvec4(${[0, 1, 2, 3].map((i) => `${k * 4 + i}u`)})) & 1u, more = where * uvec4(between[${k}] + 0.5) << bits;
        result.${part} = bytes.${part} | more.x | more.y | more.z | more.w;
      }`).join('\n      ')}
      return result;
    }

    void main() {
      ${step !== 1 ? 'result = work();' : `uvec4 result = work();
      result.z |= 255u << 24; // the light from all around, until \`Picture\` says more
      ${[0, 1, 2, 3].map((i) => `open${i} = vec4((uvec4(result[${i}]) >> ${BITS}) & 255u) / 255.0;`).join('\n      ')}`}
    }`,
});

const SAME = 24; // of 255: a wider guess would show as steps that crawl along a soft edge

// A lamp is not a point: right beside one three.js burns the wall to white. From a metre away on nothing changes.
const SOFT_LIGHTS = ShaderChunk.lights_pars_begin.replace('1.0 / max( pow( lightDistance, decayExponent ), 0.01 )', '1.0 / ( pow( lightDistance, decayExponent ) + 0.25 )');

/** Puts these shadows into a standard material, in place of those of three.js. */
export function castOn(shader: WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, OPEN);
  const lights = ShaderChunk.lights_fragment_begin
    .replace('getPointLightInfo( pointLight, geometryPosition, directLight );', `$&\n#if UNROLLED_LOOP_INDEX < ${LAMPS}\n\t\tdirectLight.color *= open_[ UNROLLED_LOOP_INDEX / 4 ][ UNROLLED_LOOP_INDEX % 4 ];\n\t\t#endif`)
    .replace('getDirectionalLightInfo( directionalLight, directLight );', `$&\ndirectLight.color *= open_[${LAMPS >> 2}][${LAMPS & 3}];`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
    ivec2 around[4]; // the four places of a picture of half the size around this pixel,
    float counts[4]; // and how much they count: only where this very surface goes on
    #include <common>`).replace('#include <lights_pars_begin>', `${SOFT_LIGHTS}
    uniform highp sampler2DArray openMap;
    vec4 open_[3]; // the last of the last is the light from all around
    // Does this surface go on at that pixel? 1 is surely.
    float goesOn(ivec2 at, vec3 facing, vec2 slope) {
      vec4 four = texelFetch(openMap, ivec3(at, 3), 0);
      float deep = exp2(dot(floor(four.xy * 255.0 + 0.5), vec2(1.0, 256.0)) / 65535.0 * 16.0 - 4.0);
      vec3 there = vec3(four.zw * 2.0 - 1.0, 0.0);
      there.z = 1.0 - abs(there.x) - abs(there.y);
      there.xy -= sign(there.xy) * max(-there.z, 0.0);
      float off = abs(deep - vViewPosition.z - dot(slope, vec2(at) + 0.5 - gl_FragCoord.xy)) / vViewPosition.z;
      return pow(max(dot(normalize(there), facing), 0.0), 8.0) * 0.001 / (0.001 + off) + 1e-6;
    }
    void lookAround() {
      vec3 facing = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
      vec2 slope = vec2(dFdx(vViewPosition.z), dFdy(vViewPosition.z));
      ivec2 here = ivec2(gl_FragCoord.xy), last = textureSize(openMap, 0).xy - 1;
      for (int k = 0; k < 3; k++) open_[k] = texelFetch(openMap, ivec3(here, k), 0);
      if (goesOn(here, facing, slope) < 0.3) { // on an edge the pixel may belong to what is behind
        float all_ = 0.0;
        for (int k = 0; k < 3; k++) open_[k] = vec4(0.0);
        for (int i = 0; i < 9; i++) {
          ivec2 at = clamp(here + ivec2(i % 3, i / 3) - 1, ivec2(0), last);
          float count = goesOn(at, facing, slope);
          all_ += count;
          for (int k = 0; k < 3; k++) open_[k] += texelFetch(openMap, ivec3(at, k), 0) * count;
        }
        for (int k = 0; k < 3; k++) open_[k] /= all_;
      }
      for (int k = 0; k < 3; k++) open_[k] *= open_[k];
      // The places of the smaller picture lie on every second pixel.
      vec2 at = gl_FragCoord.xy * 0.5 - 0.25, part = fract(at);
      float all_ = 0.0;
      for (int i = 0; i < 4; i++) {
        ivec2 side = ivec2(i & 1, i >> 1);
        around[i] = min(ivec2(at) + side, last / 2);
        vec2 near = mix(1.0 - part, part, vec2(side));
        counts[i] = (near.x * near.y + 0.001) * goesOn(around[i] * 2, facing, slope);
        all_ += counts[i];
      }
      for (int i = 0; i < 4; i++) counts[i] /= all_;
    }`).replace('#include <lights_fragment_begin>', `lookAround();\n${lights}`);
}

type Still = { part: Mesh; at: Matrix4; ball: Sphere; seen: boolean; moving: number }; // frames until it counts as standing again

const place = new Vector3();

export class Shadows {
  private renderer: WebGLRenderer;
  private maps: Layers; // what the shaders read, packed
  private work: Layers; // one layer to draw in
  private cells: Layers;
  private before: Layers; // a copy of the cells drawn last, to read while the next are drawn
  private packSun = makePack();
  private packLamp = makePack(FACE, SIZES);
  private cellsOf = makeCells(CELL);
  private patches = new Patches();
  private figures: Figures;
  private shades = ([4, 2, 1] as const).map((step) => ({ step, quads: (step === 4 ? [false] : [true, false]).map((quick) => new FullScreenQuad(makeShade(step, quick))) }));
  private roughs = [4, 2].map((step) => new WebGLRenderTarget(1, 1, { format: RGBAIntegerFormat, type: UnsignedIntType, internalFormat: 'RGBA32UI', depthBuffer: step === 2, minFilter: NearestFilter, magFilter: NearestFilter }));
  private open?: Layers; // `OPEN`
  private painter = new Painter(paintDepth);
  private sunEye = new OrthographicCamera();
  private lampEye = new PerspectiveCamera(MathUtils.radToDeg(2 * Math.atan(WIDER)), 1, NEAR, 16);
  private stills = new Map<Object3D, Still>();
  private fixed = new Set<Object3D>();
  private drawn = new Map<PointLight, { at: Vector3; layer: number; depths?: Uint16Array }>(); // lamps whose layer is good, where they were, and what they see, once it is known
  private sunDrawn = Array.from({ length: LEVELS }, () => new Vector4(NaN)); // and levels of the sun
  private sunWay = new Vector3();
  private range = [new Vector2(-90, 180), new Vector2(-300, 600)]; // metres along the sun: of the level, and of all that is seen

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    this.maps = new Layers(renderer, gl.RGBA16UI, SIDE / 2, LAYERS);
    this.work = new Layers(renderer, gl.DEPTH_COMPONENT16, SIDE, 1);
    this.cells = new Layers(renderer, gl.RGBA16UI, SIDE / CELL, LAYERS);
    this.before = new Layers(renderer, gl.RGBA16UI, SIDE / CELL, 1);
    this.figures = new Figures(renderer, this.patches);

    SHADOW_MAPS.shadowMaps.value = this.maps.texture;
    SHADOW_MAPS.shadowCells.value = this.cells.texture;
    const { maps, finer } = this.cellsOf.uniforms;
    maps.value = this.maps.texture;
    finer.value = this.before.texture;
  }

  /** To compile its shaders ahead. */
  get standIns(): Mesh[] {
    const quads = this.shades.flatMap(({ quads }) => quads.map(({ material }) => material));
    return [...this.painter.standIns, ...[this.packSun, this.packLamp, this.cellsOf, ...quads].map(standIn), ...this.figures.standIns];
  }

  /** Whatever casts a shadow by now belongs to the level: it is drawn once, and again when it has moved. */
  settle(scene: Scene, bounds: Box3): void {
    scene.traverse((part) => {
      if (part.castShadow) this.fixed.add(part);
    });
    this.bounds = bounds;
  }
  private bounds?: Box3;

  /** `solids` is what casts shadows. `SCREEN` has to know the picture by now. */
  render(solids: Mesh[], lamps: PointLight[], camera: PerspectiveCamera, sun: DirectionalLight, player: Vector3): void {
    const { renderer } = this;
    const { autoClear } = renderer;
    renderer.autoClear = false;
    const lively = this.collect(solids);
    this.drawSun(sun, player);
    this.drawLamps(lamps);
    this.shadeAll();
    this.figures.render(lively, lamps.slice(0, LAMPS), camera, this.sunWay, (lamp, point) => this.sees(lamp, point), this.roughs[1].texture, this.open!);
    renderer.setRenderTarget(null);
    renderer.autoClear = autoClear;
  }

  /** What the still maps leave open, for the whole screen. */
  private shadeAll(): void {
    const { renderer } = this;
    const { width, height } = SCREEN.aheadMap.value!.image as { width: number; height: number };
    if (this.open?.side !== width || this.open.height !== height) {
      this.open?.dispose();
      this.open = new Layers(renderer, renderer.getContext().RGBA8, width, 4, { height, together: true });
      OPEN.openMap.value = this.open.texture;
    }
    this.shades.forEach(({ step, quads }, i) => {
      const last = this.roughs[i - 1];
      if (step === 1) this.open!.aim();
      else {
        this.roughs[i].setSize(Math.ceil(width / step), Math.ceil(height / step)); // does nothing when it is that size
        renderer.setRenderTarget(this.roughs[i]);
      }
      if (last) renderer.clear(false, true, false);
      for (const quad of quads) {
        if (last) (quad.material as ShaderMaterial).uniforms.roughMap.value = last.texture;
        quad.render(renderer);
      }
    });
  }

  /** Into the last part of `OPEN`: how much light from all around every pixel gets, which `quad` multiplies into the alpha of the third layer. */
  addAround(quad: FullScreenQuad): void {
    const { autoClear } = this.renderer;
    this.renderer.autoClear = false;
    this.open!.aim();
    quad.render(this.renderer);
    this.renderer.autoClear = autoClear;
    this.renderer.setRenderTarget(null);
  }

  /** Finds what stands still, and returns what moves: also a door or a lift on its way, or every map would be drawn again in every frame. */
  private collect(solids: Mesh[]): Mesh[] {
    const lively: Mesh[] = [];
    for (const still of this.stills.values()) still.seen = false;
    for (const part of solids) {
      if ((part.material as Material).name === 'lamp') continue; // or it would stand in its own light
      if (!this.fixed.has(part) && !part.userData.still) {
        lively.push(part);
        continue;
      }
      let still = this.stills.get(part);
      if (!still) {
        this.stills.set(part, (still = { part, at: part.matrixWorld.clone(), ball: new Sphere(), seen: true, moving: 0 }));
        this.stand(still);
      }
      still.seen = true;
      if (!still.at.equals(part.matrixWorld)) {
        if (!still.moving) this.forget(still.ball);
        still.at.copy(part.matrixWorld);
        still.moving = 10;
      } else if (still.moving && !--still.moving) this.stand(still);
      if (still.moving) lively.push(part);
    }
    for (const [part, still] of this.stills) {
      if (still.seen) continue;
      this.forget(still.ball);
      this.stills.delete(part);
    }
    return lively;
  }

  private stand({ part, at, ball }: Still): void {
    part.geometry.boundingSphere ?? part.geometry.computeBoundingSphere();
    this.forget(ball.copy(part.geometry.boundingSphere!).applyMatrix4(at));
  }

  /** Something still has moved here: the maps that show it are old. */
  private forget(moved: Sphere): void {
    for (const at of this.sunDrawn) at.x = NaN;
    for (const [lamp, { at }] of this.drawn) if (moved.distanceToPoint(at) < lamp.distance) this.drawn.delete(lamp);
  }

  private drawSun(sun: DirectionalLight, player: Vector3): void {
    const { sunEye } = this;
    const along = new Vector3().subVectors(sun.target.position, sun.position).normalize();
    if (along.distanceTo(this.sunWay) > 1e-6) {
      this.sunWay.copy(along);
      this.forget(new Sphere());
      sunEye.quaternion.copy(turnTo(along, new Vector3(0, 1, 0)));
      const basis = new Matrix3().setFromMatrix4(new Matrix4().makeRotationFromQuaternion(sunEye.quaternion)).transpose();
      SHADOW_MAPS.sunTurn.value.set(1, 0, 0, 0, 1, 0, 0, 0, -1).multiply(basis);
      if (this.bounds) {
        const { min, max } = this.bounds;
        const ends = Array.from({ length: 8 }, (_, i) => place.set(i & 1 ? min.x : max.x, i & 2 ? min.y : max.y, i & 4 ? min.z : max.z).dot(along));
        const start = Math.min(...ends) - 2;
        this.range[0].set(start, Math.max(...ends) + 2 - start);
      }
    }
    const turned = place.copy(player).applyMatrix3(SHADOW_MAPS.sunTurn.value);
    const middle = SHADOW_MAPS.sunMiddle.value.set(turned.x, turned.y);
    SHADOW_MAPS.sunTexel.value = SHADOWS.texel;
    SHADOW_MAPS.sunSpread.value = Math.tan(SHADOWS.sunSize / 2) * SOFTER;

    const { shift, from, to, range: toOurs } = this.cellsOf.uniforms;
    from.value.set(0, 0);
    let anew = false;
    for (let level = 0; level < LEVELS; level++) {
      const texel = SHADOWS.texel * 2 ** level;
      const [x, y] = middle.toArray().map((at) => Math.round(at / (STEP * texel)) * STEP * texel);
      const range = this.range[level < 4 ? 0 : 1];
      const [info, last] = [SHADOW_MAPS.sunLevels.value[level], SHADOW_MAPS.sunLevels.value[level - 1]];
      info.set(x, y, range.x, 1 / range.y);
      if (!this.sunDrawn[level].equals(info)) {
        this.sunDrawn[level].copy(info);
        anew = true; // for the rougher levels too, their cells look into this one
        const half = (SIDE / 2) * texel;
        Object.assign(sunEye, { left: -half, right: half, top: half, bottom: -half, near: 0, far: range.y });
        sunEye.updateProjectionMatrix();
        sunEye.position.set(x, y, -range.x).applyQuaternion(sunEye.quaternion);
        sunEye.updateMatrixWorld();
        this.work.aim();
        this.renderer.clear(false, true, false);
        this.painter.draw(this.renderer, this.standing(), sunEye);
        this.pack(this.packSun, level, WHOLE);
      }
      if (!anew) continue;
      to.value.setScalar(last ? SIDE / CELL : 0);
      if (last) {
        const edge = SIDE / CELL / 2;
        const cell = texel * CELL;
        shift.value.set((x - last.x) / (cell / 2) - edge, (y - last.y) / (cell / 2) - edge).round();
        toOurs.value.set(info.w / last.w, (last.z - info.z) * info.w);
        this.cells.copyTo(this.before, level - 1);
      }
      this.gather(level, WHOLE);
    }
  }

  private drawLamps(lamps: PointLight[]): void {
    const { drawn, lampEye, work, renderer } = this;
    const count = (SHADOW_MAPS.lampCount.value = Math.min(lamps.length, LAMPS)); // shortcut: the eleventh lamp of a level casts no shadow, raise LAMPS then
    for (let i = 0; i < count; i++) {
      const lamp = lamps[i];
      const now = lamp.getWorldPosition(new Vector3());
      let known = drawn.get(lamp);
      if (known?.layer !== LEVELS + i) { // or another lamp went out of sight, and this one has moved up in the list
        drawn.set(lamp, (known = { at: now.clone(), layer: LEVELS + i }));
        lampEye.position.copy(now);
        lampEye.far = lamp.distance;
        lampEye.updateProjectionMatrix();
        work.aim();
        renderer.clear(false, true, false);
        FACES.forEach(({ turn }, face) => {
          lampEye.quaternion.copy(turn);
          lampEye.updateMatrixWorld();
          work.aim({ left: (face % 3) * FACE, bottom: Math.floor(face / 3) * FACE, across: FACE, up: FACE });
          this.painter.draw(renderer, this.standing(), lampEye);
        });
        this.finishLamp(LEVELS + i);
        this.learn(LEVELS + i, known);
      }
      const { at } = known;
      SHADOW_MAPS.lampPlaces.value[i].set(at.x, at.y, at.z, lamp.distance);
      SHADOW_MAPS.lampDrift.value[i].set(now.x - at.x, now.y - at.y, now.z - at.z, sizeOf(lamp));
      SHADOW_MAPS.lampLayers.value[i] = LEVELS + i;
    }
  }

  /** Reads a small size of a lamp's map, without waiting for the card: some frames later it is there. */
  private learn(layer: number, known: { depths?: Uint16Array }): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const [width, height] = [(3 * SMALL) / 2, SMALL];
    const buffer = gl.createBuffer();
    this.maps.aim({ layer });
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
    gl.bufferData(gl.PIXEL_PACK_BUFFER, width * height * 8, gl.STREAM_READ);
    gl.readPixels((FACE * 3 - (FACE * 6) / SMALLER) / 2, FACE, width, height, gl.RGBA_INTEGER, gl.UNSIGNED_SHORT, 0);
    gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
    const done = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0)!;
    const look = () => {
      if (gl.clientWaitSync(done, 0, 0) === gl.TIMEOUT_EXPIRED) return void setTimeout(look, 10);
      gl.deleteSync(done);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, buffer);
      known.depths = new Uint16Array(width * height * 4);
      gl.getBufferSubData(gl.PIXEL_PACK_BUFFER, 0, known.depths);
      gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null);
      gl.deleteBuffer(buffer);
    };
    setTimeout(look, 30);
  }

  /** Does anything of a lamp get past the level to about this place? Yes, as long as nobody knows. */
  private sees(lamp: PointLight, point: Vector3): boolean {
    const { at, depths } = this.drawn.get(lamp)!;
    if (!depths) return true;
    // Asked some thousand times in a frame, so nothing new is made here.
    place.subVectors(point, at);
    const a = Math.abs(place.x), b = Math.abs(place.y), c = Math.abs(place.z);
    const axis = a >= b && a >= c ? 0 : b >= c ? 1 : 2;
    const face = axis * 2 + (place.getComponent(axis) < 0 ? 1 : 0);
    const { along, side, up } = FACES[face];
    const ahead = place.dot(along);
    const far = lamp.distance;
    if (ahead <= NEAR) return true;
    const mine = ((far / (far - NEAR)) * (1 - NEAR / ahead) - 0.002) * 65535;
    const u = Math.floor(((place.dot(side) / ahead / WIDER + 1) * SMALL) / 2);
    const v = Math.floor(((place.dot(up) / ahead / WIDER + 1) * SMALL) / 2);
    for (let j = v - 1; j <= v + 1; j++) for (let i = u - 1; i <= u + 1; i++) {
      const across = MathUtils.clamp(i, 0, SMALL - 1) + (face % 3) * SMALL;
      const high = MathUtils.clamp(j, 0, SMALL - 1) + Math.floor(face / 3) * SMALL;
      if (depths[((high >> 1) * ((3 * SMALL) / 2) + (across >> 1)) * 4 + (across & 1) + (high & 1) * 2] >= mine) return true;
    }
    return false;
  }

  /** From where it was drawn to its own layer, with the smaller sizes and the cells. */
  private finishLamp(layer: number): void {
    const { shift, to, range } = this.cellsOf.uniforms;
    range.value.set(1, 0);
    const sizes = Array.from({ length: SIZES }, (_, size) => ({ x: size && 3 - 6 / 2 ** size, y: size && 2, scale: 2 ** size }));
    const all = sizes.map(({ x, y, scale }) => [x / 3, y / 3, 1 / scale, 2 / 3 / scale]);
    this.pack(this.packLamp, layer, all);
    sizes.forEach(({ x, y }, size) => {
      const [left, bottom] = [(x * FACE) / CELL, (y * FACE) / CELL];
      const last = sizes[size - 1];
      to.value.setScalar(last ? SIDE / CELL : 0);
      if (last) {
        shift.value.set((last.x * FACE) / CELL - 2 * left, (last.y * FACE) / CELL - 2 * bottom);
        this.cells.copyTo(this.before, layer);
      }
      this.gather(layer, [all[size]]);
    });
  }

  private pack(how: ShaderMaterial, layer: number, patches: number[][]): void {
    how.uniforms.from.value = this.work.texture;
    this.maps.aim({ layer });
    this.patches.paint(this.renderer, how, patches);
  }

  private gather(layer: number, patches: number[][]): void {
    this.cellsOf.uniforms.layer.value = layer;
    this.cells.aim({ layer });
    this.patches.paint(this.renderer, this.cellsOf, patches);
  }

  private standing(): Mesh[] {
    return [...this.stills.values()].filter(({ moving }) => !moving).map(({ part }) => part);
  }
}
