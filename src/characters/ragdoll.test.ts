import assert from 'node:assert/strict';
import { test } from 'node:test';
import RAPIER from '@dimforge/rapier3d-compat';
import { BoxGeometry, Mesh, MeshStandardMaterial, Object3D, Quaternion, Scene, Vector3, type Vector3Tuple } from 'three';
import { Fighter, type Intent } from '../combat/fighter.ts';
import { PHYSICS } from '../config.ts';
import { createPhysics } from '../core/physics.ts';
import { addBox } from '../world/level.ts';
import { Mover } from '../world/mover.ts';
import { Ragdoll, readBones, readSkeleton } from './ragdoll.ts';

const physics = await createPhysics();
addBox(new Scene(), physics, [40, 1, 40], [0, -0.5, 0], new MeshStandardMaterial());

/** The joints of the UE5 mannequin, where they roughly are, without the models: those are not in git. */
function model(): Object3D {
  const root = new Object3D();
  const add = (name: string, at: Vector3Tuple, parent: Object3D = root) => {
    const bone = new Object3D();
    bone.name = name;
    parent.add(bone);
    bone.position.set(...at).sub(parent.getWorldPosition(new Vector3()));
    bone.updateWorldMatrix(true, false);
    return bone;
  };
  const pelvis = add('pelvis', [0, 0.96, 0]);
  const chest = add('spine_02', [0, 1.1, 0], pelvis);
  add('head', [0, 1.62, 0], add('neck_01', [0, 1.5, 0], chest));
  for (const [side, x] of [['l', 1], ['r', -1]] as const) {
    const upper = add(`upperarm_${side}`, [0.18 * x, 1.45, 0], chest);
    add(`hand_${side}`, [0.5 * x, 0.98, 0.04], add(`lowerarm_${side}`, [0.36 * x, 1.2, -0.02], upper));
    const thigh = add(`thigh_${side}`, [0.1 * x, 0.93, 0], pelvis);
    add(`foot_${side}`, [0.11 * x, 0.09, 0], add(`calf_${side}`, [0.11 * x, 0.51, 0.01], thigh));
  }
  return root;
}

const DT = PHYSICS.step;
const IDLE: Intent = { move: new Vector3() };

/** A sentry standing at `at`, killed by a blow that comes from behind them (towards +Z), its corpse already limp. */
function kill(at: Vector3Tuple = [0, 0.02, 0], push = new Vector3(0, 0.5, 2)) {
  const fighter = new Fighter(physics, 'sentry', at);
  const body = model();
  const skeleton = readSkeleton(body);
  fighter.character.object.add(body);
  fighter.character.render(1);
  const bones = readBones(skeleton);
  fighter.die();
  const corpse = (fighter.corpse = new Ragdoll(physics, skeleton, bones, bones, DT, new Vector3(), push));
  return { fighter, corpse, skeleton };
}

function run(seconds: number, fighters: Fighter[], does: (fighter: Fighter) => Intent = () => IDLE, after = () => {}) {
  for (let i = 0; i < seconds / DT; i++) {
    for (const fighter of fighters) fighter.step(DT, does(fighter));
    physics.step();
    for (const { corpse } of fighters) corpse?.step(DT, fighters);
    after();
  }
}

/** How far the joints are apart, the worst of them. */
function gap({ corpse, skeleton }: ReturnType<typeof kill>, anchors: Vector3[]): number {
  return Math.max(
    ...anchors.map((anchor, i) => {
      const child = i + 1;
      const parent = corpse.parts[skeleton[child].part.parent!].body;
      const at = anchor.clone().applyQuaternion(new Quaternion().copy(parent.rotation())).add(parent.translation());
      return at.distanceTo(corpse.parts[child].body.translation());
    }),
  );
}

test('a killed body falls along the blow, stays whole and goes to sleep', () => {
  const dead = kill();
  const { fighter, corpse, skeleton } = dead;
  const anchors = skeleton.slice(1).map(({ part, bone }) =>
    bone.getWorldPosition(new Vector3()).sub(skeleton[part.parent!].bone.getWorldPosition(new Vector3())));
  let worst = 0;
  run(5, [fighter], undefined, () => (worst = Math.max(worst, gap(dead, anchors))));
  assert.ok(worst < 0.06, `a joint came ${worst} m apart`);
  assert.ok(gap(dead, anchors) < 0.01, `lies with a joint ${gap(dead, anchors)} m apart`);
  assert.ok(corpse.asleep, 'still moving');
  for (const { body } of corpse.parts) {
    const { x, y, z } = body.translation();
    assert.ok(y > 0 && y < 0.45, `a part lies at ${y}`);
    assert.ok(Math.hypot(x, z) < 2.5, `a part flew to ${x}, ${z}`);
  }
  assert.ok(corpse.parts[2].body.translation().z > 0.3, 'did not fall along the blow');
  // Knees bend back only: seen from the thigh, the calf never goes forward.
  for (const calf of [8, 10]) {
    const turn = new Quaternion().copy(corpse.parts[calf - 1].body.rotation()).invert().multiply(new Quaternion().copy(corpse.parts[calf].body.rotation()));
    assert.ok(2 * turn.x * Math.sign(turn.w) > -0.1, `a knee bends the wrong way: ${turn.x}`);
  }
  fighter.reset([30, 0.02, 30]);
});

