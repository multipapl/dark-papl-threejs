import type RAPIER from '@dimforge/rapier3d-compat';
import { MathUtils, Matrix4, Vector3, type Line3, type Vector3Tuple } from 'three';
import { Character } from '../characters/character.ts';
import type { Ragdoll } from '../characters/ragdoll.ts';
import { clipEnd, moveClip, partOf, rootAt } from '../characters/moves.ts';
import {
  ATTACKS, BACKSTEP, CHARACTER, CHEATS, COMBAT, FALL, FIGHTERS, PARRY, ROLL, RULES, STAMINA, THROW, TONIC, TWO_HANDED,
  type Attack, type AttackName, type FighterKind, type FighterStats,
} from '../config.ts';
import { isWalkable } from '../core/physics.ts';
import { grip, MARKS, moveMark, pairTimes, parry, react, swing, swingClip } from '../marks.ts';
import { WEAPONS, type ConsumableId, type Pair, type Supplies, type WeaponId } from '../items.ts';
import { HITBOXES, meet, onShield, sweep, touches, type Edge } from './blade.ts';
import { Hurtbox } from './hurtbox.ts';

export type Action = 'dodge' | 'light' | 'strong' | 'parry' | 'use';

/** What a fighter wants to do this step. The player's hands and the enemy AI both produce this. */
export type Intent = {
  move: Vector3; // world direction, length 0..1
  face?: Vector3; // look here instead of along `move`, used by lock-on
  aimAt?: Fighter; // whom an enemy's blow is meant for: it follows them through the windup, a little ahead
  sprint?: boolean;
  block?: boolean;
  charge?: boolean; // the strong attack button is still held
  action?: Action;
  prey?: Fighter[]; // who a light attack may start a paired blow on
};

export type StateName =
  | 'free' | 'roll' | 'backstep' | 'attack' | 'parry' | 'tonic' | 'throw' // chosen
  | 'guardHit' | 'bounce' | 'stagger' | 'guardBreak' | 'parried' | 'dead' // forced
  | 'execute' | 'executed' | 'rise' // a paired blow: who strikes, who is struck, and the struck one getting up
  | 'sitDown' | 'sit' | 'standUp'; // resting

export type HitResult = 'missed' | 'hit' | 'critical' | 'blocked' | 'parried';
export type Side = 'f' | 'b' | 'l' | 'r';
/** Two blades that met: where, and whether the heavier one broke through. */
export type Clash = { at: Vector3; through: boolean };
/** The rest of a clip, played after its move is over for as long as the fighter does nothing. */
export type Tail = { clip: string; at: number; rate: number; end: number; weapon: WeaponId; twoHanded: boolean };

const NOWHERE = new Vector3();
const BARELY_SAT = 0.3; // seconds: stood up sooner than this, the body only straightens again
/** Two speeds as one: nearly the faster of them, and no corner where they cross. */
const faster = (a: number, b: number) => (a ** 4 + b ** 4) ** 0.25;

/** Health, stamina and the combat state machine. Same rules for the player and every enemy. */
export class Fighter {
  readonly character: Character;
  readonly kind: FighterKind;
  health = 0;
  stamina = 0;
  weapon: WeaponId = 'sword';
  twoHanded = false;
  supplies: Supplies = { tonic: 0, shard: 0 };
  activeItem: ConsumableId = 'tonic';
  startingShards?: number; // enemies get these back with every reset
  threw = false; // true in the step when a throw leaves the hand
  state: StateName = 'free';
  time = 0; // seconds in the current state
  attack: AttackName = 'light1';
  charge = 0; // 0..1, how much of the full weight a held strong attack has gathered
  chained = false; // the swing came straight out of another blow or a roll: it starts at its mark "chain"
  blocking = false;
  sinceHit = Infinity;
  sinceTonic = Infinity; // 0 in the step when it works
  // About the last blow that met this fighter, on the body or on the shield.
  hurtFrom: Side = 'f';
  heavyBlow = false;
  readonly contact = new Vector3(); // where the blade or the shard touched, in the world
  readonly blow = new Vector3(); // away from the one who struck, as long as the poise damage
  corpse?: Ragdoll; // physics has the body of the dead, `Body` makes it
  stains: { at: Vector3; size: number }[] = []; // blood that got on the body, in the world at that moment. A new list: it is clean again
  bloody: Partial<Record<WeaponId, number>> = {}; // 0..1, for each weapon it has fought with
  /** Where the numbers come from. The player's grow with levels. */
  readStats: () => FighterStats = () => FIGHTERS[this.kind];
  cut: Line3[] = []; // where the blade was during the last step, while it can hit
  paired?: Pair; // the paired blow this fighter is in, on either side of it
  stabbed = false; // true in the step when the blade of a paired blow goes in
  letGo = false; // died on that blade and was let go: limp as it is, no death clip
  private deflected = false; // this parry has met a blow
  private wound = 0; // health the blade of a paired blow is going to take
  private settle?: { face: Vector3; slide: Vector3; seconds: number; turn: number }; // the way to where the clip has to start
  private physics: RAPIER.World;
  private cutTimes = [0, 0]; // the moments of the clip it goes from and to
  bounceFrom = 0; // where the recoil clip starts: the pose the blade had when the shield stopped it
  tail?: Tail;
  movingOut = false; // the end of a dodge with the stick held: already walking or running, though nothing else may start
  readonly hurtbox = new Hurtbox();
  private poiseDamage = 0;
  private sinceStaminaUse = 0;
  private sprinting = false;
  private sinceRoll = Infinity;
  private exhausted = false; // sprinted to zero, the button has to be released first
  private direction = new Vector3(); // of the current dodge
  private drag = 0; // 0..1, how much slower than usual the swing goes now
  private entry = 0; // the speed a dodge, or the blow out of a roll, was started with, m/s
  private alreadyHit = new Set<Fighter>();
  private trace: Edge[] = []; // the blade of this swing over the last `COMBAT.clashTime`
  private clashed = false; // one swing clashes once
  private owed?: { hurtFrom: Side; heavyBlow: boolean }; // the stagger that waits for the blade to finish
  private lostAim = false; // whom the blow is meant for has dodged, it goes where it was going
  private queued?: { action: Action; age: number };

