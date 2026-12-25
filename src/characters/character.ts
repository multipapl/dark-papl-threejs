import RAPIER from '@dimforge/rapier3d-compat';
import { BoxGeometry, CapsuleGeometry, Group, MathUtils, Mesh, MeshStandardMaterial, Vector3, type Vector3Tuple } from 'three';
import { CHARACTER, PHYSICS } from '../config.ts';

/**
 * A walking body: collisions, gravity, turning. It does not know who drives it,
 * so the player and enemies can share it. The origin is at the feet.
 */
export class Character {
  readonly object = new Group();
  readonly position = new Vector3();
  private previous = new Vector3();
  private velocity = new Vector3();
  private yaw = 0;
  private previousYaw = 0;
  private body: RAPIER.RigidBody;
  private collider: RAPIER.Collider;
  private controller: RAPIER.KinematicCharacterController;

  constructor(physics: RAPIER.World, spawn: Vector3Tuple) {
    const { radius, height, stepHeight, maxSlope } = CHARACTER;
    const cylinder = height - radius * 2;

    this.body = physics.createRigidBody(RAPIER.RigidBodyDesc.kinematicPositionBased());
    this.collider = physics.createCollider(
      RAPIER.ColliderDesc.capsule(cylinder / 2, radius).setTranslation(0, height / 2, 0),
      this.body,
    );
    this.controller = physics.createCharacterController(0.01);
    this.controller.enableAutostep(stepHeight, radius / 2, false);
    this.controller.enableSnapToGround(stepHeight);
    this.controller.setMaxSlopeClimbAngle(maxSlope);

    // Placeholder look, until there is a real model. The visor shows where it faces (+Z).
    const capsule = new Mesh(new CapsuleGeometry(radius, cylinder, 8, 24), new MeshStandardMaterial({ color: 0xb5583a, roughness: 0.6 }));
    capsule.position.y = height / 2;
    const visor = new Mesh(new BoxGeometry(radius * 1.2, 0.14, 0.2), new MeshStandardMaterial({ color: 0x1c1c1c, roughness: 0.3 }));
    visor.position.set(0, height * 0.82, radius * 0.85);
    capsule.castShadow = visor.castShadow = true;
    capsule.receiveShadow = true;
    this.object.add(capsule, visor);

    this.teleport(spawn);
  }

  get speed(): number {
    return Math.hypot(this.velocity.x, this.velocity.z);
  }

  teleport(position: Vector3Tuple): void {
    this.position.set(...position);
    this.previous.copy(this.position);
    this.velocity.set(0, 0, 0);
    this.body.setTranslation(this.position, true);
  }

  /** `move` is the wanted horizontal velocity in world space, m/s. */
  step(dt: number, move: Vector3): void {
    this.previous.copy(this.position);
    this.previousYaw = this.yaw;

    this.velocity.x = MathUtils.damp(this.velocity.x, move.x, CHARACTER.acceleration, dt);
    this.velocity.z = MathUtils.damp(this.velocity.z, move.z, CHARACTER.acceleration, dt);
    if (move.lengthSq() > 0) {
      const target = Math.atan2(move.x, move.z);
      const shortest = Math.atan2(Math.sin(target - this.yaw), Math.cos(target - this.yaw));
      this.yaw = MathUtils.damp(this.yaw, this.yaw + shortest, CHARACTER.turnRate, dt);
    }

    this.controller.computeColliderMovement(this.collider, this.velocity.clone().multiplyScalar(dt));
    const moved = this.controller.computedMovement();
    this.position.add(moved);
    this.body.setNextKinematicTranslation(this.position);

    // Gravity is added after the move, so a grounded character still presses down a little each step.
    if (this.controller.computedGrounded()) this.velocity.y = 0;
    this.velocity.y += PHYSICS.gravity * dt;
  }

  /** Places the visible object between the last two steps. */
  render(alpha: number): void {
    this.object.position.lerpVectors(this.previous, this.position, alpha);
    this.object.rotation.y = MathUtils.lerp(this.previousYaw, this.yaw, alpha);
  }
}
