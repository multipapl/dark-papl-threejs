import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MeshStandardMaterial, Scene, Vector3 } from 'three';
import { ATTACKS, COMBAT, FIGHTERS, PARRY, PHYSICS, ROLL, RULES, TONIC } from '../config.ts';
import { createPhysics } from '../core/physics.ts';
import { separate } from '../game.ts';
import { WEAPON_IDS, type WeaponId } from '../items.ts';
import { addBox } from '../world/level.ts';
import { EnemyBrain } from './enemy-brain.ts';
import { Fighter, type Clash, type HitResult, type Intent } from './fighter.ts';
import { findTarget, switchTarget } from './lock-on.ts';
import { choosePose, clipTime, moveClip, partOf } from '../characters/moves.ts';
import { MARKS, moveMark, pairTimes, swing, swingClip } from '../marks.ts';

const physics = await createPhysics();
addBox(new Scene(), physics, [40, 1, 40], [0, -0.5, 0], new MeshStandardMaterial());

const IDLE: Intent = { move: new Vector3() };
type Script = (step: number) => Intent;
const once = (action: Intent['action'], rest: Partial<Intent> = {}): Script => (i) => ({ ...IDLE, ...rest, action: i === 0 ? action : undefined });

/** Player at the origin looking at +Z, enemy in front of them looking back. */
function duel(size = 1) {
  const player = new Fighter(physics, 'player', [0, 0.05, 0]);
  const enemy = new Fighter(physics, 'sentry', [0, 0.05, 1.5], size);
  enemy.reset([0, 0.05, 1.5], Math.PI);
  const results: HitResult[] = [];
  const clashes: Clash[] = [];
  const run = (seconds: number, playerDoes: Script = () => IDLE, enemyDoes: Script = () => IDLE) => {
    for (let i = 0; i < seconds / PHYSICS.step; i++) {
      player.step(PHYSICS.step, playerDoes(i));
      enemy.step(PHYSICS.step, enemyDoes(i));
      const clash = player.clash(enemy); // before the hits, as in the game
      if (clash) clashes.push(clash);
      for (const result of [player.tryHit(enemy), enemy.tryHit(player)]) if (result !== 'missed') results.push(result);
      separate([player, enemy]);
      physics.step();
    }
  };
  run(0.3);
  return { player, enemy, results, clashes, run };
}

test('roll goes the given distance in any direction', () => {
  for (const angle of [0.4, 2, 3.5, 5]) {
    const { player, run } = duel();
    player.reset([-8, 0.05, 0]);
    run(0.2);
    const start = player.character.position.clone();
    const move = new Vector3(Math.sin(angle), 0, Math.cos(angle));
    // The stick is let go: held, it takes the body on into the run before the roll is over.
    run(ROLL.duration - PHYSICS.step, (i) => (i === 0 ? { move, action: 'dodge' } : IDLE));
    const moved = player.character.position.clone().sub(start);
    assert.ok(Math.abs(moved.length() - ROLL.distance) < 0.4, `distance ${moved.length()}`);
    assert.ok(moved.angleTo(move) < 0.05, `off by ${moved.angleTo(move)}`);
  }
});

test('one killed in the step of their own blow stays dead, and the blow still counts', () => {
  const guards: Script[] = [() => IDLE, () => ({ ...IDLE, block: true }), (i) => ({ ...IDLE, action: i === 5 ? 'parry' : undefined })];
  const results = guards.map((guard) => {
    const strike = (deathAt?: number) => {
      const { player, enemy } = duel();
      for (let i = 0; i < 60; i++) {
        player.step(PHYSICS.step, once('light')(i));
        enemy.step(PHYSICS.step, guard(i));
        if (i === deathAt) player.die();
        const result = player.tryHit(enemy);
        if (result !== 'missed') return { i, result, state: player.state };
      }
      throw new Error('never touched');
    };
    const { i, result } = strike();
    assert.deepEqual(strike(i), { i, result, state: 'dead' });
    return result;
  });
  assert.deepEqual(results, ['hit', 'blocked', 'parried']);
});

test('one swing hits once and costs stamina', () => {
  const { player, enemy, results, run } = duel();
  run(0.4, once('light'));
  assert.deepEqual(results, ['hit']);
  assert.equal(enemy.health, FIGHTERS.sentry.health - ATTACKS.light1.damage);
  assert.equal(player.stamina, FIGHTERS.player.stamina - ATTACKS.light1.stamina);
});

test('light attacks chain', () => {
  const combo = duel();
  combo.run(0.5, once('light'));
  combo.run(0.1, once('light'));
  assert.equal(combo.player.attack, 'light2');
});

test('a held strong attack is slow to lift but never stands still, a tap goes as ever', () => {
  const swingFor = (held: number) => {
    const { player, enemy, run } = duel();
    let slowest = 1;
    let landed = 0;
    for (let i = 0; i < 120; i++) {
      const before = player.time;
      run(1 / 60, () => ({ ...IDLE, action: i === 0 ? 'strong' : undefined, charge: i < held }));
      if (player.state === 'attack' && i > 0) slowest = Math.min(slowest, (player.time - before) * 60);
      if (!landed && enemy.sinceHit === 0) landed = i / 60;
    }
    return { slowest, landed, damage: FIGHTERS.sentry.health - enemy.health };
  };
  const [tap, full] = [swingFor(5), swingFor(120)];
  assert.ok(tap.landed > 0 && tap.landed < ATTACKS.strong.windup + 0.1, `a tap lands at ${tap.landed}`);
  assert.ok(Math.abs(tap.damage - ATTACKS.strong.damage) < 1.5, `a tap does ${tap.damage}`);
  assert.ok(full.slowest > COMBAT.chargeSlowest * 0.95 && full.slowest < 0.5, `slowest ${full.slowest}`);
  assert.ok(full.landed > tap.landed + 0.3, `held lands at ${full.landed}`);
  assert.ok(Math.abs(full.damage - ATTACKS.strong.damage * COMBAT.chargeDamage) < 1.5, `held does ${full.damage}`);
});

