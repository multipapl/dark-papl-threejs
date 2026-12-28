import assert from 'node:assert/strict';
import { test } from 'node:test';
import { beaconMenu, compare } from './game-menus.ts';
import { start } from './start-test-game.ts';

test('a weapon is compared with the one in the hand, less time and stamina being better', () => {
  const thorn = Object.fromEntries(compare('thorn', 'sword').map((line) => [line.label, line.mark]));
  assert.deepEqual(thorn, { Damage: 'worse', 'Stance breaking': 'worse', 'Swing time': 'better', 'Stamina cost': 'better', 'Critical hit': 'better' });
  assert.ok(compare('sword', 'sword').every((line) => !line.mark && line.now === line.value));
});

test('the beacon previews the next value and updates after spending the last motes', async () => {
  const { game, progress } = await start();
  progress.motes = progress.cost;
  const body = beaconMenu(game).items.find((item) => item.label === 'Body')!;
  const preview = body.panel!().change!;
  assert.equal(preview.now, String(progress.stats().health));
  body.act!();
  assert.equal(preview.value, String(progress.stats().health));
  assert.equal(body.enabled!(), false);
  assert.equal(body.panel!().note, 'Not enough motes');
});
