import type { Vector3Tuple } from 'three';
import { ATTRIBUTES, FIGHTERS, PROGRESS, type Attribute, type FighterStats } from './config.ts';

export type Remnant = { position: Vector3Tuple; motes: number };

type SaveData = {
  version: 1;
  motes: number;
  levels: Record<Attribute, number>;
  beacon?: number; // index in the level
  remnant?: Remnant;
};

/** Everything that outlives a death or a page reload: motes, levels, the last beacon, what was dropped. */
export class Progress {
  motes = 0;
  levels: Record<Attribute, number> = { body: 0, breath: 0, force: 0 };
  beacon?: number;
  remnant?: Remnant;

  get level(): number {
    return 1 + ATTRIBUTES.reduce((sum, name) => sum + this.levels[name], 0);
  }

  get cost(): number {
    return Math.round(PROGRESS.baseCost * PROGRESS.costGrowth ** (this.level - 1));
  }

  raise(attribute: Attribute): boolean {
    if (this.motes < this.cost) return false;
    this.motes -= this.cost;
    this.levels[attribute]++;
    return true;
  }

  /** The player's stats with levels applied, optionally as if one attribute were a level higher. */
  stats(preview?: Attribute): FighterStats {
    const base = FIGHTERS.player;
    const level = (name: Attribute) => this.levels[name] + Number(name === preview);
    return {
      ...base,
      health: base.health + level('body') * PROGRESS.healthPerLevel,
      stamina: base.stamina + level('breath') * PROGRESS.staminaPerLevel,
      damage: base.damage + level('force') * PROGRESS.damagePerLevel,
    };
  }

  /** Leaves all motes where the player fell. Whatever was lying there before is gone. */
  drop(position: Vector3Tuple): void {
    this.remnant = this.motes > 0 ? { position, motes: this.motes } : undefined;
    this.motes = 0;
  }

  recover(): void {
    this.motes += this.remnant?.motes ?? 0;
    this.remnant = undefined;
  }

  serialize(): string {
    const { motes, levels, beacon, remnant } = this;
    return JSON.stringify({ version: 1, motes, levels, beacon, remnant } satisfies SaveData);
  }

  /** A missing or damaged save starts a new game. */
  static restore(text: string | null): Progress {
    const progress = new Progress();
    try {
      const data = JSON.parse(text ?? '') as SaveData;
      const numbers = [data.motes, ...ATTRIBUTES.map((name) => data.levels[name])];
      if (data.remnant) numbers.push(data.remnant.motes, ...data.remnant.position);
      if (data.version !== 1 || !numbers.every(Number.isFinite)) return progress;
      progress.motes = data.motes;
      progress.levels = data.levels;
      progress.beacon = data.beacon;
      progress.remnant = data.remnant;
    } catch {
      // No save yet, or it is not readable.
    }
    return progress;
  }
}
