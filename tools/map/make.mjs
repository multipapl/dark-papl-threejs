// The visual map of the game for the owner's Obsidian vault: node tools/map/make.mjs [part of a picture's name, to film only those | numbers]
// Numbers come from the code, pictures and films from the real models and moves. Writes docs/Map.canvas and docs/images/map/.
// Cards already on the map keep the place and size the owner gave them, and cards the owner added stay.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '../..');
const [IMAGES, SOUNDS, MAP] = [join(ROOT, 'docs/images/map'), join(ROOT, 'docs/sounds'), join(ROOT, 'docs/Map.canvas')];
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const [PORT, DEBUG_PORT] = [5270, 9470];
const only = process.argv[2];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
mkdirSync(IMAGES, { recursive: true });

// What the code cannot say. A new weapon works without a row here.
const WEAPON_TEXT = {
  sword: ['balanced', 'from the start'], thorn: ['short, best for backstabs', 'over the beacon'], maul: ['slowest, breaks any stance', 'the undercroft'],
  axe: ['heavy cuts, long handle', 'under the upper floor of the workshop'], glaive: ['longest reach, weak backstab', 'under the bell'],
};
const SWINGS = { series: 'light series', strong: 'strong', running: 'running', rolling: 'after a roll' };
const MOVES = {
  roll: 'Roll', backstep: 'Backstep', block: 'Block', parry: 'Parry and riposte', backstab: 'Backstab',
  drink: 'Tonic drink', throw: 'Shard throw', rest: 'Rest at a beacon', death: 'Death of an enemy',
};
const CHARACTERS = {
  mannequin: ['Hero', 'player', 'The player.'], hood: ['Hood', 'sentry', 'Body of a sentry.'], charcoal: ['Charcoal', 'sentry', 'Body of a sentry.'], paper: ['Paper', 'dummy', 'Body of the training dummy.'],
};
const ENEMIES = {
  sword: { title: 'Sentry with a sword', body: 'hood' }, maul: { title: 'Sentry with a maul', body: 'charcoal' },
  axe: { title: 'Sentry with an axe', body: 'hood' }, glaive: { title: 'Sentry with a bardiche', body: 'hood' },
};
// The sounds worth judging, by their names in src/audio.ts. Steps, landings, the fire and the wind are left out.
const KEY_SOUNDS = {
  kill: ['Enemy dies', 'Together with a quieter body fall.'], deathCollapse: ['Body fall', 'All there is when you die.'],
  beaconRest: ['Rest at a beacon', 'When you sit down.'], motes: ['Motes recovered', 'Back at the place you died.'],
  swingSword: ['Blade swing', 'Every weapon but the maul, in another pitch.'], swingHammer: ['Maul swing', ''],
  hitSlash: ['Blade hits a body', 'Also a shard.'], hitBlunt: ['Maul hits a body', ''], hitCritical: ['Critical', 'Backstab and riposte.'],
  blockShield: ['Shield block', ''], guardBreak: ['Guard broken', ''], parryDeflect: ['Parry', ''], clash: ['Blades clash', 'Lower when one is heavy.'],
  tonic: ['Tonic drink', ''], pickup: ['Pickup', ''], doorOpen: ['Door', ''],
};
// Keys to press in the running game before each picture, and how long to wait after them.
const SCREENS = { 'Beacon menu': ['KeyE', 3500], HUD: [undefined, 500], 'Equipment menu': ['KeyI', 700] };

// ---- the browser
const profile = mkdtempSync(join(tmpdir(), 'map-chrome-'));
const vite = spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: 'ignore' });
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
const stop = async (code) => {
  vite.kill();
  chrome.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {} // Chrome may still hold a file
  process.exit(code);
};
setTimeout(() => { console.error('timeout'); stop(1); }, 240000);

