import type { Fighter, StateName } from '../combat/fighter.ts';
import { MARKS, swingClip } from '../marks.ts';
import roots from '../root-paths.json' with { type: 'json' };
import strides from '../strides.json' with { type: 'json' };

/** One clip in a blend: at a moment in seconds, or at a part of its loop (0..1, any number). */
export type Sample = { clip: string; weight: number } & ({ at: number } | { loop: number });

export type Pose = {
  key: string; // a new key means a cut, which the body smooths over `fade` seconds
  fade: number;
  lower: Sample[]; // pelvis and legs
  upper: Sample[];
};

type Part = { clip: string; from: number; to: number }; // seconds inside the clip

const marked = (clip: 'roll' | 'step_back' | 'parry' | 'throw' | 'drink'): Part => ({ clip, from: MARKS[clip].start, to: MARKS[clip].end });

/** Played over the whole length of the state, whatever that length is. */
const WHOLE: Record<Exclude<StateName, 'free' | 'attack'>, Part> = {
  roll: marked('roll'),
  backstep: marked('step_back'),
  parry: marked('parry'),
  throw: marked('throw'),
  tonic: marked('drink'),
  stagger: { clip: 'hit_front', from: 0, to: 0.6 },
  guardBreak: { clip: 'hit_front', from: 0, to: 1 },
  parried: { clip: 'parried', from: 0, to: 1.43 },
  dead: { clip: 'fall', from: 0.38, to: 1.02 },
};

const FADE: Partial<Record<StateName, number>> = { free: 0.2, roll: 0.06, stagger: 0.05, dead: 0.1 };

// Written by the export of clips.blend for every walk and run: how far a loop really goes, how many pairs of steps are in it,
// and the part of a pair when the left foot is highest, so that blended clips keep the same foot up.
const STRIDES: Record<string, { seconds: number; metres: number; pairs: number; left: number }> = strides;
const FASTEST = 1.7; // legs may go this many times faster than in the clip, above that the feet slide

const WALK_SPEED = 1.5; // the speeds the clips were made for
const RUN_SPEED = 4;
const SPRINT_SPEED = 6.2;
const part = (value: number, from: number, to: number) => Math.min(Math.max((value - from) / (to - from), 0), 1);

/** How much of each gait is in the current speed. */
function gait(speed: number): { idle: number; walk: number; run: number; sprint: number } {
  const [walk, run, sprint] = [part(speed, 0, WALK_SPEED), part(speed, WALK_SPEED, RUN_SPEED), part(speed, RUN_SPEED, SPRINT_SPEED)];
  return { idle: 1 - walk, walk: walk - run, run: run - sprint, sprint };
}

/** Steps to the side come in two kinds, with the hips turned forward or back. */
const hipsBack = ({ drift, speed }: Fighter['character']) => drift.ahead < -0.35 * speed;

/** Pairs of steps per second that keep the feet still on the ground, and how fast the ground then goes by, m/s. */
export function footwork(fighter: Fighter): { rate: number; speed: number } {
  let metres = 0; // in a pair of steps. A blend with standing makes the steps shorter
  let limit = 0;
  let moving = 0;
  for (const { clip, weight } of locomotion(fighter, 0, 0)) {
    const stride = STRIDES[clip];
    if (!stride || !weight) continue;
    metres += (weight * stride.metres) / stride.pairs;
    moving += weight;
    limit += (weight * FASTEST * stride.pairs) / stride.seconds;
  }
  const rate = metres > 0 ? Math.min(fighter.character.speed / metres, limit / moving) : 0;
  return { rate, speed: rate * metres };
}

