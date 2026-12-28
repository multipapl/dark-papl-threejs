import {
  BufferAttribute, Camera, DoubleSide, DynamicDrawUsage, ExternalTexture, GLSL3, InstancedBufferAttribute, InstancedBufferGeometry, Matrix4, Mesh, MeshBasicMaterial, NoBlending, Quaternion, Scene, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget,
  type PointLight, type Texture, type WebGLRenderer,
} from 'three';
import { SHADOWS } from '../config.ts';

// What the shadows of the level (`Shadows`) and those of whoever moves (`Figures`) are both made with.

export const LAMPS = 10; // that cast shadows; the sun is the one after them

/** The disc of a light is smoothed by a dome: this much wider it spreads the light the same. */
export const SOFTER = 1.22;

export const sizeOf = (lamp: PointLight): number => (lamp.userData.size ?? SHADOWS.lampSize) * SOFTER;

export function turnTo(along: Vector3, up: Vector3): Quaternion {
  return new Quaternion().setFromRotationMatrix(new Matrix4().lookAt(new Vector3(), along, up));
}

/** Things nearer to the sun than its map begins are pressed flat onto its beginning. */
export function paintDepth(): MeshBasicMaterial {
  const paint = new MeshBasicMaterial({ colorWrite: false, side: DoubleSide });
  paint.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', '#include <project_vertex>\nif (projectionMatrix[3][3] == 1.0) gl_Position.z = max(gl_Position.z, -1.0);');
  };
  return paint;
}

export const WHOLE = [[0, 0, 1, 1]];

/** Runs a shader over some rectangles of a target: left, bottom, width and height as parts of it. */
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

/** An array of textures with a frame buffer for each layer and each smaller size of it, or for all layers `together`, with a depth of their own: three.js cannot draw into those. */
export class Layers {
  readonly texture: ExternalTexture;
  readonly side: number;
  readonly height: number;
  private frame = new WebGLRenderTarget(1, 1); // stands for any of them: only its viewport counts
  private buffers: WebGLFramebuffer[];
  private depth: WebGLRenderbuffer | null = null;
  private sizes: number;
  private renderer: WebGLRenderer;

  constructor(renderer: WebGLRenderer, format: number, side: number, count: number, { height = side, sizes = 1, together = false } = {}) {
    this.side = side;
    this.height = height;
    this.sizes = sizes;
    this.renderer = renderer;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const texture = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D_ARRAY, texture);
    gl.texStorage3D(gl.TEXTURE_2D_ARRAY, sizes, format, side, height, count);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MIN_FILTER, sizes > 1 ? gl.NEAREST_MIPMAP_NEAREST : gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D_ARRAY, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    for (const key of [gl.TEXTURE_WRAP_S, gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D_ARRAY, key, gl.CLAMP_TO_EDGE);
    this.texture = new ExternalTexture(texture);
    this.buffers = Array.from({ length: together ? 1 : count * sizes }, (_, i) => {
      const buffer = gl.createFramebuffer()!;
      gl.bindFramebuffer(gl.FRAMEBUFFER, buffer);
      const first = format === gl.DEPTH_COMPONENT16 ? gl.DEPTH_ATTACHMENT : gl.COLOR_ATTACHMENT0;
      if (!together) gl.framebufferTextureLayer(gl.FRAMEBUFFER, first, texture, i % sizes, Math.floor(i / sizes));
      else {
        const all = Array.from({ length: count }, (_, layer) => first + layer);
        all.forEach((to, layer) => gl.framebufferTextureLayer(gl.FRAMEBUFFER, to, texture, 0, layer));
        gl.drawBuffers(all);
        this.depth = gl.createRenderbuffer()!;
        gl.bindRenderbuffer(gl.RENDERBUFFER, this.depth);
        gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, side, height);
        gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, this.depth);
      }
      return buffer;
    });
    renderer.resetState();
  }

  /** From now on three.js draws there: into all of a layer or a square of it. */
  aim({ layer = 0, size = 0, left = 0, bottom = 0, across, up }: { layer?: number; size?: number; left?: number; bottom?: number; across?: number; up?: number } = {}): void {
    // Public in three.js, but missing in its types.
    (this.renderer as unknown as { setRenderTargetFramebuffer(target: WebGLRenderTarget, buffer: WebGLFramebuffer): void }).setRenderTargetFramebuffer(this.frame, this.buffers[layer * this.sizes + size]);
    this.frame.viewport.set(left, bottom, across ?? this.side >> size, up ?? this.height >> size);
    this.renderer.setRenderTarget(this.frame);
  }

  /** Copies the colours of one of them to the first layer of another. */
  copyTo(other: Layers, layer: number, size = 0): void {
    const { renderer: { state }, side } = this;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    other.aim(); // also for its viewport
    state.bindFramebuffer(gl.READ_FRAMEBUFFER, this.buffers[layer * this.sizes + size]);
    state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, other.buffers[0]);
    const end = side >> size;
    gl.blitFramebuffer(0, 0, end, end, 0, 0, end, end, gl.COLOR_BUFFER_BIT, gl.NEAREST);
  }

  dispose(): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    gl.deleteTexture(this.texture.sourceTexture as WebGLTexture);
    gl.deleteRenderbuffer(this.depth);
    this.buffers.forEach((buffer) => gl.deleteFramebuffer(buffer));
  }
}

