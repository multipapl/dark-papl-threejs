import { CapsuleGeometry, CylinderGeometry, DoubleSide, Mesh, MeshBasicMaterial, SphereGeometry, type Scene } from 'three';
import type { Fighter } from '../combat/fighter.ts';
import { SHARD_SIZE } from '../combat/projectiles.ts';
import { CHARACTER, CHEATS } from '../config.ts';
import type { Game } from '../game.ts';

const paint = (color: number, opacity: number) =>
  new MeshBasicMaterial({ color, opacity, transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false });

const BODY = paint(0x5aa9ff, 0.25);
const SAFE = paint(0x4dff88, 0.45); // nothing can hit
const PARRY = paint(0xffe14d, 0.5); // a swing from the front is parried
const WINDUP = paint(0xffa040, 0.12);
const HIT = paint(0xff3030, 0.45);

/** Shows what the rules really check, which is not the blade: a sector in front against the bodies. */
export function createHitboxes(scene: Scene, game: Game): () => void {
  const { radius, height } = CHARACTER;
  const capsule = new CapsuleGeometry(radius, height - radius * 2, 4, 16).translate(0, height / 2, 0);
  const ball = new SphereGeometry(SHARD_SIZE);
  const shards: Mesh[] = [];

  const shapes = game.fighters.map((fighter) => {
    const body = new Mesh(capsule, BODY);
    const swing = new Mesh(new CylinderGeometry(), WINDUP);
    fighter.character.object.add(body, swing);
    return { fighter, body, swing, size: '' };
  });

  function drawSwing(shape: (typeof shapes)[number]): void {
    const { fighter, swing } = shape;
    const phase = fighter.attackPhase;
    swing.visible = phase === 'windup' || phase === 'active';
    if (!swing.visible) return;
    swing.material = phase === 'active' ? HIT : WINDUP;
    const { range, arc } = fighter.timing;
    const size = `${range} ${arc}`;
    if (size === shape.size) return;
    shape.size = size;
    swing.geometry.dispose();
    swing.geometry = new CylinderGeometry(range, range, height, 32, 1, false, -arc / 2, arc).translate(0, height / 2, 0);
  }

  const bodyPaint = (fighter: Fighter) => (fighter.inSafeFrames ? SAFE : fighter.parrying ? PARRY : BODY);

  return () => {
    const on = CHEATS.showHitboxes;
    for (const shape of shapes) {
      shape.body.visible = on && shape.fighter.alive;
      shape.body.material = bodyPaint(shape.fighter);
      if (on) drawSwing(shape);
      else shape.swing.visible = false;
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
