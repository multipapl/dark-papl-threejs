import { DataTexture, MathUtils, MeshStandardMaterial, Vector3, type Texture, type WebGLProgramParametersWithUniforms } from 'three';
import { PICTURE } from '../config.ts';
import { stain } from './stain.ts';
import { castOn } from './shadows.ts';

/** No haze and nothing hidden: for whoever draws the scene without `Picture`. */
export const CLEAR_AIR = { value: new DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1) as Texture };
CLEAR_AIR.value.needsUpdate = true;

/** What every standard material reads, besides its light map and the shadows. */
export const SKY_COVER = {
  // Written by `BounceLight`.
  probes: { value: null as Texture | null }, // the light that comes to a place in the air, see `PROBES`
  probeWalls: { value: null as Texture | null }, // how far each probe sees to its six sides
  probesFrom: { value: new Vector3() },
  probesCells: { value: new Vector3(1, 1, 1) }, // each of them a metre
  openSky: { value: 1 }, // the blue of the light all around high above everything
  // Written by `Picture`.
  air: { ...CLEAR_AIR }, // the light in the haze, and in alpha the open part of the sky
  mirror: { value: null as Texture | null }, // what a smooth floor mirrors, times how sure that is, which is in alpha
  figures: { value: 0 }, // how strong the light is that only fighters get
  sunShine: { value: new Vector3() }, // what the sun gives something white that faces it
};

/** What eyes that are used to this much light multiply everything by: 1 under the open sky, `PICTURE.eyes` in the dark and never more, so the dark stays dark. */
export const usedTo = (light: number) => PICTURE.eyes ** (1 - MathUtils.smoothstep(Math.log2(Math.max(light, 1e-6)), Math.log2(DIM), Math.log2(BRIGHT)));
const [DIM, BRIGHT] = [0.1, 1];

/** Light in the air. The side is 0 to 5 for what comes from +x -x +y -y +z -z, 6 is their average. The floors of the air lie side by side, the sides one above another. */
export const PROBES = `
  uniform highp sampler2D probes;
  uniform highp usampler2D probeWalls;
  uniform vec3 probesFrom, probesCells;
  vec3 probeSide(vec3 at, float side) {
    vec3 cell = clamp(at - probesFrom, vec3(0.5), probesCells - 0.5);
    float up = cell.y - 0.5, low = min(floor(up), probesCells.y - 2.0);
    vec2 size = probesCells.xz * vec2(probesCells.y, 7.0), place = cell.xz + vec2(low, side) * probesCells.xz;
    return mix(textureLod(probes, place / size, 0.0).rgb, textureLod(probes, (place + vec2(probesCells.x, 0.0)) / size, 0.0).rgb, up - low);
  }
  // The same from one direction, and only from probes that no wall parts from this place: slower.
  vec3 probeLight(vec3 at, vec3 way) {
    vec3 cell = clamp(at - probesFrom, vec3(0.5), probesCells - 0.5) - 0.5, low = min(floor(cell), probesCells - 2.0), part = way * way;
    vec4 sum = vec4(0.0);
    for (int i = 0; i < 8; i++) {
      ivec3 off = ivec3(i & 1, i >> 1 & 1, i >> 2);
      vec3 away = cell - low - vec3(off), far = abs(away);
      ivec3 there = ivec3(low) + off;
      ivec2 place = ivec2(there.y * int(probesCells.x) + there.x, there.z);
      uint walls = texelFetch(probeWalls, place, 0).x;
      if (walls == 0u) continue;
      vec3 sees = vec3(walls >> (away.x < 0.0 ? 5u : 0u) & 31u, walls >> (away.y < 0.0 ? 15u : 10u) & 31u, walls >> (away.z < 0.0 ? 25u : 20u) & 31u) / 25.0;
      vec3 open = clamp((sees - far) * 10.0 + 0.7, 0.0, 1.0) * (1.0 - far);
      float weight = open.x * open.y * open.z + 1e-5;
      sum += vec4(texelFetch(probes, place + ivec2(0, way.x > 0.0 ? 0 : int(probesCells.z)), 0).rgb * part.x
        + texelFetch(probes, place + ivec2(0, (way.y > 0.0 ? 2 : 3) * int(probesCells.z)), 0).rgb * part.y
        + texelFetch(probes, place + ivec2(0, (way.z > 0.0 ? 4 : 5) * int(probesCells.z)), 0).rgb * part.z, 1.0) * weight;
    }
    return sum.rgb / max(sum.a, 1e-6);
  }`;

/** Reads one size of a picture as a smooth curve: its texels would show as squares or diamonds. */
export const SMOOTH = `
    vec3 smoothAt(sampler2D map_, vec2 uv, float level) {
      vec2 size = vec2(textureSize(map_, int(level))), at = uv * size - 0.5, part = fract(at), corner = at - part;
      vec2 a = part * part, b = a * part, w0 = (1.0 - part) * (1.0 - part) * (1.0 - part) / 6.0, w1 = (4.0 - 6.0 * a + 3.0 * b) / 6.0, w3 = b / 6.0, w2 = 1.0 - w0 - w1 - w3;
      vec2 first = w0 + w1, last = w2 + w3, from = (corner - 0.5 + w1 / first) / size, to = (corner + 1.5 + w3 / last) / size;
      return (textureLod(map_, from, level).rgb * first.x + textureLod(map_, vec2(to.x, from.y), level).rgb * last.x) * first.y
        + (textureLod(map_, vec2(from.x, to.y), level).rgb * first.x + textureLod(map_, to, level).rgb * last.x) * last.y;
    }`;

// A figure keeps the reflections of the sky, as strong as the light that comes from there. Stone is too rough to show more than that light.
const LIGHT_AROUND = `
  vec4 seen, aired = airAt(seen);
  vec3 upright = inverseTransformDirection(geometryNormal, viewMatrix), mirrored = inverseTransformDirection(reflect(-geometryViewDir, geometryNormal), viewMatrix);
  #ifdef USE_LIGHTMAP
    irradiance = smoothAt(lightMap, vLightMapUv, 0.0);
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
      uniform float openSky;
      ${PROBES}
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
    .replace('#include <lightmap_pars_fragment>', `#include <lightmap_pars_fragment>\n${SMOOTH}`)
    .replace('#include <lights_fragment_maps>', LIGHT_AROUND)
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
  if ('STAINED' in this.defines!) stain(shader);
  Object.assign(shader.uniforms, this.userData.stains);
};
