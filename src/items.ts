// Every item in the game. Names are placeholders, see docs/glossary.md.

/** A weapon multiplies the numbers of ATTACKS in config.ts, so all weapons share one set of moves. */
export type Weapon = {
  name: string;
  note: string;
  time: number; // windup and recovery, below 1 = faster
  damage: number;
  poise: number;
  stamina: number;
  range: number;
  critical: number; // extra on top of COMBAT.criticalDamage
  look: { length: number; width: number; head?: number }; // metres, for the box that stands in when there are no models
};

export const WEAPONS = {
  sword: { name: 'Road Sword', note: 'balanced', time: 1, damage: 1, poise: 1, stamina: 1, range: 1, critical: 1, look: { length: 0.95, width: 0.06 } },
  thorn: { name: 'Thorn', note: 'quick, short, deadly from behind', time: 0.7, damage: 0.65, poise: 0.5, stamina: 0.65, range: 0.8, critical: 1.7, look: { length: 0.42, width: 0.045 } },
  maul: { name: 'Bell Maul', note: 'slow, breaks any stance', time: 1.5, damage: 1.9, poise: 2.6, stamina: 1.6, range: 1.1, critical: 0.9, look: { length: 1.15, width: 0.05, head: 0.3 } },
  axe: { name: 'Hewer', note: 'heavy cuts, short reach', time: 1.15, damage: 1.35, poise: 1.6, stamina: 1.2, range: 0.9, critical: 1, look: { length: 0.68, width: 0.05, head: 0.2 } },
  glaive: { name: 'Leaf Glaive', note: 'long reach, weak critical', time: 1.2, damage: 1.1, poise: 1.1, stamina: 1.15, range: 1.35, critical: 0.8, look: { length: 1.2, width: 0.05 } },
} satisfies Record<string, Weapon>;

export type WeaponId = keyof typeof WEAPONS;
export const WEAPON_IDS = Object.keys(WEAPONS) as WeaponId[];

export const CONSUMABLES = {
  tonic: { name: 'Tonic', note: 'heals, refilled at a beacon' },
  shard: { name: 'Shard', note: 'thrown' },
} satisfies Record<string, { name: string; note: string }>;

export type ConsumableId = keyof typeof CONSUMABLES;
export const CONSUMABLE_IDS = Object.keys(CONSUMABLES) as ConsumableId[];
export type Supplies = Record<ConsumableId, number>;

export type Loot = { weapon: WeaponId } | { consumable: ConsumableId; count: number };

export function describeLoot(loot: Loot): string {
  return 'weapon' in loot ? WEAPONS[loot.weapon].name : `${CONSUMABLES[loot.consumable].name} ×${loot.count}`;
}
