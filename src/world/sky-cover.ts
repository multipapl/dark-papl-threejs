import RAPIER from '@dimforge/rapier3d-compat';
import { Data3DTexture, LinearFilter, MeshStandardMaterial, RedFormat, Vector3, type Box3, type WebGLProgramParametersWithUniforms } from 'three';

/**
 * How much of the sky reaches each place, so rooms and the undercroft are darker than the yard. A volume worked
 * out once from what stands overhead; every standard material takes its ambient light and fog from it.
 * shortcut: the sky is looked for straight up only, so a wall's shadow and a door's light are just a soft edge.
 * Bake light in Blender when the level gets its art.
 */
const CELL = 0.5; // metres, across
const LAYER = 1; // metres, up
const SPREAD = 4; // cells to each side: how soft the edge of a roof is

function volume(data: Uint8Array, width: number, height: number, depth: number): Data3DTexture {
  const texture = new Data3DTexture(data, width, height, depth);
  texture.format = RedFormat;
  texture.minFilter = texture.magFilter = LinearFilter;
  texture.unpackAlignment = 1;
  texture.needsUpdate = true;
  return texture;
}

export const SKY_COVER = {
  skyCover: { value: volume(new Uint8Array([255]), 1, 1, 1) }, // open everywhere until a level is measured
  coverFrom: { value: new Vector3() },
  coverSize: { value: new Vector3(1, 1, 1) },
  coverDark: { value: 1 }, // the part of the ambient light that reaches a covered place
};

/** The share of open sky in each cell of one layer, blurred so that it fades in over a doorway. */
export function openness(top: Float32Array, width: number, depth: number, y: number): Float32Array {
  const open = Float32Array.from(top, (height) => (height > y + 0.2 ? 0 : 1));
  const blur = (from: Float32Array, step: number, along: number, lines: number, line: number) => {
    const to = new Float32Array(from.length);
    for (let l = 0; l < lines; l++) {
      for (let i = 0; i < along; i++) {
        let sum = 0;
        for (let k = -SPREAD; k <= SPREAD; k++) sum += from[l * line + Math.min(Math.max(i + k, 0), along - 1) * step];
        to[l * line + i * step] = sum / (2 * SPREAD + 1);
      }
    }
    return to;
  };
  return blur(blur(open, 1, width, depth, width), width, depth, width, 1);
}

/** Measures the level. The physics must have made a step, or the rays see nothing. */
export function measureSkyCover(physics: RAPIER.World, bounds: Box3): void {
  const size = bounds.getSize(new Vector3());
  const from = bounds.min.clone().floor();
  const width = Math.ceil(size.x / CELL) + 2;
  const depth = Math.ceil(size.z / CELL) + 2;
  const height = Math.ceil((bounds.max.y - from.y) / LAYER) + 2; // the last layer is above everything

  const top = new Float32Array(width * depth).fill(-Infinity);
  const above = bounds.max.y + 1;
  for (let z = 0; z < depth; z++) {
    for (let x = 0; x < width; x++) {
      const ray = new RAPIER.Ray({ x: from.x + x * CELL, y: above, z: from.z + z * CELL }, { x: 0, y: -1, z: 0 });
      const hit = physics.castRay(ray, above - from.y + 1, true);
      if (hit) top[z * width + x] = above - hit.timeOfImpact;
    }
  }

  const data = new Uint8Array(width * height * depth);
  for (let y = 0; y < height; y++) {
    const open = openness(top, width, depth, from.y + y * LAYER);
    for (let z = 0; z < depth; z++) for (let x = 0; x < width; x++) data[x + width * (y + height * z)] = open[z * width + x] * 255;
  }

  SKY_COVER.skyCover.value.dispose();
  SKY_COVER.skyCover.value = volume(data, width, height, depth);
  SKY_COVER.coverFrom.value.set(from.x - CELL / 2, from.y - LAYER / 2, from.z - CELL / 2); // a texel is read at its middle
  SKY_COVER.coverSize.value.set(width * CELL, height * LAYER, depth * CELL);
}

export function shelter(shader: WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, SKY_COVER);
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vCovered;')
    .replace('#include <project_vertex>', '#include <project_vertex>\nvCovered = (modelMatrix * vec4(transformed, 1.0)).xyz;');
  shader.fragmentShader = shader.fragmentShader
    .replace(
      '#include <common>',
      `#include <common>
      varying vec3 vCovered;
      uniform highp sampler3D skyCover;
      uniform vec3 coverFrom;
      uniform vec3 coverSize;
      uniform float coverDark;`,
    )
    // Read a little out of the surface, or a wall would be under its own top.
    .replace(
      '#include <lights_fragment_maps>',
      `#include <lights_fragment_maps>
      vec3 outside = vCovered + inverseTransformDirection(geometryNormal, viewMatrix) * 0.6;
      float underSky = mix(coverDark, 1.0, texture(skyCover, (outside - coverFrom) / coverSize).r);
      irradiance *= underSky;
      radiance *= underSky;`,
    )
    // The haze is lit by the sky too, so there is less of it indoors.
    .replace(
      '#include <fog_fragment>',
      `#ifdef USE_FOG
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor * underSky, smoothstep(fogNear, fogFar, vFogDepth));
      #endif`,
    );
}

// Every standard material in the game, also the clones that fighters wear. One with its own hook calls `shelter` there.
MeshStandardMaterial.prototype.onBeforeCompile = shelter;
