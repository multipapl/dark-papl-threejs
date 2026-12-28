import {
  AlwaysDepth, BufferAttribute, Camera, DoubleSide, DynamicDrawUsage, ExternalTexture, Frustum, GLSL3, InstancedBufferAttribute, InstancedBufferGeometry, MathUtils, Matrix3, Matrix4, Mesh, MeshBasicMaterial, NearestFilter, NoBlending, OrthographicCamera, PerspectiveCamera, PointLight, Quaternion, RGBAIntegerFormat, Scene,
  ShaderChunk, ShaderMaterial, SkinnedMesh, Sphere, UnsignedIntType, Vector2, Vector3, Vector4, WebGLRenderTarget,
  type Box3, type DirectionalLight, type Material, type Object3D, type Texture, type WebGLProgramParametersWithUniforms, type WebGLRenderer,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { SHADOWS } from '../config.ts';
import { Painter } from './painter.ts';

/**
 * The shadows of the sun and of every lamp, in one array of depth maps. Each layer is SIDE texels wide:
 * - the first `LEVELS` are the sun: squares around the player, each with twice the texel of the one before;
 * - then one for each lamp with what stands still, drawn once;
 * - then `LIVELY` more for the lamps that somebody moves by, drawn in every frame over a copy of the still one.
 * A lamp's layer holds the six sides of a cube, and under them the same sides again and again in half the size.
 * Four depths lie in one texel of the texture, so that the shaders read four at once.
 *
 * The edge is worked out and not guessed: a texel of the map hides exactly that part of the light which it covers as seen from
 * the surface, so an edge is sharp where things touch and softens with the distance. No noise anywhere. To make it cheap,
 * `cells` knows for each 8 x 8 texels whether they are one plane, or how near and how far they reach. Most of the picture is
 * decided by four of those, only the soft edges read the map itself.
 *
 * All of it is worked out once for each place of a picture of half the size (`shade`), what is open of every light in one texture,
 * and the materials read only that: an edge is never thinner than some pixels of the screen, so nothing is lost.
 */
const SIDE = 2304;
const FACE = 768;
const CELL = 8; // texels
const REACH = 4; // texels an edge is softened over at most, half a cell; one map further there are half as many
const LEVELS = 7;
const SIZES = 5; // of a lamp's sides, each half of the one before
const LAMPS = 10;
const LIVELY = 4;
const LAYERS = LEVELS + LAMPS + LIVELY;
const STEP = 288; // texels a level of the sun moves by at once, a whole number of cells of the next level too
const INSIDE = SIDE / 2 - STEP / 2 - CELL; // texels from the player to where a level surely ends
const WIDER = 96 / 84; // a side of the cube sees a little more than its 90 degrees, so an edge can be softened across the border
const NEAR = 0.15;
// Whoever moves farther away than that is drawn anew in every second frame only: from this level of the sun, 9 m, and from the third nearest lamp.
const [FAR_LEVEL, FAR_LAMP] = [2, 2];

/** The six ways a lamp looks: along, and what is up. The shader has the same in `lampAt`. */
const FACES = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]].map((way) => {
  const along = new Vector3().fromArray(way);
  const up = new Vector3(0, way[1] ? 0 : 1, way[1] ? 1 : 0);
  return { along, up, side: new Vector3().crossVectors(along, up), turn: turnTo(along, up) };
});

function turnTo(along: Vector3, up: Vector3): Quaternion {
  return new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(new Vector3(), along, up));
}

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

/** What the materials read: how much of each light every place of the screen gets, eight bits for each of the root of it, or a soft edge in the dark would show steps, the sun last. In what is left: how far that place is and which way it faces. */
export const OPEN = {
  openMap: { value: null as Texture | null },
};

const READ = /* glsl */ `
  #define SHADOW_BIAS (3.0 / 65535.0)
  uniform highp usampler2DArray shadowMaps;
  uniform mat3 sunTurn;
  uniform vec4 sunLevels[${LEVELS}];
  uniform vec2 sunMiddle;
  uniform float sunTexel;
`;

/** A cell as numbers: a plane (its depth in the middle, its slopes, 1), or the nearest, the farthest, the nearest of the farther half, and 0. */
const CELLS = /* glsl */ `
  vec4 readCell(highp usampler2DArray cells, ivec3 at) {
    uvec4 c = texelFetch(cells, at, 0);
    if (c.w < 32768u) return vec4(vec3(c.xyz) / 65535.0, 0.0);
    return vec4((float(c.x) + float(c.w & 32767u) / 32768.0) / 65535.0, (vec2(c.yz) / 32.0 - 1024.0) / 65535.0, 1.0);
  }`;

/** For the haze: is the sun seen from this point in the air? */
export const SUN_REACHES = /* glsl */ `
  ${READ}
  float sunReaches(vec3 place) {
    vec3 p = sunTurn * place;
    vec2 aside = abs(p.xy - sunMiddle) / sunTexel;
    int level = clamp(int(ceil(log2(max(aside.x, aside.y) / ${INSIDE}.0))), 2, ${LEVELS - 1});
    vec4 l = sunLevels[level];
    vec2 at = (p.xy - l.xy) / (sunTexel * exp2(float(level))) + ${SIDE / 2}.0;
    return step((p.z - l.z) * l.w, float(texelFetch(shadowMaps, ivec3(clamp(ivec2(at) / 2, 0, ${SIDE / 2 - 1}), level), 0)[(int(at.x) & 1) + (int(at.y) & 1) * 2]) / 65535.0 + SHADOW_BIAS);
  }`;

