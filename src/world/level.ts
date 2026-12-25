import RAPIER from '@dimforge/rapier3d-compat';
import { BoxGeometry, GridHelper, Mesh, MeshStandardMaterial, type Scene, type Vector3Tuple } from 'three';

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

/** Test level: one platform with its top at y = 0. Returns the player spawn point. */
export function createLevel(scene: Scene, physics: RAPIER.World): Vector3Tuple {
  const size = 40;
  addBox(scene, physics, [size, 1, size], [0, -0.5, 0], new MeshStandardMaterial({ color: 0x8a8a8a, roughness: 0.9 }));

  const grid = new GridHelper(size, size, 0x444444, 0x6c6c6c); // 1 m cells
  grid.position.y = 0.01;
  scene.add(grid);

  return [0, 0.1, 0];
}
