import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Vector3 } from 'three';
import { Fighter } from '../combat/fighter.ts';
import { ATTACKS, PHYSICS, type AttackName } from '../config.ts';
import { WEAPON_IDS } from '../items.ts';
import { MARKS, react, swing, swingClip } from '../marks.ts';
import { createPhysics } from '../core/physics.ts';
import bodyPaths from '../body-paths.json' with { type: 'json' };
import { choosePose, CLIP_NAMES, footwork, rootAt, swingTime } from './moves.ts';

const physics = await createPhysics();

test('a swing never plays backwards and cuts exactly while the hit is active, with every weapon', () => {
  for (const weapon of WEAPON_IDS) {
    for (const attack of Object.keys(ATTACKS) as AttackName[]) {
      for (const twoHanded of [false, true]) {
        const clip = swingClip(attack, weapon, twoHanded);
        assert.ok(CLIP_NAMES.includes(clip), clip);
        const timing = { ...ATTACKS[attack], ...swing(clip), windup: 1 }; // a slow enemy
        for (const chained of [false, true]) {
          const at = (time: number) => swingTime({ attack, weapon, twoHanded, timing, time, chained });
          for (let t = 0; t < 1 + timing.active + timing.recovery; t += 0.01) assert.ok(at(t + 0.01) > at(t), `${clip} at ${t}`);
        }
        const at = (time: number) => swingTime({ attack, weapon, twoHanded, timing, time, chained: false });
        const cut = at(1 + timing.active) - at(1);
        assert.ok(cut > 0.1 && cut < 0.3, `${clip} cuts for ${cut}`);
        if (attack !== 'strong') assert.ok(react(`${clip}_recoil`) > 0.3, `${clip} has no recoil`);
      }
    }
  }
  assert.ok(MARKS.guard_hit_light.end < MARKS.guard_hit_heavy.end);
});

test('the weights of every pose add up to one, in any direction', () => {
  const fighter = new Fighter(physics, 'player', [0, 0, 0]);
  for (const [twoHanded, blocking] of [[false, false], [true, false], [false, true], [true, true]]) {
    for (const speed of [0, 0.5, 2, 4, 6.5]) {
      for (let angle = 0; angle < 6.3; angle += 0.4) {
        Object.assign(fighter, { twoHanded, blocking });
        const velocity = new Vector3(Math.sin(angle), 0, Math.cos(angle)).multiplyScalar(speed);
        fighter.character.step(PHYSICS.step, velocity, { snap: true, face: new Vector3() });
        const pose = choosePose(fighter, 0.3, 1);
        for (const samples of [pose.lower, pose.upper]) {
          assert.ok(Math.abs(samples.reduce((sum, { weight }) => sum + weight, 0) - 1) < 1e-9);
          for (const { clip } of samples) assert.ok(CLIP_NAMES.includes(clip), clip);
        }
      }
    }
  }
});

test('moving to the left plays the step to the left', () => {
  const fighter = new Fighter(physics, 'player', [0, 0, 0]);
  const forward = fighter.character.forward;
  const left = new Vector3(0, 1, 0).cross(forward);
  fighter.character.step(PHYSICS.step, left.multiplyScalar(4), { snap: true, face: new Vector3() });
  const main = choosePose(fighter, 0, 0).lower.reduce((a, b) => (b.weight > a.weight ? b : a));
  assert.equal(main.clip, 'run_l');
});

test('the feet go as fast as the body', () => {
  const fighter = new Fighter(physics, 'player', [0, 0, 0]);
  const ways = { ahead: 0, 'ahead and left': 0.5, left: Math.PI / 2, back: Math.PI, right: -Math.PI / 2 };
  for (const twoHanded of [false, true]) {
    for (const [way, angle] of Object.entries(ways)) {
      for (const speed of [0.5, 1.7, 2.5, 4]) {
        fighter.twoHanded = twoHanded;
        fighter.character.step(PHYSICS.step, new Vector3(Math.sin(angle), 0, Math.cos(angle)).multiplyScalar(speed), { snap: true, face: new Vector3() });
        assert.ok(Math.abs(footwork(fighter).speed - speed) < 0.01, `${way} at ${speed}, both hands ${twoHanded}: ${footwork(fighter).speed}`);
      }
    }
  }
});

test('the rules know where the body is in every clip', () => {
  for (const clip of CLIP_NAMES) assert.ok(clip in bodyPaths, clip);
});

test('the root of a clip is followed between its frames and stays at its ends', () => {
  assert.deepEqual(rootAt('light1', 0.5), [0, 0]); // on the spot: no path
  const end = rootAt('roll', 10);
  assert.ok(end[1] > 2, `rolls ${end[1]} m ahead`);
  assert.deepEqual(rootAt('roll', 0), [0, 0]);
  const [a, b, between] = [rootAt('roll', 11 / 60), rootAt('roll', 12 / 60), rootAt('roll', 11.5 / 60)];
  assert.ok(Math.abs(between[1] - (a[1] + b[1]) / 2) < 1e-9);
});
