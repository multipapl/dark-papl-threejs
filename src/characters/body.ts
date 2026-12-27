import { MeshStandardMaterial, Quaternion, Vector3, type Mesh, type Object3D } from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { Fighter } from '../combat/fighter.ts';
import { CHEATS } from '../config.ts';
import type { WeaponId } from '../items.ts';
import type { BodyId, Models, Socket } from './models.ts';
import { choosePose, footwork, ROLL_OUT_STEPS, type Sample } from './moves.ts';

const FLASH_TIME = 0.15;
const HIT_COLOR = 0xff5533;
const SAFE_COLOR = 0x2f8cff;
const LEGS = /^(pelvis|thigh|calf|foot|ball)/;

const turn = new Quaternion();
const place = new Vector3();

/** The animated look of a fighter. It only reads the fighter's state, `choosePose` says which clips that means. */
export class Body {
  private fighter: Fighter;
  private models: Models;
  private bones: { bone: Object3D; legs: boolean; from: Quaternion; placeFrom: Vector3 }[] = [];
  private material!: MeshStandardMaterial;
  private hand: Object3D;
  private shield: Object3D;
  private weapon?: WeaponId;
  private key = '';
  private lastTime = 0;
  private sinceCut = Infinity;
  private steps = 0;
  private movingOut = false;
  private clock = Math.random() * 4; // or everybody breathes together

  constructor(fighter: Fighter, models: Models, id: BodyId) {
    this.fighter = fighter;
    this.models = models;
    const model = clone(models.bodies[id]);
    const names = models.clips.get('idle')!.turns;
    model.traverse((part) => {
      if (names.has(part.name)) this.bones.push({ bone: part, legs: LEGS.test(part.name), from: part.quaternion.clone(), placeFrom: part.position.clone() });
      if ((part as Mesh).isMesh) {
        this.material = ((part as Mesh).material as MeshStandardMaterial).clone();
        (part as Mesh).material = this.material;
      }
    });
    const hold = ({ bone, at }: Socket) => {
      const socket = at.clone();
      model.getObjectByName(bone)!.add(socket);
      return socket;
    };
    this.hand = hold(models.sockets.weapon);
    this.shield = hold(models.sockets.shield).add(models.weapons.shield.clone());

    fighter.character.object.add(model);
  }

  update(dt: number): void {
    const { fighter } = this;
    if (fighter.weapon !== this.weapon) {
      this.weapon = fighter.weapon;
      this.hand.clear().add(this.models.weapons[this.weapon].clone());
    }
    this.shield.visible = !fighter.twoHanded;
    this.glow();

    this.clock += dt;
    if (fighter.movingOut && !this.movingOut) this.steps = ROLL_OUT_STEPS;
    this.movingOut = fighter.movingOut;
    this.steps += footwork(fighter).rate * dt;
    const pose = choosePose(fighter, this.steps, this.clock);

    // A cut (a new state, or the same one again): remember how the body stands now and leave that pose smoothly.
    if (pose.key !== this.key || (fighter.state !== 'free' && fighter.time < this.lastTime)) {
      for (const { bone, from, placeFrom } of this.bones) {
        from.copy(bone.quaternion);
        placeFrom.copy(bone.position);
      }
      this.key = pose.key;
      this.sinceCut = 0;
    }
    this.lastTime = fighter.time;
    this.sinceCut += dt;

    const cut = this.sinceCut === dt;
    this.apply(pose.lower, true);
    this.apply(pose.upper, false);
    const t = Math.min(this.sinceCut / pose.fade, 1);
    if (t === 1) return;
    const left = 1 - t * t * (3 - 2 * t);
    for (const { bone, from, placeFrom } of this.bones) {
      if (!pose.flows) {
        bone.quaternion.slerp(from, left);
        bone.position.lerp(placeFrom, left);
        continue;
      }
      // A blade that waits for the fade stands still: keep what is left between the old pose and the new clip instead.
      if (cut) {
        from.multiply(turn.copy(bone.quaternion).invert());
        placeFrom.sub(bone.position);
      }
      bone.quaternion.premultiply(turn.identity().slerp(from, left));
      bone.position.addScaledVector(placeFrom, left);
    }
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
        if (isLeg !== legs) continue;
        bone.quaternion.slerp(turn.fromArray(clip.turns.get(bone.name)!.evaluate(at)), part);
        const places = clip.places.get(bone.name);
        if (places) bone.position.lerp(place.fromArray(places.evaluate(at)), part);
      }
    }
  }

  private glow(): void {
    const { inSafeFrames, sinceHit, charge } = this.fighter;
    const safe = CHEATS.showSafeFrames && inSafeFrames;
    this.material.emissive.set(safe ? SAFE_COLOR : HIT_COLOR);
    this.material.emissiveIntensity = safe ? 0.6 : Math.max(0, 1 - sinceHit / FLASH_TIME) * 0.4 + charge * 0.15;
  }
}
