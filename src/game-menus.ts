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
    const mark = !difference ? undefined : difference > 0 ? 'better' : 'worse';
    return { label, value: percent(WEAPONS[id], key), mark, now: percent(WEAPONS[hand], key) };
  });
}

function weaponPanel(id: WeaponId, hand: WeaponId): Panel {
  const { name, note } = WEAPONS[id];
  const lines = compare(id, hand);
  // Nothing to compare the weapon in the hand with: its own numbers stay in their column.
  return { icon: id, name, kind: KINDS[id] + (id === hand ? '  ·  in your hand' : ''), note, lines: id === hand ? lines.map((line) => ({ ...line, value: '' })) : lines };
}

// A tab stands between the gamepad and the keyboard: they are two columns.
const CONTROLS: [group: string, rows: [string, string][]][] = [
  ['Moving', [
    ['Move', 'Left stick\tWASD'],
    ['Camera', 'Right stick\tMouse'],
    ['Roll, standing: step back', 'Circle\tSpace'],
    ['Sprint', 'Hold circle\tHold Shift'],
    ['Lock on', 'R3\tQ'],
    ['Switch target', 'Right stick\tWheel'],
    ['Interact: rest, pick up, open, call the lift', 'Cross\tE'],
  ]],
  ['Fighting', [
    ['Light attack, also from a run or a roll', 'R1\tLeft button'],
    ['Strong attack, hold for a heavier one', 'R2\tF'],
    ['Block', 'L1\tRight button'],
    ['Parry, then light attack up close', 'L2\tC'],
    ['Backstab', 'Light attack close behind'],
  ]],
  ['Items', [
    ['Use the item', 'Square\tR'],
    ['Next weapon', 'D-pad right\tX'],
    ['Next item', 'D-pad down\tV'],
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
          name: stat[0].toUpperCase() + stat.slice(1),
          change: { now: show(progress.stats()[stat]), value: show(progress.stats(name)[stat]) },
          note: short ? 'Not enough motes' : '',
          lines: [
            { label: 'Level', value: String(progress.level + 1), now: String(progress.level), mark: 'better' },
            { label: 'Cost', value: `${progress.cost} motes`, mark: short ? 'worse' : undefined },
            { label: 'You have', value: progress.motes === 1 ? '1 mote' : `${progress.motes} motes` },
          ],
        };
      },
      enabled: () => progress.motes >= progress.cost,
      confirm: 'Raise',
      act: () => {
        if (!progress.raise(name)) return;
        player.restore();
        game.save();
      },
    };
  });
  const close = () => game.closeMenu();
  return new Menu(() => 'Level up', [...attributes, { label: 'Leave', confirm: 'Leave', act: close }], close, true);
}

/** Equipment, items and the list of controls. The world does not wait for it. */
export function mainMenu(game: Game): Menu {
  const { progress } = game;
  const back = () => (game.menu = mainMenu(game));

  const weaponMenu = (slot: 0 | 1) => {
    const items = progress.weapons.map((id): MenuItem => ({
      label: WEAPONS[id].name,
      icon: () => id,
      detail: () => (progress.slots.includes(id) ? `Slot ${progress.slots.indexOf(id) + 1}` : ''),
      panel: () => weaponPanel(id, progress.weapon),
      confirm: `Equip in slot ${slot + 1}`,
      act: () => {
        progress.equip(slot, id);
        game.save();
        back();
      },
    }));
    return new Menu(() => `Slot ${slot + 1}`, items, back);
  };

  const nameIn = (id: WeaponId | null) => (id ? WEAPONS[id].name : 'Empty');
  const slots = ([0, 1] as const).map((slot): MenuItem => ({
    label: nameIn(progress.slots[slot]),
    icon: () => progress.slots[slot] ?? undefined,
    detail: () => `Slot ${slot + 1}`,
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
    [...slots, ...consumables, { label: 'Controls', act: () => (game.menu = controls()) }],
    () => game.closeMenu(),
  );
}
