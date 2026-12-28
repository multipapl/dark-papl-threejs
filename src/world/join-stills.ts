import { Box3, BufferAttribute, Mesh, MeshBasicMaterial, MeshStandardMaterial, type BufferGeometry, type Object3D, type Scene } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { isInside } from './charts.ts';

/** The parts of the level that stay where they are, as one mesh that casts all their shadows: one thing to draw and not 150, six times for a fire. */
export function joinStills(scene: Scene): Box3 {
  const parts: BufferGeometry[] = [];
  const bounds = new Box3();
  const movers: Object3D[] = [];
  scene.updateMatrixWorld();
  scene.traverse((part) => {
    if (part.userData.moves) movers.push(part);
  });
  scene.traverseVisible((part) => {
    if (!(part instanceof Mesh) || !(part.material instanceof MeshStandardMaterial) || !part.castShadow) return;
    const { name } = part.material;
    if (name === 'lamp' || movers.some((mover) => isInside(part, mover))) return;
    const geometry: BufferGeometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
    for (const attribute of Object.keys(geometry.attributes)) if (attribute !== 'position' && attribute !== 'normal') geometry.deleteAttribute(attribute);
    parts.push(geometry.applyMatrix4(part.matrixWorld));
    if (name !== 'far') bounds.expandByObject(part);
    part.castShadow = false;
  });
  const caster = new Mesh(mergeGeometries(parts), new MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
  caster.castShadow = true;
  // In the first pass of `Picture` this tells it from figures.
  caster.geometry.setAttribute('still', new BufferAttribute(new Uint8Array(caster.geometry.attributes.position.count).fill(255), 1, true));
  scene.add(caster);
  return bounds;
}
