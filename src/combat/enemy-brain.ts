import type RAPIER from '@dimforge/rapier3d-compat';
import { MathUtils, Vector3 } from 'three';
import { CHARACTER, CHEATS, ENEMY, RULES } from '../config.ts';
import { isClear, isWalkable } from '../core/physics.ts';
import { reach } from './blade.ts';
import type { Fighter, Intent } from './fighter.ts';

const LOOK_EVERY = 0.15; // seconds between the costly questions about the level
const AT_STEP = 0.5; // metres
const EYES = CHARACTER.height * 0.85;
const eyes = ({ character }: Fighter) => character.position.clone().setY(character.position.y + EYES * character.size);

export const canSee = (physics: RAPIER.World, a: Fighter, b: Fighter) => isClear(physics, eyes(a), eyes(b));

/**
 * Notices the player, comes closer, circles, attacks, throws, goes home when the player is gone.
 * It has no map: when there is no straight way, it follows the steps of the player, and its own steps back home.
 */
export class EnemyBrain {
  private self: Fighter;
  private physics: RAPIER.World;
  private steps: Vector3[]; // from home to here
  private post: Vector3; // where it looks at home
  private alerted = false;
  private pause = 0; // until the next attack
  private side = 1;
  private guarding = false;
  private combo = false;
  private swung = false; // and has not come to itself yet
  private sinceLook = Infinity;
  private sinceSeen = Infinity;
  private seen = false;
  private way?: Vector3; // where to walk now, nothing when there is no way

  constructor(self: Fighter, physics: RAPIER.World) {
    this.self = self;
    this.physics = physics;
    this.steps = [self.character.position.clone()];
    this.post = self.character.forward;
  }

  reset(): void {
    this.alerted = this.guarding = this.combo = this.swung = this.seen = false;
    this.pause = 0;
    this.sinceLook = this.sinceSeen = Infinity;
    this.way = undefined;
    this.steps.length = 1;
  }