  constructor(physics: RAPIER.World, kind: FighterKind, spawn: Vector3Tuple, size = 1) {
    this.kind = kind;
    this.physics = physics;
    this.character = new Character(physics, spawn, size);
    this.reset(spawn);
  }

  get stats(): FighterStats {
    return this.readStats();
  }

  get alive(): boolean {
    return this.state !== 'dead';
  }

  get attackPhase(): 'windup' | 'active' | 'recovery' | undefined {
    if (this.state !== 'attack') return undefined;
    const { windup, active } = this.timing;
    if (this.time < windup) return 'windup';
    return this.time < windup + active ? 'active' : 'recovery';
  }

  /** The current attack with the weapon, the grip and the fighter's own windup applied. */
  get timing(): Attack {
    const times = swing(swingClip(this.attack, this.weapon, this.twoHanded));
    const attack = { ...ATTACKS[this.attack], ...times };
    const weapon = WEAPONS[this.weapon];
    const grip = this.twoHanded ? TWO_HANDED : { damage: 1, poise: 1 };
    return {
      ...attack,
      windup: (this.chained ? times.chained : attack.windup) * weapon.time * this.stats.windup,
      recovery: attack.recovery * weapon.time,
      cancel: attack.cancel * weapon.time,
      move: attack.move * weapon.time,
      damage: attack.damage * weapon.damage * grip.damage,
      poise: attack.poise * weapon.poise * grip.poise,
      stamina: attack.stamina * weapon.stamina,
    };
  }

  reset(spawn: Vector3Tuple, yaw = 0): void {
    this.character.teleport(spawn, yaw);
    this.corpse?.remove();
    this.corpse = undefined;
    this.restore();
    this.clean();
    this.enter('free');
    this.queued = undefined;
    this.sinceHit = this.sinceRoll = this.sinceTonic = Infinity;
    this.sprinting = false;
    this.hurtbox.update(this, Infinity, this.place);
  }

  restore(): void {
    this.health = this.stats.health;
    this.stamina = this.stats.stamina;
    this.supplies.tonic = this.stats.tonics;
    if (this.startingShards !== undefined) this.supplies.shard = this.startingShards;
    this.poiseDamage = 0;
  }

  clean(): void {
    this.stains = [];
    this.bloody = {};
  }

  die(): void {
    this.health = 0;
    this.enter('dead');
  }

