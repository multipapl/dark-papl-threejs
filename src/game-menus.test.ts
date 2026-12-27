import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compare } from './game-menus.ts';

test('a weapon is compared with the one in the hand, less time and stamina being better', () => {
  const thorn = Object.fromEntries(compare('thorn', 'sword').map((line) => [line.label, line.mark]));
  assert.deepEqual(thorn, { Damage: 'worse', 'Stance breaking': 'worse', 'Swing time': 'better', 'Stamina cost': 'better', 'Critical hit': 'better' });
  assert.ok(compare('sword', 'sword').every((line) => !line.mark));
});
