import RAPIER from '@dimforge/rapier3d-compat';
import { Vector3, type Scene, type Vector3Tuple } from 'three';
import type { SoundEvent } from './audio.ts';
import { canSee, EnemyBrain } from './combat/enemy-brain.ts';
import { Fighter, type Clash, type HitResult } from './combat/fighter.ts';
import { findTarget, switchTarget } from './combat/lock-on.ts';
import { readPlayer } from './combat/player-control.ts';
import { Projectiles } from './combat/projectiles.ts';
import type { BodyId } from './characters/models.ts';
import { CHARACTER, CHEATS, IMPACT, LOCK_ON, MIST, RULES } from './config.ts';
import type { FollowCamera } from './core/follow-camera.ts';
import type { Input } from './core/input.ts';
import type { Menu } from './core/menu.ts';
import { beaconMenu, mainMenu } from './game-menus.ts';
import { describeLoot, type Loot, type WeaponId } from './items.ts';
import type { Progress } from './progress.ts';
import { createBlood, type Blood } from './world/blood.ts';
import { createAir } from './world/air.ts';
import { createDecals, type Decals } from './world/decals.ts';
import { createDust, type Dust } from './world/dust.ts';
import { createStrikes } from './world/strikes.ts';
import { createLevel, type Level, type Spot } from './world/level.ts';
import { createMist, type Mist } from './world/mist.ts';
import { createMotes, type Motes } from './world/motes.ts';
import type { Mover } from './world/mover.ts';
import { createPickup, type PickupVisual } from './world/pickup.ts';
import { createRemnant, type RemnantVisual } from './world/remnant.ts';
import { createSparks, type Sparks } from './world/sparks.ts';

type Enemy = { fighter: Fighter; body: BodyId; brain: EnemyBrain; spawn: Spot; paid: boolean };

type Pickup = { id?: string; loot: Loot; visual: PickupVisual }; // no id: dropped by an enemy, not saved

/** The rules: who fights whom, lock-on, checkpoints, motes, death. */
export class Game {
  readonly player: Fighter;
  readonly enemies: Enemy[];
  target?: Fighter;
  interaction?: 'remnant' | 'pickup' | 'beacon' | 'door' | 'lift';
  message: { text: string; age: number; icon?: string } = { text: '', age: Infinity };
  menu?: Menu;
  readonly progress: Progress;
  readonly save: () => void;
  readonly projectiles: Projectiles;
  onSound?: (event: SoundEvent) => void;
  private pickups: Pickup[];
  private fadingPickups: PickupVisual[] = [];
  private scene: Scene;
  private sinceSave = 0;
  level: Level; // public for audio: the beacon positions for the fire
  private trail: Vector3[] = []; // where the player walked, enemies follow it
  private remnant: RemnantVisual;
  readonly sparks: Sparks;
  readonly decals: Decals;
  private blood: Blood;
  readonly dust: Dust;
  private air: ReturnType<typeof createAir>;
  private strike: ReturnType<typeof createStrikes>;
  private falls = new WeakMap<object, { y: number; fast: number }>(); // of the bodies that have not hit the floor yet, how fast they came down
  private strides = new Map<Fighter, number>(); // metres since the last step that raised dust
  readonly motes: Motes;
  readonly mist: Mist;
  private lastGround: Vector3Tuple; // the last safe footing, so a fall does not take the motes with it
  private fallen = false;
  private hitStop = 0;
  private physics: RAPIER.World;
  private input: Input;
  private view: FollowCamera;

