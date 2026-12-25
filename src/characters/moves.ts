import type { Fighter, StateName } from '../combat/fighter.ts';
import type { AttackName } from '../config.ts';

/** One clip in a blend: at a moment in seconds, or at a part of its loop (0..1, any number). `turn` rotates the hips. */
export type Sample = { clip: string; weight: number; turn?: number } & ({ at: number } | { loop: number });

export type Pose = {
  key: string; // a new key means a cut, which the body smooths over `fade` seconds
  fade: number;
  lower: Sample[]; // pelvis and legs
  upper: Sample[];
};

// All times are seconds inside the clip. Clips are placeholders from an Unreal course.
type Part = { clip: string; from: number; to: number };
type Swing = Part & { hit: [number, number] }; // when the blade is fast enough to cut

const SWINGS: Record<AttackName, { one: Swing; two: Swing }> = {
  light1: { one: { clip: 'light1', from: 0, hit: [0.33, 0.48], to: 1.1 }, two: { clip: 'light1_2h', from: 0.05, hit: [0.4, 0.57], to: 1 } },
  light2: { one: { clip: 'light2', from: 0.08, hit: [0.35, 0.5], to: 1.05 }, two: { clip: 'light2_2h', from: 0.15, hit: [0.5, 0.67], to: 1.25 } },
  strong: { one: { clip: 'strong', from: 0.35, hit: [0.83, 1.05], to: 1.7 }, two: { clip: 'strong_2h', from: 0.05, hit: [0.57, 0.7], to: 1.4 } },
  running: { one: { clip: 'running', from: 0.15, hit: [0.53, 0.73], to: 1.2 }, two: { clip: 'light2_2h', from: 0.15, hit: [0.5, 0.67], to: 1.25 } },
  rolling: { one: { clip: 'light3', from: 0.35, hit: [0.53, 0.77], to: 1.3 }, two: { clip: 'light3_2h', from: 0.35, hit: [0.6, 0.75], to: 1.2 } },
};

/** Played over the whole length of the state, whatever that length is. */
const WHOLE: Record<Exclude<StateName, 'free' | 'attack'>, Part> = {
  roll: { clip: 'roll', from: 0, to: 0.77 },
  backstep: { clip: 'run_b', from: 0.15, to: 0.7 }, // missing: a real step back
  parry: { clip: 'parry', from: 0.2, to: 1 },
  throw: { clip: 'parry', from: 0.2, to: 0.9 }, // missing: a throw
  tonic: { clip: 'drink', from: 1.1, to: 3 },
  stagger: { clip: 'hit_front', from: 0, to: 0.6 },
  guardBreak: { clip: 'hit_front', from: 0, to: 1 },
  parried: { clip: 'parried', from: 0, to: 1.43 },
  dead: { clip: 'fall', from: 0.38, to: 1.02 },
};

const FADE: Partial<Record<StateName, number>> = { free: 0.2, roll: 0.06, stagger: 0.05, dead: 0.1 };

// Steps. `offset` is the part of the step when the left foot is highest, so that blended clips keep the same foot up.
type Steps = { metres: number; perClip: number; offset: Record<'f' | 'b' | 'l' | 'r', number> }; // metres covered by a left and a right step
const WALK: Steps = { metres: 1.85, perClip: 1, offset: { f: 0, b: 0, l: 0, r: 0 } };
const RUN: Steps = { metres: 2.1, perClip: 2, offset: { f: 0.37, b: 0.41, l: 0.32, r: 0.48 } };
const RUN_2H: Steps = { metres: 4.2, perClip: 1, offset: { f: 0.41, b: 0.47, l: 0.95, r: 0.52 } };
const GUARD_TURN = -0.96; // in the block clip the hips look this far to the right, the shield side is in front
const WALK_SPEED = 1.7;
const RUN_SPEED = 3.2;

/** How much of each gait is in the current speed. */
function gait(speed: number): { idle: number; walk: number; run: number } {
  const walking = Math.min(speed / WALK_SPEED, 1);
  const run = Math.min(Math.max((speed - WALK_SPEED) / (RUN_SPEED - WALK_SPEED), 0), 1);
  return { idle: 1 - walking, walk: walking - run, run };
}

