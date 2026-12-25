type Action = 'forward' | 'back' | 'left' | 'right' | 'run';

const BINDINGS: Record<string, Action> = {
  KeyW: 'forward',
  KeyS: 'back',
  KeyA: 'left',
  KeyD: 'right',
  ShiftLeft: 'run',
};

/** Turns keyboard and mouse into game actions. Game code never sees key codes. */
export class Input {
  private held = new Set<Action>();
  private look = { x: 0, y: 0 };

  constructor(canvas: HTMLCanvasElement, onCaptureChange: (captured: boolean) => void) {
    addEventListener('keydown', (e) => {
      const action = BINDINGS[e.code];
      if (action) this.held.add(action);
    });
    addEventListener('keyup', (e) => {
      const action = BINDINGS[e.code];
      if (action) this.held.delete(action);
    });
    // Keyup never arrives when the window loses focus, so the character would keep running.
    addEventListener('blur', () => this.held.clear());

    canvas.addEventListener('click', async () => {
      try {
        await canvas.requestPointerLock();
      } catch {
        // The browser refuses for about a second after Esc. The next click works.
      }
    });
    document.addEventListener('pointerlockchange', () =>
      onCaptureChange(document.pointerLockElement === canvas),
    );
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvas) return;
      this.look.x += e.movementX;
      this.look.y += e.movementY;
    });
  }

  isHeld(action: Action): boolean {
    return this.held.has(action);
  }

  /** -1, 0 or 1 */
  axis(negative: Action, positive: Action): number {
    return Number(this.isHeld(positive)) - Number(this.isHeld(negative));
  }

  /** Mouse movement in pixels since the last call. */
  takeLook(): { x: number; y: number } {
    const look = this.look;
    this.look = { x: 0, y: 0 };
    return look;
  }
}