const LIGHTS = /* glsl */ `
  ${READ}
  ${CELLS}
  uniform highp usampler2DArray shadowCells;
  uniform float sunSpread;
  uniform int lampCount;
  uniform vec4 lampPlaces[${LAMPS}];
  uniform vec4 lampDrift[${LAMPS}];
  uniform int lampLayers[${LAMPS}];

  #define STEEP 4.0
  #define AWAY 0.3 // round things are shaded as lit a little further than their flat sides
  // One place in one map, everything in its texels.
  struct Spot {
    ivec3 corner; // of the part of the layer, and the layer
    int size;
    vec2 at, slope; // slope: how the depth of the lit surface goes on to the sides
    float depth, spread, least; // spread: how much softer the edge gets with the depth between, least: how sharp it can be
    vec2 drift, middle; // middle: of a texel, where its depth was taken
    float steep; // how much the depth may change in a texel where two lit walls meet
  };

  Spot sunAt(int level, vec3 p, vec2 slope, float least) {
    vec4 l = sunLevels[level];
    float texel = sunTexel * exp2(float(level));
    return Spot(ivec3(0, 0, level), ${SIDE}, (p.xy - l.xy) / texel + ${SIDE / 2}.0, slope * texel * l.w, (p.z - l.z) * l.w, sunSpread / (l.w * texel), least / texel, vec2(0.0), vec2(0.5), STEEP * texel * l.w);
  }

  Spot lampAt(int size, int lamp, int face, vec3 q, vec3 n, vec3 drift) {
    int small = ${FACE} / size;
    ivec2 corner = ivec2(face % 3, face / 3) * size + (small == 1 ? ivec2(0) : ivec2(${FACE * 3} - ${FACE * 6} / small, ${FACE * 2}));
    float far = lampPlaces[lamp].w, b = far * ${NEAR} / (far - ${NEAR}), texels = float(size) * ${0.5 / WIDER};
    float plane = dot(n, q);
    plane = (plane < 0.0 ? -1.0 : 1.0) * max(abs(plane), 0.01);
    return Spot(ivec3(corner, lampLayers[lamp]), size, q.xy / q.z * texels + float(size) * 0.5, -b * n.xy / (plane * texels), far / (far - ${NEAR}) - b / q.z,
      lampDrift[lamp].w / b * texels, 2.5 / float(small), drift.xy / b * texels, vec2(0.5 + (small == 1 ? 0.0 : 0.5 / float(small))), STEEP * b / (q.z * texels));
  }

  // How far before the surface something within this reach can lie at most, if nearer than the limit, and at least.
  vec2 inFront(Spot s, vec4 cells[4], ivec2 first, float reach, float limit) {
    vec2 found = vec2(-1.0, 1.0);
    for (int i = 0; i < 4; i++) {
      vec2 corner = vec2(first + ivec2(i & 1, i >> 1)) * ${CELL}.0;
      vec2 from = max(corner, s.at - reach), to = min(corner + ${CELL}.0, s.at + reach);
      if (from.x > to.x || from.y > to.y) continue;
      vec4 c = cells[i];
      bool flat_ = c.w > 0.5;
      vec2 middle = (from + to) * 0.5;
      if (flat_) c.x += dot(c.yz, middle - corner - ${CELL / 2}.0);
      float here = s.depth + dot(s.slope, middle - s.at);
      float change = dot(abs(s.slope - (flat_ ? c.yz : vec2(0.0))), to - from) * 0.5, most = here + change - c.x;
      // The nearer half may be left out only when all of it is beyond the limit.
      if (!flat_ && here - change - (c.x + c.y) * 0.5 > limit) most = here + change - c.z;
      found.x = max(found.x, min(most, limit));
      found.y = min(found.y, here - change - (flat_ ? c.x : c.y));
    }
    return found;
  }

  // The part of the light that is hidden by what lies between these two distances before the surface, and the part that is covered
  // by anything at all, as wide as the edge can be. Last, whether something lies nearer than that.
  vec3 hiddenBy(Spot s, float reach, float from, float to) {
    ivec2 first = ivec2(floor((s.at - reach) * 0.5)), last = ivec2(floor((s.at + reach) * 0.5));
    float hidden = 0.0, all_ = 0.0, open = 0.0, nearer = 0.0;
    for (int y = first.y; y <= last.y; y++) for (int x = first.x; x <= last.x; x++) {
      vec4 depth = vec4(texelFetch(shadowMaps, ivec3(s.corner.xy / 2 + clamp(ivec2(x, y), ivec2(0), ivec2(s.size / 2 - 1)), s.corner.z), 0)) / 65535.0;
      vec4 right = float(x * 2) + s.middle.x - s.at.x + vec4(0.0, 1.0, 0.0, 1.0), up = float(y * 2) + s.middle.y - s.at.y + vec4(0.0, 0.0, 1.0, 1.0);
      vec4 between = s.depth + s.slope.x * right + s.slope.y * up - depth, away = right * right + up * up;
      vec4 weight = max(1.0 - away / (reach * reach), 0.0);
      all_ += dot(weight, vec4(1.0));
      open += dot(weight, step(between, vec4(SHADOW_BIAS)));
      // An edge is never sharper than some texels, so the lit wall of an inner corner would darken the other one: that is what is too far aside.
      vec4 counts = step(from + 1e-9, between) * step(between, vec4(to)) * step(away * s.steep * s.steep, between * between);
      nearer += dot(step(SHADOW_BIAS, between), step(between, vec4(from)));
      vec4 r = clamp(s.spread * between, max(s.least, 2.0), ${REACH.toFixed(1)});
      right -= s.drift.x * between;
      up -= s.drift.y * between;
      hidden += dot(counts * max(1.0 - (right * right + up * up) / (r * r), 0.0) / (r * r), min(between / SHADOW_BIAS - 1.0, 1.0));
    }
    return vec3(vec2(hidden * reach * reach, all_ - open) / all_, nearer); // by what all of the light comes to in these very texels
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
  void openLights(vec3 place, vec3 side) {
    // Which of them have to be looked at. No shadow is thinner than twice the least edge, so none can hide between places nearer
    // to each other than that.
    uint todo = 0u;
    vec3 sunPlace = sunTurn * place, sunSide = sunTurn * side;
    vec2 aside = abs(sunPlace.xy - sunMiddle) / sunTexel;
    float away = max(aside.x, aside.y) / ${INSIDE}.0;
    float sunLeast = 2.5 * sunTexel * max(1.0, 2.0 * away); // reaches what the next level can do just where that takes over: no seam
    int sunFirst = max(int(ceil(log2(away))), 0);
    if (sunFirst < 4 && (sunPlace.z - sunLevels[0].z) * sunLevels[0].w > 1.0) sunFirst = 4; // the mountains around
    if (sunSide.z <= AWAY) {
      if (sunFirst >= ${LEVELS}) put(${LAMPS}, 1.0);
      else if ((known >> ${LAMPS} & 1u) == 1u && apart < 1.9 * sunLeast) taken |= 1u << ${LAMPS};
      else todo |= 1u << ${LAMPS};
    }
    for (int i = 0; i < lampCount; i++) {
      vec3 d = place - lampPlaces[i].xyz, a = abs(d);
      float far = dot(d, d), ahead = max(max(a.x, a.y), a.z);
      if (far > lampPlaces[i].w * lampPlaces[i].w || dot(d, side) > AWAY * sqrt(far)) continue;
      if (ahead < ${NEAR}) put(i, 1.0);
      else if ((known >> i & 1u) == 1u && apart < 1.9 * 2.5 * ahead * ${((2 * WIDER) / FACE).toFixed(6)}) taken |= 1u << i;
      else todo |= 1u << i;
    }

    // One loop for all of them: the card works on many places at once, and so none waits for the slowest at every light.
    bool sun = false, fresh = true;
    int slot = 0, face = 0, level = 0, first = 0;
    vec3 p = vec3(0.0), n = vec3(0.0), drift = vec3(0.0);
    vec2 slope = vec2(0.0);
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
          slope = -n.xy / (n.z < 0.0 ? min(n.z, -0.02) : max(n.z, 0.02));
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

      // From the roughest map down to the one that fits how soft the edge can be here. What is far too near to the surface for
      // that one, a foot in the edge of a tower's shadow, is left for another turn with finer maps.
      Spot s;
      if (sun) s = sunAt(level, p, slope, sunLeast);
      else s = lampAt(${FACE} >> level, slot, face, p, n, drift);
      float scale = sun ? sunLevels[level].w : 1.0;
      bool all_ = limit == 1e9;
      vec4 cells[4];
      ivec2 corner = ivec2(floor(s.at / ${CELL}.0 - 0.5));
      for (int i = 0; i < 4; i++) cells[i] = readCell(shadowCells, ivec3(s.corner.xy / ${CELL} + clamp(corner + ivec2(i & 1, i >> 1), ivec2(0), ivec2(s.size / ${CELL} - 1)), s.corner.z));
      // First as wide as an edge can be, then only as wide as it is with what that has found.
      #define WIDE(far) max(s.spread * far, s.least) + length(s.drift) * far
      vec2 front = inFront(s, cells, corner, ${REACH.toFixed(1)}, limit * scale);
      front = inFront(s, cells, corner, clamp(WIDE(max(front.x, 0.0)), 2.0, ${REACH.toFixed(1)}), limit * scale);
      if (front.x < 1.6 * SHADOW_BIAS) fresh = true;
      else if (all_ && front.y > 2.0 * SHADOW_BIAS) {
        hidden = 1.0;
        fresh = true;
      } else {
        float reach = WIDE(front.x);
        int finer = clamp(int(floor(log2(${REACH.toFixed(1)} / reach))), 0, level - first);
        if (finer > 0) level -= finer;
        else {
          float near = level > first ? ${(REACH / 2).toFixed(1)} / s.spread : SHADOW_BIAS;
          vec3 part = hiddenBy(s, clamp(reach, 2.0, ${REACH.toFixed(1)}), near, limit * scale);
          hidden += part.x;
          // Between two things at different depths the map knows of a gap that is not there: what is covered all around is dark.
          if (all_) covered = part.y * 4.0 - 3.0;
          // Only near the finest map: a rough one may have missed a blade, and does not show who moves.
          if (near == SHADOW_BIAS || max(hidden, covered) >= 1.0 || part.z == 0.0 && level <= first + 2) fresh = true;
          limit = near / scale;
          level--;
        }
      }
      if (fresh) put(slot, 1.0 - max(hidden, covered));
    }
  }
`;

