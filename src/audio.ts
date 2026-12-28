import { DefaultLoadingManager, MathUtils, Vector3, type Camera, type Object3D } from 'three';
import { footwork } from './characters/moves.ts';
import type { Fighter, HitResult, StateName } from './combat/fighter.ts';
import { FALL } from './config.ts';
import type { Game } from './game.ts';
import type { WeaponId } from './items.ts';

/** Master volume and which take of a parry sounds (1-4), edited live by the debug panel. */
export const AUDIO = { volume: 0.8, parry: 1 };

export type SoundEvent =
  | { kind: 'hit'; result: Exclude<HitResult, 'missed'>; at: Vector3; weapon?: WeaponId; broken?: boolean }
  | { kind: 'clash'; at: Vector3; heavy: boolean }
  | { kind: 'throw' | 'pickup' | 'beacon' | 'motes' | 'door'; at: Vector3 };

type SoundDef = { gain: number; pitch: number; files: readonly string[]; ref?: number };
type PlayTweak = { gain?: number; pitch?: number; duration?: number; delay?: number; take?: number };
type AmbientId = keyof typeof AMBIENT;
type SoundId = keyof typeof SOUNDS;

const BASE = `${import.meta.env?.BASE_URL ?? '/'}assets/audio/`;
const MAX_DISTANCE = 36; // beyond this, quiet world sounds are skipped
const LOOP_TRIM = 0.04; // trims LAME MP3 priming/padding so crossfaded loops wrap cleanly

// Average peak time (seconds from start) of the swing recordings, used to align the peak with the start of the active phase.
const SWING_PEAK = { sword: 0.072, hammer: 0.175 } as const;

// Footstep bone detection (heights relative to the character's origin at the feet, metres).
const FOOT_LIFT = 0.05; // foot must rise this high before a landing counts
const FOOT_LAND = 0.018; // landing triggers as a lifted foot drops onto the floor
const FOOT_LAND_VY = -0.04; // slow backward walks settle onto FOOT_LAND more gently than -0.1
const FOOT_MIN_SWING = 0.04; // forward bone travel (m) along the walk direction for slow idle-blended walks that stay below FOOT_LIFT
const FOOT_SWING_MAX_SPEED = 1.6; // above walk speed every stride clears FOOT_LIFT
const FOOT_MIN_GAP = 0.22; // minimum seconds between two steps of the same foot
const ROLL_CONTACT_Y = 0.30; // torso height (spine_03 / pelvis) where the back meets the floor in a roll
const KILL_COLLAPSE_DELAY = 0.55; // delays the body fall so the kill signature cuts cleanly ahead of the ragdoll (0.3-1 s)

const takes = (prefix: string, nums: readonly number[]): string[] => nums.map((n) => `sfx/${prefix}-${n}.mp3`);

