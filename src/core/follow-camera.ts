import { MathUtils, PerspectiveCamera, Vector3 } from 'three';
import { CAMERA } from '../config.ts';

const UP = new Vector3(0, 1, 0);

/** Third-person orbit camera. */
export class FollowCamera {
  readonly camera = new PerspectiveCamera(CAMERA.fov, 1, 0.1, 2000);
  private yaw = Math.PI; // behind a freshly spawned character, which faces +Z
  private pitch = 0.3;

  rotate(pixels: { x: number; y: number }): void {
    this.yaw -= pixels.x * CAMERA.sensitivity;
    this.pitch = MathUtils.clamp(this.pitch + pixels.y * CAMERA.sensitivity, CAMERA.minPitch, CAMERA.maxPitch);
  }

  /** Turns "right / forward" input into a world direction, at most 1 long. */
  toWorld(right: number, forward: number): Vector3 {
    return new Vector3(right, 0, -forward).clampLength(0, 1).applyAxisAngle(UP, this.yaw);
  }

  // shortcut: goes through walls, add a physics ray cast when the first wall appears
  follow(feet: Vector3): void {
    const target = feet.clone().addScaledVector(UP, CAMERA.targetHeight);
    this.camera.position
      .setFromSphericalCoords(CAMERA.distance, Math.PI / 2 - this.pitch, this.yaw)
      .add(target);
    this.camera.lookAt(target);
  }
}