/** Standing, walking and running in any direction. `steps` counts the pairs of steps made, `clock` is seconds. */
function locomotion({ character, twoHanded, blocking }: Fighter, steps: number, clock: number): Sample[] {
  const { idle, walk, run, sprint } = gait(character.speed);
  const { ahead, left } = character.drift;
  const length = Math.hypot(ahead, left) || 1;
  const parts = { f: Math.max(ahead, 0), b: Math.max(-ahead, 0), l: Math.max(left, 0), r: Math.max(-left, 0) };
  const back = hipsBack(character);
  const go = (name: string, weight: number, sides: ('f' | 'b' | 'l' | 'r')[] = ['f', 'b', 'l', 'r']): Sample[] =>
    sides.map((side) => {
      const clip = `${name}_${back && (side === 'l' || side === 'r') ? 'b' : ''}${side}`;
      const { pairs, left } = STRIDES[clip];
      return { clip, weight: weight * (parts[side] / length) ** 2, loop: (steps + left) / pairs }; // squares of a sine and a cosine add up to one
    });
  const free = (hands: '' | '_2h'): Sample[] => [
    { clip: `idle${hands}`, at: clock, weight: idle },
    ...go(`walk${hands}`, walk),
    ...go(`run${hands}`, run),
    ...go(`run${hands}`, sprint, ['b', 'l', 'r']), // a sprint goes only forward
    ...go(`sprint${hands}`, sprint, ['f']),
  ];
  // Nobody runs behind a shield, a faster walk is enough.
  if (blocking) return [{ clip: 'block', at: clock, weight: idle }, ...go('guard_walk', 1 - idle)];
  return free(twoHanded ? '_2h' : '');
}

/** Where the clip of the current swing is: a slow weapon or enemy stretches its windup and recovery. */
export function swingTime({ attack, twoHanded, time, timing }: Pick<Fighter, 'attack' | 'twoHanded' | 'time' | 'timing'>): number {
  const { start, hit, hit_end, end } = MARKS[swingClip(attack, twoHanded)];
  const { windup, active, recovery } = timing;
  const between = (a: number, b: number, t: number) => a + (b - a) * Math.min(t, 1);
  if (time < windup) return between(start, hit, time / windup);
  if (time < windup + active) return between(hit, hit_end, (time - windup) / active);
  return between(hit_end, end, (time - windup - active) / recovery);
}

// Written by the export of clips.blend for every move whose root travels: where it is in every frame, as x and z in the
// space of the character. The rules move the body by it and `Body` leaves it out, so the feet stay where the clip puts them.
const ROOTS: Record<string, number[][]> = roots;
const ROOT_RATE = 60;
const FIRST = 1 / 60; // clips begin at frame 1

/** How far the root of a clip is from where it began, at a moment of the clip. */
export function rootAt(clip: string, seconds: number): [x: number, z: number] {
  const path = ROOTS[clip];
  if (!path) return [0, 0];
  const frame = Math.min(Math.max((seconds - FIRST) * ROOT_RATE, 0), path.length - 1);
  const [a, b] = [path[Math.floor(frame)], path[Math.ceil(frame)]];
  return [a[0] + (b[0] - a[0]) * (frame % 1), a[1] + (b[1] - a[1]) * (frame % 1)];
}

type Move = Pick<Fighter, 'state' | 'attack' | 'twoHanded' | 'timing' | 'duration'>;

/** For any state but free: the clip, the part of it the state plays, and the moment in it `time` seconds into the state. */
export function moveClip(fighter: Move, time: number): Part & { at: number } {
  const { state, attack, twoHanded } = fighter;
  if (state === 'attack') {
    const clip = swingClip(attack, twoHanded);
    return { clip, from: MARKS[clip].start, to: MARKS[clip].end, at: swingTime({ attack, twoHanded, time, timing: fighter.timing }) };
  }
  const part = WHOLE[state as keyof typeof WHOLE];
  const { duration } = fighter;
  const { from, to } = part;
  return { ...part, at: duration === Infinity ? Math.min(from + time, to) : from + ((to - from) * time) / duration };
}

export function choosePose(fighter: Fighter, steps: number, clock: number): Pose {
  const { state, attack, twoHanded, blocking, time } = fighter;
  const moving = locomotion(fighter, steps, clock);
  const key = [state, state === 'attack' && attack, twoHanded, blocking, state === 'free' && hipsBack(fighter.character)].join();
  const fade = FADE[state] ?? 0.1;

  if (state === 'free') return { key, fade: blocking ? 0.15 : fade, lower: moving, upper: moving };
  const { clip, at } = moveClip(fighter, time);
  const whole: Sample = { clip, weight: 1, at };
  return { key, fade, lower: state === 'tonic' ? moving : [whole], upper: [whole] };
}

/** Every clip the game can ask for. */
export const CLIP_NAMES: string[] = [
  ...new Set([
    'idle', 'idle_2h', 'block',
    ...Object.keys(STRIDES),
    ...Object.keys(MARKS),
    ...Object.values(WHOLE).map(({ clip }) => clip),
  ]),
];
