import type RAPIER from '@dimforge/rapier3d-compat';
import { Box3, MathUtils, Vector3, type Object3D } from 'three';
import type { Character } from '../characters/character.ts';
import { CHARACTER, DOOR_SPEED, LIFT } from '../config.ts';

const RIDE_EDGE = 0.4; // metres from the edge of a lift where it does not start yet

/** What lies on a lift and goes with it, but never holds it up: corpses. */
type Cargo = { position: Vector3; carry(up: number): void };

/** A part of the level that moves up and down: a door that opens once, or a lift that carries whoever stands on it. */
export class Mover {
  readonly id: string;
  readonly kind: 'door' | 'lift';
  readonly at: Vector3; // the floor in the middle of it, when it is down
  readonly forward: Vector3; // a door opens only from this side
  readonly rise: number;
  up: boolean; // where it stands or goes: an open door, a lift at the top
  private shift: number; // metres above its lowest place
  private previous: number;
  private object: Object3D;
  private colliders: { collider: RAPIER.Collider; rest: Vector3 }[];
  private floor: Box3;
  private ridden = 0; // seconds somebody has been standing on it
  private waiting = true; // for the rider to leave after a ride

  constructor(kind: 'door' | 'lift', id: string, rise: number, object: Object3D, colliders: RAPIER.Collider[], startsUp = kind === 'lift') {
    this.kind = kind;
    this.id = id;
    this.rise = rise;
    this.object = object;
    object.userData.moves = true; // by itself, for its shadow
    this.at = object.getWorldPosition(new Vector3());
    this.forward = object.getWorldDirection(new Vector3());
    this.floor = new Box3().setFromObject(object);
    this.colliders = colliders.map((collider) => ({ collider, rest: new Vector3().copy(collider.translation()) }));
    this.up = startsUp;
    this.shift = this.previous = this.up ? rise : 0;
    this.place();
  }

  get moving(): boolean {
    return this.shift !== (this.up ? this.rise : 0);
  }

  /** Puts a door at once where it was left. */
  open(): void {
    this.up = true;
    this.shift = this.previous = this.rise;
    this.place();
  }

  /** The place to call the lift from: the end where it is not. */
  get farEnd(): Vector3 {
    return this.at.clone().setY(this.at.y + (this.up ? 0 : this.rise));
  }

  carries({ position }: { position: Vector3 }, edge = 0): boolean {
    const { min, max } = this.floor;
    const inside = position.x > min.x + edge && position.x < max.x - edge && position.z > min.z + edge && position.z < max.z - edge;
    return this.kind === 'lift' && inside && Math.abs(position.y - max.y - this.shift) < 0.25;
  }

  /** Between the steps of the fighters and the step of the physics. True when the player starts a ride. */
  step(dt: number, player: Character, others: Character[], cargo: Cargo[] = []): boolean {
    this.previous = this.shift;
    const started = this.kind === 'lift' && this.startsRide(dt, player);
    if (!this.moving) return started;

    const riders: Cargo[] = [player, ...others, ...cargo].filter((item) => this.carries(item));
    const change = MathUtils.clamp((this.up ? this.rise : 0) - this.shift, -this.speed * dt, this.speed * dt);
    if (change < 0 && [player, ...others].some((character) => !riders.includes(character) && this.isAbove(character))) return started;
    this.shift += change;
    for (const rider of riders) rider.carry(change);
    this.place();
    return started;
  }

  private get speed(): number {
    return this.kind === 'lift' ? LIFT.speed : DOOR_SPEED;
  }

  private startsRide(dt: number, player: Character): boolean {
    if (!this.carries(player, RIDE_EDGE)) {
      this.ridden = 0;
      if (!this.carries(player)) this.waiting = true;
      return false;
    }
    this.ridden += dt;
    if (!this.waiting || this.moving || this.ridden < LIFT.delay) return false;
    this.waiting = false;
    this.up = !this.up;
    return true;
  }

  /** It would come down on somebody's head. */
  private isAbove({ position }: Character): boolean {
    const bottom = this.floor.min.y + this.shift;
    const near = new Vector3(position.x, this.floor.min.y, position.z);
    return this.floor.distanceToPoint(near) < CHARACTER.radius && position.y < bottom && position.y + CHARACTER.height + 0.1 > bottom;
  }

  private place(): void {
    for (const { collider, rest } of this.colliders) collider.setTranslation({ x: rest.x, y: rest.y + this.shift, z: rest.z });
  }

  render(alpha: number): void {
    // Not `lerp`: by its rounding a lift at rest would tremble, and every shadow map around it would be drawn again.
    this.object.position.y = this.at.y + this.previous + (this.shift - this.previous) * alpha;
  }
}
