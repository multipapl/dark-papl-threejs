import { MeshStandardMaterial, RepeatWrapping, TextureLoader, type Texture } from 'three';
import { shelter } from './sky-cover.ts';

let picture: Texture | undefined;

function getPicture(): Texture | undefined {
  if (picture || typeof document === 'undefined') return picture;
  picture = new TextureLoader().load(`${import.meta.env.BASE_URL}assets/environment/stone.png`);
  picture.wrapS = picture.wrapT = RepeatWrapping;
  picture.anisotropy = 4;
  return picture;
}

/**
 * Bare stone for a level without textures: one scan (assets-src/environment/stone) laid over the world in several sizes, turned
 * so that they never repeat together. It changes the colour, the gloss and the slope around those of the material. A faint
 * line every metre, so sizes can be judged.
 * shortcut: laid along the nearest axis, so a slanted rock shows a seam where the axis changes. Blend three when there is one.
 */
export function addStone(material: MeshStandardMaterial): void {
  material.onBeforeCompile = (shader) => {
    shelter(shader);
    shader.uniforms.stone = { value: getPicture() };
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
        uniform sampler2D stone;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
        vec3 side = abs(normalize(cross(dFdx(vCovered), dFdy(vCovered))));
        int axis = side.y > 0.6 ? 1 : side.x > side.z ? 0 : 2;
        vec2 at = axis == 1 ? vCovered.xz : axis == 0 ? vCovered.zy : vCovered.xy;
        const mat2 turn = mat2(0.8, 0.6, -0.6, 0.8);
        float clear = 1.0 - smoothstep(40.0, 120.0, vViewPosition.z); // from afar the clouds would show how they repeat
        float cloud = (texture2D(stone, turn * at / 14.3).a - 0.5) * clear;
        vec4 near = texture2D(stone, at / 3.1) - 0.5;
        vec3 fine = texture2D(stone, at * turn / 0.83).rgb - 0.5;
        diffuseColor.rgb *= 1.0 + (axis == 1 ? 0.5 : 0.28) * cloud + 0.2 * near.a + 0.35 * near.b + 0.25 * fine.b;
        vec2 width = fwidth(at);
        vec2 line = smoothstep(width * 1.5, vec2(0.0), abs(fract(at - 0.5) - 0.5)) * clamp(0.25 / width - 1.0, 0.0, 1.0);
        diffuseColor.rgb *= 1.0 - 0.07 * max(line.x, line.y);`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `#include <roughnessmap_fragment>
        // Only floors are worn smooth in places, on a wall the glint of a lamp would lie in blotches.
        roughnessFactor -= (clamp(0.9 * cloud, -0.18, 0.18) + 0.24 * near.a + 0.14 * near.b + 0.08 * fine.b) * (axis == 1 ? 1.0 : 0.3);
        roughnessFactor = clamp(roughnessFactor, axis == 1 ? 0.46 : 0.55, 1.0);`,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        vec2 slope = near.rg * 0.12 + turn * fine.rg * 0.12;
        vec3 lean = axis == 1 ? vec3(slope.x, 0.0, slope.y) : axis == 0 ? vec3(0.0, slope.y, slope.x) : vec3(slope, 0.0);
        normal = normalize(normal + (viewMatrix * vec4(lean, 0.0)).xyz);`,
      );
  };
}