/**
 * Works it out for a picture of half the size, from its depth. First only for every second place each way (`rough`), then for all:
 * a light that is nearly the same in the four places around, on the same flat surface, is so between them too.
 */
const makeShade = (rough: boolean) => new ShaderMaterial({
  glslVersion: GLSL3,
  depthTest: false,
  depthWrite: false,
  blending: NoBlending,
  uniforms: { ...SHADOW_MAPS, depthMap: { value: null }, facingMap: { value: null }, roughMap: { value: null }, fromClip: { value: new Matrix4() }, toWorld: { value: new Matrix4() } },
  vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
  fragmentShader: /* glsl */ `
    ${LIGHTS}
    uniform highp sampler2D depthMap;
    uniform highp sampler2D facingMap;
    uniform highp usampler2D roughMap;
    uniform mat4 fromClip, toWorld;
    out highp uvec4 result;

    vec3 placeAt(ivec2 at, float depth) {
      vec4 p = fromClip * vec4(vec3((vec2(at) + 0.5) / vec2(textureSize(depthMap, 0)), depth) * 2.0 - 1.0, 1.0);
      return p.xyz / p.w;
    }

    void main() {
      ivec2 at = ivec2(gl_FragCoord.xy)${rough ? ' * 2' : ''};
      result = uvec4(0u);
      float depth = texelFetch(depthMap, at, 0).r;
      if (depth == 1.0) return;
      ${rough ? '' : `ivec2 corner = at / 2, part = at & 1;
      uvec4 a = texelFetch(roughMap, corner, 0);
      if (part == ivec2(0)) {
        result = a;
        return;
      }`}
      vec3 p = placeAt(at, depth);
      vec3 facing = texelFetch(facingMap, at, 0).xyz;
      // The way it faces laid flat, as an octahedron.
      vec3 thin = facing / (abs(facing.x) + abs(facing.y) + abs(facing.z));
      vec2 flat_ = thin.z < 0.0 ? (1.0 - abs(thin.yx)) * mix(vec2(-1.0), vec2(1.0), step(0.0, thin.xy)) : thin.xy;
      uvec2 way = min(uvec2(flat_ * 127.5 + 128.0), 255u);
      result.w = uint(clamp((log2(-p.z) + 4.0) / 16.0, 0.0, 1.0) * 65535.0) | way.x << 16 | way.y << 24;
      uvec4 bits = uvec4(0u, 8u, 16u, 24u);
      ${rough ? '' : 'vec4 between[3] = vec4[3](vec4(0.0), vec4(0.0), vec4(0.0));'}
      ${rough ? '' : `if (all(lessThan(corner + 1, textureSize(roughMap, 0)))) {
        uvec4 b = texelFetch(roughMap, corner + ivec2(1, 0), 0), c = texelFetch(roughMap, corner + ivec2(0, 1), 0), d = texelFetch(roughMap, corner + 1, 0);
        uvec4 sides = uvec4(a.w, b.w, c.w, d.w);
        if (all(equal(sides >> 16u, uvec4(result.w >> 16u)))) {
          vec4 far = exp2(vec4(sides & 65535u) / 65535.0 * 16.0 - 4.0), near = 1.0 / far;
          vec2 half_ = vec2(part) * 0.5;
          float here = mix(mix(near.x, near.y, half_.x), mix(near.z, near.w, half_.x), half_.y); // a flat surface is straight in this
          if (abs(here * -p.z - 1.0) < 0.001) {
            vec2 pixel = 4.0 * vec2(fromClip[0][0], fromClip[1][1]) / vec2(textureSize(depthMap, 0));
            // The longer side of the four: what is wider than that cannot pass between them.
            vec2 most = vec2(max(abs(far.x - far.y), abs(far.z - far.w)), max(abs(far.x - far.z), abs(far.y - far.w)));
            apart = sqrt(max(dot(vec2(pixel.x * far.x, most.x), vec2(pixel.x * far.x, most.x)), dot(vec2(pixel.y * far.x, most.y), vec2(pixel.y * far.x, most.y))));
            ${['x', 'y', 'z'].map((part, k) => `{
              vec4 a_ = vec4((uvec4(a.${part}) >> bits) & 255u), b_ = vec4((uvec4(b.${part}) >> bits) & 255u), c_ = vec4((uvec4(c.${part}) >> bits) & 255u), d_ = vec4((uvec4(d.${part}) >> bits) & 255u);
              vec4 off = max(max(a_, b_), max(c_, d_)) - min(min(a_, b_), min(c_, d_));
              between[${k}] = mix(mix(a_, b_, half_.x), mix(c_, d_, half_.x), half_.y);
              known |= (off.x < 40.0 ? 1u : 0u) << ${k * 4} | (off.y < 40.0 ? 2u : 0u) << ${k * 4} | (off.z < 40.0 ? 4u : 0u) << ${k * 4} | (off.w < 40.0 ? 8u : 0u) << ${k * 4};
            }`).join('\n            ')}
          }
        }
      }`}
      openLights((toWorld * vec4(p, 1.0)).xyz, mat3(toWorld) * facing);
      ${rough ? 'result.xyz = bytes;' : ['x', 'y', 'z'].map((part, k) => `{
        uvec4 where = (uvec4(taken) >> uvec4(${[0, 1, 2, 3].map((i) => `${k * 4 + i}u`)})) & 1u, more = where * uvec4(between[${k}] + 0.5) << bits;
        result.${part} = bytes.${part} | more.x | more.y | more.z | more.w;
      }`).join('\n      ')}
    }`,
});

