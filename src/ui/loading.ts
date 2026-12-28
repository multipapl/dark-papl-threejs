import { DefaultLoadingManager } from 'three';

// The screen itself stands in index.html, so it is there before any code.
const box = document.querySelector<HTMLElement>('#loading')!;
const [line, note] = ['p', 'small'].map((tag) => box.querySelector<HTMLElement>(tag)!);
const failed = new Set<string>(); // some loaders tell it twice
let busy = false;
DefaultLoadingManager.onStart = () => void (busy = true);
DefaultLoadingManager.onLoad = () => void (busy = false);
DefaultLoadingManager.onError = (file) => void failed.add(file);

/** Waits until no model, picture or sound is on its way. */
export async function allLoaded(): Promise<void> {
  while (busy) await new Promise((done) => setTimeout(done, 50));
}

/** Asks for a press of anything, then fades away. True when it was the mouse. */
export async function anyButton(): Promise<boolean> {
  box.classList.remove('failed');
  box.classList.add('ready');
  line.textContent = 'Press any button';
  const names = [...failed].map((file) => file.split('/').pop());
  note.textContent = names.length ? `Did not load: ${names.slice(0, 4).join(', ')}${names.length > 4 ? ` and ${names.length - 4} more` : ''}` : '';

  const pressed = new AbortController();
  const { signal } = pressed;
  const byMouse = await new Promise<boolean>((done) => {
    addEventListener('mousedown', () => done(true), { signal });
    // After Escape alone the browser lets no sound start.
    addEventListener('keydown', ({ key, repeat }) => !repeat && key !== 'Escape' && done(false), { signal });
    let released = false; // a button held since before does not count
    const look = () => {
      const down = navigator.getGamepads().some((pad) => pad?.buttons.some((button) => button.pressed));
      if (down && released) done(false);
      released ||= !down;
      if (!signal.aborted) requestAnimationFrame(look);
    };
    look();
  });
  pressed.abort();
  box.classList.add('gone');
  setTimeout(() => box.remove(), 1000);
  return byMouse;
}
