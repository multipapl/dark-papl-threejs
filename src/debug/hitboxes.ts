import { CapsuleGeometry, Mesh, MeshBasicMaterial, SphereGeometry, Vector3, type Line3, type Scene } from 'three';
import { HITBOXES } from '../combat/blade.ts';
import type { Fighter } from '../combat/fighter.ts';
import { SHARD_SIZE } from '../combat/projectiles.ts';
import { CHARACTER, CHEATS } from '../config.ts';
import type { Game } from '../game.ts';
import type { WeaponId } from '../items.ts';

const paint = (color: number, opacity: number) =>
  new MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false, toneMapped: false });

const BODY = paint(0x5aa9ff, 0.25);
const SAFE = paint(0x4dff88, 0.45); // nothing can hit
const PARRY = paint(0xffe14d, 0.5); // a swing from the front is parried
const HIT = paint(0xff3030, 0.6);
const TRAIL = paint(0xff3030, 0.07); // where the blade was earlier in this swing, stays until the swing ends

const UP = new Vector3(0, 1, 0);

/** Shows exactly what the rules check: the blade of every step against the bodies. */
export function createHitboxes(scene: Scene, game: Game): () => void {
  const { radius, height } = CHARACTER;
  const capsule = new CapsuleGeometry(radius, height - radius * 2, 4, 16).translate(0, height / 2, 0);
  const ball = new SphereGeometry(SHARD_SIZE);
  const blades = new Map<WeaponId, CapsuleGeometry>();
  const shards: Mesh[] = [];

  const shapes = game.fighters.map((fighter) => {
    const body = new Mesh(capsule, BODY);
    fighter.character.object.add(body);
    return { fighter, body, seen: fighter.cut, trail: [] as Mesh[] };
  });

  function bladeShape(weapon: WeaponId): CapsuleGeometry {
    let shape = blades.get(weapon);
    if (!shape) {
      const { start, end, radius: thick } = HITBOXES[weapon];
      shape = new CapsuleGeometry(thick, new Vector3().fromArray(start).distanceTo(new Vector3().fromArray(end)), 4, 12);
      blades.set(weapon, shape);
    }
    return shape;
  }

  function drawBlade(line: Line3, weapon: WeaponId): Mesh {
    const mesh = new Mesh(bladeShape(weapon), TRAIL);
    line.getCenter(mesh.position);
    mesh.quaternion.setFromUnitVectors(UP, line.delta(new Vector3()).normalize());
    scene.add(mesh);
    return mesh;
  }

  function drawSwing(shape: (typeof shapes)[number], on: boolean): void {
    const { fighter, trail } = shape;
    const phase = fighter.attackPhase;
    if (!on || !phase || phase === 'windup') {
      for (const mesh of trail) mesh.removeFromParent();
      trail.length = 0;
    }
    if (!on) return;
    if (fighter.cut !== shape.seen) {
      shape.seen = fighter.cut;
      trail.push(...fighter.cut.map((line) => drawBlade(line, fighter.weapon)));
    }
    trail.forEach((mesh, i) => (mesh.material = i === trail.length - 1 && fighter.cut.length ? HIT : TRAIL));
  }

  const bodyPaint = (fighter: Fighter) => (fighter.inSafeFrames ? SAFE : fighter.parrying ? PARRY : BODY);

  return () => {
    const on = CHEATS.showHitboxes;
    for (const shape of shapes) {
      shape.body.visible = on && shape.fighter.alive;
      shape.body.material = bodyPaint(shape.fighter);
      drawSwing(shape, on);
    }
    const flying = on ? game.projectiles.positions : [];
    while (shards.length < flying.length) {
      const shard = new Mesh(ball, HIT);
      scene.add(shard);
      shards.push(shard);
    }
    shards.forEach((shard, i) => {
      shard.visible = i < flying.length;
      if (shard.visible) shard.position.copy(flying[i]);
    });
  };
}