test('a roll passes through a swing, standing still does not', () => {
  const windup = ATTACKS.light1.windup * FIGHTERS.sentry.windup;
  const still = duel();
  still.run(1, undefined, once('light'));
  assert.deepEqual(still.results, ['hit']);

  const rolling = duel();
  const steps = Math.round((windup - 0.08) / PHYSICS.step);
  rolling.run(0.9, (i) => ({ move: new Vector3(0, 0, 1), action: i === steps ? 'dodge' : undefined }), once('light'));
  assert.deepEqual(rolling.results, []);
});

test('block spends stamina instead of health, and breaks without stamina', () => {
  const { player, results, run } = duel();
  run(1.6, () => ({ ...IDLE, block: true }), once('light')); // long enough for the bounced swing to be over
  assert.deepEqual(results, ['blocked']);
  assert.equal(player.health, FIGHTERS.player.health);

  player.stamina = 1;
  player.step(PHYSICS.step, { ...IDLE, block: true });
  run(ATTACKS.strong.windup * FIGHTERS.sentry.windup + 0.2, () => ({ ...IDLE, block: player.stamina > 0 }), once('strong'));
  assert.equal(player.state, 'guardBreak');
});

test('a parry stuns the attacker and opens a critical hit', () => {
  for (const weapon of WEAPON_IDS) {
    const { player, enemy, results, run } = duel();
    player.weapon = weapon;
    const hitStep = Math.round((ATTACKS.light1.windup * FIGHTERS.sentry.windup) / PHYSICS.step);
    const parryStep = hitStep - Math.round((PARRY.from + PARRY.to) / 2 / PHYSICS.step);
    run(1.1, (i) => ({ ...IDLE, action: i === parryStep ? 'parry' : undefined }), once('light'));
    assert.deepEqual(results, ['parried']);
    assert.equal(enemy.state, 'parried');
    run(0.6, once('light'));
    assert.deepEqual(results, ['parried', 'critical']);
    assert.equal(player.health, FIGHTERS.player.health);
  }
});

test('no action without stamina, tonics heal and run out, death is final', () => {
  const { player, enemy, run } = duel();
  player.stamina = -50;
  run(0.3, once('light'));
  assert.equal(player.state, 'free');

  player.health = 10;
  run(TONIC.duration, once('use'));
  assert.equal(player.health, 10 + TONIC.heal);
  assert.equal(player.supplies.tonic, FIGHTERS.player.tonics - 1);

  enemy.health = 1;
  player.stamina = 100;
  run(0.5, once('light'));
  run(2);
  assert.equal(enemy.state, 'dead');
});

test('lock-on takes the enemy nearest to the view centre and switches by side', () => {
  const at = (x: number, z: number) => new Fighter(physics, 'sentry', [x, 0, z]);
  // The camera looks along +Z, so +X is on the left of the screen.
  const [middle, left, right, behind] = [at(0.5, 6), at(4, 6), at(-4, 6), at(0, -3)];
  const all = [left, behind, right, middle];
  const from = new Vector3();
  assert.equal(findTarget(Math.PI, from, all), middle);
  assert.equal(switchTarget(Math.PI, from, all, middle, 1), right);
  assert.equal(switchTarget(Math.PI, from, all, middle, -1), left);
});

test('a human reaction is enough to roll away from any blow, in any direction', () => {
  // 0.25 s to react plus 0.1 s to let the button go, up to a rather late 0.6 s, as long as the blade has not come by then.
  for (const [weapon, size] of [...WEAPON_IDS.map((id) => [id, 1] as const), ['sword', 1.35] as const]) {
    for (const [first, combo] of [['light', false], ['light', true], ['strong', false]] as const) {
      for (const reaction of [0.35, 0.45, 0.6]) {
        for (const [x, z] of [[1, 0], [-1, 0], [0, -1], [0, 1]]) {
          const { player, enemy, results } = duel(size);
          enemy.weapon = weapon;
          for (let i = 0; i < 4 / PHYSICS.step; i++) {
            const dodge = enemy.attackPhase === 'windup' && enemy.time >= reaction && enemy.time < reaction + PHYSICS.step;
            if (i === 1 && reaction > enemy.timing.windup - 0.05) break;
            // The enemy keeps aiming and, in a combo, goes on.
            const action = i === 0 ? first : combo && enemy.attack === 'light1' && enemy.attackPhase === 'recovery' ? 'light' : undefined;
            player.step(PHYSICS.step, { move: dodge ? new Vector3(x, 0, z) : new Vector3(), action: dodge ? 'dodge' : undefined });
            enemy.step(PHYSICS.step, { move: new Vector3(), aimAt: player, action });
            const result = enemy.tryHit(player);
            if (result !== 'missed') results.push(result);
            separate([player, enemy]);
            physics.step();
          }
          assert.deepEqual(results, [], `${weapon} ${first}${combo ? ' combo' : ''}, size ${size}: hit after reacting in ${reaction} s, rolling to ${x}, ${z}`);
        }
      }
    }
  }
});

