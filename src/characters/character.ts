import RAPIER from '@dimforge/rapier3d-compat';
import { Group, MathUtils, Vector3, type Vector3Tuple } from 'three';
import { CHARACTER, PHYSICS } from '../config.ts';
import { angleBetween, dampAngle } from '../core/angles.ts';
import { GROUPS } from '../core/physics.ts';

type MoveOptions = {
  face?: Vector3; // direction to turn to, the movement direction by default
  turnRate?: number;
  turnSpeed?: number; // rad/s, turns at most this fast instead of closing in by `turnRate`
  snap?: boolean; // take the speed at once, without acceleration
};

/**
 * A walking body: collisions, gravity, turning. It does not know who drives it or how it looks:
 * add a model to `object`. The origin is at the feet, forward is +Z.
 */
export class Character {
  readonly object = new Group();
  /** How many times larger than a man. The clips are the same, so its steps, its reach and its weapon grow with it. */
  readonly size: number;
  readonly position = new Vector3();
  private previous = new Vector3();
  private velocity = new Vector3();
  private pushed = new Vector3();
  private yaw = 0;
  private previousYaw = 0;
  private airTime = 0;
  private peak = 0; // the highest point since it last stood on something
  /** Metres it fell, only in the step when it lands. */
  fall = 0;
  private body: RAPIER.RigidBody;
  private collider: RAPIER.Collider;
  private controller: RAPIER.KinematicCharacterController;

  constructor(physics: RAPIER.World, spawn: Vector3Tuple, size = 1) {
    this.size = size;
    this.object.scale.setScalar(size);
    const { stepHeight, maxSlope } = CHARACTER;
    const [radius, height] = [CHARACTER.radius * size, CHARACTER.height * size];
    this.body = physics.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    this.collider = physics.createCollider(
      RAPIER.ColliderDesc.capsule(height / 2 - radius, radius).setTranslation(0, height / 2, 0).setCollisionGroups(GROUPS.body),
      this.body,
    );
    this.controller = physics.createCharacterController(0.01);
    this.controller.enableAutostep(stepHeight, radius / 2, false);
    this.controller.enableSnapToGround(stepHeight);
    this.controller.setMaxSlopeClimbAngle(maxSlope);
    this.teleport(spawn);
  }

  get speed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  /** The speed over the ground, in the world, m/s. */
  get heading(): Vector3 {
    return new Vector3(this.velocity.x, 0, this.velocity.z);
  }

  /** The speed as the body feels it, m/s. */
  get drift(): { ahead: number; left: number } {
    const { x, z } = this.velocity;
    const sin = Math.sin(this.yaw);
    const cos = Math.cos(this.yaw);
    return { ahead: x * sin + z * cos, left: x * cos - z * sin };
  }

  /** Stays true for a moment after leaving the ground, so small bumps do not matter. */
  get grounded(): boolean {
    return this.airTime < 0.15;
  }

  /** Touching the ground right now. */
  get onGround(): boolean {
    return this.airTime === 0;
  }

  get forward(): Vector3 {
    return new Vector3(Math.sin(this.yaw), 0, Math.cos(this.yaw));
  }

  /** Stops dead, so nothing moves on screen while the game is paused. */
  halt(): void {
    this.teleport(this.position.toArray(), this.yaw);
  }

  teleport(position: Vector3Tuple, yaw = 0): void {
    this.position.set(...position);
    this.previous.copy(this.position);
    this.yaw = this.previousYaw = yaw;
    this.velocity.set(0, 0, 0);
    this.pushed.set(0, 0, 0);
    this.airTime = this.fall = 0;
    this.peak = this.position.y;
    this.body.setTranslation(this.position, true);
  }

  /** Goes along with the floor it stands on. Call between `step` and the step of the physics. */
  carry(up: number): void {
    this.position.y += up;
    this.peak += up;
    this.body.setNextKinematicTranslation(this.position);
  }

  /** Shifts the body during the next step. Walls still stop it. */
  push(x: number, z: number): void {
    this.pushed.x += x;
    this.pushed.z += z;
  }

  /** `move` is the wanted horizontal velocity in world space, m/s. */
  step(dt: number, move: Vector3, { face = move, turnRate = CHARACTER.turnRate, turnSpeed, snap = false }: MoveOptions = {}): void {
    this.previous.copy(this.position);
    this.previousYaw = this.yaw;

    const rate = snap ? Infinity : CHARACTER.acceleration;
    this.velocity.x = MathUtils.damp(this.velocity.x, move.x, rate, dt);
    this.velocity.z = MathUtils.damp(this.velocity.z, move.z, rate, dt);
    if (face.lengthSq() > 0) {
      const to = Math.atan2(face.x, face.z);
      if (turnSpeed === undefined) this.yaw = dampAngle(this.yaw, to, turnRate, dt);
      else this.yaw += MathUtils.clamp(angleBetween(this.yaw, to), -turnSpeed * dt, turnSpeed * dt);
    }

    // Other characters are not obstacles here: `separate` in game.ts pushes them apart.
    this.controller.computeColliderMovement(
      this.collider,
      this.velocity.clone().multiplyScalar(dt).add(this.pushed),
      RAPIER.QueryFilterFlags.ONLY_FIXED,
    );
    this.pushed.set(0, 0, 0);
    this.position.add(this.controller.computedMovement());
    this.body.setNextKinematicTranslation(this.position);

    // No gravity on the ground: pressed into the floor, the controller of Rapier drops about one step in fifty, a visible hitch.
    // `enableSnapToGround` holds the character on stairs and slopes.
    this.peak = Math.max(this.peak, this.position.y);
    this.fall = 0;
    if (this.controller.computedGrounded()) {
      this.fall = this.peak - this.position.y;
      this.peak = this.position.y;
      this.velocity.y = 0;
      this.airTime = 0;
    } else {
      this.airTime += dt;
      this.velocity.y += PHYSICS.gravity * dt;
    }
  }

  /** Places the visible object between the last two steps. */
  render(alpha: number): void {
    this.object.position.lerpVectors(this.previous, this.position, alpha);
    this.object.rotation.y = MathUtils.lerp(this.previousYaw, this.yaw, alpha);
  }
}