  step(dt: number, intent: Intent): void {
    this.threw = this.stabbed = false;
    this.sinceHit += dt;
    this.sinceTonic += dt;
    this.sinceRoll += dt;
    if (this.sinceHit > COMBAT.poiseReset) this.poiseDamage = 0;

    if (intent.action) this.queued = { action: intent.action, age: 0 };
    else if (this.queued && (this.queued.age += dt) > COMBAT.buffer) this.queued = undefined;

    const before = this.time;
    this.advance(dt, intent);
    if (this.queued && this.canAct(this.queued.action) && this.start(this.queued.action, intent)) this.queued = undefined;

    this.blocking = (this.state === 'free' || this.state === 'guardHit') && !!intent.block && this.stamina > 0;
    const { tail } = this;
    const busy = intent.move.lengthSq() > 0 || this.blocking;
    if (tail && (busy || tail.weapon !== this.weapon || tail.twoHanded !== this.twoHanded)) this.tail = undefined;
    this.updateSprint(dt, intent);
    this.regenerate(dt);
    this.move(dt, intent, Math.min(before, this.time)); // a new state starts at zero
    this.land(this.character.fall);
    this.trace = this.trace.filter((edge) => (edge.age += dt) <= COMBAT.clashTime);
    this.cut = this.swingBlade(before);
    this.hurtbox.update(this, dt, this.place);
  }

  /** A long fall hurts, a very long one kills. */
  private land(fall: number): void {
    if (fall <= FALL.safe || !this.alive || (this.kind === 'player' && CHEATS.invincible)) return;
    this.health -= (this.stats.health * (fall - FALL.safe)) / (FALL.deadly - FALL.safe);
    this.sinceHit = 0;
    this.hurtFrom = 'f';
    this.heavyBlow = true;
    this.blow.set(0, 0, 0);
    if (this.health <= 0) this.die();
    else this.enter('stagger');
  }

  /** Follows the blade through the part of this step between the marks "hit" and "hit_end". */
  private swingBlade(before: number): Line3[] {
    if (this.state !== 'attack') return [];
    const { windup, active } = this.timing;
    const from = Math.max(before, windup) - windup;
    const to = Math.min(this.time, windup + active) - windup;
    if (to <= from) return [];
    const clip = swingClip(this.attack, this.weapon, this.twoHanded);
    const { hit, speed } = MARKS[clip];
    this.cutTimes = [hit + from * speed, hit + to * speed];
    const [start, end] = this.cutTimes;
    const cut = sweep(clip, start, end, this.weapon, this.place);
    cut.forEach((line, i) => this.trace.push({ line, at: start + ((end - start) * (i + 1)) / cut.length, age: 0 }));
    return cut;
  }

  /**
   * Two swings whose blades meet head on. Equal blows hurt nobody, a heavier one hurts only the lighter side.
   * Ask before `tryHit` in every step: a blade that is stopped here hits nobody.
   */
  clash(other: Fighter): Clash | undefined {
    if (this.state !== 'attack' || other.state !== 'attack' || this.clashed || other.clashed) return;
    if (this.alreadyHit.has(other) || other.alreadyHit.has(this)) return; // a blow that got through is not taken back
    if (this.angleTo(other) >= Math.PI / 2 || other.angleTo(this) >= Math.PI / 2) return;
    const at = new Vector3();
    const met = meet(this.trace, other.trace, COMBAT.clashGap, at);
    if (!met) return;
    const [mine, theirs] = [this.timing.poise * this.power, other.timing.poise * other.power];
    const through = Math.max(mine, theirs) >= Math.min(mine, theirs) * COMBAT.clashWins;
    this.clashed = other.clashed = true;
    if (!through || mine < theirs) this.stopped(other, met[0].at);
    if (!through || theirs < mine) other.stopped(this, met[1].at);
    return { at, through };
  }

  /** This swing lost a clash. A strong one has no recoil: it goes on, but cannot hurt that opponent any more. */
  private stopped(by: Fighter, contact: number): void {
    if (this.attack === 'strong') this.alreadyHit.add(by);
    else {
      this.cut = [];
      this.bounce(contact);
    }
  }

  /** The weapon is thrown back from where it was at the moment `contact` of the clip, and the swing is over. */
  private bounce(contact: number): void {
    if (this.owed) return this.reel(); // a stance that was broken on the way counts more than the recoil
    // The recoil clip is the swing backwards, from its "hit_end".
    this.bounceFrom = MARKS[swingClip(this.attack, this.weapon, this.twoHanded)].hit_end - contact;
    this.enter('bounce');
  }

  private reel(): void {
    Object.assign(this, this.owed);
    this.enter('stagger');
  }

  /** How much heavier than usual a held strong attack has grown. */
  private get power(): number {
    return MathUtils.lerp(1, COMBAT.chargeDamage, this.charge);
  }

  /** The blade is cutting or about to: too late to take the swing back. */
  private get committed(): boolean {
    if (this.state !== 'attack') return false;
    const { windup, active } = this.timing;
    return this.time >= windup - COMBAT.commit && this.time < windup + active;
  }

  /** From the space of the character into the world. */
  private get place(): Matrix4 {
    const { position, forward, size } = this.character;
    return new Matrix4().makeRotationY(Math.atan2(forward.x, forward.z)).setPosition(position).scale(new Vector3().setScalar(size));
  }