/** A cell as numbers: a plane (its depth in the middle, its slopes, 1), or the nearest, the farthest, the nearest of the farther half, and 0. */
const CELLS = /* glsl */ `
  vec4 readCell(highp usampler2DArray cells, ivec3 at, int lod) {
    uvec4 c = texelFetch(cells, at, lod);
    if (c.w < 32768u) return vec4(vec3(c.xyz) / 65535.0, 0.0);
    return vec4((float(c.x) + float(c.w & 32767u) / 32768.0) / 65535.0, (vec2(c.yz) / 32.0 - 1024.0) / 65535.0, 1.0);
  }`;

export const PATCH = 'in vec4 patch_; void main() { gl_Position = vec4((patch_.xy + position.xy * patch_.zw) * 2.0 - 1.0, 0.0, 1.0); }';

/**
 * Packs four depths into one texel, one of every `every` each way, for a lamp also the smaller sizes of its sides, with `face` texels in a side.
 * With `shares` the last three bits of a smaller size say how much of the place is covered at all, in eighths: one depth of many is there or
 * not, and an edge of few such depths trembles while a body glides over them.
 */
export const makePack = (face = 0, sizes = 0, shares = false) => new ShaderMaterial({
  glslVersion: GLSL3,
  depthTest: false,
  depthWrite: false,
  blending: NoBlending,
  uniforms: { from: { value: null }, layer: { value: 0 }, every: { value: 1 } },
  vertexShader: PATCH,
  fragmentShader: /* glsl */ `
    uniform highp sampler2DArray from;
    uniform int layer, every;
    out highp uvec4 packed_;
    void main() {
      uvec4 four;
      for (int i = 0; i < 4; i++) {
        ivec2 at = (ivec2(gl_FragCoord.xy) * 2 + ivec2(i & 1, i >> 1)) * every + every / 2;
        ${face ? `if (at.y >= ${face * 2}) {
          int small = 2;
          while (small < ${2 ** (sizes - 1)} && at.x >= ${face * 3} - ${face * 3} / small) small *= 2;
          at = (at - ivec2(${face * 3} - ${face * 6} / small, ${face * 2})) * small + small / 2;
        }` : ''}
        four[i] = uint(texelFetch(from, ivec3(at, layer), 0).r * 65535.0 + 0.5);
        ${shares ? `if (every > 1) {
          int across = min(every, 2), apart = every / across;
          float sum = 0.0, there = 0.0;
          for (int k = 0; k < across * across; k++) {
            float depth = texelFetch(from, ivec3(at - every / 2 + ivec2(k % across, k / across) * apart + apart / 2, layer), 0).r;
            sum += depth < 1.0 ? depth : 0.0;
            there += float(depth < 1.0);
          }
          four[i] = there == 0.0 ? 65535u : min(uint(sum / there * 65535.0 + 0.5), 65527u) & ~7u | uint(max(there * 8.0 / float(across * across) - 1.0, 0.0));
        }` : ''}
      }
      packed_ = four;
    }`,
});

