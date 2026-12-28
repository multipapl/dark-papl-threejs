import type { AnimationClip, Interpolant, Mesh, MeshStandardMaterial, Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WEAPON_IDS, type WeaponId } from '../items.ts';
import { CLIP_NAMES } from './moves.ts';

export const BODY_IDS = ['mannequin', 'hood', 'charcoal', 'paper', 'burnt-knight', 'rooted-soldier', 'pale-knight'] as const;
export type BodyId = (typeof BODY_IDS)[number];

/** By bone name: rotations of every bone, positions of the few that also move. */
export type Clip = { duration: number; turns: Map<string, Interpolant>; places: Map<string, Interpolant> };

/** Where a thing is held: an empty on a bone in clips.blend. */
export type Socket = { bone: string; at: Object3D };

export type Models = {
  bodies: Record<BodyId, Object3D>;
  weapons: Record<WeaponId | 'shield', Object3D>;
  clips: Map<string, Clip>;
  sockets: Record<'weapon' | 'shield', Socket>;
};

/** Loads everything from `public/assets`, which is not in git: see assets-src/README.md. All bodies share one skeleton, so the clips are one file. */
export async function loadModels(): Promise<Models> {
  const loader = new GLTFLoader();
  const load = (path: string) => loader.loadAsync(`${import.meta.env.BASE_URL}assets/${path}.glb`);
  const loadAll = async <T extends string>(folder: string, names: readonly T[]) =>
    Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await load(`${folder}/${name}`)).scene]))) as Record<T, Object3D>;

  const [bodies, weapons, { animations, scene }] = await Promise.all([
    loadAll('characters', BODY_IDS),
    loadAll('weapons', [...WEAPON_IDS, 'shield'] as const),
    load('characters/clips'),
  ]);
  const clips = new Map(animations.map((animation) => [animation.name, readClip(animation)]));
  const missing = CLIP_NAMES.filter((name) => !clips.has(name));
  if (missing.length) throw new Error(`clips.glb has no ${missing.join(', ')}`);
  const socket = (name: string): Socket => {
    const at = scene.getObjectByName(name);
    if (!at?.parent) throw new Error(`clips.glb has no ${name}`);
    return { bone: at.parent.name, at };
  };
  const sockets = { weapon: socket('socket_weapon'), shield: socket('socket_shield') };
  for (const model of [...Object.values(bodies), ...Object.values(weapons)]) {
    model.traverse((part) => {
      if ((part as Mesh).isMesh) ((part as Mesh).material as MeshStandardMaterial).defines!.STAINED = ''; // blood can get on it, see `stain`
      part.castShadow = part.receiveShadow = true; // the second only for the films of `tools/map`: the game has shadows of its own
    });
  }
  return { bodies, weapons, clips, sockets };
}

const MOVING = new Set(['pelvis', 'weapon_l', 'weapon_r']);

/** Where the root goes is left out: `Fighter` moves the whole body by it. How it turns stays: some swings spin the whole body. */
function readClip({ duration, tracks }: AnimationClip): Clip {
  const turns = new Map<string, Interpolant>();
  const places = new Map<string, Interpolant>();
  for (const track of tracks) {
    const [bone, property] = track.name.split('.');
    // three.js has createInterpolant on every track, its types do not.
    const read = () => (track as unknown as { createInterpolant(): Interpolant }).createInterpolant();
    if (property === 'quaternion') turns.set(bone, read());
    if (property === 'position' && MOVING.has(bone)) places.set(bone, read());
  }
  return { duration, turns, places };
}
