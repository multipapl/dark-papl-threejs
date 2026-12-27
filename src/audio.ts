import { MathUtils, Vector3, type Camera } from 'three';
import { footwork } from './characters/moves.ts';
import type { Fighter, HitResult, StateName } from './combat/fighter.ts';
import { FALL } from './config.ts';
import type { Game } from './game.ts';
import type { WeaponId } from './items.ts';

/** Master volume edited live by the debug panel. */
export const AUDIO = { volume: 0.8 };

export type SoundEvent =
  | { kind: 'hit'; result: Exclude<HitResult, 'missed'>; at: Vector3; weapon?: WeaponId; broken?: boolean }
  | { kind: 'throw' | 'pickup' | 'beacon' | 'motes' | 'door'; at: Vector3 };

type SoundDef = { gain: number; pitch: number; files: readonly string[]; ref?: number };
type AmbientId = keyof typeof AMBIENT;
type SoundId = keyof typeof SOUNDS;

const BASE = `${import.meta.env?.BASE_URL ?? '/'}assets/audio/`;
const MAX_DISTANCE = 36; // beyond this, quiet world sounds are skipped
const LOOP_TRIM = 0.04; // trims LAME MP3 priming/padding so crossfaded loops wrap cleanly

const takes = (prefix: string, nums: readonly number[]): string[] => nums.map((n) => `sfx/${prefix}-${n}.mp3`);

/** Every sound effect and its takes. Delete a number here to cut a take. */
const SOUNDS = {
  stepWalk: { gain: 0.22, pitch: 0.08, files: takes('step-stone-walk', [1, 2, 3, 4, 5, 6]) },
  stepRun: { gain: 0.34, pitch: 0.08, files: takes('step-stone-run', [1, 2, 3, 4, 5, 6]) },
  stepScuff: { gain: 0.34, pitch: 0.07, files: takes('step-stone-scuff', [1, 2, 3, 4]) },
  landLight: { gain: 0.42, pitch: 0.08, files: takes('land-light', [1, 2, 3, 4]) },
  landHeavy: { gain: 0.78, pitch: 0.06, files: takes('land-heavy', [1, 2, 3, 4]), ref: 7 },
  clothRustle: { gain: 0.24, pitch: 0.08, files: takes('cloth-rustle', [1, 2, 3, 4]) },
  roll: { gain: 0.46, pitch: 0.06, files: takes('roll-stone', [1, 2, 3, 4]) },
  armorShift: { gain: 0.24, pitch: 0.08, files: takes('armor-shift', [1, 2, 3, 4]) },
  weaponSwap: { gain: 0.38, pitch: 0.06, files: takes('weapon-swap', [1, 2, 3, 4]) },
  tonic: { gain: 0.50, pitch: 0.05, files: takes('tonic-drink', [1, 2, 3, 4]) },
  shardThrow: { gain: 0.50, pitch: 0.08, files: takes('shard-throw', [1, 2, 3, 4]) },
  swingDagger: { gain: 0.44, pitch: 0.08, files: takes('swing-dagger', [1, 2, 3, 4]) },
  swingLight: { gain: 0.52, pitch: 0.07, files: takes('swing-light', [1, 2, 3, 4]) },
  swingPolearm: { gain: 0.58, pitch: 0.06, files: takes('swing-polearm', [1, 2, 3, 4]) },
  swingHeavy: { gain: 0.72, pitch: 0.05, files: takes('swing-heavy', [1, 2, 3, 4]), ref: 6 },
  hitSlash: { gain: 0.78, pitch: 0.08, files: takes('hit-slash', [1, 2, 3, 4]), ref: 6 },
  hitBlunt: { gain: 0.85, pitch: 0.06, files: takes('hit-blunt', [1, 2, 3, 4]), ref: 7 },
  hitCritical: { gain: 0.95, pitch: 0.04, files: takes('hit-critical', [1, 2, 3, 4]), ref: 8 },
  blockShield: { gain: 0.80, pitch: 0.07, files: takes('block-shield', [1, 2, 3, 4]), ref: 6 },
  guardBreak: { gain: 0.90, pitch: 0.05, files: takes('guard-break', [1, 2, 3, 4]), ref: 7 },
  parryDeflect: { gain: 0.92, pitch: 0.05, files: takes('parry-deflect', [1, 2, 3, 4]), ref: 8 },
  staggerGrunt: { gain: 0.52, pitch: 0.08, files: takes('stagger-grunt', [1, 2, 3, 4]) },
  deathCollapse: { gain: 0.74, pitch: 0.06, files: takes('death-collapse', [1, 2, 3, 4]), ref: 7 },
  beaconRest: { gain: 0.62, pitch: 0.03, files: takes('beacon-rest', [1, 2, 3, 4]), ref: 10 },
  doorOpen: { gain: 0.80, pitch: 0.04, files: takes('door-stone-open', [1, 2, 3, 4]), ref: 12 },
  pickup: { gain: 0.54, pitch: 0.05, files: takes('pickup-chime', [1, 2, 3, 4]) },
  motes: { gain: 0.64, pitch: 0.04, files: takes('motes-recover', [1, 2, 3, 4]), ref: 8 },
} satisfies Record<string, SoundDef>;

