import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyDeadzone } from './input.ts';

test('stick: drift is ignored, full tilt is 1 in every direction', () => {
  assert.deepEqual(applyDeadzone(0.1, -0.1), { x: 0, y: 0 });
  assert.equal(applyDeadzone(1, 0).x, 1);
  const diagonal = applyDeadzone(0.9, -0.9);
  assert.ok(Math.abs(Math.hypot(diagonal.x, diagonal.y) - 1) < 1e-9);
  assert.ok(diagonal.x > 0 && diagonal.y < 0);
  const slight = applyDeadzone(0.2, 0).x;
  assert.ok(slight > 0 && slight < 0.1);
});
