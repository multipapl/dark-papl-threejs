import { ATTRIBUTES, type Attribute } from './config.ts';
import { Menu, type MenuItem } from './core/menu.ts';
import type { Game } from './game.ts';
import { CONSUMABLES, CONSUMABLE_IDS, WEAPONS } from './items.ts';

const ATTRIBUTE_TEXT: Record<Attribute, { label: string; stat: 'health' | 'stamina' | 'damage' }> = {
  body: { label: 'Body', stat: 'health' },
  breath: { label: 'Breath', stat: 'stamina' },
  force: { label: 'Force', stat: 'damage' },
};

const CONTROLS: [string, string][] = [
  ['Move  (camera)', 'Left stick  (right)  /  WASD  (mouse)'],
  ['Roll, standing: step back', 'Circle  /  Space'],
  ['Sprint', 'Hold circle  /  Shift'],
  ['Light attack, also from a run or a roll', 'R1  /  Left button'],
  ['Strong attack, hold to charge', 'R2  /  F'],
  ['Block', 'L1  /  Right button'],
  ['Parry, then hit for a critical', 'L2  /  C'],
  ['Backstab', 'Light attack close behind'],
  ['Hold the weapon in both hands', 'Triangle  /  T'],
  ['Lock on  (switch target)', 'R3  (right stick)  /  Q  (wheel)'],
  ['Use the item', 'Square  /  R'],
  ['Next weapon', 'D-pad right  /  X'],
  ['Next item', 'D-pad down  /  V'],
  ['Interact: rest, pick up, open, call the lift', 'Cross  /  E'],
];

export function beaconMenu(game: Game): Menu {
  const { progress, player } = game;
  const attributes = ATTRIBUTES.map((name): MenuItem => {
    const { label, stat } = ATTRIBUTE_TEXT[name];
    const show = (value: number) => (stat === 'damage' ? `${Math.round(value * 100)}%` : String(value));
    return {
      label,
      detail: () => `${progress.levels[name]}   ${stat} ${show(progress.stats()[stat])} → ${show(progress.stats(name)[stat])}`,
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
      detail: () => (progress.slots.includes(id) ? `in hand ${progress.slots.indexOf(id) + 1}` : WEAPONS[id].note),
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
    detail: () => {
      const id = progress.slots[slot];
      return id ? WEAPONS[id].name : 'empty';
    },
    act: () => (game.menu = weaponMenu(slot)),
  }));
  const consumables = CONSUMABLE_IDS.map((id): MenuItem => ({
    label: `${CONSUMABLES[id].name} ×${progress.supplies[id]}`,
    detail: () => (progress.activeItem === id ? 'ready to use' : CONSUMABLES[id].note),
    enabled: () => progress.supplies[id] > 0,
    act: () => (progress.activeItem = id),
  }));
  const controls = () => new Menu(() => 'Controls', CONTROLS.map(([label, keys]) => ({ label, detail: () => keys })), back);

  return new Menu(
    () => 'Equipment',
    [...slots, ...consumables, { label: 'Controls', detail: () => 'everything you can do', act: () => (game.menu = controls()) }],
    () => game.closeMenu(),
  );
}
