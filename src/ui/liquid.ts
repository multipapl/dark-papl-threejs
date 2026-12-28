import { MathUtils } from 'three';
import { element } from './dom.ts';

/** `perPoint` and `height` in em, `grain`: how fine its eddies are. The colours: the thick pigment, the thin one, its light threads, what was just lost. */
type Vessel = { perPoint: number; height: number; grain: number; deep: string; thin: string; thread: string; gone: string };
const VESSELS: Vessel[] = [
  { perPoint: 0.2, height: 0.62, grain: 0.36, deep: '.27, .065, .06', thin: '.53, .145, .12', thread: '.62, .22, .17', gone: '.40, .27, .19' },
  { perPoint: 0.14, height: 0.34, grain: 0.2, deep: '.29, .33, .27', thin: '.43, .48, .385', thread: '.50, .55, .44', gone: '.25, .26, .21' },
];
const GAP = 0.32; // em between them
const AIR = 0.35; // em around them, for the glow
const LOST_WAITS = 0.25; // seconds before what was lost runs off

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`;

// Flat on purpose: pigment in water seen from above, no light, no glass, no volume. All lengths are in halves of the height of the bar, the same along and across, so nothing in it is stretched.
const fragment = ({ grain, deep, thin, thread, gone }: Vessel) => `#version 300 es
precision highp float;
uniform vec2 origin; // the left end, on its middle line, in pixels
uniform float pixels, size, fill, lost, tilt, flow, stir, beat;
out vec4 result;

float hash(vec3 p) { p = fract(p * vec3(.1031, .1030, .0973)); p += dot(p, p.yxz + 33.33); return fract((p.x + p.y) * p.z); }
float noise(vec3 p) {
  vec3 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}

// Eddies of four sizes, each carried by the larger ones: this is what folds the liquid into itself.
vec3 eddies(vec3 q) {
  float k = 0.9;
  for (int i = 0; i < 4; i++) {
    q += 0.66 / k * sin(q.yzx * k + vec3(0.31, -0.23, 0.27) * flow * k + float(i) * 1.7);
    q = vec3(q.x * 0.8 - q.z * 0.6, q.y, q.x * 0.6 + q.z * 0.8);
    k *= 1.75;
  }
  return q;
}

