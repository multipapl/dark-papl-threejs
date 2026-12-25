import type { Vector3 } from 'three';
import { LOCK_ON } from '../config.ts';
import type { Fighter } from './fighter.ts';

/** Angle to a point as the camera sees it: 0 is straight ahead, positive is to the right. */
function screenAngle(cameraYaw: number, from: Vector3, to: Vector3): number {
  const x = to.x - from.x;
  const z = to.z - from.z;
  const ahead = -x * Math.sin(cameraYaw) - z * Math.cos(cameraYaw);
  const right = x * Math.cos(cameraYaw) - z * Math.sin(cameraYaw);
  return Math.atan2(right, ahead);
}

/** The enemy closest to the middle of the screen. */
export function findTarget(cameraYaw: number, from: Vector3, enemies: Fighter[]): Fighter | undefined {
  return best(cameraYaw, from, enemies, (angle) => (Math.abs(angle) < LOCK_ON.viewAngle ? Math.abs(angle) : undefined));
}

/** The next enemy to the left (-1) or right (1) of the current one. */
export function switchTarget(cameraYaw: number, from: Vector3, enemies: Fighter[], current: Fighter, side: number): Fighter {
  const base = screenAngle(cameraYaw, from, current.character.position);
  const others = enemies.filter((enemy) => enemy !== current);
  return best(cameraYaw, from, others, (angle) => ((angle - base) * side > 0 ? (angle - base) * side : undefined)) ?? current;
}

function best(cameraYaw: number, from: Vector3, enemies: Fighter[], score: (angle: number) => number | undefined) {
  let result: Fighter | undefined;
  let lowest = Infinity;
  for (const enemy of enemies) {
    const { position } = enemy.character;
    if (!enemy.alive || position.distanceTo(from) > LOCK_ON.range) continue;
    const value = score(screenAngle(cameraYaw, from, position));
    if (value !== undefined && value < lowest) {
      lowest = value;
      result = enemy;
    }
  }
  return result;
}
