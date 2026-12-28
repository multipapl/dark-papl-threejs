import {
  CustomBlending, DepthTexture, FloatType, FramebufferTexture, GLSL3, HalfFloatType, LinearMipmapLinearFilter, MathUtils, Matrix4, MeshBasicMaterial, NearestFilter, OneFactor, OneMinusDstColorFactor, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget,
  type DirectionalLight, type Mesh, type PerspectiveCamera, type Texture, type WebGLRenderer,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { PICTURE } from '../config.ts';
import { Painter } from './painter.ts';
import { SHADOW_MAPS, SUN_REACHES } from './shadows.ts';
import { PROBES, SKY_COVER } from './sky-cover.ts';

const SCALE = 0.5; // of the screen, along each side

const SURFACE = `
  uniform highp sampler2D depthMap;
  uniform mat4 fromClip; // to the space of the camera
  varying vec2 vUv;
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

/** White is a figure, black what stands still, and in the second target which way each triangle faces, for the camera. */
function makePaint(): MeshBasicMaterial {
  const paint = new MeshBasicMaterial();
  paint.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float still;\nvarying float vStill;\nvarying vec3 vAt, vFacing;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvStill = still;\nvAt = mvPosition.xyz;\nvFacing = normalMatrix * normal;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying float vStill;\nvarying vec3 vAt, vFacing;\nlayout(location = 1) out highp vec4 facing;')
      .replace('#include <opaque_fragment>', `gl_FragColor = vec4(vec3(1.0 - vStill), 1.0);
        facing = vec4(normalize(cross(dFdx(vAt), dFdy(vAt))), 1.0);
        // That trembles a little on a large wall, which knows better itself where it is flat.
        if (vStill > 0.5 && dot(facing.xyz, normalize(vFacing)) > 0.9995) facing.xyz = normalize(vFacing);`);
  };
  return paint;
}

/**
 * What figures hide from the sky (in a level without baked light: all corners), the haze with the light in it, and what a smooth
 * floor mirrors. Every standard material reads the result: see `shelter`.
 */
export class Picture {
  private solid = new WebGLRenderTarget(1, 1, { generateMipmaps: true, minFilter: LinearMipmapLinearFilter, magFilter: NearestFilter, count: 2, depthTexture: new DepthTexture(1, 1) });
  private raw = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, count: 2 });
  private smooth = this.raw.clone();
  private paint = new Painter(makePaint);
  private behind = new Painter(() => new MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 })); // a hair, so that the picture itself wins
  private screen = new FramebufferTexture(1, 1);
  private before = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: LinearMipmapLinearFilter }); // the last frame, smaller and smaller
  private toClipBefore = new Matrix4();
  private shared = { depthMap: { value: this.solid.depthTexture }, fromClip: { value: new Matrix4() } };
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
      ...this.shared, ...SKY_COVER, ...SHADOW_MAPS,
      figures: { value: this.solid.texture },
      before: { value: this.before.texture },
      toClip: { value: new Matrix4() },
      toClipBefore: { value: new Matrix4() }, // from the space of the camera now to the screen then
      toWorld: { value: new Matrix4() },
      sunLight: { value: new Vector3() },
      scale: { value: 1 },
      radius: { value: 1 },
      contact: { value: 1 },
      haze: { value: new Vector2() },
    },
    vertexShader: VERTEX,
    fragmentShader: `
      ${SURFACE}
      ${SUN_REACHES}
      uniform mat4 toWorld;
      uniform vec3 sunLight;
      uniform vec2 haze;
      uniform float scale, radius, contact, bounceOn;
      uniform sampler2D figures, before;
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
        vec3 p = surface(vUv);
        mirrored = vec4(0.0);
        // All 25 values lie in any five by five places, which is what the filter after this pass takes in: nothing of the noise is left.
        ivec2 at_ = ivec2(gl_FragCoord.xy), tile = ivec2(at_.x + at_.y * 2, at_.x * 2 + at_.y) % 5;
        float noise = (float(tile.x * 5 + tile.y) + 0.5) / 25.0;
        float open = 1.0;
        if (p.z > -120.0) {
          vec2 texel = 1.0 / vec2(textureSize(depthMap, 0));
          vec3 r = surface(vUv + vec2(texel.x, 0.0)) - p, l = p - surface(vUv - vec2(texel.x, 0.0));
          vec3 u = surface(vUv + vec2(0.0, texel.y)) - p, d = p - surface(vUv - vec2(0.0, texel.y));
          vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
          if (baked) mirrored = mirror(p, n, noise, float(tile.y * 5 + tile.x) / 25.0 * 6.28318);
          float figure = baked ? textureLod(figures, vUv, 0.0).r : 1.0;
          float reach = min(radius * scale / -p.z, 0.25), hidden = 0.0;
          // A smaller and smaller copy of the figures says at once whether there is any within reach.
          float wide = log2(max(reach * float(textureSize(figures, 0).y), 1.0));
          bool alone = baked && textureLod(figures, vUv, wide).r + textureLod(figures, vUv, wide - 2.0).r == 0.0;
          for (int i = 0; i < 16 && !alone; i++) {
            float t = (float(i) + noise) / 16.0, turn = (float(i) * 2.39996 + noise * 6.28318);
            vec2 at = vUv + vec2(cos(turn), sin(turn)) * t * reach * vec2(texel.x / texel.y, 1.0);
            vec3 v = surface(at) - p;
            float far = dot(v, v);
            hidden += max(figure, textureLod(figures, at, 0.0).r) * max(dot(v, n) - 0.01 + 0.004 * p.z, 0.0) / (far + 0.01) * sqrt(t) * max(1.0 - far / (radius * radius), 0.0);
          }
          open = mix(0.2, 1.0, exp(-hidden * radius * contact)); // never black, also in a corner right in front of the camera
        }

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
        aired = vec4(glow, open);
      }`,
  }));
  private soften = new FullScreenQuad(new ShaderMaterial({
    glslVersion: GLSL3,
    depthTest: false,
    depthWrite: false,
    uniforms: { ...this.shared, raw: { value: this.raw.textures[0] }, rawMirror: { value: this.raw.textures[1] } },
    vertexShader: VERTEX,
    fragmentShader: `
      ${SURFACE}
      uniform sampler2D raw, rawMirror;
      layout(location = 0) out vec4 aired;
      layout(location = 1) out vec4 mirrored;
      void main() {
        vec2 texel = 1.0 / vec2(textureSize(raw, 0));
        float here = surface(vUv).z, sum = 0.0;
        aired = mirrored = vec4(0.0);
        for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
          vec2 at = vUv + vec2(x, y) * texel;
          float w = max(1.0 - abs(surface(at).z - here) / (0.03 * -here), 0.0) + 1e-4;
          aired += textureLod(raw, at, 0.0) * w;
          mirrored += textureLod(rawMirror, at, 0.0) * w;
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

  constructor() {
    Object.assign(this.solid.textures[1], { type: FloatType, generateMipmaps: false, minFilter: NearestFilter });
  }

  /** Draws the depth of what is solid: of the screen, and in half the size to read, also which way it faces. */
  look(renderer: WebGLRenderer, solids: Mesh[], camera: PerspectiveCamera): { depth: Texture; facing: Texture } {
    const size = renderer.getDrawingBufferSize(new Vector2()).multiplyScalar(SCALE).ceil();
    if (this.raw.width !== size.x || this.raw.height !== size.y) for (const target of [this.solid, this.raw, this.smooth]) target.setSize(size.x, size.y);
    if (this.before.width !== size.x >> 1 || this.before.height !== size.y >> 1) {
      this.before.setSize(size.x >> 1, size.y >> 1);
      for (const target of [this.bright, this.blurred]) target.setSize(size.x >> 2, size.y >> 2);
      this.screen.dispose();
      const { x: width, y: height } = renderer.getDrawingBufferSize(new Vector2());
      this.screen.image = { width, height };
      this.screen.needsUpdate = true;
    }

    renderer.setRenderTarget(this.solid);
    renderer.clear();
    renderer.autoClear = false;
    this.paint.draw(renderer, solids, camera);
    // The depth of the screen itself too: the shadows cost too much to work them out for walls behind walls.
    renderer.setRenderTarget(null);
    renderer.clear();
    this.behind.draw(renderer, solids, camera);
    renderer.autoClear = true;
    return { depth: this.solid.depthTexture!, facing: this.solid.textures[1] };
  }

  /** Works out what the materials read, after the shadows. */
  light(renderer: WebGLRenderer, camera: PerspectiveCamera, sun: DirectionalLight): void {
    this.shared.fromClip.value.copy(camera.projectionMatrixInverse);
    const { uniforms } = this.work.material as ShaderMaterial;
    uniforms.toWorld.value.copy(camera.matrixWorld);
    uniforms.toClip.value.copy(camera.projectionMatrix);
    uniforms.toClipBefore.value.multiplyMatrices(this.toClipBefore, camera.matrixWorld);
    uniforms.sunLight.value.setFromColor(sun.color).multiplyScalar(sun.intensity * PICTURE.shafts / (4 * Math.PI));
    uniforms.scale.value = camera.projectionMatrix.elements[5] / 2;
    uniforms.radius.value = PICTURE.contactSize;
    uniforms.contact.value = PICTURE.contact;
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
