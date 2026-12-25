import type RAPIER from '@dimforge/rapier3d-compat';
import type { Scene, Vector3Tuple } from 'three';
import { EnemyBrain } from './combat/enemy-brain.ts';
import { Fighter, type HitResult } from './combat/fighter.ts';
import { findTarget, switchTarget } from './combat/lock-on.ts';
import { readPlayer } from './combat/player-control.ts';
import { CHARACTER, CHEATS, IMPACT, LOCK_ON, RULES } from './config.ts';
import type { FollowCamera } from './core/follow-camera.ts';
import type { Input } from './core/input.ts';
import { createLevel, type Level } from './world/level.ts';

type Enemy = { fighter: Fighter; brain: EnemyBrain; spawn: Vector3Tuple };

/** The rules: who fights whom, lock-on, checkpoints, death. */
export class Game {
  readonly player: Fighter;
  readonly enemies: Enemy[];
  target?: Fighter;
  nearBeacon = false;
  private level: Level;
  private respawnPoint: Vector3Tuple;
  private hitStop = 0;
  private physics: RAPIER.World;
  private input: Input;
  private view: FollowCamera;

  constructor(scene: Scene, physics: RAPIER.World, input: Input, view: FollowCamera) {
    this.physics = physics;
    this.input = input;
    this.view = view;
    this.level = createLevel(scene, physics);
    this.respawnPoint = this.level.spawn;
    this.player = new Fighter(physics, 'player', this.level.spawn);
    this.enemies = this.level.enemies.map(({ kind, position }) => {
      const fighter = new Fighter(physics, kind, position);
      fighter.reset(position, Math.PI); // towards the player
      return { fighter, brain: new EnemyBrain(fighter), spawn: position };
    });
    for (const fighter of this.fighters) scene.add(fighter.character.object);
  }

  get fighters(): Fighter[] {
    return [this.player, ...this.enemies.map((enemy) => enemy.fighter)];
  }

  step(realDt: number): void {
    this.input.update(realDt);
    // A hit almost freezes everyone for a moment, which is what makes it feel heavy.
    this.hitStop -= realDt;
    const dt = realDt * CHEATS.timeScale * (this.hitStop > 0 ? IMPACT.slow : 1);

    this.updateLockOn();
    this.player.step(dt, readPlayer(this.input, this.view, this.player, this.target));
    for (const { fighter, brain } of this.enemies) fighter.step(dt, brain.think(dt, this.player));
    this.resolveHits();
    separate(this.fighters);
    this.physics.step();

    for (const fighter of this.fighters) {
      if (fighter.alive && fighter.character.position.y < RULES.killHeight) fighter.die();
    }
    this.updateBeacons();
    if (!this.player.alive && this.player.time > RULES.respawnDelay) this.restart();
  }

  private resolveHits(): void {
    for (const { fighter } of this.enemies) {
      this.react(this.player.tryHit(fighter));
      this.react(fighter.tryHit(this.player));
    }
  }

  private react(result: HitResult): void {
    if (result === 'missed') return;
    const heavy = result === 'critical' || result === 'parried';
    this.hitStop = IMPACT.hitStop * (heavy ? 2 : 1);
    this.view.shake(IMPACT.shake * (heavy ? 2 : 1));
  }

  private updateLockOn(): void {
    const { position } = this.player.character;
    const candidates = this.enemies.map((enemy) => enemy.fighter);
    if (this.target && (!this.target.alive || this.target.character.position.distanceTo(position) > LOCK_ON.breakRange)) {
      this.target = undefined;
    }
    if (this.input.pressed('lockOn')) {
      this.target = this.target ? undefined : findTarget(this.view.yaw, position, candidates);
      if (!this.target) this.view.recenter(this.player.character.forward);
    }
    const side = this.input.sideFlick();
    if (this.target && side) this.target = switchTarget(this.view.yaw, position, candidates, this.target, side);
  }

  private updateBeacons(): void {
    const { position } = this.player.character;
    const beacon = this.level.beacons.find(([x, y, z]) => Math.hypot(x - position.x, y - position.y, z - position.z) < RULES.beaconRange);
    this.nearBeacon = beacon !== undefined && this.player.state === 'free';
    if (!this.nearBeacon || !this.input.pressed('interact')) return;
    this.respawnPoint = position.toArray();
    this.player.restore();
    this.resetEnemies();
  }

  private restart(): void {
    this.player.reset(this.respawnPoint);
    this.view.recenter(this.player.character.forward);
    this.resetEnemies();
  }

  private resetEnemies(): void {
    this.target = undefined;
    for (const { fighter, brain, spawn } of this.enemies) {
      fighter.reset(spawn, Math.PI);
      brain.reset();
    }
  }
}

/** Pushes overlapping fighters apart, half of the way each. A rolling one slips through, or it would shove the enemy along. */
export function separate(fighters: Fighter[]): void {
  const solid = fighters.filter((fighter) => fighter.alive && fighter.state !== 'roll');
  solid.forEach((a, i) => {
    for (const b of solid.slice(i + 1)) {
      const delta = b.character.position.clone().sub(a.character.position);
      if (Math.abs(delta.y) > CHARACTER.height) continue;
      const distance = Math.hypot(delta.x, delta.z);
      const overlap = CHARACTER.radius * 2 - distance;
      if (overlap <= 0) continue;
      const x = distance > 0 ? delta.x / distance : 1;
      const z = distance > 0 ? delta.z / distance : 0;
      a.character.push((-x * overlap) / 2, (-z * overlap) / 2);
      b.character.push((x * overlap) / 2, (z * overlap) / 2);
    }
  });
}
