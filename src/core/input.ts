type Button = 'dodge';

// Both devices drive the same actions. Pad numbers follow the "standard" browser layout.
const BUTTONS: Record<Button, { key: string; pad: number }> = {
  dodge: { key: 'Space', pad: 1 }, // circle
};
const MOVE_KEYS = { left: 'KeyA', right: 'KeyD', forward: 'KeyW', back: 'KeyS' };
const DEADZONE = 0.15;

type Stick = { x: number; y: number };

/** Ignores small stick drift, then rescales so the speed still starts from zero. */
export function applyDeadzone(x: number, y: number): Stick {
  const length = Math.hypot(x, y);
  if (length <= DEADZONE) return { x: 0, y: 0 };
  const scale = Math.min((length - DEADZONE) / (1 - DEADZONE), 1) / length;
  return { x: x * scale, y: y * scale };
}

/** Turns gamepad, keyboard and mouse into game actions. Game code never sees keys or button numbers. */
export class Input {
  private keys = new Set<string>();
  private mouse = { x: 0, y: 0 };
  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement) return; // typing a number in the debug panel
      this.keys.add(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    // Keyup never arrives when the window loses focus, so the character would keep running.
    addEventListener('blur', () => this.keys.clear());

    canvas.addEventListener('click', async () => {
      try {
        await canvas.requestPointerLock();
      } catch {
        // The browser refuses for about a second after Esc. The next click works.
      }
    });
    document.addEventListener('mousemove', (e) => {
      if (document.pointerLockElement !== canvas) return;
      this.mouse.x += e.movementX;
      this.mouse.y += e.movementY;
    });
  }

  /** The browser hides a gamepad until its first button press. */
  private get pad(): Gamepad | undefined {
    return navigator.getGamepads().find((pad) => pad?.mapping === 'standard') ?? undefined;
  }

  /** The player has a mouse captured or a gamepad in hand. */
  get active(): boolean {
    return document.pointerLockElement === this.canvas || this.pad !== undefined;
  }

  isHeld(button: Button): boolean {
    const { key, pad } = BUTTONS[button];
    return this.keys.has(key) || (this.pad?.buttons[pad]?.pressed ?? false);
  }

  /** Movement, x = right, y = forward. A half-tilted stick gives 0.5, keys always give 1. */
  move(): Stick {
    const key = (code: string) => Number(this.keys.has(code));
    const x = key(MOVE_KEYS.right) - key(MOVE_KEYS.left);
    const y = key(MOVE_KEYS.forward) - key(MOVE_KEYS.back);
    if (x || y) return { x, y };
    const axes = this.pad?.axes;
    return axes ? applyDeadzone(axes[0], -axes[1]) : { x: 0, y: 0 };
  }

  /** Right stick, -1..1. It sets a turning speed, unlike the mouse, which gives a distance. */
  lookStick(): Stick {
    const axes = this.pad?.axes;
    return axes ? applyDeadzone(axes[2], axes[3]) : { x: 0, y: 0 };
  }

  /** Mouse movement in pixels since the last call. */
  takeMouse(): { x: number; y: number } {
    const mouse = this.mouse;
    this.mouse = { x: 0, y: 0 };
    return mouse;
  }
}
