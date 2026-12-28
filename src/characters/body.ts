import type RAPIER from '@dimforge/rapier3d-compat';
import { MathUtils, Matrix4, MeshStandardMaterial, Quaternion, SkinnedMesh, Sphere, Vector3, Vector4, type Mesh, type Object3D } from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import { HITBOXES } from '../combat/blade.ts';
import type { Fighter } from '../combat/fighter.ts';
import { CHEATS, RAGDOLL } from '../config.ts';
import type { WeaponId } from '../items.ts';
import { WOUNDS } from '../world/stain.ts';
import { Trail } from '../world/trail.ts';
import type { BodyId, Models, Socket } from './models.ts';
import { choosePose, clipTime, footwork, ROLL_OUT_STEPS, type Sample } from './moves.ts';
import { Ragdoll, readBones, readSkeleton, type Skeleton } from './ragdoll.ts';

const BLOW_POISE = 14; // of a light sword blow, which pushes a corpse by RAGDOLL.push
const SAFE_COLOR = 0x2f8cff;
const WARMTH = 1.1; // seconds a tonic takes to go through the body
const EMBERS = { light: 5, depth: 0.75, speed: 2.2 }; // of a body with a picture of what glows: how bright, how far it sinks, rad/s
const DEAD_LIGHT = 0.35; // what is left of `presence` on the dead
const REACH = 2; // metres from the hips, whatever the pose
const LEGS = /^(pelvis|thigh|calf|foot|ball)/;
const BLEEDS = /^(pelvis|spine|neck|head|clavicle|upperarm|lowerarm|thigh|calf|foot)/; // no hands: they are in front of everything, and would get it all

const turn = new Quaternion();
const place = new Vector3();
const matrix = new Matrix4();

/** The animated look of a fighter. It only reads the fighter's state, `choosePose` says which clips that means. */
export class Body {
  private fighter: Fighter;
  private models: Models;
  // `from` and `spin`: the pose at the last cut and how it was moving, per frame of `step` seconds. `before`: a frame ago.
  private bones: { bone: Object3D; legs: boolean; from: Quaternion; spin: Quaternion; before: Quaternion; placeFrom: Vector3; drift: Vector3; placeBefore: Vector3 }[] = [];
  private step = 0;
  private material!: MeshStandardMaterial;
  private hand: Object3D;
  private shield: Object3D;
  private weapon?: WeaponId;
  private key = '';
  private lastTime = 0;
  private sinceCut = Infinity;
  private lastStep = 0;
  private steps = 0;
  private movingOut = false;
  private clock = Math.random() * 4; // or everybody breathes together
  private physics: RAPIER.World;
  private skeleton: Skeleton;
  private skins: SkinnedMesh[] = [];
  private hips: Object3D;
  private limp = false;
  private drinking = false;
  private presence = { value: 1 }; // how much of the light that only fighters get, see `FIGURE_LIGHT`

  private stains: Fighter['stains'] = [];
  private shown = 0; // how many of them are on the body
  private wounds = Array.from({ length: WOUNDS }, () => new Vector4()); // what the shader reads: where in the rest pose, and how large
  private bloody = { value: 0 }; // the weapon in hand
  private warm = { value: 0 };
  private trail = new Trail();

  constructor(fighter: Fighter, models: Models, id: BodyId, physics: RAPIER.World) {
    this.physics = physics;
    this.fighter = fighter;
    this.models = models;
    const model = clone(models.bodies[id]);
    const names = models.clips.get('idle')!.turns;
    model.traverse((part) => {
      if (names.has(part.name)) {
        const [turned, at] = [() => part.quaternion.clone(), () => part.position.clone()];
        this.bones.push({ bone: part, legs: LEGS.test(part.name), from: turned(), spin: new Quaternion(), before: turned(), placeFrom: at(), drift: new Vector3(), placeBefore: at() });
      }
      if ((part as Mesh).isMesh) {
        const material = this.own(part as Mesh);
        if (part instanceof SkinnedMesh) { // the rest is armour, stiff things on a bone
          this.material = material;
          part.boundingSphere = new Sphere(undefined, REACH);
          this.skins.push(part);
          this.material.userData.stains = { wounds: { value: this.wounds }, warm: this.warm };
        }
      }
    });
    this.hips = model.getObjectByName('pelvis')!;
    const hold = ({ bone, at }: Socket) => {
      const socket = at.clone();
      model.getObjectByName(bone)!.add(socket);
      return socket;
    };
    this.hand = hold(models.sockets.weapon);
    this.shield = hold(models.sockets.shield).add(this.take('shield'));

    this.skeleton = readSkeleton(model); // still in the rest pose, at the origin
    fighter.character.object.add(model, this.trail.mesh);
  }

