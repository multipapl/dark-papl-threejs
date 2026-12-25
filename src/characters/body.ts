import { Group, MathUtils, Matrix4, MeshStandardMaterial, Quaternion, Vector3, type Mesh, type Object3D } from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { Fighter } from '../combat/fighter.ts';
import { CHEATS, SOCKETS } from '../config.ts';
import type { WeaponId } from '../items.ts';
import type { BodyId, Models } from './models.ts';
import { choosePose, stepRate, type Sample } from './moves.ts';

const FLASH_TIME = 0.15;
const HIT_COLOR = 0xff5533;
const SAFE_COLOR = 0x2f8cff;
const LEGS = /^(pelvis|thigh|calf|foot|ball)/;

const turn = new Quaternion();
const place = new Vector3();

function putInto(group: Object3D, { x, y, z, turnX, turnY, turnZ }: typeof SOCKETS.weapon): void {
  group.position.set(x, y, z);
  group.rotation.set(turnX * MathUtils.DEG2RAD, turnY * MathUtils.DEG2RAD, turnZ * MathUtils.DEG2RAD);
}

/** The animated look of a fighter. It only reads the fighter's state, `choosePose` says which clips that means. */
export class Body {
  private fighter: Fighter;
  private models: Models;
  private bones: { bone: Object3D; legs: boolean; from: Quaternion }[] = [];
  private pelvis: Object3D;
  private pelvisFrom = new Vector3();
  private material!: MeshStandardMaterial;
  private hand = new Group();
  private shield = new Group();
  private lowered = 1; // the shield, 0..1
  private weapon?: WeaponId;
  private key = '';
  private lastTime = 0;
  private sinceCut = Infinity;
  private steps = 0;
  private clock = Math.random() * 4; // or everybody breathes together

  constructor(fighter: Fighter, models: Models, id: BodyId) {
    this.fighter = fighter;
    this.models = models;
    const model = clone(models.bodies[id]);
    const names = models.clips.get('idle')!.turns;
    model.traverse((part) => {
      if (names.has(part.name)) this.bones.push({ bone: part, legs: LEGS.test(part.name), from: part.quaternion.clone() });
      if ((part as Mesh).isMesh) {
        this.material = ((part as Mesh).material as MeshStandardMaterial).clone();
        (part as Mesh).material = this.material;
      }
    });
    this.pelvis = model.getObjectByName('pelvis')!;

    // Turned so that the axes are the ones described at SOCKETS: a blade goes along +Y of the bone, its edge along -X.
    const right = new Group().add(this.hand);
    right.rotation.y = -Math.PI / 2;
    model.getObjectByName('weapon_r')!.add(right);
    // The shield covers the back of the hand, its top is on the side of the thumb.
    const left = new Group().add(this.shield);
    left.applyMatrix4(new Matrix4().makeBasis(new Vector3(0, 0, 1), new Vector3(0, -1, 0), new Vector3(1, 0, 0)));
    this.shield.add(models.weapons.shield.clone());
    model.getObjectByName('hand_l')!.add(left);

    fighter.character.object.add(model);
  }

  update(dt: number): void {
    const { fighter } = this;
    if (fighter.weapon !== this.weapon) {
      this.weapon = fighter.weapon;
      this.hand.clear().add(this.models.weapons[this.weapon].clone());
    }
    this.shield.visible = !fighter.twoHanded;
    putInto(this.hand, SOCKETS.weapon);
    const down = (fighter.state === 'free' && !fighter.blocking) || fighter.state === 'tonic';
    this.lowered = MathUtils.damp(this.lowered, down ? 1 : 0, 15, dt);
    putInto(this.shield, SOCKETS.shield);
    turn.copy(this.shield.quaternion);
    place.copy(this.shield.position);
    putInto(this.shield, SOCKETS.shieldDown);
    this.shield.quaternion.slerp(turn, 1 - this.lowered);
    this.shield.position.lerp(place, 1 - this.lowered);
    this.glow();

    this.clock += dt;
    this.steps += stepRate(fighter) * dt;
    const pose = choosePose(fighter, this.steps, this.clock);

    // A cut (a new state, or the same one again): remember how the body stands now and leave that pose smoothly.
    if (pose.key !== this.key || (fighter.state !== 'free' && fighter.time < this.lastTime)) {
      for (const { bone, from } of this.bones) from.copy(bone.quaternion);
      this.pelvisFrom.copy(this.pelvis.position);
      this.key = pose.key;
      this.sinceCut = 0;
    }
    this.lastTime = fighter.time;
    this.sinceCut += dt;

    this.apply(pose.lower, true);
    this.apply(pose.upper, false);
    const t = Math.min(this.sinceCut / pose.fade, 1);
    if (t === 1) return;
    const left = 1 - t * t * (3 - 2 * t);
    for (const { bone, from } of this.bones) bone.quaternion.slerp(from, left);
    this.pelvis.position.lerp(this.pelvisFrom, left);
  }

  /** Mixes the clips into the bones of one half of the body. */
  private apply(samples: Sample[], legs: boolean): void {
    let total = 0;
    for (const sample of samples) {
      if (sample.weight <= 0) continue;
      total += sample.weight;
      const part = sample.weight / total;
      const clip = this.models.clips.get(sample.clip)!;
      const time = 'at' in sample ? sample.at : sample.loop * clip.duration;
      const at = 'at' in sample && sample.at <= clip.duration ? time : time % clip.duration;
      for (const { bone, legs: isLeg } of this.bones) {
        const turns = isLeg === legs && clip.turns.get(bone.name);
        if (turns) bone.quaternion.slerp(turn.fromArray(turns.evaluate(at)), part);
      }
      if (legs) this.pelvis.position.lerp(place.fromArray(clip.pelvis.evaluate(at)), part);
    }
  }

  private glow(): void {
    const { inSafeFrames, sinceHit, charge } = this.fighter;
    const safe = CHEATS.showSafeFrames && inSafeFrames;
    this.material.emissive.set(safe ? SAFE_COLOR : HIT_COLOR);
    this.material.emissiveIntensity = safe ? 0.6 : Math.max(0, 1 - sinceHit / FLASH_TIME) * 0.4 + charge * 0.15;
  }
}
