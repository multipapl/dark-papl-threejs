import RAPIER from '@dimforge/rapier3d-compat';
import type { Group, Scene, Vector3, Vector3Tuple } from 'three';
import { EnemyBrain } from './combat/enemy-brain.ts';
import { Fighter, type HitResult } from './combat/fighter.ts';
import { findTarget, switchTarget } from './combat/lock-on.ts';
import { readPlayer } from './combat/player-control.ts';
import { ATTRIBUTES, CHARACTER, CHEATS, IMPACT, LOCK_ON, RULES, type Attribute } from './config.ts';
import type { FollowCamera } from './core/follow-camera.ts';
import type { Input } from './core/input.ts';
import { Menu } from './core/menu.ts';
import type { Progress } from './progress.ts';
import { createLevel, createRemnant, type Level } from './world/level.ts';

type Enemy = { fighter: Fighter; brain: EnemyBrain; spawn: Vector3Tuple; paid: boolean };

const ATTRIBUTE_TEXT: Record<Attribute, { label: string; stat: 'health' | 'stamina' | 'damage' }> = {
  body: { label: 'Body', stat: 'health' },
  breath: { label: 'Breath', stat: 'stamina' },
  force: { label: 'Force', stat: 'damage' },
};

/** The rules: who fights whom, lock-on, checkpoints, motes, death. */
export class Game {
  readonly player: Fighter;
  readonly enemies: Enemy[];
  target?: Fighter;
  interaction?: 'remnant' | 'beacon';
  menu?: Menu;
  readonly progress: Progress;
  private save: () => void;
  private level: Level;
  private remnant: Group;
  private lastGround: Vector3Tuple; // the last safe footing, so a fall does not take the motes with it
  private fallen = false;
  private hitStop = 0;
  private physics: RAPIER.World;
  private input: Input;
  private view: FollowCamera;

  constructor(scene: Scene, physics: RAPIER.World, input: Input, view: FollowCamera, progress: Progress, save: () => void) {
    this.progress = progress;
    this.save = save;
    this.physics = physics;
    this.input = input;
    this.view = view;
    this.level = createLevel(scene, physics);
    this.remnant = createRemnant(scene);
    this.lastGround = this.respawnPoint;
    this.player = new Fighter(physics, 'player', this.respawnPoint);
    this.player.readStats = () => progress.stats();
    this.player.restore();
    this.enemies = this.level.enemies.map(({ kind, position }) => {
      const fighter = new Fighter(physics, kind, position);
      fighter.reset(position, Math.PI); // towards the player
      return { fighter, brain: new EnemyBrain(fighter), spawn: position, paid: false };
    });
    for (const fighter of this.fighters) scene.add(fighter.character.object);
    this.placeRemnant();
  }

  get fighters(): Fighter[] {
    return [this.player, ...this.enemies.map((enemy) => enemy.fighter)];
  }

  private get respawnPoint(): Vector3Tuple {
    return this.level.beacons[this.progress.beacon ?? -1]?.spawn ?? this.level.spawn;
  }

  step(realDt: number): void {
    this.input.update(realDt);
    if (this.menu) return this.menu.step(this.input); // the world waits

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
    this.updateDeaths();
    this.updateInteraction();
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

  private updateDeaths(): void {
    for (const enemy of this.enemies) {
      if (enemy.fighter.alive || enemy.paid) continue;
      enemy.paid = true;
      this.progress.motes += enemy.fighter.stats.motes;
      this.save();
    }

    const { character, alive } = this.player;
    if (alive && character.onGround && this.hasFloorUnder(character.position)) this.lastGround = character.position.toArray();
    if (!alive && !this.fallen) {
      this.fallen = true;
      this.progress.drop(this.lastGround);
      this.placeRemnant();
      this.save();
    }
  }

  /** False on an edge, where the round body still rests but its centre is already in the air. */
  private hasFloorUnder({ x, y, z }: Vector3): boolean {
    const ray = new RAPIER.Ray({ x, y: y + 0.2, z }, { x: 0, y: -1, z: 0 });
    return this.physics.castRay(ray, 0.4, true, RAPIER.QueryFilterFlags.ONLY_FIXED) !== null;
  }

  private placeRemnant(): void {
    const { remnant } = this.progress;
    this.remnant.visible = remnant !== undefined;
    if (remnant) this.remnant.position.set(...remnant.position);
  }

  private updateInteraction(): void {
    const { position } = this.player.character;
    const near = ([x, y, z]: Vector3Tuple) => Math.hypot(x - position.x, y - position.y, z - position.z) < RULES.interactRange;
    const beacon = this.level.beacons.findIndex((item) => near(item.position));

    this.interaction = undefined;
    if (this.player.state !== 'free') return;
    if (this.progress.remnant && near(this.progress.remnant.position)) this.interaction = 'remnant';
    else if (beacon >= 0) this.interaction = 'beacon';

    if (!this.interaction || !this.input.pressed('interact')) return;
    if (this.interaction === 'remnant') {
      this.progress.recover();
      this.placeRemnant();
      this.save();
    } else {
      this.rest(beacon);
    }
  }

  private rest(beacon: number): void {
    this.progress.beacon = beacon;
    this.save();
    this.player.restore();
    this.player.character.halt();
    this.resetEnemies();
    this.openBeaconMenu();
  }

  private openBeaconMenu(): void {
    const { progress } = this;
    const close = () => {
      this.menu = undefined;
      this.input.mute();
    };
    const attributes = ATTRIBUTES.map((name) => {
      const { label, stat } = ATTRIBUTE_TEXT[name];
      const show = (value: number) => (stat === 'damage' ? `${Math.round(value * 100)}%` : String(value));
      return {
        label,
        detail: () => `${progress.levels[name]}   ${stat} ${show(progress.stats()[stat])} → ${show(progress.stats(name)[stat])}`,
        enabled: () => progress.motes >= progress.cost,
        act: () => {
          if (!progress.raise(name)) return;
          this.player.restore();
          this.save();
        },
      };
    });
    const title = () => `Level ${progress.level}  ·  next costs ${progress.cost}, you have ${progress.motes}`;
    this.menu = new Menu(title, [...attributes, { label: 'Leave', act: close }], close);
  }

  private restart(): void {
    this.fallen = false;
    this.player.reset(this.respawnPoint);
    this.view.recenter(this.player.character.forward);
    this.resetEnemies();
  }

  private resetEnemies(): void {
    this.target = undefined;
    for (const enemy of this.enemies) {
      enemy.fighter.reset(enemy.spawn, Math.PI);
      enemy.brain.reset();
      enemy.paid = false;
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
