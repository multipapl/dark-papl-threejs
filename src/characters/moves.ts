import type { Fighter, Side, StateName } from '../combat/fighter.ts';
import { grip, MARKS, swingClip, swingMarks } from '../marks.ts';
import body from '../body-paths.json' with { type: 'json' };
import { BACKSTEP, COMBAT, ROLL } from '../config.ts';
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

const LOOPS = new Set(['idle', 'idle_2h', 'block', 'sit']); // played `at` a running time, they start over

/** The moment of its clip a sample shows. Past its end a clip holds the last pose, only a loop goes round. */
export function clipTime(sample: Sample, duration: number): number {
  if ('loop' in sample) return (sample.loop * duration) % duration;
  // A mark at the very end is rounded and may be a hair past the clip: that must not show the first frame.
  return LOOPS.has(sample.clip) ? sample.at % duration : Math.min(sample.at, duration);
}

type Part = { clip: string; from: number; to: number }; // seconds inside the clip

const marked = (clip: string): Part => {
  const { start, end } = (MARKS as Record<string, { start: number; end: number }>)[clip];
  return { clip, from: start, to: end };
};
const part = (clip: string, from: number, to: number): Part => ({ clip, from, to });

/** The states that always play the same clip, over their whole length whatever that length is. */
const WHOLE: Record<'roll' | 'backstep' | 'throw' | 'tonic' | 'guardBreak' | 'parried' | 'dead' | 'sitDown' | 'sit' | 'standUp', Part> = {
  roll: marked('dodge_roll'),
  backstep: marked('dodge_back'),
  throw: marked('throw'),
  tonic: marked('drink'),
  guardBreak: part('guard_break', 1 / 60, 1.35),
  parried: part('guard_break', 1 / 60, 1.35), // flung open and down on its knees: nobody has to guess that it is the moment
  dead: part('death', 1 / 60, 1.42),
  sitDown: marked('sit_down'),
  sit: part('sit', 0, Infinity), // a loop: a time past its end goes round
  standUp: marked('stand_up'),
};

/** A hit that breaks the stance: by its weight and by the side it came from. */
const HURT: Record<'light' | 'heavy', Record<Side, Part>> = {
  light: { f: part('hurt_light_f', 1 / 60, 0.5), b: part('hurt_light_b', 1 / 60, 0.5), l: part('hurt_light_l', 1 / 60, 0.5), r: part('hurt_light_r', 1 / 60, 0.5) },
  heavy: { f: part('hit_front', 0, 0.6), b: part('hit_back', 0, 0.6), l: part('hit_left', 0, 0.6), r: part('hit_right', 0, 0.6) },
};

const CHAIN_FADE = 0.15; // out of one blow into the next: long enough to read as one motion
const FADE: Partial<Record<StateName, number>> = { free: 0.2, roll: 0.15, backstep: 0.15, stagger: 0.05, guardHit: 0.04, bounce: 0.001, dead: 0.1, execute: 0.15, executed: 0.2, sitDown: 0.2, standUp: 0.15 }; // a bounce starts in the very pose of the contact

// Written by the export of clips.blend for every walk and run: how far a loop really goes, how many pairs of steps are in it,
// and the part of a pair when the left foot is highest, so that blended clips keep the same foot up.
const STRIDES: Record<string, { seconds: number; metres: number; pairs: number; left: number }> = strides;
const FASTEST = 1.7; // legs may go this many times faster than in the clip, above that the feet slide

const WALK_SPEED = 1.5; // the speeds the clips were made for
const RUN_SPEED = 4;
const SPRINT_SPEED = 6.2;
const share = (value: number, from: number, to: number) => Math.min(Math.max((value - from) / (to - from), 0), 1);

/** How much of each gait is in the current speed. */
function gait(speed: number): { idle: number; walk: number; run: number; sprint: number } {
  const [walk, run, sprint] = [share(speed, 0, WALK_SPEED), share(speed, WALK_SPEED, RUN_SPEED), share(speed, RUN_SPEED, SPRINT_SPEED)];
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
    metres += (weight * stride.metres * fighter.character.size) / stride.pairs;
    moving += weight;
    limit += (weight * FASTEST * stride.pairs) / stride.seconds;
  }
  const rate = metres > 0 ? Math.min(fighter.character.speed / metres, limit / moving) : 0;
  return { rate, speed: rate * metres };
}

/** The part of a pair of steps closest to the getting up at the end of a roll, so the walk or run grows out of it. */
export const ROLL_OUT_STEPS = 0.3;