/** Steps per second, so that the feet do not slide. */
export function stepRate({ character, twoHanded }: Fighter): number {
  const { speed } = character;
  const { run } = gait(speed);
  const metres = WALK.metres + ((twoHanded ? RUN_2H : RUN).metres - WALK.metres) * run;
  return speed / (metres * Math.sqrt(Math.max(speed / RUN_SPEED, 1))); // a faster run has longer steps
}

/** Standing, walking and running in any direction. `steps` counts the steps made, `clock` is seconds. */
function locomotion({ character, twoHanded, blocking }: Fighter, steps: number, clock: number): { lower: Sample[]; upper: Sample[] } {
  const { idle, walk, run } = gait(character.speed);
  const { drift } = character;
  // Behind a shield the hips stay turned, so the legs step in the direction seen from there.
  const turn = blocking ? GUARD_TURN : 0;
  const ahead = drift.ahead * Math.cos(turn) + drift.left * Math.sin(turn);
  const left = drift.left * Math.cos(turn) - drift.ahead * Math.sin(turn);
  const length = Math.hypot(ahead, left) || 1;
  const parts = { f: Math.max(ahead, 0), b: Math.max(-ahead, 0), l: Math.max(left, 0), r: Math.max(-left, 0) };
  const go = (name: string, { offset, perClip }: Steps, weight: number): Sample[] =>
    (['f', 'b', 'l', 'r'] as const).map((side) => ({
      clip: `${name}_${side}`,
      weight: weight * (parts[side] / length) ** 2, // squares of a sine and a cosine, so they add up to one
      loop: (steps + offset[side]) / perClip,
      turn,
    }));
  const rest = blocking ? { clip: 'block', at: 0.5 } : { clip: twoHanded ? 'idle_2h' : 'idle', at: clock };
  const running = twoHanded && !blocking ? go('run_2h', RUN_2H, run) : go('run', RUN, run);
  const walking = go('walk', WALK, walk);
  return {
    lower: [{ ...rest, weight: idle }, ...walking, ...running],
    // There is no walk with a shield up or a weapon on the shoulder: the legs walk, the arms stand.
    upper: blocking ? [{ ...rest, weight: 1 }] : twoHanded ? [{ ...rest, weight: idle + walk }, ...running] : [{ ...rest, weight: idle }, ...walking, ...running],
  };
}

/** Where the clip of the current swing is: its windup, cut and recovery are stretched to the ones of the fight. */
export function swingTime({ attack, twoHanded, time, timing }: Pick<Fighter, 'attack' | 'twoHanded' | 'time' | 'timing'>): number {
  const { from, hit, to } = SWINGS[attack][twoHanded ? 'two' : 'one'];
  const { windup, active, recovery } = timing;
  const between = (a: number, b: number, t: number) => a + (b - a) * Math.min(t, 1);
  if (time < windup) return between(from, hit[0], time / windup);
  if (time < windup + active) return between(hit[0], hit[1], (time - windup) / active);
  return between(hit[1], to, (time - windup - active) / recovery);
}

export function choosePose(fighter: Fighter, steps: number, clock: number): Pose {
  const { state, attack, twoHanded, blocking, time, duration } = fighter;
  const moving = locomotion(fighter, steps, clock);
  const key = [state, state === 'attack' && attack, twoHanded, blocking].join();
  const fade = FADE[state] ?? 0.1;

  if (state === 'free') return { key, fade: blocking ? 0.15 : fade, ...moving };
  if (state === 'attack') {
    const swing: Sample = { clip: SWINGS[attack][twoHanded ? 'two' : 'one'].clip, weight: 1, at: swingTime(fighter) };
    return { key, fade, lower: [swing], upper: [swing] };
  }
  const { clip, from, to } = WHOLE[state];
  const at = duration === Infinity ? Math.min(from + time, to) : from + ((to - from) * time) / duration;
  const whole: Sample = { clip, weight: 1, at };
  return { key, fade, lower: state === 'tonic' ? moving.lower : [whole], upper: [whole] };
}

/** Every clip the game can ask for. */
export const CLIP_NAMES: string[] = [
  ...new Set([
    'idle', 'idle_2h', 'block',
    ...['walk', 'run', 'run_2h'].flatMap((name) => ['f', 'b', 'l', 'r'].map((side) => `${name}_${side}`)),
    ...Object.values(SWINGS).flatMap(({ one, two }) => [one.clip, two.clip]),
    ...Object.values(WHOLE).map(({ clip }) => clip),
  ]),
];