/** Every sound effect and its takes (normalized to uniform active RMS). Delete a number here to cut a take. */
export const SOUNDS = {
  stepWalk: { gain: 0.18, pitch: 0.07, files: takes('step-stone-walk', [1, 2, 3, 5, 6]) },
  stepRun: { gain: 0.24, pitch: 0.07, files: takes('step-stone-run', [2, 3, 6]) },
  landLight: { gain: 0.32, pitch: 0.07, files: takes('land-light', [1, 2, 3, 4]) },
  landHeavy: { gain: 0.72, pitch: 0.05, files: takes('land-heavy', [1, 2, 3, 4]), ref: 7 },
  roll: { gain: 0.44, pitch: 0.06, files: takes('roll-thump', [1, 2, 3, 4]) },
  weaponSwap: { gain: 0.30, pitch: 0.05, files: takes('weapon-swap', [1, 2, 3, 4]) },
  tonic: { gain: 0.42, pitch: 0.05, files: takes('tonic-drink', [1, 2, 3, 4]) },
  shardThrow: { gain: 0.44, pitch: 0.07, files: takes('shard-throw', [1, 2, 3, 4]) },
  swingSword: { gain: 0.62, pitch: 0.05, files: takes('swing-sword', [1, 2, 3]), ref: 6 },
  swingHammer: { gain: 0.72, pitch: 0.05, files: takes('swing-hammer', [1, 2, 3]), ref: 6 },
  hitSlash: {
    gain: 1.00,
    pitch: 0.06,
    files: [...takes('hit-slash', [1, 2, 3, 4]), 'sfx/hit-flesh-1.mp3', ...takes('hit-guardian', [1, 2, 3, 4])],
    ref: 6,
  },
  hitBlunt: { gain: 1.08, pitch: 0.05, files: takes('hit-blunt', [1, 2, 3]), ref: 7 },
  hitCritical: { gain: 1.15, pitch: 0.04, files: takes('hit-critical', [1, 2, 3, 4]), ref: 8 },
  blockShield: { gain: 1.00, pitch: 0.06, files: takes('block-shield', [1, 2, 3, 4]), ref: 6 },
  guardBreak: { gain: 1.10, pitch: 0.05, files: takes('guard-break', [1, 2, 3, 4]), ref: 7 },
  parryDeflect: { gain: 1.15, pitch: 0.05, files: takes('parry-deflect', [1, 2, 3, 4]), ref: 8 },
  // One sound for one meaning: now strike back. So a single take, hardly ever in another pitch.
  parry: { gain: 1.10, pitch: 0.015, files: takes('parry', [1, 2, 3, 4]), ref: 12 },
  clash: { gain: 1.15, pitch: 0.04, files: takes('clash', [1, 2, 3, 4]), ref: 8 },
  staggerGrunt: { gain: 0.44, pitch: 0.07, files: takes('stagger-grunt', [1, 2, 3, 4]) },
  deathCollapse: { gain: 0.68, pitch: 0.06, files: takes('death-collapse', [1, 2, 3, 4]), ref: 7 },
  kill: { gain: 1.28, pitch: 0.02, files: takes('kill', [6]), ref: 14 },
  beaconRest: { gain: 0.56, pitch: 0.03, files: takes('beacon-rest', [1, 2, 3, 4]), ref: 10 },
  doorOpen: { gain: 0.74, pitch: 0.04, files: takes('door-stone-open', [1, 2, 3, 4]), ref: 12 },
  pickup: { gain: 0.48, pitch: 0.05, files: takes('pickup-chime', [1, 2, 3, 4]) },
  motes: { gain: 0.58, pitch: 0.04, files: takes('motes-recover', [1, 2, 3, 4]), ref: 8 },
} satisfies Record<string, SoundDef>;

/** Non-positional ambience layers (unchanged per owner feedback). Delete a filename here to cut a take. */
const AMBIENT = {
  wind: { gain: 0.14, files: ['ambient/foundry-wind-1-loop.mp3', 'ambient/foundry-wind-2-loop.mp3'] },
  drone: { gain: 0.08, files: ['ambient/foundry-dark-drone-1-loop.mp3', 'ambient/foundry-dark-drone-2-loop.mp3'] },
  undercroft: { gain: 0.18, files: ['ambient/foundry-undercroft-1-loop.mp3', 'ambient/foundry-undercroft-2-loop.mp3'] },
} satisfies Record<string, { gain: number; files: readonly string[] }>;

/** The fire at every beacon: one looping source each, heard within FIRE.refDistance, gone at FIRE.maxDistance. Change FIRE_TAKE (1-5) to switch the take. */
const FIRE_TAKE = 1;
const FIRE = { gain: 0.3, refDistance: 4, maxDistance: 18, file: `ambient/fire-${FIRE_TAKE}-loop.mp3` };

type FootTracker = {
  bone: Object3D;
  lifted: boolean;
  swing: number; // metres moved forward along the walk direction during the current swing
  sinceStep: number;
  peakSpeed: number;
  prev: Vector3;
};

type Tracker = {
  feet?: [FootTracker, FootTracker]; // posed ball_l / ball_r bones when real models are loaded
  torso?: Object3D; // spine_03 or pelvis for roll ground-contact detection
  steps: number; // fallback counter when using box Mannequin without bones
  stepMark: number;
  state: StateName;
  time: number;
  swung: boolean;
  rolled: boolean;
  weapon: WeaponId;
  onGround: boolean;
  airPeakY: number;
  pos: Vector3;
};

type AmbientLayer = { gain: GainNode; started: boolean };

const forward = new Vector3();
const up = new Vector3();
const soundPos = new Vector3();
const bonePos = new Vector3();

/** Web Audio mixer: spatial SFX driven by fighter state and events, plus non-positional ambience. */
export class GameAudio {
  private ctx?: AudioContext;
  private master?: GainNode;
  private buffers = new Map<string, AudioBuffer | null>();
  private loading = new Set<string>();
  private lastTake = new Map<string, number>();
  private lastHit?: { gain: GainNode; at: number };
  private trackers = new WeakMap<Fighter, Tracker>();
  private ambient = new Map<AmbientId, AmbientLayer>();
  private started = false;
  private fireStarted = false;
  private listenerPos = new Vector3();