  /** Checks this fighter's swing against a target. One swing hits a target once. */
  tryHit(target: Fighter): HitResult {
    if (!target.alive || this.alreadyHit.has(target)) return 'missed';
    const at = target.hurtbox.lines[1].start.clone(); // the middle of the body, if the blade does not touch it
    // A raised shield stands in front of the body and meets the blade first.
    const shield = target.angleTo(this) < Math.PI / 2 ? target.hurtbox.shield : undefined;
    const { size } = target.character;
    const thick = HITBOXES[this.weapon].radius * this.character.size;
    const touched = this.cut.findIndex(
      (blade) => (shield && onShield(blade, thick, shield, size, at)) || touches(blade, thick + CHARACTER.hurtRadius * size, target.hurtbox.lines, at),
    );
    if (touched < 0 && !this.finishes(target)) return 'missed';

    const { damage, poise } = this.timing;
    const { power } = this;
    const result = target.receive(this, damage * power * this.stats.damage, poise * power, WEAPONS[this.weapon].critical, at);
    if (result !== 'missed') this.alreadyHit.add(target);
    if (result === 'parried') this.enter('parried');
    // A shield that holds throws the weapon back and ends the swing. A strong attack goes on.
    if (result === 'blocked' && this.attack !== 'strong' && target.state !== 'guardBreak') {
      const [from, to] = this.cutTimes;
      const contact = from + ((to - from) * (touched + 1)) / this.cut.length;
      this.bounce(contact);
    }
    return result;
  }

  /** Takes a hit from a weapon or a projectile. */
  receive(attacker: Fighter, damage: number, poise: number, critical = 1, at = this.hurtbox.lines[1].start): HitResult {
    if (this.untouchable) return 'missed';
    this.contact.copy(at);
    const inFront = this.angleTo(attacker) < Math.PI / 2;

    if (inFront && this.parrying) {
      this.deflected = true;
      return 'parried';
    }

    if (inFront && this.blocking) {
      this.useStamina(damage * COMBAT.blockCost * (this.twoHanded ? TWO_HANDED.blockCost : 1));
      this.heavyBlow = poise >= COMBAT.heavyBlow;
      if (this.stamina <= 0) this.enter('guardBreak');
      else {
        this.enter('guardHit');
        this.blocking = true; // still behind it for whatever else lands in this step
      }
      return 'blocked';
    }

    const exposed = this.open || this.backstabbedBy(attacker);
    this.sinceHit = 0;
    this.health -= exposed ? damage * COMBAT.criticalDamage * critical : damage;
    this.poiseDamage += poise;
    this.hurtFrom = this.sideOf(attacker);
    this.blow.subVectors(this.character.position, attacker.character.position).setY(0).setLength(poise);
    this.heavyBlow = exposed || poise >= COMBAT.heavyBlow;
    if (this.health <= 0) {
      this.die();
    } else if (exposed || this.poiseDamage > this.stats.poise) {
      this.poiseDamage = 0;
      if (!exposed && this.committed) this.owed ??= { hurtFrom: this.hurtFrom, heavyBlow: this.heavyBlow };
      else this.enter('stagger');
    }
    return exposed ? 'critical' : 'hit';
  }

  /** Cannot defend: parried or out of stamina behind the shield. */
  private get open(): boolean {
    return this.state === 'parried' || this.state === 'guardBreak';
  }

  /** The reward for a parry never misses: an open enemy right in front is hit even if the blade passes by. */
  private finishes(target: Fighter): boolean {
    const distance = target.character.position.distanceTo(this.character.position);
    return this.cut.length > 0 && target.open && distance < COMBAT.finishRange && this.angleTo(target) < COMBAT.finishAngle;
  }

  private backstabbedBy(attacker: Fighter): boolean {
    const distance = attacker.character.position.distanceTo(this.character.position);
    return this.state === 'free' && distance < COMBAT.backstabRange && this.angleTo(attacker) > Math.PI - COMBAT.backstabAngle;
  }

  private get untouchable(): boolean {
    return this.apart || this.inSafeFrames || (this.kind === 'player' && CHEATS.invincible);
  }

  /** In a paired blow, getting up from one, or resting: nobody else can hurt it or push it. */
  get apart(): boolean {
    return ['execute', 'executed', 'rise', 'sitDown', 'sit', 'standUp'].includes(this.state);
  }

