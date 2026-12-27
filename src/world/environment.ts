import { DirectionalLight, PMREMGenerator, Scene, Vector3, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { SUN } from '../config.ts';

const SUN_DISTANCE = 60;
const SHADOW_RANGE = 45; // around the player
const SHADOW_STEP = 8; // metres the player walks before the shadows follow, or their edges would crawl all the time

/** Sky, sun and ambient light, all driven by one sun direction. */
export class Environment {
  private sky = new Sky();
  private skyScene = new Scene(); // the ambient light is baked from the sky alone
  private sun = new DirectionalLight(SUN.color, SUN.intensity);
  private pmrem: PMREMGenerator;
  private ambient?: WebGLRenderTarget;
  private scene: Scene;

  constructor(scene: Scene, renderer: WebGLRenderer) {
    this.scene = scene;
    this.pmrem = new PMREMGenerator(renderer);
    this.sky.scale.setScalar(1000);

    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(4096, 4096);
    this.sun.shadow.normalBias = 0.03;
    const shadow = this.sun.shadow.camera;
    shadow.left = shadow.bottom = -SHADOW_RANGE;
    shadow.right = shadow.top = SHADOW_RANGE;
    shadow.far = SUN_DISTANCE * 2;

    scene.add(this.sky, this.sun, this.sun.target);
    this.update();
  }

  /** Keeps the shadows around the player. */
  follow(position: Vector3): void {
    const { target } = this.sun;
    if (target.position.distanceTo(position) < SHADOW_STEP) return;
    this.sun.position.sub(target.position).add(position);
    target.position.copy(position);
  }

  /** Applies the SUN config. Call after changing it, but not every frame: it re-bakes the ambient light. */
  update(): void {
    this.sun.intensity = SUN.intensity;
    this.scene.environmentIntensity = SUN.ambient;

    const direction = new Vector3().setFromSphericalCoords(1, Math.PI / 2 - SUN.elevation, SUN.azimuth);
    const { sunPosition, showSunDisc } = this.sky.material.uniforms;
    sunPosition.value.copy(direction);
    this.sun.position.copy(direction).multiplyScalar(SUN_DISTANCE).add(this.sun.target.position);

    // The disc is far too bright for the ambient bake and leaves blotches.
    showSunDisc.value = 0;
    this.skyScene.add(this.sky);
    const ambient = this.pmrem.fromScene(this.skyScene, 0, 0.1, 2000);
    this.scene.add(this.sky);
    showSunDisc.value = 1;

    this.ambient?.dispose();
    this.ambient = ambient;
    this.scene.environment = ambient.texture;
  }
}