  constructor() {
    if (typeof window === 'undefined' || typeof AudioContext === 'undefined') return;
    // While the game loads, or all of this would stop it at the first press of a button. Nothing is heard before that press.
    this.ctx = new AudioContext();
    void this.ctx.suspend();
    this.master = this.ctx.createGain();
    this.master.gain.value = AUDIO.volume;
    this.master.connect(this.ctx.destination);
    for (const id of Object.keys(AMBIENT) as AmbientId[]) {
      const gain = this.ctx.createGain();
      gain.gain.value = 0;
      gain.connect(this.master);
      this.ambient.set(id, { gain, started: false });
    }
    this.preload();
  }

  /** Lets the sound out. The browser allows it only after a press, and tries again at every next one. */
  start(): void {
    this.started = true;
    for (const press of ['pointerdown', 'keydown', 'touchstart']) window.addEventListener(press, () => this.unlock());
    this.unlock();
  }

  private unlock(): void {
    if (this.ctx?.state === 'suspended') void this.ctx.resume().catch(() => {});
  }

  private preload(): void {
    for (const def of Object.values(SOUNDS)) for (const file of def.files) void this.load(file);
    for (const id of Object.keys(AMBIENT) as AmbientId[]) {
      const file = pickOne(AMBIENT[id].files);
      if (file) void this.load(file).then(() => this.startAmbient(id, file));
    }
    void this.load(FIRE.file);
  }

  private async load(file: string): Promise<AudioBuffer | null> {
    if (this.buffers.has(file)) return this.buffers.get(file)!;
    if (!this.ctx || this.loading.has(file)) return null;
    this.loading.add(file);
    DefaultLoadingManager.itemStart(file); // the loading screen waits for sounds as for models
    try {
      const response = await fetch(BASE + file);
      if (!response.ok) throw new Error(response.statusText);
      const buffer = await this.ctx.decodeAudioData(await response.arrayBuffer());
      this.buffers.set(file, buffer);
      return buffer;
    } catch {
      DefaultLoadingManager.itemError(file);
      this.buffers.set(file, null);
      return null;
    } finally {
      this.loading.delete(file);
      DefaultLoadingManager.itemEnd(file);
    }
  }

  private startAmbient(id: AmbientId, file: string): void {
    const layer = this.ambient.get(id);
    const buffer = this.buffers.get(file);
    if (!this.ctx || !layer || layer.started || !buffer) return;
    const source = loopSource(this.ctx, buffer);
    source.connect(layer.gain);
    source.start();
    layer.started = true;
  }

  /** Starts the beacon fire once its take has loaded. A missing file leaves the beacons silent. */
  private startFires(game: Game): void {
    const buffer = this.buffers.get(FIRE.file);
    if (!this.ctx || !this.master || !buffer) return;
    this.fireStarted = true;
    for (const beacon of game.level.beacons) {
      const panner = this.ctx.createPanner();
      panner.panningModel = 'equalpower';
      panner.distanceModel = 'linear'; // reaches exactly zero at maxDistance, unlike 'inverse'
      panner.refDistance = FIRE.refDistance;
      panner.maxDistance = FIRE.maxDistance;
      panner.rolloffFactor = 1;
      const [x, y, z] = beacon.position;
      panner.positionX.value = x;
      panner.positionY.value = y + 1;
      panner.positionZ.value = z;
      const gain = this.ctx.createGain();
      gain.gain.value = FIRE.gain;
      const source = loopSource(this.ctx, buffer);
      source.connect(gain);
      gain.connect(panner);
      panner.connect(this.master);
      source.start();
    }
  }