  constructor(scene: Scene, physics: RAPIER.World, input: Input, view: FollowCamera, progress: Progress, save: () => void, level = createLevel(scene, physics)) {
    this.progress = progress;
    this.scene = scene;
    this.projectiles = new Projectiles(scene, physics);
    this.save = save;
    this.physics = physics;
    this.input = input;
    this.view = view;
    this.level = level;
    for (const mover of level.movers) if (mover.kind === 'door' && progress.opened.includes(mover.id)) mover.open();
    this.remnant = createRemnant(scene);
    this.sparks = createSparks(scene);
    this.decals = createDecals(scene);
    this.blood = createBlood(scene, physics, this.decals);
    this.dust = createDust(scene);
    this.air = createAir(scene);
    this.strike = createStrikes(physics, this);
    this.motes = createMotes(scene);
    this.mist = createMist(scene);
    this.lastGround = this.respawnPoint.position;
    this.player = new Fighter(physics, 'player', this.lastGround);
    this.player.readStats = () => progress.stats();
    this.enemies = this.level.enemies.map(({ kind, body, spot, weapon = 'sword', shards = 0, size }) => {
      const fighter = new Fighter(physics, kind, spot.position, size);
      fighter.weapon = weapon;
      fighter.startingShards = shards;
      fighter.reset(spot.position, spot.yaw);
      return { fighter, body, brain: new EnemyBrain(fighter, physics), spawn: spot, paid: false };
    });
    for (const fighter of this.fighters) scene.add(fighter.character.object);
    this.physics.step(); // ray casts see the level only after a step
    this.pickups = this.level.pickups
      .filter(({ id }) => !progress.taken.includes(id))
      .map(({ id, loot, position }) => ({ id, loot, visual: this.spawnPickup(position, loot) }));
    this.placeRemnant();
    this.returnPlayer();
  }

  /** Aligns a pickup with the floor below it (slopes and steps). */
  private spawnPickup(position: Vector3Tuple, loot: Loot): PickupVisual {
    const [x, y, z] = position;
    const hit = this.physics.castRayAndGetNormal(new RAPIER.Ray({ x, y: y + 0.35, z }, { x: 0, y: -1, z: 0 }), 0.9, true, RAPIER.QueryFilterFlags.ONLY_FIXED);
    if (!hit) return createPickup(this.scene, position, loot);
    const { x: nx, y: ny, z: nz } = hit.normal;
    return createPickup(this.scene, [x, y + 0.35 - hit.timeOfImpact, z], loot, [nx, ny, nz]);
  }

  /** Puts the player back where they left the game, or at the beacon. */
  private returnPlayer(): void {
    const { place, supplies } = this.progress;
    const { tonic } = supplies;
    this.player.supplies = supplies;
    this.physics.step(); // ray casts see the level only after a step
    if (place && this.hasFloorUnder(new Vector3(...place.position))) {
      this.player.reset(place.position, place.yaw);
      this.player.health = Math.min(place.health, this.player.health);
      supplies.tonic = tonic;
    } else {
      this.player.reset(this.respawnPoint.position, this.respawnPoint.yaw);
    }
    this.lastGround = this.player.character.position.toArray();
    this.view.recenter(this.player.character.forward);
  }

  get fighters(): Fighter[] {
    return [this.player, ...this.enemies.map((enemy) => enemy.fighter)];
  }

  private get corpses() {
    return this.fighters.flatMap(({ corpse }) => corpse ?? []);
  }

  private get respawnPoint(): Spot {
    return this.level.beacons[this.progress.beacon ?? -1]?.spawn ?? this.level.spawn;
  }

  step(realDt: number): void {
    this.input.update(realDt);
    this.message.age += realDt;
    this.mist.step(realDt); // also while a menu holds the world
    if (this.menu?.pauses) {
      this.player.step(realDt, { move: new Vector3() }); // goes on sitting down while the world waits
      if (!this.mist.thick) this.menu.step(this.input); // it is not on the screen before that
      return;
    }

    // A hit almost freezes everyone for a moment, which is what makes it feel heavy.
    this.hitStop -= realDt;
    const dt = realDt * CHEATS.timeScale * (this.hitStop > 0 ? IMPACT.slow : 1);

    const { menu } = this;
    if (menu) menu.step(this.input);
    else this.updateLockOn();
    this.updateEquipment(menu !== undefined);
    const idle = { move: new Vector3() };
    const prey = this.enemies.map((enemy) => enemy.fighter);
    this.player.step(dt, menu ? idle : { ...readPlayer(this.input, this.view, this.player, this.target), prey });
    for (const { fighter, brain } of this.enemies) fighter.step(dt, { ...brain.think(dt, this.player, this.trail), prey: [this.player] });
    this.resolveHits(dt);
    separate(this.fighters);
    this.moveLevel(dt);
    this.physics.timestep = dt; // corpses freeze on a hit and slow down with everybody
    this.physics.step();
    for (const corpse of this.corpses) corpse.step(dt, this.fighters);

    for (const fighter of this.fighters) {
      if (fighter.alive && fighter.character.position.y < RULES.killHeight) fighter.die();
    }
    for (const fighter of this.fighters) this.raiseDust(fighter, dt);
    if (this.player.sinceTonic === 0) this.motes.warm(this.player.character.position);
    this.updateDeaths(dt);
    if (!this.menu) this.updateInteraction();
    this.rememberPlace(realDt);
    if (!this.player.alive && !this.mist.busy && this.player.time > RULES.respawnDelay - MIST.fall) {
      this.mist.rise({ around: this.player.character.position }, () => this.restart()); // the place moves with the player
    }
  }

