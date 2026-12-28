import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Group } from 'three';
import { CHEATS, FIGHTERS, MIST, RULES, SHARD, THROW } from './config.ts';
import type { Loot } from './items.ts';
import { Progress } from './progress.ts';
import { start } from './start-test-game.ts';
import type { PickupVisual } from './world/pickup.ts';

test('a kill pays once', async () => {
  const { game, progress, wait } = await start();
  const sentry = game.enemies[1].fighter;
  sentry.die();
  wait(0.5);
  assert.equal(progress.motes, FIGHTERS.sentry.motes);
});

test('motes are earned at once, but on their way until they reach the player', async () => {
  const { game, wait } = await start();
  game.enemies[1].fighter.die();
  wait(0.1);
  assert.equal(game.motes.coming, FIGHTERS.sentry.motes);
  for (let i = 0; i < 180; i++) game.motes.update(1 / 60, game.player.character.position);
  assert.equal(game.motes.coming, 0);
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
  const old = Progress.restore('{"version":1,"motes":171,"levels":{"body":1,"breath":0,"force":1},"beacon":0,"remnant":{"position":[1,0,2],"motes":29}}');
  assert.equal(old.motes, 200); // with the ones that were lying on the test ground
  assert.equal(old.remnant, undefined);
  assert.equal(old.weapon, 'sword');
});

test('an enemy at the end of its leash goes home instead of shaking between two wishes', async () => {
  const { game, wait } = await start();
  const { fighter, spawn } = game.enemies[2];
  const [x, , z] = spawn.position;
  const toHome = () => Math.hypot(fighter.character.position.x - x, fighter.character.position.z - z);
  CHEATS.invincible = true;
  game.player.character.teleport([-3, 0.05, -7]);
  fighter.character.teleport([-3, 0.05, -2.8]); // 19.8 m from home
  wait(2);
  CHEATS.invincible = false;
  assert.ok(toHome() < 18, `still ${toHome()} m away`);
});

test('leaving the game while resting brings the player back by that beacon, healthy and with full tonics', async () => {
  const first = await start();
  first.game.player.character.teleport([-13.5, 0.05, 12]); // the second beacon, not the one next to the start
  first.game.player.health = 20;
  first.game.player.supplies.tonic = 0;
  first.wait(RULES.saveEvery + 0.1);
  assert.equal(Progress.restore(first.saved()).place?.health, 20);
  first.press('interact');
  assert.ok(first.game.menu);

  const { player } = (await start(Progress.restore(first.saved()))).game;
  assert.ok(Math.hypot(player.character.position.x + 13.5, player.character.position.z - 12) < 0.1);
  assert.equal(player.health, FIGHTERS.player.health);
  assert.equal(player.supplies.tonic, FIGHTERS.player.tonics);
});

test('the menu of a beacon takes no presses while the mist still hides it', async () => {
  const { game, progress, wait, press } = await start();
  progress.motes = 1000;
  game.player.character.teleport([-1, 0.05, -13]); // by the beacon
  wait(0.2);
  press('interact');
  wait(0.3);
  press('interact');
  assert.equal(progress.motes, 1000);
  wait(MIST.fall + MIST.hold + MIST.rise);
  press('interact');
  assert.ok(progress.motes < 1000);
});

test('a shard stopped by a shield is heard there, not at the one who threw it', async () => {
  const { game, progress, wait, press } = await start();
  progress.supplies.shard = 1;
  progress.activeItem = 'shard';
  const dummy = game.enemies[0].fighter;
  dummy.receive = () => 'blocked';
  game.target = dummy;
  const heard: number[] = [];
  game.onSound = (event) => event.kind === 'hit' && heard.push(event.at.distanceTo(dummy.character.position));
  wait(0.1);
  press('item');
  wait(THROW.duration + 0.6);
  assert.equal(heard.length, 1);
  assert.ok(heard[0] < 2, `${heard[0]} m away`);
});

test('what the dead dropped goes when they come back, but never a key item, nor what the level holds', async () => {
  const { game, wait, press } = await start();
  // Straight into the list: today an enemy drops only shards.
  const lying = game as unknown as { pickups: { id?: string; loot: Loot; visual: PickupVisual }[] };
  const placed = lying.pickups.length;
  const visual = { mesh: new Group(), update: () => false, collect() {}, dispose() {} };
  const drop = () => lying.pickups.push({ loot: { consumable: 'shard', count: 2 }, visual }, { loot: { weapon: 'maul' }, visual });
  const dropped = () => lying.pickups.slice(placed).map(({ loot }) => loot);

  drop();
  game.player.die();
  wait(RULES.respawnDelay + 0.1);
  assert.ok(game.player.alive);
  assert.deepEqual(dropped(), [{ weapon: 'maul' }]);

  drop();
  game.player.character.teleport([-1, 0.05, -13]); // by the beacon
  wait(0.2);
  press('interact');
  assert.ok(game.menu);
  assert.equal(dropped().length, 3, 'gone before the mist hides it');
  wait(MIST.fall + 0.05);
  assert.deepEqual(dropped(), [{ weapon: 'maul' }, { weapon: 'maul' }]);
  assert.ok(lying.pickups.slice(0, placed).some(({ loot }) => 'consumable' in loot), 'the shards of the level are still there');
});

test('a blow leaves blood on both of them and on the blade, a rest washes it off', async () => {
  const { game, wait, press } = await start();
  const { player } = game;
  const [{ fighter: sentry }, ...others] = game.enemies;
  for (const { fighter } of others) fighter.die();
  const { x, y, z } = player.character.position;
  const { forward } = player.character;
  CHEATS.passiveEnemies = true;
  sentry.reset([x + forward.x * 1.3, y, z + forward.z * 1.3], Math.atan2(-forward.x, -forward.z));
  press('strong');
  wait(1.5);
  CHEATS.passiveEnemies = false;
  assert.equal(sentry.stains.length, 1);
  assert.ok(player.stains.length > 0);
  assert.ok(player.bloody[player.weapon]! > 0);
  player.reset([x, y, z]);
  assert.equal(player.stains.length, 0);
  assert.deepEqual(player.bloody, {});
});

test('a blade leaves scrapes on stone, and the swing goes on as if nothing was there', async () => {
  const { game, wait, press } = await start();
  const { player, decals } = game;
  const [x, y, z] = game.level.beacons[0].position;
  const { put } = decals;
  let scrapes = 0;
  decals.put = (shape, ...rest) => {
    if (shape === 'scrape') scrapes++;
    put(shape, ...rest);
  };
  const swing = (): number => {
    press('strong');
    let steps = 0;
    do wait(1 / 60); while (++steps < 200 && player.state !== 'free');
    return steps;
  };
  for (const { fighter } of game.enemies) fighter.die();
  player.reset([x + 40, y, z]);
  const free = swing();
  assert.equal(scrapes, 0);
  player.reset([x, y, z - 1.5], 0);
  assert.equal(swing(), free);
  assert.ok(scrapes > 0);
});