// A lamp is not a point: right beside one three.js burns the wall to white. From a metre away on nothing changes.
const SOFT_LIGHTS = ShaderChunk.lights_pars_begin.replace('1.0 / max( pow( lightDistance, decayExponent ), 0.01 )', '1.0 / ( pow( lightDistance, decayExponent ) + 0.25 )');

/** Puts these shadows into a standard material, in place of those of three.js. */
export function castOn(shader: WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, OPEN);
  const lights = ShaderChunk.lights_fragment_begin
    .replace('getPointLightInfo( pointLight, geometryPosition, directLight );', `$&\n#if UNROLLED_LOOP_INDEX < ${LAMPS}\n\t\tdirectLight.color *= open_[ UNROLLED_LOOP_INDEX / 4 ][ UNROLLED_LOOP_INDEX % 4 ];\n\t\t#endif`)
    .replace('getDirectionalLightInfo( directionalLight, directLight );', `$&\ndirectLight.color *= open_[${LAMPS >> 2}][${LAMPS & 3}];`);
  shader.fragmentShader = shader.fragmentShader.replace('#include <common>', `
    ivec2 around[4]; // the four places of the smaller picture around this one,
    float counts[4]; // and how much they count: only where this very surface goes on
    #include <common>`).replace('#include <lights_pars_begin>', `${SOFT_LIGHTS}
    uniform highp usampler2D openMap;
    vec4 open_[3];
    void lookAround() {
      vec3 facing = normalize(cross(dFdx(vViewPosition), dFdy(vViewPosition)));
      vec2 at = gl_FragCoord.xy * 0.5 - 0.5, part = fract(at), slope = vec2(dFdx(vViewPosition.z), dFdy(vViewPosition.z));
      ivec2 corner = ivec2(floor(at)), last = textureSize(openMap, 0) - 1;
      float all_ = 0.0;
      for (int i = 0; i < 3; i++) open_[i] = vec4(0.0);
      for (int i = 0; i < 4; i++) {
        ivec2 side = ivec2(i & 1, i >> 1);
        around[i] = clamp(corner + side, ivec2(0), last);
        uvec4 four = texelFetch(openMap, around[i], 0);
        float deep = exp2(float(four.w & 65535u) / 65535.0 * 16.0 - 4.0);
        vec3 there = vec3(vec2(uvec2(four.w >> 16u, four.w >> 24u) & 255u) / 127.5 - 1.0, 0.0);
        there.z = 1.0 - abs(there.x) - abs(there.y);
        there.xy -= sign(there.xy) * max(-there.z, 0.0);
        float off = abs(deep - vViewPosition.z - dot(slope, (vec2(side) - part) * 2.0)) / vViewPosition.z;
        vec2 near = mix(1.0 - part, part, vec2(side));
        counts[i] = (near.x * near.y + 0.001) / (0.001 + off) * (pow(max(dot(normalize(there), facing), 0.0), 8.0) + 0.001);
        all_ += counts[i];
        for (int k = 0; k < 3; k++) {
          vec4 roots = vec4((uvec4(four[k]) >> uvec4(0u, 8u, 16u, 24u)) & 255u) / 255.0;
          open_[k] += roots * roots * counts[i];
        }
      }
      for (int i = 0; i < 4; i++) counts[i] /= all_;
      for (int i = 0; i < 3; i++) open_[i] /= all_;
    }`).replace('#include <lights_fragment_begin>', `lookAround();\n${lights}`);
}

export const PATCH = 'in vec4 patch_; void main() { gl_Position = vec4((patch_.xy + position.xy * patch_.zw) * 2.0 - 1.0, 0.0, 1.0); }';

/**
 * Copies depth, from a map to draw in or from the packed ones. Not with `blitFramebuffer`: through ANGLE and D3D11 whoever reads the
 * copy in the same frame gets the old depth about every second time.
 */
const makeCopy = (packed: boolean) => new ShaderMaterial({
  glslVersion: GLSL3,
  colorWrite: false,
  depthFunc: AlwaysDepth,
  uniforms: { from: { value: null }, layer: { value: 0 } },
  vertexShader: PATCH,
  fragmentShader: /* glsl */ `
    uniform highp ${packed ? 'usampler2DArray' : 'sampler2DArray'} from;
    uniform int layer;
    void main() {
      ivec2 at = ivec2(gl_FragCoord.xy);
      gl_FragDepth = ${packed ? 'float(texelFetch(from, ivec3(at / 2, layer), 0)[(at.x & 1) + (at.y & 1) * 2]) / 65535.0' : 'texelFetch(from, ivec3(at, layer), 0).r'};
    }`,
});

/** Packs four depths into one texel, for a lamp also the smaller sizes of its sides. */
const makePack = () => new ShaderMaterial({
  glslVersion: GLSL3,
  depthTest: false,
  depthWrite: false,
  blending: NoBlending,
  uniforms: { from: { value: null }, layer: { value: 0 }, lamp: { value: false } },
  vertexShader: PATCH,
  fragmentShader: /* glsl */ `
    uniform highp sampler2DArray from;
    uniform int layer;
    uniform bool lamp;
    out highp uvec4 packed_;
    void main() {
      uvec4 four;
      for (int i = 0; i < 4; i++) {
        ivec2 at = ivec2(gl_FragCoord.xy) * 2 + ivec2(i & 1, i >> 1);
        if (lamp && at.y >= ${FACE * 2}) {
          int small = 2;
          while (small < ${2 ** (SIZES - 1)} && at.x >= ${FACE * 3} - ${FACE * 3} / small) small *= 2;
          at = (at - ivec2(${FACE * 3} - ${FACE * 6} / small, ${FACE * 2})) * small + small / 2;
        }
        four[i] = uint(texelFetch(from, ivec3(min(at, ${SIDE - 1}), layer), 0).r * 65535.0 + 0.5);
      }
      packed_ = four;
    }`,
});