let page;
for (let i = 0; i < 80 && !page; i++) {
  await sleep(250);
  page = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`).then((r) => r.json()).then((list) => list.find((tab) => tab.type === 'page')).catch(() => undefined);
}
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((done) => (socket.onopen = done));
const waiting = new Map();
socket.onmessage = ({ data }) => { const message = JSON.parse(data); waiting.get(message.id)?.(message.result); };
let calls = 0;
const send = (method, params = {}) => new Promise((done) => { waiting.set(++calls, done); socket.send(JSON.stringify({ id: calls, method, params })); });
const run = async (expression) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
};

const image = (name) => join(IMAGES, `${name}.webp`);
const wanted = (name) => !existsSync(image(name)) || only === undefined || name.includes(only);
async function shoot(name, spec) {
  if (!wanted(name)) return;
  const frames = await run(`stage.film(${JSON.stringify(spec)})`);
  const folder = mkdtempSync(join(tmpdir(), 'map-'));
  frames.forEach((url, i) => writeFileSync(join(folder, `${String(i).padStart(4, '0')}.jpg`), Buffer.from(url.split(',')[1], 'base64')));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-framerate', '15', '-i', join(folder, '%04d.jpg'), '-c:v', 'libwebp', '-loop', '0', '-q:v', '60', image(name)]);
  rmSync(folder, { recursive: true });
  console.log(name, frames.length, 'frames');
}

function still(name, url) {
  const file = join(IMAGES, 'still.jpg');
  writeFileSync(file, Buffer.from(url.slice(url.indexOf(',') + 1), 'base64'));
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-q:v', '80', image(name)]);
  rmSync(file);
}

/** The interface, in the game itself: standing at a beacon with every weapon, in a browser of its own, so no save is touched. */
async function screens() {
  const save = { version: 3, motes: 300, beacon: 0, weapons: data.weapons.map(({ id }) => id), slots: ['sword', 'axe'], supplies: { tonic: 4, shard: 6 } };
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 900, deviceScaleFactor: 1, mobile: false });
  await run(`localStorage.setItem('save', ${JSON.stringify(JSON.stringify(save))})`);
  await send('Page.navigate', { url: `http://localhost:${PORT}/` });
  await sleep(6000);
  await run(`document.head.append(Object.assign(document.createElement('style'), { textContent: '.lil-gui, #hint { display: none !important }' }))`);
  const press = async (code, hold = 80) => {
    for (const type of ['keyDown', 'keyUp']) {
      await send('Input.dispatchKeyEvent', { type, code, key: code.replace('Key', '').toLowerCase() });
      await sleep(hold);
    }
  };
  for (const [name, [code, wait]] of Object.entries(SCREENS)) {
    if (code) await press(code);
    else await press('KeyW', 900); // off the wall behind the beacon, the camera has no room there
    await sleep(wait);
    still(name, `,${(await send('Page.captureScreenshot', { format: 'jpeg', quality: 90 })).data}`);
    if (code) await press('Backspace');
    if (code) await sleep(2500);
  }
}

let data;
try {
  for (let i = 0; i < 60 && !(await fetch(`http://localhost:${PORT}/`).catch(() => undefined)); i++) await sleep(250);
  await send('Page.navigate', { url: `http://localhost:${PORT}/src/config.ts` }); // any page of the server that is not the game
  await sleep(500);
  await run(`import('/tools/map/stage.ts').then((stage) => { window.stage = stage; })`);
  data = await run('stage.numbers()');
  for (const { id, name } of data.weapons) for (const [move, title] of Object.entries(SWINGS)) await shoot(`${name}, ${title}`, { move, weapon: id });
  for (const [move, title] of Object.entries(MOVES)) await shoot(title, { move, weapon: move === 'death' ? 'maul' : 'sword' });
  for (const [weapon, { title, body }] of Object.entries(ENEMIES)) await shoot(title, { move: 'strong', weapon, body, kind: 'sentry' });
  for (const [body, [title, kind]] of Object.entries(CHARACTERS)) await shoot(title, { move: 'turn', body, kind });
  if (wanted('Bell Foundry')) still('Bell Foundry', await run('stage.overview()'));
  if (Object.keys(SCREENS).some(wanted)) await screens();
} catch (error) {
  console.error(error);
  await stop(1);
}
for (const icon of [...data.weapons.map(({ id }) => id), 'tonic', 'shard', 'shield', 'motes']) copyFileSync(join(ROOT, `public/assets/ui/${icon}.webp`), join(IMAGES, `${icon}.webp`));

// ---- who and what stands in the level
const glb = readFileSync(join(ROOT, 'public/assets/environment/bell-foundry.glb'));
const marks = JSON.parse(glb.subarray(20, 20 + glb.readUInt32LE(12))).nodes.map(({ extras }) => extras).filter((extras) => extras?.marker);
const count = (test) => marks.filter(test).length;

