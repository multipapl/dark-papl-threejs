import { DirectionalLight, PMREMGenerator, Scene, Vector3, type WebGLRenderer, type WebGLRenderTarget } from 'three';
import { Sky } from 'three/addons/objects/Sky.js';
import { SUN } from '../config.ts';

const SUN_DISTANCE = 60;
// shortcut: one fixed shadow box around the origin, make it follow the player once a level outgrows it
const SHADOW_RANGE = 30;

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

    scene.add(this.sky, this.sun);
    scene.environmentIntensity = SUN.ambient;
    this.setSun(SUN.elevation, SUN.azimuth);
  }

  /** Moves the sun and relights the scene. Too slow for every frame: it re-bakes the ambient light. */
  setSun(elevation: number, azimuth: number): void {
    const direction = new Vector3().setFromSphericalCoords(1, Math.PI / 2 - elevation, azimuth);
    const { sunPosition, showSunDisc } = this.sky.material.uniforms;
    sunPosition.value.copy(direction);
    this.sun.position.copy(direction).multiplyScalar(SUN_DISTANCE);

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
