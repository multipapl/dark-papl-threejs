import {
  DepthTexture, HalfFloatType, MathUtils, Matrix4, MeshBasicMaterial, NearestFilter, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget,
  type DirectionalLight, type PerspectiveCamera, type Scene, type WebGLRenderer,
} from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { PICTURE } from '../config.ts';
import { SHADOW_MAPS, SUN_REACHES } from './shadows.ts';
import { SKY_COVER } from './sky-cover.ts';

export const SOLID = 1; // the layer of what casts shadows: glows and other see-through things have no depth
const SCALE = 0.5; // of the screen, along each side

const SURFACE = `
  uniform highp sampler2D depthMap;
  uniform mat4 fromClip; // to the space of the camera
  varying vec2 vUv;
  vec3 surface(vec2 uv) {
    vec4 p = fromClip * vec4(vec3(uv, textureLod(depthMap, uv, 0.0).r) * 2.0 - 1.0, 1.0);
    return p.xyz / p.w;
  }`;

const VERTEX = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

/** What the corners hide from the sky, and the haze with the light in it. Every standard material reads the result: see `shelter`. */
export class Picture {
  private solid = new WebGLRenderTarget(1, 1, { minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: new DepthTexture(1, 1) });
  private raw = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  private smooth = this.raw.clone();
  private paint = new MeshBasicMaterial({ colorWrite: false });
  private behind = new MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 4 }); // a hair, so that the picture itself wins
  private shared = { depthMap: { value: this.solid.depthTexture }, fromClip: { value: new Matrix4() } };
  private look = new FullScreenQuad(new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      ...this.shared, ...SKY_COVER, ...SHADOW_MAPS,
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
      uniform highp sampler3D bounceMap;
      uniform vec3 bounceFrom, bounceSize, bounceCells;

      vec3 lightAt(vec3 at) {
        vec3 uvw = clamp((at - bounceFrom) / bounceSize, 0.5 / bounceCells, 1.0 - 0.5 / bounceCells);
        float depth = bounceCells.z + 2.0;
        vec3 color = textureLod(bounceMap, vec3(uvw.xy, (uvw.z * bounceCells.z + 1.0) / (7.0 * depth)), 0.0).rgb * 0.282 * bounceOn;
        return color + sunLight * sunReaches(at);
      }

      void main() {
        vec3 p = surface(vUv);
        float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
        float open = 1.0;
        if (p.z > -120.0) {
          vec2 texel = 1.0 / vec2(textureSize(depthMap, 0));
          vec3 r = surface(vUv + vec2(texel.x, 0.0)) - p, l = p - surface(vUv - vec2(texel.x, 0.0));
          vec3 u = surface(vUv + vec2(0.0, texel.y)) - p, d = p - surface(vUv - vec2(0.0, texel.y));
          vec3 n = normalize(cross(abs(r.z) < abs(l.z) ? r : l, abs(u.z) < abs(d.z) ? u : d));
          float reach = min(radius * scale / -p.z, 0.25), hidden = 0.0;
          for (int i = 0; i < 16; i++) {
            float t = (float(i) + noise) / 16.0, turn = (float(i) * 2.39996 + noise * 6.28318);
            vec2 at = vUv + vec2(cos(turn), sin(turn)) * t * reach * vec2(texel.x / texel.y, 1.0);
            vec3 v = surface(at) - p;
            float far = dot(v, v);
            hidden += max(dot(v, n) - 0.01 + 0.004 * p.z, 0.0) / (far + 0.01) * sqrt(t) * max(1.0 - far / (radius * radius), 0.0);
          }
          open = mix(0.2, 1.0, exp(-hidden * radius * contact)); // never black, also in a corner right in front of the camera
        }

        vec3 way = mat3(toWorld) * p, from = toWorld[3].xyz;
        float range = min(length(way), 45.0);
        way = normalize(way);
        vec3 glow = vec3(0.0);
        float clear = 1.0;
        for (int i = 0; i < 16; i++) {
          float a = (float(i) + noise) / 16.0, step_ = range * 2.0 * a / 16.0;
          vec3 at = from + way * range * a * a;
          float thick = haze.x * exp(-max(at.y + 6.0, 0.0) / haze.y) * step_;
          glow += clear * thick * lightAt(at);
          clear *= exp(-thick);
        }
        gl_FragColor = vec4(glow, open);
      }`,
  }));
  private soften = new FullScreenQuad(new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: { ...this.shared, raw: { value: this.raw.texture } },
    vertexShader: VERTEX,
    fragmentShader: `
      ${SURFACE}
      uniform sampler2D raw;
      void main() {
        vec2 texel = 1.0 / vec2(textureSize(raw, 0));
        float here = surface(vUv).z, sum = 0.0;
        vec4 color = vec4(0.0);
        for (int y = -2; y <= 2; y++) for (int x = -2; x <= 2; x++) {
          vec2 at = vUv + vec2(x, y) * texel;
          float w = max(1.0 - abs(surface(at).z - here) / (0.03 * -here), 0.0) + 1e-4;
          color += textureLod(raw, at, 0.0) * w;
          sum += w;
        }
        gl_FragColor = color / sum;
      }`,
  }));

  /** Draws the depth of what is solid: of the screen, and in half the size to read. */
  depth(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera): DepthTexture {
    const size = renderer.getDrawingBufferSize(new Vector2()).multiplyScalar(SCALE).ceil();
    if (this.raw.width !== size.x || this.raw.height !== size.y) for (const target of [this.solid, this.raw, this.smooth]) target.setSize(size.x, size.y);

    const { mask } = camera.layers;
    camera.layers.set(SOLID);
    scene.overrideMaterial = this.paint;
    renderer.setRenderTarget(this.solid);
    renderer.render(scene, camera);
    // The depth of the screen itself too: the shadows cost too much to work them out for walls behind walls.
    scene.overrideMaterial = this.behind;
    renderer.setRenderTarget(null);
    renderer.render(scene, camera);
    scene.overrideMaterial = null;
    camera.layers.mask = mask;
    return this.solid.depthTexture!;
  }

  /** The screen must have its depth already. */
  render(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, sun: DirectionalLight): void {

    this.shared.fromClip.value.copy(camera.projectionMatrixInverse);
    const { uniforms } = this.look.material as ShaderMaterial;
    uniforms.toWorld.value.copy(camera.matrixWorld);
    uniforms.sunLight.value.setFromColor(sun.color).multiplyScalar(sun.intensity * PICTURE.shafts / (4 * Math.PI));
    uniforms.scale.value = camera.projectionMatrix.elements[5] / 2;
    uniforms.radius.value = PICTURE.contactSize;
    uniforms.contact.value = PICTURE.contact;
    // Seen from above, the haze would fill the pits with grey: it is there for whoever is down in it.
    // shortcut: the heights are those of the Bell Foundry, take them from the level when there is a second one.
    const down = 1 - MathUtils.smoothstep(camera.position.y, -1, 0.5); // the ceiling of the undercroft is between
    uniforms.haze.value.set(PICTURE.lowHaze * down, PICTURE.lowHazeHeight);
    renderer.setRenderTarget(this.raw);
    this.look.render(renderer);
    renderer.setRenderTarget(this.smooth);
    this.soften.render(renderer);
    renderer.setRenderTarget(null);

    SKY_COVER.air.value = this.smooth.texture;
    SKY_COVER.airDepth.value = this.solid.depthTexture!;
    SKY_COVER.airRange.value.set(2 * camera.far * camera.near, -2 * (camera.far - camera.near), 2 * camera.far).multiplyScalar(0.5);
    renderer.render(scene, camera);
  }
}
