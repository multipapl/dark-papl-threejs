import {
  Box3, BufferAttribute, DirectionalLight, FrontSide, Mesh, MeshBasicMaterial, MeshLambertMaterial, MeshStandardMaterial, PointLight, Scene, Vector3,
  type BufferGeometry, type ShaderMaterial, type WebGLRenderer,
} from 'three';
import { LightProbeGridWebGL } from 'three/addons/lighting/LightProbeGridWebGL.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { SUN } from '../config.ts';
import { SKY_COVER } from './sky-cover.ts';

const SPACING = 2; // metres between probes, with 2.6 the daylight leaks through walls
const LOWEST = -7; // metres, there is only rock below
const BRIGHTER = 4.5; // the stone of the blockout is almost black: this stands for its real colour and for the light that bounces twice
const BUDGET = 6; // milliseconds of a frame

/**
 * The light every place gets from the sky it sees and from the lit floors and walls around it. Measured from a copy of the
 * level by a few probes in every frame, some seconds after loading, then it fades in.
 * shortcut: doors count as open and lifts as gone, measure again in `Mover` if that shows.
 */
export class BounceLight {
  done = false; // every place has been measured once
  private grid: LightProbeGridWebGL;
  private copy = new Scene();
  private day: DirectionalLight;
  private sky: Mesh<BufferGeometry, ShaderMaterial>;
  private next = 0;

  constructor(scene: Scene, sky: Mesh<BufferGeometry, ShaderMaterial>, sun: DirectionalLight) {
    const parts: BufferGeometry[] = [];
    const bounds = new Box3();
    scene.updateMatrixWorld();
    scene.traverseVisible((part) => {
      if (part instanceof PointLight) {
        const light = part.clone(false);
        part.getWorldPosition(light.position);
        light.castShadow = true; // or it would shine through the walls
        light.shadow.autoUpdate = false;
        light.shadow.needsUpdate = true;
        this.copy.add(light);
      }
      if (!(part instanceof Mesh) || !(part.material instanceof MeshStandardMaterial) || !part.castShadow) return;
      const { name, color } = part.material;
      if (name === 'moving' || name === 'lamp') return;
      const geometry: BufferGeometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
      for (const attribute of Object.keys(geometry.attributes)) if (attribute !== 'position' && attribute !== 'normal') geometry.deleteAttribute(attribute);
      const stone = color.clone().multiplyScalar(BRIGHTER).toArray().map((part) => Math.min(part, 0.8));
      geometry.setAttribute('color', new BufferAttribute(Float32Array.from({ length: geometry.attributes.position.count * 3 }, (_, i) => stone[i % 3]), 3));
      parts.push(geometry.applyMatrix4(part.matrixWorld));
      if (name !== 'far') bounds.expandByObject(part);
      part.castShadow = false;
    });
    const level = new Mesh(mergeGeometries(parts), new MeshLambertMaterial({ vertexColors: true }));
    level.castShadow = level.receiveShadow = true;
    // In the game the copy, which nobody sees, casts the shadows of all those parts: one thing to draw and not 150, six times for a fire.
    // It casts them with its sides in the light: from the far sides a bright line stays along the foot of every wall.
    const caster = new Mesh(level.geometry, new MeshBasicMaterial({ colorWrite: false, depthWrite: false, shadowSide: FrontSide }));
    caster.castShadow = true;
    scene.add(caster);

    bounds.min.y = LOWEST;
    bounds.max.y += 1;
    const [size, middle] = [bounds.getSize(new Vector3()), bounds.getCenter(new Vector3())];
    this.day = sun.clone(false);
    this.day.position.copy(sun.position).sub(sun.target.position).setLength(size.length()).add(middle);
    this.day.target.position.copy(middle);
    const half = size.length() / 2;
    Object.assign(this.day.shadow.camera, { left: -half, right: half, top: half, bottom: -half, far: half * 4 });
    this.sky = new Mesh(sky.geometry, sky.material.clone());
    this.copy.add(level, this.sky, this.day, this.day.target);

    const cells = size.clone().divideScalar(SPACING).round();
    this.grid = new LightProbeGridWebGL(size.x, size.y, size.z, cells.x, cells.y, cells.z);
    this.grid.position.copy(middle);
    scene.add(this.grid);
    SKY_COVER.bounceFrom.value.copy(bounds.min);
    SKY_COVER.bounceSize.value.copy(size);
    SKY_COVER.bounceCells.value.copy(cells);
  }

  /** Measures on for a part of a frame. */
  step(renderer: WebGLRenderer): void {
    const { gain } = this.sky.material.uniforms;
    if (this.day.intensity !== SUN.intensity || gain.value !== SUN.ambient) this.next = 0; // also when the debug panel turned them
    this.day.intensity = SUN.intensity;
    gain.value = SUN.ambient;

    const { x, y, z } = this.grid.resolution;
    const count = x * y * z;
    const end = performance.now() + BUDGET;
    while (this.next < count && performance.now() < end) {
      const some = Math.min(this.next ? 16 : 1, count - this.next); // the first one compiles the shaders
      this.grid.bake(renderer, this.copy, { start: this.next, count: some, far: 1500 });
      this.next += some;
    }
    SKY_COVER.bounceMap.value = this.grid.texture;
    if (this.next === count) this.done = true;
  }
}