/** `cell` by `cell` texels in one. */
export const makeCells = (cell: number) => new ShaderMaterial({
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
          c[i] = readCell(finer, ivec3(four + ivec2(i & 1, i >> 1), 0), 0);
          float reach = c[i].w > 0.5 ? dot(abs(c[i].yz), vec2(${cell / 2}.0)) : 0.0;
          near = min(near, c[i].x - reach);
          far = max(far, c[i].w > 0.5 ? c[i].x + reach : c[i].y);
          level = level && c[i].w > 0.5;
          plane.xyz += c[i].xyz * 0.25;
        }
        for (int i = 0; i < 4; i++) off = max(off, abs(c[i].x - plane.x - dot(plane.yz, (vec2(i & 1, i >> 1) - 0.5) * ${cell}.0)));
        // The middles alone would fit also where two walls meet right between the cells, and that corner would be dark.
        for (int i = 0; i < 4; i++) level = level && dot(abs(c[i].yz - plane.yz), vec2(${cell / 2}.0)) < 3.0 / 65535.0;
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
          float reach = flat_ ? dot(abs(c[i].yz), vec2(${cell / 2}.0)) : 0.0;
          vec3 parts = vec3(c[i].x - reach, flat_ ? c[i].x - reach : c[i].z, flat_ ? c[i].x + reach : c[i].y) * range.x + range.y;
          // Its own nearer half may reach over the half of all four: then nothing better is known than that half.
          bool clear_ = (parts.x + parts.z) * 0.5 <= half_ && parts.y > half_;
          beyond = min(beyond, parts.x > half_ ? parts.x : clear_ ? parts.y : parts.z > half_ ? half_ : far);
        }
      } else {
        ivec3 corner = ivec3(at * ${cell / 2}, layer);
        vec4 all_[${(cell / 2) ** 2}];
        for (int i = 0; i < ${(cell / 2) ** 2}; i++) all_[i] = vec4(texelFetch(maps, corner + ivec3(i % ${cell / 2}, i / ${cell / 2}, 0), 0)) / 65535.0;
        float a = all_[0].x, b = all_[${cell / 2 - 1}].y, c = all_[${(cell / 2) * (cell / 2 - 1)}].z, d = all_[${(cell / 2) ** 2 - 1}].w;
        plane.xyz = vec3((a + b + c + d) / 4.0, (b - a + d - c) / ${2 * (cell - 1)}.0, (c - a + d - b) / ${2 * (cell - 1)}.0);
        for (int i = 0; i < ${(cell / 2) ** 2}; i++) {
          vec4 here = all_[i], x = float(i % ${cell / 2}) * 2.0 - ${(cell - 1) / 2} + vec4(0.0, 1.0, 0.0, 1.0), y = float(i / ${cell / 2}) * 2.0 - ${(cell - 1) / 2} + vec4(0.0, 0.0, 1.0, 1.0);
          near = min(near, min(min(here.x, here.y), min(here.z, here.w)));
          far = max(far, max(max(here.x, here.y), max(here.z, here.w)));
          vec4 wrong = abs(here - plane.x - plane.y * x - plane.z * y);
          off = max(off, max(max(wrong.x, wrong.y), max(wrong.z, wrong.w)));
        }
        if (off >= FLAT) for (int i = 0; i < ${cell ** 2}; i++) {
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

/** How soft the edge of a shadow is. `cell` and `reach_` are in texels: of a cell, and the most an edge is softened over, half a cell. `shares`: see `makePack`. */
export const edges = (cell: number, reach_: number, shares = false) => /* glsl */ `
  uniform highp usampler2DArray shadowMaps;
  uniform highp usampler2DArray shadowCells;
  ${CELLS}
  #define AWAY 0.3 // round things are shaded as lit a little further than their flat sides
  // One place in one map, everything in its texels.
  struct Spot {
    ivec3 corner; // of the part of the layer, and the layer
    int lod, size;
    vec2 at, slope; // slope: how the depth of the lit surface goes on to the sides
    float depth, spread, least, bias; // spread: how much softer the edge gets with the depth between, least: how sharp it can be
    vec2 drift, middle; // middle: of a texel, where its depth was taken
    float steep; // how much the depth may change in a texel where two lit walls meet
  };

  // Seen along the sun: n is how the surface faces, z and all else in metres. perMetre is of its depth.
  Spot sunSpot(ivec3 corner, int lod, int size, vec2 at, vec3 n, float z, float perMetre, float texel, float spread, float least, float bias) {
    vec2 slope = -n.xy / (n.z < 0.0 ? min(n.z, -0.02) : max(n.z, 0.02));
    return Spot(corner, lod, size, at, slope * texel * perMetre, z * perMetre, spread / (perMetre * texel), least / texel, max(bias * perMetre, 3.0 / 65535.0), vec2(0.0), vec2(0.5 + (lod == 0 ? 0.0 : 0.5 / float(1 << lod))), 4.0 * texel * perMetre);
  }

  // Seen from a lamp: q is the place as it sees it, wide the tangent of half its angle, small how many texels of the full size are in one of these.
  Spot lampSpot(ivec3 corner, int lod, int size, int small, float wide, float near, float far, vec3 q, vec3 n, float light, float least, float bias, vec2 drift) {
    float b = far * near / (far - near), texels = float(size) * 0.5 / wide, plane = dot(n, q);
    plane = (plane < 0.0 ? -1.0 : 1.0) * max(abs(plane), 0.01);
    return Spot(corner, lod, size, q.xy / q.z * texels + float(size) * 0.5, -b * n.xy / (plane * texels), far / (far - near) - b / q.z,
      light / b * texels, max(2.5 / float(small), least / q.z * texels), max(b * bias / (q.z * q.z), 3.0 / 65535.0), drift / b * texels, vec2(0.5 + (small == 1 ? 0.0 : 0.5 / float(small))), 4.0 * b / (q.z * texels));
  }

  #define OR_NOTHING(depth) (depth + step(1.0, depth) * 1e3) // the end of the map is not a wall there: behind a figure things are farther than its map reaches

  // How far before the surface something within this reach can lie at most, if nearer than the limit, and at least.
  vec2 inFront(Spot s, vec4 cells[4], ivec2 first, float reach, float limit) {
    vec2 found = vec2(-1.0, 1.0);
    for (int i = 0; i < 4; i++) {
      vec2 corner = vec2(first + ivec2(i & 1, i >> 1)) * ${cell}.0;
      vec2 from = max(corner, s.at - reach), to = min(corner + ${cell}.0, s.at + reach);
      if (from.x > to.x || from.y > to.y) continue;
      vec4 c = cells[i];
      float half_ = (c.x + c.y) * 0.5;
      bool flat_ = c.w > 0.5;
      c.x = OR_NOTHING(c.x);
      if (!flat_) c.yz = OR_NOTHING(c.yz);
      vec2 middle = (from + to) * 0.5;
      if (flat_) c.x += dot(c.yz, middle - corner - ${cell / 2}.0);
      float here = s.depth + dot(s.slope, middle - s.at);
      float change = dot(abs(s.slope - (flat_ ? c.yz : vec2(0.0))), to - from) * 0.5, most = here + change - c.x;
      // The nearer half may be left out only when all of it is beyond the limit.
      if (!flat_ && here - change - half_ > limit) most = here + change - c.z;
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
      uvec4 kept = texelFetch(shadowMaps, ivec3(s.corner.xy / 2 + clamp(ivec2(x, y), ivec2(0), ivec2(s.size / 2 - 1)), s.corner.z), s.lod);
      vec4 depth = vec4(kept) / 65535.0;
      depth = OR_NOTHING(depth);
      vec4 right = float(x * 2) + s.middle.x - s.at.x + vec4(0.0, 1.0, 0.0, 1.0), up = float(y * 2) + s.middle.y - s.at.y + vec4(0.0, 0.0, 1.0, 1.0);
      vec4 between = s.depth + s.slope.x * right + s.slope.y * up - depth, away = right * right + up * up;
      vec4 weight = max(1.0 - away / (reach * reach), 0.0);
      all_ += dot(weight, vec4(1.0));
      vec4 share = ${shares ? 's.lod == 0 ? vec4(1.0) : vec4((kept & 7u) + 1u) / 8.0' : 'vec4(1.0)'};
      open += dot(weight, 1.0 - share * step(s.bias, between));
      // An edge is never sharper than some texels, so the lit wall of an inner corner would darken the other one: that is what is too far aside.
      // Nor does anything hide a light that is farther from it than the place itself: a floor is not in the shadow of the wall behind it.
      vec4 ahead = max(min(between, s.depth - depth), 0.0);
      vec4 counts = step(from + 1e-9, between) * step(between, vec4(to)) * step(away * s.steep * s.steep + 1e-18, ahead * ahead) * share;
      nearer += dot(step(s.bias, between), step(between, vec4(from)));
      vec4 r = clamp(s.spread * between, max(s.least, 2.0), ${reach_}.0);
      right -= s.drift.x * between;
      up -= s.drift.y * between;
      hidden += dot(counts * max(1.0 - (right * right + up * up) / (r * r), 0.0) / (r * r), min(between / s.bias - 1.0, 1.0));
    }
    return vec3(vec2(hidden * reach * reach, all_ - open) / all_, nearer); // by what all of the light comes to in these very texels
  }

  // Looks into one map, from the roughest down to the one that fits how soft the edge can be here, and says whether that was the last one.
  // What is far too near to the surface for that one, a foot in the edge of a tower's shadow, is left for another turn with finer maps.
  bool look(Spot s, float scale, int first, inout int level, inout float hidden, inout float covered, inout float limit) {
    bool all_ = limit == 1e9;
    vec4 cells[4];
    ivec2 corner = ivec2(floor(s.at / ${cell}.0 - 0.5));
    for (int i = 0; i < 4; i++) cells[i] = readCell(shadowCells, ivec3(s.corner.xy / ${cell} + clamp(corner + ivec2(i & 1, i >> 1), ivec2(0), ivec2(s.size / ${cell} - 1)), s.corner.z), s.lod);
    // First as wide as an edge can be, then only as wide as it is with what that has found.
    #define WIDE(far) max(s.spread * far, s.least) + length(s.drift) * far
    vec2 front = inFront(s, cells, corner, ${reach_}.0, limit * scale);
    front = inFront(s, cells, corner, clamp(WIDE(max(front.x, 0.0)), 2.0, ${reach_}.0), limit * scale);
    if (front.x < s.bias) return true;
    if (all_ && front.y > 2.0 * s.bias) {
      hidden = 1.0;
      return true;
    }
    float reach = WIDE(front.x);
    int finer = clamp(int(floor(log2(${reach_}.0 / reach))), 0, level - first);
    if (finer > 0) {
      level -= finer;
      return false;
    }
    // For a body that moves as little as can be is left for the finer one: where one map hands over to the other the edge would tremble.
    float near = level > first ? ${shares ? 1 : reach_ / 2}.0 / s.spread : s.bias;
    vec3 part = hiddenBy(s, clamp(reach, 2.0, ${reach_}.0), near, limit * scale);
    hidden += part.x;
    // Between two things at different depths the map knows of a gap that is not there: what is covered all around is dark.
    if (all_) covered = part.y * 4.0 - 3.0;
    // Only near the finest map: a rough one may have missed a blade.
    bool last = near == s.bias || max(hidden, covered) >= 1.0 || part.z == 0.0 && level <= first + 2;
    limit = near / scale;
    level--;
    return last;
  }`;

/**
 * Where a pixel is, for whoever draws over the whole screen. Not from the depth of the picture: with a camera that sees from 0.1 m on that is a
 * tenth of a millimetre wrong at 12 m and more with the square of that, and then a wall beside a lamp shadows itself in rows of dots.
 */
export const PLACE = /* glsl */ `
  uniform highp sampler2D facingMap; // which way a pixel faces
  uniform highp sampler2D aheadMap; // how many metres ahead it is: below 0 a fighter, 0 nothing
  uniform mat4 fromClip, toWorld;
  vec3 placeAt(vec2 uv, float ahead) {
    ahead = ahead == 0.0 ? 2000.0 : abs(ahead);
    return vec3((uv * 2.0 - 1.0) * vec2(fromClip[0][0], fromClip[1][1]) * ahead, -ahead);
  }
  vec3 placeAt(ivec2 at, float ahead) { return placeAt((vec2(at) + 0.5) / vec2(textureSize(aheadMap, 0)), ahead); }
  // The least an edge is softened over, or it would show steps: in metres, as wide as a pixel looks at this distance.
  float pixelAt(vec3 p) {
    return -p.z * 1.5 * fromClip[1][1] / float(textureSize(aheadMap, 0).y);
  }`;

/** What `PLACE` reads, one for all. */
export const SCREEN = {
  facingMap: { value: null as Texture | null },
  aheadMap: { value: null as Texture | null },
  fromClip: { value: new Matrix4() },
  toWorld: { value: new Matrix4() },
};