  /** Gives a mesh a material of this fighter's own. */
  private own(part: Mesh): MeshStandardMaterial {
    const model = part.material as MeshStandardMaterial;
    const material = model.clone();
    material.defines = { ...model.defines }; // three.js leaves them out
    material.userData.presence = this.presence;
    part.material = material;
    return material;
  }

  private take(thing: WeaponId | 'shield'): Object3D {
    const held = this.models.weapons[thing].clone();
    held.traverse((part) => {
      if (!(part as Mesh).isMesh) return;
      const material = this.own(part as Mesh);
      if (thing === 'shield') return;
      const { start, end } = HITBOXES[thing];
      material.userData.stains = { bloody: this.bloody, bladeFrom: { value: new Vector3(...start) }, bladeTo: { value: new Vector3(...end) } };
    });
    return held;
  }

  update(dt: number): void {
    const { fighter } = this;
    // The bounds follow the hips, or whoever is out of sight would be drawn all the same, for every side of a fire too.
    for (const skin of this.skins) skin.worldToLocal(this.hips.getWorldPosition(skin.boundingSphere!.center));
    this.glow();
    this.bleed(dt);
    this.warm.value = fighter.sinceTonic < WARMTH ? fighter.sinceTonic / WARMTH : 0;
    this.presence.value = MathUtils.damp(this.presence.value, fighter.alive ? 1 : DEAD_LIGHT, 1.5, dt);
    if (fighter.corpse) return this.trail.update(dt); // physics has the body
    if (fighter.letGo) return this.fall(); // off a blade: limp from the very pose it is in
    this.animate(dt);
    this.trail.update(dt, this.blade());
    // A heavy blow takes him off his feet almost at once, or the push would come as a late yank.
    if (fighter.state === 'dead' && fighter.time >= RAGDOLL.after * (fighter.heavyBlow ? 0.25 : 1)) this.fall();
  }

  /** Hands the body as it stands over to the physics. */
  private fall(): void {
    const { fighter, skeleton } = this;
    const now = readBones(skeleton);
    // Let go off a blade it has only the push: the speed of the clip there would throw it metres.
    let then = now;
    if (!fighter.letGo) {
      this.rewind();
      then = readBones(skeleton);
      this.rewind();
    }
    const push = fighter.blow.clone().normalize().multiplyScalar(RAGDOLL.push * Math.min(fighter.blow.length() / BLOW_POISE, 2.5));
    push.y = push.length() / 4;
    fighter.corpse = new Ragdoll(this.physics, skeleton, now, then, this.lastStep, fighter.letGo ? new Vector3() : fighter.character.heading, push, fighter.character.size);
    this.limp = true;
  }

  /** Swaps the pose with the one of a frame ago. */
  private rewind(): void {
    for (const { bone, before, placeBefore } of this.bones) {
      const [turned, at] = [bone.quaternion.clone(), bone.position.clone()];
      bone.quaternion.copy(before);
      bone.position.copy(placeBefore);
      before.copy(turned);
      placeBefore.copy(at);
    }
  }

  private animate(dt: number): void {
    const { fighter } = this;
    if (fighter.weapon !== this.weapon) {
      this.weapon = fighter.weapon;
      this.hand.traverse((part) => ((part as Mesh).material as MeshStandardMaterial | undefined)?.dispose()); // its own copies, see `take`
      this.hand.clear().add(this.take(this.weapon));
      this.bloody.value = fighter.bloody[this.weapon] ?? 0;
    }

    this.clock += dt;
    if (fighter.movingOut && !this.movingOut) this.steps = ROLL_OUT_STEPS;
    this.movingOut = fighter.movingOut;
    this.steps += footwork(fighter).rate * dt;
    const pose = choosePose(fighter, this.steps, this.clock);

    // Back from the dead: at once, not as a passage from how the corpse lay.
    if (this.limp) {
      this.limp = false;
      this.key = pose.key;
      this.lastTime = fighter.time;
      this.sinceCut = Infinity;
    }

    // A cut (a new state, or the same one again): remember how the body stands and moves, and leave that smoothly.
    const cut = pose.key !== this.key || (fighter.state !== 'free' && fighter.time < this.lastTime);
    if (cut) {
      this.key = pose.key;
      this.sinceCut = 0;
      this.step = this.lastStep;
    }
    for (const { bone, from, spin, before, placeFrom, drift, placeBefore } of this.bones) {
      if (cut) {
        from.copy(bone.quaternion);
        placeFrom.copy(bone.position);
        spin.copy(before).invert().premultiply(from);
        drift.copy(placeFrom).sub(placeBefore);
      }
      before.copy(bone.quaternion);
      placeBefore.copy(bone.position);
    }
    this.lastTime = fighter.time;
    this.lastStep = dt;
    this.sinceCut += dt;

    // The left hand drinks, the shield would go through the head. It is back when the hand is down, or at once for a block.
    if (fighter.state === 'tonic') this.drinking = true;
    else if (this.sinceCut >= pose.fade || fighter.blocking) this.drinking = false;
    this.shield.visible = !fighter.twoHanded && !this.drinking;

    this.apply(pose.lower, true);
    this.apply(pose.upper, false);
    const t = Math.min(this.sinceCut / pose.fade, 1);
    if (t === 1) return;
    const left = 1 - t * t * (3 - 2 * t);
    // The old pose goes on the way it was going, slower and slower, while the new clip takes over: nothing stops or jumps.
    const frames = this.step > 0 ? (this.sinceCut - this.sinceCut ** 2 / (2 * pose.fade)) / this.step : 0;
    for (const { bone, from, spin, placeFrom, drift } of this.bones) {
      bone.quaternion.slerp(turn.identity().slerp(spin, frames).multiply(from), left);
      bone.position.lerp(place.copy(placeFrom).addScaledVector(drift, frames), left);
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
      const at = clipTime(sample, clip.duration);
      for (const { bone, legs: isLeg } of this.bones) {
        if (isLeg !== legs) continue;
        bone.quaternion.slerp(turn.fromArray(clip.turns.get(bone.name)!.evaluate(at)), part);
        const places = clip.places.get(bone.name);
        if (places) bone.position.lerp(place.fromArray(places.evaluate(at)), part);
      }
    }
  }