  render(alpha: number, frameTime = 0): void {
    for (const fighter of this.fighters) fighter.character.render(alpha);
    for (const corpse of this.corpses) corpse.render(alpha); // after its character has been placed
    for (const mover of this.level.movers) mover.render(alpha);
    this.projectiles.render(alpha);
    this.sparks.update(frameTime * CHEATS.timeScale);
    this.blood.update(frameTime * CHEATS.timeScale);
    this.decals.update(frameTime * CHEATS.timeScale);
    this.dust.update(frameTime * CHEATS.timeScale);
    this.air.update(frameTime * CHEATS.timeScale);
    this.motes.update(frameTime * CHEATS.timeScale, this.player.character.object.position.clone().setY(this.player.character.object.position.y + 1.15));
    const playerPos = this.player.character.position;
    this.remnant.update(frameTime, playerPos);
    for (const beacon of this.level.beacons) beacon.visual?.update(frameTime);
    for (const { visual } of this.pickups) visual.update(frameTime, playerPos);
    for (let i = this.fadingPickups.length - 1; i >= 0; i--) {
      if (this.fadingPickups[i].update(frameTime, playerPos)) {
        this.fadingPickups[i].dispose();
        this.fadingPickups.splice(i, 1);
      }
    }
  }

  private moveLevel(dt: number): void {
    const others = this.enemies.filter(({ fighter }) => fighter.alive).map(({ fighter }) => fighter.character);
    const { corpses } = this;
    if (this.level.movers.some((mover) => mover.moving)) for (const corpse of corpses) corpse.wake(); // the floor under it may be going
    for (const mover of this.level.movers) if (mover.step(dt, this.player.character, others, corpses)) this.remember(mover);
  }

  /** The door stays open and the lift can be called from now on. */
  private remember({ id }: Mover): void {
    if (this.progress.opened.includes(id)) return;
    this.progress.opened.push(id);
    this.save();
  }

  closeMenu(): void {
    this.menu = undefined;
    this.player.standUp();
    for (const beacon of this.level.beacons) beacon.visual?.setMenuOpen(false);
    this.input.mute();
  }

  private updateEquipment(inMenu: boolean): void {
    const { player, progress, input } = this;
    if (!inMenu && input.pressed('menu')) {
      this.menu = mainMenu(this);
      this.interaction = undefined;
    }
    if (!inMenu && input.pressed('nextItem')) progress.switchItem();
    if (player.state === 'free') {
      if (!inMenu && input.pressed('nextWeapon')) progress.switchWeapon();
      player.weapon = progress.weapon; // never changes in the middle of a swing
      player.activeItem = progress.activeItem;
    }
  }

  private resolveHits(dt: number): void {
    const enemies = this.enemies.map((enemy) => enemy.fighter);
    if (this.player.threw) {
      this.projectiles.throw(this.player, this.target);
      this.onSound?.({ kind: 'throw', at: this.player.character.position });
    }
    for (const enemy of enemies) {
      if (!enemy.threw) continue;
      this.projectiles.throw(enemy, this.player);
      this.onSound?.({ kind: 'throw', at: enemy.character.position });
    }
    const hits = this.projectiles.step(dt, (owner) => (owner === this.player ? enemies : [this.player]));
    for (const { result, at, target } of hits) {
      this.react(result, at);
      this.wound(result, target);
    }

    for (const fighter of this.fighters.filter(({ stabbed }) => stabbed)) {
      this.react('critical', fighter.contact);
      this.wound('critical', fighter, this.player); // nobody else does paired blows
    }

    for (const fighter of this.fighters) this.strike(fighter);

    // Blades that meet are decided for everybody before any body is hit.
    for (const fighter of enemies) {
      if (!(this.player.cut.length || fighter.cut.length) || !canSee(this.physics, this.player, fighter)) continue;
      const clash = this.player.clash(fighter);
      if (clash) this.clang(clash);
    }
    for (const { fighter } of this.enemies) {
      if (this.player.cut.length && canSee(this.physics, this.player, fighter)) {
        const result = this.player.tryHit(fighter);
        this.react(result, fighter.character.position, this.player.weapon, fighter.state === 'guardBreak');
        this.wound(result, fighter, this.player);
      }
      if (fighter.cut.length && canSee(this.physics, fighter, this.player)) {
        const result = fighter.tryHit(this.player);
        this.react(result, this.player.character.position, fighter.weapon, this.player.state === 'guardBreak');
        this.wound(result, this.player, fighter);
      }
    }
  }

