import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PICTURE } from '../config.ts';
import { usedTo } from './sky-cover.ts';

test('eyes get used to the light of the place, and not to more than they can', () => {
  assert.equal(usedTo(0), PICTURE.eyes);
  assert.equal(usedTo(2), 1);
  assert.ok(usedTo(0.3) > 1 && usedTo(0.3) < PICTURE.eyes);
});
