import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createMovesLog } from './moves-log.ts';

test('the log of moves joins the frames of one clip and keeps only the last ones', () => {
  const log = createMovesLog(2);
  assert.equal(log.text(), 'Nothing yet');
  log.add(0.5, 'idle', 'free');
  log.add(0.25, 'attack_a1', 'light1');
  log.add(0.25, 'attack_a1', 'light1');
  log.add(0.1, 'attack_a1', 'light1', true); // the same swing once more
  assert.equal(log.text(), '0.75s  attack_a1  (light1)  0.50s\n1.10s  attack_a1  (light1)  0.10s');
});
