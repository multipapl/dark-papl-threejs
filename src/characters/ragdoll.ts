import RAPIER from '@dimforge/rapier3d-compat';
import { MathUtils, Quaternion, Vector3, type Object3D } from 'three';
import { RAGDOLL, RULES } from '../config.ts';
import type { Fighter } from '../combat/fighter.ts';
import { GROUPS } from '../core/physics.ts';

// The limp body: eleven capsules on joints, each drives one bone. A capsule goes from its bone to the bone `to` (`past` of
// that way). A ball joint may turn `cone` rad from the rest pose, that cone leant `forward` rad like a hip, a hinge bends only towards `bends` (+1 forward, -1 back),
// at most `flex` rad. `push` is how much of the killing blow it takes. A parent stands before its children.
type Part = { bone: string; to: string; radius: number; past?: number; parent?: number; cone?: number; forward?: number; bends?: number; flex?: number; push: number };
const PARTS: Part[] = [
  { bone: 'pelvis', to: 'spine_02', radius: 0.12, push: 0.7 },
  { bone: 'spine_02', to: 'neck_01', radius: 0.14, parent: 0, cone: 0.6, push: 1 },
  { bone: 'neck_01', to: 'head', radius: 0.1, past: 2.2, parent: 1, cone: 0.7, push: 1 },
  { bone: 'upperarm_l', to: 'lowerarm_l', radius: 0.055, parent: 1, cone: 2, push: 0.8 },
  { bone: 'lowerarm_l', to: 'hand_l', radius: 0.05, past: 1.3, parent: 3, bends: 1, flex: 2.4, push: 0.6 },
  { bone: 'upperarm_r', to: 'lowerarm_r', radius: 0.055, parent: 1, cone: 2, push: 0.8 },
  { bone: 'lowerarm_r', to: 'hand_r', radius: 0.05, past: 1.3, parent: 5, bends: 1, flex: 2.4, push: 0.6 },
  { bone: 'thigh_l', to: 'calf_l', radius: 0.085, parent: 0, cone: 1.4, forward: 0.7, push: 0.35 },
  { bone: 'calf_l', to: 'foot_l', radius: 0.065, past: 1.1, parent: 7, bends: -1, flex: 2.3, push: 0.1 },
  { bone: 'thigh_r', to: 'calf_r', radius: 0.085, parent: 0, cone: 1.4, forward: 0.7, push: 0.35 },
  { bone: 'calf_r', to: 'foot_r', radius: 0.065, past: 1.1, parent: 9, bends: -1, flex: 2.3, push: 0.1 },
];

const MAX_SPEED = 9; // m/s and rad/s, or a corpse squeezed into a corner flies out of it
const MAX_SPIN = 12;

/** The bones of one model that physics takes over, with their rest pose. Read it before the model is posed or placed. */
export type Skeleton = { part: Part; bone: Object3D; end: Object3D; rest: Quaternion; along: Vector3 }[];

export function readSkeleton(model: Object3D): Skeleton {
  return PARTS.map((part) => {
    const [bone, end] = [part.bone, part.to].map((name) => model.getObjectByName(name)!);
    const along = end.getWorldPosition(new Vector3()).sub(bone.getWorldPosition(new Vector3())).normalize();
    return { part, bone, end, rest: bone.getWorldQuaternion(new Quaternion()), along };
  });
}

/** Where the bones are now, in the world. */
export function readBones(skeleton: Skeleton) {
  return skeleton.map(({ bone, end }) => ({
    at: bone.getWorldPosition(new Vector3()),
    end: end.getWorldPosition(new Vector3()),
    turn: bone.getWorldQuaternion(new Quaternion()),
  }));
}
export type Bones = ReturnType<typeof readBones>;

type Limp = {
  body: RAPIER.RigidBody;
  offset: Quaternion; // from the body to its bone
  along: Vector3; // the capsule, from the joint to its end, in the body
  radius: number;
  at: Vector3; before: Vector3; turn: Quaternion; turnBefore: Quaternion; // the last two steps, for the picture
};

export class Ragdoll {
  readonly parts: Limp[];
  private skeleton: Skeleton;
  private physics: RAPIER.World;
  private calm = 0;
  private gone = false;

