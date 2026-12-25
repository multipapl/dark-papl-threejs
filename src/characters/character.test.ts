import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Scene, Vector3 } from 'three';
import { CHARACTER, PHYSICS } from '../config.ts';
import { createPhysics } from '../core/physics.ts';
import { createLevel } from '../world/level.ts';
import { Character } from './character.ts';

const physics = await createPhysics();
const spawn = createLevel(new Scene(), physics);

function simulate(character: Character, move: Vector3, seconds: number) {
  for (let i = 0; i < seconds / PHYSICS.step; i++) {
    character.step(PHYSICS.step, move);
    physics.step();
  }
}

test('stands on the platform, runs at the set speed, falls off the edge, can be put back', () => {
  const character = new Character(physics, spawn);

  simulate(character, new Vector3(), 1);
  assert.ok(Math.abs(character.position.y) < 0.05, `rests at y=${character.position.y}`);

  simulate(character, new Vector3(0, 0, CHARACTER.sprintSpeed), 2);
  const expected = CHARACTER.sprintSpeed * 2;
  assert.ok(Math.abs(character.position.z - expected) < 1, `ran to z=${character.position.z}`);
  assert.ok(Math.abs(character.position.y) < 0.05, `runs at y=${character.position.y}`);

  simulate(character, new Vector3(0, 0, CHARACTER.sprintSpeed), 4);
  assert.ok(character.position.y < -5, `fell to y=${character.position.y}`);

  character.teleport(spawn);
  simulate(character, new Vector3(), 1);
  assert.ok(character.position.distanceTo(new Vector3()) < 0.1);
});