/** Standing, walking and running in any direction. `steps` counts the pairs of steps made, `clock` is seconds. */
function locomotion({ character, twoHanded, blocking }: Fighter, steps: number, clock: number): Sample[] {
  const { idle, walk, run, sprint } = gait(character.speed / character.size);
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
export function swingTime({ attack, weapon, twoHanded, time, timing, chained }: Pick<Fighter, 'attack' | 'weapon' | 'twoHanded' | 'time' | 'timing' | 'chained'>): number {
  const { start, chain = start, hit, hit_end, end } = swingMarks(swingClip(attack, weapon, twoHanded));
  const { windup, active, recovery } = timing;
  const between = (a: number, b: number, t: number) => a + (b - a) * Math.min(t, 1);
  if (time < windup) return between(chained ? chain : start, hit, time / windup);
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

type Move = Pick<Fighter, 'state' | 'attack' | 'weapon' | 'twoHanded' | 'timing' | 'duration' | 'hurtFrom' | 'heavyBlow' | 'bounceFrom' | 'chained' | 'paired'>;

/** Where a clip is over, a frame or two early at worst: its body path has a place every third frame. */
export const clipEnd = (clip: string): number => ((body as Record<string, number[][]>)[clip].length - 1) / 20 - FIRST;

/** For any state but free and attack: the clip it plays and the part of it. */
export function partOf({ state, attack, weapon, twoHanded, hurtFrom, heavyBlow, paired }: Omit<Move, 'timing' | 'duration' | 'bounceFrom' | 'chained'>): Part {
  if (state === 'execute') return marked(paired!.strike);
  if (state === 'executed') return marked(paired!.struck);
  if (state === 'rise') return marked(paired!.rise);
  if (state === 'stagger') return HURT[heavyBlow ? 'heavy' : 'light'][hurtFrom];
  if (state === 'guardHit') return marked(heavyBlow ? 'guard_hit_heavy' : 'guard_hit_light');
  if (state === 'bounce') return marked(`${swingClip(attack, weapon, twoHanded)}_recoil`);
  if (state === 'parry') return marked(grip(weapon, twoHanded).parry);
  return WHOLE[state as keyof typeof WHOLE];
}

/** For any state but free: the clip, the part of it the state plays, and the moment in it `time` seconds into the state. */
export function moveClip(fighter: Move, time: number): Part & { at: number } {
  const { state, attack, weapon, twoHanded, chained } = fighter;
  if (state === 'attack') {
    const clip = swingClip(attack, weapon, twoHanded);
    return { clip, from: MARKS[clip].start, to: MARKS[clip].end, at: swingTime({ attack, weapon, twoHanded, chained, time, timing: fighter.timing }) };
  }
  const whole = partOf(fighter);
  const { duration } = fighter;
  const offset = state === 'bounce' ? fighter.bounceFrom : 0; // the recoil starts where the shield stopped the swing
  const [from, to] = [whole.from + offset, whole.to + offset];
  if (state === 'bounce') return { ...whole, from, to, at: from + Math.max(time - COMBAT.bounceHold, 0) };
  return { ...whole, from, to, at: duration === Infinity ? Math.min(from + time, to) : from + ((to - from) * time) / duration };
}

export function choosePose(fighter: Fighter, steps: number, clock: number): Pose {
  const { state, attack, twoHanded, blocking, time, movingOut } = fighter;
  const moving = locomotion(fighter, steps, clock);
  const free = state === 'free' || movingOut;
  const key = [free ? 'free' : state, state === 'attack' && attack, twoHanded, blocking, free && hipsBack(fighter.character)].join();
  const fade = fighter.chained ? CHAIN_FADE : FADE[free ? 'free' : state] ?? 0.1;

  const { tail } = fighter;
  if (state === 'free' && tail) {
    const rest: Sample[] = [{ clip: tail.clip, weight: 1, at: tail.at }];
    return { key: ['tail', tail.clip, twoHanded].join(), fade: 0.1, lower: rest, upper: rest };
  }
  if (state === 'free') return { key, fade: blocking ? 0.15 : fade, lower: moving, upper: moving };
  const { clip, at } = moveClip(fighter, time);
  const whole: Sample = { clip, weight: 1, at };
  if (movingOut) {
    // The dodge goes on getting up while the walk or run takes the body over, all of it by the end of the dodge.
    const into = share(time, (state === 'roll' ? ROLL : BACKSTEP).moveFrom, fighter.duration);
    const taken = into * into * (3 - 2 * into);
    const both = [...moving.map((sample) => ({ ...sample, weight: sample.weight * taken })), { ...whole, weight: 1 - taken }];
    return { key, fade, lower: both, upper: both };
  }
  return { key, fade, lower: state === 'tonic' ? moving : [whole], upper: [whole] };
}

/** Every clip the game can ask for. */
export const CLIP_NAMES: string[] = [
  ...new Set([
    'idle', 'idle_2h', 'block', 'sit',
    ...Object.keys(STRIDES),
    ...Object.keys(MARKS),
    ...[WHOLE, HURT.light, HURT.heavy].flatMap((parts) => Object.values(parts).map(({ clip }) => clip)),
  ]),
];
