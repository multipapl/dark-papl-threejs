import { BufferAttribute, BufferGeometry, CatmullRomCurve3, DoubleSide, DynamicDrawUsage, MathUtils, Mesh, ShaderMaterial, Vector3 } from 'three';
import { EFFECTS } from '../config.ts';
import { LIGHT_IN_AIR, LIT } from './dust.ts';

const LASTS = 0.085; // seconds: what the eye keeps of a fast blade, and no ribbon behind it
const JOINTS = 28;
const INNER = 0.35; // of the way from the hand to the tip, where it begins
const [SLOW, FAST] = [4, 13]; // m/s of the tip: nothing yet, all of it

const VERTEX = /* glsl */ `
  attribute vec3 kind; // how far to the tip, how old, how strong, all 0..1
  varying vec3 vKind, vLight;
  ${LIGHT_IN_AIR}
  void main() {
    vKind = kind;
    vLight = lightInAir(position);
    gl_Position = projectionMatrix * viewMatrix * vec4(position, 1.0);
  }`;

const FRAGMENT = /* glsl */ `
  uniform float amount;
  varying vec3 vKind, vLight;
  void main() {
    float across = smoothstep(0.0, 0.75, vKind.x) * (1.0 - smoothstep(0.93, 1.0, vKind.x));
    gl_FragColor = vec4(vec3(1.0, 1.04, 1.08) * vLight, across * pow(1.0 - vKind.y, 1.6) * vKind.z * amount);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }`;

const amount = { value: 0 };
const material = new ShaderMaterial({ uniforms: { ...LIT, amount }, vertexShader: VERTEX, fragmentShader: FRAGMENT, transparent: true, depthWrite: false, side: DoubleSide });

/** The smear of a blade in the air: the metal itself, lit as it is, over the last moment of its way. */
export class Trail {
  readonly mesh: Mesh;
  private samples: { inner: Vector3; tip: Vector3; age: number; strong: number }[] = []; // the newest first
  private position = new BufferAttribute(new Float32Array(JOINTS * 6), 3).setUsage(DynamicDrawUsage);
  private kind = new BufferAttribute(new Float32Array(JOINTS * 6), 3).setUsage(DynamicDrawUsage);

  constructor() {
    const geometry = new BufferGeometry().setAttribute('position', this.position).setAttribute('kind', this.kind);
    geometry.setIndex(Array.from({ length: JOINTS - 1 }, (_, i) => [0, 1, 2, 2, 1, 3].map((corner) => i * 2 + corner)).flat());
    this.mesh = new Mesh(geometry, material);
    this.mesh.frustumCulled = false; // its places are in the world, whatever it hangs on
    this.mesh.renderOrder = 3;
    this.mesh.visible = false;
  }

  /** `blade`: from the hand to the tip in the world, only while it swings. */
  update(dt: number, blade?: [Vector3, Vector3]): void {
    const { samples } = this;
    for (const sample of samples) sample.age += dt;
    // One older than the rest is kept, the curve ends between the two.
    while (samples.length > 1 && samples.at(-2)!.age > LASTS) samples.pop();
    if (samples.length === 1 && samples[0].age > LASTS) samples.pop();
    if (blade && dt > 0) {
      const [hand, tip] = blade;
      const speed = samples.length ? samples[0].tip.distanceTo(tip) / dt : 0;
      samples.unshift({ inner: hand.clone().lerp(tip, INNER), tip: tip.clone(), age: 0, strong: MathUtils.smoothstep(speed, SLOW, FAST) });
    }
    amount.value = 0.3 * EFFECTS.trail;
    this.mesh.visible = samples.length > 1 && amount.value > 0;
    if (!this.mesh.visible) return;

    const [inner, outer] = [new CatmullRomCurve3(samples.map((sample) => sample.inner)), new CatmullRomCurve3(samples.map((sample) => sample.tip))];
    for (let i = 0; i < JOINTS; i++) {
      const t = i / (JOINTS - 1);
      const at = t * (samples.length - 1);
      const [a, b] = [samples[Math.floor(at)], samples[Math.ceil(at)]];
      const age = Math.min(MathUtils.lerp(a.age, b.age, at % 1) / LASTS, 1);
      const strong = MathUtils.lerp(a.strong, b.strong, at % 1);
      [inner, outer].forEach((curve, side) => {
        this.position.setXYZ(i * 2 + side, ...curve.getPoint(t).toArray());
        this.kind.setXYZ(i * 2 + side, side, age, strong);
      });
    }
    this.position.needsUpdate = this.kind.needsUpdate = true;
  }
}
