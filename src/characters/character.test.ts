import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MeshStandardMaterial, Scene, Vector3 } from 'three';
import { PHYSICS } from '../config.ts';
import { createPhysics } from '../core/physics.ts';
import { addBox } from '../world/level.ts';
import { Character } from './character.ts';

const physics = await createPhysics();
addBox(new Scene(), physics, [40, 1, 40], [0, -0.5, 0], new MeshStandardMaterial());

function simulate(character: Character, move: Vector3, seconds: number) {
  for (let i = 0; i < seconds / PHYSICS.step; i++) {
    character.step(PHYSICS.step, move);
    physics.step();
  }
}

test('stands on the platform, runs at the set speed, falls off the edge, can be put back', () => {
  const character = new Character(physics, [0, 0.1, 0]);

  simulate(character, new Vector3(), 1);
  assert.ok(Math.abs(character.position.y) < 0.05, `rests at y=${character.position.y}`);

  simulate(character, new Vector3(0, 0, 6), 2);
  assert.ok(Math.abs(character.position.z - 12) < 1, `ran to z=${character.position.z}`);
  assert.ok(Math.abs(character.position.y) < 0.05, `runs at y=${character.position.y}`);

  simulate(character, new Vector3(0, 0, 6), 4);
  assert.ok(character.position.y < -5, `fell to y=${character.position.y}`);

  character.teleport([0, 0.1, 0]);
  simulate(character, new Vector3(), 1);
  assert.ok(character.position.distanceTo(new Vector3()) < 0.1);
});
