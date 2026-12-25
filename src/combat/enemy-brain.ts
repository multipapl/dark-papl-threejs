import { MathUtils, Vector3 } from 'three';
import { CHEATS, ENEMY } from '../config.ts';
import { WEAPONS } from '../items.ts';
import type { Fighter, Intent } from './fighter.ts';

/** Notices the player, comes closer, circles, attacks, throws, goes home when the player is gone. */
export class EnemyBrain {
  private self: Fighter;
  private home: Vector3;
  private alerted = false;
  private pause = 0; // until the next attack
  private side = 1;
  private guarding = false;
  private combo = false;

  constructor(self: Fighter) {
    this.self = self;
    this.home = self.character.position.clone();
  }

  reset(): void {
    this.alerted = this.guarding = this.combo = false;
    this.pause = 0;
  }

  think(dt: number, player: Fighter): Intent {
    const stand: Intent = { move: new Vector3() };
    if (this.self.kind === 'dummy' || CHEATS.passiveEnemies) return stand;

    const { position } = this.self.character;
    const toPlayer = player.character.position.clone().sub(position).setY(0);
    const toHome = this.home.clone().sub(position).setY(0);
    const distance = toPlayer.length();

    // One that gave up goes half of the way home before it notices anybody, or it would change its mind every step.
    const settled = toHome.length() < ENEMY.leash / 2;
    if (!player.alive || toHome.length() > ENEMY.leash) this.alerted = false;
    else if (settled && (distance < ENEMY.sight || this.self.sinceHit < 1)) this.alerted = true;
    if (!this.alerted) return toHome.length() > 0.5 ? { move: toHome.normalize() } : stand;

    const face = toPlayer.normalize();
    if (this.combo && this.self.attackPhase === 'recovery') {
      this.combo = false;
      return { move: new Vector3(), face, action: 'light' };
    }
    if (this.self.state !== 'free') return { move: new Vector3(), face };

    this.pause -= dt;
    if (this.pause <= 0) {
      if (this.self.supplies.shard > 0 && distance > ENEMY.throwFrom) {
        this.self.activeItem = 'shard';
        this.wait();
        return { move: new Vector3(), face, action: 'use' };
      }
      if (distance > ENEMY.attackRange * WEAPONS[this.self.weapon].range) return { move: face.clone(), face };
      const strong = Math.random() < ENEMY.strongChance;
      this.combo = !strong && Math.random() < ENEMY.comboChance;
      this.wait();
      return { move: new Vector3(), face, action: strong ? 'strong' : 'light' };
    }

    // Waiting: circle around the player and keep some distance.
    const move = new Vector3(face.z, 0, -face.x).multiplyScalar(this.side * 0.4);
    move.addScaledVector(face, MathUtils.clamp(distance - ENEMY.waitDistance, -0.6, 1)).clampLength(0, 1);
    return { move, face, block: this.guarding };
  }

  private wait(): void {
    this.guarding = Math.random() < ENEMY.guardChance;
    this.side = Math.random() < 0.5 ? -1 : 1;
    this.pause = MathUtils.randFloat(ENEMY.minPause, ENEMY.maxPause);
  }
}
