import type { WebGLProgramParametersWithUniforms } from 'three';

export const WOUNDS = 10; // on one body, the oldest gives way

/** For a material of a fighter: blood around the wounds, given in the rest pose, and along a blade, and the warmth of a tonic. See `Body`. */
export function stain(shader: WebGLProgramParametersWithUniforms): void {
  shader.vertexShader = shader.vertexShader
    .replace('#include <common>', '#include <common>\nvarying vec3 vRest;')
    .replace('#include <begin_vertex>', '#include <begin_vertex>\nvRest = position;');
  shader.fragmentShader = shader.fragmentShader
    .replace('#include <common>', `#include <common>
      varying vec3 vRest;
      uniform vec4 wounds[${WOUNDS}]; // where, and how large
      uniform vec3 bladeFrom, bladeTo;
      uniform float bloody;
      uniform float warm; // 0..1, how far the warmth of a tonic has gone
      float grain(vec3 p) {
        vec3 cell = floor(p), part = fract(p);
        part = part * part * (3.0 - 2.0 * part);
        float sum = 0.0;
        for (int i = 0; i < 8; i++) {
          vec3 off = vec3(i & 1, i >> 1 & 1, i >> 2), near = mix(1.0 - part, part, off), q = fract((cell + off) * 0.1031);
          q += dot(q, q.zyx + 31.32);
          sum += near.x * near.y * near.z * fract((q.x + q.y) * q.z);
        }
        return sum;
      }
      float bloodHere() {
        float most = 0.0, there = 0.0;
        for (int i = 0; i < ${WOUNDS}; i++) {
          if (wounds[i].w < 0.001) continue;
          vec3 off = vRest - wounds[i].xyz;
          if (off.y < 0.0) off.y *= 0.5; // it runs down
          most = max(most, 1.5 - length(off) / wounds[i].w);
        }
        if (most > 0.0) there = smoothstep(0.0, 0.22, min(most, 0.86) - 0.15 - grain(vRest * vec3(38.0, 19.0, 38.0)) * 0.6 - grain(vRest * 95.0) * 0.4);
        if (bloody > 0.001) { // smeared along the blade, and never all of it: the metal shows between
          vec3 blade = bladeTo - bladeFrom;
          float far = smoothstep(0.0, 0.8, dot(vRest - bladeFrom, blade) / max(dot(blade, blade), 1e-6));
          there = max(there, smoothstep(0.0, 0.14, sqrt(bloody) * 0.76 * far - 0.02 - grain(vRest * vec3(70.0, 8.0, 70.0)) * 0.55 - grain(vRest * vec3(150.0, 60.0, 150.0)) * 0.45));
        }
        return there;
      }`)
    .replace('#include <color_fragment>', `#include <color_fragment>
      float blood = bloodHere();
      diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.115, 0.0025, 0.002) * (blood > 0.0 ? 0.35 + 0.9 * grain(vRest * 24.0 + 7.0) : 1.0), blood * 0.93);`)
    .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.32, blood);')
    .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
      if (warm > 0.0) { // from the throat outwards to the hands and feet, and out of them
        float wave = length(vRest - vec3(0.0, 1.35, 0.05)) - warm * 2.1;
        totalEmissiveRadiance += vec3(1.0, 0.42, 0.11) * smoothstep(-0.5, -0.05, wave) * smoothstep(0.12, -0.05, wave) * (1.0 - warm * 0.6) * (0.03 + 0.3 * pow(grain(vRest * 11.0), 2.0));
      }`)
    .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\nmetalnessFactor *= 1.0 - blood;');
}
