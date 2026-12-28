// Progress of a look in pictures: every view is a row, the reference is on the left, each step adds a column to the right.
//   node tools/steps.mjs light                                       lays the board out again
//   node tools/steps.mjs light <name> "<note>" <folder> [suffix]     adds a step from <folder>/<view><suffix>.jpg
// Pictures stay in docs/images/<look>/steps/<NN-name>/, nothing is ever deleted there. A folder that starts with _ is kept but not shown.
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const [look, name, note, from, suffix = ''] = process.argv.slice(2);
if (!look) throw new Error('Say which look, for example: node tools/steps.mjs light');
const docs = new URL('../docs/', import.meta.url);
const root = `images/${look}/steps`;
mkdirSync(new URL(root, docs), { recursive: true });
const steps = () => readdirSync(new URL(root, docs)).filter((dir) => !dir.startsWith('_') && dir !== 'work').sort();

if (name) {
  const number = String(Math.max(-1, ...steps().map((dir) => parseInt(dir))) + 1).padStart(2, '0');
  const files = readdirSync(from).filter((file) => file.endsWith(`${suffix}.jpg`));
  if (!files.length) throw new Error(`No pictures *${suffix}.jpg in ${from}`);
  const to = `${root}/${number}-${name}`;
  mkdirSync(new URL(to, docs));
  for (const file of files) copyFileSync(`${from}/${file}`, new URL(`${to}/${file.slice(0, -4 - suffix.length)}.jpg`, docs));
  writeFileSync(new URL(`${to}/note.md`, docs), `${note}\n`);
}

const [WIDTH, HEIGHT, GAP, HEAD, LABEL] = [960, 540, 40, 190, 300];
const columns = steps();
const views = [...new Set(columns.flatMap((dir) => readdirSync(new URL(`${root}/${dir}`, docs)).filter((file) => file.endsWith('.jpg'))))].sort();
const words = (name) => `${name[0].toUpperCase()}${name.slice(1)}`.replaceAll('-', ' ');
const tall = views.length * (HEIGHT + GAP) - GAP;
const labels = views.map((file, y) => ({ id: `view-${file}`, type: 'text', text: `# ${words(file.slice(0, -4))}`, x: 0, y: y * (HEIGHT + GAP), width: LABEL, height: 100 }));
const nodes = columns.flatMap((dir, i) => {
  // The reference stands apart, then the steps in their order. The last one is how it is now.
  const at = { x: LABEL + GAP * 2 + i * (WIDTH + GAP * 3) + (i ? GAP * 2 : 0), width: WIDTH };
  const color = !i ? '5' : i === columns.length - 1 ? '4' : '3';
  const label = !i ? 'The reference' : i === columns.length - 1 ? 'Now' : `Step ${i - 1}`;
  const text = `# ${words(dir.slice(3))}\n${readFileSync(new URL(`${root}/${dir}/note.md`, docs), 'utf8').trim()}`;
  const pictures = views.flatMap((file, y) =>
    existsSync(new URL(`${root}/${dir}/${file}`, docs)) ? [{ id: `${dir}-${file}`, type: 'file', file: `${root}/${dir}/${file}`, ...at, y: y * (HEIGHT + GAP), height: HEIGHT }] : [],
  );
  const group = { id: `group-${dir}`, type: 'group', label, x: at.x - GAP, y: -HEAD - GAP * 2, width: WIDTH + GAP * 2, height: HEAD + tall + GAP * 3, color };
  return [group, { id: dir, type: 'text', text, ...at, y: -HEAD - GAP, height: HEAD, color }, ...pictures];
}).concat(labels);
const title = `${look[0].toUpperCase()}${look.slice(1)} against Cycles.canvas`;
writeFileSync(new URL(title, docs), JSON.stringify({ nodes, edges: [] }, null, '\t'));
console.log(`${title}: ${columns.length} steps, ${views.length} views`);
