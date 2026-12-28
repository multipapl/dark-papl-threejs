import {
  BackSide,
  Color,
  DirectionalLight,
  Fog,
  MathUtils,
  Mesh,
  PMREMGenerator,
  PointLight,
  Scene,
  ShaderMaterial,
  SphereGeometry,
  Vector3,
  type PerspectiveCamera,
  type WebGLRenderer,
  type WebGLRenderTarget,
} from 'three';
import { PICTURE, SKY, SUN } from '../config.ts';
import { BounceLight, joinStills } from './bounce-light.ts';
import { Picture, SOLID } from './picture.ts';
import { CLEAR_AIR, SKY_COVER } from './sky-cover.ts';

const SUN_DISTANCE = 60;
const SHADOW_RANGE = 45; // around the player
const SHADOW_STEP = 8; // metres the player walks before the shadows follow, or their edges would crawl all the time

/** An overcast sky: two colours and slow heaps of cloud. Its colours are what the screen shows, so the fog can match them. */
function makeSky(): Mesh<SphereGeometry, ShaderMaterial> {
  const material = new ShaderMaterial({
    side: BackSide,
    depthWrite: false,
    uniforms: { zenith: { value: new Color() }, horizon: { value: new Color() }, depths: { value: new Color() }, clouds: { value: 0 }, gain: { value: 1 } },
    vertexShader: `
      varying vec3 vDirection;
      void main() {
        vDirection = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }`,
    fragmentShader: `
      uniform vec3 zenith;
      uniform vec3 horizon;
      uniform vec3 depths;
      uniform float clouds;
      uniform float gain;
      varying vec3 vDirection;

      float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
      float noise(vec2 p) {
        vec2 i = floor(p), f = fract(p);
        f = f * f * (3.0 - 2.0 * f);
        return mix(mix(hash(i), hash(i + vec2(1.0, 0.0)), f.x), mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), f.x), f.y);
      }

      void main() {
        vec3 d = normalize(vDirection);
        vec2 p = d.xz / (max(d.y, 0.0) + 0.16) * vec2(0.9, 1.7); // flat layers, thinner towards the horizon
        float heap = 0.0;
        for (float size = 0.5; size > 0.02; size *= 0.5) {
          heap += size * noise(p);
          p = p * 2.03 + 17.1;
        }
        vec3 color = mix(horizon, zenith, smoothstep(0.0, 0.45, d.y));
        color *= 1.0 + clouds * (heap - 0.5) * smoothstep(0.02, 0.2, d.y);
        gl_FragColor = vec4(mix(color, depths, smoothstep(0.0, -0.5, d.y)) * gain, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  return new Mesh(new SphereGeometry(1000, 32, 24), material);
}

/** Sky, fog, sun and ambient light. */
export class Environment {
  private sky = makeSky();
  private sun = new DirectionalLight(SUN.color, SUN.intensity);
  private fog = new Fog(SKY.horizon, SKY.fogNear, SKY.fogFar);
  private picture = new Picture();
  private bounce?: BounceLight;
  private settled = 0; // 0..1, how much of the bounced light is shown
  private pmrem: PMREMGenerator;
  private ambient?: WebGLRenderTarget;
  private scene: Scene;
  private renderer: WebGLRenderer;

  constructor(scene: Scene, renderer: WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.pmrem = new PMREMGenerator(renderer);

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    const shadow = this.sun.shadow.camera;
    shadow.left = shadow.bottom = -SHADOW_RANGE;
    shadow.right = shadow.top = SHADOW_RANGE;
    shadow.far = SUN_DISTANCE * 2;

    scene.fog = this.fog;
    scene.add(this.sky, this.sun, this.sun.target);
    this.update();
  }

  /** Keeps the shadows around the player, and takes over the numbers the debug panel turns. */
  follow(position: Vector3): void {
    this.apply();
    const { target } = this.sun;
    if (target.position.distanceTo(position) < SHADOW_STEP) return;
    this.sun.position.sub(target.position).add(position);
    target.position.copy(position);
  }

  /** Takes in the level, which has to stand in the scene, and nobody else yet. Without baked light it starts to measure how the light bounces. */
  addBounce(): void {
    if (SKY_COVER.baked.value) return void joinStills(this.scene);
    this.bounce = new BounceLight(this.scene, this.sky, this.sun);
    this.bounce.step(this.renderer);
  }

  render(camera: PerspectiveCamera, frameTime: number): void {
    this.bounce?.step(this.renderer);
    this.settled = MathUtils.damp(this.settled, this.bounce?.done ? 1 : 0, 2, frameTime);
    SKY_COVER.bounceOn.value = PICTURE.on ? this.settled : 0;
    this.scene.traverseVisible((part) => {
      if (!part.castShadow) return;
      part.layers.enable(SOLID);
      if (!(part instanceof PointLight)) return;
      part.shadow.autoUpdate = PICTURE.on && part.getWorldPosition(new Vector3()).distanceTo(this.sun.target.position) < part.distance;
      part.shadow.intensity = PICTURE.on ? 1 : 0;
    });
    if (PICTURE.on) this.picture.render(this.renderer, this.scene, camera, this.sun);
    else {
      Object.assign(SKY_COVER.air, CLEAR_AIR);
      SKY_COVER.mirror.value = null;
      this.renderer.render(this.scene, camera);
    }
  }

  private apply(): void {
    this.renderer.toneMappingExposure = SKY.exposure * (PICTURE.on ? PICTURE.brighter : 1);
    this.sun.shadow.radius = PICTURE.on ? PICTURE.softness : 1;
    this.sun.shadow.normalBias = 0.03 * this.sun.shadow.radius; // softer edges look further aside, and would see their own surface
    SKY_COVER.bounceFloor.value = PICTURE.darkest;
    SKY_COVER.rim.value.copy(this.sun.color).multiplyScalar(PICTURE.on ? PICTURE.rim : 0);
    this.sun.intensity = SUN.intensity;
    this.scene.environmentIntensity = SUN.ambient;
    this.fog.near = SKY.fogNear;
    this.fog.far = SKY.fogFar;
    SKY_COVER.coverDark.value = SUN.indoor;
  }

  /** Applies the colours and the direction of the sun. Not every frame: it re-bakes the ambient light. */
  update(): void {
    const { uniforms } = this.sky.material;
    uniforms.zenith.value.set(SKY.zenith);
    uniforms.horizon.value.set(SKY.horizon);
    uniforms.depths.value.set(SKY.depths);
    uniforms.clouds.value = SKY.clouds;
    this.fog.color.set(SKY.horizon);
    this.sun.color.set(SUN.color);
    this.apply();

    const direction = new Vector3().setFromSphericalCoords(1, Math.PI / 2 - SUN.elevation, SUN.azimuth);
    this.sun.position.copy(direction).multiplyScalar(SUN_DISTANCE).add(this.sun.target.position);

    const alone = new Scene().add(this.sky); // the ambient light is baked from the sky alone
    const ambient = this.pmrem.fromScene(alone, 0, 0.1, 2000);
    this.scene.add(this.sky);

    this.ambient?.dispose();
    this.ambient = ambient;
    this.scene.environment = ambient.texture;
  }
}
