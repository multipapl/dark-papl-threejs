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
const SHIELD = { radius: 0.5, half: 0.1 }; // the disk that stops a blade: wider and thicker than the shield itself (0.37), or a side cut gets past its rim into the chest
const ALONG = 24; // places of a blade that are tried against a shield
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

/** A place the blade has just been: the moment of the clip, and how many seconds ago. */
export type Edge = { line: Line3; at: number; age: number };

const [onA, onB] = [new Vector3(), new Vector3()];

/**
 * Where two blades met: in this step, or one passing where the other was a moment ago. Of all such pairs the closest in
 * time, then in space, so it is the same whichever side asks. `point` gets the place.
 */
export function meet(a: Edge[], b: Edge[], gap: number, point: Vector3): [Edge, Edge] | undefined {
  let found: [Edge, Edge] | undefined;
  let [apart, near] = [Infinity, gap * gap];
  for (const x of a) {
    for (const y of b) {
      const late = Math.abs(x.age - y.age);
      if ((x.age > 0 && y.age > 0) || late > apart) continue; // older pairs were looked at in their own step
      const distance = x.line.distanceSqToLine3(y.line, onA, onB);
      if (distance > (late < apart ? gap * gap : near)) continue;
      [found, apart, near] = [[x, y], late, distance];
      point.addVectors(onA, onB).multiplyScalar(0.5);
    }
  }
  return found;
}

/** Does the blade touch a body, given as the middle lines of its capsules. If it does, `at` gets the place on the blade. */
export function touches(blade: Line3, weapon: WeaponId, body: Line3[], at?: Vector3): boolean {
  return body.some((line) => blade.distanceSqToLine3(line, at) < (CHARACTER.hurtRadius + HITBOXES[weapon].radius) ** 2);
}

/** Does the blade touch a raised shield. If it does, `at` gets the place on the blade. */
export function onShield(blade: Line3, weapon: WeaponId, shield: { at: Vector3; normal: Vector3 }, at: Vector3): boolean {
  const thick = HITBOXES[weapon].radius;
  for (let i = 0; i <= ALONG; i++) {
    blade.at(i / ALONG, placeA);
    const off = placeB.copy(placeA).sub(shield.at);
    const out = off.dot(shield.normal);
    if (Math.abs(out) > SHIELD.half + thick || off.lengthSq() - out * out > (SHIELD.radius + thick) ** 2) continue;
    at.copy(placeA);
    return true;
  }
  return false;
}
