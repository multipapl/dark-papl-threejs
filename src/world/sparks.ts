import {
  AdditiveBlending, BufferAttribute, BufferGeometry, DoubleSide,
  DynamicDrawUsage, Mesh, ShaderMaterial, type Scene, type Vector3,
} from 'three';

export type Sparks = {
  burst: (at: Vector3, power?: number) => void;
  update: (dt: number) => void;
};

const MAX_SPARKS = 160; // enough for 5+ overlapping bursts in one pooled buffer
const GRAVITY = -19.5; // matches the world's gravity (-20 m/s^2)
const BASE_COUNT = 22;
const MAX_BURST = 30;
const MIN_BURST = 15;

// Vertex shader stretches each pooled quad backwards along its velocity and faces the camera across the streak axis.
const VERT = /* glsl */ `
  attribute vec3 aVel;
  attribute vec2 aCorner;
  attribute vec3 aColor;
  attribute float aWidth;
  attribute float aTailLen;
  varying vec2 vUv;
  varying vec3 vColor;

  void main() {
    vec3 toCam = cameraPosition - position;
    float velLen = length(aVel);
    vec3 dir = velLen > 0.0001 ? aVel / velLen : vec3(0.0, 1.0, 0.0);
    vec3 side = cross(toCam, dir);
    float sideLen = length(side);
    side = sideLen > 0.0001 ? side / sideLen : vec3(1.0, 0.0, 0.0);

    float taper = mix(0.28, 1.0, aCorner.x);
    vec3 worldPos = position - dir * ((1.0 - aCorner.x) * aTailLen) + side * (aCorner.y * aWidth * taper);

    vUv = vec2(aCorner.x, aCorner.y);
    vColor = aColor;
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`;

// Thin hot core with smooth tail falloff; additive and untonemapped like the beacon sparks.
const FRAG = /* glsl */ `
  varying vec2 vUv;
  varying vec3 vColor;

  void main() {
    float across = 1.0 - abs(vUv.y);
    float core = pow(clamp(across, 0.0, 1.0), 1.25);
    float along = pow(clamp(vUv.x, 0.0, 1.0), 0.9);
    float alpha = core * along;
    if (alpha < 0.02) discard;
    gl_FragColor = vec4(vColor * alpha, alpha);
  }
`;

