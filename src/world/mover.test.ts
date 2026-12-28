import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Object3D } from 'three';
import { Mover } from './mover.ts';

test('what stands still stays exactly where it is, in every frame between two steps', () => {
  for (const rise of [2.7, 2.9, 12, 18]) {
    const lift = new Object3D();
    lift.position.y = 0.1;
    const mover = new Mover('lift', 'test', rise, lift, []);
    mover.render(1);
    const { y } = lift.position;
    for (let i = 0; i < 5000; i++) {
      mover.render((i * 0.6180339887) % 1);
      assert.equal(lift.position.y, y, `${rise} m up`);
    }
  }
});
