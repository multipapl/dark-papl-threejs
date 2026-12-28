import { Box3, BufferAttribute, FrontSide, Mesh, MeshBasicMaterial, MeshStandardMaterial, type BufferGeometry, type Object3D, type Scene } from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/** Is it a part of a door or a lift? */
function isMoving(part: Object3D): boolean {
  for (let at: Object3D | null = part; at; at = at.parent) if (at.userData.marker === 'door' || at.userData.marker === 'lift') return true;
  return false;
}

/** The parts of the level that stay where they are, as one mesh that casts all their shadows: one thing to draw and not 150, six times for a fire. */
export function joinStills(scene: Scene): Box3 {
  const parts: BufferGeometry[] = [];
  const bounds = new Box3();
  scene.updateMatrixWorld();
  scene.traverseVisible((part) => {
    if (!(part instanceof Mesh) || !(part.material instanceof MeshStandardMaterial) || !part.castShadow) return;
    const { name } = part.material;
    if (name === 'lamp' || isMoving(part)) return;
    const geometry: BufferGeometry = part.geometry.index ? part.geometry.toNonIndexed() : part.geometry.clone();
    for (const attribute of Object.keys(geometry.attributes)) if (attribute !== 'position' && attribute !== 'normal') geometry.deleteAttribute(attribute);
    parts.push(geometry.applyMatrix4(part.matrixWorld));
    if (name !== 'far') bounds.expandByObject(part);
    part.castShadow = false;
  });
  // It casts them with its sides in the light: from the far sides a bright line stays along the foot of every wall.
  const caster = new Mesh(mergeGeometries(parts), new MeshBasicMaterial({ colorWrite: false, depthWrite: false, shadowSide: FrontSide }));
  caster.castShadow = true;
  // In the first pass of `Picture` this tells it from figures.
  caster.geometry.setAttribute('still', new BufferAttribute(new Uint8Array(caster.geometry.attributes.position.count).fill(255), 1, true));
  scene.add(caster);
  return bounds;
}