// ---- the map
const nodes = [];
const num = (value, digits = 0) => String(+value.toFixed(digits));
const hash = (key) => createHash('sha1').update(key).digest('hex').slice(0, 12);
const card = (key, node) => nodes.push({ id: `map-${hash(key)}`, ...node });
const text = (key, x, y, width, height, lines, color) => card(key, { type: 'text', text: lines.join('\n'), x, y, width, height, ...(color && { color }) });
const show = (name, x, y, width, height) => card(name, { type: 'file', file: `images/map/${name}.webp`, x, y, width, height });
const table = ([head, ...rows]) => [head, head.map(() => '---'), ...rows].map((row) => `| ${row.join(' | ')} |`);

const [W, H, GAP] = [400, 320, 30]; // of a film
const [ROW, WIDE] = [H + 60, 680 + 4 * (400 + 30) - 30];
const at = (column) => column * (W + GAP);
let top = 0;
/** A framed part of the map: `fill` puts its cards from `top` down and returns how tall they are. */
const section = (label, color, fill) => {
  const tall = fill();
  nodes.unshift({ id: `map-group-${hash(label)}`, type: 'group', label, x: -40, y: top - 50, width: WIDE + 80, height: tall + 90, color });
  top += tall + 170;
};
const { player, levels, sentry, enemy, dummy, tonic, shard, parry, combat } = data;

section('Characters', '6', () => {
  Object.values(CHARACTERS).forEach(([title, , words], i) => {
    show(title, at(i), top, W, H);
    text(`character ${title}`, at(i), top + H + 20, W, 100, [`### ${title}`, words]);
  });
  text('characters', at(4), top, WIDE - at(4), H, ['## All placeholders', 'One skeleton for everybody, so every move works on every body.']);
  return H + 120;
});

section('Weapons. Numbers are placeholders, nothing is balanced yet', '2', () => {
  const kind = (time) => (time < 0.9 ? 'Light' : time > 1.1 ? 'Heavy' : 'Medium');
  data.weapons.forEach(({ id, name, light, strong, charged, critical, reach, chain, time }, i) => {
    const y = top + i * 430;
    const [note, where] = WEAPON_TEXT[id] ?? ['', ''];
    const blows = [light, strong, charged];
    show(id, 0, y, 200, 200);
    text(`weapon ${id}`, 200 + GAP, y, 420, 410, [`## ${name}`, `**${kind(time)}**, ${note}. *Found: ${where}*`, '', ...table([
      ['', 'Light', 'Strong', 'Charged'],
      ['Damage', ...blows.map(({ damage }) => num(damage))],
      ['Blows to kill a sentry', ...blows.map(({ damage }) => Math.ceil(sentry.health / damage))],
      ['Blows to stagger it', ...blows.map(({ poise }) => Math.floor(sentry.poise / poise) + 1)],
      ['Stamina', ...blows.map(({ stamina }) => num(stamina))],
    ]), '', `Backstab ${num(critical)}. Reach ${num(reach, 1)} m. ${chain} swings in a row.`]);
    Object.values(SWINGS).forEach((title, n) => show(`${name}, ${title}`, 680 + n * (W + GAP), y, W, H));
  });
  return data.weapons.length * 430 - 20;
});

section('Shield and items', '3', () => {
  const things = {
    shield: ['Shield', `The only one, everybody has it. Blocks from the front: ${num(combat.blockCost, 1)} stamina for a point of damage. No stamina left: the guard breaks, open for ${num(combat.guardBreak, 1)} s. You walk at ${num(combat.blockSpeed * 100)}% speed behind it. A parry works for ${num(parry.to - parry.from, 2)} s.`],
    tonic: ['Tonic', `Heals ${tonic.heal}. ${player.tonics} of them, refilled at a beacon.`],
    shard: ['Shard', `Thrown, damage ${shard.damage}. ${marks.filter((m) => m.consumable === 'shard').reduce((sum, m) => sum + m.count, 0)} lie in the level, some drop from enemies.`],
    motes: ['Motes', 'The currency, from kills. Lost on death, they lie there to be picked up once.'],
  };
  Object.entries(things).forEach(([id, [title, words]], i) => {
    show(id, i * 600, top, 180, 180);
    text(`item ${id}`, i * 600 + 200, top, 370, 230, [`## ${title}`, words]);
  });
  return 230;
});

