// Runs in the browser, opened by library.mjs: plays the clips of the bought pack as they came, without the rules of the game.
import { AnimationMixer, Group, Matrix4, PerspectiveCamera, Quaternion, Vector3, type AnimationAction, type Interpolant, type KeyframeTrack, type Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { BodyId } from '../../src/characters/models.ts';
import { createSet, HEIGHT, models, picture, renderer, WIDTH } from './stage.ts';

const { animations } = await new GLTFLoader().loadAsync('/assets-src/characters/clips/library.glb');
const library = new Map(animations.map((clip) => [clip.name, clip]));
export const seconds = () => Object.fromEntries(animations.map(({ name, duration }) => [name, duration - FIRST]));

const FIRST = 1 / 60; // clips begin at frame 1
export const RATE = 20;
const FADE = 0.12; // out of one clip of a row into the next
const HOLD = 0.4; // on the last pose, before the film starts over
const JOINTS = ['pelvis', 'spine_01', 'spine_03', 'thigh_l', 'thigh_r', 'calf_l', 'calf_r', 'upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r'];

const reader = (track: KeyframeTrack) => (track as unknown as { createInterpolant(): Interpolant }).createInterpolant(); // its types do not have it
const tracksOf = (name: string) => {
  const clip = library.get(name);
  if (!clip) throw new Error(`library.glb has no ${name}`);
  return clip.tracks;
};

/** How far a clip has carried the root by a moment, as a step in the space of the character. */
function travel(actor: Actor, name: string, at: number): Matrix4 {
  const [place, turn] = ['root.position', 'root.quaternion'].map((track) => reader(tracksOf(name).find((one) => one.name === track)!));
  const local = new Matrix4().compose(new Vector3().fromArray(place.evaluate(at)), new Quaternion().fromArray(turn.evaluate(at)), actor.root.scale);
  return actor.frame.clone().multiply(local).multiply(actor.rest).multiply(actor.frame.clone().invert());
}

type Part = { clip: string; from: number; to: number };
type Actor = { object: Group; root: Object3D; frame: Matrix4; rest: Matrix4; mixer: AnimationMixer; actions: Map<string, AnimationAction>; parts: Part[]; anchors: Matrix4[]; length: number };

/** The moment of a clip where the next one takes over: where the pose is nearest to the first one of the next. */
export function handover(name: string, next: string): { at: number; off: number } {
  const pairs = JOINTS.map((bone) => [name, next].map((clip) => reader(tracksOf(clip).find((track) => track.name === `${bone}.quaternion`)!)));
  const [a, b] = [new Quaternion(), new Quaternion()];
  let best = { at: 0, off: Infinity };
  const { duration } = library.get(name)!;
  for (let at = duration * 0.25; at <= duration; at += FIRST) {
    const off = pairs.reduce((sum, [one, two]) => sum + a.fromArray(one.evaluate(at)).angleTo(b.fromArray(two.evaluate(FIRST))), 0) / JOINTS.length;
    if (off < best.off) best = { at, off };
  }
  return best;
}

function createActor(body: BodyId, clips: string[], weapons: boolean): Actor {
  const model = clone(models.bodies[body]);
  for (const thing of ['weapon', 'shield'] as const) {
    const { bone, at } = models.sockets[thing];
    const socket = at.clone();
    if (weapons) model.getObjectByName(bone)!.add(socket.add(models.weapons[thing === 'weapon' ? 'sword' : 'shield'].clone()));
  }
  const object = new Group().add(model);
  object.matrixAutoUpdate = false;
  object.updateMatrixWorld(true);
  const root = model.getObjectByName('root')!;
  model.traverse((part) => (part.frustumCulled = false));
  const mixer = new AnimationMixer(model);
  const actions = new Map(clips.map((name) => {
    const still = library.get(name)!.clone();
    still.tracks = still.tracks.filter((track) => !track.name.startsWith('root.')); // the whole body is moved by it instead
    return [name, mixer.clipAction(still).play()];
  }));
  const parts = clips.map((clip, i) => ({ clip, from: FIRST, to: clips[i + 1] ? handover(clip, clips[i + 1]).at : library.get(clip)!.duration }));
  const actor: Actor = { object, root, frame: root.parent!.matrixWorld.clone(), rest: root.matrix.clone().invert(), mixer, actions, parts, anchors: [], length: parts.reduce((sum, { from, to }) => sum + to - from, 0) };
  let anchor = new Matrix4();
  for (const { clip, from, to } of parts) {
    anchor = anchor.clone().multiply(travel(actor, clip, from).invert());
    actor.anchors.push(anchor);
    anchor = anchor.clone().multiply(travel(actor, clip, to));
  }
  return actor;
}

function pose(actor: Actor, time: number): void {
  let i = 0;
  while (i < actor.parts.length - 1 && time >= actor.parts[i].to - actor.parts[i].from) time -= actor.parts[i].to - actor.parts[i++].from;
  const { clip, from, to } = actor.parts[i];
  const at = Math.min(from + time, to);
  for (const action of actor.actions.values()) action.weight = 0;
  const into = i ? Math.min(time / FADE, 1) : 1;
  const show = (name: string, moment: number, weight: number) => Object.assign(actor.actions.get(name)!, { time: Math.min(moment, library.get(name)!.duration - 1e-4), weight });
  if (into < 1) show(actor.parts[i - 1].clip, actor.parts[i - 1].to + time, 1 - into);
  show(clip, at, into);
  actor.mixer.update(0);
  actor.object.matrix.copy(actor.anchors[i]).multiply(travel(actor, clip, at));
  actor.object.updateMatrixWorld(true);
}

/** `clips` one after another, in `loop` without an end. `victim`: a clip of a second body, `apart` metres in front. */
type Spec = { clips: string[]; loop?: boolean; victim?: string; apart?: number };

export function film({ clips, loop = false, victim, apart = 1.3 }: Spec): string[] {
  const { scene, sun, grid } = createSet();
  const hero = createActor('mannequin', clips, true);
  scene.add(hero.object);
  const other = victim ? createActor('hood', [victim], true) : undefined;
  const opposite = new Group();
  if (other) scene.add(opposite.add(other.object));
  opposite.position.z = apart;
  opposite.rotation.y = Math.PI;

  const place = () => new Vector3().setFromMatrixPosition(hero.object.matrix);
  if (loop) {
    // Whole cells of the grid go by in one round, so the floor does not jump when the film starts over.
    pose(hero, hero.length);
    const { x, z } = place();
    const cell = (way: number) => (Math.abs(way) < 0.05 ? 1 : Math.abs(way) / Math.max(1, Math.round(Math.abs(way))));
    grid.scale.set(cell(x), 1, cell(z));
  }
  const camera = new PerspectiveCamera(32, WIDTH / HEIGHT, 0.1, 100);
  const from = victim ? new Vector3(6.8, 2.1, 0) : new Vector3(3.6, 1.8, 3.9);
  const frames: string[] = [];
  const count = Math.round((hero.length + (loop ? 0 : HOLD)) * RATE);
  for (let i = 0; i < count; i++) {
    const time = loop ? (i / count) * hero.length : i / RATE;
    pose(hero, time);
    if (other) pose(other, time);
    const focus = (victim ? new Vector3(0, 0, apart) : place()).setY(0.95);
    camera.position.copy(focus).add(from);
    camera.position.y = from.y;
    camera.lookAt(focus);
    sun.target.position.copy(focus);
    sun.position.copy(focus).add(new Vector3(3, 6, 2));
    renderer.render(scene, camera);
    frames.push(picture());
  }
  return frames;
}
