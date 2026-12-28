import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Data3DTexture, Object3D, Vector3 } from 'three';
import { PICTURE, SUN } from '../config.ts';
import { lightAround, lightSources, loadBakedLight, usedTo } from './baked-light.ts';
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

test('eyes get used to the light of the place, and not to more than they can', () => {
  // Two places side by side, one after another for each of the six sides, and their average last: dark, then as bright as 2.
  const [dark, bright] = [0, 256 | (256 << 9) | (256 << 18) | (17 << 27)];
  const { probes, probesCells } = SKY_COVER;
  probes.value = new Data3DTexture(new Uint32Array([...new Array<number>(12).fill(0), dark, bright]) as never, 2, 1, 7);
  probesCells.value.set(2, 1, 1);
  assert.equal(lightAround(new Vector3(0.5, 0.5, 0.5)), 0);
  assert.ok(Math.abs(lightAround(new Vector3(1.5, 0.5, 0.5)) - 2) < 1e-6);
  assert.ok(Math.abs(lightAround(new Vector3(99, -5, 0)) - 2) < 1e-6, 'outside of the level the nearest one counts');

  assert.equal(usedTo(0), PICTURE.eyes);
  assert.equal(usedTo(2), 1);
  assert.ok(usedTo(0.3) > 1 && usedTo(0.3) < PICTURE.eyes);
});