  /**
   * A light attack on somebody who cannot answer it is a paired blow instead of a swing: from close behind, or on one
   * that is parried or has its guard broken. Only if both have the floor for it.
   */
  private execute(intent: Intent): boolean {
    if (!this.stats.executes || this.sprinting || this.state === 'roll') return false;
    const { position } = this.character;
    for (const victim of intent.prey ?? []) {
      if (victim.character.size !== this.character.size) continue; // shortcut: the clips of a pair fit only equals, make a pair of clips when a giant should have one
      if (!victim.alive || victim.untouchable || victim.state === 'roll' || victim.state === 'backstep') continue;
      const to = victim.character.position.clone().sub(position);
      if (Math.abs(to.y) > CHARACTER.stepHeight) continue;
      const behind = victim.angleTo(this) > Math.PI - COMBAT.backstabAngle;
      if (!victim.open && !behind) continue;
      // An open one is taken from wherever its blow could be parried.
      if (this.angleTo(victim) > (victim.open ? Math.PI / 2 : COMBAT.finishAngle)) continue;
      const distance = to.setY(0).length();
      if (distance > (victim.open ? COMBAT.riposteRange : COMBAT.backstabRange)) continue;

      const axis = to.normalize();
      const pair = WEAPONS[this.weapon].moves[behind ? 'back' : 'front'];
      const there = victim.character.position;
      const spot = there.clone().addScaledVector(axis, -pair.gap);
      if (!isWalkable(this.physics, distance > pair.gap ? position : spot, there.clone().addScaledVector(axis, pair.room))) continue;

      this.enter('execute');
      this.attack = 'light1';
      const { damage, stamina } = this.timing;
      this.useStamina(stamina);
      this.join(pair, axis, spot.sub(position));
      victim.enter('executed'); // whatever it was doing is lost, a swing about to cut too
      victim.join(pair, behind ? axis : axis.clone().negate(), NOWHERE);
      victim.wound = damage * this.stats.damage * COMBAT.criticalDamage * WEAPONS[this.weapon].critical;
      victim.hurtFrom = behind ? 'b' : 'f';
      victim.blow.copy(axis).setLength(COMBAT.letGoPush);
      return true;
    }
    return false;
  }

  private join(pair: Pair, face: Vector3, slide: Vector3): void {
    this.paired = pair;
    this.queued = undefined;
    this.cut = [];
    this.poiseDamage = 0;
    this.settleTo(face, slide, MathUtils.clamp(slide.length() / COMBAT.pairSpeed, COMBAT.pairSlide, pairTimes(pair.strike).stab));
  }

  /** Over the next `seconds` the body turns to `face` and moves by `slide`, on top of what the clip does. */
  private settleTo(face: Vector3, slide: Vector3, seconds: number): void {
    this.settle = { face: face.clone().normalize(), slide: slide.clone(), seconds, turn: this.character.forward.angleTo(face) / seconds };
  }

  /** Turns to the fire and sits down by it, a step back first if that would be in it. */
  sit(fire: Vector3): void {
    const { position } = this.character;
    const to = fire.clone().sub(position).setY(0);
    const back = to.clone().setLength(-Math.max(RULES.sitDistance - to.length(), 0));
    this.enter('sitDown');
    this.settleTo(to, isWalkable(this.physics, position, position.clone().add(back)) ? back : NOWHERE, RULES.sitTurn);
  }

  standUp(): void {
    if (this.state === 'sitDown' && this.time < BARELY_SAT) this.enter('free');
    else if (this.state === 'sitDown' || this.state === 'sit') this.enter('standUp');
  }

  /** The part of a dodge when nothing can hit. */
  get inSafeFrames(): boolean {
    const dodge = this.state === 'roll' ? ROLL : this.state === 'backstep' ? BACKSTEP : undefined;
    return dodge !== undefined && this.time >= dodge.safeFrom && this.time <= dodge.safeTo;
  }

  /** The part of a parry when it works. */
  get parrying(): boolean {
    if (this.state !== 'parry') return false;
    const { from, to } = parry(grip(this.weapon, this.twoHanded).parry);
    return this.time >= from && this.time <= to;
  }

  /** The side of this fighter the other one stands on. */
  private sideOf(other: Fighter): Side {
    const to = other.character.position.clone().sub(this.character.position);
    const { forward } = this.character;
    const angle = Math.atan2(to.x * forward.z - to.z * forward.x, to.x * forward.x + to.z * forward.z); // to the left is above zero
    if (Math.abs(angle) <= Math.PI / 4) return 'f';
    if (Math.abs(angle) >= (3 * Math.PI) / 4) return 'b';
    return angle > 0 ? 'l' : 'r';
  }

