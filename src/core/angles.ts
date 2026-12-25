import { MathUtils } from 'three';

/** Signed shortest way from one angle to another. */
export function angleBetween(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

/** Like MathUtils.damp, but turns the short way round. */
export function dampAngle(from: number, to: number, rate: number, dt: number): number {
  return MathUtils.damp(from, from + angleBetween(from, to), rate, dt);
}