/** Pooled burst of thin hot steel sparks stretched along their velocity. One draw call, zero allocation in update. */
export function createSparks(scene: Scene): Sparks {
  // Simulation state in parallel typed arrays (compact-in-place via swap with alive - 1).
  const px = new Float32Array(MAX_SPARKS);
  const py = new Float32Array(MAX_SPARKS);
  const pz = new Float32Array(MAX_SPARKS);
  const vx = new Float32Array(MAX_SPARKS);
  const vy = new Float32Array(MAX_SPARKS);
  const vz = new Float32Array(MAX_SPARKS);
  const age = new Float32Array(MAX_SPARKS);
  const life = new Float32Array(MAX_SPARKS);
  const drag = new Float32Array(MAX_SPARKS);
  const heat = new Float32Array(MAX_SPARKS);
  const width = new Float32Array(MAX_SPARKS);
  const streakScale = new Float32Array(MAX_SPARKS);

  // Quad geometry buffers: 4 vertices and 6 indices per spark.
  const vCount = MAX_SPARKS * 4;
  const posArr = new Float32Array(vCount * 3);
  const velArr = new Float32Array(vCount * 3);
  const cornerArr = new Float32Array(vCount * 2);
  const colArr = new Float32Array(vCount * 3);
  const widthArr = new Float32Array(vCount);
  const tailArr = new Float32Array(vCount);
  const indices = new Uint16Array(MAX_SPARKS * 6);

  for (let i = 0; i < MAX_SPARKS; i++) {
    const vb = i * 4;
    // (0,-1) tail bottom, (0,+1) tail top, (1,-1) head bottom, (1,+1) head top
    cornerArr.set([0, -1, 0, 1, 1, -1, 1, 1], vb * 2);
    const ib = i * 6;
    indices[ib + 0] = vb + 0;
    indices[ib + 1] = vb + 2;
    indices[ib + 2] = vb + 1;
    indices[ib + 3] = vb + 1;
    indices[ib + 4] = vb + 2;
    indices[ib + 5] = vb + 3;
  }

  const geometry = new BufferGeometry();
  const posAttr = new BufferAttribute(posArr, 3).setUsage(DynamicDrawUsage);
  const velAttr = new BufferAttribute(velArr, 3).setUsage(DynamicDrawUsage);
  const colAttr = new BufferAttribute(colArr, 3).setUsage(DynamicDrawUsage);
  const widthAttr = new BufferAttribute(widthArr, 1).setUsage(DynamicDrawUsage);
  const tailAttr = new BufferAttribute(tailArr, 1).setUsage(DynamicDrawUsage);

  geometry.setAttribute('position', posAttr);
  geometry.setAttribute('aVel', velAttr);
  geometry.setAttribute('aCorner', new BufferAttribute(cornerArr, 2));
  geometry.setAttribute('aColor', colAttr);
  geometry.setAttribute('aWidth', widthAttr);
  geometry.setAttribute('aTailLen', tailAttr);
  geometry.setIndex(new BufferAttribute(indices, 1));
  geometry.setDrawRange(0, 0);

  const material = new ShaderMaterial({
    vertexShader: VERT,
    fragmentShader: FRAG,
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    toneMapped: false,
    fog: false,
    blending: AdditiveBlending,
  });

  const mesh = new Mesh(geometry, material);
  mesh.frustumCulled = false; // sparks fly around dynamic clash positions
  mesh.renderOrder = 6;
  mesh.visible = false;
  scene.add(mesh);

  let alive = 0;

  function writeSpark(i: number): void {
    const t = age[i] / life[i];
    const cooling = Math.min(1, t * 1.15);
    const fade = Math.pow(Math.max(0, 1 - t), 0.72);
    // White-yellow hot steel at birth cooling to bright orange; overdriven (>1) so thin streaks stay crisp in daylight.
    const gain = fade * (1.85 + 0.85 * heat[i]);
    const r = 1.0 * gain;
    const g = (0.96 - cooling * 0.50 - (1 - heat[i]) * 0.12) * gain;
    const b = (0.78 - cooling * 0.68 - (1 - heat[i]) * 0.16) * gain;

    const x = px[i], y = py[i], z = pz[i];
    const sx = vx[i], sy = vy[i], sz = vz[i];
    const speed = Math.hypot(sx, sy, sz);
    const tailLen = Math.min(0.48, Math.max(0.055, speed * streakScale[i]));
    const w = width[i] * (0.72 + 0.28 * (1 - t));

    const vb = i * 4;
    for (let k = 0; k < 4; k++) {
      const o3 = (vb + k) * 3;
      posArr[o3] = x;
      posArr[o3 + 1] = y;
      posArr[o3 + 2] = z;
      velArr[o3] = sx;
      velArr[o3 + 1] = sy;
      velArr[o3 + 2] = sz;
      colArr[o3] = r;
      colArr[o3 + 1] = g > 0 ? g : 0;
      colArr[o3 + 2] = b > 0 ? b : 0;
      widthArr[vb + k] = w;
      tailArr[vb + k] = tailLen;
    }
  }

  function swapRemove(i: number): void {
    const last = alive - 1;
    if (i !== last) {
      px[i] = px[last]; py[i] = py[last]; pz[i] = pz[last];
      vx[i] = vx[last]; vy[i] = vy[last]; vz[i] = vz[last];
      age[i] = age[last]; life[i] = life[last]; drag[i] = drag[last];
      heat[i] = heat[last]; width[i] = width[last]; streakScale[i] = streakScale[last];
    }
    alive = last;
  }

  function burst(at: Vector3, power = 1): void {
    const p = Math.max(0.4, Math.min(2.2, power));
    const count = Math.min(MAX_BURST, Math.max(MIN_BURST, Math.round(BASE_COUNT * (0.75 + 0.35 * p))));
    const speedScale = 0.78 + 0.28 * p;
    const widthScale = 0.9 + 0.16 * p;

    for (let k = 0; k < count; k++) {
      // Reuse the oldest-style slot at index 0 if the pool is ever completely full.
      if (alive >= MAX_SPARKS) swapRemove(0);
      const i = alive++;

      // Evenly jittered outward directions with slight upward bias so sparks arc before falling.
      const theta = Math.random() * Math.PI * 2;
      const phi = Math.acos(1 - 2 * Math.random());
      const dx = Math.sin(phi) * Math.cos(theta);
      const dy = Math.cos(phi) * 0.85 + 0.42;
      const dz = Math.sin(phi) * Math.sin(theta);
      const spd = (3.4 + Math.random() * 6.8) * speedScale;

      px[i] = at.x + dx * 0.03;
      py[i] = at.y + dy * 0.02;
      pz[i] = at.z + dz * 0.03;
      vx[i] = dx * spd;
      vy[i] = dy * spd;
      vz[i] = dz * spd;
      age[i] = 0;
      life[i] = 0.20 + Math.random() * 0.24; // 0.20-0.44 s
      drag[i] = 1.8 + Math.random() * 1.4;
      heat[i] = 0.4 + Math.random() * 0.6;
      width[i] = (0.013 + Math.random() * 0.007) * widthScale;
      streakScale[i] = 0.030 + Math.random() * 0.018;
      writeSpark(i);
    }

    mesh.visible = alive > 0;
    geometry.setDrawRange(0, alive * 6);
    posAttr.needsUpdate = velAttr.needsUpdate = colAttr.needsUpdate = widthAttr.needsUpdate = tailAttr.needsUpdate = true;
  }

  function update(dt: number): void {
    if (alive === 0 || dt <= 0) return;
    const stepDt = Math.min(dt, 0.05);

    for (let i = alive - 1; i >= 0; i--) {
      age[i] += stepDt;
      if (age[i] >= life[i]) {
        swapRemove(i);
        continue;
      }
      const damp = Math.exp(-drag[i] * stepDt);
      vx[i] *= damp;
      vy[i] = vy[i] * damp + GRAVITY * stepDt;
      vz[i] *= damp;
      px[i] += vx[i] * stepDt;
      py[i] += vy[i] * stepDt;
      pz[i] += vz[i] * stepDt;
      writeSpark(i);
    }

    if (alive === 0) {
      geometry.setDrawRange(0, 0);
      mesh.visible = false;
      return;
    }

    mesh.visible = true;
    geometry.setDrawRange(0, alive * 6);
    posAttr.needsUpdate = velAttr.needsUpdate = colAttr.needsUpdate = widthAttr.needsUpdate = tailAttr.needsUpdate = true;
  }

  return { burst, update };
}
