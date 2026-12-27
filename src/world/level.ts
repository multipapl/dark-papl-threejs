import RAPIER from '@dimforge/rapier3d-compat';
import { BoxGeometry, GridHelper, Group, Mesh, MeshStandardMaterial, OctahedronGeometry, PointLight, TorusGeometry, type Scene, type Vector3Tuple } from 'three';
import type { BodyId } from '../characters/models.ts';
import type { FighterKind } from '../config.ts';
import type { Loot, WeaponId } from '../items.ts';
import type { Mover } from './mover.ts';

/** Somewhere to stand, and where to look: 0 is +Z. */
export type Spot = { position: Vector3Tuple; yaw: number };

export type Level = {
  spawn: Spot;
  beacons: { position: Vector3Tuple; spawn: Spot }[];
  enemies: { kind: FighterKind; body: BodyId; spot: Spot; weapon?: WeaponId; shards?: number }[];
  pickups: { id: string; loot: Loot; position: Vector3Tuple }[]; // `id` is saved, so never reuse one
  movers: Mover[];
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
export function addBeacon(scene: Scene, physics: RAPIER.World, [x, y, z]: Vector3Tuple): void {
  addBox(scene, physics, [0.7, 0.5, 0.7], [x, y + 0.25, z], new MeshStandardMaterial({ color: 0x3c4448, roughness: 0.9 }));
  const crystal = new Mesh(new OctahedronGeometry(0.22), new MeshStandardMaterial({ color: 0x9fe8d8, emissive: 0x3fd0b0, emissiveIntensity: 2 }));
  crystal.scale.y = 1.7;
  crystal.position.set(x, y + 1.1, z);
  const light = new PointLight(0x5fe0c4, 8, 8);
  light.position.copy(crystal.position);
  scene.add(crystal, light);
}

/** Something to pick up: a small pale light. */
export function createPickup(scene: Scene, [x, y, z]: Vector3Tuple): Mesh {
  const mesh = new Mesh(new OctahedronGeometry(0.1), new MeshStandardMaterial({ color: 0xffffff, emissive: 0xdfe9ff, emissiveIntensity: 5 }));
  mesh.position.set(x, y + 0.35, z);
  scene.add(mesh);
  return mesh;
}

/** What a dead player leaves behind: a ring of light with the lost motes. */
export function createRemnant(scene: Scene): Group {
  const ring = new Mesh(new TorusGeometry(0.38, 0.03, 8, 40), new MeshStandardMaterial({ color: 0xffd9a0, emissive: 0xffa63d, emissiveIntensity: 4 }));
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.45;
  const light = new PointLight(0xffb45a, 6, 6);
  light.position.y = 0.6;
  const remnant = new Group().add(ring, light);
  scene.add(remnant);
  return remnant;
}

/** Test ground, 40 m wide with its top at y = 0. For tests, for trying things out, and when the real level is not on the disk. */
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

  const beacons: Level['beacons'] = [
    { position: [-2.5, 0, -13], spawn: { position: [-1, 0.1, -13], yaw: 0 } },
    { position: [-15, 0, 12], spawn: { position: [-13.5, 0.1, 12], yaw: 0 } },
  ];
  for (const { position } of beacons) addBeacon(scene, physics, position);

  return {
    spawn: { position: [0, 0.1, -13], yaw: 0 },
    movers: [],
    beacons,
    enemies: [
      { kind: 'dummy', body: 'paper', spot: { position: [5, 0.1, -9], yaw: Math.PI } },
      { kind: 'sentry', body: 'hood', spot: { position: [0, 0.1, 5], yaw: Math.PI } },
      { kind: 'sentry', body: 'charcoal', spot: { position: [-3, 1.3, 17], yaw: Math.PI }, weapon: 'maul' },
      { kind: 'sentry', body: 'hood', spot: { position: [3, 1.3, 17], yaw: Math.PI }, weapon: 'axe', shards: 6 },
    ],
    pickups: [
      { id: 'test-shards', loot: { consumable: 'shard', count: 8 }, position: [2.5, 0, -14] },
      { id: 'test-thorn', loot: { weapon: 'thorn' }, position: [8.5, 0, 4] },
      { id: 'test-axe', loot: { weapon: 'axe' }, position: [-8.5, 0, 4] },
      { id: 'test-glaive', loot: { weapon: 'glaive' }, position: [-8.5, 0, 12] },
      { id: 'test-maul', loot: { weapon: 'maul' }, position: [0, 1.2, 18.5] },
    ],
  };
}
