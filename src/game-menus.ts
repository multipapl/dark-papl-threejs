import { ATTRIBUTES, type Attribute } from './config.ts';
import { Menu, type MenuItem, type Panel } from './core/menu.ts';
import type { Game } from './game.ts';
import { CONSUMABLES, CONSUMABLE_IDS, WEAPONS, type Weapon, type WeaponId } from './items.ts';

const ATTRIBUTE_TEXT: Record<Attribute, { label: string; stat: 'health' | 'stamina' | 'damage' }> = {
  body: { label: 'Body', stat: 'health' },
  breath: { label: 'Breath', stat: 'stamina' },
  force: { label: 'Force', stat: 'damage' },
};

// What each weapon is, in plain words: the names are made up.
export const KINDS: Record<WeaponId, string> = {
  sword: 'Claymore',
  thorn: 'Dagger',
  maul: 'Heavy hammer',
  axe: 'Long-handled axe',
  glaive: 'Bardiche',
};

const STATS: { key: 'damage' | 'poise' | 'time' | 'stamina' | 'critical'; label: string; less?: boolean }[] = [
  { key: 'damage', label: 'Damage' },
  { key: 'poise', label: 'Stance breaking' },
  { key: 'time', label: 'Swing time', less: true },
  { key: 'stamina', label: 'Stamina cost', less: true },
  { key: 'critical', label: 'Critical hit' },
];

/** The numbers of a weapon beside those of the one in the hand. For time and stamina less is better. */
export function compare(id: WeaponId, hand: WeaponId): NonNullable<Panel['lines']> {
  const percent = (weapon: Weapon, key: (typeof STATS)[number]['key']) => `${Math.round(weapon[key] * 100)}%`;
  return STATS.map(({ key, label, less }) => {
    const difference = (WEAPONS[id][key] - WEAPONS[hand][key]) * (less ? -1 : 1);
    const value = percent(WEAPONS[id], key);
    if (!difference) return { label, value };
    return { label, value, mark: difference > 0 ? 'better' : 'worse', now: percent(WEAPONS[hand], key) };
  });
}

function weaponPanel(id: WeaponId, hand: WeaponId): Panel {
  const { name, note } = WEAPONS[id];
  return { icon: id, name, kind: KINDS[id] + (id === hand ? '  ·  in your hand' : ''), note, lines: compare(id, hand) };
}

const CONTROLS: [group: string, rows: [string, string][]][] = [
  ['Moving', [
    ['Move  (camera)', 'Left stick  (right)  /  WASD  (mouse)'],
    ['Roll, standing: step back', 'Circle  /  Space'],
    ['Sprint', 'Hold circle  /  Shift'],
    ['Lock on  (switch target)', 'R3  (right stick)  /  Q  (wheel)'],
    ['Interact: rest, pick up, open, call the lift', 'Cross  /  E'],
  ]],
  ['Fighting', [
    ['Light attack, also from a run or a roll', 'R1  /  Left button'],
    ['Strong attack, hold to charge', 'R2  /  F'],
    ['Block', 'L1  /  Right button'],
    ['Parry, then hit for a critical', 'L2  /  C'],
    ['Backstab', 'Light attack close behind'],
    ['Hold the weapon in both hands', 'Triangle  /  T'],
  ]],
  ['Items', [
    ['Use the item', 'Square  /  R'],
    ['Next weapon', 'D-pad right  /  X'],
    ['Next item', 'D-pad down  /  V'],
  ]],
];

export function beaconMenu(game: Game): Menu {
  const { progress, player } = game;
  const attributes = ATTRIBUTES.map((name): MenuItem => {
    const { label, stat } = ATTRIBUTE_TEXT[name];
    const show = (value: number) => (stat === 'damage' ? `${Math.round(value * 100)}%` : String(value));
    return {
      label,
      detail: () => String(progress.levels[name]),
      panel: () => {
        const short = progress.motes < progress.cost;
        return {
          icon: 'motes',
          name: label,
          kind: `raises ${stat}`,
          note: short ? 'Not enough motes' : '',
          lines: [
            { label: stat[0].toUpperCase() + stat.slice(1), value: show(progress.stats(name)[stat]), mark: 'better', now: show(progress.stats()[stat]) },
            { label: 'Level', value: String(progress.level + 1), now: String(progress.level) },
            { label: 'Cost', value: String(progress.cost) },
            { label: 'You have', value: String(progress.motes) },
          ],
        };
      },
      enabled: () => progress.motes >= progress.cost,
      act: () => {
        if (!progress.raise(name)) return;
        player.restore();
        game.save();
      },
    };
  });
  const close = () => game.closeMenu();
  const title = () => `Level ${progress.level}  ·  next costs ${progress.cost}, you have ${progress.motes}`;
  return new Menu(title, [...attributes, { label: 'Leave', act: close }], close, true);
}

/** Equipment, items and the list of controls. The world does not wait for it. */
export function mainMenu(game: Game): Menu {
  const { progress } = game;
  const back = () => (game.menu = mainMenu(game));

  const weaponMenu = (slot: 0 | 1) => {
    const items = progress.weapons.map((id): MenuItem => ({
      label: WEAPONS[id].name,
      icon: () => id,
      detail: () => (progress.slots.includes(id) ? `slot ${progress.slots.indexOf(id) + 1}` : ''),
      panel: () => weaponPanel(id, progress.weapon),
      act: () => {
        progress.equip(slot, id);
        game.save();
        back();
      },
    }));
    return new Menu(() => `Weapon ${slot + 1}`, items, back);
  };

  const slots = ([0, 1] as const).map((slot): MenuItem => ({
    label: `Weapon ${slot + 1}`,
    icon: () => progress.slots[slot] ?? undefined,
    detail: () => {
      const id = progress.slots[slot];
      return id ? WEAPONS[id].name : 'empty';
    },
    panel: () => {
      const id = progress.slots[slot];
      return id ? weaponPanel(id, progress.weapon) : { name: 'Empty', note: 'Choose a weapon for this slot' };
    },
    act: () => (game.menu = weaponMenu(slot)),
  }));
  const consumables = CONSUMABLE_IDS.map((id): MenuItem => ({
    label: CONSUMABLES[id].name,
    icon: () => id,
    detail: () => `${progress.activeItem === id ? 'ready  ·  ' : ''}×${progress.supplies[id]}`,
    panel: () => ({ icon: id, name: CONSUMABLES[id].name, note: CONSUMABLES[id].note, lines: [{ label: 'Carried', value: String(progress.supplies[id]) }] }),
    enabled: () => progress.supplies[id] > 0,
    act: () => (progress.activeItem = id),
  }));
  const rows = CONTROLS.flatMap(([group, list]) => list.map(([label, keys], i): MenuItem => ({ label, detail: () => keys, group: i ? undefined : group })));
  const controls = () => new Menu(() => 'Controls', rows, back);

  return new Menu(
    () => 'Equipment',
    [...slots, ...consumables, { label: 'Controls', detail: () => 'everything you can do', act: () => (game.menu = controls()) }],
    () => game.closeMenu(),
  );
}