  private react(result: HitResult, at: Vector3, weapon?: WeaponId, broken = false): void {
    if (result === 'missed') return;
    this.onSound?.({ kind: 'hit', result, at, weapon, broken });
    this.impact(result === 'critical' || result === 'parried' ? 2 : 1);
  }

  /** What a blow leaves behind: sparks on a shield, blood in the air, on the level, on both of them and on the blade. */
  private wound(result: HitResult, victim: Fighter, by?: Fighter): void {
    const { heavyBlow } = victim;
    if (result === 'blocked') this.sparks.burst(victim.contact, 0.4);
    if (result === 'parried') {
      // The blade may have been let through to the body: the shield that threw it aside is out in front.
      const met = by ? victim.character.forward.multiplyScalar(0.5).add(victim.character.position).setY(victim.character.position.y + 1.25) : victim.contact;
      this.sparks.burst(met, 2.2);
    }
    if (result !== 'hit' && result !== 'critical') return;
    // The blade may have met only the air before the body or a foot: nearer to the middle of it.
    const contact = victim.contact.clone().lerp(victim.hurtbox.lines[1].closestPointToPoint(victim.contact, true, new Vector3()), 0.6);
    const power = result === 'critical' ? 2 : heavyBlow ? 1.5 : 1;
    const way = victim.blow.clone().normalize();
    if (by?.cut.length) way.multiplyScalar(0.6).add(by.cut.at(-1)!.end.clone().sub(by.cut[0].end).normalize()).normalize(); // mostly where the blade goes
    this.blood.splash(contact, way, power);
    victim.stains.push({ at: contact, size: 0.09 + 0.03 * power });
    if (!by) return;
    const chest = by.hurtbox.lines[1].getCenter(new Vector3());
    for (let i = 0; i < 2; i++) by.stains.push({ at: contact.clone().lerp(chest, 0.75).add(new Vector3().randomDirection().multiplyScalar(0.3)), size: 0.03 + Math.random() * 0.035 }); // a few drops
    by.bloody[by.weapon] = Math.min((by.bloody[by.weapon] ?? 0) + 0.2 * power, 1);
  }

  private clang({ at, through }: Clash): void {
    this.sparks.burst(at, through ? 1.6 : 1);
    this.onSound?.({ kind: 'clash', at, heavy: through });
    this.impact(1);
  }

  private impact(times: number): void {
    this.hitStop = IMPACT.hitStop * times;
  }

