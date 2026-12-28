// Tidies the columns of the owner's board after cards were moved by hand: node tools/board.mjs
// A card stays in the column it lies in and keeps its order; it gets the colour of the column, a height that fits its text and even gaps.
// A column pulled wide by hand (Done) is laid in rows instead: a card stays in the row it lies in, and there is always a free place on the right.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FILE = join(import.meta.dirname, '../docs/Board.canvas');
const [PAD, GAP, CARD, ROW_GAP] = [24, 20, 380, 44];
const board = JSON.parse(readFileSync(FILE, 'utf8'));
const columns = board.nodes.filter(({ type }) => type === 'group');
const middle = ({ x, y, width, height }) => [x + width / 2, y + height / 2];
const inside = (card, { x, y, width, height }) => ((cx, cy) => cx > x && cx < x + width && cy > y && cy < y + height)(...middle(card));

// shortcut: the height is guessed from the number of letters, measure it in Obsidian if cards get tables
const lines = (text, letters) => Math.max(1, Math.ceil(text.replace(/[*`]/g, '').length / letters));
function fit({ text, width, height }) {
  if (text === undefined || text.includes('![[')) return height; // a picture: only Obsidian knows how tall it is
  const wide = (width - 40) / 340;
  return text.split('\n').reduce((sum, line) => sum + (line.startsWith('### ') ? 30 * lines(line.slice(4), 28 * wide) : line ? 24 * lines(line, 43 * wide) : 12), 0) + (text.includes('\n') ? 56 : 42);
}

function layRows(column, cards) {
  const rows = [];
  for (const card of cards) {
    const shared = ([first]) => Math.min(first.y + first.height, card.y + card.height) - Math.max(first.y, card.y);
    const row = rows.find((cards) => shared(cards) > Math.min(cards[0].height, card.height) / 2);
    if (row) row.push(card);
    else rows.push([card]);
  }
  let y = column.y + PAD;
  for (const row of rows) {
    row.sort((a, b) => a.x - b.x).forEach((card, i) => Object.assign(card, { x: column.x + PAD + i * (CARD + GAP), width: CARD }));
    const height = Math.max(...row.map(fit));
    for (const card of row) Object.assign(card, { y, height: card.text?.includes('![[') ? card.height : height });
    y += height + ROW_GAP;
  }
  column.width = 2 * PAD + (Math.max(0, ...rows.map((row) => row.length)) + 1) * (CARD + GAP) - GAP;
  column.height = y - ROW_GAP + PAD - column.y;
}

let tallest = 0;
const isWide = ({ width }) => width > 2 * CARD;
for (const column of columns) {
  let y = column.y + PAD;
  const cards = board.nodes.filter((node) => node.type !== 'group' && inside(node, column)).sort((a, b) => a.y - b.y);
  for (const card of cards) {
    if (column.color) card.color = column.color;
    else delete card.color;
  }
  if (isWide(column)) {
    layRows(column, cards);
    continue;
  }
  for (const card of cards) {
    Object.assign(card, { x: column.x + PAD, width: column.width - 2 * PAD });
    Object.assign(card, { y, height: fit(card) });
    y += card.height + GAP;
  }
  tallest = Math.max(tallest, y - GAP + PAD - column.y);
}
for (const column of columns) if (!isWide(column)) column.height = tallest;
writeFileSync(FILE, JSON.stringify(board, null, '\t'));