  /** Receives combat and world events from Game. */
  handle(event: SoundEvent): void {
    if (event.kind === 'hit') {
      // A shard has no weapon, and nobody to answer: it does not get the sound of a chance to strike back.
      if (event.result === 'parried') event.weapon ? this.play('parry', event.at, { take: AUDIO.parry }) : this.play('parryDeflect', event.at);
      else if (event.result === 'blocked') {
        if (!event.broken) this.play('blockShield', event.at);
      } else if (event.result === 'critical') this.play('hitCritical', event.at);
      else this.play(event.weapon === 'maul' ? 'hitBlunt' : 'hitSlash', event.at);
    } else if (event.kind === 'clash') {
      this.play('clash', event.at, { gain: event.heavy ? 1.2 : 1, pitch: event.heavy ? 0.86 : 1 });
    } else if (event.kind === 'throw') {
      this.play('shardThrow', event.at);
    } else if (event.kind === 'pickup') {
      this.play('pickup', event.at);
    } else if (event.kind === 'beacon') {
      this.play('beaconRest', event.at);
    } else if (event.kind === 'motes') {
      this.play('motes', event.at);
    } else if (event.kind === 'door') {
      this.play('doorOpen', event.at);
    }
  }

  /** Call once per frame from render. Reads fighter state, posed bones, and camera without touching game rules. */
  update(game: Game, camera: Camera, frameTime: number): void {
    const dt = Math.min(frameTime, 0.1);
    this.checkGamepadWake();
    this.updateListener(camera);
    this.updateMix(game.player.character.position.y);
    if (!this.fireStarted) this.startFires(game);
    for (const fighter of game.fighters) this.trackFighter(fighter, dt);
  }

  private checkGamepadWake(): void {
    if (!this.started || this.ctx?.state === 'running' || typeof navigator === 'undefined' || !navigator.getGamepads) return;
    for (const pad of navigator.getGamepads()) {
      if (pad?.buttons.some((b) => b.pressed)) {
        this.unlock();
        return;
      }
    }
  }

  private updateListener(camera: Camera): void {
    camera.getWorldPosition(this.listenerPos);
    if (!this.ctx) return;
    camera.getWorldDirection(forward);
    up.set(0, 1, 0).applyQuaternion(camera.quaternion);
    const { listener, currentTime: now } = this.ctx;
    if (listener.positionX) {
      listener.positionX.setValueAtTime(this.listenerPos.x, now);
      listener.positionY.setValueAtTime(this.listenerPos.y, now);
      listener.positionZ.setValueAtTime(this.listenerPos.z, now);
      listener.forwardX.setValueAtTime(forward.x, now);
      listener.forwardY.setValueAtTime(forward.y, now);
      listener.forwardZ.setValueAtTime(forward.z, now);
      listener.upX.setValueAtTime(up.x, now);
      listener.upY.setValueAtTime(up.y, now);
      listener.upZ.setValueAtTime(up.z, now);
    }
  }

  private updateMix(playerY: number): void {
    if (!this.ctx || !this.master) return;
    const now = this.ctx.currentTime;
    this.master.gain.setTargetAtTime(MathUtils.clamp(AUDIO.volume, 0, 1), now, 0.03);

    // shortcut: undercroft is detected by player height (y < -1) rather than level zones, upgrade when a zone has underground rooms with different ambience
    const under = MathUtils.clamp((-playerY - 1) / 3.5, 0, 1);
    const outside = 1 - under;
    this.ambient.get('wind')?.gain.gain.setTargetAtTime(AMBIENT.wind.gain * outside, now, 0.8);
    this.ambient.get('drone')?.gain.gain.setTargetAtTime(AMBIENT.drone.gain * outside, now, 0.8);
    this.ambient.get('undercroft')?.gain.gain.setTargetAtTime(AMBIENT.undercroft.gain * under, now, 0.8);
  }

