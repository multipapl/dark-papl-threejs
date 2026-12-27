/** Small helpers for the HTML drawn over the game. */

export function element(parent: HTMLElement, { id = '', className = '', tag = 'div', text = '' } = {}): HTMLElement {
  const el = document.createElement(tag);
  if (id) el.id = id;
  if (className) el.className = className;
  el.textContent = text;
  parent.append(el);
  return el;
}

/** Calls `write` only when the value differs from the last one, so a HUD that runs every frame leaves the DOM alone. */
export function onChange<T>(write: (value: T, previous: T | undefined) => void): (value: T) => void {
  let last: T | undefined;
  return (value) => {
    if (value === last) return;
    write(value, last);
    last = value;
  };
}

// These have a close-up for small places, made by tools/make_icons.py.
const CLOSE_UPS = ['sword', 'axe', 'glaive'];

/** A picture from public/assets/ui. Without the file (it is not in git) the name stands in its place. */
export function createIcon(parent: HTMLElement, className = ''): (id: string | undefined, name?: string) => void {
  const box = element(parent, { className: `icon ${className}` });
  const picture = element(box, { tag: 'img' }) as HTMLImageElement;
  const label = element(box, { tag: 'span' });
  const show = (found: boolean) => {
    picture.hidden = !found;
    label.hidden = found;
  };
  picture.alt = '';
  picture.onerror = () => show(false);
  show(false);
  const setSource = onChange<string | undefined>((id) => {
    show(id !== undefined);
    if (!id) return;
    const file = className !== 'big' && CLOSE_UPS.includes(id) ? `${id}-small` : id;
    picture.src = `${import.meta.env?.BASE_URL ?? '/'}assets/ui/${file}.webp`;
  });
  return (id, name = '') => {
    label.textContent = name;
    setSource(id);
  };
}
