import assert from 'node:assert/strict';
import { test } from 'node:test';
import { FIGHTERS, PROGRESS } from './config.ts';
import { Progress } from './progress.ts';

test('motes: dropped on death, recovered once, lost on a second death', () => {
  const progress = new Progress();
  progress.motes = 100;
  progress.drop([1, 0, 2]);
  assert.equal(progress.motes, 0);
  progress.motes = 5;
  progress.recover();
  progress.recover();
  assert.equal(progress.motes, 105);

  progress.drop([1, 0, 2]);
  progress.motes = 7;
  progress.drop([3, 0, 4]);
  assert.deepEqual(progress.remnant, { position: [3, 0, 4], motes: 7 });
});

test('levels cost more each time and change the stats', () => {
  const progress = new Progress();
  progress.motes = PROGRESS.baseCost;
  assert.ok(progress.raise('body'));
  assert.equal(progress.motes, 0);
  assert.ok(progress.cost > PROGRESS.baseCost);
  assert.equal(progress.raise('body'), false);
  assert.equal(progress.stats().health, FIGHTERS.player.health + PROGRESS.healthPerLevel);
  assert.equal(progress.stats('body').health, FIGHTERS.player.health + PROGRESS.healthPerLevel * 2);
});

test('a save comes back the same, a damaged one starts a new game', () => {
  const progress = new Progress();
  progress.motes = 321;
  progress.levels.force = 4;
  progress.beacon = 1;
  progress.remnant = { position: [1, 2, 3], motes: 50 };
  assert.deepEqual(Progress.restore(progress.serialize()), progress);
  for (const bad of [null, '', '{}', '{"version":1,"motes":"x","levels":{}}']) assert.equal(Progress.restore(bad).level, 1);
});
