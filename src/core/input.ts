export type Button = 'dodge' | 'sprint' | 'dodgeOrSprint' | 'light' | 'strong' | 'block' | 'parry' | 'lockOn' | 'item' | 'interact' | 'nextWeapon' | 'nextItem' | 'menu' | 'up' | 'down' | 'back';

// Both devices drive the same actions. Pad numbers follow the "standard" browser layout.
const BUTTONS: Record<Button, { key?: string; pad?: number }> = {
  dodge: { key: 'Space' },
  sprint: { key: 'ShiftLeft' },
  dodgeOrSprint: { pad: 1 }, // circle does both: a tap or a hold
  light: { key: 'Mouse0', pad: 5 }, // R1
  strong: { key: 'KeyF', pad: 7 }, // R2
  block: { key: 'Mouse2', pad: 4 }, // L1
  parry: { key: 'KeyC', pad: 6 }, // L2
  lockOn: { key: 'KeyQ', pad: 11 }, // R3
  item: { key: 'KeyR', pad: 2 }, // square
  interact: { key: 'KeyE', pad: 0 }, // cross
  nextWeapon: { key: 'KeyX', pad: 15 }, // d-pad right
  nextItem: { key: 'KeyV', pad: 13 }, // d-pad down
  menu: { key: 'KeyI', pad: 9 }, // options
  up: { key: 'ArrowUp', pad: 12 },
  down: { key: 'ArrowDown', pad: 13 },
  back: { key: 'Backspace', pad: 1 },
};
const NAMES = Object.keys(BUTTONS) as Button[];
const MOVE_KEYS = { left: 'KeyA', right: 'KeyD', forward: 'KeyW', back: 'KeyS' };
const DEADZONE = 0.15;
const FLICK = 0.7;

type Stick = { x: number; y: number };
type ButtonState = { held: boolean; changed: boolean; time: number; muted: boolean };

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
  private tapped = new Set<string>(); // pressed since the last update, even if already released
  private buttons = Object.fromEntries(NAMES.map((n) => [n, { held: false, changed: false, time: 0, muted: false }])) as Record<Button, ButtonState>;
  private mouse = { x: 0, y: 0 };
  private wheel = 0;
  private flickReady = true;
  private flick = 0;
  private stepReady = true;
  private step = 0;
  private canvas: HTMLCanvasElement;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    const press = (code: string) => {
      this.keys.add(code);
      this.tapped.add(code);
    };
    addEventListener('keydown', (e) => {
      if (e.target instanceof HTMLInputElement || e.repeat) return; // typing a number in the debug panel
      press(e.code);
    });
    addEventListener('keyup', (e) => this.keys.delete(e.code));
    // Keyup never arrives when the window loses focus, so the character would keep running.
    addEventListener('blur', () => this.keys.clear());

    canvas.addEventListener('mousedown', (e) => {
      if (this.captured) press(`Mouse${e.button}`);
      else void this.capture();
    });
    addEventListener('mouseup', (e) => this.keys.delete(`Mouse${e.button}`));
    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('wheel', (e) => (this.wheel = Math.sign(e.deltaY)), { passive: true });
    document.addEventListener('mousemove', (e) => {
      if (!this.captured) return;
      this.mouse.x += e.movementX;
      this.mouse.y += e.movementY;
    });
  }

  private async capture(): Promise<void> {
    try {
      await this.canvas.requestPointerLock();
    } catch {
      // The browser refuses for about a second after Esc. The next click works.
    }
  }

  private get captured(): boolean {
    return document.pointerLockElement === this.canvas;
  }

  /** The browser hides a gamepad until its first button press. */
  private get pad(): Gamepad | undefined {
    return navigator.getGamepads().find((pad) => pad?.mapping === 'standard') ?? undefined;
  }

  /** The player has a mouse captured or a gamepad in hand. */
  get active(): boolean {
    return this.captured || this.pad !== undefined;
  }

  /** Call once at the start of every game step. */
  update(dt: number): void {
    const pad = this.pad;
    for (const name of NAMES) {
      const { key, pad: index } = BUTTONS[name];
      const onKeys = key !== undefined && (this.keys.has(key) || this.tapped.has(key));
      const down = onKeys || (index !== undefined && (pad?.buttons[index]?.pressed ?? false));
      const button = this.buttons[name];
      button.muted &&= down;
      const held = down && !button.muted;
      button.changed = held !== button.held;
      button.held = held;
      // On release the time stays, so the length of the press can still be read.
      if (held) button.time = button.changed ? 0 : button.time + dt;
    }
    this.tapped.clear();

    const x = this.lookStick().x;
    this.flick = this.wheel;
    this.wheel = 0;
    if (this.flickReady && Math.abs(x) > FLICK) {
      this.flick = Math.sign(x);
      this.flickReady = false;
    } else if (Math.abs(x) < FLICK / 2) {
      this.flickReady = true;
    }

    const y = this.move().y;
    this.step = Number(this.pressed('down')) - Number(this.pressed('up'));
    if (this.stepReady && Math.abs(y) > FLICK) {
      this.step = -Math.sign(y);
      this.stepReady = false;
    } else if (Math.abs(y) < FLICK / 2) {
      this.stepReady = true;
    }
  }

  /** The press that starts the game does nothing in it. Moving keys too have to be pressed anew. */
  start(byMouse: boolean): void {
    this.keys.clear();
    this.update(0);
    this.mute();
    if (byMouse) void this.capture();
  }

  /** Ignores everything held now until it is let go, so closing a menu does not also roll. */
  mute(): void {
    for (const name of NAMES) {
      const button = this.buttons[name];
      button.muted = button.held;
      button.held = button.changed = false;
    }
  }

  /** One step in a menu: -1 up, 1 down. D-pad, arrows, left stick or W/S. */
  menuStep(): number {
    return this.step;
  }

  isHeld(button: Button): boolean {
    return this.buttons[button].held;
  }

  /** True only in the step when the button went down. */
  pressed(button: Button): boolean {
    return this.buttons[button].held && this.buttons[button].changed;
  }

  /** True only in the step when the button went up. */
  released(button: Button): boolean {
    return !this.buttons[button].held && this.buttons[button].changed;
  }

  /** Length of the current or last press, seconds. */
  heldFor(button: Button): number {
    return this.buttons[button].time;
  }

  /** Right stick flicked to a side, or a mouse wheel click: -1, 0 or 1. */
  sideFlick(): number {
    return this.flick;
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
