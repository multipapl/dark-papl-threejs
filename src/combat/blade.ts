import { Line3, Matrix4, Quaternion, Vector3 } from 'three';
import paths from '../blade-paths.json' with { type: 'json' };
import { CHARACTER } from '../config.ts';
import data from '../hitboxes.json' with { type: 'json' };
import type { WeaponId } from '../items.ts';
import { MARKS, type SwingClip } from '../marks.ts';

// Both files are written by Blender. A path is where the hand holds the weapon in every frame between the marks
// "hit" and "hit_end": place and rotation, in the space of the character. A hitbox is a capsule in the space of the weapon.

export const HITBOXES: Record<WeaponId, { start: number[]; end: number[]; radius: number }> = data;

const PATH_RATE = 60; // frames per second of the clips
const SPACING = 0.08; // metres the tip may move between two checks

const [placeA, placeB] = [new Vector3(), new Vector3()];
const [turnA, turnB] = [new Quaternion(), new Quaternion()];
const hand = new Matrix4();
const ONE = new Vector3(1, 1, 1);

/** How far the hitbox goes from the hand. */
export function reach(weapon: WeaponId): number {
  return Math.hypot(...HITBOXES[weapon].end) + HITBOXES[weapon].radius;
}

/** The middle line of the hitbox at a moment of the clip. */
function bladeAt(clip: SwingClip, seconds: number, weapon: WeaponId): Line3 {
  const path = paths[clip];
  const frame = Math.min(Math.max((seconds - MARKS[clip].hit) * PATH_RATE, 0), path.length - 1);
  const [a, b] = [path[Math.floor(frame)], path[Math.ceil(frame)]];
  placeA.fromArray(a).lerp(placeB.fromArray(b), frame % 1);
  turnA.fromArray(a, 3).slerp(turnB.fromArray(b, 3), frame % 1);
  hand.compose(placeA, turnA, ONE);
  const { start, end } = HITBOXES[weapon];
  return new Line3(new Vector3().fromArray(start), new Vector3().fromArray(end)).applyMatrix4(hand);
}

/** Everywhere the blade was between two moments of the clip, close enough together that nobody fits in between. */
export function sweep(clip: SwingClip, from: number, to: number, weapon: WeaponId, body: Matrix4): Line3[] {
  const [first, last] = [bladeAt(clip, from, weapon), bladeAt(clip, to, weapon)];
  const travel = Math.max(first.start.distanceTo(last.start), first.end.distanceTo(last.end));
  const checks = Math.max(1, Math.ceil(travel / SPACING));
  return Array.from({ length: checks }, (_, i) => bladeAt(clip, from + ((to - from) * (i + 1)) / checks, weapon).applyMatrix4(body));
}

const spine = new Line3();

/** Does the blade touch the capsule of a body that stands here. */
export function touches(blade: Line3, weapon: WeaponId, feet: Vector3): boolean {
  const { radius, height } = CHARACTER;
  spine.start.copy(feet).y += radius;
  spine.end.copy(feet).y += height - radius;
  return blade.distanceSqToLine3(spine) < (radius + HITBOXES[weapon].radius) ** 2;
}