  private trackFighter(fighter: Fighter, dt: number): void {
    // Use the rendered interpolated position so sounds match the picture and stay centered on the player.
    const root = fighter.character.object;
    const pos = root.position;
    let t = this.trackers.get(fighter);
    if (!t) {
      const ballL = root.getObjectByName('ball_l');
      const ballR = root.getObjectByName('ball_r');
      const torso = root.getObjectByName('spine_03') ?? root.getObjectByName('pelvis') ?? undefined;
      const makeFoot = (bone: Object3D): FootTracker => ({
        bone,
        lifted: false,
        swing: 0,
        sinceStep: FOOT_MIN_GAP,
        peakSpeed: 0,
        prev: boneInCharacter(bone, root, new Vector3()),
      });
      this.trackers.set(fighter, {
        feet: ballL && ballR ? [makeFoot(ballL), makeFoot(ballR)] : undefined,
        torso,
        steps: 0,
        stepMark: 0,
        state: fighter.state,
        time: fighter.time,
        swung: fighter.attackPhase === 'active',
        rolled: fighter.state === 'roll',
        weapon: fighter.weapon,
        onGround: fighter.character.onGround,
        airPeakY: pos.y,
        pos: pos.clone(),
      });
      return;
    }

    const moved = Math.hypot(pos.x - t.pos.x, pos.z - t.pos.z);
    const teleported = moved > 3 || (t.state === 'dead' && fighter.state !== 'dead');

    // Footsteps: listen directly to the posed ball_l / ball_r bones; keep the counter only for box Mannequin.
    if (t.feet) {
      this.trackBoneFeet(fighter, t.feet, root, pos, dt, teleported);
    } else {
      this.trackFallbackSteps(fighter, t, pos, dt);
    }

    // Weapon swings: align the recording's peak with the start of the active phase using live fighter.timing.windup.
    if (fighter.state !== 'attack' || fighter.time < t.time) t.swung = false;
    if (fighter.state === 'attack' && !t.swung) {
      const spec = swingSpec(fighter);
      const lead = spec.peak / spec.pitch;
      if (fighter.time >= Math.max(0, fighter.timing.windup - lead)) {
        t.swung = true;
        this.play(spec.id, pos, { gain: spec.gain, pitch: spec.pitch, duration: spec.duration });
      }
    }

    // Roll body thump: trigger when the posed torso drops to the floor (adapts to clip changes without fixed timing).
    if (fighter.state !== 'roll' || fighter.time < t.time) t.rolled = false;
    if (fighter.state === 'roll' && !t.rolled && fighter.character.onGround) {
      if (t.torso) {
        if (boneInCharacter(t.torso, root, bonePos).y <= ROLL_CONTACT_Y) {
          t.rolled = true;
          this.play('roll', pos);
        }
      } else if (fighter.time >= fighter.duration * 0.45) {
        t.rolled = true;
        this.play('roll', pos);
      }
    }

    // State entry sounds.
    const entered = fighter.state !== t.state || (fighter.state !== 'free' && fighter.time < t.time);
    if (entered) {
      if (fighter.state === 'backstep' && !t.feet) this.play('stepRun', pos, { gain: 0.55, pitch: 0.94 });
      else if (fighter.state === 'tonic') this.play('tonic', pos);
      else if (fighter.state === 'stagger' || fighter.state === 'parried') this.play('staggerGrunt', pos);
      else if (fighter.state === 'guardBreak') this.play('guardBreak', pos);
      else if (fighter.state === 'dead' && t.state !== 'dead') {
        if (fighter.kind !== 'player' && fighter.stats.motes > 0) {
          this.duckLastHit();
          this.play('kill', pos);
          this.play('deathCollapse', pos, { delay: KILL_COLLAPSE_DELAY, gain: 0.42 / SOUNDS.deathCollapse.gain });
        } else {
          this.play('deathCollapse', pos);
        }
      }
    }

    if (fighter.weapon !== t.weapon) this.play('weaponSwap', pos);

    // Landings (ignore teleports and respawns).
    if (!fighter.character.onGround) {
      t.airPeakY = t.onGround || teleported ? pos.y : Math.max(t.airPeakY, pos.y);
    } else if (!t.onGround && !teleported) {
      const drop = t.airPeakY - pos.y;
      if (drop > FALL.safe) this.play('landHeavy', pos);
      else if (drop > 0.7) this.play('landLight', pos);
    }

    t.state = fighter.state;
    t.time = fighter.time;
    t.weapon = fighter.weapon;
    t.onGround = fighter.character.onGround;
    t.pos.copy(pos);
  }