  /** `trail` is where the player walked, the newest place last. */
  think(dt: number, player: Fighter, trail: Vector3[]): Intent {
    const stand: Intent = { move: new Vector3() };
    if (!this.self.alive || this.self.kind === 'dummy' || CHEATS.passiveEnemies) return stand;

    const { position, size } = this.self.character;
    const toPlayer = player.character.position.clone().sub(position);
    const range = toPlayer.length();
    const height = Math.abs(toPlayer.y);
    const distance = toPlayer.setY(0).length();
    const toHome = this.steps[0].clone().sub(position).setY(0);

    this.sinceLook += dt;
    this.sinceSeen += dt;
    if (this.sinceLook > LOOK_EVERY) {
      this.sinceLook = 0;
      const possible = this.alerted ? range < ENEMY.leash : range < ENEMY.sight;
      this.seen = possible && canSee(this.physics, this.self, player);
      if (this.seen) this.sinceSeen = 0;
      this.way = this.alerted ? this.wayTo(player.character.position, trail) : this.wayHome();
    }

    // One that gave up goes half of the way home before it notices anybody, or it would change its mind every step.
    const settled = toHome.length() < ENEMY.leash / 2;
    const heard = range < (ENEMY.hearing * player.character.speed) / player.stats.moveSpeed; // a walk carries less far
    const inView = this.self.character.forward.angleTo(toPlayer) < ENEMY.viewAngle || heard;
    const wasAlerted = this.alerted;
    if (!player.alive || toHome.length() > ENEMY.leash || (this.sinceSeen > ENEMY.patience && this.self.sinceHit > ENEMY.patience)) this.alerted = false;
    else if (settled && ((this.seen && inView) || this.self.sinceHit < 1)) this.alerted = true;
    if (this.alerted !== wasAlerted) {
      this.sinceLook = Infinity; // the way was to somewhere else
      this.way = undefined;
    }

    const ahead = this.way ? this.way.clone().sub(position).setY(0) : new Vector3();
    if (!this.alerted) {
      if (toHome.length() < 0.5) return { ...stand, face: this.post };
      if (this.way) return ahead.length() > 0.1 ? { move: ahead.normalize() } : stand;
      toHome.normalize(); // pushed off its own steps: try straight
      return this.isSafe(toHome) ? { move: toHome } : stand;
    }
    if (position.distanceTo(this.steps.at(-1)!) > RULES.trailStep && this.self.character.onGround) this.steps.push(position.clone());

    ahead.normalize();
    if (!this.way && this.seen && this.isSafe(toPlayer.normalize())) ahead.copy(toPlayer); // no way: as close as the edge allows
    const face = this.seen || !this.way ? toPlayer.normalize() : ahead;
    if (this.combo && this.self.attackPhase === 'recovery') {
      this.combo = false;
      return { move: new Vector3(), face, aimAt: player, action: 'light' };
    }
    if (this.self.state !== 'free') {
      this.swung = this.self.state === 'attack';
      if (this.self.state !== 'attack') this.combo = false; // bounced off a shield or hit: the chain is over
      return { move: new Vector3(), face, aimAt: this.seen ? player : undefined, block: this.guarding }; // the shield stays up through a blow on it
    }
    // A moment after a swing it does not turn: whoever got behind it has time for a backstab.
    this.swung &&= this.self.time < ENEMY.rest;
    if (this.swung) return { ...stand, block: this.guarding };
    if (!this.seen) return { move: ahead, face };

    this.pause -= dt;
    if (this.pause <= 0) {
      if (this.self.supplies.shard > 0 && distance > ENEMY.throwFrom) {
        this.self.activeItem = 'shard';
        this.wait();
        return { move: new Vector3(), face, action: 'use' };
      }
      if (distance > (reach(this.self.weapon) + ENEMY.armReach) * size || height > CHARACTER.height) return { move: ahead, face };
      const strong = Math.random() < ENEMY.strongChance;
      this.combo = !strong && Math.random() < ENEMY.comboChance;
      this.wait();
      return { move: new Vector3(), face, action: strong ? 'strong' : 'light' };
    }

    // Waiting: circle around the player and keep some distance.
    const around = new Vector3(face.z, 0, -face.x).multiplyScalar(this.side * 0.4);
    const keep = ENEMY.waitDistance * size;
    const closer = distance > keep ? ahead : face;
    const move = around.addScaledVector(closer, MathUtils.clamp(distance - keep, -0.6, 1)).clampLength(0, 1);
    if (!this.isSafe(move)) {
      this.side = -this.side;
      return { move: distance > keep ? ahead : new Vector3(), face, block: this.guarding };
    }
    return { move, face, block: this.guarding };
  }

  /** Straight to the player, or to the newest of their steps it can walk to. */
  private wayTo(target: Vector3, trail: Vector3[]): Vector3 | undefined {
    const { position } = this.self.character;
    if (isWalkable(this.physics, position, target)) return target.clone();
    const newest = trail.findLast((place) => place.distanceTo(position) < ENEMY.leash && isWalkable(this.physics, position, place));
    const here = trail.findLastIndex((place) => place.distanceTo(position) < AT_STEP);
    return here >= 0 && (!newest || trail.indexOf(newest) <= here) ? trail[here + 1] : newest; // the next step is always possible, somebody made it
  }

  private wayHome(): Vector3 | undefined {
    const { position } = this.self.character;
    const here = this.steps.findIndex((place) => place.distanceTo(position) < AT_STEP);
    if (here >= 0) this.steps.length = Math.max(here, 1);
    const last = this.steps.at(-1)!;
    const near = last.distanceTo(position) < RULES.trailStep * 2;
    return this.steps.find((place) => isWalkable(this.physics, position, place)) ?? (near ? last : undefined);
  }

  /** The next half a second of this move ends on a floor. */
  private isSafe(move: Vector3): boolean {
    const { position } = this.self.character;
    const next = position.clone().addScaledVector(move, 0.8);
    const floor = next.clone().setY(next.y - 0.7);
    return isClear(this.physics, position.clone().setY(position.y + 0.6), next.clone().setY(next.y + 0.6)) && !isClear(this.physics, next.setY(next.y + 0.6), floor);
  }

  private wait(): void {
    this.guarding = Math.random() < ENEMY.guardChance;
    this.side = Math.random() < 0.5 ? -1 : 1;
    this.pause = MathUtils.randFloat(ENEMY.minPause, ENEMY.maxPause);
  }
}
