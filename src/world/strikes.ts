import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3 } from 'three';
import { HITBOXES } from '../combat/blade.ts';
import type { Fighter } from '../combat/fighter.ts';
import { flat, type Decals } from './decals.ts';
import type { Dust } from './dust.ts';
import type { Sparks } from './sparks.ts';

const PIECE = 0.35; // metres of a scrape that are one mark
const JUMP = 0.8; // a blade that moves further than this between two looks has left the wall in between

type Scrape = { from: Vector3; last: Vector3; normal: Vector3 };

/** A blade that goes through stone on its way leaves a scrape there, sparks and dust. The swing itself knows nothing of it. */
export function createStrikes(physics: RAPIER.World, { decals, dust, sparks }: { decals: Decals; dust: Dust; sparks: Sparks }) {
  const scrapes = new Map<Fighter, Scrape>();

  const leave = (fighter: Fighter, { from, last, normal }: Scrape) => {
    const width = HITBOXES[fighter.weapon].radius * 0.9; // a maul scuffs, a sword cuts
    const way = last.clone().sub(from);
    decals.put('scrape', from.clone().lerp(last, 0.5), normal, flat(way, normal, way.length() / 2 + width), width);
  };

  const meet = (from: Vector3, to: Vector3) => {
    const hit = physics.castRayAndGetNormal(new RAPIER.Ray(from, to.clone().sub(from)), 1, true, RAPIER.QueryFilterFlags.ONLY_FIXED);
    return hit && { at: from.clone().lerp(to, hit.timeOfImpact), normal: new Vector3().copy(hit.normal) };
  };

  /** Ask in every step. */
  return (fighter: Fighter): void => {
    let scrape = scrapes.get(fighter);
    for (const { start, end } of fighter.cut) {
      // From the body first: close to a wall the hand itself goes into it.
      const met = meet(fighter.character.position.clone().setY(start.y), start) ?? meet(start, end);
      if (!met) continue;
      const { at, normal } = met;
      if (scrape && (scrape.normal.dot(normal) < 0.9 || scrape.last.distanceTo(at) > JUMP)) {
        leave(fighter, scrape);
        scrape = undefined;
      }
      if (!scrape) {
        scrape = { from: at, last: at, normal };
        const heavy = HITBOXES[fighter.weapon].radius > 0.1;
        sparks.burst(at, heavy ? 0.9 : 0.5);
        dust.chip(at, normal, heavy ? 16 : 8);
        dust.puff(at, normal.clone().multiplyScalar(0.8), heavy ? 6 : 3, heavy ? 0.9 : 0.5);
      }
      scrape.last = at;
      if (scrape.from.distanceTo(at) < PIECE) continue;
      leave(fighter, scrape);
      dust.chip(at, normal, 3);
      dust.puff(at, normal.clone().multiplyScalar(0.6), 1, 0.4);
      scrape = { from: at, last: at, normal };
    }
    if (scrape && !fighter.cut.length) {
      if (scrape.from !== scrape.last) leave(fighter, scrape);
      scrape = undefined;
    }
    if (scrape) scrapes.set(fighter, scrape);
    else scrapes.delete(fighter);
  };
}