/** Non-positional ambience layers. Delete a filename here to cut a take. */
const AMBIENT = {
  wind: { gain: 0.14, files: ['ambient/foundry-wind-1-loop.mp3', 'ambient/foundry-wind-2-loop.mp3'] },
  drone: { gain: 0.08, files: ['ambient/foundry-dark-drone-1-loop.mp3', 'ambient/foundry-dark-drone-2-loop.mp3'] },
  undercroft: { gain: 0.18, files: ['ambient/foundry-undercroft-1-loop.mp3', 'ambient/foundry-undercroft-2-loop.mp3'] },
} satisfies Record<string, { gain: number; files: readonly string[] }>;

type Tracker = {
  steps: number;
  stepMark: number;
  state: StateName;
  time: number;
  swung: boolean;
  weapon: WeaponId;
  twoHanded: boolean;
  blocking: boolean;
  onGround: boolean;
  airPeakY: number;
  pos: Vector3;
};

type AmbientLayer = { gain: GainNode; started: boolean };

const forward = new Vector3();
const up = new Vector3();
const soundPos = new Vector3();

/** Web Audio mixer: spatial SFX driven by fighter state and events, plus non-positional ambience. */
export class GameAudio {
  private ctx?: AudioContext;
  private master?: GainNode;
  private buffers = new Map<string, AudioBuffer | null>();
  private loading = new Set<string>();
  private lastTake = new Map<string, number>();
  private trackers = new WeakMap<Fighter, Tracker>();
  private ambient = new Map<AmbientId, AmbientLayer>();
  private listenerPos = new Vector3();
  private preloaded = false;

  constructor() {
    if (typeof window === 'undefined' || typeof AudioContext === 'undefined') return;
    const wake = () => this.unlock();
    window.addEventListener('pointerdown', wake);
    window.addEventListener('keydown', wake);
    window.addEventListener('touchstart', wake);
  }

  /** Creates or resumes the AudioContext after a user gesture, and starts loading assets. */
  private unlock(): void {
    if (typeof AudioContext === 'undefined') return;
    if (!this.ctx) {
      this.ctx = new AudioContext();
      this.master = this.ctx.createGain();
      this.master.gain.value = AUDIO.volume;
      this.master.connect(this.ctx.destination);
      for (const id of Object.keys(AMBIENT) as AmbientId[]) {
        const gain = this.ctx.createGain();
        gain.gain.value = 0;
        gain.connect(this.master);
        this.ambient.set(id, { gain, started: false });
      }
    }
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    if (!this.preloaded) {
      this.preloaded = true;
      this.preload();
    }
  }

  private preload(): void {
    for (const def of Object.values(SOUNDS)) for (const file of def.files) void this.load(file);
    for (const id of Object.keys(AMBIENT) as AmbientId[]) {
      const file = pickOne(AMBIENT[id].files);
      if (file) void this.load(file).then(() => this.startAmbient(id, file));
    }
  }

  private async load(file: string): Promise<AudioBuffer | null> {
    if (this.buffers.has(file)) return this.buffers.get(file)!;
    if (!this.ctx || this.loading.has(file)) return null;
    this.loading.add(file);
    try {
      const response = await fetch(BASE + file);
      if (!response.ok) {
        this.buffers.set(file, null);
        return null;
      }
      const buffer = await this.ctx.decodeAudioData(await response.arrayBuffer());
      this.buffers.set(file, buffer);
      return buffer;
    } catch {
      this.buffers.set(file, null);
      return null;
    } finally {
      this.loading.delete(file);
    }
  }

  private startAmbient(id: AmbientId, file: string): void {
    const layer = this.ambient.get(id);
    const buffer = this.buffers.get(file);
    if (!this.ctx || !layer || layer.started || !buffer) return;
    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    if (buffer.duration > LOOP_TRIM * 4) {
      source.loopStart = LOOP_TRIM;
      source.loopEnd = buffer.duration - LOOP_TRIM;
    }
    source.connect(layer.gain);
    source.start();
    layer.started = true;
  }

