import { PHYSICS } from '../config.ts';

const MAX_FRAME = 0.1; // after a hidden tab, skip the lost time instead of simulating it

/**
 * Game logic runs at a fixed rate, rendering at the display rate.
 * `alpha` (0..1) is how far the frame is between the last two steps.
 */
export function createLoop(step: (dt: number) => void, render: (alpha: number) => void) {
  let last: number | undefined;
  let pending = 0;

  return (nowMs: number) => {
    const now = nowMs / 1000;
    pending += Math.min(now - (last ?? now), MAX_FRAME);
    last = now;
    while (pending >= PHYSICS.step) {
      step(PHYSICS.step);
      pending -= PHYSICS.step;
    }
    render(pending / PHYSICS.step);
  };
}
