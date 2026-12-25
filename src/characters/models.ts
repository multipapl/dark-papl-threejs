import type { AnimationClip, Interpolant, Object3D } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { WEAPON_IDS, type WeaponId } from '../items.ts';
import { CLIP_NAMES } from './moves.ts';

export const BODY_IDS = ['mannequin', 'hood', 'charcoal', 'paper'] as const;
export type BodyId = (typeof BODY_IDS)[number];

/** Rotations by bone name, and the only bone that also moves. */
export type Clip = { duration: number; turns: Map<string, Interpolant>; pelvis: Interpolant };

export type Models = {
  bodies: Record<BodyId, Object3D>;
  weapons: Record<WeaponId | 'shield', Object3D>;
  clips: Map<string, Clip>;
};

/** Loads everything from `public/assets`, which is not in git: see assets-src/README.md. All bodies share one skeleton, so the clips are one file. */
export async function loadModels(): Promise<Models> {
  const loader = new GLTFLoader();
  const load = (path: string) => loader.loadAsync(`${import.meta.env.BASE_URL}assets/${path}.glb`);
  const loadAll = async <T extends string>(folder: string, names: readonly T[]) =>
    Object.fromEntries(await Promise.all(names.map(async (name) => [name, (await load(`${folder}/${name}`)).scene]))) as Record<T, Object3D>;

  const [bodies, weapons, { animations }] = await Promise.all([
    loadAll('characters', BODY_IDS),
    loadAll('weapons', [...WEAPON_IDS, 'shield'] as const),
    load('characters/clips'),
  ]);
  const clips = new Map(animations.map((animation) => [animation.name, readClip(animation)]));
  const missing = CLIP_NAMES.filter((name) => !clips.has(name));
  if (missing.length) throw new Error(`clips.glb has no ${missing.join(', ')}`);
  for (const model of [...Object.values(bodies), ...Object.values(weapons)]) {
    model.traverse((part) => {
      part.castShadow = part.receiveShadow = true;
      part.frustumCulled = false; // the bounds of a skinned mesh do not follow its pose
    });
  }
  return { bodies, weapons, clips };
}

/** The motion of the root is left out: `Fighter` decides how far a move goes. */
function readClip({ duration, tracks }: AnimationClip): Clip {
  const turns = new Map<string, Interpolant>();
  let pelvis: Interpolant | undefined;
  for (const track of tracks) {
    const [bone, property] = track.name.split('.');
    // three.js has createInterpolant on every track, its types do not.
    const read = () => (track as unknown as { createInterpolant(): Interpolant }).createInterpolant();
    if (property === 'quaternion' && bone !== 'root') turns.set(bone, read());
    if (property === 'position' && bone === 'pelvis') pelvis = read();
  }
  if (!pelvis) throw new Error('A clip without a pelvis');
  return { duration, turns, pelvis };
}