/** Eight by eight texels in one. */
const makeCells = () => new ShaderMaterial({
  glslVersion: GLSL3,
  depthTest: false,
  depthWrite: false,
  blending: NoBlending,
  uniforms: {
    maps: { value: null }, finer: { value: null }, layer: { value: 0 },
    shift: { value: new Vector2() }, // to the four cells of the finer map in the same place
    from: { value: new Vector2() }, to: { value: new Vector2() }, // where the finer map is good
    range: { value: new Vector2(1, 0) }, // from its depth to this one
  },
  vertexShader: PATCH,
  fragmentShader: /* glsl */ `
    ${CELLS}
    #define FLAT (1.6 / 65535.0)
    uniform highp usampler2DArray maps;
    uniform highp usampler2DArray finer;
    uniform int layer;
    uniform vec2 shift, from, to, range;
    out highp uvec4 cell;
    void main() {
      ivec2 at = ivec2(gl_FragCoord.xy), four = at * 2 + ivec2(shift);
      float near = 1.0, far = 0.0, off = 0.0, beyond = 1.0;
      vec4 plane = vec4(0.0, 0.0, 0.0, 1.0);
      if (all(greaterThanEqual(four, ivec2(from))) && all(lessThan(four, ivec2(to)))) {
        vec4 c[4];
        bool level = true;
        for (int i = 0; i < 4; i++) {
          c[i] = readCell(finer, ivec3(four + ivec2(i & 1, i >> 1), 0));
          float reach = c[i].w > 0.5 ? dot(abs(c[i].yz), vec2(${CELL / 2}.0)) : 0.0;
          near = min(near, c[i].x - reach);
          far = max(far, c[i].w > 0.5 ? c[i].x + reach : c[i].y);
          level = level && c[i].w > 0.5;
          plane.xyz += c[i].xyz * 0.25;
        }
        for (int i = 0; i < 4; i++) off = max(off, abs(c[i].x - plane.x - dot(plane.yz, (vec2(i & 1, i >> 1) - 0.5) * ${CELL}.0)));
        if (!level) off = 1.0;
        plane.yz *= 2.0;
        plane.xyz *= range.x;
        plane.x += range.y;
        near = max(near * range.x + range.y, 0.0);
        far = far * range.x + range.y;
        float half_ = (near + far) * 0.5;
        beyond = far;
        for (int i = 0; i < 4; i++) {
          bool flat_ = c[i].w > 0.5;
          float reach = flat_ ? dot(abs(c[i].yz), vec2(${CELL / 2}.0)) : 0.0;
          vec3 parts = vec3(c[i].x - reach, flat_ ? c[i].x - reach : c[i].z, flat_ ? c[i].x + reach : c[i].y) * range.x + range.y;
          // Its own nearer half may reach over the half of all four: then nothing better is known than that half.
          bool clear_ = (parts.x + parts.z) * 0.5 <= half_ && parts.y > half_;
          beyond = min(beyond, parts.x > half_ ? parts.x : clear_ ? parts.y : parts.z > half_ ? half_ : far);
        }
      } else {
        ivec3 corner = ivec3(at * ${CELL / 2}, layer);
        vec4 all_[${(CELL / 2) ** 2}];
        for (int i = 0; i < ${(CELL / 2) ** 2}; i++) all_[i] = vec4(texelFetch(maps, corner + ivec3(i % ${CELL / 2}, i / ${CELL / 2}, 0), 0)) / 65535.0;
        float a = all_[0].x, b = all_[${CELL / 2 - 1}].y, c = all_[${(CELL / 2) * (CELL / 2 - 1)}].z, d = all_[${(CELL / 2) ** 2 - 1}].w;
        plane.xyz = vec3((a + b + c + d) / 4.0, (b - a + d - c) / ${2 * (CELL - 1)}.0, (c - a + d - b) / ${2 * (CELL - 1)}.0);
        for (int i = 0; i < ${(CELL / 2) ** 2}; i++) {
          vec4 here = all_[i], x = float(i % ${CELL / 2}) * 2.0 - ${(CELL - 1) / 2} + vec4(0.0, 1.0, 0.0, 1.0), y = float(i / ${CELL / 2}) * 2.0 - ${(CELL - 1) / 2} + vec4(0.0, 0.0, 1.0, 1.0);
          near = min(near, min(min(here.x, here.y), min(here.z, here.w)));
          far = max(far, max(max(here.x, here.y), max(here.z, here.w)));
          vec4 wrong = abs(here - plane.x - plane.y * x - plane.z * y);
          off = max(off, max(max(wrong.x, wrong.y), max(wrong.z, wrong.w)));
        }
        if (off >= FLAT) for (int i = 0; i < ${CELL ** 2}; i++) {
          float here = all_[i / 4][i % 4];
          if (here > (near + far) * 0.5) beyond = min(beyond, here);
        }
      }
      vec2 slopes = (plane.yz * 65535.0 + 1024.0) * 32.0 + 0.5;
      if (off < FLAT && plane.x >= 0.0 && plane.x < 1.0 + FLAT && all(greaterThan(slopes, vec2(0.0))) && all(lessThan(slopes, vec2(65535.0)))) {
        float depth = min(plane.x * 65535.0, 65535.0);
        cell = uvec4(uint(depth), uvec2(slopes), 32768u + uint(fract(depth) * 32767.0));
      } else cell = uvec4(clamp(vec3(floor(near * 65535.0 + 0.01), ceil(far * 65535.0 - 0.01), floor(beyond * 65535.0 + 0.01)), 0.0, 65535.0), 0u);
    }`,
});

type Mover = { part: Mesh; ball: Sphere };
type Still = { part: Mesh; at: Matrix4; ball: Sphere; seen: boolean };

const place = new Vector3();
const thrown = new Sphere();