  /** From the hand to the tip in the world, while the weapon cuts. */
  private blade(): [Vector3, Vector3] | undefined {
    const { fighter } = this;
    if (fighter.attackPhase !== 'active') return;
    this.hand.updateWorldMatrix(true, false);
    const { start, end } = HITBOXES[fighter.weapon];
    return [new Vector3(...start).applyMatrix4(this.hand.matrixWorld), new Vector3(...end).applyMatrix4(this.hand.matrixWorld)];
  }

  /** Puts new blood on the body and the weapon. A fighter that is clean again loses it little by little: whoever sits at a fire is in sight. */
  private bleed(dt: number): void {
    const { fighter, wounds } = this;
    this.bloody.value = MathUtils.damp(this.bloody.value, fighter.bloody[fighter.weapon] ?? 0, 4, dt);
    if (fighter.stains !== this.stains) {
      this.stains = fighter.stains;
      this.shown = 0;
    }
    if (!this.stains.length) for (const wound of wounds) wound.w *= Math.exp(-3 * dt);
    // The next ones to be written over dry up before that, or they would be gone at once.
    if (this.shown > WOUNDS - 3) for (let i = 0; i < 3; i++) wounds[(this.shown + i) % WOUNDS].w *= Math.exp(-1.5 * dt);
    for (; this.shown < this.stains.length; this.shown++) {
      const { at, size } = this.stains[this.shown];
      wounds[this.shown % WOUNDS].set(...this.onSkin(at).toArray(), size);
    }
  }

  /** The place on the body nearest to one in the world, in the rest pose: it is found through the nearest bone. */
  private onSkin(at: Vector3): Vector3 {
    const [skin] = this.skins;
    const { bones, boneInverses } = skin.skeleton;
    const far = bones.map((bone) => (BLEEDS.test(bone.name) ? place.setFromMatrixPosition(bone.matrixWorld).distanceToSquared(at) : Infinity));
    const nearest = far.indexOf(Math.min(...far));
    const rest = at.clone().applyMatrix4(matrix.copy(bones[nearest].matrixWorld).invert()).applyMatrix4(matrix.copy(boneInverses[nearest]).invert()).applyMatrix4(matrix.copy(skin.bindMatrix).invert()); // not its `bindMatrixInverse`: that one follows the body
    const { position } = skin.geometry.attributes;
    let [best, least] = [0, Infinity];
    for (let i = 0; i < position.count; i++) {
      const distance = place.fromBufferAttribute(position, i).distanceToSquared(rest);
      if (distance < least) [best, least] = [i, distance];
    }
    return rest.fromBufferAttribute(position, best);
  }

  private glow(): void {
    const { material } = this;
    const safe = CHEATS.showSafeFrames && this.fighter.inSafeFrames;
    material.emissive.set(safe ? SAFE_COLOR : 0xffffff);
    material.emissiveIntensity = safe ? 0.6 : 0;
    if (safe || !material.emissiveMap) return;
    // Embers under the skin: a slow breath with a quicker flicker in it. They go cold with the body.
    const breath = 0.5 + 0.5 * Math.sin(this.clock * EMBERS.speed);
    const alive = Math.max(0, (this.presence.value - DEAD_LIGHT) / (1 - DEAD_LIGHT));
    material.emissiveIntensity = EMBERS.light * (1 - EMBERS.depth * (1 - breath * breath) + 0.08 * Math.sin(this.clock * 7.3)) * alive;
  }
}