  /**
   * Takes the body as it stands: `now` and, `dt` seconds earlier, `then`, so it goes on moving the way it was.
   * `drift` is what the whole fighter moves with, `blow` the push of the killing blow, both m/s.
   */
  constructor(physics: RAPIER.World, skeleton: Skeleton, now: Bones, then: Bones, dt: number, drift: Vector3, blow: Vector3, size = 1) {
    this.physics = physics;
    this.skeleton = skeleton;
    // A frame is how far a part has turned from the rest pose: identity at rest, so joints measure from there.
    const frames = (bones: Bones) => bones.map(({ turn }, i) => turn.clone().multiply(skeleton[i].rest.clone().invert()));
    const [frame, was] = [frames(now), frames(then)];
    const hinges = skeleton.map(({ part, along }, i) => {
      if (!part.bends) return undefined;
      const upper = skeleton[part.parent!].along;
      const axis = upper.clone().cross(new Vector3(0, 0, part.bends)).normalize();
      const angle = (to: Vector3) => Math.atan2(upper.clone().cross(to).dot(axis), upper.dot(to));
      const rest = angle(along);
      // A hinge can only stand at an angle of its own axis, whatever else the clip did with it goes into `offset`.
      const bend = MathUtils.clamp(angle(now[i].end.clone().sub(now[i].at).applyQuaternion(frame[part.parent!].clone().invert())) - rest, -rest, part.flex! - rest);
      const turn = new Quaternion().setFromAxisAngle(axis, bend);
      frame[i].copy(frame[part.parent!]).multiply(turn);
      was[i].copy(was[part.parent!]).multiply(turn);
      return { axis, min: -rest, max: part.flex! - rest };
    });

    this.parts = skeleton.map(({ part }, i) => {
      const { at, end, turn } = now[i];
      const along = end.clone().sub(at).multiplyScalar(part.past ?? 1).applyQuaternion(frame[i].clone().invert());
      const middle = along.clone().multiplyScalar(0.5);
      // The speed of the middle of the part and its spin, from the two poses.
      const centre = middle.clone().applyQuaternion(frame[i]).add(at);
      const speed = centre.sub(middle.clone().applyQuaternion(was[i]).add(then[i].at)).divideScalar(dt || 1).add(drift).addScaledVector(blow, part.push);
      const delta = frame[i].clone().multiply(was[i].clone().invert());
      if (delta.w < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w);
      const spin = new Vector3(delta.x, delta.y, delta.z).multiplyScalar(2 / (dt || 1));
      speed.clampLength(0, MAX_SPEED);
      spin.clampLength(0, MAX_SPIN);

      const body = physics.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(at.x, at.y, at.z)
          .setRotation(frame[i])
          .setLinvel(speed.x, speed.y, speed.z)
          .setAngvel(spin)
          .setLinearDamping(0.1)
          .setAngularDamping(2.5)
          .setGravityScale(RAGDOLL.weight)
          .setAdditionalSolverIterations(8)
          .setCcdEnabled(true), // not the soft kind: that one throws jointed parts about and through floors
      );
      const length = along.length();
      const radius = part.radius * size;
      const reach = along.clone();
      physics.createCollider(
        RAPIER.ColliderDesc.capsule(Math.max(length / 2 - radius / 2, 0.01), radius)
          .setTranslation(middle.x, middle.y, middle.z)
          .setRotation(new Quaternion().setFromUnitVectors(new Vector3(0, 1, 0), along.divideScalar(length)))
          .setDensity(500) // half a real body: a light corpse is the fun of it
          .setFriction(RAGDOLL.friction)
          .setCollisionGroups(GROUPS.corpse),
        body,
      );
      return { body, along: reach, radius, offset: frame[i].clone().invert().multiply(turn), at: at.clone(), before: at.clone(), turn: frame[i].clone(), turnBefore: frame[i].clone() };
    });