section('Beacon and levels', '3', () => {
  show('Beacon menu', 0, top, 800, 450);
  text('levels', 830, top, 620, 450, ['## Levels', 'Bought at a beacon for motes. Resting heals, refills tonics and brings enemies back.', '', ...table([
    ['', 'Raises', 'At the start', 'Each level'],
    ['Body', 'health', player.health, `+${levels.healthPerLevel}`],
    ['Breath', 'stamina', player.stamina, `+${levels.staminaPerLevel}`],
    ['Force', 'damage of any weapon', '100%', `+${num(levels.damagePerLevel * 100)}%`],
  ]), '', `The first level costs ${levels.baseCost} motes, the 10th ${num(levels.baseCost * levels.costGrowth ** 9)}, the 20th ${num(levels.baseCost * levels.costGrowth ** 19)}. A sentry gives ${sentry.motes}.`]);
  text('not there', 1480, top, WIDE - 1480, 450, ['## Not there yet', '- Weapon scaling: Force helps every weapon the same', '- Weapon requirements', '- Bleeding, poison and other effects', '- Damage types', '- Armour and weight', '- Weapon upgrades'], '1');
  return 450;
});

section('Interface', '5', () => {
  show('HUD', 0, top, 1180, 664);
  show('Equipment menu', 1210, top, WIDE - 1210, 664);
  return 664;
});

section('Enemies', '1', () => {
  Object.entries(ENEMIES).forEach(([weapon, { title }], i) => {
    const here = (m) => m.marker === 'enemy' && m.kind === 'sentry' && m.weapon === weapon;
    const throwers = count((m) => here(m) && m.shards > 0);
    show(title, at(i), top, W, H);
    text(`enemy ${weapon}`, at(i), top + H + 20, W, 110, [`### ${title}`, `${count(here)} in the level${throwers ? `, ${throwers} of them throw shards` : ''}.`]);
  });
  text('sentry', at(4), top, WIDE - at(4), H + 130, ['## One kind so far: the sentry', `${sentry.health} health, gives ${sentry.motes} motes, walks at ${num(sentry.moveSpeed, 1)} m/s. Sees you at ${enemy.sight} m, hears a run at ${num(enemy.hearing, 1)} m. Its wind-up is ${num(sentry.windup, 1)} times slower than yours.`, '', `They differ only in weapon and colour. None of them rolls. The dummy has ${dummy.health} health and never fights.`]);
  return H + 130;
});

section('Moves everybody shares', '5', () => {
  Object.values(MOVES).forEach((title, i) => show(title, at(i % 5), top + Math.floor(i / 5) * ROW, W, H));
  return ROW + H;
});

section('Sounds. Where there are several takes, the game picks one at random', '6', () => {
  rmSync(SOUNDS, { recursive: true, force: true });
  mkdirSync(SOUNDS);
  const start = top;
  let y = top;
  for (const [id, [title, words]] of Object.entries(KEY_SOUNDS)) {
    const { files } = data.sounds[id];
    text(`sound ${id}`, 0, y, W, 100, [`### ${title}`, words]);
    files.forEach((file, i) => {
      const name = `${title}${files.length > 1 ? ` ${i + 1}` : ''}.mp3`;
      linkSync(join(ROOT, 'public/assets/audio', file), join(SOUNDS, name)); // a second name of the same file: takes no space, and deleting it in Obsidian leaves the game's own
      card(`sound ${file}`, { type: 'file', file: `sounds/${name}`, x: at(1 + (i % 4)), y: y + Math.floor(i / 4) * 110, width: W, height: 60 });
    });
    y += Math.max(130, Math.ceil(files.length / 4) * 110 + 20);
  }
  return y - start - 30;
});

section('Test level', '4', () => {
  show('Bell Foundry', 0, top, 900, 600);
  text('level', 930, top, 560, 380, ['## Bell Foundry', 'A blockout for trying things out, not a real location.', '', ...table([
    ['', ''],
    ['Enemies', count((m) => m.marker === 'enemy' && m.kind !== 'dummy')], ['Beacons', count((m) => m.marker === 'beacon')],
    ['Doors', count((m) => m.marker === 'door')], ['Lifts', count((m) => m.marker === 'lift')], ['Pickups', count((m) => m.marker === 'pickup')],
  ])]);
  return 600;
});

const old = existsSync(MAP) ? JSON.parse(readFileSync(MAP, 'utf8')) : { nodes: [], edges: [] };
const kept = new Map(old.nodes.map((node) => [node.id, node]));
const drawn = nodes.map((node) => {
  const was = kept.get(node.id);
  return was ? { ...node, x: was.x, y: was.y, width: was.width, height: was.height } : node;
});
writeFileSync(MAP, JSON.stringify({ nodes: [...drawn, ...old.nodes.filter(({ id }) => !id.startsWith('map-'))], edges: old.edges }, null, '\t'));
console.log(drawn.length, 'cards');
await stop(0);
