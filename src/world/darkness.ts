import { CustomBlending, ShaderMaterial, SrcColorFactor, Vector3, ZeroFactor, type Texture, type WebGLRenderer } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { DARKNESS } from '../config.ts';
import { PLACE, SCREEN } from './shadow-maps.ts';

const FARTHEST = 60; // metres: all beyond, the sky too, goes dark first and comes back last

/** The world goes dark from afar up to one place, `swap` changes what must not be seen changing, and the light comes back from there. */
export class Darkness {
  private time = 0;
  readonly around: Vector3;
  readonly flame: boolean; // a fire stands there: it is still seen when nothing else is
  private swap?: () => void;

  constructor(around: Vector3, flame: boolean, swap: () => void) {
    this.around = around;
    this.flame = flame;
    this.swap = swap;
  }

  /** True when it is over. */
  step(dt: number): boolean {
    this.time += dt;
    if (this.swap && this.time >= DARKNESS.fall) {
      this.swap();
      this.swap = undefined;
    }
    return this.time >= DARKNESS.fall + DARKNESS.hold + DARKNESS.rise;
  }

  /** Metres around the place that are still seen. Every halving takes the same time, or all of it would happen in the last moment. */
  get reach(): number {
    const { fall, hold, rise } = DARKNESS;
    const open = Math.max(1 - this.time / fall, (this.time - fall - hold) / rise, 0);
    return open && FARTHEST * 2 * 2 ** (-7.5 * (1 - open));
  }
}

/** Lays the dark over the finished picture. */
export class DarknessPass {
  readonly quad = new FullScreenQuad(new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    transparent: true,
    blending: CustomBlending, // times what is there
    blendSrc: ZeroFactor,
    blendDst: SrcColorFactor,
    uniforms: { ...SCREEN, screen: { value: null as Texture | null }, around: { value: new Vector3() }, reach: { value: 0 }, flame: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: `
      ${PLACE}
      uniform sampler2D screen;
      uniform vec3 around;
      uniform float reach, flame;
      varying vec2 vUv;
      void main() {
        vec3 way = mat3(toWorld) * placeAt(vUv, textureLod(aheadMap, vUv, 0.0).r), eye = toWorld[3].xyz, to = around - eye;
        float seen = 1.0 - smoothstep(reach * 0.5, reach + 0.001, min(distance(eye + way, around), ${FARTHEST.toFixed(1)}));
        // The flames are not in the picture of distances: they are where the look passes close by the fire.
        float aside = length(way * clamp(dot(to, way) / dot(way, way), 0.0, 1.0) - to);
        seen = max(seen, flame * (1.0 - smoothstep(0.3, 0.8, aside)) * smoothstep(0.55, 0.95, texture2D(screen, vUv).r)); // and not the wall behind them
        gl_FragColor = vec4(pow(vec3(seen), vec3(1.0, 1.5, 2.2)), 1.0); // the last light is red, like that of embers
      }`,
  }));

  /** `screen` is the picture it is laid over. */
  draw(renderer: WebGLRenderer, screen: Texture, { around, reach, flame }: Darkness): void {
    const { uniforms } = this.quad.material as ShaderMaterial;
    uniforms.screen.value = screen;
    uniforms.around.value.copy(around);
    uniforms.reach.value = reach;
    uniforms.flame.value = Number(flame);
    this.quad.render(renderer);
  }
}
