import {
  BackSide,
  Camera,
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
  WebGLRenderTarget,
  type Object3D,
  type PerspectiveCamera,
  type WebGLRenderer,
} from 'three';
import { PICTURE, SKY, SUN } from '../config.ts';
import { BounceLight } from './bounce-light.ts';
import { joinStills } from './join-stills.ts';
import { SOLID } from './painter.ts';
import { Picture } from './picture.ts';
import { Shadows } from './shadows.ts';
import { SKY_COVER, usedTo } from './sky-cover.ts';

const SUN_DISTANCE = 60;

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
  private shadows: Shadows;
  private player = new Vector3();
  private bounce?: BounceLight;
  private eyes = 0; // what they multiply everything by now, 0 before the first look
  private pmrem: PMREMGenerator;
  private ambient?: WebGLRenderTarget;
  private scene: Scene;
  private renderer: WebGLRenderer;

  constructor(scene: Scene, renderer: WebGLRenderer) {
    this.scene = scene;
    this.renderer = renderer;
    this.pmrem = new PMREMGenerator(renderer);
    this.shadows = new Shadows(renderer);

    scene.matrixWorldAutoUpdate = false; // `render` does it once for all the times it is drawn
    scene.fog = this.fog;
    scene.add(this.sky, this.sun, this.sun.target);
    this.update();
  }

  /** Keeps the shadows around the player, and takes over the numbers the debug panel turns. */
  follow(position: Vector3): void {
    this.apply();
    this.player.copy(position);
  }

  /** Takes in the level, which has to stand in the scene, and nobody else yet. */
  addLevel(): void {
    this.bounce = new BounceLight(this.scene, this.renderer, this.sun);
    this.shadows.settle(this.scene, joinStills(this.scene));
  }

  /**
   * Has the shaders ready before the first frame, all of them compiled side by side. Without it the game stands still whenever something is seen for
   * the first time, for a second and more. `later` is what may come into the scene while the game runs.
   */
  async compile(camera: PerspectiveCamera, later: Object3D[]): Promise<void> {
    const { renderer, scene } = this;
    const { inside, onScreen } = this.picture.standIns;
    const passes = (parts: Mesh[]) => renderer.compileAsync(new Scene().add(...parts), new Camera());
    const target = new WebGLRenderTarget(1, 1);
    renderer.setRenderTarget(target); // three.js has one shader for a texture and another for the screen
    const intoTextures = passes([...inside, ...this.shadows.standIns]);
    renderer.setRenderTarget(null);
    await Promise.all([intoTextures, passes(onScreen), renderer.compileAsync(scene, camera), ...later.map((thing) => renderer.compileAsync(thing, camera, scene))]);
    target.dispose();
  }

  render(camera: PerspectiveCamera, frameTime: number): void {
    const { render: count } = this.renderer.info;
    const { frame } = count;
    this.scene.updateMatrixWorld();
    camera.updateMatrixWorld();
    const [solids, lamps]: [Mesh[], PointLight[]] = [[], []];
    this.scene.traverseVisible((part) => {
      if (part instanceof PointLight) lamps.push(part); // in the order three.js hands them to the shaders
      if (!part.castShadow || !(part instanceof Mesh)) return;
      part.layers.enable(SOLID);
      solids.push(part);
    });
    if (this.bounce) {
      this.bounce.step(this.sun, this.player.clone().setY(this.player.y + 1.5), frameTime);
      // By where the player stands and not by what is in the picture: a turn of the camera or somebody before a lamp changes nothing.
      const now = usedTo(this.bounce.around);
      this.eyes = this.eyes ? MathUtils.damp(this.eyes, now, 1 / PICTURE.eyesTime, frameTime) : now;
      this.renderer.toneMappingExposure *= this.eyes;
    }
    this.picture.look(this.renderer, solids, camera);
    this.shadows.render(solids, lamps, camera, this.sun, this.player);
    this.shadows.addAround(this.picture.around(this.renderer));
    this.picture.light(this.renderer, camera, this.sun);
    count.frame = frame; // still the same one, or every skeleton would be worked out again
    this.renderer.autoClear = false; // the screen has its depth already
    this.renderer.render(this.scene, camera);
    this.picture.finish(this.renderer, camera);
    this.renderer.autoClear = true;
  }

  private apply(): void {
    this.renderer.toneMappingExposure = SKY.exposure * PICTURE.brighter;
    SKY_COVER.figures.value = PICTURE.figures;
    this.sun.intensity = SUN.intensity;
    this.scene.environmentIntensity = SUN.ambient;
    this.fog.near = SKY.fogNear;
    this.fog.far = SKY.fogFar;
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