  /** The way to where the other one is going to be, `seconds` ahead: only their movement across the line, so one who charges in is not aimed past. */
  private lead(other: Fighter, seconds: number): Vector3 {
    const to = other.character.position.clone().sub(this.character.position).setY(0);
    const moving = other.character.heading;
    return to.addScaledVector(moving.addScaledVector(to, -moving.dot(to) / to.lengthSq()), seconds);
  }

  private angleTo(other: Fighter): number {
    const to = other.character.position.clone().sub(this.character.position).setY(0);
    return to.lengthSq() > 0 ? this.character.forward.angleTo(to) : 0;
  }

  private enter(state: StateName): void {
    if (!this.alive && this.health <= 0) return; // whatever still lands in the step of a death; `reset` heals first
    if (this.state === 'roll') this.sinceRoll = 0;
    this.state = state;
    this.time = 0;
    this.charge = this.drag = 0;
    this.chained = false;
    this.blocking = false;
    this.tail = undefined;
    this.movingOut = false;
    this.lostAim = false;
    this.entry = 0;
    this.alreadyHit.clear();
    this.trace = [];
    this.clashed = this.deflected = false;
    this.owed = undefined;
    this.settle = undefined;
    this.letGo = false;
  }

  /** How long the current state lasts. */
  get duration(): number {
    switch (this.state) {
      case 'free':
      case 'dead':
      case 'sit':
        return Infinity;
      case 'execute':
        return pairTimes(this.paired!.strike).duration;
      case 'roll':
        return ROLL.duration;
      case 'backstep':
        return BACKSTEP.duration;
      case 'parry':
        return parry(grip(this.weapon, this.twoHanded).parry).duration;
      case 'guardHit':
      case 'bounce':
      case 'executed':
      case 'rise':
      case 'sitDown':
      case 'standUp':
        return react(partOf(this).clip);
      case 'tonic':
        return TONIC.duration;
      case 'throw':
        return THROW.duration;
      case 'attack': {
        const { windup, active, recovery } = this.timing;
        return windup + active + recovery;
      }
      default:
        return COMBAT[this.state];
    }
  }

  private advance(dt: number, intent: Intent): void {
    const before = this.time;
    this.gather(dt, intent);
    this.time += dt * (1 - this.drag);
    // A step after the blade has finished, so its last piece has had its chance to hit.
    if (this.owed && before >= this.timing.windup + this.timing.active) this.reel();

    if (this.state === 'tonic' && before < TONIC.at && this.time >= TONIC.at) {
      this.supplies.tonic--;
      this.sinceTonic = 0;
      this.health = Math.min(this.health + TONIC.heal, this.stats.health);
    }
    if (this.state === 'throw' && before < THROW.at && this.time >= THROW.at) {
      this.supplies.shard--;
      this.threw = true;
    }
    // Out of the follow-through a held stick walks, unless the next blow is already asked for.
    if (this.state === 'attack' && !this.owed && !this.queued && intent.move.lengthSq() > 0) {
      const { windup, active, move } = this.timing;
      if (this.time >= windup + active + move) this.enter('free');
    }
    if (this.state === 'executed') this.suffer(before);
    if (this.state === 'standUp' && this.time >= moveMark('stand_up') && intent.move.lengthSq() > 0) this.enter('free');
    if (this.time >= this.duration) {
      const tail = this.rest(before);
      this.enter(this.state === 'executed' ? 'rise' : this.state === 'sitDown' ? 'sit' : 'free');
      this.tail = tail;
    }
  }

  /** The struck side of a paired blow: the blade goes in, and whoever it killed goes limp when it is let go. */
  private suffer(before: number): void {
    const { stab, release } = pairTimes(this.paired!.strike);
    if (before < stab && this.time >= stab) {
      this.health -= this.wound;
      this.sinceHit = 0;
      this.heavyBlow = this.stabbed = true;
      this.contact.copy(this.hurtbox.lines[1].start);
    }
    if (before < release && this.time >= release && this.health <= 0) {
      this.die();
      this.letGo = true;
    }
  }

  /** Held, a strong attack is heavy to lift: the first part of the swing slows down and speeds up again, never still, the rest goes as ever. */
  private gather(dt: number, intent: Intent): void {
    const { chargePart, chargeSlowest } = COMBAT;
    const part = this.timing.windup * chargePart;
    if (this.state === 'attack' && this.attack === 'strong' && intent.charge && this.time < part) {
      this.drag = (1 - chargeSlowest) * Math.sin((Math.PI * this.time) / part) ** 2;
      const full = part * (1 / Math.sqrt(chargeSlowest) - 1); // seconds this curve adds to the whole part
      this.charge = Math.min(this.charge + (dt * this.drag) / full, 1);
    } else this.drag = MathUtils.damp(this.drag, 0, 25, dt); // let go: back to speed without a jerk
  }

