import RAPIER from '@dimforge/rapier3d-compat';
import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { CAMERA, LOCK_ON } from '../config.ts';
import { angleBetween, dampAngle } from './angles.ts';

const UP = new Vector3(0, 1, 0);

/** Third-person orbit camera. */
export class FollowCamera {
  readonly camera = new PerspectiveCamera(CAMERA.fov, 1, 0.1, 2000);
  yaw = Math.PI; // behind a freshly spawned character, which faces +Z
  private pitch = 0.3;
  private shakeAmount = 0;
  private recenterYaw?: number;
  private physics: RAPIER.World;

  constructor(physics: RAPIER.World) {
    this.physics = physics;
  }

  /** Radians, positive = right and down. */
  rotate(right: number, down: number): void {
    if (right || down) this.recenterYaw = undefined;
    this.yaw -= right;
    this.pitch = MathUtils.clamp(this.pitch + down, CAMERA.minPitch, CAMERA.maxPitch);
  }

  /** Turns "right / forward" input into a world direction, at most 1 long. */
  toWorld(right: number, forward: number): Vector3 {
    return new Vector3(right, 0, -forward).clampLength(0, 1).applyAxisAngle(UP, this.yaw);
  }

  /** Swings smoothly to look along a direction. */
  recenter(direction: Vector3): void {
    this.recenterYaw = Math.atan2(-direction.x, -direction.z);
  }

  shake(amount: number): void {
    this.shakeAmount = amount;
  }

  follow(dt: number, feet: Vector3, lockedOn?: Vector3): void {
    if (lockedOn) {
      this.recenter(lockedOn.clone().sub(feet));
      this.pitch = MathUtils.damp(this.pitch, LOCK_ON.pitch, LOCK_ON.cameraRate, dt);
    }
    if (this.recenterYaw !== undefined) {
      this.yaw = dampAngle(this.yaw, this.recenterYaw, LOCK_ON.cameraRate, dt);
      if (lockedOn || Math.abs(angleBetween(this.yaw, this.recenterYaw)) < 0.01) this.recenterYaw = undefined;
    }

    const target = feet.clone().addScaledVector(UP, CAMERA.targetHeight);
    const back = new Vector3().setFromSphericalCoords(1, Math.PI / 2 - this.pitch, this.yaw);
    const wall = this.physics.castRay(new RAPIER.Ray(target, back), CAMERA.distance, true, RAPIER.QueryFilterFlags.ONLY_FIXED);
    const distance = wall ? Math.max(wall.timeOfImpact - CAMERA.wallMargin, 0.3) : CAMERA.distance;
    this.camera.position.copy(target).addScaledVector(back, distance);
    this.camera.lookAt(target);

    this.shakeAmount = MathUtils.damp(this.shakeAmount, 0, 12, dt);
    this.camera.position.x += MathUtils.randFloatSpread(this.shakeAmount);
    this.camera.position.y += MathUtils.randFloatSpread(this.shakeAmount);
  }
}
