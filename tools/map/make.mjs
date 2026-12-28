// The visual map of the game for the owner's Obsidian vault: node tools/map/make.mjs [part of a picture's name, to film only those | numbers]
// Numbers come from the code, pictures and films from the real models and moves. Writes docs/Карта.canvas and docs/images/карта/.
// Cards already on the map keep the place and size the owner gave them, and cards the owner added stay.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const ROOT = join(import.meta.dirname, '../..');
const [IMAGES, MAP] = [join(ROOT, 'docs/images/карта'), join(ROOT, 'docs/Карта.canvas')];
const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const [PORT, DEBUG_PORT] = [5270, 9470];
const only = process.argv[2];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
mkdirSync(IMAGES, { recursive: true });

// What the code cannot say. A new weapon works without a row here.
const WEAPON_TEXT = {
  sword: ['врівноважений', 'є зі старту'],
  thorn: ['швидкий і короткий, найкращий для бекстабу', 'над багаттям'],
  maul: ['найповільніший, збиває будь-кого', 'у підземеллі'],
  axe: ['важкі удари, довге руківʼя', 'під верхнім поверхом майстерні'],
  glaive: ['найдовша, слабкий бекстаб', 'під дзвоном'],
};
const SWINGS = { series: 'серія', strong: 'сильний', running: 'з бігу', rolling: 'з перекату' };
const MOVES = {
  roll: 'Перекат', backstep: 'Крок назад', block: 'Блок', parry: 'Парирування і добивання', backstab: 'Бекстаб',
  drink: 'Тонік', throw: 'Кидок осколка', rest: 'Відпочинок', death: 'Смерть ворога',
};
const ENEMIES = {
  sword: { title: 'Вартовий з мечем', body: 'hood' }, maul: { title: 'Вартовий з молотом', body: 'charcoal' },
  axe: { title: 'Вартовий із сокирою', body: 'hood' }, glaive: { title: 'Вартовий з бердишем', body: 'hood' },
};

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
  await shoot('Манекен', { move: 'stand', body: 'paper', kind: 'dummy' });
  if (wanted('Bell Foundry')) {
    const url = await run('stage.overview()');
    writeFileSync(join(IMAGES, 'level.jpg'), Buffer.from(url.split(',')[1], 'base64'));
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', join(IMAGES, 'level.jpg'), '-q:v', '80', image('Bell Foundry')]);
    rmSync(join(IMAGES, 'level.jpg'));
  }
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
const num = (value, digits = 0) => value.toFixed(digits).replace('.', ',').replace(/,0+$/, '');
const card = (key, node) => nodes.push({ id: `map-${createHash('sha1').update(key).digest('hex').slice(0, 12)}`, ...node });
const text = (key, x, y, width, height, lines, color) => card(key, { type: 'text', text: lines.join('\n'), x, y, width, height, ...(color && { color }) });
const show = (name, x, y, width, height) => card(name, { type: 'file', file: `images/карта/${name}.webp`, x, y, width, height });
const group = (label, x, y, width, height, color) => nodes.unshift({ id: `map-group-${createHash('sha1').update(label).digest('hex').slice(0, 8)}`, type: 'group', label, x, y, width, height, ...(color && { color }) });
const table = ([first, ...rows]) => [first, ['---', '---'], ...rows].map(([label, value]) => `| ${label} | ${value} |`);

const [W, H, GAP] = [400, 320, 30]; // of a film
const ROW = H + 60;
let y = 0;
for (const { id, name, light, strong, charged, critical, reach, chain } of data.weapons) {
  const [note, where] = WEAPON_TEXT[id] ?? ['', ''];
  show(id, 0, y, 200, H);
  text(`weapon ${id}`, 200 + GAP, y, 420, H + 75, [`## ${name}`, `${note}. *Де: ${where}*`, '', ...table([
    ['', 'легкий / сильний'],
    ['Шкода', `${num(light.damage)} / ${num(strong.damage)}, заряджений ${num(charged)}`],
    ['Бекстаб', num(critical)],
    ['Збиває стійкість', `${num(light.poise)} / ${num(strong.poise)}`],
    ['Витрата сил', `${num(light.stamina)} / ${num(strong.stamina)}`],
    ['До удару, с', `${num(light.windup, 2)} / ${num(strong.windup, 2)}`],
    ['Дістає, м', num(reach, 1)],
    ['Ударів у серії', chain],
  ])]);
  Object.values(SWINGS).forEach((title, i) => show(`${name}, ${title}`, 650 + GAP + i * (W + GAP), y, W, H));
  y += ROW + 30;
}
const WIDE = 650 + GAP + 4 * (W + GAP) - GAP;
group('Зброя', -40, -50, WIDE + 80, y + 40, '2');

