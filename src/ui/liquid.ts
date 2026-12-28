import { MathUtils } from 'three';
import { element } from './dom.ts';

/** `perPoint` and `height` in em, `grain`: how fine its eddies are. The colours: where it is thick, where it is thin, and its bright folds. */
type Vessel = { perPoint: number; height: number; grain: number; deep: string; thin: string; fold: string };
const VESSELS: Vessel[] = [
  { perPoint: 0.2, height: 0.95, grain: 0.72, deep: '.20, .004, .010', thin: '.78, .035, .022', fold: '1.0, .30, .10' },
  { perPoint: 0.14, height: 0.62, grain: 0.5, deep: '.015, .075, .04', thin: '.17, .40, .20', fold: '.62, .80, .38' },
];
const GAP = 0.45; // em between them
const AIR = 0.35; // em around them, for the glow
const LOST_WAITS = 0.25; // seconds before what was lost runs off

const VERTEX = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0, 0.0, 1.0); }`;

// All lengths are in halves of the height of the vessel, the same along and across, so nothing in it is stretched.
const fragment = ({ grain, deep, thin, fold }: Vessel) => `#version 300 es
precision highp float;
uniform vec2 origin; // the left end, on its middle line, in pixels
uniform float pixels, size, fill, lost, tilt, flow, stir, beat;
out vec4 result;
const int STEPS = 14;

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
  float left = clamp(p.x, 0.0, 1.0), right = clamp((size - p.x) / 3.2, 0.0, 1.0);
  float wide = sqrt(left * (2.0 - left)) * pow(right * (2.0 - right), 0.62); // half of the width here: round on the left, drawn out to a tip on the right
  float inside = clamp((wide - abs(p.y)) * pixels, 0.0, 1.0) * step(0.0, p.x) * step(p.x, size);
  float across = clamp(p.y / max(wide, 0.001), -1.0, 1.0), thick = wide * sqrt(1.0 - across * across);

  // It climbs the glass at its end, leans when it is thrown about, and ripples.
  float end = fill + 0.28 * across * across - 0.14 + tilt * p.y + 0.10 * stir * sin(p.y * 5.0 + flow * 3.0);
  if (fill >= size - 0.01) end = size + 1.0;
  if (fill <= 0.01) end = -1.0;
  float liquid = clamp((end - p.x) * pixels + 0.5, 0.0, 1.0);
  float film = (1.0 - liquid) * smoothstep(lost, lost - 1.2, p.x) * step(fill + 0.02, lost); // what still runs down the glass

  vec3 light = vec3(0.0), clear = vec3(1.0);
  float full = max(liquid, film * 0.4);
  if (inside > 0.0 && full > 0.0) {
    float pace = 2.0 * thick / float(STEPS);
    for (int i = 0; i < STEPS; i++) {
      float z = thick - (float(i) + 0.5) * pace;
      vec3 q = eddies(vec3(p.x - flow * 0.22, p.y, z) * ${grain.toFixed(2)});
      float cloud = noise(q * 1.5) * 0.65 + noise(q * 3.4 + 7.0) * 0.35;
      float heavy = smoothstep(0.34, 0.60, cloud);
      float sheet = pow(1.0 - abs(2.0 * noise(q * 1.15 + 21.0) - 1.0), 9.0) * (1.0 - 0.7 * heavy);
      vec3 colour = mix(vec3(${thin}), vec3(${deep}), heavy);
      vec3 taken = (vec3(1.05) - colour) * mix(0.6, 4.2, heavy) * full; // it lets through its own colour, less where it is heavy
      float under = sqrt(max(wide * wide - z * z, 0.0)) - p.y; // how much of it lies between here and the light above
      vec3 lit = exp(-taken * under * 0.85) * 1.5 + 0.12;
      light += clear * (colour * lit * mix(0.5, 1.5, heavy) + vec3(${fold}) * sheet * lit * 1.1) * pace * full;
      clear *= exp(-taken * pace);
    }
    light += clear * vec3(${thin}) * 0.10 * full; // the little that comes through from behind
    // Bubbles creep up the glass.
    float cell = floor(p.x / 2.6), chance = hash(vec3(cell, 3.0, 9.0));
    float rise = fract(flow * (0.05 + 0.06 * chance) + chance * 7.0);
    vec2 to = p - vec2((cell + 0.25 + 0.5 * fract(chance * 13.0)) * 2.6, mix(-0.8, 0.75, rise));
    float ball = 0.07 + 0.08 * fract(chance * 29.0), far = length(to) / ball;
    light += vec3(${fold}) * liquid * step(0.35, chance) * smoothstep(1.15, 0.8, far) * (smoothstep(0.45, 1.0, far) * 0.35 + smoothstep(0.5, 0.0, length(to / ball - vec2(-0.35, 0.4))) * 0.9) * smoothstep(0.0, 0.1, rise) * smoothstep(1.0, 0.85, rise);
    // Its skin at the end catches the light.
    light += vec3(${fold}) * exp(-abs(p.x - end) * 7.0) * liquid * (0.5 + 0.3 * p.y);
    light = mix(light, light * 0.35 + vec3(${fold}) * 0.09, film);
    light *= 1.0 + beat;
  }

  // The glass: a soft window above, a thin gleam below, both bent a little by what moves behind them.
  float bend = (noise(vec3(p.x * 0.7 - flow * 0.15, p.y, flow * 0.2)) - 0.5) * 0.22 * full;
  float window = smoothstep(0.30, 0.52, across + bend) * smoothstep(0.86, 0.66, across + bend) * smoothstep(0.3, 2.2, p.x) * smoothstep(size - 1.0, size - 5.0, p.x);
  float gleam = smoothstep(-0.70, -0.86, across) * smoothstep(-1.0, -0.90, across);
  vec3 glass = vec3(0.80, 0.90, 1.0) * (window * mix(0.05, 0.16, full) + gleam * mix(0.03, 0.10, full));
  float opaque = mix(0.72, 0.98, full);
  vec3 colour = 1.0 - exp(-(light + glass + vec3(0.004, 0.005, 0.006)) * 1.25);
  colour = pow(colour, vec3(1.0 / 2.2)) * inside;
  // A dark soft edge, so it is read on a bright wall.
  float shade = exp(-max(length(vec2(max(max(-p.x, p.x - size), 0.0), max(abs(p.y) - wide, 0.0))), 0.0) * 5.0) * 0.45;
  float alpha = mix(shade * (1.0 - inside), 1.0, inside * opaque);
  result = vec4(colour * mix(1.0, opaque, inside), alpha);
}`;

/** Health and stamina: two glass vessels with something thick and alive in them. Give the value and the maximum of each in every frame. */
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
      if (!calm) bar.flow += dt * (0.8 + 2.6 * bar.stir); // a blow makes it run faster and never turns it back
      bar.beat = !calm && i === 0 && part > 0 && part < 0.25 ? 0.7 * Math.exp(-((now / 1000) % 1.1) * 3.5) : 0;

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