export class Shadows {
  private renderer: WebGLRenderer;
  private gl: WebGL2RenderingContext;
  private frame = new WebGLRenderTarget(SIDE, SIDE); // stands for any layer: only its viewport counts
  private maps: Layers; // what the shaders read, packed
  private stillSun: Layers; // the sun without those who move
  private work: Layers; // one layer to draw in
  private cells: Layers;
  private before: Layers; // a copy of the cells drawn last, to read while the next are drawn
  private copyOf = makeCopy(false);
  private unpackOf = makeCopy(true);
  private packOf = makePack();
  private cellsOf = makeCells();
  private patches = new Patches();
  private shades = [new FullScreenQuad(makeShade(true)), new FullScreenQuad(makeShade(false))];
  private opens = [0, 1].map(() => new WebGLRenderTarget(1, 1, { format: RGBAIntegerFormat, type: UnsignedIntType, internalFormat: 'RGBA32UI', depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter }));
  // Things nearer to the sun than its map begins are pressed flat onto its beginning.
  private painter = new Painter(() => {
    const paint = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide });
    paint.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nif (projectionMatrix[3][3] == 1.0) gl_Position.z = max(gl_Position.z, -1.0);');
    };
    return paint;
  });
  private sunEye = new OrthographicCamera();
  private lampEye = new PerspectiveCamera(MathUtils.radToDeg(2 * Math.atan(WIDER)), 1, NEAR, 16);
  private stills = new Map<Object3D, Still>();
  private fixed = new Set<Object3D>();
  private lively: Mover[] = [];
  private turn = 0; // counts frames
  private lamps: PointLight[] = [];
  private drawn = new Map<PointLight, { layer: number; at: Vector3 }>(); // lamps whose still layer is good
  private sunDrawn = Array.from({ length: LEVELS }, () => new Vector4(NaN)); // and levels of the sun
  private slots = new Array<{ lamp: PointLight; at: Vector3; old: number[][] } | undefined>(LIVELY).fill(undefined); // lamps with a layer of those who move
  private sunBusy = Array.from({ length: LEVELS }, () => ({ busy: false, old: [] as number[][] })); // who moved there in the last frame
  private sunWay = new Vector3();
  private range = [new Vector2(-90, 180), new Vector2(-300, 600)]; // metres along the sun: of the level, and of all that is seen

  constructor(renderer: WebGLRenderer) {
    this.renderer = renderer;
    const gl = (this.gl = renderer.getContext() as WebGL2RenderingContext);
    this.maps = new Layers(gl, gl.RGBA16UI, SIDE / 2, LAYERS);
    this.stillSun = new Layers(gl, gl.DEPTH_COMPONENT16, SIDE, LEVELS);
    this.work = new Layers(gl, gl.DEPTH_COMPONENT16, SIDE, 1);
    this.cells = new Layers(gl, gl.RGBA16UI, SIDE / CELL, LAYERS);
    this.before = new Layers(gl, gl.RGBA16UI, SIDE / CELL, 1);
    renderer.resetState();

    SHADOW_MAPS.shadowMaps.value = this.maps.texture;
    SHADOW_MAPS.shadowCells.value = this.cells.texture;
    const { maps, finer } = this.cellsOf.uniforms;
    maps.value = this.maps.texture;
    finer.value = this.before.texture;
  }

  /** Whatever casts a shadow by now belongs to the level: it is drawn once, and again when it has moved. */
  settle(scene: Scene, bounds: Box3): void {
    scene.traverse((part) => {
      if (part.castShadow) this.fixed.add(part);
    });
    this.bounds = bounds;
  }
  private bounds?: Box3;

  /** `solids` is what casts shadows, `depth` that of the picture in half the size, and `facing` which way everything there faces. */
  render(solids: Mesh[], lamps: PointLight[], camera: PerspectiveCamera, sun: DirectionalLight, player: Vector3, depth: Texture, facing: Texture): void {
    const { renderer } = this;
    const { autoClear } = renderer;
    renderer.autoClear = false;
    this.lamps = lamps;
    this.turn++;
    this.collect(solids);
    const view = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    this.drawSun(sun, view, player);
    this.drawLamps(view, player);

    const { width, height } = depth.image as { width: number; height: number };
    const [rough, open] = this.opens;
    rough.setSize(Math.ceil(width / 2), Math.ceil(height / 2)); // does nothing when it is that size
    open.setSize(width, height);
    this.shades.forEach((shade, i) => {
      const { depthMap, facingMap, roughMap, fromClip, toWorld } = (shade.material as ShaderMaterial).uniforms;
      depthMap.value = depth;
      facingMap.value = facing;
      roughMap.value = rough.texture;
      fromClip.value.copy(camera.projectionMatrixInverse);
      toWorld.value.copy(camera.matrixWorld);
      renderer.setRenderTarget(this.opens[i]);
      shade.render(renderer);
    });
    OPEN.openMap.value = open.texture;
    renderer.setRenderTarget(null);
    renderer.autoClear = autoClear;
  }

  private collect(solids: Mesh[]): void {
    this.lively = [];
    for (const still of this.stills.values()) still.seen = false;
    for (const part of solids) {
      if ((part.material as Material).name === 'lamp') continue; // or it would stand in its own light
      if (!this.fixed.has(part) && !part.userData.still) {
        this.lively.push({ part, ball: ballOf(part) });
        continue;
      }
      const still = this.stills.get(part);
      if (still?.at.equals(part.matrixWorld)) {
        still.seen = true;
        continue;
      }
      if (still) this.forget(still.ball);
      part.geometry.boundingSphere ?? part.geometry.computeBoundingSphere();
      const now = { part, at: part.matrixWorld.clone(), ball: part.geometry.boundingSphere!.clone().applyMatrix4(part.matrixWorld), seen: true };
      this.stills.set(part, now);
      this.forget(now.ball);
    }
    for (const [part, still] of this.stills) {
      if (still.seen) continue;
      this.forget(still.ball);
      this.stills.delete(part);
    }
  }

  /** Something still has moved here: the maps that show it are old. */
  private forget(moved: Sphere): void {
    for (const at of this.sunDrawn) at.x = NaN;
    for (const [lamp, { at }] of this.drawn) if (moved.distanceToPoint(at) < lamp.distance) this.drawn.delete(lamp);
  }

  private drawSun(sun: DirectionalLight, view: Frustum, player: Vector3): void {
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
    const movers = this.lively.filter(({ ball }) => this.shows(view, ball, along));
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
      const half = (SIDE / 2) * texel;
      Object.assign(sunEye, { left: -half, right: half, top: half, bottom: -half, near: 0, far: range.y });
      sunEye.updateProjectionMatrix();
      sunEye.position.set(x, y, -range.x).applyQuaternion(sunEye.quaternion);
      sunEye.updateMatrixWorld();

      // Whoever moves is drawn only where the shader will look for so small a thing: the finest level that has them and two more.
      // The cells of the rougher ones hear of them from the finer.
      const parts: Mesh[] = [];
      const patches: number[][] = [];
      for (const { part, ball: { center, radius } } of movers) {
        const at = place.copy(center).applyMatrix3(SHADOW_MAPS.sunTurn.value);
        const away = Math.max(Math.abs(at.x - middle.x), Math.abs(at.y - middle.y)) / SHADOWS.texel / INSIDE;
        const [first, end] = [-radius, radius].map((more) => Math.max(Math.ceil(Math.log2(Math.max(away + more / SHADOWS.texel / INSIDE, 0.01))), 0));
        if (level >= first && level <= end + 2) parts.push(part);
        patches.push(patchOf((at.x - x) / texel + SIDE / 2, (at.y - y) / texel + SIDE / 2, radius / texel, 0, 0, SIDE));
      }
      if (!this.sunDrawn[level].equals(info)) {
        this.sunDrawn[level].copy(info);
        anew = true; // for the rougher levels too, their cells look into this one
        this.aim(this.stillSun, level);
        this.renderer.clear(false, true, false);
        this.painter.draw(this.renderer, this.standing(), sunEye);
      }
      if (level >= FAR_LEVEL && !anew && (this.turn + level) % 2) continue;
      const { busy, old } = this.sunBusy[level];
      const dirty = anew ? WHOLE : [...old, ...patches].map((patch) => roundOut(patch));
      if (parts.length) {
        this.copy(this.copyOf, this.stillSun, level, this.work, 0, dirty);
        this.aim(this.work, 0);
        this.painter.draw(this.renderer, parts, sunEye);
        this.copy(this.packOf, this.work, 0, this.maps, level, dirty);
      } else if (anew || busy) this.copy(this.packOf, this.stillSun, level, this.maps, level, dirty);
      this.sunBusy[level] = { busy: parts.length > 0, old: patches };

      to.value.setScalar(last ? SIDE / CELL : 0);
      if (last) {
        const edge = SIDE / CELL / 2;
        const cell = texel * CELL;
        shift.value.set((x - last.x) / (cell / 2) - edge, (y - last.y) / (cell / 2) - edge).round();
        toOurs.value.set(info.w / last.w, (last.z - info.z) * info.w);
        this.copyCells(level - 1, this.before, 0);
      }
      this.gather(level, dirty);
    }
  }

  private drawLamps(view: Frustum, player: Vector3): void {
    const { lamps, drawn } = this;
    const count = (SHADOW_MAPS.lampCount.value = Math.min(lamps.length, LAMPS)); // shortcut: the eleventh lamp of a level casts no shadow, raise LAMPS then
    const near: { lamp: PointLight; index: number; away: number; movers: Mover[] }[] = [];
    for (let i = 0; i < count; i++) {
      const lamp = lamps[i];
      const now = lamp.getWorldPosition(new Vector3());
      let still = drawn.get(lamp);
      if (!still) {
        still = { layer: LEVELS + i, at: now.clone() };
        drawn.set(lamp, still);
        this.lookFrom(still.at, lamp.distance);
        this.aim(this.work, 0);
        this.renderer.clear(false, true, false);
        FACES.forEach((_, face) => this.drawFace(face, this.standing()));
        this.finishLamp(still.layer, SIDES);
      }
      const { at, layer } = still;
      SHADOW_MAPS.lampPlaces.value[i].set(at.x, at.y, at.z, lamp.distance);
      SHADOW_MAPS.lampDrift.value[i].set(now.x - at.x, now.y - at.y, now.z - at.z, (lamp.userData.size ?? SHADOWS.lampSize) * SOFTER);
      SHADOW_MAPS.lampLayers.value[i] = layer;
      if (!view.intersectsSphere(new Sphere(at, lamp.distance))) continue;
      const movers = this.lively.filter(({ ball }) => ball.distanceToPoint(at) < lamp.distance && this.shows(view, ball, place.subVectors(ball.center, at).normalize()));
      if (movers.length) near.push({ lamp, index: i, away: at.distanceTo(player), movers });
    }
    near.sort((a, b) => a.away - b.away).splice(LIVELY);
    // A lamp keeps its layer while it can: then only what is around those who move has to be drawn anew.
    const { slots } = this;
    slots.forEach((slot, i) => {
      if (!near.some(({ lamp }) => lamp === slot?.lamp) || drawn.get(slot!.lamp)?.at !== slot!.at) slots[i] = undefined;
    });
    for (const [rank, { lamp, index, movers }] of near.entries()) {
      const { layer, at } = drawn.get(lamp)!;
      let slot = slots.findIndex((some) => some?.lamp === lamp);
      const fresh = slot < 0;
      if (fresh) slot = slots.findIndex((some) => !some);
      const own = LEVELS + LAMPS + slot;
      SHADOW_MAPS.lampLayers.value[index] = own;
      if (rank >= FAR_LAMP && !fresh && (this.turn + rank) % 2) continue;
      const patches: number[][] = [];
      const faces: Mesh[][] = FACES.map(({ along, side, up }, face) => {
        const parts: Mesh[] = [];
        for (const { part, ball: { center, radius } } of movers) {
          place.copy(center).sub(at);
          const [x, y, ahead] = [place.dot(side), place.dot(up), place.dot(along)];
          if (ahead < -radius || Math.max(Math.abs(x), Math.abs(y)) > Math.max(ahead, 0) * WIDER + radius * 1.6) continue;
          parts.push(part);
          const [left, bottom] = [(face % 3) * FACE, Math.floor(face / 3) * FACE];
          // Close to the lamp the ball may be anywhere on this side.
          const patch = ahead < radius * 1.5 ? [left / SIDE, bottom / SIDE, FACE / SIDE, FACE / SIDE]
            : patchOf(((x / ahead / WIDER + 1) * FACE) / 2, ((y / ahead / WIDER + 1) * FACE) / 2, ((radius * 1.5) / (ahead - radius) / WIDER) * (FACE / 2), left, bottom, FACE);
          if (patch[2] > 0 && patch[3] > 0) patches.push(roundOut(patch, 2 ** (SIZES - 1))); // whole cells also in the smallest size
        }
        return parts;
      });
      const dirty = fresh ? SIDES : [...slots[slot]!.old, ...patches];
      this.copy(this.unpackOf, this.maps, layer, this.work, 0, dirty);
      if (fresh) this.copyCells(layer, this.cells, own);
      this.lookFrom(at, lamp.distance);
      faces.forEach((parts, face) => {
        if (parts.length) this.drawFace(face, parts);
      });
      this.finishLamp(own, dirty);
      slots[slot] = { lamp, at, old: patches };
    }
  }

  private lookFrom(at: Vector3, far: number): void {
    this.lampEye.position.copy(at);
    this.lampEye.far = far;
    this.lampEye.updateProjectionMatrix();
  }

  private drawFace(face: number, parts: Mesh[]): void {
    const { lampEye, frame } = this;
    lampEye.quaternion.copy(FACES[face].turn);
    lampEye.updateMatrixWorld();
    this.aim(this.work, 0);
    frame.viewport.set((face % 3) * FACE, Math.floor(face / 3) * FACE, FACE, FACE);
    this.renderer.setRenderTarget(frame);
    this.painter.draw(this.renderer, parts, lampEye);
  }

  /** From where it was drawn to its own layer, with the smaller sizes and the cells, there where `patches` say. */
  private finishLamp(layer: number, patches: number[][]): void {
    const { shift, from, to, range } = this.cellsOf.uniforms;
    from.value.set(0, 0);
    range.value.set(1, 0);
    // Each patch of the full size has one in every smaller one.
    const sizes = Array.from({ length: SIZES }, (_, size) => ({ x: size && 3 - 6 / 2 ** size, y: size && 2, scale: 2 ** size }));
    const all = sizes.map(({ x, y, scale }) => patches.map(([left, bottom, width, height]) => [(x * FACE) / SIDE + left / scale, (y * FACE) / SIDE + bottom / scale, width / scale, height / scale]));
    this.packOf.uniforms.lamp.value = true;
    this.copy(this.packOf, this.work, 0, this.maps, layer, all.flat());
    this.packOf.uniforms.lamp.value = false;
    sizes.forEach(({ x, y }, size) => {
      const [left, bottom] = [(x * FACE) / CELL, (y * FACE) / CELL];
      const last = sizes[size - 1];
      to.value.setScalar(last ? SIDE / CELL : 0);
      if (last) {
        shift.value.set((last.x * FACE) / CELL - 2 * left, (last.y * FACE) / CELL - 2 * bottom);
        this.copyCells(layer, this.before, 0);
      }
      this.gather(layer, all[size]);
    });
  }

  private gather(layer: number, patches: number[][]): void {
    if (!patches.length) return;
    this.cellsOf.uniforms.layer.value = layer;
    this.aim(this.cells, layer);
    this.patches.paint(this.renderer, this.cellsOf, patches);
  }

  /** Is it in the picture, or the shadow it throws some metres along the light? */
  private shows(view: Frustum, { center, radius }: Sphere, along: Vector3): boolean {
    for (let far = 0; far < 10; far += 3) {
      thrown.center.copy(center).addScaledVector(along, far);
      thrown.radius = radius + (far && 1.5);
      if (view.intersectsSphere(thrown)) return true;
    }
    return false;
  }

  private standing(): Mesh[] {
    return Array.from(this.stills.values(), ({ part }) => part);
  }

  private aim(layers: Layers, layer: number): void {
    // Public in three.js, but missing in its types.
    (this.renderer as unknown as { setRenderTargetFramebuffer(target: WebGLRenderTarget, buffer: WebGLFramebuffer): void }).setRenderTargetFramebuffer(this.frame, layers.buffers[layer]);
    this.frame.viewport.set(0, 0, layers.side, layers.side);
    this.renderer.setRenderTarget(this.frame);
  }

  private copy(how: ShaderMaterial, from: Layers, layer: number, to: Layers, other: number, patches: number[][]): void {
    if (!patches.length) return;
    how.uniforms.from.value = from.texture;
    how.uniforms.layer.value = layer;
    this.aim(to, other);
    this.patches.paint(this.renderer, how, patches);
  }

  private copyCells(layer: number, to: Layers, other: number): void {
    const { gl, cells: { side, buffers }, renderer: { state } } = this;
    this.aim(to, other); // also for its viewport
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, buffers[layer]);
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, to.buffers[other]);
    gl.blitFramebuffer(0, 0, side, side, 0, 0, side, side, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  }

}