    for (let i = 1; i < this.parts.length; i++) {
      const parent = skeleton[i].part.parent!;
      const anchor = now[i].at.clone().sub(now[parent].at).applyQuaternion(frame[parent].clone().invert());
      const hinge = hinges[i];
      const data = hinge ? RAPIER.JointData.revolute(anchor, new Vector3(), hinge.axis) : RAPIER.JointData.spherical(anchor, new Vector3());
      const joint = physics.createImpulseJoint(data, this.parts[parent].body, this.parts[i].body, true);
      if (hinge) (joint as RAPIER.RevoluteImpulseJoint).setLimits(hinge.min, hinge.max);
    }
  }

  /** The hips, what a lift looks at. */
  get position(): Vector3 {
    return this.parts[0].at;
  }

  get asleep(): boolean {
    return this.gone || this.parts.every(({ body }) => body.isSleeping());
  }

  wake(): void {
    if (!this.gone) for (const { body } of this.parts) body.wakeUp();
  }

  /** Goes up or down with a lift. */
  carry(up: number): void {
    if (this.gone) return;
    for (const { body, at, before } of this.parts) {
      const { x, y, z } = body.translation();
      body.setTranslation({ x, y: y + up, z }, true);
      at.y += up;
      before.y += up;
    }
  }

  /**
   * The legs of whoever walks through shove the parts and take them along. By speed and not by a solid shape: squeezed
   * between a solid one and a wall, a corpse goes through the floor.
   */
  private shove(walker: Fighter): void {
    const { position, heading } = walker.character;
    if (Math.hypot(this.position.x - position.x, this.position.z - position.z) > 1.5) return;
    for (const { body, along, radius } of this.parts) {
      const from = new Vector3().copy(body.translation());
      const span = along.clone().applyQuaternion(new Quaternion().copy(body.rotation()));
      const flat = span.x ** 2 + span.z ** 2;
      const t = flat > 0 ? MathUtils.clamp(((position.x - from.x) * span.x + (position.z - from.z) * span.z) / flat, 0, 1) : 0.5;
      const point = from.addScaledVector(span, t);
      const out = new Vector3(point.x - position.x, 0, point.z - position.z);
      const distance = out.length();
      const overlap = RAGDOLL.legs + radius - distance;
      if (overlap <= 0 || point.y < position.y - 0.3 || point.y > position.y + 0.8) continue;
      const speed = new Vector3().copy(body.velocityAtPoint(point)).setY(0);
      out.divideScalar(distance || 1);
      const push = Math.max(Math.max(heading.dot(out), 0) * RAGDOLL.lead + overlap * 4 - speed.dot(out), 0);
      const change = heading.clone().sub(speed).multiplyScalar(heading.lengthSq() > 0.25 ? RAGDOLL.drag : 0).addScaledVector(out, push);
      if (change.lengthSq() < 0.01) continue;
      this.calm = 0;
      body.applyImpulseAtPoint(change.multiplyScalar(body.mass()), point, true);
    }
  }

  /** After the step of the physics. */
  step(dt: number, fighters: Fighter[]): void {
    if (this.gone) return;
    for (const { body, at, before, turn, turnBefore } of this.parts) {
      before.copy(at);
      turnBefore.copy(turn);
      at.copy(body.translation());
      turn.copy(body.rotation());
    }
    if (this.position.y < RULES.killHeight) return this.remove();
    for (const fighter of fighters) if (fighter.alive) this.shove(fighter);
    if (this.asleep) return;

    // By how far it really went: a limit and a floor that fight each other leave a velocity that moves nothing.
    let fastest = 0;
    this.parts.forEach(({ body, at, before, turn, turnBefore }, i) => {
      fastest = Math.max(fastest, at.distanceTo(before) / dt, turn.angleTo(turnBefore) / dt / 5);
      const speed = new Vector3().copy(body.linvel());
      const spin = new Vector3().copy(body.angvel());
      if (speed.length() > MAX_SPEED) body.setLinvel(speed.setLength(MAX_SPEED), false);
      if (spin.length() > MAX_SPIN) body.setAngvel(spin.setLength(MAX_SPIN), false);
      this.limit(i);
    });
    // The joints never come to a full rest by themselves, so it is put to sleep. A leg that moves into it wakes it.
    this.calm = fastest < 0.35 ? this.calm + dt : 0;
    if (this.calm > 0.5) for (const { body } of this.parts) body.sleep();
  }

  /** Rapier has no limits for a ball joint: a part bent too far is turned back. */
  private limit(i: number): void {
    const { cone, forward = 0, parent } = this.skeleton[i].part;
    if (cone === undefined) return;
    const [child, base] = [this.parts[i], this.parts[parent!]];
    const middle = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -forward);
    const bend = middle.clone().invert().multiply(base.turn.clone().invert()).multiply(child.turn);
    if (bend.w < 0) bend.set(-bend.x, -bend.y, -bend.z, -bend.w);
    const over = 2 * Math.acos(Math.min(bend.w, 1)) - cone;
    if (over <= 0) return;
    const axis = new Vector3(bend.x, bend.y, bend.z).normalize().applyQuaternion(middle).applyQuaternion(base.turn);
    const [spin, baseSpin] = [new Vector3().copy(child.body.angvel()), new Vector3().copy(base.body.angvel())];
    const wrong = spin.dot(axis) - baseSpin.dot(axis) + over * 10;
    if (wrong <= 0) return;
    // Only the part itself: shared with its heavier parent this pumped energy in, until the corpse took off.
    child.body.setAngvel(spin.addScaledVector(axis, -wrong), false);
  }

  /** Puts the bones where the capsules are, between the last two steps. */
  render(alpha: number): void {
    this.parts.forEach(({ offset, at, before, turn, turnBefore }, i) => {
      const { bone } = this.skeleton[i];
      const parent = bone.parent!;
      bone.quaternion.copy(parent.getWorldQuaternion(new Quaternion()).invert()).multiply(turnBefore.clone().slerp(turn, alpha)).multiply(offset);
      if (i === 0) bone.position.copy(parent.worldToLocal(before.clone().lerp(at, alpha)));
    });
  }

  /** Out of the physics. The picture stays as it was. */
  remove(): void {
    if (this.gone) return;
    this.gone = true;
    for (const { body } of this.parts) this.physics.removeRigidBody(body);
  }
}