test('a larger one reaches further, can be hit higher up, and gets no paired blow', () => {
  const reached = (size: number) => {
    const { player, enemy, results, run } = duel(size);
    enemy.reset([0, 0.05, 3], Math.PI);
    run(3, () => IDLE, once('light'));
    assert.ok(player.alive);
    return results;
  };
  assert.deepEqual([reached(1), reached(1.35)], [[], ['hit']]);

  const { player, enemy, results, run } = duel(1.35);
  const [plain] = duel().enemy.hurtbox.lines.slice(1);
  assert.ok(Math.abs(enemy.hurtbox.lines[1].end.y - 0.05 - (plain.end.y - 0.05) * 1.35) < 0.06, 'the head is higher');
  enemy.reset([0, 0.05, 1.3]); // looks away
  run(0.6, once('light', { prey: [enemy] }));
  assert.equal(player.state, 'attack');
  assert.deepEqual(results, ['critical']);
});

test('walking aside does not save from the blow of a sentry', () => {
  for (const weapon of ['sword', 'axe', 'maul', 'glaive'] as const) {
    for (const action of ['light', 'strong'] as const) {
      for (const side of [-0.4, 0.4]) {
        const { player, enemy, results, run } = duel();
        enemy.weapon = weapon;
        run(3, () => {
          const out = player.character.position.clone().sub(enemy.character.position).setY(0).normalize();
          return { move: new Vector3(out.z * side, 0, -out.x * side), face: out.negate() };
        }, (i) => ({ ...IDLE, aimAt: player, action: i === 0 ? action : undefined }));
        assert.deepEqual(results, ['hit'], `${weapon} ${action} to ${side}`);
      }
    }
  }
});

test('a hit from behind is a backstab, a light attack changes after a roll or a sprint', () => {
  const back = duel();
  back.enemy.reset([0, 0.05, 1.2]); // looks away
  back.run(0.4, once('light'));
  assert.deepEqual(back.results, ['critical']);

  const forward = new Vector3(0, 0, 1);
  const rolling = duel();
  rolling.run(ROLL.duration + 0.1, (i) => ({ move: forward, action: i === 0 ? 'dodge' : i === 30 ? 'light' : undefined }));
  assert.equal(rolling.player.attack, 'rolling');

  const running = duel();
  running.run(0.3, (i) => ({ move: forward, sprint: true, action: i === 12 ? 'light' : undefined }));
  assert.equal(running.player.attack, 'running');
});

test('the blade itself has to touch: an overhead chop misses to the side, a long weapon reaches further', () => {
  const swingAt = (x: number, z: number, weapon: WeaponId, twoHanded: boolean, action: 'light' | 'strong') => {
    const { player, enemy, results, run } = duel();
    enemy.reset([x, 0.05, z], Math.PI);
    Object.assign(player, { weapon, twoHanded });
    run(1.5, once(action));
    return results;
  };
  assert.deepEqual(swingAt(0, 1.8, 'sword', true, 'strong'), ['hit']);
  assert.deepEqual(swingAt(1.3, 1.3, 'sword', true, 'strong'), []);
  assert.deepEqual(swingAt(0, 2.8, 'glaive', false, 'light'), ['hit']);
  assert.deepEqual(swingAt(0, 2.8, 'thorn', false, 'light'), []);
  for (const weapon of WEAPON_IDS) assert.deepEqual(swingAt(0, 0.75, weapon, false, 'light'), ['hit'], `${weapon} up close`);
});

test('the body that can be hit leans together with the animation', () => {
  const { player, run } = duel();
  const head = () => player.hurtbox.lines[1].end.clone().sub(player.character.position);
  const upright = head();
  assert.ok(Math.hypot(upright.x, upright.z) < 0.2 && upright.y > 1.4, `stands at ${upright.toArray()}`);
  run(ATTACKS.strong.windup + ATTACKS.strong.active, once('strong'));
  const leaning = head();
  assert.ok(leaning.distanceTo(upright) > 0.7, `leans only to ${leaning.toArray()}`);
  run(2);
  assert.ok(head().distanceTo(upright) < 0.1);
});

test('a swing bounces off a raised shield, which is no free critical for the one behind it', () => {
  for (const weapon of WEAPON_IDS) {
    for (const twoHanded of [false, true]) {
      const { player, enemy, results, run } = duel();
      Object.assign(player, { weapon, twoHanded });
      const block = () => ({ ...IDLE, block: true });
      for (let i = 0; i < 200 && !results.length; i++) run(PHYSICS.step, i === 0 ? once('light') : undefined, block);
      assert.deepEqual(results, ['blocked'], `${weapon}`);
      assert.deepEqual([player.state, enemy.state], ['bounce', 'guardHit']);
      assert.ok(enemy.blocking);
      assert.ok(player.duration > enemy.duration + 0.1, `${weapon}: the defender is free first`);
      // Answers at once: it may land, but only as an ordinary hit.
      run(1, undefined, once('light'));
      assert.ok(!results.includes('critical'), `${weapon}: ${results}`);
    }
  }
});

test('a strong attack goes through a shield hit without bouncing, a guard break does not bounce either', () => {
  const strong = duel();
  for (let i = 0; i < 300 && !strong.results.length; i++) strong.run(PHYSICS.step, i === 0 ? once('strong') : undefined, () => ({ ...IDLE, block: true }));
  assert.deepEqual([strong.results, strong.player.state], [['blocked'], 'attack']);

  const broken = duel();
  broken.enemy.stamina = 1;
  for (let i = 0; i < 300 && !broken.results.length; i++) broken.run(PHYSICS.step, i === 0 ? once('light') : undefined, () => ({ ...IDLE, block: true }));
  assert.deepEqual([broken.enemy.state, broken.player.state], ['guardBreak', 'attack']);
});

