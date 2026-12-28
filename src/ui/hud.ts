import { Vector3, type PerspectiveCamera } from 'three';
import type { Fighter } from '../combat/fighter.ts';
import { CHARACTER, HUD } from '../config.ts';
import type { Game } from '../game.ts';
import { CONSUMABLES, WEAPONS } from '../items.ts';
import { arc, createIcon, element, onChange } from './dom.ts';
import { createMenuView } from './menu-view.ts';

const ENEMY_BAR_TIME = 5; // seconds after a hit
const MESSAGE_TIME = 2;
const PROMPTS = { remnant: 'Recover your motes', pickup: 'Pick up', beacon: 'Rest', door: 'Open', lift: 'Call the lift' };

function createBar(parent: HTMLElement, className: string, perPoint = 0): (value: number, max: number) => void {
  const bar = element(parent, { className: `bar ${className}` });
  const strip = element(bar, { className: 'strip' });
  // All three are as long as the bar and slide out of it to the left. The point at the end stands outside of the strip, which may be cut to a shape.
  const parts = [element(strip, { className: 'lost', tag: 'i' }), element(strip, { className: 'fill', tag: 'i' }), element(bar, { className: 'edge', tag: 'i' })];
  const setLength = onChange<number>((max) => (bar.style.width = `${max * perPoint}em`));
  const setFill = onChange<number>((part) => {
    for (const el of parts) el.style.transform = `translateX(${(part - 1) * 100}%)`;
    bar.classList.toggle('low', part < 0.25);
    bar.classList.toggle('empty', part === 0);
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
  const number = element(box, { tag: 'span' });
  const unit = element(box);
  const write = onChange<number>((value) => (number.textContent = String(value)));
  const singular = onChange<boolean>((one) => (unit.textContent = one ? 'mote' : 'motes'));
  let shown: number | undefined;
  let before = performance.now();
  return (motes) => {
    const now = performance.now();
    const passed = Math.min((now - before) / 1000, 0.1);
    before = now;
    if (shown === undefined || motes < shown) shown = motes;
    else if (motes > shown) shown = Math.min(shown + Math.max((motes - shown) * 6, 30) * passed, motes);
    write(Math.floor(shown));
    singular(Math.floor(shown) === 1);
  };
}

/** Everything drawn over the game: health, stamina, the four slots, motes, enemy bars, prompts. */
export function createHud(game: Game, camera: PerspectiveCamera): () => void {
  const root = element(document.body, { id: 'hud' });
  const vitals = element(root, { id: 'vitals' });
  const setBars = onChange<string>((bars) => (vitals.dataset.bars = bars));
  const setHealth = createBar(vitals, 'health', 0.2);
  const setStamina = createBar(vitals, 'stamina', 0.14);

  const quick = element(root, { id: 'quick' });
  const cross = element(quick, { id: 'cross' });
  arc(cross);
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
  const action = element(prompt);
  element(prompt, { className: 'button', text: '×' });
  element(prompt, { className: 'key', text: '/ E' });
  const setPrompt = onChange<string>((text) => {
    if (text) action.textContent = text;
    prompt.classList.toggle('shown', !!text);
  });

  const message = element(root, { id: 'message' });
  const messageIcon = createIcon(message);
  const messageText = element(message);
  const writeMessage = onChange<Game['message']>(({ text, icon }) => {
    messageText.textContent = text;
    messageIcon(icon);
    message.classList.toggle('pictured', !!icon);
  });
  const showMessage = onChange<boolean>((on) => message.classList.toggle('shown', on));

  const updateMenu = createMenuView(root);
  const fallen = element(root, { id: 'fallen' });
  arc(fallen);
  element(fallen, { tag: 'span', text: 'You have fallen' });
  const showFallen = onChange<boolean>((on) => fallen.classList.toggle('shown', on));

  const enemies = game.enemies.map(({ fighter }) => {
    const box = element(root, { className: 'enemy' });
    const setHealth = createBar(box, 'health');
    return {
      fighter,
      setHealth,
      hide: onChange<boolean>((on) => (box.hidden = on)),
      place: onChange<string>((transform) => (box.style.transform = transform)),
    };
  });

  const mark = element(root, { id: 'lock' });
  const placeMark = onChange<string>((transform) => (mark.style.transform = transform));
  const hideMark = onChange<boolean>((on) => (mark.hidden = on));
  const point = new Vector3();
  function project(fighter: Fighter, height: number, place: (transform: string) => void): boolean {
    point.copy(fighter.character.object.position).y += height;
    point.project(camera);
    if (point.z < -1 || point.z > 1) return false;
    place(`translate(${(((point.x + 1) / 2) * innerWidth).toFixed(1)}px, ${(((1 - point.y) / 2) * innerHeight).toFixed(1)}px)`);
    return true;
  }

  return () => {
    const { player, progress } = game;
    setBars(HUD.bars);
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

    setMotes(Math.max(progress.motes - game.motes.coming, 0)); // it runs up as they arrive
    const showing = game.message.age < MESSAGE_TIME && !game.menu;
    setPrompt(game.interaction && !game.menu && !showing ? PROMPTS[game.interaction] : '');
    writeMessage(game.message);
    showMessage(showing);
    updateMenu(game.menu?.pauses && game.mist.thick ? undefined : game.menu);
    showFallen(!player.alive);

    hideMark(!game.target || !project(game.target, CHARACTER.height * 0.7, placeMark));
    for (const { fighter, setHealth, hide, place } of enemies) {
      const locked = game.target === fighter;
      const wanted = locked || (fighter.sinceHit < ENEMY_BAR_TIME && (fighter.alive || fighter.time < 1));
      hide(!(wanted && project(fighter, CHARACTER.height + 0.25, place)));
      setHealth(fighter.health, fighter.stats.health);
    }
  };
}
