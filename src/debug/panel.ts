import { GUI, type Controller } from 'three/addons/libs/lil-gui.module.min.js';
import './panel.css';

const STORAGE_KEY = 'debug-panel';

/**
 * The debug panel frame: look, ` key, change markers, copy and reset.
 * `build` adds the controls. See menu.ts.
 */
export function createPanel(build: (gui: GUI) => void): void {
  const gui = new GUI({ title: 'Debug  [ ` ]', width: 320 });
  gui.add({ copy: () => navigator.clipboard.writeText(describeChanges()) }, 'copy').name('Copy changes');
  gui.add({ reset: () => tunables.forEach((c) => c.setValue(c.initialValue)) }, 'reset').name('Reset all');
  build(gui);

  const tunables = gui.controllersRecursive().filter((c) => !c._disabled && typeof c.getValue() !== 'function');
  const path = (c: Controller) => `${c.parent._title}.${c.property}`;
  const changed = () => tunables.filter((c) => c.getValue() !== c.initialValue);
  const describeChanges = () =>
    changed().map((c) => `${path(c)}: ${c.initialValue} -> ${c.getValue()}`).join('\n') || 'No changes';

  function update() {
    for (const c of tunables) c.domElement.classList.toggle('modified', c.getValue() !== c.initialValue);
    sessionStorage.setItem(STORAGE_KEY, JSON.stringify(Object.fromEntries(changed().map((c) => [path(c), c.getValue()]))));
  }

  // Session storage: tweaks survive the reload after a code edit, but a new tab starts from the code.
  const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? '{}');
  for (const c of tunables) if (path(c) in saved) c.setValue(saved[path(c)]);
  update();
  gui.onChange(update);

  addEventListener('keydown', (e) => {
    if (e.code !== 'Backquote') return;
    gui.show(gui._hidden);
    if (!gui._hidden) document.exitPointerLock();
  });
}
