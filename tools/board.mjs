// Tidies the columns of the owner's board after cards were moved by hand: node tools/board.mjs
// A card stays in the column it lies in and keeps its order; it gets the colour of the column, a height that fits its text and even gaps.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FILE = join(import.meta.dirname, '../docs/Board.canvas');
const [PAD, GAP] = [24, 20];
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

let tallest = 0;
for (const column of columns) {
  let y = column.y + PAD;
  for (const card of board.nodes.filter((node) => node.type !== 'group' && inside(node, column)).sort((a, b) => a.y - b.y)) {
    Object.assign(card, { x: column.x + PAD, width: column.width - 2 * PAD });
    Object.assign(card, { y, height: fit(card) });
    if (column.color) card.color = column.color;
    else delete card.color;
    y += card.height + GAP;
  }
  tallest = Math.max(tallest, y - GAP + PAD - column.y);
}
for (const column of columns) column.height = tallest;
writeFileSync(FILE, JSON.stringify(board, null, '\t'));
