import RAPIER from '@dimforge/rapier3d-compat';
import { PHYSICS } from '../config.ts';

export async function createPhysics(): Promise<RAPIER.World> {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: PHYSICS.gravity, z: 0 });
  world.timestep = PHYSICS.step;
  return world;
}
