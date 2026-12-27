import { Vector3, type PerspectiveCamera } from 'three';
import type { Fighter } from '../combat/fighter.ts';
import { CHARACTER } from '../config.ts';
import type { Game } from '../game.ts';
import { KINDS } from '../game-menus.ts';
import { CONSUMABLES, WEAPONS, type WeaponId } from '../items.ts';
import { createIcon, element, onChange } from './dom.ts';
import './hud.css';
import { createMenuView } from './menu-view.ts';

const ENEMY_BAR_TIME = 5; // seconds after a hit
const MESSAGE_TIME = 3;
const BAR_PER_POINT = 0.22; // em of length for a point of the maximum
const PROMPTS = { remnant: 'Recover your motes', pickup: 'Pick up', beacon: 'Rest', door: 'Open', lift: 'Call the lift' };

function createBar(parent: HTMLElement, className: string, perPoint = 0): (value: number, max: number) => void {
  const bar = element(parent, { className: `bar ${className}` });
  const parts = ['lost', 'fill'].map((name) => element(bar, { className: name, tag: 'i' }));
  const setLength = onChange<number>((max) => (bar.style.width = `${max * perPoint}em`));
  const setFill = onChange<number>((part) => {
    for (const el of parts) el.style.transform = `scaleX(${part})`;
  });
  return (value, max) => {
    if (perPoint) setLength(max);
    setFill(Math.round(Math.min(Math.max(value / max, 0), 1) * 1000) / 1000);
  };
}

/** One of the four places of the cross. It blinks when another thing comes into it. */
function createSlot(parent: HTMLElement, place: string) {
  const box = element(parent, { className: `slot ${place}` });
  const icon = createIcon(box);
  const count = element(box, { className: 'count' });
  const show = onChange<string>((key, previous) => {
    const [id, name] = key.split('|');
    icon(id || undefined, name);
    if (previous === undefined) return;
    box.classList.remove('blink');
    void box.offsetWidth; // or the same animation would not start again
    box.classList.add('blink');
  });
  return {
    show: (id = '', name = '') => show(`${id}|${name}`),
    dim: onChange<boolean>((on) => box.classList.toggle('dim', on)),
    count: onChange<string>((text) => (count.textContent = text)),
  };
}

/** The motes in the corner. A gain runs up, a loss is there at once. */
function createMotes(parent: HTMLElement): (motes: number) => void {
  const box = element(parent, { id: 'motes' });
  createIcon(box)('motes');
  const number = element(box, { tag: 'span' });
  const write = onChange<number>((value) => (number.textContent = String(value)));
  let shown: number | undefined;
  let before = performance.now();
  return (motes) => {
    const now = performance.now();
    const passed = Math.min((now - before) / 1000, 0.1);
    before = now;
    if (shown === undefined || motes < shown) shown = motes;
    else if (motes > shown) shown = Math.min(shown + Math.max((motes - shown) * 6, 30) * passed, motes);
    write(Math.floor(shown));
  };
}

/** Everything drawn over the game: health, stamina, the four slots, motes, enemy bars, prompts. */
export function createHud(game: Game, camera: PerspectiveCamera): () => void {
  const root = element(document.body, { id: 'hud' });
  const vitals = element(root, { id: 'vitals' });
  const setHealth = createBar(vitals, 'health', BAR_PER_POINT);
  const setStamina = createBar(vitals, 'stamina', BAR_PER_POINT);

  const quick = element(root, { id: 'quick' });
  const cross = element(quick, { id: 'cross' });
  createSlot(cross, 'up').dim(true); // spells do not exist yet
  const left = createSlot(cross, 'left');
  const right = createSlot(cross, 'right');
  const down = createSlot(cross, 'down');
  left.show('shield', 'Shield');
  const names = element(quick, { id: 'names' });
  const weaponName = element(names);
  const itemName = element(names);
  const setWeaponName = onChange<string>((text) => (weaponName.textContent = text));
  const setItemName = onChange<string>((text) => (itemName.textContent = text));

  const setMotes = createMotes(root);
  const prompt = element(root, { id: 'prompt' });
  const setPrompt = onChange<string>((text) => {
    prompt.textContent = text;
    prompt.hidden = !text;
  });
  setPrompt('');

  const message = element(root, { id: 'message' });
  const messageIcon = createIcon(message);
  const words = element(message);
  const messageText = element(words);
  const messageKind = element(words, { className: 'kind' });
  const writeMessage = onChange<Game['message']>(({ text, icon }) => {
    messageText.textContent = text;
    messageKind.textContent = KINDS[icon as WeaponId] ?? '';
    messageIcon(icon);
    message.classList.toggle('pictured', !!icon);
  });
  const showMessage = onChange<boolean>((on) => message.classList.toggle('shown', on));

  const updateMenu = createMenuView(root);
  const fallen = element(root, { id: 'fallen', text: 'You have fallen' });
  const showFallen = onChange<boolean>((on) => fallen.classList.toggle('shown', on));

  const enemies = game.enemies.map(({ fighter }) => {
    const box = element(root, { className: 'enemy' });
    const setHealth = createBar(box, 'health');
    const mark = element(box, { className: 'mark' });
    return {
      fighter,
      box,
      setHealth,
      hide: onChange<boolean>((on) => (box.hidden = on)),
      mark: onChange<boolean>((on) => (mark.hidden = !on)),
      place: onChange<string>((transform) => (box.style.transform = transform)),
    };
  });

  const point = new Vector3();
  function placeAbove(fighter: Fighter, place: (transform: string) => void): boolean {
    point.copy(fighter.character.object.position).y += CHARACTER.height + 0.25;
    point.project(camera);
    place(`translate(${(((point.x + 1) / 2) * innerWidth).toFixed(1)}px, ${(((1 - point.y) / 2) * innerHeight).toFixed(1)}px)`);
    return point.z < 1; // in front of the camera
  }

  return () => {
    const { player, progress } = game;
    setHealth(player.health, player.stats.health);
    setStamina(player.stamina, player.stats.stamina);

    const { name } = WEAPONS[player.weapon];
    right.show(player.weapon, name);
    left.dim(player.twoHanded);
    const item = progress.activeItem;
    down.show(item, CONSUMABLES[item].name);
    down.count(String(progress.supplies[item]));
    down.dim(progress.supplies[item] === 0);
    setWeaponName(player.twoHanded ? `${name}  ·  both hands` : name);
    setItemName(CONSUMABLES[item].name);

    setMotes(progress.motes);
    setPrompt(game.interaction && !game.menu ? `${PROMPTS[game.interaction]}  ·  ✕ / E` : '');
    writeMessage(game.message);
    showMessage(game.message.age < MESSAGE_TIME);
    updateMenu(game.menu);
    showFallen(!player.alive);

    for (const { fighter, setHealth, hide, mark, place } of enemies) {
      const locked = game.target === fighter;
      const wanted = locked || (fighter.sinceHit < ENEMY_BAR_TIME && (fighter.alive || fighter.time < 1));
      hide(!(wanted && placeAbove(fighter, place)));
      mark(locked);
      setHealth(fighter.health, fighter.stats.health);
    }
  };
}