/** The disc of the light is smoothed by a dome: this much wider it spreads the light the same. */
const SOFTER = 1.22;

function ballOf(part: Mesh): Sphere {
  const own = part instanceof SkinnedMesh ? part.boundingSphere : part.geometry.boundingSphere;
  if (!own) part.geometry.computeBoundingSphere();
  return new Sphere().copy(own ?? part.geometry.boundingSphere!).applyMatrix4(part.matrixWorld);
}

/** The square around a disc in one part of a layer: left, bottom, width and height as parts of the whole layer. */
function patchOf(x: number, y: number, radius: number, left: number, bottom: number, side: number): number[] {
  const [from, low, to, high] = [x - radius, y - radius, x + radius, y + radius].map((at) => MathUtils.clamp(at, 0, side) / SIDE);
  return [left / SIDE + from, bottom / SIDE + low, to - from, high - low];
}

/** Out to whole cells and one more: what is softened reads aside. */
function roundOut([left, bottom, width, height]: number[], cells = 1): number[] {
  const count = SIDE / CELL / cells;
  const [from, low] = [left, bottom].map((at) => Math.max(Math.floor(at * count) - 1, 0) / count);
  const top = cells > 1 ? (FACE * 2) / SIDE : 1; // the smaller sizes of a lamp are above that
  return [from, low, Math.min((Math.ceil((left + width) * count) + 1) / count, 1) - from, Math.min((Math.ceil((bottom + height) * count) + 1) / count, top) - low];
}