test('the reaction to a hit knows the side it came from and how heavy it was', () => {
  for (const [yaw, side] of [[Math.PI, 'f'], [0, 'b'], [-Math.PI / 2, 'r'], [Math.PI / 2, 'l']] as const) {
    const { player, enemy } = duel();
    enemy.reset([0, 0.05, 1.5], yaw); // the player stands towards -Z of it
    enemy.receive(player, 1, ATTACKS.strong.poise);
    assert.deepEqual([enemy.state, enemy.hurtFrom, enemy.heavyBlow], ['stagger', side, true]);
    assert.equal(partOf(enemy).clip, { f: 'hit_front', b: 'hit_back', l: 'hit_left', r: 'hit_right' }[side]);
  }
});

test('the chain is as long as the moves of the weapon', () => {
  for (const [weapon, chain] of [['sword', ['light1', 'light2', 'light3', 'light1']], ['maul', ['light1', 'light2', 'light1']]] as const) {
    const { player } = duel();
    player.weapon = weapon;
    const seen: string[] = [];
    for (let i = 0; i < 600 && seen.length < chain.length; i++) {
      const before = player.time;
      player.stamina = 100;
      player.step(PHYSICS.step, { move: new Vector3(), action: player.state === 'free' && seen.length ? undefined : 'light' });
      if (player.state === 'attack' && (player.time === 0 || player.time < before)) seen.push(player.attack);
    }
    assert.deepEqual(seen, chain, weapon);
  }
});

test('a swing is over at the same moment as before, and its clip plays on while the fighter does nothing', () => {
  const { player, run } = duel();
  player.reset([8, 0.05, 0]);
  run(1 / 60, once('light'));
  const lasts = player.duration;
  run(lasts + 0.02);
  assert.equal(player.state, 'free');
  assert.ok(player.tail, 'the rest of the clip');
  const pose = choosePose(player, 0, 0);
  assert.equal(pose.lower[0].clip, player.tail.clip);
  const from = player.character.position.clone();
  run(0.4);
  assert.ok(player.character.position.distanceTo(from) > 0.1, 'the clip goes on stepping');
  assert.ok(player.character.forward.z > 0.99, 'and does not turn the body around');
  run(2);
  assert.equal(player.tail, undefined);

  // Any move, block or action leaves the tail at once.
  for (const intent of [{ ...IDLE, move: new Vector3(1, 0, 0) }, { ...IDLE, block: true }]) {
    run(1 / 60, once('light'));
    run(lasts + 0.02);
    assert.ok(player.tail);
    run(1 / 60, () => intent);
    assert.equal(player.tail, undefined);
  }
  run(1, undefined);
  run(1 / 60, once('light'));
  run(lasts + 0.02);
  run(1 / 60, once('dodge'));
  assert.deepEqual([player.state, player.tail], ['backstep', undefined]);
});

test('a raised shield stops the blade in front of the body, and the recoil starts where it stopped', () => {
  const { player, enemy, results, run } = duel();
  enemy.reset([0, 0.05, 1.7], Math.PI);
  const block = () => ({ ...IDLE, block: true });
  run(0.3, undefined, block);
  assert.ok(enemy.hurtbox.shield, 'a raised shield is there to be hit');
  for (let i = 0; i < 200 && !results.length; i++) run(PHYSICS.step, i === 0 ? once('light') : undefined, block);
  assert.deepEqual([results, player.state], [['blocked'], 'bounce']);
  assert.ok(enemy.character.position.z - enemy.contact.z > 0.3, `contact ${enemy.contact.toArray()} of ${enemy.character.position.z}`);
  const swingEnd = MARKS[swingClip('light1', 'sword', false)].hit_end;
  const start = moveClip(player, 0).at;
  assert.ok(player.bounceFrom >= 0 && player.bounceFrom < swingEnd && Math.abs(start - player.bounceFrom - 1 / 60) < 1e-3);

  run(1, undefined, () => IDLE);
  assert.equal(enemy.hurtbox.shield, undefined);
});

test('a roll out of a run flows back into it without a stop, and nothing else starts sooner', () => {
  for (const sprint of [false, true]) {
    const { player } = duel();
    player.reset([-12, 0.05, -12]);
    const go = { move: new Vector3(0, 0, 1), sprint };
    const step = (action?: Intent['action']) => {
      const from = player.character.position.z;
      player.stamina = 100;
      player.step(PHYSICS.step, { ...go, action });
      return (player.character.position.z - from) / PHYSICS.step;
    };
    let pace = 0;
    for (let i = 0; i < 40; i++) pace = step();
    const speeds = [step('dodge')];
    while (player.state === 'roll') speeds.push(step());
    for (let i = 0; i < 6; i++) speeds.push(step());
    assert.ok(Math.min(...speeds) > pace - 0.3, `${sprint ? 'sprint' : 'run'} ${speeds.map((v) => v.toFixed(1))}`);
    // One curve out of the run and back into it: no burst.
    assert.ok(Math.max(...speeds) < 2 * pace && speeds.every((v, i) => i === 0 || Math.abs(v - speeds[i - 1]) < 1.2), speeds.map((v) => v.toFixed(1)).join(' '));
    assert.ok(Math.abs(speeds.length - 6 - ROLL.duration / PHYSICS.step) <= 2, 'the roll is as long as it was');
  }
});

test('a run over a flat floor never loses a step', () => {
  for (const angle of [0, 0.6]) {
    const { player } = duel();
    player.reset([-15, 0.05, -15], angle);
    const move = new Vector3(Math.sin(angle), 0, Math.cos(angle));
    for (let i = 0; i < 400; i++) {
      const from = player.character.position.clone();
      player.step(PHYSICS.step, { move });
      physics.step();
      const speed = player.character.position.distanceTo(from) / PHYSICS.step;
      if (i > 40) assert.ok(speed > 3.5, `step ${i} at ${speed.toFixed(1)} m/s`);
    }
  }
});

