import data from './marks.json' with { type: 'json' };

// The moments of every move, placed by hand as markers in clips.blend. Its export writes marks.json: do not edit that file.
// Clip times are in seconds of the clip, `speed` is how fast the game plays it.

type Swing = 'light1' | 'light2' | 'strong' | 'running' | 'rolling';

/** On trial: the one-handed strong attack made from a generated video, instead of the old one. */
export const TRIAL = { videoStrong: false };

/** The clip of a swing, and the name of its marks. */
export function swingClip(attack: Swing, twoHanded: boolean) {
  if (TRIAL.videoStrong && attack === 'strong' && !twoHanded) return 'strong_video';
  return twoHanded ? (`${attack}_2h` as const) : attack;
}

export type SwingClip = ReturnType<typeof swingClip>;

export const MARKS = data;

/** How long the parts of a swing last in the game. */
export function swing(attack: Swing, twoHanded = false) {
  const { speed, start, hit, hit_end, next, end } = MARKS[swingClip(attack, twoHanded)];
  return {
    windup: (hit - start) / speed,
    active: (hit_end - hit) / speed,
    recovery: (end - hit_end) / speed,
    cancel: (next - hit_end) / speed, // seconds of recovery before the next action may start
  };
}

export function dodge(clip: 'roll' | 'step_back') {
  const { speed, start, safe, safe_end, end } = MARKS[clip];
  return { duration: (end - start) / speed, safeFrom: (safe - start) / speed, safeTo: (safe_end - start) / speed };
}

export function parry() {
  const { speed, start, parry, parry_end, end } = MARKS.parry;
  return { duration: (end - start) / speed, from: (parry - start) / speed, to: (parry_end - start) / speed };
}

/** A move with one moment that matters: the shard leaves the hand, the tonic works. */
export function use(clip: 'throw' | 'drink') {
  const { speed, start, use, end } = MARKS[clip];
  return { duration: (end - start) / speed, at: (use - start) / speed };
}
