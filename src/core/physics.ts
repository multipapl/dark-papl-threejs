import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import { PHYSICS } from '../config.ts';

export async function createPhysics(): Promise<RAPIER.World> {
  await RAPIER.init();
  const world = new RAPIER.World({ x: 0, y: PHYSICS.gravity, z: 0 });
  world.timestep = PHYSICS.step;
  return world;
}

// Collision groups: what it is in the high half, what it touches in the low one. The level keeps the default, everything.
export const GROUPS = {
  body: 0x0002ffff, // a walking fighter: never a corpse, legs shove those in ragdoll.ts
  corpse: 0x00040001, // only the level, not other corpses nor itself
};

const LEVEL_ONLY = RAPIER.QueryFilterFlags.ONLY_FIXED; // walls and floors, not the fighters
const UPRIGHT = { x: 0, y: 0, z: 0, w: 1 };

/** Nothing solid between two points. */
export function isClear(physics: RAPIER.World, from: Vector3, to: Vector3): boolean {
  return physics.castRay(new RAPIER.Ray(from, to.clone().sub(from)), 1, true, LEVEL_ONLY) === null;
}

/** How far a ball flies before it touches the level, at most `distance`. `direction` is 1 long. */
export function castBall(physics: RAPIER.World, from: Vector3, direction: Vector3, radius: number, distance: number): number {
  const hit = physics.castShape(from, UPRIGHT, direction, new RAPIER.Ball(radius), 0, distance, true, LEVEL_ONLY);
  return hit?.time_of_impact ?? distance;
}

const STRIDE = 0.4;
const CLIMB = 0.32; // up in one stride: more than our stairs, less than what stops a body
const KNEE = 0.6;
const GIRTH = 0.3; // a little less than the body, so brushing along a wall is allowed

/** Can somebody walk there in a straight line: a floor all the way, no walls and no drops. Both points are at the feet. */
export function isWalkable(physics: RAPIER.World, from: Vector3, to: Vector3): boolean {
  const flat = to.clone().sub(from).setY(0);
  const strides = Math.max(Math.ceil(flat.length() / STRIDE), 1);
  const at = from.clone();
  for (let i = 1; i <= strides; i++) {
    const next = from.clone().addScaledVector(flat, i / strides).setY(at.y + KNEE);
    const floor = physics.castRay(new RAPIER.Ray(next, { x: 0, y: -1, z: 0 }), KNEE + STRIDE, true, LEVEL_ONLY);
    if (!floor || floor.timeOfImpact < KNEE - CLIMB) return false;
    next.y -= floor.timeOfImpact;
    const knee = at.clone().setY(at.y + KNEE);
    const stride = next.clone().sub(at);
    const length = stride.length();
    if (length > 0 && castBall(physics, knee, stride.divideScalar(length), GIRTH, length) < length) return false;
    at.copy(next);
  }
  return Math.abs(at.y - to.y) < KNEE;
}
