import type { Vector3Tuple } from 'three';
import { ATTRIBUTES, FIGHTERS, PROGRESS, type Attribute, type FighterStats } from './config.ts';
import { CONSUMABLES, CONSUMABLE_IDS, WEAPONS, type ConsumableId, type Loot, type Supplies, type WeaponId } from './items.ts';

export type Remnant = { position: Vector3Tuple; motes: number };
type Place = { position: Vector3Tuple; yaw: number; health: number };

/** Everything that outlives a death or a page reload. */
export class Progress {
  motes = 0;
  levels: Record<Attribute, number> = { body: 0, breath: 0, force: 0 };
  beacon?: number; // index in the level
  remnant?: Remnant;
  place?: Place; // where the player was, so leaving the page is not a way out of a fight
  weapons: WeaponId[] = ['sword'];
  slots: [WeaponId, WeaponId | null] = ['sword', null];
  activeSlot: 0 | 1 = 0;
  supplies: Supplies = { tonic: FIGHTERS.player.tonics, shard: 0 };
  activeItem: ConsumableId = 'tonic';
  taken: string[] = []; // ids of pickups that are gone
  opened: string[] = []; // ids of doors that are open and lifts that work

  get level(): number {
    return 1 + ATTRIBUTES.reduce((sum, name) => sum + this.levels[name], 0);
  }

  get cost(): number {
    return Math.round(PROGRESS.baseCost * PROGRESS.costGrowth ** (this.level - 1));
  }

  get weapon(): WeaponId {
    return this.slots[this.activeSlot] ?? this.slots[0];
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

  take(loot: Loot): void {
    if ('consumable' in loot) this.supplies[loot.consumable] += loot.count;
    else if (!this.weapons.includes(loot.weapon)) {
      this.weapons.push(loot.weapon);
      this.slots[1] ??= loot.weapon; // ready to try at once
    }
  }

  /** Puts a weapon in a slot. If it is in the other one, the two swap. */
  equip(slot: 0 | 1, weapon: WeaponId): void {
    const other = slot === 0 ? 1 : 0;
    const previous = this.slots[slot];
    if (this.slots[other] === weapon) {
      if (other === 0 && previous === null) return; // the first slot is never empty
      this.slots[other] = previous as WeaponId;
    }
    this.slots[slot] = weapon;
  }

  switchWeapon(): void {
    this.activeSlot = this.activeSlot === 0 && this.slots[1] ? 1 : 0;
  }

  /** The next consumable the player has any of. */
  switchItem(): void {
    const start = CONSUMABLE_IDS.indexOf(this.activeItem);
    const order = CONSUMABLE_IDS.map((_, i) => CONSUMABLE_IDS[(start + 1 + i) % CONSUMABLE_IDS.length]);
    this.activeItem = order.find((id) => this.supplies[id] > 0) ?? this.activeItem;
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
    return JSON.stringify({ version: 3, ...this });
  }

  /** A missing or damaged save starts a new game. Fields an older save does not have keep their defaults. */
  static restore(text: string | null): Progress {
    try {
      const { version, ...data } = JSON.parse(text ?? '');
      if (version < 3) { // made on the test ground: its places mean nothing in the level, the motes do
        data.motes += data.remnant?.motes ?? 0;
        for (const place of ['place', 'beacon', 'remnant']) delete data[place];
      }
      const progress = Object.assign(new Progress(), data);
      if ([1, 2, 3].includes(version) && isValid(progress)) return progress;
    } catch {
      // No save yet, or it is not readable.
    }
    return new Progress();
  }
}

function isValid({ motes, levels, remnant, place, weapons, slots, activeSlot, supplies, activeItem, taken, opened }: Progress): boolean {
  const numbers = [motes, ...ATTRIBUTES.map((name) => levels[name]), ...CONSUMABLE_IDS.map((id) => supplies[id])];
  if (remnant) numbers.push(remnant.motes, ...remnant.position);
  if (place) numbers.push(place.yaw, place.health, ...place.position);
  return (
    numbers.every(Number.isFinite) &&
    [...weapons, slots[0], ...(slots[1] ? [slots[1]] : [])].every((id) => id in WEAPONS) &&
    (activeSlot === 0 || activeSlot === 1) &&
    activeItem in CONSUMABLES &&
    Array.isArray(taken) &&
    Array.isArray(opened)
  );
}
