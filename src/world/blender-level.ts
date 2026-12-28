import RAPIER from '@dimforge/rapier3d-compat';
import { Box3, Mesh, MeshStandardMaterial, Vector3, type Object3D, type Scene, type Vector3Tuple } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SKY } from '../config.ts';
import { loadBakedLight } from './baked-light.ts';
import { createBeacon } from './beacon.ts';
import { addGlowSprite, getMarkAssets } from './ground-mark.ts';
import type { Level, Spot } from './level.ts';
import { Mover } from './mover.ts';
import { measureSkyCover } from './sky-cover.ts';
import { addStone } from './stone.ts';

const BEACON_SPAWN = 1.5; // metres in front of the beacon

/** A level made in Blender: `public/assets/environment/<name>.glb`, written by tools/export_level.py. */
export async function loadLevel(name: string, scene: Scene, physics: RAPIER.World): Promise<Level> {
  const { scene: root } = await new GLTFLoader().loadAsync(`${import.meta.env.BASE_URL}assets/environment/${name}.glb`);
  const baked = await loadBakedLight(name, root);
  const level = readLevel(root, scene, physics);
  if (baked) return level;
  const bounds = new Box3();
  root.traverse((part) => {
    if (part instanceof Mesh && roleOf(part) !== 'visual') bounds.expandByObject(part);
  });
  physics.step(); // ray casts see the level only after a step
  measureSkyCover(physics, bounds);
  return level;
}

/** Puts the meshes in the scene and in the physics, and turns the markers into data. Custom properties come as `userData`. */
export function readLevel(root: Object3D, scene: Scene, physics: RAPIER.World): Level {
  root.updateMatrixWorld(true);
  const colliders = new Map<Object3D, RAPIER.Collider>();
  const markers: Object3D[] = [];
  root.traverse((part) => {
    if (part.userData.marker) markers.push(part);
    if (!(part instanceof Mesh)) return;
    const role = roleOf(part);
    if (role !== 'visual') colliders.set(part, addCollider(part, physics));
    part.visible = role !== 'collider';
    part.castShadow = part.receiveShadow = true;
    if (!(part.material instanceof MeshStandardMaterial)) return;
    if (!NO_STONE.has(part.material.name)) addStone(part.material);
    // The haze does not take the glow around a lamp, so it leads the eye from far away.
    if (part.material.name === 'lamp') part.add(addGlowSprite(getMarkAssets().glowTex, 0xff8a33, 1.8, 1.8, SKY.lampHalo));
  });
  scene.add(root);

  const level: Level = { spawn: { position: [0, 0, 0], yaw: 0 }, beacons: [], enemies: [], pickups: [], movers: [] };
  for (const marker of markers) {
    const { marker: what, id, rise, kind, body, weapon, shards, consumable, count, starts } = marker.userData;
    const spot = spotOf(marker);
    if (what === 'spawn') level.spawn = spot;
    else if (what === 'enemy') level.enemies.push({ kind, body, spot, weapon, shards });
    else if (what === 'pickup') level.pickups.push({ id, loot: weapon ? { weapon } : { consumable, count }, position: spot.position });
    else if (what === 'beacon') {
      const [x, y, z] = spot.position;
      const visual = createBeacon(scene, physics, spot.position, spot.yaw);
      const front: Vector3Tuple = [x + Math.sin(spot.yaw) * BEACON_SPAWN, y, z + Math.cos(spot.yaw) * BEACON_SPAWN];
      level.beacons.push({ position: spot.position, spawn: { position: front, yaw: spot.yaw }, visual });
    } else if (what === 'door' || what === 'lift') {
      const parts = [...colliders].filter(([part]) => isInside(part, marker)).map(([, collider]) => collider);
      level.movers.push(new Mover(what, id, rise, marker, parts, what === 'lift' && starts !== 'down'));
    } else throw new Error(`The level has a marker of an unknown kind: ${what}`);
  }
  return level;
}

function spotOf(marker: Object3D): Spot {
  const { x, z } = marker.getWorldDirection(new Vector3());
  return { position: marker.getWorldPosition(new Vector3()).toArray(), yaw: Math.atan2(x, z) };
}

function isInside(part: Object3D, parent: Object3D): boolean {
  for (let at: Object3D | null = part; at; at = at.parent) if (at === parent) return true;
  return false;
}

/** A mesh with several materials comes as a group, so the property may be on a parent. */
function roleOf(part: Object3D): string | undefined {
  for (let at: Object3D | null = part; at; at = at.parent) if (at.userData.role) return at.userData.role;
  return undefined;
}

function addCollider(mesh: Mesh, physics: RAPIER.World): RAPIER.Collider {
  const { index, attributes } = mesh.geometry;
  const { position } = attributes;
  const at = mesh.getWorldPosition(new Vector3());
  const points = new Float32Array(position.count * 3);
  const point = new Vector3();
  for (let i = 0; i < position.count; i++) point.fromBufferAttribute(position, i).applyMatrix4(mesh.matrixWorld).sub(at).toArray(points, i * 3);
  const corners = index ? Uint32Array.from(index.array) : Uint32Array.from({ length: position.count }, (_, i) => i);
  const shape = RAPIER.ColliderDesc.trimesh(points, corners, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES);
  return physics.createCollider(shape.setTranslation(at.x, at.y, at.z));
}

const NO_STONE = new Set(['lamp', 'moving']); // the pattern stands still in the world, so nothing that moves may have it