test("the player's next blow starts further into its clip, an enemy keeps the whole windup", () => {
  const { player, enemy } = duel();
  player.reset([8, 0.05, 0]);
  enemy.reset([-8, 0.05, 0]);
  const whole = swing(swingClip('light2', 'sword', false)).windup;
  for (const fighter of [player, enemy]) {
    for (let i = 0; i < 300 && fighter.attack !== 'light2'; i++) {
      fighter.stamina = 100;
      fighter.step(PHYSICS.step, { move: new Vector3(), action: i % 6 === 0 ? 'light' : undefined });
    }
    assert.equal(fighter.attack, 'light2');
  }
  assert.ok(player.timing.windup < whole - 0.05, `player ${player.timing.windup} of ${whole}`);
  assert.equal(enemy.timing.windup, whole * FIGHTERS.sentry.windup);
});

test('a held stick walks out of the follow-through of a swing, but never out of a blow already asked for', () => {
  const { player, run } = duel();
  player.reset([8, 0.05, 0]);
  const move = new Vector3(1, 0, 0);
  run(1 / 60, once('light'));
  const { windup, active, move: from, recovery } = player.timing;
  assert.ok(from < recovery - 0.05);
  run(windup + active + from - 0.05, () => ({ ...IDLE, move }));
  assert.equal(player.state, 'attack');
  run(0.1, () => ({ ...IDLE, move }));
  assert.equal(player.state, 'free');

  run(1);
  run(1 / 60, once('light'));
  run(1, (i) => ({ move, action: i === 0 || i % 6 ? undefined : 'light' }));
  assert.notEqual(player.attack, 'light1');
});

test('a light attack pressed in a roll comes out of its end', () => {
  const { player, run } = duel();
  player.reset([8, 0.05, 0]);
  const move = new Vector3(0, 0, 1);
  run(ROLL.moveFrom - 3 / 60, (i) => ({ move, action: i === 0 ? 'dodge' : i === 12 ? 'light' : undefined }));
  assert.equal(player.state, 'roll');
  run(6 / 60, () => ({ ...IDLE, move }));
  assert.deepEqual([player.state, player.attack, player.chained], ['attack', 'rolling', true]);
});

test('every blow of the sword chain reaches somebody standing in front, the travelling last one too', () => {
  for (const distance of [1.2, 1.8, 2.4]) {
    const { player, enemy, results, run } = duel();
    enemy.reset([0, 0.05, distance], Math.PI);
    enemy.readStats = () => ({ ...FIGHTERS.dummy, health: 9999 });
    enemy.restore();
    const blows: string[] = [];
    run(1.6, (i) => {
      player.stamina = 100;
      if (results.length > blows.length) blows.push(player.attack);
      return { ...IDLE, action: i < 60 && i % 6 === 0 ? 'light' : undefined };
    });
    assert.deepEqual(blows, ['light1', 'light2', 'light3'], `from ${distance} m: ${results}`);
  }
});

type Blow = { weapon: WeaponId; action?: 'light' | 'strong' };
let ring: ReturnType<typeof duel> | undefined; // one pair for the whole search: fighters stay in the physics for good

/** Two equals face each other and both swing, the second one `late` steps after the first. Stops at the first clash. */
function cross(mine: Blow, theirs: Blow, late: number, distance: number, yaw = Math.PI) {
  const { player, enemy, results, clashes, run } = (ring ??= duel());
  player.reset([15, 0.05, 10]); // away from everybody the other tests left standing
  enemy.reset([15, 0.05, 10 + distance], yaw);
  enemy.readStats = () => ({ ...FIGHTERS.player, poise: 1000 }); // no stagger, so only the blades decide
  player.readStats = enemy.readStats;
  player.restore();
  enemy.restore();
  player.weapon = mine.weapon;
  enemy.weapon = theirs.weapon;
  results.length = clashes.length = 0;
  const at = (start: number, blow: Blow): Script => (i) => ({ ...IDLE, action: i === start ? (blow.action ?? 'light') : undefined });
  const [a, b] = [at(Math.max(-late, 0), mine), at(Math.max(late, 0), theirs)];
  for (let i = 0; i < 150 && !clashes.length; i++) run(PHYSICS.step, () => a(i), () => b(i));
  return { player, enemy, results, run, clash: clashes[0] };
}

/**
 * Some moment and distance at which these two blows meet before either reaches a body. Most swings reach a body first,
 * so the search is wide and, for the outcomes, the blades count as thicker than in the game.
 */
function meeting(mine: Blow, theirs: Blow, gap = 0.5) {
  const usual = COMBAT.clashGap;
  COMBAT.clashGap = gap;
  try {
    for (const distance of [2.8, 2.4, 2, 1.6, 1.2]) {
      for (let step = 0; step <= 40; step++) {
        for (const late of [step, -step]) {
          const found = cross(mine, theirs, late, distance);
          if (found.clash && !found.results.length) return { ...found, late, distance };
        }
      }
    }
  } finally {
    COMBAT.clashGap = usual;
  }
  assert.fail(`${mine.weapon} ${mine.action ?? 'light'} never meets ${theirs.weapon} ${theirs.action ?? 'light'}`);
}

test('equal blades that meet hurt nobody and both bounce', () => {
  for (const other of ['sword', 'glaive'] as const) {
    const { player, enemy, results, run, clash } = meeting({ weapon: 'sword' }, { weapon: other }, other === 'sword' ? COMBAT.clashGap : undefined);
    assert.equal(clash?.through, false);
    assert.deepEqual([player.state, enemy.state], ['bounce', 'bounce']);
    assert.ok(player.bounceFrom > 0 && player.cut.length === 0);
    assert.equal(player.clash(enemy), undefined);
    run(1);
    assert.deepEqual(results, []);
    assert.deepEqual([player.health, enemy.health], [FIGHTERS.player.health, FIGHTERS.player.health]);
  }
});

