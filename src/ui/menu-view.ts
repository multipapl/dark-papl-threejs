import type { Menu, Panel } from '../core/menu.ts';
import { arc, createIcon, element, onChange } from './dom.ts';

const MARKS = { better: '▲', worse: '▼' };

/** Draws whatever menu is open: the list on the left, the chosen thing on the right. */
export function createMenuView(parent: HTMLElement): (menu: Menu | undefined) => void {
  const box = element(parent, { id: 'menu' });
  box.inert = true;
  let refresh = () => {};
  const open = onChange<Menu | undefined>((menu) => {
    box.inert = !menu;
    box.classList.toggle('shown', !!menu);
    if (!menu) return;
    box.classList.toggle('beacon', menu.pauses);
    box.replaceChildren();
    const title = element(box, { className: 'title' });
    const body = element(box, { className: 'body' });
    const list = element(body, { className: 'list' });
    const rows = menu.items.map((item, i) => {
      if (item.group) element(list, { className: 'group', text: item.group });
      const row = element(list, { className: 'row' });
      const icon = item.icon ? createIcon(row) : undefined;
      const caption = item.icon ? element(row, { className: 'caption' }) : row;
      element(caption, { className: 'label', text: item.label });
      const detail = element(caption, { className: 'detail' });
      const write = onChange<string>((text) => (detail.textContent = text));
      const chosen = onChange<boolean>((on) => row.classList.toggle('chosen', on));
      const off = onChange<boolean>((on) => row.classList.toggle('off', on));
      return () => {
        icon?.(item.icon?.());
        write(item.detail?.() ?? '');
        chosen(i === menu.index);
        off(!(item.enabled?.() ?? true));
      };
    });
    const side = menu.items.some((item) => item.panel) ? element(body, { className: 'panel' }) : undefined;
    const showPanel = side ? createPanel(side) : undefined;
    const help = element(box, { className: 'help' });
    element(help, { className: 'button', text: '×' });
    element(help, { className: 'key', text: '/ E' });
    const confirm = element(help);
    element(help, { className: 'button', text: '○' });
    element(help, { className: 'key', text: '/ Backspace' });
    element(help, { text: 'Back' });
    const setConfirm = onChange<string>((text) => (confirm.textContent = text));
    const setTitle = onChange<string>((text) => (title.textContent = text));
    refresh = () => {
      setTitle(menu.title());
      rows.forEach((update) => update());
      const item = menu.items[menu.index];
      setConfirm(item.confirm ?? 'Choose');
      showPanel?.(item.panel?.());
    };
  });
  return (menu) => {
    open(menu);
    if (menu) refresh();
  };
}

function createPanel(side: HTMLElement): (panel: Panel | undefined) => void {
  const art = element(side, { className: 'art' });
  arc(art);
  const icon = createIcon(art, 'big');
  const change = element(art, { className: 'change' });
  const name = element(side, { className: 'name' });
  const kind = element(side, { className: 'kind' });
  const note = element(side, { className: 'note' });
  const lines = element(side, { className: 'lines' });
  const fill = onChange<string>((data) => {
    const panel: Panel | null = JSON.parse(data);
    side.style.visibility = panel ? '' : 'hidden'; // keeps its room, so the menu does not jump
    if (!panel) return;
    icon(panel.icon);
    change.replaceChildren();
    if (!panel.icon) element(change, { text: panel.name });
    if (panel.change) {
      const values = element(change, { text: `${panel.change.now} → ` });
      element(values, { tag: 'span', text: panel.change.value });
    }
    name.textContent = panel.icon ? panel.name : '';
    kind.textContent = panel.kind ?? '';
    note.textContent = panel.note ?? '';
    lines.replaceChildren();
    const compare = !panel.change && panel.lines?.some((line) => line.now);
    if (compare) {
      const head = element(lines, { className: 'line head' });
      element(head, { text: 'In hand' });
      element(head, { text: panel.lines?.some((line) => line.value) ? 'Preview' : '' });
    }
    for (const { label, value, mark, now } of panel.lines ?? []) {
      const line = element(lines, { className: `line ${mark ?? ''}` });
      element(line, { className: 'label', tag: 'span', text: label });
      if (now) element(line, { className: 'now', text: compare ? now : `${now} →` });
      element(line, { className: 'value', text: value });
      if (compare && mark) element(line, { className: 'mark', text: MARKS[mark] });
    }
  });
  return (panel) => fill(JSON.stringify(panel ?? null));
}