const WHOLE = [[0, 0, 1, 1]];
const SIDES = [[0, 0, 1, (FACE * 2) / SIDE]]; // of a lamp, without the smaller ones

/** Runs a shader over some rectangles of a target. */
export class Patches {
  private count = 512;
  private painted = 0;
  private patches = new InstancedBufferAttribute(new Float32Array(this.count * 4), 4).setUsage(DynamicDrawUsage);
  private mesh = new Mesh(new InstancedBufferGeometry());
  private stage = new Scene().add(this.mesh);
  private eye = new Camera();

  constructor() {
    this.mesh.geometry.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 1, 1, 0, 0, 0, 0, 1, 1, 0, 0, 1, 0]), 3));
    this.mesh.geometry.setAttribute('patch_', this.patches);
    this.mesh.frustumCulled = false;
  }

  paint(renderer: WebGLRenderer, material: ShaderMaterial, patches: number[][]): void {
    const some = patches.length > this.count ? WHOLE : patches;
    this.patches.array.set(some.flat());
    this.patches.needsUpdate = true;
    (this.mesh.geometry as InstancedBufferGeometry).instanceCount = some.length;
    this.mesh.material = material;
    // three.js takes new patches only once in what it thinks is a frame, so each of these is one, outside of the usual count.
    const { render } = renderer.info;
    const { frame } = render;
    render.frame = --this.painted;
    renderer.render(this.stage, this.eye);
    render.frame = frame;
  }
}

/** An array of square textures with a frame buffer for each layer: three.js cannot draw depth into a layer of an array. */
class Layers {
  readonly texture: ExternalTexture;
  readonly buffers: WebGLFramebuffer[];
  readonly side: number;

  constructor(gl: WebGL2RenderingContext, format: number, side: number, count: number) {
    this.side = side;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, format, side, side, count);
    for (const key of [gl.TEXTURE_MIN_FILTER, gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, key, gl.NEAREST);
    for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, key, gl.CLAMP_TO_EDGE);
    this.texture = new ExternalTexture(texture);
    this.buffers = Array.from({ length: count }, (_, layer) => {
      const buffer = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      gl.framebufferTextureLayer(gl.FRAMEBUFFER, format === gl.DEPTH_COMPONENT16 ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0, texture, 0, layer);
      return buffer;
    });
  }
}
