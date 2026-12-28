import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CONTROLS, PHYSICS } from '../config.ts';
import { start } from '../start-test-game.ts';
import { applyDeadzone, Input } from './input.ts';

test('stick: drift is ignored, full tilt is 1 in every direction', () => {
  assert.deepEqual(applyDeadzone(0.1, -0.1), { x: 0, y: 0 });
  assert.equal(applyDeadzone(1, 0).x, 1);
  const diagonal = applyDeadzone(0.9, -0.9);
  assert.ok(Math.abs(Math.hypot(diagonal.x, diagonal.y) - 1) < 1e-9);
  assert.ok(diagonal.x > 0 && diagonal.y < 0);
  const slight = applyDeadzone(0.2, 0).x;
  assert.ok(slight > 0 && slight < 0.1);
});

test('circle: a tap dodges, a hold sprints and does not, and closing a menu does neither', async () => {
  const { game, wait } = await start();
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false }));
  const axes = [0, 0, 0, 0];
  const none = { addEventListener() {} };
  Object.assign(globalThis, { ...none, document: none });
  navigator.getGamepads = () => [{ mapping: 'standard', buttons, axes }] as unknown as Gamepad[];
  Object.assign(game, { input: new Input(none as unknown as HTMLCanvasElement) }); // the real one, not that of the test game
  const { player } = game;
  const [circle, options] = [1, 9];
  const hold = (button: number, seconds: number) => {
    buttons[button].pressed = true;
    wait(seconds);
    buttons[button].pressed = false;
  };

  hold(circle, CONTROLS.tapTime / 2);
  assert.equal(player.state, 'free'); // it may still become a sprint
  wait(PHYSICS.step);
  assert.equal(player.state, 'backstep');
  wait(1);

  axes[1] = -1;
  hold(circle, CONTROLS.tapTime + 0.5);
  assert.ok(player.character.speed > player.stats.moveSpeed + 0.5);
  axes[1] = 0;
  wait(PHYSICS.step);
  assert.equal(player.state, 'free');
  wait(1);

  for (const seconds of [CONTROLS.tapTime / 2, CONTROLS.tapTime + 0.5]) {
    hold(options, PHYSICS.step);
    assert.ok(game.menu);
    axes[1] = seconds > CONTROLS.tapTime ? -1 : 0;
    hold(circle, seconds);
    assert.equal(game.menu, undefined);
    assert.ok(player.character.speed < player.stats.moveSpeed + 0.5);
    axes[1] = 0;
    wait(PHYSICS.step);
    assert.equal(player.state, 'free');
  }
});

test('the press that starts the game does nothing in it until it is let go', () => {
  const heard: Record<string, (event: object) => void> = {};
  const none = { addEventListener() {} };
  Object.assign(globalThis, { addEventListener: (type: string, act: (event: object) => void) => (heard[type] = act), document: none, HTMLInputElement: class {} });
  const buttons = Array.from({ length: 16 }, () => ({ pressed: false }));
  navigator.getGamepads = () => [{ mapping: 'standard', buttons, axes: [0, 0, 0, 0] }] as unknown as Gamepad[];
  const input = new Input(none as unknown as HTMLCanvasElement);
  const [dodge, light] = [{ code: 'Space' }, 5];

  heard.keydown(dodge);
  buttons[light].pressed = true;
  input.start(false);
  for (let i = 0; i < 3; i++) {
    input.update(PHYSICS.step);
    assert.ok(!input.isHeld('dodge') && !input.isHeld('light'));
  }
  heard.keyup(dodge);
  buttons[light].pressed = false;
  input.update(PHYSICS.step);
  heard.keydown(dodge);
  buttons[light].pressed = true;
  input.update(PHYSICS.step);
  assert.ok(input.pressed('dodge') && input.pressed('light'));
});