  /** Plays a step when a lifted foot bone lands back near the ground, with hysteresis and per-foot cooldown. */
  private trackBoneFeet(fighter: Fighter, feet: [FootTracker, FootTracker], root: Object3D, pos: Vector3, dt: number, teleported: boolean): void {
    const canStep = fighter.character.onGround && fighter.alive && !teleported;
    const bodySpeed = fighter.character.speed;
    // Slow walks blended with idle slerp the foot underground and below FOOT_LIFT; follow its swing along the travel direction instead.
    const slowWalk = (fighter.state === 'free' || fighter.state === 'tonic') && bodySpeed >= 0.25 && bodySpeed < FOOT_SWING_MAX_SPEED;
    const inv = slowWalk ? 1 / bodySpeed : 0;
    const dirX = fighter.character.drift.left * inv;
    const dirZ = fighter.character.drift.ahead * inv;

    for (const foot of feet) {
      boneInCharacter(foot.bone, root, bonePos);
      foot.sinceStep += dt;
      const vy = dt > 0 ? (bonePos.y - foot.prev.y) / dt : 0;
      const footSpeed = dt > 0 ? bonePos.distanceTo(foot.prev) / dt : 0;

      if (!canStep) {
        foot.lifted = false;
        foot.swing = 0;
        foot.peakSpeed = 0;
        foot.prev.copy(bonePos);
        continue;
      }

      if (bonePos.y >= FOOT_LIFT) {
        foot.lifted = true;
        foot.swing = 0;
      }
      if (foot.lifted) {
        if (vy < 0) foot.peakSpeed = Math.max(foot.peakSpeed, footSpeed);
        if (bonePos.y <= FOOT_LAND && vy < FOOT_LAND_VY && foot.sinceStep >= FOOT_MIN_GAP) {
          foot.lifted = false;
          foot.sinceStep = 0;
          this.playFootstep(fighter, pos, foot.peakSpeed);
          foot.peakSpeed = 0;
        }
      } else if (slowWalk && foot.sinceStep >= FOOT_MIN_GAP) {
        const along = (bonePos.x - foot.prev.x) * dirX + (bonePos.z - foot.prev.z) * dirZ;
        if (along > 0) {
          foot.swing += along;
        } else {
          if (foot.swing >= FOOT_MIN_SWING) {
            foot.sinceStep = 0;
            this.playFootstep(fighter, pos, foot.peakSpeed);
            foot.peakSpeed = 0;
          }
          foot.swing = 0;
        }
      } else {
        foot.swing = 0;
      }
      foot.prev.copy(bonePos);
    }
  }

  private playFootstep(fighter: Fighter, pos: Vector3, footSpeed: number): void {
    if (fighter.state === 'free' || fighter.state === 'tonic') {
      const bodySpeed = fighter.character.speed;
      if (bodySpeed < 0.25) {
        // Settling foot at the edge of a stop/blend: only play quietly if the foot actually came down firmly.
        if (footSpeed > 0.7) this.play('stepWalk', pos, { gain: MathUtils.clamp(footSpeed / 3.5, 0.28, 0.55) });
      } else if (bodySpeed < 2.6) {
        this.play('stepWalk', pos, { gain: MathUtils.clamp(bodySpeed / 1.5, 0.35, 1) });
      } else if (bodySpeed < 5.0) {
        this.play('stepRun', pos);
      } else {
        this.play('stepRun', pos, { gain: 1.15, pitch: 1.06 });
      }
      return;
    }
    // Steps during attacks, backsteps, hits, and getting up from a roll: quieter, scaled by foot speed.
    if (footSpeed < 2.2) {
      this.play('stepWalk', pos, { gain: MathUtils.clamp(footSpeed / 3.2, 0.28, 0.65) });
    } else {
      this.play('stepRun', pos, { gain: MathUtils.clamp(footSpeed / 7.5, 0.38, 0.68), pitch: 0.96 });
    }
  }

  /** Fallback step counter used only when box Mannequins stand in without skeleton bones. */
  private trackFallbackSteps(fighter: Fighter, t: Tracker, pos: Vector3, dt: number): void {
    const { rate } = footwork(fighter);
    t.steps += rate * dt;
    const mark = Math.floor(t.steps * 2 + 0.5);
    if (mark <= t.stepMark) return;
    t.stepMark = mark;
    if ((fighter.state !== 'free' && fighter.state !== 'tonic') || !fighter.character.onGround) return;
    const speed = fighter.character.speed;
    if (speed < 2.6) this.play('stepWalk', pos, { gain: MathUtils.clamp(speed / 1.5, 0.5, 1) });
    else if (speed < 5.0) this.play('stepRun', pos);
    else this.play('stepRun', pos, { gain: 1.15, pitch: 1.06 });
  }