test('a heavier blow breaks through and still hits, whichever side has it', () => {
  const first = meeting({ weapon: 'maul' }, { weapon: 'sword' });
  assert.equal(first.clash?.through, true);
  assert.deepEqual([first.player.state, first.enemy.state], ['attack', 'bounce']);
  first.run(1);
  assert.deepEqual(first.results, ['hit']);
  assert.equal(first.player.health, FIGHTERS.player.health);

  const usual = COMBAT.clashGap;
  COMBAT.clashGap = 0.5;
  const swapped = cross({ weapon: 'sword' }, { weapon: 'maul' }, -first.late, first.distance);
  COMBAT.clashGap = usual;
  assert.equal(swapped.clash?.through, true);
  assert.deepEqual([swapped.player.state, swapped.enemy.state], ['bounce', 'attack']);
  swapped.run(1);
  assert.deepEqual(swapped.results, ['hit']);
  assert.equal(swapped.enemy.health, FIGHTERS.player.health);
});

test('a strong attack that did not win goes on and hurts nobody', () => {
  // A strong sword against a light maul is about equal, two strong swords are.
  for (const [theirs, after] of [[{ weapon: 'maul' }, 'bounce'], [{ weapon: 'sword', action: 'strong' }, 'attack']] as const) {
    const { player, enemy, results, run, clash } = meeting({ weapon: 'sword', action: 'strong' }, theirs);
    assert.equal(clash?.through, false);
    assert.deepEqual([player.state, enemy.state], ['attack', after]);
    run(1.5);
    assert.deepEqual(results, []);
  }
});

test('no clash with a back turned, or when a blade passes elsewhere', () => {
  const { late, distance } = meeting({ weapon: 'sword' }, { weapon: 'sword' }, COMBAT.clashGap);
  assert.equal(cross({ weapon: 'sword' }, { weapon: 'sword' }, late, distance, 0).clash, undefined);
  assert.equal(cross({ weapon: 'sword' }, { weapon: 'sword' }, late, 7).clash, undefined);
  assert.equal(cross({ weapon: 'sword' }, { weapon: 'sword' }, late + 90, distance).clash, undefined);
});

test('a broken stance takes back a swing early in its windup, but not one about to cut', () => {
  for (const [before, kept] of [[0.3, false], [COMBAT.commit - 0.03, true], [-0.05, true]] as const) {
    for (const who of ['player', 'sentry'] as const) {
      const both = duel();
      const [swinger, other] = who === 'player' ? [both.player, both.enemy] : [both.enemy, both.player];
      const swingerDoes = once('light');
      for (let i = 0; i < 300; i++) {
        both.run(PHYSICS.step, ...(who === 'player' ? [() => swingerDoes(i)] : [undefined, () => swingerDoes(i)]) as [Script?, Script?]);
        if (swinger.state === 'attack' && swinger.timing.windup - swinger.time <= before) break;
      }
      const reached = both.results.length;
      swinger.receive(other, 1, 100);
      assert.equal(swinger.health, FIGHTERS[who].health - 1, 'damage is taken at once');
      assert.equal(swinger.state, kept ? 'attack' : 'stagger', `${who} ${before}`);
      both.run(1.5);
      assert.equal(both.results.length, kept ? 1 : reached, `${who} ${before}: ${both.results}`);
      if (!kept) continue;
      assert.deepEqual([swinger.hurtFrom, swinger.heavyBlow], ['f', true]);
    }
  }
});

test('a kept swing ends in the stagger it earned', () => {
  const { player, enemy } = duel();
  player.reset([8, 0.05, 0]);
  player.step(PHYSICS.step, { move: new Vector3(), action: 'light' });
  while (player.timing.windup - player.time > COMBAT.commit) player.step(PHYSICS.step, IDLE);
  player.receive(enemy, 1, 100);
  const end = player.timing.windup + player.timing.active;
  let last = 0;
  while (player.state === 'attack') {
    last = player.time;
    player.step(PHYSICS.step, IDLE);
  }
  assert.ok(last >= end && last < end + 2 * PHYSICS.step, `left the swing at ${last} of ${end}`);
  assert.deepEqual([player.state, player.heavyBlow], ['stagger', true]);
});

/** The duel with a paired blow on offer: by default the sentry stands 1.2 m ahead with its back to the player. */
function pair(distance = 1.2, yaw = 0, at: [number, number] = [0, 0]) {
  const both = duel();
  const { player, enemy, run } = both;
  player.reset([at[0], 0.05, at[1]]);
  enemy.reset([at[0], 0.05, at[1] + distance], yaw);
  run(0.1);
  const press = (rest: Partial<Intent> = {}) => run(PHYSICS.step, () => ({ ...IDLE, ...rest, prey: [enemy], action: 'light' }));
  return { ...both, press };
}

test('a light attack from close behind is a paired blow, from the front, from afar or with the back to it a swing', () => {
  const started = pair();
  started.press();
  assert.deepEqual([started.player.state, started.enemy.state], ['execute', 'executed']);

  for (const [why, both] of [['from the front', pair(1.2, Math.PI)], ['too far', pair(1.7)], ['facing away', pair(1.2)]] as const) {
    if (why === 'facing away') both.player.reset([0, 0.05, 0], Math.PI);
    both.press();
    assert.deepEqual([both.player.state, both.enemy.state], ['attack', 'free'], why);
  }

  // Attacking or drinking does not save, dodging does.
  for (const [action, caught] of [['light', true], ['use', true], ['dodge', false]] as const) {
    const busy = pair();
    busy.enemy.supplies.tonic = 1;
    busy.run(PHYSICS.step, undefined, once(action));
    busy.press();
    assert.equal(busy.enemy.state === 'executed', caught, action);
  }
});

