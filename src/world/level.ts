import RAPIER from '@dimforge/rapier3d-compat';
import { BoxGeometry, GridHelper, Mesh, MeshStandardMaterial, OctahedronGeometry, PointLight, type Scene, type Vector3Tuple } from 'three';
import type { FighterKind } from '../config.ts';

export type Level = {
  spawn: Vector3Tuple;
  beacons: Vector3Tuple[];
  enemies: { kind: FighterKind; position: Vector3Tuple }[];
};

/** A static box you can see and stand on. `position` is its centre. */
export function addBox(
  scene: Scene,
  physics: RAPIER.World,
  size: Vector3Tuple,
  position: Vector3Tuple,
  material: MeshStandardMaterial,
): Mesh {
  const mesh = new Mesh(new BoxGeometry(...size), material);
  mesh.position.set(...position);
  mesh.castShadow = mesh.receiveShadow = true;
  scene.add(mesh);

  const [x, y, z] = size;
  physics.createCollider(RAPIER.ColliderDesc.cuboid(x / 2, y / 2, z / 2).setTranslation(...position));
  return mesh;
}

/** A checkpoint: a slab with a crystal floating above it. */
function addBeacon(scene: Scene, physics: RAPIER.World, [x, y, z]: Vector3Tuple): void {
  addBox(scene, physics, [0.7, 0.5, 0.7], [x, y + 0.25, z], new MeshStandardMaterial({ color: 0x3c4448, roughness: 0.9 }));
  const crystal = new Mesh(new OctahedronGeometry(0.22), new MeshStandardMaterial({ color: 0x9fe8d8, emissive: 0x3fd0b0, emissiveIntensity: 2 }));
  crystal.scale.y = 1.7;
  crystal.position.set(x, y + 1.1, z);
  const light = new PointLight(0x5fe0c4, 8, 8);
  light.position.copy(crystal.position);
  scene.add(crystal, light);
}

/** Test ground, 40 m wide with its top at y = 0. Blender levels will replace it and return the same data. */
export function createLevel(scene: Scene, physics: RAPIER.World): Level {
  const size = 40;
  const floor = new MeshStandardMaterial({ color: 0x8a8a8a, roughness: 0.9 });
  const block = new MeshStandardMaterial({ color: 0x74787d, roughness: 0.9 });
  addBox(scene, physics, [size, 1, size], [0, -0.5, 0], floor);

  const grid = new GridHelper(size, size, 0x444444, 0x6c6c6c); // 1 m cells
  grid.position.y = 0.01;
  scene.add(grid);

  for (const x of [-7, 7]) for (const z of [4, 12]) addBox(scene, physics, [1.2, 4, 1.2], [x, 2, z], block);
  addBox(scene, physics, [10, 1.2, 5], [0, 0.6, 17], block); // raised platform and the steps to it
  for (let i = 0; i < 3; i++) addBox(scene, physics, [4, 0.3 * (i + 1), 0.5], [0, 0.15 * (i + 1), 13.25 + i * 0.5], block);

  const beacons: Vector3Tuple[] = [[-2.5, 0, -13]];
  for (const beacon of beacons) addBeacon(scene, physics, beacon);

  return {
    spawn: [0, 0.1, -13],
    beacons,
    enemies: [
      { kind: 'dummy', position: [5, 0.1, -9] },
      { kind: 'sentry', position: [0, 0.1, 5] },
      { kind: 'sentry', position: [-3, 1.3, 17] },
      { kind: 'sentry', position: [3, 1.3, 17] },
    ],
  };
}