  /** What is left of the clip of a move, from where it stands `time` seconds into the state. */
  private rest(time: number): Tail | undefined {
    if (!['attack', 'bounce', 'stagger', 'roll', 'backstep', 'execute'].includes(this.state)) return undefined;
    const { clip, at } = moveClip(this, time);
    const rate = (moveClip(this, this.duration).at - moveClip(this, this.duration - 1 / 60).at) * 60;
    return { clip, at, rate, end: clipEnd(clip), weapon: this.weapon, twoHanded: this.twoHanded };
  }

  private canAct(action: Action): boolean {
    if (!this.character.grounded) return false;
    // A blow comes out of the end of a roll, from the moment the body is up and going.
    if (this.state === 'roll') return this.time >= ROLL.moveFrom && (action === 'light' || action === 'strong');
    // A parry that worked goes straight over into the blow it was for.
    if (this.state === 'parry' && this.deflected && action === 'light') return !this.parrying;
    if (this.state !== 'attack') return this.state === 'free';
    if (this.owed) return false;
    const { windup, active, cancel } = this.timing;
    return this.time >= windup + active + cancel;
  }

  /** Any stamina above zero is enough: the last action may overspend. */
  private start(action: Action, intent: Intent): boolean {
    if (action === 'use' && this.supplies[this.activeItem] === 0) return false;
    if (action === 'use' && this.activeItem === 'tonic') {
      this.enter('tonic');
      return true;
    }
    if (this.stamina <= 0) return false;

    if (action === 'dodge') {
      const rolling = intent.move.lengthSq() > 0;
      if (rolling) this.direction.copy(intent.move).normalize();
      else this.direction.copy(this.character.forward).negate();
      this.enter(rolling ? 'roll' : 'backstep');
      if (rolling) this.entry = this.character.speed;
      this.useStamina(rolling ? ROLL.stamina : BACKSTEP.stamina);
    } else if (action === 'use') {
      this.enter('throw');
      this.useStamina(THROW.stamina);
    } else if (action === 'parry') {
      this.enter('parry');
      this.useStamina(PARRY.stamina);
    } else if (action !== 'light' || !this.execute(intent)) {
      const light = this.chooseLight();
      const from = this.state;
      this.enter('attack');
      this.attack = action === 'strong' ? 'strong' : light;
      // Only the player's: whoever has to be read and dodged keeps the whole windup.
      this.chained = this.kind === 'player' && (from === 'attack' || from === 'roll' || this.attack === 'rolling');
      if (this.attack === 'rolling') this.entry = this.character.speed;
      this.useStamina(this.timing.stamina);
    }
    return true;
  }

  private chooseLight(): AttackName {
    if (this.state === 'attack') {
      const { next } = ATTACKS[this.attack];
      return next === 'light3' && grip(this.weapon, this.twoHanded).light.length < 3 ? 'light1' : next;
    }
    if (this.state === 'roll') return 'rolling';
    if (this.sprinting) return 'running';
    return this.sinceRoll < COMBAT.rollFollowUp ? 'rolling' : 'light1';
  }

  private useStamina(amount: number): void {
    this.stamina -= amount;
    this.sinceStaminaUse = 0;
  }

  private updateSprint(dt: number, intent: Intent): void {
    if (!intent.sprint) this.exhausted = false;
    this.sprinting = this.state === 'free' && !!intent.sprint && !this.exhausted && intent.move.lengthSq() > 0;
    if (this.sprinting) {
      this.useStamina(STAMINA.sprintCost * dt);
      this.exhausted = this.stamina <= 0;
    }
  }

  private regenerate(dt: number): void {
    this.sinceStaminaUse += dt;
    if (this.sinceStaminaUse < STAMINA.regenDelay || !this.alive) return;
    const rate = STAMINA.regen * (this.blocking ? STAMINA.blockRegen : 1);
    this.stamina = Math.min(this.stamina + rate * dt, this.stats.stamina);
  }

  /** The velocity that takes the body where the root of a clip went in one step. */
  private carried(was: [number, number], is: [number, number], dt: number): Vector3 {
    const { forward, size } = this.character;
    const [x, z] = [((is[0] - was[0]) / dt) * size, ((is[1] - was[1]) / dt) * size];
    return new Vector3(forward.z * x + forward.x * z, 0, forward.z * z - forward.x * x);
  }

