import { Vector3, type PerspectiveCamera } from 'three';
import type { Fighter } from '../combat/fighter.ts';
import { CHARACTER } from '../config.ts';
import type { Game } from '../game.ts';
import { CONSUMABLES, WEAPONS } from '../items.ts';
import './hud.css';

const ENEMY_BAR_TIME = 5; // seconds after a hit
const MESSAGE_TIME = 3;
const PROMPTS = { remnant: 'Recover your motes', pickup: 'Pick up', beacon: 'Rest', door: 'Open', lift: 'Call the lift' };

function element(parent: HTMLElement, { id = '', className = '', tag = 'div', text = '' }): HTMLElement {
  const el = document.createElement(tag);
  if (id) el.id = id;
  if (className) el.className = className;
  el.textContent = text;
  parent.append(el);
  return el;
}

function createBar(parent: HTMLElement, className: string): (value: number, max: number) => void {
  const bar = element(parent, { className: `bar ${className}` });
  const parts = ['lost', 'fill'].map((name) => element(bar, { className: name, tag: 'i' }));
  return (value, max) => {
    for (const part of parts) part.style.transform = `scaleX(${Math.min(Math.max(value / max, 0), 1)})`;
  };
}

function createMenuView(parent: HTMLElement, game: Game): () => void {
  const box = element(parent, { id: 'menu' });
  let shown: Game['menu'];
  let refresh = () => {};
  return () => {
    const { menu } = game;
    box.hidden = !menu;
    if (menu && menu !== shown) {
      box.replaceChildren();
      const title = element(box, { className: 'title' });
      const rows = menu.items.map((item) => {
        const row = element(box, { className: 'row' });
        element(row, { text: item.label });
        return { item, row, detail: element(row, { className: 'detail' }) };
      });
      element(box, { className: 'help', text: '✕ / E  choose     ○ / Backspace  leave' });
      refresh = () => {
        title.textContent = menu.title();
        rows.forEach(({ item, row, detail }, i) => {
          detail.textContent = item.detail?.() ?? '';
          row.classList.toggle('chosen', i === menu.index);
          row.classList.toggle('off', !(item.enabled?.() ?? true));
        });
      };
    }
    shown = menu;
    if (menu) refresh();
  };
}

/** Everything drawn over the game: health, stamina, tonics, enemy bars, prompts. */
export function createHud(game: Game, camera: PerspectiveCamera): () => void {
  const root = element(document.body, { id: 'hud' });
  const vitals = element(root, { id: 'vitals' });
  const tonics = element(vitals, { id: 'tonics' });
  const setHealth = createBar(vitals, 'health');
  const setStamina = createBar(vitals, 'stamina');
  const prompt = element(root, { id: 'prompt' });
  const motes = element(root, { id: 'motes' });
  const message = element(root, { id: 'message' });
  const quick = element(root, { id: 'quick' });
  const weapon = element(quick, {});
  const item = element(quick, {});
  const updateMenu = createMenuView(root, game);
  const fallen = element(root, { id: 'fallen', text: 'You have fallen' });

  const enemies = game.enemies.map(({ fighter }) => {
    const box = element(root, { className: 'enemy' });
    return { fighter, box, setHealth: createBar(box, 'health'), mark: element(box, { className: 'mark' }) };
  });

  const point = new Vector3();
  function placeAbove(fighter: Fighter, box: HTMLElement): boolean {
    point.copy(fighter.character.object.position).y += CHARACTER.height + 0.25;
    point.project(camera);
    box.style.transform = `translate(${((point.x + 1) / 2) * innerWidth}px, ${((1 - point.y) / 2) * innerHeight}px)`;
    return point.z < 1; // in front of the camera
  }

  return () => {
    const { player } = game;
    setHealth(player.health, player.stats.health);
    setStamina(player.stamina, player.stats.stamina);
    while (tonics.childElementCount < player.stats.tonics) element(tonics, { tag: 'i' });
    [...tonics.children].forEach((el, i) => el.classList.toggle('full', i < player.supplies.tonic));
    prompt.hidden = !game.interaction || !!game.menu;
    if (game.interaction) prompt.textContent = `${PROMPTS[game.interaction]}  ·  ✕ / E`;
    message.textContent = game.message.text;
    message.classList.toggle('shown', game.message.age < MESSAGE_TIME);
    weapon.textContent = WEAPONS[player.weapon].name + (player.twoHanded ? '  ·  both hands' : '');
    const { activeItem, supplies } = game.progress;
    item.textContent = `${CONSUMABLES[activeItem].name} ×${supplies[activeItem]}`;
    motes.textContent = String(game.progress.motes);
    updateMenu();
    fallen.classList.toggle('shown', !player.alive);

    for (const { fighter, box, setHealth, mark } of enemies) {
      const locked = game.target === fighter;
      const wanted = locked || (fighter.sinceHit < ENEMY_BAR_TIME && (fighter.alive || fighter.time < 1));
      box.hidden = !(wanted && placeAbove(fighter, box));
      mark.hidden = !locked;
      setHealth(fighter.health, fighter.stats.health);
    }
  };
}
