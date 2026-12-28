import RAPIER from '@dimforge/rapier3d-compat';
import { Mesh, MeshStandardMaterial, OctahedronGeometry, Vector3, type Scene } from 'three';
import { CHARACTER, SHARD } from '../config.ts';
import type { Fighter, HitResult } from './fighter.ts';

export const SHARD_SIZE = 0.1; // radius, metres

const nearest = new Vector3();

type Projectile = { owner: Fighter; mesh: Mesh; position: Vector3; previous: Vector3; velocity: Vector3; age: number };

/** Anything that flies and hurts. Bows and spells can use the same thing. */
export class Projectiles {
  private list: Projectile[] = [];
  private scene: Scene;
  private physics: RAPIER.World;
  readonly shard = new Mesh(new OctahedronGeometry(0.07).scale(1, 1, 3.5), new MeshStandardMaterial({ color: 0xcfd6dc, roughness: 0.3, metalness: 0.8 })); // the one to copy

  constructor(scene: Scene, physics: RAPIER.World) {
    this.scene = scene;
    this.physics = physics;
    this.shard.castShadow = true;
  }

  /** Where everything is on the screen now. */
  get positions(): Vector3[] {
    return this.list.map(({ mesh }) => mesh.position);
  }

  throw(owner: Fighter, target?: Fighter): void {
    const { character } = owner;
    const from = character.position.clone().addScaledVector(character.forward, CHARACTER.radius);
    from.y += CHARACTER.height * 0.75;
    const direction = character.forward;
    if (target) {
      direction.copy(target.character.position).sub(from);
      direction.y += CHARACTER.height * 0.6;
      direction.y += 0.5 * SHARD.drop * (direction.length() / SHARD.speed) ** 2; // aim above by what it falls
      direction.normalize();
    }
    const mesh = this.shard.clone();
    this.scene.add(mesh);
    this.list.push({ owner, mesh, position: from, previous: from.clone(), velocity: direction.multiplyScalar(SHARD.speed), age: 0 });
  }

  /** Moves everything and reports hits on the given targets, and where they were. */
  step(dt: number, targetsOf: (owner: Fighter) => Fighter[]): { result: HitResult; at: Vector3; target: Fighter }[] {
    const hits: { result: HitResult; at: Vector3; target: Fighter }[] = [];
    this.list = this.list.filter((item) => {
      item.age += dt;
      item.previous.copy(item.position);
      item.velocity.y -= SHARD.drop * dt;
      const move = item.velocity.clone().multiplyScalar(dt);
      const wall = this.physics.castRay(new RAPIER.Ray(item.position, move), 1, true, RAPIER.QueryFilterFlags.ONLY_FIXED);
      item.position.add(move);

      let done = wall !== null || item.age > SHARD.life;
      for (const target of done ? [] : targetsOf(item.owner)) {
        const near = target.hurtbox.lines.some((line) => line.closestPointToPoint(item.position, true, nearest).distanceTo(item.position) < CHARACTER.hurtRadius * target.character.size + SHARD_SIZE);
        if (!target.alive || !near) continue;
        const result = target.receive(item.owner, SHARD.damage * item.owner.stats.damage, SHARD.poise, 1, item.position);
        if (result === 'missed') continue; // rolled through it
        hits.push({ result, at: item.position, target });
        done = true;
        break;
      }
      if (done) this.scene.remove(item.mesh);
      return !done;
    });
    return hits;
  }

  render(alpha: number): void {
    for (const { mesh, previous, position, velocity } of this.list) {
      mesh.position.lerpVectors(previous, position, alpha);
      mesh.lookAt(mesh.position.clone().add(velocity));
    }
  }
}