  private updateLockOn(): void {
    const { position } = this.player.character;
    const candidates = this.enemies.map((enemy) => enemy.fighter).filter((enemy) => enemy === this.target || canSee(this.physics, this.player, enemy));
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

  /** Feet and bodies on the floor. */
  private raiseDust(fighter: Fighter, dt: number): void {
    const { character, corpse, state, time, duration } = fighter;
    const { position, heading } = character;
    const speed = character.speed;
    const at = (moment: number) => time >= moment && time - dt < moment;
    if (corpse) {
      const { y } = corpse.position;
      const was = this.falls.get(corpse) ?? { y, fast: 0 };
      const down = (was.y - y) / dt;
      const landed = was.fast > 1 && down < was.fast / 3; // something stopped it
      if (landed) this.dust.puff(corpse.position.setY(y - 0.12), new Vector3(), 14, 1.5);
      this.falls.set(corpse, { y, fast: landed ? -Infinity : Math.max(was.fast, down) }); // only once
    }
    if (!character.onGround || !fighter.alive) return;
    if (character.fall > 0.7) this.dust.puff(position, new Vector3(), Math.min(6 + character.fall * 4, 20), 1.2);
    if (state === 'roll') {
      if (at(0.06)) this.dust.puff(position, heading.multiplyScalar(-0.15), 6, 0.7); // the push off
      else if (at(duration * 0.35)) this.dust.puff(position, heading.multiplyScalar(0.3), 11, 1.2); // the back on the floor
      else if (at(duration * 0.6)) this.dust.puff(position, heading.multiplyScalar(0.25), 6, 1);
    } else if (state === 'backstep' && at(duration * 0.45)) this.dust.puff(position, heading.multiplyScalar(0.3), 7, 0.9);
    else if (state === 'free' && speed > 5) {
      const gone = (this.strides.get(fighter) ?? 0) + speed * dt;
      this.strides.set(fighter, gone % 1.3);
      if (gone >= 1.3) this.dust.puff(position, heading.multiplyScalar(0.12), 3, 0.8);
    }
  }

  private updateDeaths(dt: number): void {
    for (const { alive, time, corpse } of this.fighters) if (!alive && corpse && time >= RULES.poolDelay && time - dt < RULES.poolDelay) this.blood.pool(corpse.position);
    for (const enemy of this.enemies) {
      if (enemy.fighter.alive || enemy.paid) continue;
      enemy.paid = true;
      const { fighter } = enemy;
      this.progress.motes += fighter.stats.motes;
      this.motes.send('kill', () => fighter.corpse?.position ?? fighter.character.position, fighter.stats.motes, RULES.motesDelay);
      const { position } = fighter.character;
      if (fighter.kind === 'sentry' && Math.random() < RULES.shardChance && this.hasFloorUnder(position)) {
        const loot: Loot = { consumable: 'shard', count: RULES.shardCount };
        // shortcut: what was dropped is not saved, a reload loses it. As soon as an enemy can drop a key item, keep that in `Progress`.
        this.pickups.push({ loot, visual: this.spawnPickup(position.toArray(), loot) });
      }
      this.save();
    }

    const { character, alive } = this.player;
    const riding = this.level.movers.some((mover) => mover.carries(character));
    if (alive && character.onGround && !riding && this.hasFloorUnder(character.position)) {
      this.lastGround = character.position.toArray();
      if (!this.trail.length || this.trail.at(-1)!.distanceTo(character.position) > RULES.trailStep) this.trail.push(character.position.clone());
      if (this.trail.length > RULES.trailLength) this.trail.shift();
    }
    if (!alive && !this.fallen) {
      this.fallen = true;
      this.progress.place = undefined;
      this.menu = undefined;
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

  private sampleFloor = (x: number, z: number, refY: number): number | undefined => {
    const hit = this.physics.castRay(new RAPIER.Ray({ x, y: refY + 0.55, z }, { x: 0, y: -1, z: 0 }), 1.3, true, RAPIER.QueryFilterFlags.ONLY_FIXED);
    return hit ? refY + 0.55 - hit.timeOfImpact : undefined;
  };

  private placeRemnant(): void {
    const { remnant } = this.progress;
    if (remnant) this.remnant.place(remnant.position, this.sampleFloor);
    else this.remnant.hide();
  }

  private updateInteraction(): void {
    const { position } = this.player.character;
    const near = ([x, y, z]: Vector3Tuple, range = RULES.interactRange) => Math.hypot(x - position.x, y - position.y, z - position.z) < range;
    const beacon = this.level.beacons.findIndex((item) => near(item.position));
    const pickup = this.pickups.find((item) => near(item.visual.mesh.position.toArray()));

    const mover = this.level.movers.find((item) => !item.moving && (item.kind === 'lift' ? near(item.farEnd.toArray(), RULES.liftRange) : !item.up && near(item.at.toArray())));

    this.interaction = undefined;
    if (this.player.state !== 'free') return;
    if (this.progress.remnant && near(this.progress.remnant.position)) this.interaction = 'remnant';
    else if (pickup) this.interaction = 'pickup';
    else if (beacon >= 0) this.interaction = 'beacon';
    else if (mover) this.interaction = mover.kind;

    if (!this.interaction || !this.input.pressed('interact')) return;
    if (this.interaction === 'remnant') {
      const { position, motes } = this.progress.remnant!;
      this.motes.send('remnant', () => new Vector3(...position), motes);
      this.progress.recover();
      this.remnant.collect(this.player.character.position);
      this.onSound?.({ kind: 'motes', at: this.player.character.position });
      this.save();
    } else if (this.interaction === 'pickup' && pickup) {
      this.progress.take(pickup.loot);
      if (pickup.id) this.progress.taken.push(pickup.id);
      this.pickups = this.pickups.filter((item) => item !== pickup);
      pickup.visual.collect();
      this.motes.send('pickup', () => pickup.visual.mesh.position);
      this.fadingPickups.push(pickup.visual);
      this.onSound?.({ kind: 'pickup', at: pickup.visual.mesh.position });
      this.message = { text: describeLoot(pickup.loot), age: 0, icon: 'weapon' in pickup.loot ? pickup.loot.weapon : pickup.loot.consumable };
      this.save();
    } else if (this.interaction === 'beacon') {
      this.rest(beacon);
    } else if (mover) {
      this.operate(mover);
    }
  }

  private operate(mover: Mover): void {
    const isDoor = mover.kind === 'door';
    const works = isDoor ? mover.forward.dot(this.player.character.position.clone().sub(mover.at)) > 0 : this.progress.opened.includes(mover.id);
    if (works) {
      mover.up = !mover.up;
      if (isDoor) this.onSound?.({ kind: 'door', at: mover.at });
      this.remember(mover);
    } else {
      this.message = { text: isDoor ? 'Does not open from this side' : 'The lift does not answer', age: 0 };
    }
  }

  private rest(beacon: number): void {
    this.progress.beacon = beacon;
    this.progress.place = undefined; // whoever leaves from the menu comes back rested, by this fire
    this.save();
    this.player.restore();
    this.player.character.halt();
    const fire = new Vector3(...this.level.beacons[beacon].position);
    this.player.sit(fire);
    this.target = undefined;
    this.level.beacons[beacon].visual?.rest(true);
    this.motes.wake(fire);
    this.mist.rise({ around: this.player.character.position.clone().lerp(fire, 0.5), fire }, () => this.resetEnemies());
    this.onSound?.({ kind: 'beacon', at: fire });
    this.menu = beaconMenu(this);
  }

  /** Saves now and then where the player is and how they are doing. */
  private rememberPlace(dt: number): void {
    this.sinceSave += dt;
    if (this.sinceSave < RULES.saveEvery || !this.player.alive || !this.player.character.onGround) return;
    this.sinceSave = 0;
    const { character, health } = this.player;
    const { x, z } = character.forward;
    this.progress.place = { position: this.lastGround, yaw: Math.atan2(x, z), health };
    this.save();
  }

  private restart(): void {
    this.fallen = false;
    this.player.reset(this.respawnPoint.position, this.respawnPoint.yaw);
    this.trail = [];
    this.view.recenter(this.player.character.forward);
    this.resetEnemies();
  }

  private resetEnemies(): void {
    this.target = undefined;
    this.decals.clear();
    this.player.clean();
    // Dropped consumables go with the dead. Anything else lies there until it is taken, and so does what the level itself holds (`id`).
    this.pickups = this.pickups.filter(({ id, loot, visual }) => {
      const gone = id === undefined && 'consumable' in loot;
      if (gone) visual.dispose();
      return !gone;
    });
    for (const enemy of this.enemies) {
      enemy.fighter.reset(enemy.spawn.position, enemy.spawn.yaw);
      enemy.brain.reset();
      enemy.paid = false;
    }
  }
}

/**
 * Pushes overlapping fighters apart, half of the way each. A rolling one slips through, or it would shove the enemy along.
 * One held by a paired blow or resting stays put, the other goes the whole way.
 */
export function separate(fighters: Fighter[]): void {
  const solid = fighters.filter((fighter) => fighter.alive && fighter.state !== 'roll');
  solid.forEach((a, i) => {
    for (const b of solid.slice(i + 1)) {
      const delta = b.character.position.clone().sub(a.character.position);
      if (Math.abs(delta.y) > CHARACTER.height) continue;
      const distance = Math.hypot(delta.x, delta.z);
      const overlap = CHARACTER.radius * (a.character.size + b.character.size) - distance;
      if (overlap <= 0) continue;
      const x = distance > 0 ? delta.x / distance : 1;
      const z = distance > 0 ? delta.z / distance : 0;
      const share = a.apart ? 0 : b.apart ? 1 : 0.5; // of the way that `a` goes
      const other = b.apart ? 0 : a.apart ? 1 : 0.5;
      a.character.push(-x * overlap * share, -z * overlap * share);
      b.character.push(x * overlap * other, z * overlap * other);
    }
  });
}