  private move(dt: number, intent: Intent, since: number): void {
    const { moveSpeed, sprintSpeed, pivot } = this.stats;
    const { character, state } = this;

    if (state === 'free' || state === 'tonic') {
      let speed = this.sprinting ? sprintSpeed : moveSpeed;
      if (this.blocking) speed *= COMBAT.blockSpeed;
      if (state === 'tonic') speed *= TONIC.speed;
      const { tail } = this;
      if (!tail) {
        const velocity = intent.move.clone().multiplyScalar(speed);
        character.step(dt, velocity, { face: this.sprinting ? undefined : intent.face, turnSpeed: pivot });
        return;
      }
      const was = rootAt(tail.clip, tail.at);
      tail.at = Math.min(tail.at + tail.rate * dt, tail.end);
      if (tail.at >= tail.end) this.tail = undefined;
      character.step(dt, this.carried(was, rootAt(tail.clip, tail.at), dt), { face: intent.face ?? NOWHERE, turnSpeed: pivot, snap: true });
      return;
    }

    if (this.letGo) return character.step(dt, NOWHERE, { face: NOWHERE });

    // Every other state is a move with a clip: the body goes where the root of the clip goes, at the moment that plays.
    const { clip, from, to, at } = moveClip(this, this.time);
    let velocity = this.carried(rootAt(clip, moveClip(this, since).at), rootAt(clip, at), dt);
    let face = NOWHERE;
    let turnRate: number | undefined;
    let turnSpeed: number | undefined;
    let snap = true;

    if (state === 'roll' || state === 'backstep') {
      // A dodge goes in any direction and as far as the panel says: the clip only gives how that is spread over time.
      const dodge = state === 'roll' ? ROLL : BACKSTEP;
      const [start, end] = [rootAt(clip, from), rootAt(clip, to)];
      const whole = [end[0] - start[0], end[1] - start[1]];
      const [was, is] = [rootAt(clip, moveClip(this, since).at), rootAt(clip, at)];
      const part = ((is[0] - was[0]) * whole[0] + (is[1] - was[1]) * whole[1]) / dt / (whole[0] ** 2 + whole[1] ** 2);
      if (state === 'roll') face = this.direction;
      turnRate = 30;

      const stick = intent.move.length();
      const pace = stick * (intent.sprint && !this.exhausted ? sprintSpeed : moveSpeed);
      // Under the dodge lies the speed it was started with, which goes over into what the stick asks for. The faster of
      // the two leads and the slower hardly counts: it speeds up out of the run and comes back to it, without a dip.
      const under = MathUtils.lerp(this.entry, state === 'roll' ? pace : 0, MathUtils.smoothstep(this.time, 0, dodge.duration));
      const speed = faster(part * dodge.distance, under);
      velocity = this.direction.clone().multiplyScalar(speed);

      this.movingOut = stick > 0 && this.time >= dodge.moveFrom;
      if (this.movingOut) {
        velocity = intent.move.clone().normalize().multiplyScalar(state === 'roll' ? speed : pace);
        face = intent.face ?? velocity;
        turnRate = undefined;
        snap = false;
      }
    } else if (this.settle) {
      const { slide, seconds, turn } = this.settle;
      velocity.addScaledVector(slide, (Math.min(this.time, seconds) - Math.min(since, seconds)) / seconds / dt);
      face = this.settle.face;
      turnSpeed = turn;
    } else if (state === 'throw') {
      if (!this.threw && this.time <= THROW.at) face = intent.face ?? intent.move;
    } else if (this.attackPhase === 'windup') {
      const { turn, commit = 0, lead = 0 } = this.stats;
      const { windup } = this.timing;
      if (turn === undefined) {
        if (this.time < windup * COMBAT.aimPart) {
          face = intent.face ?? intent.move;
          turnRate = COMBAT.attackTurnRate;
        }
      } else {
        // An enemy follows until just before the blade comes, only as fast as somebody with that weight turns.
        // A dodge is not followed, so it gets away however early it was.
        const { aimAt } = intent;
        this.lostAim ||= aimAt?.state === 'roll' || aimAt?.state === 'backstep';
        if (!this.lostAim && windup - this.time > commit) {
          face = aimAt ? this.lead(aimAt, lead) : (intent.face ?? NOWHERE);
          turnSpeed = turn / WEAPONS[this.weapon].time;
        }
      }
    }
    // A blow out of a roll does not stop dead: the run of the roll dies away in its windup, under the step of the blow.
    if (state === 'attack' && this.entry > 0) {
      const ahead = Math.max(velocity.dot(character.forward), 0);
      const under = this.entry * (1 - MathUtils.smoothstep(this.time, 0, COMBAT.rollMomentum));
      velocity.addScaledVector(character.forward, faster(ahead, under) - ahead);
    }
    character.step(dt, velocity, { face, turnRate, turnSpeed, snap });
  }
}
