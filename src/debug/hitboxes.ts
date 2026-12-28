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
const TRAIL = paint(0xff3030, 0.2); // where the blade was earlier in this swing, stays until the swing ends
const TRAIL_STEP = 0.5; // metres the blade moves between two drawn capsules, the rules check much more often

const UP = new Vector3(0, 1, 0);

function along(mesh: Mesh, line: Line3): void {
  line.getCenter(mesh.position);
  mesh.quaternion.setFromUnitVectors(UP, line.delta(new Vector3()).normalize());
}

/** Shows exactly what the rules check: the blade of every step against the bodies. */
export function createHitboxes(scene: Scene, game: Game): () => void {
  const ball = new SphereGeometry(SHARD_SIZE);
  const blades = new Map<WeaponId, CapsuleGeometry>();
  const shards: Mesh[] = [];

  const shapes = game.fighters.map((fighter) => {
    const body = fighter.hurtbox.lines.map(() => new Mesh(new CapsuleGeometry(), BODY));
    scene.add(...body);
    return { fighter, body, blade: undefined as Mesh | undefined, last: undefined as Line3 | undefined, trail: [] as Mesh[] };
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

  function drawBlade(line: Line3, { weapon, character }: Fighter, look: MeshBasicMaterial): Mesh {
    const mesh = new Mesh(bladeShape(weapon), look);
    mesh.scale.setScalar(character.size);
    along(mesh, line);
    scene.add(mesh);
    return mesh;
  }

  function drawSwing(shape: (typeof shapes)[number], on: boolean): void {
    const { fighter, trail } = shape;
    const phase = fighter.attackPhase;
    shape.blade?.removeFromParent();
    shape.blade = undefined;
    if (!on || !phase || phase === 'windup') {
      for (const mesh of trail) mesh.removeFromParent();
      trail.length = 0;
      shape.last = undefined;
      return;
    }
    for (const line of fighter.cut) {
      const { last } = shape;
      if (last && Math.max(last.start.distanceTo(line.start), last.end.distanceTo(line.end)) < TRAIL_STEP) continue;
      trail.push(drawBlade(line, fighter, TRAIL));
      shape.last = line;
    }
    const now = fighter.cut.at(-1);
    if (now) shape.blade = drawBlade(now, fighter, HIT);
  }

  const bodyPaint = (fighter: Fighter) => (fighter.inSafeFrames ? SAFE : fighter.parrying ? PARRY : BODY);

  return () => {
    const on = CHEATS.showHitboxes;
    for (const shape of shapes) {
      shape.body.forEach((mesh, i) => {
        mesh.visible = on && shape.fighter.alive;
        if (!mesh.visible) return;
        const line = shape.fighter.hurtbox.lines[i];
        mesh.material = bodyPaint(shape.fighter);
        mesh.geometry.dispose();
        mesh.geometry = new CapsuleGeometry(CHARACTER.hurtRadius * shape.fighter.character.size, line.distance(), 4, 16); // its length changes with the pose
        along(mesh, line);
      });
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
