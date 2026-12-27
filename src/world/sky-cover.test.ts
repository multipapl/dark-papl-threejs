import assert from 'node:assert/strict';
import { test } from 'node:test';
import { openness } from './sky-cover.ts';

test('the sky is shut out under a roof, fades in at its edge and is whole away from it', () => {
  const width = 40;
  const top = new Float32Array(width * width).fill(-Infinity);
  for (let z = 0; z < width; z++) for (let x = 0; x < 20; x++) top[z * width + x] = 6; // a roof over the left half
  const open = openness(top, width, width, 0);
  const at = (x: number) => open[20 * width + x];
  assert.equal(at(5), 0);
  assert.ok(at(19) > 0.3 && at(19) < 0.7);
  assert.equal(at(35), 1);
  assert.equal(openness(top, width, width, 6)[20 * width + 5], 1, 'on top of the roof');
});