void main() {
  vec2 p = (gl_FragCoord.xy - origin) / pixels;
  vec2 outside = max(vec2(max(-p.x, p.x - size), abs(p.y) - 1.0), 0.0);
  float inside = clamp((1.0 - abs(p.y)) * pixels + 0.5, 0.0, 1.0) * clamp(p.x * pixels + 0.5, 0.0, 1.0) * clamp((size - p.x) * pixels + 0.5, 0.0, 1.0);

  // Its end leans when it is thrown about, and ripples.
  float end = fill + tilt * p.y + 0.12 * stir * sin(p.y * 4.0 + flow * 3.0);
  if (fill >= size - 0.01) end = size + 2.0;
  if (fill <= 0.01) end = -2.0;
  float liquid = clamp((end - p.x) * pixels + 0.5, 0.0, 1.0);
  float left = clamp((lost - p.x) * pixels + 0.5, 0.0, 1.0) * step(fill + 0.02, lost);

  vec3 q = eddies(vec3(p.x - flow * 0.22, p.y, flow * 0.12) * ${grain.toFixed(2)});
  float cloud = noise(q * 1.3) * 0.62 + noise(q * 2.9 + 7.0) * 0.38;
  vec3 ink = mix(vec3(${deep}), vec3(${thin}), smoothstep(0.22, 0.70, cloud));
  // Where two streams meet the pigment gathers into threads, dark ones and a few light ones.
  ink = mix(ink, vec3(${deep}) * 0.85, 0.6 * pow(1.0 - abs(2.0 * noise(q * 1.2 + 21.0) - 1.0), 5.0));
  ink = mix(ink, vec3(${thread}), 0.6 * pow(1.0 - abs(2.0 * noise(q * 0.95 + 43.0) - 1.0), 4.0));
  ink *= 1.0 + beat;

  vec3 colour = mix(mix(vec3(0.04, 0.045, 0.05), vec3(${gone}), left), ink, liquid);
  float opaque = mix(mix(0.62, 0.9, left), 1.0, liquid);
  float shade = exp(-length(outside) * pixels / 3.0) * 0.35; // a dark soft edge, so it is read on a bright wall
  result = vec4(colour * opaque * inside, mix(shade, opaque, inside));
}`;

/** Health and stamina: two flat strips of pigment that slowly folds into itself. Give the value and the maximum of each in every frame. */
export function createLiquid(parent: HTMLElement): (...values: [value: number, max: number][]) => void {
  const canvas = element(parent, { tag: 'canvas' }) as HTMLCanvasElement;
  const gl = canvas.getContext('webgl2', { antialias: false, depth: false, powerPreference: 'high-performance' });
  if (!gl) return () => {}; // the game itself does not run without it either
  const compile = (type: number, source: string) => {
    const shader = gl.createShader(type)!;
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(shader));
    return shader;
  };
  const bars = VESSELS.map((vessel) => {
    const program = gl.createProgram();
    gl.attachShader(program, compile(gl.VERTEX_SHADER, VERTEX));
    gl.attachShader(program, compile(gl.FRAGMENT_SHADER, fragment(vessel)));
    gl.linkProgram(program);
    const at = (name: string) => gl.getUniformLocation(program, name);
    const places = Object.fromEntries(['pixels', 'size', 'fill', 'lost', 'tilt', 'flow', 'stir', 'beat'].map((name) => [name, at(name)]));
    return { ...vessel, program, origin: at('origin'), places, part: 1, lost: 1, waited: 0, tilt: 0, swing: 0, stir: 0, flow: Math.random() * 50, beat: 0 };
  });
  gl.bindVertexArray(gl.createVertexArray());
  gl.enable(gl.SCISSOR_TEST);
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let before = performance.now();

  return (...values) => {
    const now = performance.now();
    const dt = Math.min((now - before) / 1000, 0.05);
    before = now;
    const em = parseFloat(getComputedStyle(parent).fontSize) * devicePixelRatio;
    const width = Math.ceil((Math.max(...bars.map(({ perPoint }, i) => perPoint * values[i][1])) + 2 * AIR) * em);
    const height = Math.ceil((bars.reduce((sum, bar) => sum + bar.height, GAP) + 2 * AIR) * em);
    if (canvas.width !== width || canvas.height !== height) {
      Object.assign(canvas, { width, height });
      Object.assign(canvas.style, { width: `${width / devicePixelRatio}px`, height: `${height / devicePixelRatio}px` });
    }
    let top = height - AIR * em; // from the bottom, as WebGL counts
    bars.forEach((bar, i) => {
      const [value, max] = values[i];
      const part = MathUtils.clamp(value / max, 0, 1);
      const change = part - bar.part;
      bar.part = part;
      if (change < 0) bar.waited = 0;
      else bar.waited += dt;
      if (bar.waited > LOST_WAITS) bar.lost = MathUtils.damp(bar.lost, part, 6, dt);
      bar.lost = Math.max(bar.lost, part);
      // A blow throws it about, and it calms down by itself.
      bar.stir = Math.min(MathUtils.damp(bar.stir, 0, 1.6, dt) + Math.abs(change) * 2.5, 1);
      bar.swing += (-bar.tilt * 130 - bar.swing * 5) * dt + change * 34;
      bar.tilt = MathUtils.clamp(bar.tilt + bar.swing * dt, -1.1, 1.1);
      if (!calm) bar.flow += dt * (0.3 + 2.8 * bar.stir); // a blow makes it run faster and never turns it back
      bar.beat = !calm && i === 0 && part > 0 && part < 0.25 ? 0.45 * Math.exp(-((now / 1000) % 1.1) * 3.5) : 0;

      const half = (bar.height * em) / 2;
      const size = (bar.perPoint * max * em) / half;
      const low = Math.round(top - 2 * half - (GAP / 2) * em);
      gl.viewport(0, 0, width, height);
      gl.scissor(0, i === bars.length - 1 ? 0 : low, width, Math.round(top + AIR * em) - low);
      gl.useProgram(bar.program);
      gl.uniform2f(bar.origin, AIR * em, top - half);
      const numbers: Record<string, number> = { pixels: half, size, fill: part * size, lost: bar.lost * size, tilt: bar.tilt, flow: bar.flow, stir: bar.stir, beat: bar.beat };
      for (const [name, number] of Object.entries(numbers)) gl.uniform1f(bar.places[name], number);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
      top -= 2 * half + GAP * em;
    });
  };
}