test('no paired blow through a wall, without room behind the struck one, or over a ledge', () => {
  const wall = new Scene();
  const stone = new MeshStandardMaterial();
  addBox(wall, physics, [2, 3, 0.1], [-18, 1.5, -12 + 0.6], stone); // between the two
  addBox(wall, physics, [2, 3, 0.1], [-18, 1.5, -6 + 1.2 + 1.4], stone); // too close behind the struck one
  addBox(wall, physics, [2, 3, 0.1], [-18, 1.5, 0 + 1.2 + 2.3], stone); // far enough behind it
  physics.step();
  for (const [at, starts] of [[[-18, -12], false], [[-18, -6], false], [[-18, 0], true], [[0, 18.3], false], [[0, 16], true]] as const) {
    const both = pair(1.2, 0, [...at]);
    both.press();
    assert.equal(both.player.state === 'execute', starts, `at ${at}`);
  }
});

test('a backstab whatever the stick does, but a sprint is always the running attack', () => {
  const move = new Vector3(0, 0, 0.5);
  for (const stick of [move, new Vector3()]) {
    const both = pair();
    both.press({ move: stick });
    assert.equal(both.player.state, 'execute', `stick ${stick.length()}`);
  }

  const running = pair(2.2);
  running.run(0.15, () => ({ move: new Vector3(0, 0, 1), sprint: true }));
  running.press({ move: new Vector3(0, 0, 1), sprint: true });
  assert.deepEqual([running.player.state, running.player.attack], ['attack', 'running']);
});

test('after a parry the light attack is the front blow, whatever the stick does, and it takes the swing of a victim with it', () => {
  for (const weapon of WEAPON_IDS) {
    const { player, enemy, results, run } = duel();
    player.weapon = weapon;
    const hitStep = Math.round((ATTACKS.light1.windup * FIGHTERS.sentry.windup) / PHYSICS.step);
    const parryStep = hitStep - Math.round((PARRY.from + PARRY.to) / 2 / PHYSICS.step);
    run(1.1, (i) => ({ ...IDLE, action: i === parryStep ? 'parry' : undefined }), once('light'));
    assert.equal(enemy.state, 'parried', weapon);
    run(0.3, (i) => ({ move: new Vector3(0, 0, 0.3), prey: [enemy], action: i === 0 ? 'light' : undefined }));
    assert.deepEqual([player.state, enemy.state, partOf(enemy).clip], ['execute', 'executed', 'riposted'], weapon);
    assert.deepEqual(results, ['parried']);
  }

  const swinging = pair(0.8); // its own swing steps away from the player
  swinging.run(PHYSICS.step, undefined, once('light'));
  while (swinging.enemy.timing.windup - swinging.enemy.time > 0.05) swinging.run(PHYSICS.step);
  swinging.press();
  swinging.run(1);
  assert.deepEqual([swinging.enemy.state, swinging.results], ['executed', []]);
});

test('a parry is answered from where the blow could reach, by a button pressed at once', () => {
  for (const [weapon, distance] of [['sword', 1.7], ['glaive', 2.1]] as const) {
    const { player, enemy, results, run } = duel();
    enemy.weapon = weapon;
    enemy.reset([0, 0.05, distance], Math.PI);
    run(0.1);
    run(PHYSICS.step, undefined, once('light'));
    while (enemy.timing.windup - enemy.time > (PARRY.from + PARRY.to) / 2) run(PHYSICS.step);
    run(PHYSICS.step, once('parry'));
    while (enemy.state === 'attack') run(PHYSICS.step);
    run(PHYSICS.step, () => ({ ...IDLE, prey: [enemy], action: 'light' }));
    while (player.state === 'parry') run(PHYSICS.step, () => ({ ...IDLE, prey: [enemy] }));
    assert.deepEqual([results, player.state, enemy.state], [['parried'], 'execute', 'executed'], weapon);
    const full = FIGHTERS.sentry.health;
    const whole = ATTACKS.light1.damage * COMBAT.criticalDamage;
    run(pairTimes('riposte').stab - player.time - 0.06);
    assert.equal(enemy.health, full, 'not before the blade');
    const between = player.character.position.distanceTo(enemy.character.position);
    assert.ok(between > 0.7 && between < 1.2, `the blade goes in from ${between} m`);
    run(0.1);
    assert.equal(enemy.health, full - whole, weapon);
  }
});

test('the blade of a paired blow hurts at its mark, a killed one goes limp only when let go', () => {
  const { player, enemy, press, run } = pair();
  enemy.health = 1;
  press();
  run(pairTimes('execute').stab - 0.05);
  assert.equal(enemy.health, 1);
  run(0.1);
  assert.ok(enemy.health <= 0 && enemy.alive, 'on the blade');
  run(pairTimes('execute').release - pairTimes('execute').stab);
  assert.deepEqual([enemy.state, enemy.letGo, player.state], ['dead', true, 'execute']);
  assert.ok(enemy.blow.z > 0, 'pushed away');
});

