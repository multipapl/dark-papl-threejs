import {
  CustomBlending, DepthTexture, FramebufferTexture, GLSL3, HalfFloatType, LinearMipmapLinearFilter, MathUtils, Matrix4, MeshBasicMaterial, NearestFilter, FloatType, RedFormat, OneFactor, OneMinusDstColorFactor, ShaderMaterial, SrcAlphaFactor, SrcColorFactor, Vector2, Vector3, WebGLRenderTarget, ZeroFactor,
  type DirectionalLight, type Mesh, type PerspectiveCamera, type WebGLRenderer,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { PICTURE } from '../config.ts';
import { Painter } from './painter.ts';
import { PLACE, SCREEN } from './shadow-maps.ts';
import { SHADOW_MAPS, SUN_REACHES } from './shadows.ts';
import { PROBES, SKY_COVER } from './sky-cover.ts';


// For passes of half the size: every place of theirs lies on every second pixel of the screen.
const SURFACE = `
  uniform highp sampler2D depthMap;
  uniform highp sampler2D facingMap;
  uniform mat4 fromClip; // to the space of the camera
  varying vec2 vUv;
  vec2 onPixel(ivec2 place) {
    return (vec2(place * 2) + 0.5) / vec2(textureSize(depthMap, 0));
  }
  vec3 surface(vec2 uv) {
    vec4 p = fromClip * vec4(vec3(uv, textureLod(depthMap, uv, 0.0).r) * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }`;

// From the colours of the screen back to light: `ACESFilmicToneMapping` of three.js, the other way round.
const UNTONE = `
  const mat3 INTO = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 OUT = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  vec3 untone(vec3 color, float exposure) {
    color = mix(color / 12.92, pow((color + 0.055) / 1.055, vec3(2.4)), step(0.04045, color));
    vec3 y = clamp(inverse(OUT) * color, 0.0, 0.97), a = 1.0 - 0.983729 * y, b = 0.0245786 - 0.432951 * y, c = -0.000090537 - 0.238081 * y;
    return max(inverse(INTO) * (sqrt(max(b * b - 4.0 * a * c, 0.0)) - b) / (2.0 * a), 0.0) * 0.6 / exposure;
  }`;

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** Which way each triangle faces, for the camera, and 1 for a figure or 0 for what stands still. */
function makePaint(): MeshBasicMaterial {
  const paint = new MeshBasicMaterial();
  paint.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float still;\nvarying float vStill;\nvarying vec3 vAt, vFacing;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvStill = still;\nvAt = mvPosition.xyz;\nvFacing = normalMatrix * normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vStill;\nvarying vec3 vAt, vFacing;')
      .replace('#include <opaque_fragment>', `vec4 facing = vec4(normalize(cross(dFdx(vAt), dFdy(vAt))), 1.0 - vStill);
        // That trembles a little on a large wall, which knows better itself where it is flat.
        if (vStill > 0.5 && dot(facing.xyz, normalize(vFacing)) > 0.9995) facing.xyz = normalize(vFacing);
        gl_FragColor = facing;`);
  };
  return paint;
}

/**
 * What figures hide from the sky (in a level without baked light: all corners), the haze with the light in it, and what a smooth
 * floor mirrors. Every standard material reads the result: see `shelter`.
 */
