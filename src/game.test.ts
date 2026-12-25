import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Scene } from 'three';
import { CHEATS, FIGHTERS, PHYSICS, RULES, SHARD, THROW } from './config.ts';
import { FollowCamera } from './core/follow-camera.ts';
import type { Button, Input } from './core/input.ts';
import { createPhysics } from './core/physics.ts';
import { Game } from './game.ts';
import { Progress } from './progress.ts';

/** The whole game without a screen. `press` holds a button for one step. */
async function start(progress = new Progress()) {
  const physics = await createPhysics();
  const pressed = new Set<Button>();
  const no = () => false;
  const input = {
    update() {}, mute() {}, pressed: (b: Button) => pressed.has(b), released: no, isHeld: no,
    heldFor: () => 0, move: () => ({ x: 0, y: 0 }), sideFlick: () => 0, menuStep: () => 0,
  } as unknown as Input;
  let saved = '';
  const game: Game = new Game(new Scene(), physics, input, new FollowCamera(physics), progress, () => (saved = progress.serialize()));
  const wait = (seconds: number) => {
    for (let i = 0; i < seconds / PHYSICS.step; i++) game.step(PHYSICS.step);
  };
  const press = (button: Button) => {
    pressed.add(button);
    game.step(PHYSICS.step);
    pressed.clear();
  };
  wait(0.2);
  return { game, progress, wait, press, saved: () => saved };
}

test('a kill pays once', async () => {
  const { game, progress, wait } = await start();
  const sentry = game.enemies[1].fighter;
  sentry.die();
  wait(0.5);
  assert.equal(progress.motes, FIGHTERS.sentry.motes);
});

test('pickups go to the inventory once and stay taken after a reload', async () => {
  const first = await start();
  first.game.player.character.teleport([2.5, 0.05, -13.5]);
  first.wait(0.2);
  assert.equal(first.game.interaction, 'pickup');
  first.press('interact');
  first.wait(0.1);
  assert.equal(first.progress.supplies.shard, 8);
  assert.equal(first.game.interaction, undefined);

  const second = await start(Progress.restore(first.saved()));
  second.game.player.character.teleport([2.5, 0.05, -13.5]);
  second.wait(0.2);
  assert.equal(second.game.interaction, undefined);
  assert.equal(second.progress.supplies.shard, 8);
});

test('leaving the game brings the player back to the same place with the same health', async () => {
  const first = await start();
  first.game.player.character.teleport([-10, 0.05, -5]);
  first.game.player.health = 33;
  first.game.player.supplies.tonic = 1;
  first.wait(RULES.saveEvery + 0.1);

  const { player } = (await start(Progress.restore(first.saved()))).game;
  assert.ok(Math.hypot(player.character.position.x + 10, player.character.position.z + 5) < 0.1);
  assert.equal(player.health, 33);
  assert.equal(player.supplies.tonic, 1);
});

test('a thrown shard flies to the target and is spent', async () => {
  const { game, progress, wait, press } = await start();
  progress.supplies.shard = 3;
  progress.activeItem = 'shard';
  const dummy = game.enemies[0].fighter;
  game.target = dummy;
  wait(0.1);
  press('item');
  wait(THROW.duration + 0.6);
  assert.equal(progress.supplies.shard, 2);
  assert.equal(dummy.health, FIGHTERS.dummy.health - SHARD.damage);
});

test('weapons switch only between owned ones and change the swing', async () => {
  const { game, progress, press, wait } = await start();
  press('nextWeapon');
  assert.equal(game.player.weapon, 'sword');
  const sword = game.player.timing;
  progress.take({ weapon: 'maul' });
  press('nextWeapon');
  wait(0.05);
  assert.equal(game.player.weapon, 'maul');
  assert.ok(game.player.timing.damage > sword.damage && game.player.timing.windup > sword.windup);
  const oneHand = game.player.timing.damage;
  press('twoHand');
  assert.ok(game.player.timing.damage > oneHand);
});

test('equipping a weapon from the other slot swaps them, the first slot is never empty', () => {
  const progress = new Progress();
  progress.equip(1, 'sword');
  assert.deepEqual(progress.slots, ['sword', null]);
  progress.take({ weapon: 'thorn' });
  progress.equip(0, 'thorn');
  assert.deepEqual(progress.slots, ['thorn', 'sword']);
});

test('a save from before the items still works', () => {
  const old = Progress.restore('{"version":1,"motes":171,"levels":{"body":1,"breath":0,"force":1},"beacon":0}');
  assert.equal(old.motes, 171);
  assert.equal(old.weapon, 'sword');
});

test('an enemy at the end of its leash goes home instead of shaking between two wishes', async () => {
  const { game, wait } = await start();
  const { fighter, spawn } = game.enemies[2];
  const toHome = () => Math.hypot(fighter.character.position.x - spawn[0], fighter.character.position.z - spawn[2]);
  CHEATS.invincible = true;
  game.player.character.teleport([-3, 0.05, -7]);
  fighter.character.teleport([-3, 0.05, -2.8]); // 19.8 m from home
  wait(2);
  CHEATS.invincible = false;
  assert.ok(toHome() < 18, `still ${toHome()} m away`);
});