// The hero, and what the stats do and do not do yet.
let top = y + 120;
const { player, levels, sentry, enemy, dummy, tonic, shard } = data;
text('hero', 0, top, 560, 330, ['## Герой', ...table([
  ['Здоровʼя', `${player.health}, +${levels.healthPerLevel} за рівень Body`],
  ['Сили (stamina)', `${player.stamina}, +${levels.staminaPerLevel} за рівень Breath`],
  ['Шкода', `100%, +${num(levels.damagePerLevel * 100)}% за рівень Force`],
  ['Швидкість', `${num(player.moveSpeed, 1)} м/с, спринт ${num(player.sprintSpeed, 1)}`],
  ['Рівень коштує', `${levels.baseCost} motes, кожен наступний у ${num(levels.costGrowth, 2)} раза дорожчий`],
])]);
text('stats missing', 560 + GAP, top, 560, 330, ['## Чого в статах ще нема', '- скейлінг: Force додає однаково будь-якій зброї', '- вимоги до зброї', '- кровотеча, отрута та інші статуси', '- типи шкоди: рубана, колота, вогонь', '- броня і вага', '- прокачка самої зброї'], '1');
[['tonic', `## Тонік\nЛікує ${tonic.heal}. ${player.tonics} штуки, наповнюється біля багаття.`], ['shard', `## Осколок\nКидок, шкода ${shard.damage}. На рівні лежить ${marks.filter((m) => m.consumable === 'shard').reduce((sum, m) => sum + m.count, 0)}, іноді випадає з ворога.`], ['motes', '## Motes\nВалюта з убитих. Губиш, коли вмираєш, і можеш підібрати на тому ж місці.']].forEach(([id, words], i) => {
  const x = 1150 + GAP + i * 420;
  show(id, x, top, 180, 180);
  text(`item ${id}`, x, top + 200, 370, 130, [words]);
});
group('Стати і предмети', -40, top - 50, WIDE + 80, 420, '6');

top += 330 + 160;
const kinds = Object.entries(ENEMIES);
kinds.forEach(([weapon, { title }], i) => {
  const x = i * (W + GAP);
  const here = (m) => m.marker === 'enemy' && m.kind === 'sentry' && m.weapon === weapon;
  const throwers = count((m) => here(m) && m.shards > 0);
  show(title, x, top, W, H);
  text(`enemy ${weapon}`, x, top + H + 20, W, 110, [`### ${title}`, `На рівні: ${count(here)}${throwers ? `, з них кидають осколки: ${throwers}` : ''}`]);
});
show('Манекен', kinds.length * (W + GAP), top, W, H);
text('enemy dummy', kinds.length * (W + GAP), top + H + 20, W, 110, ['### Манекен', `${dummy.health} здоровʼя, не бʼється. Для тренування.`]);
text('sentry', 0, top + H + 160, WIDE, 150, ['## Вид ворога поки один: вартовий',
  `${sentry.health} здоровʼя, дає ${sentry.motes} motes, ходить ${num(sentry.moveSpeed, 1)} м/с. Бачить на ${enemy.sight} м, чує біг за ${num(enemy.hearing, 1)} м. Замахується у ${num(sentry.windup, 1)} раза повільніше за тебе. Різняться лише зброєю і кольором, власного імені не мають.`]);
group('Вороги', -40, top - 50, WIDE + 80, H + 400, '1');

top += H + 350 + 140;
Object.values(MOVES).forEach((title, i) => show(title, (i % 5) * (W + GAP), top + Math.floor(i / 5) * ROW, W, H));
group('Рухи, спільні для всіх', -40, top - 50, WIDE + 80, 2 * ROW + 40, '5');

top += 2 * ROW + 130;
show('Bell Foundry', 0, top, 1200, 800);
text('level', 1200 + GAP, top, 560, 340, ['## Bell Foundry', 'Рівень поки один, без арту.', '', ...table([
  ['Ворогів', count((m) => m.marker === 'enemy' && m.kind !== 'dummy')], ['Багать', count((m) => m.marker === 'beacon')],
  ['Дверей', count((m) => m.marker === 'door')], ['Ліфтів', count((m) => m.marker === 'lift')], ['Предметів', count((m) => m.marker === 'pickup')],
])]);
group('Світ', -40, top - 50, WIDE + 80, 900, '4');

const old = existsSync(MAP) ? JSON.parse(readFileSync(MAP, 'utf8')) : { nodes: [], edges: [] };
const kept = new Map(old.nodes.map((node) => [node.id, node]));
const drawn = nodes.map((node) => {
  const was = kept.get(node.id);
  return was ? { ...node, x: was.x, y: was.y, width: was.width, height: was.height } : node;
});
writeFileSync(MAP, JSON.stringify({ nodes: [...drawn, ...old.nodes.filter(({ id }) => !id.startsWith('map-'))], edges: old.edges }, null, '\t'));
console.log(drawn.length, 'cards');
await stop(0);
