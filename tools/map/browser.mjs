// What the makers of canvases share: a headless Chrome on the project's own dev server, films out of it, and cards that keep their places.
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const CHROME = process.env.CHROME ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe';
export const ROOT = join(import.meta.dirname, '../..');
export const PORT = 5270;
const DEBUG_PORT = 9470;
export const sleep = (ms) => new Promise((done) => setTimeout(done, ms));
export const hash = (key) => createHash('sha1').update(key).digest('hex').slice(0, 12);

/** Films and pictures go to `images`. Those already there are made again only if `only` is a part of their name, or if it is not given. */
export async function openBrowser({ images, only, minutes = 4 }) {
  mkdirSync(images, { recursive: true });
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
  setTimeout(() => { console.error('timeout'); stop(1); }, minutes * 60000);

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
  /** Opens an empty page of the server with everything a module exports in `window.stage`. */
  const openStage = async (module) => {
    for (let i = 0; i < 60 && !(await fetch(`http://localhost:${PORT}/`).catch(() => undefined)); i++) await sleep(250);
    await send('Page.navigate', { url: `http://localhost:${PORT}/src/config.ts` }); // any page of the server that is not the game
    await sleep(500);
    await run(`import('${module}').then((stage) => { window.stage = stage; })`);
  };

  const image = (name) => join(images, `${name}.webp`);
  const wanted = (name) => !existsSync(image(name)) || only === undefined || name.includes(only);
  const written = []; // films are put together while the next ones are played
  const shoot = async (name, spec, rate = 15) => {
    if (!wanted(name)) return;
    const frames = await run(`stage.film(${JSON.stringify(spec)})`);
    const folder = mkdtempSync(join(tmpdir(), 'map-'));
    frames.forEach((url, i) => writeFileSync(join(folder, `${String(i).padStart(4, '0')}.jpg`), Buffer.from(url.split(',')[1], 'base64')));
    const made = promisify(execFile)('ffmpeg', ['-v', 'error', '-y', '-framerate', String(rate), '-i', join(folder, '%04d.jpg'), '-c:v', 'libwebp', '-loop', '0', '-q:v', '60', image(name)])
      .then(() => { rmSync(folder, { recursive: true }); console.log(name, frames.length, 'frames'); });
    made.catch(() => {}); // `filmed` tells about it
    written.push(made);
    if (written.length >= 8) await written[written.length - 8]; // not more than this many at once
  };
  const filmed = () => Promise.all(written);
  return { send, run, stop, openStage, image, wanted, shoot, filmed };
}

/** Writes a canvas. Cards whose id starts with `own` are ours: those already there keep the place and size the owner gave them. All others stay. */
export function writeCanvas(file, own, nodes, edges = []) {
  const old = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { nodes: [], edges: [] };
  const kept = new Map(old.nodes.map((node) => [node.id, node]));
  const drawn = nodes.map((node) => {
    const was = kept.get(node.id);
    return was ? { ...node, x: was.x, y: was.y, width: was.width, height: was.height } : node;
  });
  const theirs = ({ id }) => !id.startsWith(own);
  writeFileSync(file, JSON.stringify({ nodes: [...drawn, ...old.nodes.filter(theirs)], edges: [...edges, ...old.edges.filter(theirs)] }, null, '\t'));
  console.log(drawn.length, 'cards');
}
