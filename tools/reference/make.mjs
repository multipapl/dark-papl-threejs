// The same views of the level in the game and in Cycles, 3840x2160, to bring the first near to the second.
//   node tools/reference/make.mjs game <folder> [view,view]     pictures of the game, and where its camera stood (cameras.json)
//   node tools/reference/make.mjs cycles <folder> [view,view]   the same from Cycles, after `game` into the same folder
// Vite allows one server for a project. With one already running say where: GAME=http://localhost:5173 node tools/reference/make.mjs …
// Then `tools/steps.mjs` puts a folder on the owner's board.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const LEVEL = 'bell-foundry';
// Where the player stands, what they face, how far the camera looks down and how far it is turned aside.
const VIEWS = {
  beacon: { at: [-2, 0, -1], to: [-4, 2.2], pitch: 0.24, aside: 0.3 },
  yard: { at: [-5, 0, -9], to: [2, -24], pitch: 0.3 },
  workshop: { at: [21.6, 0, -11.5], to: [19.5, -20], pitch: 0.2 },
  undercroft: { at: [3.5, -6, -13.2], to: [-4, -22], pitch: 0.2 },
  bridge: { at: [-20.9, 12, -7.5], to: [-22.5, -20], pitch: 0.12 },
  fight: { at: [3.3, 0, -11.6], to: [1.5, -12.4], pitch: 0.2, aside: 0.55 },
  quarters: { at: [3, 6, -2], to: [-5, 3], pitch: 0.2 },
  tower: { at: [-15, -6, -27], to: [-20, -31], pitch: 0.15 },
  terrace: { at: [3.5, 12, 4], to: [-3, -10], pitch: 0.3 },
  upper: { at: [24.8, 6, -24], to: [25, -8], pitch: 0.15 },
};

const ROOT = join(import.meta.dirname, '../..');
const [kind, folder, which = Object.keys(VIEWS).join()] = process.argv.slice(2);
if (!['game', 'cycles'].includes(kind) || !folder || which.split(',').some((name) => !VIEWS[name])) throw new Error('Read the first lines of this file');
const out = resolve(folder);
const CAMERAS = join(out, 'cameras.json');
mkdirSync(out, { recursive: true });

if (kind === 'cycles') {
  const [{ SKY, SUN }, { BEACON }] = await Promise.all([import('../../src/config.ts'), import('../../src/world/beacon.ts')]);
  // All the light that is not in the .blend.
  const light = {
    sun: { elevation: SUN.elevation, azimuth: SUN.azimuth, color: SUN.color, intensity: SUN.intensity },
    sky: { zenith: SKY.zenith, horizon: SKY.horizon, depths: SKY.depths, ambient: SUN.ambient },
    fire: { color: BEACON.lightColor, intensity: BEACON.lightIntensity, position: BEACON.lightPos },
  };
  const env = { ...process.env, LIGHT: JSON.stringify(light), OUT: out, VIEWS: which };
  execFileSync('sh', ['-c', `. tools/env.sh; blender assets-src/environment/${LEVEL}/${LEVEL}.blend --python tools/reference/cycles.py`, 'tools/reference'], { cwd: ROOT, env, stdio: 'inherit' });
  process.exit();
}