export class Picture {
  private solid = new WebGLRenderTarget(1, 1, { type: HalfFloatType, minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: new DepthTexture(1, 1) });
  private raw = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, count: 2 });
  private smooth = this.raw.clone();
  private paint = new Painter(makePaint);
  private behind = new Painter(() => new MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 })); // a hair, so that the picture itself wins
  private screen = new FramebufferTexture(1, 1);
  private before = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter }); // the last frame, smaller and smaller
  private toClipBefore = new Matrix4();
  private keep = new FullScreenQuad(new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: { screen: { value: this.screen }, exposure: { value: 1 } },
    vertexShader: VERTEX,
    fragmentShader: `
      uniform sampler2D screen;
      uniform float exposure;
      varying vec2 vUv;
      ${UNTONE}
      void main() {
        vec2 texel = 1.0 / vec2(textureSize(screen, 0));
        vec3 sum = vec3(0.0);
        for (int i = 0; i < 4; i++) sum += untone(texture2D(screen, vUv + (vec2(i & 1, i >> 1) * 2.0 - 1.0) * texel).rgb, exposure);
        gl_FragColor = vec4(sum / 4.0, 1.0);
      }`,
  }));
  private work = new FullScreenQuad(new ShaderMaterial({
    glslVersion: GLSL3,
    depthTest: false,
    depthWrite: false,
    uniforms: {
      ...SCREEN, ...SKY_COVER, ...SHADOW_MAPS,
      before: { value: this.before.texture },
      toClip: { value: new Matrix4() },
      toClipBefore: { value: new Matrix4() }, // from the space of the camera now to the screen then
      sunLight: { value: new Vector3() },
      scale: { value: 1 },
      haze: { value: new Vector2() },
    },
    vertexShader: VERTEX,
    fragmentShader: `
      ${SURFACE}
      ${SUN_REACHES}
      uniform mat4 toWorld;
      uniform vec3 sunLight;
      uniform vec2 haze;
      uniform float scale, bounceOn;
      uniform sampler2D before;
      uniform mat4 toClip, toClipBefore;
      layout(location = 0) out vec4 aired;
      layout(location = 1) out vec4 mirrored;
      uniform highp sampler3D bounceMap;
      uniform vec3 bounceFrom, bounceSize, bounceCells;
      uniform bool baked;
      ${PROBES}

      vec3 lightAt(vec3 at) {
        vec3 color;
        if (baked) color = probeSide(at, 6.0) / 3.14159;
        else {
          vec3 uvw = clamp((at - bounceFrom) / bounceSize, 0.5 / bounceCells, 1.0 - 0.5 / bounceCells);
          float depth = bounceCells.z + 2.0;
          color = textureLod(bounceMap, vec3(uvw.xy, (uvw.z * bounceCells.z + 1.0) / (7.0 * depth)), 0.0).rgb * 0.282 * bounceOn;
        }
        return color + sunLight * sunReaches(at);
      }

      vec3 onScreen(mat4 to, vec3 at) {
        vec4 c = to * vec4(at, 1.0);
        return vec3(c.xy / c.w * 0.5 + 0.5, c.w);
      }

      // What a floor mirrors: a ray over the depths of the screen. Where it goes out of sight the probes say what light comes from there.
      vec4 mirror(vec3 p, vec3 n, float noise, float turn) {
        vec3 v = normalize(p), way = reflect(v, n);
        float sure = smoothstep(0.35, 0.6, 1.0 + dot(v, n)) * (1.0 - smoothstep(0.0, 0.3, way.z)) * smoothstep(0.5, 0.8, dot(n, transpose(mat3(toWorld))[1])); // walls are too rough
        if (sure == 0.0) return vec4(0.0);
        // Stone is neither rough nor polished: every ray goes a little aside, up and down more, and the filter after this pass joins them.
        way = normalize(way + (cross(v, n) * cos(turn) * 0.1 + n * sin(turn) * 0.16) * sqrt(noise));
        p += n * 0.01 - p * 0.002;
        float t = 0.0, last = 0.0, inSight = 0.0;
        bool hit = false;
        for (int i = 0; i < 16 && !hit; i++) {
          float a = (float(i) + noise) / 16.0;
          last = t;
          t = 0.05 + 70.0 * a * a * a;
          vec3 at = p + way * t, c = onScreen(toClip, at);
          if (c.z < 0.1 || any(greaterThan(abs(c.xy - 0.5), vec2(0.5)))) break;
          float behind = surface(c.xy).z - at.z;
          if (behind <= 0.0) inSight = t;
          hit = behind > 0.0 && behind < 0.3 + (t - last) * 1.5;
        }
        vec3 there = mat3(toWorld) * way, color = probeLight((toWorld * vec4(p + way * inSight, 1.0)).xyz, there) / 3.14159;
        if (hit) {
          for (int i = 0; i < 4; i++) {
            float middle = (last + t) * 0.5;
            vec3 at = p + way * middle;
            if (surface(onScreen(toClip, at).xy).z > at.z) t = middle; else last = middle;
          }
          vec3 at = p + way * t;
          vec2 then = onScreen(toClipBefore, at).xy, edge = smoothstep(vec2(0.0), vec2(0.12), 0.5 - abs(then - 0.5));
          float wide = t * 0.08 / -at.z * scale * float(textureSize(before, 0).y); // texels between two of those rays
          color = mix(color, textureLod(before, then, log2(max(wide, 1.0))).rgb, edge.x * edge.y);
        }
        return vec4(color, 1.0) * sure;
      }

      void main() {
        ivec2 at_ = ivec2(gl_FragCoord.xy);
        vec3 p = surface(onPixel(at_));
        mirrored = vec4(0.0);
        // All 25 values lie in any five by five places, which is what the filter after this pass takes in: nothing of the noise is left.
        ivec2 tile = ivec2(at_.x + at_.y * 2, at_.x * 2 + at_.y) % 5;
        float noise = (float(tile.x * 5 + tile.y) + 0.5) / 25.0;
        if (baked && p.z > -120.0) mirrored = mirror(p, texelFetch(facingMap, at_ * 2, 0).xyz, noise, float(tile.y * 5 + tile.x) / 25.0 * 6.28318);

        vec3 way = mat3(toWorld) * p, from = toWorld[3].xyz;
        float range = min(length(way), 45.0);
        way = normalize(way);
        vec3 glow = vec3(0.0);
        float clear = 1.0;
        for (int i = 0; i < 16 && haze.x > 0.0; i++) {
          float a = (float(i) + noise) / 16.0, step_ = range * 2.0 * a / 16.0;
          vec3 at = from + way * range * a * a;
          float thick = haze.x * exp(-max(at.y + 6.0, 0.0) / haze.y) * step_;
          glow += clear * thick * lightAt(at);
          clear *= exp(-thick);
        }
        aired = vec4(glow, 1.0);
      }`,
  }));
  // How much light from all around gets to a place. Along two lines through every pixel, turned a little from one to the next, all that rises above the
  // surface takes away the part of the sky it covers. What is thin takes away no more than itself: light gets by behind a leg. What is within
  // `CLOSE` of a fighter counts again by itself: a foot has to stand on the floor for the eye. Between walls that would be a drawn black line.
  // What lies farther aside is read from `sparse`, every fourth pixel each way: the card keeps that at hand, all of the picture it does not.
  private sparse = new WebGLRenderTarget(1, 1, { format: RedFormat, type: FloatType, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter });
  private thin = new FullScreenQuad(new ShaderMaterial({
    glslVersion: GLSL3,
    depthTest: false,
    depthWrite: false,
    uniforms: SCREEN,
    vertexShader: VERTEX,
    fragmentShader: `
      ${PLACE}
      out vec4 result;
      void main() {
        ivec2 at = min(ivec2(gl_FragCoord.xy) * 4 + 2, textureSize(depthMap, 0) - 1);
        result = vec4(texelFetch(depthMap, at, 0).r * (texelFetch(facingMap, at, 0).w > 0.5 ? -1.0 : 1.0)); // below 0 is a fighter
      }`,
  }));
  private rawAround = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, minFilter: NearestFilter, magFilter: NearestFilter });
  private look_ = new FullScreenQuad(new ShaderMaterial({
    glslVersion: GLSL3,
    depthTest: false,
    depthWrite: false,
    uniforms: { ...SCREEN, sparse: { value: this.sparse.texture }, size: { value: 1 } },
    vertexShader: VERTEX,
    fragmentShader: `
      ${PLACE}
      #define LINES 2
      #define STEPS 6
      #define CLOSE 0.2
      #define PI 3.14159265
      uniform highp sampler2D sparse;
      uniform float size;
      out vec4 result;
      void main() {
        ivec2 at = ivec2(gl_FragCoord.xy), screen = textureSize(depthMap, 0), tile = ivec2(at.x + at.y * 2, at.x * 2 + at.y) % 5;
        float depth = texelFetch(depthMap, at, 0).r;
        result = vec4(1.0, -1e4, 1.0, 1.0);
        if (depth == 1.0) return;
        vec4 faces = texelFetch(facingMap, at, 0);
        vec3 p = placeAt(at, depth), n = faces.xyz, v = normalize(-p);
        p *= 0.9995; // or a flat wall would see itself
        float turn = (float(tile.x * 5 + tile.y) + 0.5) / 25.0, along = (float(tile.y * 5 + tile.x) + 0.5) / 25.0;
        float reach = min(size * float(screen.y) * 0.5 / (fromClip[1][1] * -p.z), float(screen.y) * 0.4), open = 0.0, close = 0.0, all_ = 0.0;
        for (int line = 0; line < LINES; line++) {
          float angle = (float(line) + turn) * PI / float(LINES);
          vec2 way = vec2(cos(angle), sin(angle));
          vec3 axis = normalize(cross(vec3(way, 0.0), v)), flat_ = n - axis * dot(n, axis);
          float long_ = length(flat_) + 1e-5, lean = sign(dot(flat_, vec3(way, 0.0) - v * dot(vec3(way, 0.0), v))) * acos(clamp(dot(flat_, v) / long_, -1.0, 1.0));
          uint hidden = 0u, touching = 0u; // 32 parts of the half circle over the surface
          for (int side = -1; side <= 1; side += 2) for (int i = 0; i < STEPS; i++) {
            float t = (float(i) + along) / float(STEPS);
            float aside = max(t * t * reach, float(i) + 1.0);
            ivec2 there = at + ivec2(round(way * float(side) * aside));
            if (any(lessThan(there, ivec2(0))) || any(greaterThanEqual(there, screen))) break;
            float seen, figure;
            if (aside < 24.0) {
              seen = texelFetch(depthMap, there, 0).r;
              figure = texelFetch(facingMap, there, 0).w;
            } else {
              seen = texelFetch(sparse, there / 4, 0).r;
              figure = step(seen, 0.0);
              seen = abs(seen);
              there = min(there / 4 * 4 + 2, screen - 1);
            }
            vec3 to = placeAt(there, seen) - p;
            float far = length(to);
            if (far > size) continue;
            float thick = mix(0.5, 0.15, figure);
            vec2 from = acos(clamp(vec2(dot(to / far, v), dot(normalize(to - v * thick), v)), -1.0, 1.0));
            from = clamp((float(side) * from - lean) / PI + 0.5, 0.0, 1.0);
            uvec2 part = uvec2(vec2(min(from.x, from.y), max(from.x, from.y)) * 32.0 + 0.5);
            if (part.y == part.x) continue;
            uint covers = (part.y - part.x == 32u ? ~0u : (1u << (part.y - part.x)) - 1u) << part.x;
            hidden |= covers;
            if (far < CLOSE && figure + faces.w > 0.5) touching |= covers;
          }
          for (int i = 0; i < 32; i++) {
            float a = ((float(i) + 0.5) / 32.0 - 0.5) * PI, counts = long_ * cos(a) * abs(sin(a + lean));
            all_ += counts;
            open += (hidden >> i & 1u) == 0u ? counts : 0.0;
            close += (touching >> i & 1u) == 0u ? counts : 0.0;
          }
        }
        result = vec4(open / all_, p.z, close / all_, 1.0);
      }`,
  }));
  private around_ = new FullScreenQuad(new ShaderMaterial({
    glslVersion: GLSL3,
    depthTest: false,
    depthWrite: false,
    transparent: true,
    blending: CustomBlending, // into one part of `OPEN`, the others are not touched
    blendSrc: ZeroFactor,
    blendDst: SrcColorFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: SrcAlphaFactor,
    uniforms: { ...SCREEN, raw: { value: this.rawAround.texture }, strength: { value: 1 } },
    vertexShader: VERTEX,
    fragmentShader: `
      ${PLACE}
      uniform highp sampler2D raw;
      uniform float strength;
      layout(location = 0) out vec4 open0;
      layout(location = 1) out vec4 open1;
      layout(location = 2) out vec4 open2;
      layout(location = 3) out vec4 open3;
      void main() {
        ivec2 at = ivec2(gl_FragCoord.xy), last = textureSize(raw, 0) - 1;
        vec2 wide = vec2(fromClip[0][0], fromClip[1][1]) * 2.0 / vec2(last + 1), middle = vec2(last + 1) * 0.5;
        vec3 n = texelFetch(facingMap, at, 0).xyz;
        float z = texelFetch(raw, at, 0).y, all_ = 0.0;
        vec2 sum = vec2(0.0);
        vec3 p = vec3((vec2(at) + 0.5 - middle) * wide * -z, z);
        // All 25 turns lie in any five by five pixels: nothing of the pattern is left on a surface.
        for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
          ivec2 there = clamp(at + ivec2(x, y), ivec2(0), last);
          vec3 seen = texelFetch(raw, there, 0).xyz;
          vec3 q = vec3((vec2(there) + 0.5 - middle) * wide * -seen.y, seen.y);
          float counts = max(1.0 - abs(dot(q - p, n)) / (0.004 * -z), 0.0) + 1e-4;
          sum += seen.xz * counts;
          all_ += counts;
        }
        open0 = open1 = open3 = vec4(1.0);
        sum /= all_;
        // Pale stone in a corner lights itself (Jimenez and others, Practical Realtime Strategies for Accurate Indirect Occlusion), here 0.35 of it.
        float open = max(((sum.x * 0.3818 - 1.0366) * sum.x + 1.6546) * sum.x, sum.x);
        open2 = vec4(1.0, 1.0, 1.0, sqrt(pow(open * sum.y, strength)));
      }`,
  }));
  private soften = new FullScreenQuad(new ShaderMaterial({
    glslVersion: GLSL3,
    depthTest: false,
    depthWrite: false,
    uniforms: { ...SCREEN, raw: { value: this.raw.textures[0] }, rawMirror: { value: this.raw.textures[1] } },
    vertexShader: VERTEX,
    fragmentShader: `
      ${SURFACE}
      uniform sampler2D raw, rawMirror;
      layout(location = 0) out vec4 aired;
      layout(location = 1) out vec4 mirrored;
      void main() {
        ivec2 place = ivec2(gl_FragCoord.xy), last = textureSize(raw, 0) - 1;
        float here = surface(onPixel(place)).z, sum = 0.0;
        aired = mirrored = vec4(0.0);
        for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
          ivec2 at = clamp(place + ivec2(x, y), ivec2(0), last);
          float w = max(1.0 - abs(surface(onPixel(at)).z - here) / (0.03 * -here), 0.0) + 1e-4;
          aired += texelFetch(raw, at, 0) * w;
          mirrored += texelFetch(rawMirror, at, 0) * w;
          sum += w;
        }
        aired /= sum;
        mirrored /= sum;
      }`,
  }));

  // The glow of what is brighter than the screen can show, wide and faint, from the picture that was just drawn.
  private bright = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter });
  private blurred = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  private pick = new FullScreenQuad(new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: { before: { value: this.before.texture }, exposure: { value: 1 } },
    vertexShader: VERTEX,
    fragmentShader: `
      uniform sampler2D before;
      uniform float exposure;
      varying vec2 vUv;
      void main() {
        vec3 color = textureLod(before, vUv, 1.0).rgb;
        float most = max(max(color.r, color.g), color.b) * exposure;
        gl_FragColor = vec4(color * smoothstep(0.5, 2.0, most), 1.0);
      }`,
  }));
  private blur = new FullScreenQuad(new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: { bright: { value: this.bright.texture } },
    vertexShader: VERTEX,
    fragmentShader: `
      uniform sampler2D bright;
      varying vec2 vUv;
      // A rougher copy laid out smoothly: its texels would show as squares.
      vec3 smooth_(float level) {
        vec2 size = vec2(textureSize(bright, int(level))), at = vUv * size - 0.5, part = fract(at), corner = at - part;
        vec2 a = part * part, b = a * part, w0 = (1.0 - part) * (1.0 - part) * (1.0 - part) / 6.0, w1 = (4.0 - 6.0 * a + 3.0 * b) / 6.0, w3 = b / 6.0, w2 = 1.0 - w0 - w1 - w3;
        vec2 first = w0 + w1, last = w2 + w3, from = (corner - 0.5 + w1 / first) / size, to = (corner + 1.5 + w3 / last) / size;
        return (textureLod(bright, from, level).rgb * first.x + textureLod(bright, vec2(to.x, from.y), level).rgb * last.x) * first.y
          + (textureLod(bright, vec2(from.x, to.y), level).rgb * first.x + textureLod(bright, to, level).rgb * last.x) * last.y;
      }
      void main() {
        gl_FragColor = vec4(smooth_(0.0) * 0.1 + smooth_(1.0) * 0.12 + smooth_(2.0) * 0.16 + smooth_(3.0) * 0.2 + smooth_(4.0) * 0.22 + smooth_(5.0) * 0.2, 1.0);
      }`,
  }));
  private glow = new FullScreenQuad(new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    transparent: true,
    blending: CustomBlending, // as much as is left up to white
    blendSrc: OneMinusDstColorFactor,
    blendDst: OneFactor,
    uniforms: { blurred: { value: this.blurred.texture }, exposure: { value: 1 }, strength: { value: 1 } },
    vertexShader: VERTEX,
    fragmentShader: `
      uniform sampler2D blurred;
      uniform float exposure, strength;
      varying vec2 vUv;
      void main() {
        vec3 light = texture2D(blurred, vUv).rgb * exposure * strength * 0.05;
        vec3 color = mix(light * 12.92, 1.055 * pow(light, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, light));
        float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy + 17.0, vec2(0.06711056, 0.00583715))));
        gl_FragColor = vec4(floor(color * 255.0 + noise) / 255.0, 1.0);
      }`,
  }));

  /** Draws how far everything solid is and which way it faces, for `SCREEN`. */
  look(renderer: WebGLRenderer, solids: Mesh[], camera: PerspectiveCamera): void {
    const { x: width, y: height } = renderer.getDrawingBufferSize(new Vector2());
    if (this.solid.width !== width || this.solid.height !== height) {
      const [across, up] = [Math.ceil(width / 2), Math.ceil(height / 2)];
      this.solid.setSize(width, height);
      this.rawAround.setSize(width, height);
      this.sparse.setSize(Math.ceil(width / 4), Math.ceil(height / 4));
      for (const target of [this.raw, this.smooth]) target.setSize(across, up);
      this.before.setSize(across >> 1, up >> 1);
      for (const target of [this.bright, this.blurred]) target.setSize(across >> 2, up >> 2);
      this.screen.dispose();
      this.screen.image = { width, height };
      this.screen.needsUpdate = true;
    }
    SCREEN.depthMap.value = this.solid.depthTexture;
    SCREEN.facingMap.value = this.solid.texture;
    SCREEN.fromClip.value.copy(camera.projectionMatrixInverse);
    SCREEN.toWorld.value.copy(camera.matrixWorld);

    renderer.setRenderTarget(this.solid);
    renderer.clear();
    renderer.autoClear = false;
    this.paint.draw(renderer, solids, camera);
    // The depth of the screen itself too: the shadows cost too much to work them out for walls behind walls.
    renderer.setRenderTarget(null);
    renderer.clear();
    this.behind.draw(renderer, solids, camera);
    renderer.autoClear = true;
  }

  /** How much light from all around every pixel gets, for `OPEN`. */
  around(renderer: WebGLRenderer): FullScreenQuad {
    (this.look_.material as ShaderMaterial).uniforms.size.value = PICTURE.contactSize;
    (this.around_.material as ShaderMaterial).uniforms.strength.value = PICTURE.contact;
    renderer.setRenderTarget(this.sparse);
    this.thin.render(renderer);
    renderer.setRenderTarget(this.rawAround);
    this.look_.render(renderer);
    return this.around_;
  }

  /** Works out what the materials read, after the shadows. */
  light(renderer: WebGLRenderer, camera: PerspectiveCamera, sun: DirectionalLight): void {
    const { uniforms } = this.work.material as ShaderMaterial;
    uniforms.toClip.value.copy(camera.projectionMatrix);
    uniforms.toClipBefore.value.multiplyMatrices(this.toClipBefore, camera.matrixWorld);
    uniforms.sunLight.value.setFromColor(sun.color).multiplyScalar(sun.intensity * PICTURE.shafts / (4 * Math.PI));
    uniforms.scale.value = camera.projectionMatrix.elements[5] / 2;
    // Seen from above, the haze would fill the pits with grey: it is there for whoever is down in it.
    // shortcut: the heights are those of the Bell Foundry, take them from the level when there is a second one.
    const down = 1 - MathUtils.smoothstep(camera.position.y, -1, 0.5); // the ceiling of the undercroft is between
    uniforms.haze.value.set(PICTURE.lowHaze * down, PICTURE.lowHazeHeight);
    renderer.setRenderTarget(this.raw);
    this.work.render(renderer);
    renderer.setRenderTarget(this.smooth);
    this.soften.render(renderer);
    renderer.setRenderTarget(null);

    SKY_COVER.air.value = this.smooth.textures[0];
    SKY_COVER.mirror.value = this.smooth.textures[1];
  }

  /** Keeps the drawn picture for the floors of the next frame, and lays the glow over it. */
  finish(renderer: WebGLRenderer, camera: PerspectiveCamera): void {
    renderer.copyFramebufferToTexture(this.screen);
    for (const { material } of [this.keep, this.pick, this.glow]) (material as ShaderMaterial).uniforms.exposure.value = renderer.toneMappingExposure;
    (this.glow.material as ShaderMaterial).uniforms.strength.value = PICTURE.glow;
    renderer.setRenderTarget(this.before);
    this.keep.render(renderer);
    renderer.setRenderTarget(this.bright);
    this.pick.render(renderer);
    renderer.setRenderTarget(this.blurred);
    this.blur.render(renderer);
    renderer.setRenderTarget(null);
    this.glow.render(renderer);
    this.toClipBefore.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
  }
}
