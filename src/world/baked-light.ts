import { Data3DTexture, DataTexture, LinearFilter, MathUtils, Mesh, MeshStandardMaterial, RGBFormat, UnsignedInt5999Type, type Object3D, type Vector3 } from 'three';
import { PICTURE, SKY, SUN } from '../config.ts';
import { BEACON } from './beacon.ts';
import { SKY_COVER } from './sky-cover.ts';

/** All the light that is not in the .blend of a level. tools/bake-level.sh hands it to Blender, so its numbers are here only once. */
export const lightSources = () => ({
  sun: { elevation: SUN.elevation, azimuth: SUN.azimuth, color: SUN.color, intensity: SUN.intensity },
  sky: { zenith: SKY.zenith, horizon: SKY.horizon, depths: SKY.depths, ambient: SUN.ambient },
  fire: { color: BEACON.lightColor, intensity: BEACON.lightIntensity, position: BEACON.lightPos },
});

const texture = <T extends DataTexture | Data3DTexture>(map: T): T => {
  map.format = RGBFormat;
  map.type = UnsignedInt5999Type;
  map.internalFormat = 'RGB9_E5';
  map.minFilter = map.magFilter = LinearFilter;
  map.needsUpdate = true;
  return map;
};

/** Red, green and blue of a texel. */
const unpack = (texel: number) => [0, 9, 18].map((bit) => ((texel >>> bit) & 511) * 2 ** ((texel >>> 27) - 24));

/** How bright the baked light in the air is here, from all sides. */
export function lightAround(at: Vector3): number {
  const { probes, probesFrom, probesCells } = SKY_COVER;
  const [width, height, depth] = probesCells.value.toArray();
  const [x, y, z] = at.clone().sub(probesFrom.value).floor().toArray().map((cell, i) => MathUtils.clamp(cell, 0, probesCells.value.getComponent(i) - 1));
  const [red, green, blue] = unpack((probes.value!.image.data as unknown as Uint32Array)[x + width * (y + height * (z + depth * 6))]);
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

/** What eyes that are used to this much light multiply everything by: 1 under the open sky, `PICTURE.eyes` in the dark and never more, so the dark stays dark. */
export const usedTo = (light: number) => PICTURE.eyes ** (1 - MathUtils.smoothstep(Math.log2(Math.max(light, 1e-6)), Math.log2(DIM), Math.log2(BRIGHT)));
const [DIM, BRIGHT] = [0.1, 1];

/** Reads `<name>.light`, made by tools/bake_level.py, and says whether the level has one that belongs to it and to the light of today. */
export async function loadBakedLight(name: string, root: Object3D): Promise<boolean> {
  if (!root.userData.bake) return false;
  try {
    const { id, size, from, cells, light } = JSON.parse(root.userData.bake);
    if (JSON.stringify(light) !== JSON.stringify(lightSources())) throw new Error('the sun, the sky or the fire changed after the bake');
    const file = await fetch(`${import.meta.env.BASE_URL}assets/environment/${name}.light`);
    const data = new Uint32Array(await new Response(file.body!.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
    const [width, height, depth] = cells;
    if (data[0] !== id || data.length !== 1 + size * size + width * height * depth * 7) throw new Error('its light belongs to another export');

    const lightMap = texture(new DataTexture(data.subarray(1, 1 + size * size) as never, size, size));
    lightMap.channel = 1;
    const lit = new Map<MeshStandardMaterial, MeshStandardMaterial>(); // doors share a material with things that stand still
    root.traverse((part) => {
      if (!(part instanceof Mesh) || !(part.material instanceof MeshStandardMaterial) || !part.geometry.attributes.uv1) return;
      if (!lit.has(part.material)) lit.set(part.material, Object.assign(part.material.clone(), { lightMap }));
      part.material = lit.get(part.material)!;
    });

    SKY_COVER.probes.value = texture(new Data3DTexture(data.subarray(1 + size * size) as never, width, height, depth * 7));
    SKY_COVER.probesFrom.value.fromArray(from);
    SKY_COVER.probesCells.value.fromArray(cells);
    SKY_COVER.openSky.value = unpack(data[data.length - (depth - 1) * width * height - 1])[2]; // of the highest probe of a corner
    return (SKY_COVER.baked.value = true);
  } catch (error) {
    console.warn('The baked light is not used, run tools/bake-level.sh again:', error);
    return false;
  }
}
