import type { AttackName } from './config.ts';
import { WEAPONS, type Grip, type WeaponId } from './items.ts';
import data from './marks.json' with { type: 'json' };

// The moments of every move, placed by hand as markers in clips.blend. Its export writes marks.json: do not edit that file.
// Clip times are in seconds of the clip, `speed` is how fast the game plays it.

/** On trial: the one-handed strong attack made from a generated video, instead of the old one. */
export const TRIAL = { videoStrong: false };

/** A clip that has the marks of a swing. */
export type SwingClip = { [K in keyof typeof data]: (typeof data)[K] extends { hit: number } ? K : never }[keyof typeof data];

export const MARKS = data;

/** The moves of a weapon in this grip. */
export const grip = (weapon: WeaponId, twoHanded: boolean): Grip => WEAPONS[weapon].moves[twoHanded ? 'twoHands' : 'oneHand'];

/** The clip of a swing, and the name of its marks. */
export function swingClip(attack: AttackName, weapon: WeaponId, twoHanded: boolean): SwingClip {
  if (TRIAL.videoStrong && attack === 'strong' && !twoHanded) return 'strong_video';
  const moves = grip(weapon, twoHanded);
  if (attack === 'strong' || attack === 'running' || attack === 'rolling') return moves[attack];
  // The last attack is remembered when the weapon changes, and the new one may have a shorter chain.
  return moves.light[Number(attack.at(-1)) - 1] ?? moves.light[0];
}

type SwingMarks = { speed: number; start: number; chain?: number; hit: number; hit_end: number; next: number; move?: number; end: number };

export const swingMarks = (clip: SwingClip): SwingMarks => MARKS[clip];

/** How long the parts of a swing last in the game. */
export function swing(clip: SwingClip) {
  const { speed, start, chain = start, hit, hit_end, next, end, move = end } = swingMarks(clip);
  return {
    windup: (hit - start) / speed,
    chained: (hit - chain) / speed, // the windup when the swing comes out of another move
    active: (hit_end - hit) / speed,
    recovery: (end - hit_end) / speed,
    cancel: (next - hit_end) / speed, // seconds of recovery before the next action may start
    move: (move - hit_end) / speed, // seconds of recovery before a held stick walks out
  };
}

/** A move that is only as long as it is: a blow on a shield, a swing that bounces off one. */
export function react(clip: string): number {
  const { speed, start, end } = (MARKS as Record<string, { speed: number; start: number; end: number }>)[clip];
  return (end - start) / speed;
}

export function dodge(clip: 'dodge_roll' | 'dodge_back') {
  const { speed, start, safe, safe_end, move, end } = MARKS[clip];
  return { duration: (end - start) / speed, safeFrom: (safe - start) / speed, safeTo: (safe_end - start) / speed, moveFrom: (move - start) / speed };
}

export function parry(clip: Grip['parry']) {
  const { speed, start, parry, parry_end, end } = MARKS[clip];
  return { duration: (end - start) / speed, from: (parry - start) / speed, to: (parry_end - start) / speed };
}

/** A paired blow is timed by the marks of the one who strikes: the blade goes in at "stab", the struck one is let go at "release". */
export function pairTimes(clip: 'execute') {
  const { speed, start, stab, release, end } = MARKS[clip];
  return { duration: (end - start) / speed, stab: (stab - start) / speed, release: (release - start) / speed };
}

/** Seconds into a move from which the stick walks out of it. */
export function moveMark(clip: 'stand_up'): number {
  const { speed, start, move } = MARKS[clip];
  return (move - start) / speed;
}

/** A move with one moment that matters: the shard leaves the hand, the tonic works. */
export function use(clip: 'throw' | 'drink') {
  const { speed, start, use, end } = MARKS[clip];
  return { duration: (end - start) / speed, at: (use - start) / speed };
}
