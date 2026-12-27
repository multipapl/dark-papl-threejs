import type { Pose, Sample } from '../characters/moves.ts';

/** The clip of a pose with the largest weight, and where in it. */
export function mainClip({ upper }: Pose): Sample {
  return upper.reduce((a, b) => (b.weight > a.weight ? b : a));
}

type Entry = { clip: string; state: string; at: number; seconds: number };

/** The last clips a fighter showed, to be pasted into a chat. */
export function createMovesLog(size = 12) {
  const entries: Entry[] = [];
  let clock = 0;
  return {
    /** `again`: the same clip started over. */
    add(dt: number, clip: string, state: string, again = false): void {
      clock += dt;
      const last = entries.at(-1);
      if (last && last.clip === clip && last.state === state && !again) last.seconds += dt;
      else {
        entries.push({ clip, state, at: clock, seconds: dt });
        if (entries.length > size) entries.shift();
      }
    },
    text: () => entries.map((e) => `${e.at.toFixed(2)}s  ${e.clip}  (${e.state})  ${e.seconds.toFixed(2)}s`).join('\n') || 'Nothing yet',
  };
}
