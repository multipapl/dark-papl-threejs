import RAPIER from '@dimforge/rapier3d-compat';
import { Data3DTexture, DataTexture, LinearFilter, MeshStandardMaterial, RedFormat, Vector3, type Box3, type Texture, type WebGLProgramParametersWithUniforms } from 'three';
import { castOn } from './shadows.ts';

/**
 * For a level without baked light. How much of the sky reaches each place, so rooms and the undercroft are darker than the yard. A volume worked
 * out once from what stands overhead; every standard material takes its ambient light and fog from it.
 * shortcut: the sky is looked for straight up only, so a wall's shadow and a door's light are just a soft edge. Bake the level.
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

/** No haze and nothing hidden: for whoever draws the scene without `Picture`. */
export const CLEAR_AIR = { value: new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1) as Texture };
CLEAR_AIR.value.needsUpdate = true;

export const SKY_COVER = {
  skyCover: { value: volume(new Uint8Array([255]), 1, 1, 1) }, // open everywhere until a level is measured
  coverFrom: { value: new Vector3() },
  coverSize: { value: new Vector3(1, 1, 1) },
  // Written by `loadBakedLight`.
  baked: { value: false }, // the level has a light map, and none of what `measureSkyCover` and `BounceLight` measure is used
  probes: { value: null as Data3DTexture | null }, // the light from +x -x +y -y +z -z and all around, one after another along z
  probesFrom: { value: new Vector3() },
  probesCells: { value: new Vector3(1, 1, 1) }, // each of them a metre
  openSky: { value: 1 }, // the blue of the light all around high above everything
  // Written by `BounceLight`.
  bounceOn: { value: 0 }, // 0..1, takes the place of the plain light from the sky
  bounceFloor: { value: 0 }, // the part of that plain light that stays everywhere, so no corner is black
  bounceMap: { value: null as Texture | null },
  bounceFrom: { value: new Vector3() },
  bounceSize: { value: new Vector3(1, 1, 1) },
  bounceCells: { value: new Vector3(1, 1, 1) },
  // Written by `Picture`.
  air: { ...CLEAR_AIR }, // the light in the haze, and in alpha the open part of the sky
  mirror: { value: null as Texture | null }, // what a smooth floor mirrors, times how sure that is, which is in alpha
  figures: { value: 0 }, // how strong the light is that only fighters get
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

/** Light in the air of a baked level. The side is 0 to 5, 6 is their average. */
export const PROBES = `
  uniform highp sampler3D probes;
  uniform vec3 probesFrom, probesCells;
  vec3 probeSide(vec3 at, float side) {
    vec3 cell = clamp(at - probesFrom, vec3(0.5), probesCells - 0.5);
    return textureLod(probes, vec3(cell.xy, cell.z + side * probesCells.z) / vec3(probesCells.xy, probesCells.z * 7.0), 0.0).rgb;
  }
  vec3 probeLight(vec3 at, vec3 way) {
    vec3 part = way * way;
    return part.x * probeSide(at, way.x > 0.0 ? 0.0 : 1.0) + part.y * probeSide(at, way.y > 0.0 ? 2.0 : 3.0) + part.z * probeSide(at, way.z > 0.0 ? 4.0 : 5.0);
  }`;

// A figure keeps the reflections of the sky, as strong as the light that comes from there. Stone is too rough to show more than that light.
const BAKED_LIGHT = `
  vec4 seen, aired = airAt(seen);
  vec3 upright = inverseTransformDirection(geometryNormal, viewMatrix), mirrored = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
  #ifdef USE_LIGHTMAP
    irradiance = texture2D(lightMap, vLightMapUv).rgb;
    float smooth_ = 1.0 - smoothstep(0.35, 1.0, material.roughness);
    radiance = seen.rgb * smooth_;
    if (seen.a * smooth_ < 0.99) radiance += min(probeLight(vCovered + upright * 0.6, mirrored), irradiance * 2.5) * RECIPROCAL_PI * (1.0 - seen.a * smooth_); // no more, or in a corner the light from behind the wall gets in
  #else
    #include <lights_fragment_maps>
    irradiance = probeLight(vCovered + upright * 0.3, upright);
    radiance *= probeLight(vCovered + upright * 0.3, mirrored) / max(getIBLIrradiance(reflect(-geometryViewDir, geometryNormal)), vec3(0.01));
  #endif
  float underSky = min(probeSide(vCovered, 6.0).b / openSky, 1.0);
  irradiance *= open_[2].w;
  radiance *= open_[2].w;`;

/**
 * A light of their own for fighters and what they hold, which the level does not get: people have to be read before any wall. A soft key from above
 * and beside the camera, from the side where the room is brighter, and an edge from behind. Only as strong as the place lacks light.
 */
const FIGURE_LIGHT = `
  vec3 figureLight(vec3 normal, vec3 toEye, float got, vec3 coat, vec3 gloss, float roughness_) {
    vec3 room = probeSide(vCovered, 6.0), up = viewMatrix[1].xyz, front = cross(vec3(1.0, 0.0, 0.0), up);
    vec3 lean = vec3(luminance(probeSide(vCovered, 0.0) - probeSide(vCovered, 1.0)), 0.0, luminance(probeSide(vCovered, 4.0) - probeSide(vCovered, 5.0)));
    float bright = luminance(room), aside = clamp(dot(mat3(viewMatrix) * lean, vec3(1.0, 0.0, 0.0)) / (bright + 0.001) - 0.25, -0.8, 0.8);
    vec3 key = normalize(vec3(aside, 0.0, 0.0) + up * 0.8 + front * 0.5), behind = normalize(vec3(-aside, 0.0, 0.0) + up * 0.5 - front * 0.8);
    vec3 tint = mix(vec3(0.75, 0.95, 1.1), room / (bright + 0.001), 0.75 * min(bright * 50.0, 1.0));
    float lack = 0.25 / (0.25 + got);
    float facing = dot(normal, toEye), sure = smoothstep(0.0, 0.3, facing); // on the last pixel of an edge the normal looks away: it would sparkle
    float shape = saturate((dot(normal, key) + 0.3) / 1.3), edge = saturate((dot(normal, behind) + 0.4) / 1.4) * pow(1.0 - saturate(facing), 2.5) * sure;
    float shine = smoothstep(0.1, 1.0, dot(reflect(-toEye, normal), key)) * (1.2 - roughness_) * sure;
    return tint * lack * ((coat * (shape * shape + 0.08) + gloss * shine) * 0.24 + edge * 0.35);
  }`;

export function shelter(shader: WebGLProgramParametersWithUniforms): void {
  Object.assign(shader.uniforms, SKY_COVER);
  castOn(shader);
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
      uniform float coverDark;
      uniform float openSky;
      ${PROBES}
      uniform float bounceOn;
      uniform float bounceFloor;
      uniform sampler2D air;
      uniform sampler2D mirror;
      uniform float figures, presence;
      ${FIGURE_LIGHT}
      vec4 airAt(out vec4 mirrorHere) {
        ivec2 last = textureSize(air, 0) - 1;
        vec4 sum = mirrorHere = vec4(0.0);
        for (int i = 0; i < 4; i++) {
          sum += texelFetch(air, min(around[i], last), 0) * counts[i];
          mirrorHere += texelFetch(mirror, min(around[i], last), 0) * counts[i];
        }
        return sum;
      }`,
    )
    // Read a little out of the surface, or a wall would be under its own top.
    .replace(
      '#include <lights_fragment_maps>',
      SKY_COVER.baked.value ? BAKED_LIGHT : `#if NUM_LIGHT_PROBE_GRIDS > 0
        vec3 bounced = irradiance;
        irradiance = vec3(0.0);
      #endif
      #include <lights_fragment_maps>
      vec3 outside = vCovered + inverseTransformDirection(geometryNormal, viewMatrix) * 0.6;
      float underSky = mix(coverDark, 1.0, texture(skyCover, (outside - coverFrom) / coverSize).r);
      #if NUM_LIGHT_PROBE_GRIDS > 0
        vec3 least = irradiance * bounceFloor;
        bounced = sqrt(bounced * bounced + least * least); // the larger of the two, without an edge between them
        irradiance = probeGrid < 0 ? irradiance * underSky : mix(irradiance * underSky, bounced, bounceOn);
      #else
        irradiance *= underSky;
      #endif
      radiance *= underSky;
      vec4 seen, aired = airAt(seen);
      irradiance *= open_[2].w;
      radiance *= open_[2].w;`,
    )
    .replace(
      '#include <opaque_fragment>',
      `#ifndef USE_LIGHTMAP
        if (presence > 0.0) {
          vec3 direct = reflectedLight.directDiffuse / max(material.diffuseContribution, 0.02);
          float got = max(luminance(direct), luminance(reflectedLight.directSpecular)) + luminance(irradiance) * RECIPROCAL_PI;
          vec3 coat = material.diffuseContribution + diffuseColor.rgb * metalnessFactor * 0.3;
          coat = coat / (1.0 + coat) * 0.9 + 0.07 * mix(vec3(1.0), coat / (max(max(coat.r, coat.g), coat.b) + 0.001), 0.8); // the blackest cloth shows its form too, and a pale one does not shine
          outgoingLight += figureLight(geometryNormal, geometryViewDir, got, coat, material.specularColorBlended * metalnessFactor, material.roughness) * presence * figures * open_[2].w;
        }
      #endif
      outgoingLight += aired.rgb;
      #include <opaque_fragment>`,
    )
    // The haze is lit by the sky too, so there is less of it indoors.
    .replace(
      '#include <fog_fragment>',
      `#ifdef USE_FOG
        gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor * underSky, smoothstep(fogNear, fogFar, vFogDepth));
        // Less than one step of the screen's colours, or the dark would show bands.
        gl_FragColor.rgb += (fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) - 0.5) / 255.0;
      #endif`,
    );
}

// Every standard material in the game, also the clones that fighters wear. One with its own hook calls `shelter` there.
MeshStandardMaterial.prototype.onBeforeCompile = function (shader) {
  shelter(shader);
  if (this.userData.presence) shader.uniforms.presence = this.userData.presence; // fighters, see `Body`
};
