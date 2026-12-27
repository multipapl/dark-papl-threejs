import type { Menu, Panel } from '../core/menu.ts';
import { createIcon, element, onChange } from './dom.ts';

const MARKS = { better: '▲ better', worse: '▼ worse' };

/** Draws whatever menu is open: the list on the left, the chosen thing on the right. */
export function createMenuView(parent: HTMLElement): (menu: Menu | undefined) => void {
  const box = element(parent, { id: 'menu' });
  box.hidden = true;
  let refresh = () => {};
  const open = onChange<Menu | undefined>((menu) => {
    box.hidden = !menu;
    if (!menu) return;
    box.replaceChildren();
    const title = element(box, { className: 'title' });
    const body = element(box, { className: 'body' });
    const list = element(body, { className: 'list' });
    const rows = menu.items.map((item) => {
      if (item.group) element(list, { className: 'group', text: item.group });
      const row = element(list, { className: 'row' });
      const icon = item.icon ? createIcon(row) : undefined;
      element(row, { className: 'label', text: item.label });
      return { item, row, icon, detail: element(row, { className: 'detail' }) };
    });
    const side = menu.items.some((item) => item.panel) ? element(body, { className: 'panel' }) : undefined;
    const showPanel = side ? createPanel(side) : undefined;
    element(box, { className: 'help', text: '✕ / E  choose     ○ / Backspace  leave' });

    const written = rows.map(({ row, detail, icon }) => ({
      title: icon && ((id: string | undefined) => icon(id)),
      detail: onChange<string>((text) => (detail.textContent = text)),
      chosen: onChange<boolean>((on) => row.classList.toggle('chosen', on)),
      off: onChange<boolean>((on) => row.classList.toggle('off', on)),
    }));
    const setTitle = onChange<string>((text) => (title.textContent = text));
    refresh = () => {
      setTitle(menu.title());
      rows.forEach(({ item }, i) => {
        written[i].title?.(item.icon?.());
        written[i].detail(item.detail?.() ?? '');
        written[i].chosen(i === menu.index);
        written[i].off(!(item.enabled?.() ?? true));
      });
      showPanel?.(menu.items[menu.index].panel?.());
    };
  });
  return (menu) => {
    open(menu);
    if (menu) refresh();
  };
}

function createPanel(side: HTMLElement): (panel: Panel | undefined) => void {
  const icon = createIcon(side, 'big');
  const name = element(side, { className: 'name' });
  const kind = element(side, { className: 'kind' });
  const note = element(side, { className: 'note' });
  const lines = element(side, { className: 'lines' });
  const fill = onChange<string>((data) => {
    const panel: Panel | null = JSON.parse(data);
    side.style.visibility = panel ? '' : 'hidden'; // keeps its room, so the menu does not jump
    if (!panel) return;
    icon(panel.icon);
    name.textContent = panel.name;
    kind.textContent = panel.kind ?? '';
    note.textContent = panel.note ?? '';
    lines.replaceChildren();
    for (const { label, value, mark, now } of panel.lines ?? []) {
      const line = element(lines, { className: `line ${mark ?? ''}` });
      element(line, { className: 'label', tag: 'span', text: label });
      element(line, { className: 'value', tag: 'span', text: value });
      element(line, { className: 'mark', tag: 'span', text: mark ? MARKS[mark] : '' });
      element(line, { className: 'now', tag: 'span', text: now === undefined ? '' : `now ${now}` });
    }
  });
  return (panel) => fill(JSON.stringify(panel ?? null));
}
