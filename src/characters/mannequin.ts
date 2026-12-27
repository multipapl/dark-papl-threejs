import { BoxGeometry, CapsuleGeometry, Group, MathUtils, Mesh, MeshStandardMaterial, Object3D, SphereGeometry } from 'three';
import type { Fighter } from '../combat/fighter.ts';
import { CHEATS, ROLL, THROW, type AttackName, type FighterKind } from '../config.ts';
import { WEAPONS, type Weapon } from '../items.ts';

const COLORS: Record<FighterKind, number> = { player: 0xc9c2b4, sentry: 0x7d3b34, dummy: 0xa8864f };
const FLASH_TIME = 0.15;
const HIT_COLOR = 0xff5533;
const SAFE_COLOR = 0x2f8cff;

// Sword arm at the start and the end of each swing: [side, height]. Side: minus is outward, plus is across the body.
const SWINGS: Record<AttackName, { from: [number, number]; to: [number, number] }> = {
  light1: { from: [-1.9, -1.4], to: [1, -1.1] },
  light2: { from: [1.1, -1.3], to: [-1.6, -1.3] },
  light3: { from: [-1.9, -1.4], to: [1, -1.1] },
  strong: { from: [0, -3.1], to: [0.1, -0.7] },
  running: { from: [-1.2, -2.4], to: [0.9, -0.6] },
  rolling: { from: [-1.2, -0.6], to: [0.7, -1.5] },
};

/**
 * A body of boxes posed by code. It stands in for `Body` when the models are not on the disk,
 * because they are not in git.
 */
export class Mannequin {
  private fighter: Fighter;
  private body = new Group(); // pivots at the hips, for rolls and leaning
  private torso = new Group();
  private swordArm = new Group();
  private sword = new Group();
  private blade: Mesh;
  private head: Mesh;
  private shieldArm = new Group();
  private shield: Mesh;
  private legs = [new Group(), new Group()];
  private material: MeshStandardMaterial;
  private stride = 0;