test('physics takes the body over exactly as it stood', () => {
  const body = model();
  const skeleton = readSkeleton(body);
  // Bent every which way, also off the axis of the hinges.
  skeleton.forEach(({ bone }, i) => bone.quaternion.setFromAxisAngle(new Vector3(Math.sin(i), Math.cos(2 * i), 0.5).normalize(), 0.4));
  body.position.set(3, 1, 3);
  body.rotation.y = 2;
  const posed = readBones(skeleton);
  const corpse = new Ragdoll(physics, skeleton, posed, posed, DT, new Vector3(), new Vector3());
  corpse.render(1);
  readBones(skeleton).forEach(({ at, turn }, i) => {
    assert.ok(at.distanceTo(posed[i].at) < 1e-4, `${skeleton[i].part.bone} jumped ${at.distanceTo(posed[i].at)} m`);
    assert.ok(turn.angleTo(posed[i].turn) < 1e-3, `${skeleton[i].part.bone} turned ${turn.angleTo(posed[i].turn)}`);
  });
  corpse.remove();
});

test('a roll through a corpse moves it', () => {
  const { fighter, corpse } = kill([0, 0.02, 0], new Vector3());
  run(6, [fighter]);
  const lay = corpse.position.clone();
  const player = new Fighter(physics, 'player', [0.2, 0.02, -1.2]);
  run(1, [fighter, player], (who) => (who === player && player.state === 'free' && player.character.position.z < -1 ? { move: new Vector3(0, 0, 1), action: 'dodge' } : IDLE));
  assert.ok(corpse.position.distanceTo(lay) > 0.2, `the corpse moved only ${corpse.position.distanceTo(lay)}`);
  fighter.reset([30, 0.02, 30]);
  player.reset([-10, 0.02, 0]);
});

test('walking through a corpse drags it along and does not slow the walker', () => {
  const walk: Intent = { move: new Vector3(0, 0, 1) };
  const walker = () => new Fighter(physics, 'player', [0.05, 0.02, -2]);
  const alone = walker();
  run(2, [alone], () => walk);
  const free = alone.character.position.clone();
  alone.reset([-10, 0.02, 0]);

  const { fighter, corpse } = kill([0, 0.02, 0], new Vector3());
  run(6, [fighter]);
  assert.ok(corpse.asleep);
  const lay = corpse.position.clone();
  const player = walker();
  let highest = 0;
  run(2, [fighter, player], (who) => (who === player ? walk : IDLE), () => (highest = Math.max(highest, corpse.position.y)));
  assert.ok(player.character.position.distanceTo(free) < 0.01, `the walker ended ${player.character.position.distanceTo(free)} m off`);
  const moved = corpse.position.distanceTo(lay);
  assert.ok(moved > 0.3, `the corpse moved only ${moved}`);
  assert.ok(corpse.position.z < player.character.position.z + 1 && highest < 1, `the corpse shot away to ${corpse.position.z}, ${highest} up`);
  fighter.reset([30, 0.02, 30]);
  player.reset([-10, 0.02, 0]);
});

test('after a respawn there is nothing left of the corpse', () => {
  const fighter = new Fighter(physics, 'sentry', [10, 0.02, 10]);
  fighter.reset([30, 0.02, 30]);
  const before = physics.bodies.len();
  const dead = kill([10, 0.02, 0]);
  run(0.5, [dead.fighter]);
  dead.fighter.reset([10, 0.02, 0]);
  assert.equal(dead.fighter.corpse, undefined);
  assert.equal(physics.bodies.len(), before + 1); // the fighter itself
  assert.ok(dead.fighter.alive);
  dead.fighter.reset([30, 0.02, 30]);
});

test('a lift takes a corpse up and is not held by one', () => {
  const floor = new Mesh(new BoxGeometry(3, 0.2, 3), new MeshStandardMaterial());
  floor.position.set(-10, 0.1, -10);
  const collider = physics.createCollider(RAPIER.ColliderDesc.cuboid(1.5, 0.1, 1.5).setTranslation(-10, 0.1, -10));
  const lift = new Mover('lift', 'test', 4, floor, [collider], false);
  const { fighter, corpse } = kill([-10, 0.22, -10], new Vector3());
  run(3, [fighter]);
  const rider = new Fighter(physics, 'player', [20, 0.02, 20]);
  lift.up = true;
  for (let i = 0; i < 90; i++) {
    lift.step(DT, rider.character, [], [corpse]);
    run(DT, [fighter]);
  }
  assert.ok(Math.abs(corpse.position.y - 4.3) < 0.3, `the corpse is at ${corpse.position.y}`);
  fighter.reset([30, 0.02, 30]);
  physics.removeCollider(collider, false);
});
