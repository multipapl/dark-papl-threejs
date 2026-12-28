// Every item in the game. Names are placeholders, see docs/glossary.md.

import type { SwingClip } from './marks.ts';

/** Which clip each action plays, names of clips in clips.blend. The light chain goes round. */
export type Grip = { light: SwingClip[]; strong: SwingClip; running: SwingClip; rolling: SwingClip; parry: 'guard_parry' | 'parry' };
/** A paired blow: the clips of both sides, and the floor they were made for. */
export type Pair = {
  strike: 'riposte' | 'execute';
  struck: 'riposted' | 'executed_back';
  rise: 'rise_from_back' | 'rise_from_face';
  gap: number; // metres from the one who strikes to the struck one at the start
  room: number; // of floor behind the struck one, the way it is thrown; the walk check wants 0.3 m more than that
};
export type MoveSet = { oneHand: Grip; twoHands: Grip; front: Pair; back: Pair };

// The bought pack is for a sword and a shield: with both hands on the weapon everything keeps the older clips.
const TWO_HANDS: Grip = { light: ['light1_2h', 'light2_2h', 'rolling_2h'], strong: 'strong_2h', running: 'running_2h', rolling: 'rolling_2h', parry: 'parry' };
// One pair of paired blows for every weapon so far: after a parry or a broken guard, and from behind.
// The front one gets only the floor its feet need: a head may touch a wall, but a parry is hardly ever left without its blow.
const FRONT: Pair = { strike: 'riposte', struck: 'riposted', rise: 'rise_from_back', gap: 1.8, room: 1.1 };
const BACK: Pair = { strike: 'execute', struck: 'executed_back', rise: 'rise_from_face', gap: 1.3, room: 1.6 };
const moves = (oneHand: Omit<Grip, 'parry'>): MoveSet => ({ oneHand: { ...oneHand, parry: 'guard_parry' }, twoHands: TWO_HANDS, front: FRONT, back: BACK });

/** Balanced: a wide cut, the backhand back, a turning finisher. */
const SWORD = moves({ light: ['attack_a1', 'attack_a2', 'attack_a3'], strong: 'attack_slam', running: 'attack_run_thrust', rolling: 'attack_d1' });
/** Quick and short: the same two tight cuts and a stab. */
const DAGGER = moves({ light: ['attack_a1', 'attack_a2', 'attack_thrust'], strong: 'attack_stab', running: 'attack_run_thrust', rolling: 'attack_a2' });
/** Wide and heavy: low sweeps with the whole body. */
const AXE = moves({ light: ['attack_b1', 'attack_b2'], strong: 'attack_slam', running: 'running', rolling: 'attack_d1' });
/** Up and down: a rising blow and the drop back. */
const HAMMER = moves({ light: ['attack_d1', 'attack_d2'], strong: 'attack_slam', running: 'running', rolling: 'attack_d1' });
/** A long pole: two sweeps and a thrust. */
const POLEARM = moves({ light: ['attack_b1', 'attack_b2', 'attack_thrust'], strong: 'attack_slam', running: 'attack_run_thrust', rolling: 'attack_b2' });

/** A weapon multiplies the numbers of ATTACKS in config.ts and names its moves, several may share them. */
export type Weapon = {
  name: string;
  note: string;
  time: number; // windup and recovery, below 1 = faster
  damage: number;
  poise: number;
  stamina: number;
  critical: number; // extra on top of COMBAT.criticalDamage
  moves: MoveSet;
  look: { length: number; width: number; head?: number }; // metres, for the box that stands in when there are no models
};

export const WEAPONS = {
  sword: { name: 'Road Sword', note: 'balanced', time: 1, damage: 1, poise: 1, stamina: 1, critical: 1, moves: SWORD, look: { length: 1.04, width: 0.06 } },
  thorn: { name: 'Thorn', note: 'quick, short, deadly from behind', time: 0.7, damage: 0.65, poise: 0.5, stamina: 0.65, critical: 1.7, moves: DAGGER, look: { length: 0.42, width: 0.045 } },
  maul: { name: 'Bell Maul', note: 'slow, breaks any stance', time: 1.5, damage: 1.9, poise: 2.6, stamina: 1.6, critical: 0.9, moves: HAMMER, look: { length: 1.15, width: 0.05, head: 0.3 } },
  axe: { name: 'Hewer', note: 'heavy cuts, long handle', time: 1.15, damage: 1.35, poise: 1.6, stamina: 1.2, critical: 1, moves: AXE, look: { length: 0.84, width: 0.05, head: 0.2 } },
  glaive: { name: 'Crescent Bardiche', note: 'long reach, weak critical', time: 1.2, damage: 1.1, poise: 1.1, stamina: 1.15, critical: 0.8, moves: POLEARM, look: { length: 1.5, width: 0.05 } },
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