  /** Receives combat and world events from Game. */
  handle(event: SoundEvent): void {
    if (event.kind === 'hit') {
      if (event.result === 'parried') this.play('parryDeflect', event.at);
      else if (event.result === 'blocked') {
        if (!event.broken) this.play('blockShield', event.at);
      } else if (event.result === 'critical') this.play('hitCritical', event.at);
      else this.play(event.weapon === 'maul' ? 'hitBlunt' : 'hitSlash', event.at);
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

  /** Call once per frame from render. Reads fighter state and camera without touching game rules. */
  update(game: Game, camera: Camera, frameTime: number): void {
    const dt = Math.min(frameTime, 0.1);
    this.checkGamepadWake();
    this.updateListener(camera);
    this.updateMix(game.player.character.position.y);
    for (const fighter of game.fighters) this.trackFighter(fighter, dt);
  }

  private checkGamepadWake(): void {
    if (this.ctx?.state === 'running' || typeof navigator === 'undefined' || !navigator.getGamepads) return;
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
    const pos = fighter.character.position;
    let t = this.trackers.get(fighter);
    if (!t) {
      this.trackers.set(fighter, {
        steps: 0,
        stepMark: 0,
        state: fighter.state,
        time: fighter.time,
        swung: fighter.attackPhase === 'active',
        weapon: fighter.weapon,
        twoHanded: fighter.twoHanded,
        blocking: fighter.blocking,
        onGround: fighter.character.onGround,
        airPeakY: pos.y,
        pos: pos.clone(),
      });
      return;
    }

    // Footsteps: driven by the same footwork() step counter as Body, never by a timer.
    const { rate } = footwork(fighter);
    const walking = (fighter.state === 'free' || fighter.state === 'tonic') && fighter.character.onGround;
    if (walking && rate > 0) {
      t.steps += rate * dt;
      const mark = Math.floor(t.steps * 2 + 0.5);
      if (mark > t.stepMark) {
        t.stepMark = mark;
        const speed = fighter.character.speed;
        if (speed < 2.6) this.play('stepWalk', pos, { gain: MathUtils.clamp(speed / 1.5, 0.45, 1) });
        else if (speed < 5.0) this.play('stepRun', pos);
        else this.play('stepRun', pos, { gain: 1.18, pitch: 1.06 });
      }
    }

    // Weapon swings: triggered when the attack enters its active phase, regardless of timing changes.
    if (fighter.state !== 'attack' || fighter.time < t.time) t.swung = false;
    if (fighter.state === 'attack' && fighter.attackPhase === 'active' && !t.swung) {
      t.swung = true;
      this.playSwing(fighter);
    }

    // State entry sounds.
    const entered = fighter.state !== t.state || (fighter.state !== 'free' && fighter.time < t.time);
    if (entered) {
      if (fighter.state === 'roll') this.play('roll', pos);
      else if (fighter.state === 'backstep') this.play('stepScuff', pos);
      else if (fighter.state === 'tonic') this.play('tonic', pos);
      else if (fighter.state === 'parry') this.play('armorShift', pos);
      else if (fighter.state === 'stagger') this.play('staggerGrunt', pos);
      else if (fighter.state === 'guardBreak') this.play('guardBreak', pos);
      else if (fighter.state === 'dead' && t.state !== 'dead') this.play('deathCollapse', pos);
    }

    // Equipment and stance foley.
    if (fighter.weapon !== t.weapon) this.play('weaponSwap', pos);
    if (fighter.twoHanded !== t.twoHanded) this.play('clothRustle', pos);
    if (fighter.blocking && !t.blocking) this.play('armorShift', pos);

    // Landings (ignore teleports and respawns).
    const moved = Math.hypot(pos.x - t.pos.x, pos.z - t.pos.z);
    const teleported = moved > 3 || (t.state === 'dead' && fighter.state !== 'dead');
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
    t.twoHanded = fighter.twoHanded;
    t.blocking = fighter.blocking;
    t.onGround = fighter.character.onGround;
    t.pos.copy(pos);
  }

  private playSwing(fighter: Fighter): void {
    const pos = fighter.character.position;
    const heavy = fighter.attack === 'strong';
    if (fighter.weapon === 'thorn') this.play('swingDagger', pos, { pitch: heavy ? 0.92 : 1 });
    else if (fighter.weapon === 'maul') this.play('swingHeavy', pos, { gain: heavy ? 1.15 : 1, pitch: heavy ? 0.9 : 1 });
    else if (fighter.weapon === 'axe' || fighter.weapon === 'glaive') this.play('swingPolearm', pos, { gain: heavy ? 1.12 : 1, pitch: heavy ? 0.92 : 1 });
    else this.play('swingLight', pos, { gain: heavy ? 1.15 : 1, pitch: heavy ? 0.88 : 1 });
  }

  private play(id: SoundId, at: Vector3, tweak: { gain?: number; pitch?: number } = {}): void {
    if (!this.ctx || !this.master || this.ctx.state !== 'running') return;
    if (at.distanceTo(this.listenerPos) > MAX_DISTANCE) return;
    const def: SoundDef = SOUNDS[id];
    const buffer = this.pickBuffer(id, def.files);
    if (!buffer) return;

    const source = this.ctx.createBufferSource();
    source.buffer = buffer;
    source.playbackRate.value = (tweak.pitch ?? 1) * (1 + (Math.random() * 2 - 1) * def.pitch);

    const gain = this.ctx.createGain();
    gain.gain.value = def.gain * (tweak.gain ?? 1);

    const panner = this.ctx.createPanner();
    panner.panningModel = 'HRTF';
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
    source.start();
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

function pickOne<T>(list: readonly T[]): T | undefined {
  return list.length ? list[Math.floor(Math.random() * list.length)] : undefined;
}