test('a survivor lies, gets up and only then can be hurt again, the one who struck is free first, nobody else may touch them', () => {
  const { player, enemy, press, run } = pair();
  press();
  const third = new Fighter(physics, 'sentry', [3, 0.05, 0]);
  for (const fighter of [player, enemy]) assert.equal(fighter.receive(third, 10, 100), 'missed');
  run(1);
  assert.equal(enemy.health, FIGHTERS.sentry.health - ATTACKS.light1.damage * COMBAT.criticalDamage);
  assert.ok(Math.abs(enemy.character.position.z - player.character.position.z - 0.6) < 0.15, 'the blade has gone in from 1.3 m and a step');
  run(1.2);
  assert.deepEqual([player.state, enemy.state], ['free', 'executed']);
  run(0.5);
  assert.equal(enemy.state, 'rise');
  assert.equal(enemy.receive(player, 10, 100), 'missed');
  run(1.6);
  assert.equal(enemy.state, 'free');
  assert.equal(enemy.receive(player, 1, 1), 'hit');
});

test('the paired blow works for any fighter with the flag, on any other', () => {
  const { player, enemy, run } = pair(1.2, Math.PI);
  player.reset([0, 0.05, 0], Math.PI); // the player looks away from the sentry
  run(PHYSICS.step, undefined, () => ({ ...IDLE, prey: [player], action: 'light' }));
  assert.equal(enemy.state, 'attack', 'a sentry has no flag');
  run(3);
  enemy.readStats = () => ({ ...FIGHTERS.sentry, executes: true });
  player.reset([0, 0.05, 0], Math.PI);
  enemy.reset([0, 0.05, 1.2], Math.PI);
  run(0.1);
  run(PHYSICS.step, undefined, () => ({ ...IDLE, prey: [player], action: 'light' }));
  assert.deepEqual([enemy.state, player.state], ['execute', 'executed']);
  run(1);
  assert.equal(player.health, FIGHTERS.player.health - ATTACKS.light1.damage * COMBAT.criticalDamage);
});

test('sitting by a fire: turned to it and out of it, out of reach, and the stick cuts getting up short', () => {
  const { player, enemy, run } = duel();
  player.reset([8, 0.05, 0], Math.PI / 2);
  const fire = new Vector3(8, 0, 1);
  player.sit(fire);
  run(3);
  assert.equal(player.state, 'sit');
  assert.ok(player.character.forward.z > 0.99, 'faces the fire');
  assert.ok(fire.z - player.character.position.z > RULES.sitDistance - 0.02, `at ${player.character.position.z}`);
  assert.equal(player.receive(enemy, 10, 10), 'missed');

  const move = () => ({ ...IDLE, move: new Vector3(1, 0, 0) });
  player.standUp();
  run(moveMark('stand_up') - 0.1, move);
  assert.equal(player.state, 'standUp');
  run(0.2, move);
  assert.equal(player.state, 'free');

  player.sit(fire);
  run(0.1);
  player.standUp();
  assert.equal(player.state, 'free', 'barely bent');
});

test('past its end a clip holds its last pose, only a loop goes round', () => {
  const end = Math.fround(1.4166666); // a mark rounded to 1.4167 lies past it
  assert.equal(clipTime({ clip: 'sit_down', weight: 1, at: 1.4167 }, end), end);
  assert.equal(clipTime({ clip: 'idle', weight: 1, at: 2.5 }, 2), 0.5);
  assert.equal(clipTime({ clip: 'walk_f', weight: 1, loop: 1.25 }, 2), 0.5);
});

test('a sentry with its back turned hears a run, but is walked up on and struck from behind', () => {
  const ways = { walk: [0.35, false], run: [1, false], sprint: [1, true] } as const;
  const struck = Object.entries(ways).map(([way, [stick, sprint]]) => {
    let count = 0;
    for (let i = 0; i < 20; i++) {
      const { player, enemy, run } = duel();
      enemy.reset([0, 0.05, 6]);
      player.reset([(i - 10) * 0.03, 0.05, -i * 0.05]); // never quite the same way up
      const brain = new EnemyBrain(enemy, physics); // where it stands and looks now is its post
      for (let step = 0; step < 600 && player.state === 'free' && player.alive; step++) {
        const to = enemy.character.position.clone().sub(player.character.position).setY(0);
        const close = to.length() < COMBAT.backstabRange - 0.05;
        // A sprint would give the running attack, so it is let go just before the blow.
        const fast = sprint && to.length() > 2;
        run(PHYSICS.step, () => ({ move: to.normalize().multiplyScalar(stick), sprint: fast, prey: [enemy], action: close ? 'light' : undefined }), () => brain.think(PHYSICS.step, player, []));
      }
      if (enemy.state === 'executed') count++;
      enemy.reset([30, 0.05, 30]); // out of the way of the next one
      player.reset([-30, 0.05, 30]);
    }
    return [way, count] as const;
  });
  const { walk, run, sprint } = Object.fromEntries(struck);
  assert.ok(walk >= 18 && run <= 2 && sprint <= 2, JSON.stringify(struck));
});

test('a sentry leaves its back open for a moment after a swing, and then turns', () => {
  const { player, enemy, run } = duel();
  const brain = new EnemyBrain(enemy, physics);
  const step = () => run(PHYSICS.step, () => IDLE, () => brain.think(PHYSICS.step, player, []));
  for (let i = 0; i < 1200 && enemy.state !== 'attack'; i++) step();
  for (let i = 0; i < 1200 && enemy.state === 'attack'; i++) step(); // a combo goes on by itself
  assert.equal(enemy.state, 'free');
  const { position, forward } = enemy.character;
  player.reset(position.clone().addScaledVector(forward, -1.2).toArray());
  let open = 0;
  const behind = () => enemy.character.forward.angleTo(player.character.position.clone().sub(position).setY(0)) > Math.PI - COMBAT.backstabAngle;
  for (; open < 300 && behind(); open++) step();
  const seconds = open * PHYSICS.step;
  assert.ok(seconds > 0.35 && seconds < 0.8, `${seconds} s`);
});