const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const [PORT, DEBUG_PORT] = [5272, 9472];
const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
const profile = mkdtempSync(join(tmpdir(), 'reference-chrome-'));
const game = process.env.GAME ?? `http://localhost:${PORT}`;
const vite = process.env.GAME ? undefined : spawn(process.execPath, [join(ROOT, 'node_modules/vite/bin/vite.js'), '--port', String(PORT), '--strictPort'], { cwd: ROOT, stdio: ['ignore', 'ignore', 'inherit'] });
const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${DEBUG_PORT}`, `--user-data-dir=${profile}`, '--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--mute-audio', 'about:blank'], { stdio: 'ignore' });
const stop = async (code) => {
  vite?.kill();
  chrome.kill();
  await sleep(500);
  try { rmSync(profile, { recursive: true, force: true }); } catch {} // Chrome may still hold a file
  process.exit(code);
};
vite?.on('exit', (code) => code && stop(1));
setTimeout(() => { console.error('timeout'); stop(1); }, 120000);

let page;
while (!page) {
  await sleep(250);
  page = await fetch(`http://127.0.0.1:${DEBUG_PORT}/json`).then((r) => r.json()).then((list) => list.find((tab) => tab.type === 'page')).catch(() => undefined);
}
const socket = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((done) => (socket.onopen = done));
const waiting = new Map();
const broken = []; // shaders: the game goes on without them, only the picture is wrong
socket.onmessage = ({ data }) => {
  const message = JSON.parse(data);
  waiting.get(message.id)?.(message.result);
  const said = message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error' ? message.params.args.map(({ value, description }) => value ?? description).join(' ') : '';
  if (said.includes('Shader Error')) broken.push(said);
};
let calls = 0;
const send = (method, params = {}) => new Promise((done) => { waiting.set(++calls, done); socket.send(JSON.stringify({ id: calls, method, params })); });
const run = async (expression) => {
  const { result, exceptionDetails } = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
};

try {
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 2560, height: 1440, deviceScaleFactor: 1.5, mobile: false }); // the owner's screen
  while (!(await fetch(game).catch(() => undefined))) await sleep(200);
  await send('Page.navigate', { url: game });
  while (!(await run(`!!document.querySelector('.lil-gui') && performance.getEntriesByType('resource').some((entry) => entry.name.includes('/src/game.ts'))`))) await sleep(200);
  // The game keeps nothing on `window`: take hold of it where it steps, and of the camera where it follows. Vite adds a query to the names of files.
  while (!(await run(`!!document.querySelector('#loading.ready')`))) await sleep(100);
  await run(`(async () => {
    const load = (file) => import(performance.getEntriesByType('resource').map((entry) => entry.name).find((name) => name.includes(file)));
    const [{ CHEATS, PICTURE }, { FollowCamera }, { Game }, { Environment }] = await Promise.all(['/src/config.ts', '/src/core/follow-camera.ts', '/src/game.ts', '/src/world/environment.ts'].map(load));
    CHEATS.passiveEnemies = CHEATS.invincible = true;
    PICTURE.eyesTime = 0.01; // nobody waits here for the eyes to get used to a place
    const { follow } = FollowCamera.prototype, { step } = Game.prototype, { render } = Environment.prototype;
    Environment.prototype.render = function (...given) { render.apply(this, given); window.exposure = this.renderer.toneMappingExposure; };
    FollowCamera.prototype.follow = function (...given) { window.view = this; Object.assign(this, window.aim, { recenterYaw: undefined }); follow.apply(this, given); };
    Game.prototype.step = function (dt) { window.game = this; return step.call(this, dt); };
    document.head.append(Object.assign(document.createElement('style'), { textContent: 'body > *:not(canvas) { display: none !important }' }));
  })()`);
  for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, code: 'Enter', key: 'Enter' }); // "Press any button"
  while (!(await run('!!(window.game && window.view)'))) await sleep(100);
  const cameras = existsSync(CAMERAS) ? JSON.parse(readFileSync(CAMERAS, 'utf8')) : {};
  for (const name of which.split(',')) {
    const { at, to, pitch, aside = 0 } = VIEWS[name];
    const yaw = Math.atan2(to[0] - at[0], to[1] - at[2]);
    await run(`game.player.reset(${JSON.stringify(at)}, ${yaw}); window.aim = { yaw: ${yaw + Math.PI + aside}, pitch: ${pitch} };`);
    await sleep(1000);
    cameras[name] = await run('({ matrix: view.camera.matrixWorld.elements.slice(), fov: view.camera.fov, exposure: window.exposure })');
    const { data } = await send('Page.captureScreenshot', { format: 'jpeg', quality: 93 });
    writeFileSync(join(out, `${name}.jpg`), Buffer.from(data, 'base64'));
    console.log(name);
  }
  writeFileSync(CAMERAS, JSON.stringify(cameras));
  if (broken.length) throw new Error(`${broken.length} shaders do not compile\n${broken.join('\n')}`);
} catch (error) {
  console.error(error);
  await stop(1);
}
await stop(0);
