import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Object3D } from 'three';
import { SUN } from '../config.ts';
import { lightSources, loadBakedLight } from './baked-light.ts';
import { SKY_COVER } from './sky-cover.ts';

test('baked light is not shown on a level without it, or after the sun changed', async (t) => {
  const warn = t.mock.method(console, 'warn', () => {});
  const level = new Object3D();
  assert.equal(await loadBakedLight('any', level), false);
  assert.equal(warn.mock.callCount(), 0);

  level.userData.bake = JSON.stringify({ id: 1, size: 1, from: [0, 0, 0], cells: [1, 1, 1], light: { ...lightSources(), sun: { ...lightSources().sun, elevation: SUN.elevation + 0.1 } } });
  assert.equal(await loadBakedLight('any', level), false);
  assert.match(String(warn.mock.calls[0].arguments[1]), /changed after the bake/);
  assert.equal(SKY_COVER.baked.value, false);
});