  constructor(fighter: Fighter) {
    this.fighter = fighter;
    this.material = new MeshStandardMaterial({ color: COLORS[fighter.kind], roughness: 0.75, emissive: HIT_COLOR, emissiveIntensity: 0 });
    const metal = new MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.35, metalness: 0.9 });
    const wood = new MeshStandardMaterial({ color: 0x4a3a2c, roughness: 0.8 });
    const part = (parent: Object3D, mesh: Mesh, x: number, y: number, z: number) => {
      mesh.position.set(x, y, z);
      mesh.castShadow = mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };

    this.torso.add(this.swordArm, this.shieldArm);
    this.body.add(this.torso, ...this.legs);
    part(this.torso, new Mesh(new CapsuleGeometry(0.19, 0.3, 6, 16), this.material), 0, 0.3, 0);
    part(this.torso, new Mesh(new SphereGeometry(0.14, 20, 16), this.material), 0, 0.74, 0);
    part(this.torso, new Mesh(new BoxGeometry(0.2, 0.05, 0.08), wood), 0, 0.76, 0.11); // visor, shows the front

    // Facing +Z, the right hand is on -X.
    this.swordArm.position.set(-0.28, 0.5, 0);
    this.shieldArm.position.set(0.28, 0.5, 0);
    for (const arm of [this.swordArm, this.shieldArm]) {
      arm.rotation.order = 'YXZ';
      part(arm, new Mesh(new CapsuleGeometry(0.065, 0.45, 4, 12), this.material), 0, -0.27, 0);
    }
    this.sword.position.y = -0.55;
    this.swordArm.add(this.sword);
    this.blade = part(this.sword, new Mesh(new BoxGeometry(), metal), 0, 0, 0);
    this.head = part(this.sword, new Mesh(new BoxGeometry(), metal), 0, 0, 0);
    part(this.sword, new Mesh(new BoxGeometry(0.24, 0.04, 0.05), wood), 0, 0, 0.07);
    this.shield = part(this.shieldArm, new Mesh(new BoxGeometry(0.5, 0.05, 0.62), wood), 0, -0.58, 0);

    this.legs.forEach((leg, i) => {
      leg.position.set(i ? 0.11 : -0.11, 0, 0);
      part(leg, new Mesh(new CapsuleGeometry(0.085, 0.68, 4, 12), this.material), 0, -0.44, 0);
    });
    fighter.character.object.add(this.body);
  }

  update(dt: number): void {
    const { state, time, character, blocking, sinceHit, charge, twoHanded } = this.fighter;
    this.showWeapon(WEAPONS[this.fighter.weapon]);
    this.shield.visible = !twoHanded;
    const { speed } = character;
    const safe = CHEATS.showSafeFrames && this.fighter.inSafeFrames;
    this.material.emissive.set(safe ? SAFE_COLOR : HIT_COLOR);
    this.material.emissiveIntensity = safe ? 1.5 : Math.max(0, 1 - sinceHit / FLASH_TIME) + charge * 0.25;

    // Resting pose, changed below by the state.
    let rate = 14;
    let spin = 0;
    let lean = speed * 0.025;
    let hips = 0.93;
    let twist = 0;
    let sword: [number, number] = [-0.1, -0.35];
    let blade = 0.5;
    let shield: [number, number] = [0.1, -0.25];
    let legs = 0;

    if (blocking) shield = [-0.45, -1.4];

    if (state === 'roll') {
      const t = Math.min(time / ROLL.duration, 1);
      const tuck = Math.sin(t * Math.PI);
      spin = t * Math.PI * 2;
      hips = 0.93 - tuck * 0.45;
      legs = -1.8 * tuck;
      sword = [0.3, -1];
      shield = [-0.3, -1];
      rate = 25;
    } else if (state === 'backstep') {
      lean = -0.3;
      hips = 0.8;
    } else if (state === 'attack') {
      const { attack, attackPhase } = this.fighter;
      const { from, to } = SWINGS[attack];
      sword = attackPhase === 'windup' ? from : to;
      if (attackPhase !== 'windup') rate = 32;
      twist = sword[0] * 0.35;
      lean = attackPhase === 'windup' ? -0.1 : 0.2;
      blade = 1.35; // along the arm
      if (attackPhase === 'recovery' && time > this.recoveryMiddle) sword = [-0.1, -0.35];
    } else if (state === 'guardHit') {
      shield = [-0.45, -1.4];
      lean = -0.2;
      rate = 25;
    } else if (state === 'bounce') {
      sword = SWINGS[this.fighter.attack].from;
      blade = 1.35;
      lean = -0.2;
      rate = 25;
    } else if (state === 'parry') {
      shield = time < 0.06 ? [-1, -1.4] : [0.9, -1.5];
      rate = 25;
    } else if (state === 'tonic') {
      shield = [-0.6, -2.2];
      lean = -0.1;
    } else if (state === 'throw') {
      shield = time < THROW.at ? [-0.2, -3] : [-0.2, -1];
      rate = 25;
    } else if (state === 'stagger') {
      lean = -0.4;
      rate = 22;
    } else if (state === 'guardBreak' || state === 'parried') {
      lean = -0.35;
      hips = 0.8;
      sword = [-1.3, -1.8];
      shield = [1.3, -1.2];
    } else if (state === 'dead') {
      lean = -Math.PI / 2;
      hips = 0.2;
      rate = 6;
    }

    // Both hands on the grip.
    if (twoHanded && (state === 'free' || state === 'attack')) shield = [sword[0] - 0.5, sword[1] - 0.15];

    const damp = (from: number, to: number) => MathUtils.damp(from, to, rate, dt);
    if (state === 'roll') this.body.rotation.x = spin;
    else {
      if (this.body.rotation.x > Math.PI) this.body.rotation.x -= Math.PI * 2; // a full turn after a roll
      this.body.rotation.x = damp(this.body.rotation.x, lean);
    }
    this.body.position.y = damp(this.body.position.y, hips);
    this.torso.rotation.y = damp(this.torso.rotation.y, twist);
    this.swordArm.rotation.y = damp(this.swordArm.rotation.y, sword[0]);
    this.swordArm.rotation.x = damp(this.swordArm.rotation.x, sword[1]);
    this.sword.rotation.x = damp(this.sword.rotation.x, blade);
    this.shieldArm.rotation.y = damp(this.shieldArm.rotation.y, shield[0]);
    this.shieldArm.rotation.x = damp(this.shieldArm.rotation.x, shield[1]);
    this.shield.rotation.z = damp(this.shield.rotation.z, blocking || state === 'parry' ? 0 : Math.PI / 2);

    const walking = state === 'free' || state === 'tonic' ? Math.min(speed / 4, 1.3) : 0;
    this.stride += speed * dt * 2.4;
    this.legs.forEach((leg, i) => {
      leg.rotation.x = damp(leg.rotation.x, legs + Math.sin(this.stride + i * Math.PI) * 0.6 * walking);
    });
  }

  private showWeapon({ look }: Weapon): void {
    this.blade.scale.set(look.width, 0.02, look.length);
    this.blade.position.z = 0.07 + look.length / 2;
    this.head.visible = look.head !== undefined;
    const head = look.head ?? 1;
    this.head.scale.set(head, head * 0.7, head * 0.7);
    this.head.position.z = 0.07 + look.length;
  }

  private get recoveryMiddle(): number {
    const { windup, active, recovery } = this.fighter.timing;
    return windup + active + recovery * 0.5;
  }
}