  private play(id: SoundId, at: Vector3, tweak: PlayTweak = {}): void {
    if (!this.ctx || !this.master || this.ctx.state !== 'running') return;
    if (at.distanceTo(this.listenerPos) > MAX_DISTANCE) return;
    const def: SoundDef = SOUNDS[id];
    const buffer = tweak.take ? this.buffers.get(def.files[tweak.take - 1]) : this.pickBuffer(id, def.files);
    if (!buffer) return;

    const when = this.ctx.currentTime + (tweak.delay ?? 0);
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    const rate = (tweak.pitch ?? 1) * (1 + (Math.random() * 2 - 1) * def.pitch);
    source.playbackRate.value = rate;

    const targetGain = def.gain * (tweak.gain ?? 1);
    const gain = this.ctx.createGain();
    gain.gain.value = targetGain;

    const panner = this.ctx.createPanner();
    panner.panningModel = 'equalpower';
    panner.distanceModel = 'inverse';
    panner.refDistance = def.ref ?? 5;
    panner.maxDistance = MAX_DISTANCE;
    panner.rolloffFactor = 1.2;
    soundPos.copy(at);
    panner.positionX.value = soundPos.x;
    panner.positionY.value = soundPos.y + 1;
    panner.positionZ.value = soundPos.z;

    source.connect(gain);
    gain.connect(panner);
    panner.connect(this.master);

    if (id === 'hitSlash' || id === 'hitBlunt' || id === 'hitCritical') {
      this.lastHit = { gain, at: this.ctx.currentTime };
    }

    if (tweak.duration) {
      const end = when + tweak.duration;
      const fade = Math.min(0.08, tweak.duration * 0.3);
      gain.gain.setValueAtTime(targetGain, Math.max(when + 0.015, end - fade));
      gain.gain.linearRampToValueAtTime(0, end);
      source.start(when);
      source.stop(end + 0.01);
    } else {
      source.start(when);
    }
  }

  private duckLastHit(): void {
    if (!this.ctx || !this.lastHit) return;
    const now = this.ctx.currentTime;
    if (now - this.lastHit.at > 0.05) return;
    this.lastHit.gain.gain.cancelScheduledValues(now);
    this.lastHit.gain.gain.setTargetAtTime(this.lastHit.gain.gain.value * 0.42, now, 0.004);
    this.lastHit = undefined;
  }

  private pickBuffer(id: SoundId, files: readonly string[]): AudioBuffer | null {
    const ready: number[] = [];
    for (let i = 0; i < files.length; i++) if (this.buffers.get(files[i])) ready.push(i);
    if (!ready.length) return null;
    const last = this.lastTake.get(id);
    const choices = ready.length > 1 ? ready.filter((i) => i !== last) : ready;
    const chosen = choices[Math.floor(Math.random() * choices.length)];
    this.lastTake.set(id, chosen);
    return this.buffers.get(files[chosen]) ?? null;
  }
}

/** Bone position in the character's own space (origin at feet, Y up), using the pose Body just wrote. */
function boneInCharacter(bone: Object3D, root: Object3D, out: Vector3): Vector3 {
  out.set(0, 0, 0);
  for (let node: Object3D | null = bone; node && node !== root; node = node.parent) {
    node.updateMatrix();
    out.applyMatrix4(node.matrix);
  }
  return out;
}

function swingSpec(fighter: Fighter): { id: 'swingSword' | 'swingHammer'; peak: number; pitch: number; gain: number; duration?: number } {
  const strong = fighter.attack === 'strong';
  const strongPitch = strong ? 0.88 : 1;
  const strongGain = strong ? 1.28 : 1;
  if (fighter.weapon === 'maul') {
    return { id: 'swingHammer', peak: SWING_PEAK.hammer, pitch: 1 * strongPitch, gain: 1 * strongGain };
  }
  if (fighter.weapon === 'glaive') {
    return { id: 'swingSword', peak: SWING_PEAK.sword, pitch: 0.85 * strongPitch, gain: 1.05 * strongGain };
  }
  if (fighter.weapon === 'thorn') {
    return { id: 'swingSword', peak: SWING_PEAK.sword, pitch: 1.2 * strongPitch, gain: 0.9 * strongGain, duration: strong ? 0.42 : 0.32 };
  }
  // sword and axe
  return { id: 'swingSword', peak: SWING_PEAK.sword, pitch: 1 * strongPitch, gain: 1 * strongGain };
}

/** A source that loops the buffer, trimmed by LOOP_TRIM at both ends (MP3 padding). */
function loopSource(ctx: AudioContext, buffer: AudioBuffer): AudioBufferSourceNode {
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;
  if (buffer.duration > LOOP_TRIM * 4) {
    source.loopStart = LOOP_TRIM;
    source.loopEnd = buffer.duration - LOOP_TRIM;
  }
  return source;
}

function pickOne<T>(list: readonly T[]): T | undefined {
  return list.length ? list[Math.floor(Math.random() * list.length)] : undefined;
}
