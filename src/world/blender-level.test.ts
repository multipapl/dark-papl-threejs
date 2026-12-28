import assert from 'node:assert/strict';
import { test } from 'node:test';
import type RAPIER from '@dimforge/rapier3d-compat';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Object3D, type Scene, type Vector3Tuple } from 'three';
import { CHEATS, FIGHTERS } from '../config.ts';
import { Progress } from '../progress.ts';
import { start } from '../start-test-game.ts';
import { readLevel } from './blender-level.ts';

const box = (size: Vector3Tuple, position: Vector3Tuple) => {
  const mesh = new Mesh(new BoxGeometry(...size), new MeshStandardMaterial());
  mesh.position.set(...position);
  return mesh;
};
const marker = (position: Vector3Tuple, userData: object, ...parts: Object3D[]) => {
  const empty = new Object3D();
  if (parts.length) empty.add(...parts); // three.js complains about an empty add()
  empty.position.set(...position);
  empty.userData = userData;
  return empty;
};

/** What Blender would export: a floor, the given things, and the player at the origin looking at +Z. */
const level = (...things: Object3D[]) => (scene: Scene, physics: RAPIER.World) =>
  readLevel(new Group().add(box([40, 1, 40], [0, -0.5, 0]), marker([0, 0, 0], { marker: 'spawn' }), ...things), scene, physics);

test('a door opens only from its own side and stays open', async () => {
  // A wall across the whole floor with a door in it, its front is +Z.
  const wall = () => [box([19, 4, 0.5], [-10.5, 2, 5]), box([19, 4, 0.5], [10.5, 2, 5]), marker([0, 0, 5], { marker: 'door', id: 'gate', rise: 3 }, box([2, 3, 0.3], [0, 1.5, 0]))];
  const { game, walk, press, wait, progress, saved } = await start(new Progress(), level(...wall()));
  const { position } = game.player.character;
  walk(0, 8, 2);
  assert.ok(position.z < 5, 'the closed door stops the player');
  press('interact');
  wait(3);
  assert.equal(game.message.text, 'Does not open from this side');
  assert.deepEqual(progress.opened, []);

  game.player.character.teleport([0, 0.05, 6.5]);
  wait(0.2);
  press('interact');
  wait(3);
  assert.deepEqual(progress.opened, ['gate']);
  walk(0, 0);
  assert.ok(position.z < 1, 'the open door lets the player through');

  const again = await start(Progress.restore(saved()), level(...wall()));
  again.game.player.character.teleport([0, 0.05, 6.5]);
  again.walk(0, 0);
  assert.ok(again.game.player.character.position.z < 1, 'still open after a reload');
});

test('a lift carries the player, and answers a call only after the first ride', async () => {
  const lift = marker([0, 0, 5], { marker: 'lift', id: 'lift', rise: 8 }, box([3, 0.3, 3], [0, -0.14, 0])); // a little above the floor of the test
  const { game, walk, press, wait } = await start(new Progress(), level(lift, box([10, 1, 5], [0, 7.5, 9])));
  const { position } = game.player.character;
  walk(0, 2.5);
  press('interact');
  wait(4);
  assert.equal(game.message.text, 'The lift does not answer');

  game.player.character.teleport([0, 8.05, 8]);
  walk(0, 5);
  wait(5);
  assert.ok(Math.abs(position.y) < 0.1, `rode down to ${position.y}`);
  assert.equal(game.player.health, FIGHTERS.player.health);
  walk(0, 2);
  game.player.character.teleport([0, 8.05, 7.5]);
  wait(0.2);
  press('interact');
  wait(4);
  walk(0, 5, 3);
  assert.ok(position.y > 7.9, 'the lift came up when it was called');
});

test('a lift that starts below takes the player up on the first ride', async () => {
  const lift = marker([0, 0, 5], { marker: 'lift', id: 'lift', rise: 8, starts: 'down' }, box([3, 0.3, 3], [0, -0.14, 0]));
  const { game, walk, wait, progress } = await start(new Progress(), level(lift));
  walk(0, 5);
  wait(5);
  assert.ok(game.player.character.position.y > 7.9);
  assert.deepEqual(progress.opened, ['lift']);
});

test('an enemy follows the player round a wall, does not see through it, and goes home', async () => {
  CHEATS.invincible = true;
  const enemy = marker([0, 0, 6], { marker: 'enemy', kind: 'sentry', body: 'hood', weapon: 'sword', shards: 0 });
  enemy.rotation.y = Math.PI;
  const { game, walk, wait } = await start(new Progress(), level(enemy, box([12, 4, 0.5], [0, 2, 3])));
  const { position } = game.enemies[0].fighter.character;
  wait(3);
  assert.ok(Math.hypot(position.x, position.z - 6) < 0.1, 'it noticed the player through a wall');

  game.player.character.teleport([-8, 0.05, 6]); // in its sight, then back round the end of the wall
  wait(0.5);
  walk(-8, 0);
  walk(0, 0);
  wait(3);
  assert.ok(position.distanceTo(game.player.character.position) < 4, `${position.distanceTo(game.player.character.position)} m away`);

  game.player.character.teleport([18, 0.05, -18]);
  wait(20);
  CHEATS.invincible = false;
  assert.ok(Math.hypot(position.x, position.z - 6) < 1, `stopped at ${position.toArray()}`);
});

test('a short fall is free, a long one hurts, a very long one kills', async () => {
  const { game, wait } = await start(new Progress(), level());
  const { player } = game;
  const drop = (height: number) => {
    player.reset([0, height, 0]);
    wait(2);
    return player.health;
  };
  assert.equal(drop(3), FIGHTERS.player.health);
  const hurt = drop(8);
  assert.ok(hurt > 0 && hurt < FIGHTERS.player.health, `health ${hurt}`);
  drop(16);
  assert.equal(player.alive, false);
});
