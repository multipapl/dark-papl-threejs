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

/** A thin scale behind the object, with a separate moving point of light. */
export function arc(parent: HTMLElement) {
  const ring = element(parent, { className: 'arc' });
  ring.innerHTML = `<svg viewBox="0 0 100 100" aria-hidden="true">
    <circle cx="50" cy="50" r="49" fill="none" stroke="currentColor" vector-effect="non-scaling-stroke"/>
    <path fill="currentColor" d="M50 -2l.25 3L50 4l-.25-3Z M-2 50l3-.25L4 50l-3 .25Z M50 96l.25 3L50 102l-.25-3Z M13 13l2.5 2L17 17l-2-1.5Z"/>
  </svg>`;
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
  const setName = onChange<string>((text) => (label.textContent = text));
  return (id, name = '') => {
    setName(name);
    setSource(id);
  };
}
