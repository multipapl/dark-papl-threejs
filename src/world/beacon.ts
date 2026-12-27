import RAPIER from '@dimforge/rapier3d-compat';
import {
  AdditiveBlending, BoxGeometry, BufferAttribute, BufferGeometry, CylinderGeometry, Group, MathUtils,
  Mesh, MeshStandardMaterial, NormalBlending, PointLight, Points, ShaderMaterial, SphereGeometry,
  type Scene, type Texture, type Vector3Tuple,
} from 'three';
import { addGlowSprite, addGroundLayer, getMarkAssets, makeTexture } from './ground-mark.ts';

/** Visual and physical tuning for the campfire beacon (slag-stone ring, charred logs, worn iron grate bars). */
const BEACON = {
  lightColor: 0xff7b22, poolColor: 0xbf4d0c, emberColor: 0xff8b2b, slagColor: 0x908a84, ironColor: 0x454a52,
  colliderRadius: 0.68, colliderHalfHeight: 0.85,
  ringRadius: 0.6, ringCount: 12, ashRadius: 0.64, coalRadius: 0.46, coalHeight: 0.11,
  flameSpread: 0.21, flameTall: 0.94, flameSize: 0.48, flameCount: 20,
  smokeCount: 7, smokeTall: 2.35, sparkCount: 22, sparkHeight: 2.25,
  lightHeight: 0.56, lightIntensity: 10.5, lightDistance: 13.5, lightDecay: 1.9,
  scorchSize: 2.0, poolSize: 3.3, farHaloMinPx: 26, farHaloLift: 0.18,
  flareDecay: 0.78, // ~1.3 s gentle flare on rest
  calmStrength: 0.18, // slightly quieter while the beacon menu is open
};

export type BeaconVisual = {
  update: (dt: number) => void;
  rest: (resting?: boolean) => void;
  setMenuOpen: (open: boolean) => void;
  dispose: () => void;
};

function mulberry(seed: number): () => number {
  let s = seed | 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function makeNoiseTex(base: string, dark: string, light: string, seed: number): Texture | undefined {
  return makeTexture(256, (ctx, s) => {
    ctx.fillStyle = base; ctx.fillRect(0, 0, s, s);
    const rnd = mulberry(seed);
    for (let i = 0; i < 750; i++) {
      ctx.fillStyle = rnd() > 0.45 ? dark : light; ctx.globalAlpha = 0.08 + rnd() * 0.16;
      const r = 2 + rnd() * 12;
      ctx.beginPath(); ctx.ellipse(rnd() * s, rnd() * s, r, r * 0.78, rnd() * Math.PI, 0, Math.PI * 2); ctx.fill();
    }
  });
}

function makeLogTextures(): { map?: Texture; emissive?: Texture } {
  const map = makeTexture(256, (ctx, s) => {
    const g = ctx.createLinearGradient(0, 0, 0, s);
    g.addColorStop(0, '#3a2b1f'); g.addColorStop(0.35, '#1b1511'); g.addColorStop(0.65, '#110c09'); g.addColorStop(1, '#2e2219');
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    const rnd = mulberry(77);
    for (let i = 0; i < 450; i++) {
      ctx.fillStyle = rnd() > 0.35 ? '#0c0908' : '#4a3829'; ctx.globalAlpha = 0.16 + rnd() * 0.22;
      ctx.fillRect(rnd() * s, rnd() * s, 2 + rnd() * 5, 16 + rnd() * 44);
    }
  });
  const emissive = makeTexture(256, (ctx, s) => {
    ctx.fillStyle = '#000'; ctx.fillRect(0, 0, s, s);
    const g = ctx.createRadialGradient(s / 2, s / 2, 4, s / 2, s / 2, s * 0.33);
    g.addColorStop(0, '#ff9422'); g.addColorStop(0.42, '#a82c05'); g.addColorStop(1, '#000');
    ctx.fillStyle = g; ctx.globalAlpha = 0.85; ctx.fillRect(0, 0, s, s);
    const rnd = mulberry(99); ctx.fillStyle = '#000'; ctx.globalAlpha = 0.9;
    for (let i = 0; i < 90; i++) ctx.fillRect(rnd() * s, rnd() * s, 3 + rnd() * 8, 18 + rnd() * 46);
  });
  return { map, emissive };
}

function makeCoalTextures(): { map?: Texture; emissive?: Texture } {
  const map = makeNoiseTex('#1d1a18', '#0d0b0a', '#4a4540', 143);
  const emissive = makeTexture(256, (ctx, s) => {
    const c = s / 2;
    const g = ctx.createRadialGradient(c, c, s * 0.02, c, c, s * 0.45);
    g.addColorStop(0, '#ffb442'); g.addColorStop(0.32, '#e04f0a'); g.addColorStop(0.68, '#541202'); g.addColorStop(1, '#000');
    ctx.fillStyle = g; ctx.fillRect(0, 0, s, s);
    // Irregular angular matte charcoal polygons leave glowing ember cracks between chunks.
    const rnd = mulberry(263); ctx.fillStyle = '#000';
    for (let i = 0; i < 110; i++) {
      const a = rnd() * Math.PI * 2, d = Math.pow(rnd(), 0.72) * s * 0.44;
      const cx = c + Math.cos(a) * d, cy = c + Math.sin(a) * d, r = 7 + rnd() * 14, sides = 5 + Math.floor(rnd() * 3);
      ctx.globalAlpha = 0.76 + rnd() * 0.24; ctx.beginPath();
      for (let k = 0; k <= sides; k++) {
        const ka = (k / sides) * Math.PI * 2 + rnd() * 0.4, kr = r * (0.62 + rnd() * 0.55);
        if (k === 0) ctx.moveTo(cx + Math.cos(ka) * kr, cy + Math.sin(ka) * kr);
        else ctx.lineTo(cx + Math.cos(ka) * kr, cy + Math.sin(ka) * kr);
      }
      ctx.closePath(); ctx.fill();
    }
  });
  return { map, emissive };
}

const NOISE_GLSL = /* glsl */ `
  float hash21(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
  float vnoise(vec2 p) {
    vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
    return mix(mix(hash21(i), hash21(i + vec2(1.0, 0.0)), f.x), mix(hash21(i + vec2(0.0, 1.0)), hash21(i + vec2(1.0, 1.0)), f.x), f.y);
  }
  float fbm(vec2 p) {
    float v = 0.0, a = 0.52; mat2 rot = mat2(0.8, 0.6, -0.6, 0.8);
    for (int i = 0; i < 4; i++) { v += a * vnoise(p); p = rot * p * 2.05 + vec2(1.7, 9.2); a *= 0.48; }
    return v;
  }
`;

function makeFlameMaterial(spread: number, tall: number, additive: boolean): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false, fog: false,
    blending: additive ? AdditiveBlending : NormalBlending,
    uniforms: { uTime: { value: 0 }, uStrength: { value: 1 }, uSpread: { value: spread }, uTall: { value: tall }, uAdd: { value: additive ? 1 : 0 } },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; attribute vec2 aExtra;
      uniform float uTime, uStrength, uSpread, uTall, uAdd;
      varying vec2 vUv; varying float vLife, vSeed, vLean, vTop;
      void main() {
        vUv = uv; vSeed = aSeed.x * 29.7;
        float life = fract(uTime * aExtra.x * (0.92 + 0.28 * uStrength) + aSeed.x); vLife = life;
        float topMix = smoothstep(0.48, 0.92, abs(viewMatrix[2][1])); vTop = topMix;
        float ang = aSeed.y + sin(uTime * 0.37 + aSeed.x * 11.0) * 0.45 + topMix * life * 1.4;
        float rad = aSeed.w * uSpread * mix(1.0 - life * 0.7, 1.35 - life * 0.35, topMix);
        float swayX = (sin(uTime * aExtra.y + aSeed.x * 13.0 + life * 4.2) * 0.1 + 0.03) * life;
        float swayZ = cos(uTime * (aExtra.y * 0.79) + aSeed.x * 7.0 + life * 3.5) * 0.09 * life; vLean = swayX * 2.4;
        vec3 center = vec3(cos(ang) * rad + swayX, pow(life, 0.9) * uTall * (0.78 + 0.42 * fract(aSeed.x * 7.3)) * (0.88 + 0.28 * uStrength) + 0.06, sin(ang) * rad + swayZ);
        float env = mix(0.68, 1.15, smoothstep(0.0, 0.28, life)) * mix(1.0, 0.34, smoothstep(0.32, 1.0, life));
        float sx = aSeed.z * env * (uAdd > 0.5 ? 0.62 : 0.88) * (0.9 + 0.14 * uStrength);
        float sy = aSeed.z * env * mix(uAdd > 0.5 ? 1.12 : 1.5, 0.94, topMix) * (0.9 + 0.26 * uStrength);
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        gl_Position = projectionMatrix * viewMatrix * vec4((modelMatrix * vec4(center, 1.0)).xyz + right * (position.x * sx) + up * (position.y * sy), 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime, uStrength, uAdd; varying vec2 vUv; varying float vLife, vSeed, vLean, vTop;
      ${NOISE_GLSL}
      void main() {
        float y = clamp(vUv.y, 0.0, 1.0);
        float curve = sin(y * 4.5 - uTime * 3.1 + vSeed) * 0.09 * smoothstep(0.1, 0.9, y) + vLean * y * 0.18;
        vec2 nUv = vec2(vUv.x * 2.4, vUv.y * 1.9 - uTime * 1.65 - vLife * 1.4) + vec2(vSeed, vSeed * 0.37);
        float warp = fbm(nUv), fine = fbm(nUv * 2.3 + vec2(warp * 1.35, -uTime * 0.9));
        float dx = abs((vUv.x - 0.5 - curve) * 2.0) / max(mix(0.72, 0.06, pow(max(y, 0.001), 0.72)) * (0.65 + 0.7 * warp), 0.03);
        float tongue = smoothstep(1.08, 0.26, dx + (fine - 0.45) * 0.72) * smoothstep(0.0, 0.16, y) * smoothstep(1.0, 0.22 + warp * 0.28, y);
        float puff = smoothstep(0.95, 0.18, length(vUv - 0.5) * 2.0 + (fine - 0.45) * 0.7);
        float alpha = mix(tongue, puff, vTop) * smoothstep(0.0, 0.12, vLife) * pow(max(1.0 - vLife, 0.0), 1.05);
        if (uAdd > 0.5) {
          alpha *= smoothstep(0.55, 0.0, vLife) * 0.28 * (0.8 + 0.35 * uStrength); if (alpha < 0.005) discard;
          gl_FragColor = vec4(mix(vec3(1.0, 0.55, 0.1), vec3(1.0, 0.88, 0.54), clamp((1.0 - y) * 0.9 + (1.0 - dx) * 0.4, 0.0, 1.0)) * alpha, alpha);
        } else {
          alpha *= 0.76 * (0.9 + 0.18 * uStrength); if (alpha < 0.015) discard;
          float heat = clamp(mix((1.0 - y) * 0.78 + (1.0 - dx) * 0.46, 0.75 - length(vUv - 0.5), vTop) + (1.0 - vLife) * 0.36 + (fine - 0.5) * 0.42 - 0.28, 0.0, 1.0);
          vec3 col = mix(vec3(0.24, 0.03, 0.01), vec3(0.84, 0.13, 0.015), smoothstep(0.0, 0.26, heat));
          col = mix(col, vec3(1.0, 0.41, 0.045), smoothstep(0.22, 0.62, heat));
          gl_FragColor = vec4(mix(col, vec3(1.0, 0.76, 0.28), smoothstep(0.62, 1.0, heat)), alpha);
        }
      }
    `,
  });
}

function makeSmokeMaterial(tall: number): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true, depthWrite: false, fog: false, blending: NormalBlending,
    uniforms: { uTime: { value: 0 }, uStrength: { value: 1 }, uTall: { value: tall } },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; uniform float uTime, uTall; varying vec2 vUv; varying float vLife, vSeed;
      void main() {
        vUv = uv; vSeed = aSeed.x * 23.7; float life = fract(uTime * aSeed.y + aSeed.x); vLife = life;
        vec3 center = vec3(sin(uTime * 0.48 + aSeed.x * 13.0 + life * 3.0) * 0.28 * life + 0.22 * life + cos(aSeed.z) * 0.08, 0.48 + pow(life, 0.9) * uTall, cos(uTime * 0.39 + aSeed.x * 7.0 + life * 2.4) * 0.22 * life + sin(aSeed.z) * 0.08);
        float size = aSeed.w * mix(0.55, 2.35, life);
        vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]), up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
        gl_Position = projectionMatrix * viewMatrix * vec4((modelMatrix * vec4(center, 1.0)).xyz + right * (position.x * size) + up * (position.y * size), 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime, uStrength; varying vec2 vUv; varying float vLife, vSeed;
      ${NOISE_GLSL}
      void main() {
        float n = fbm(vUv * 2.6 + vec2(vSeed, -uTime * 0.34));
        float alpha = smoothstep(0.96, 0.2, length(vUv - 0.5) * 2.0 + (n - 0.46) * 0.68) * smoothstep(0.0, 0.2, vLife) * pow(max(1.0 - vLife, 0.0), 1.5) * 0.28 * (0.9 + 0.25 * uStrength);
        if (alpha < 0.005) discard;
        gl_FragColor = vec4(mix(vec3(0.36, 0.16, 0.07), vec3(0.14, 0.18, 0.23), smoothstep(0.06, 0.55, vLife)), alpha);
      }
    `,
  });
}

function makeQuadGeo(count: number, seed: number, baseSize: number, extra: boolean): BufferGeometry {
  const rnd = mulberry(seed);
  const qp = [-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], qu = [0, 0, 1, 0, 1, 1, 0, 1];
  const pos = new Float32Array(count * 12), uv = new Float32Array(count * 8), aSeed = new Float32Array(count * 16);
  const aExtra = extra ? new Float32Array(count * 8) : undefined, idx = new Uint16Array(count * 6);
  for (let i = 0; i < count; i++) {
    const p = i / count + rnd() * (0.6 / count);
    const s = extra ? [p, rnd() * Math.PI * 2, baseSize * (0.72 + rnd() * 0.56), 0.04 + rnd() * 0.88] : [p, 0.14 + rnd() * 0.08, rnd() * Math.PI * 2, baseSize * (0.85 + rnd() * 0.45)];
    for (let v = 0; v < 4; v++) {
      const o = i * 4 + v;
      pos.set(qp.slice(v * 3, v * 3 + 3), o * 3); uv.set(qu.slice(v * 2, v * 2 + 2), o * 2);
      aSeed.set(s, o * 4); aExtra?.set([0.58 + rnd() * 0.44, 1.8 + rnd() * 2.4], o * 2);
    }
    const b = i * 4; idx.set([b, b + 1, b + 2, b, b + 2, b + 3], i * 6);
  }
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(pos, 3)); geo.setAttribute('uv', new BufferAttribute(uv, 2));
  geo.setAttribute('aSeed', new BufferAttribute(aSeed, 4)); if (aExtra) geo.setAttribute('aExtra', new BufferAttribute(aExtra, 2));
  geo.setIndex(new BufferAttribute(idx, 1));
  return geo;
}

function makeSparkPoints(): { points: Points; mat: ShaderMaterial } {
  const rnd = mulberry(901), attr = new Float32Array(BEACON.sparkCount * 4);
  for (let i = 0; i < BEACON.sparkCount; i++) attr.set([rnd(), rnd() * Math.PI * 2, 0.22 + rnd() * 0.28, 0.07 + rnd() * 0.28], i * 4);
  const geo = new BufferGeometry();
  geo.setAttribute('position', new BufferAttribute(new Float32Array(BEACON.sparkCount * 3), 3));
  geo.setAttribute('aSeed', new BufferAttribute(attr, 4));
  const mat = new ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false, fog: false, blending: AdditiveBlending,
    uniforms: { uTime: { value: 0 }, uStrength: { value: 1 }, uHeight: { value: BEACON.sparkHeight } },
    vertexShader: /* glsl */ `
      attribute vec4 aSeed; uniform float uTime, uStrength, uHeight; varying float vLife;
      void main() {
        float life = fract(uTime * aSeed.z * (0.85 + 0.45 * uStrength) + aSeed.x); vLife = life;
        float a = aSeed.y + uTime * (0.65 + aSeed.x * 0.55) + life * 2.6;
        float r = aSeed.w * (0.65 + life * 1.65) + sin(uTime * 2.1 + aSeed.x * 19.0) * 0.08;
        vec4 mv = modelViewMatrix * vec4(cos(a) * r, 0.14 + pow(life, 0.85) * uHeight * (0.85 + 0.4 * uStrength), sin(a) * r, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = clamp((13.0 + aSeed.x * 11.0) * (1.0 - life * 0.45) / max(-mv.z, 0.4), 1.5, 7.5);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uStrength; varying float vLife;
      void main() {
        float a = smoothstep(1.0, 0.1, length(gl_PointCoord - 0.5) * 2.0) * sin(vLife * 3.14159) * (0.85 + 0.35 * uStrength);
        if (a < 0.01) discard;
        gl_FragColor = vec4(mix(vec3(1.0, 0.38, 0.05), vec3(1.0, 0.86, 0.46), smoothstep(0.55, 0.0, vLife)) * a, a);
      }
    `,
  });
  const points = new Points(geo, mat); points.frustumCulled = false;
  return { points, mat };
}

function makeStoneGeo(r: number, heightMul: number, seed: number): BufferGeometry {
  const geo = new SphereGeometry(r, 12, 8), pos = geo.attributes.position as BufferAttribute, rnd = mulberry(seed);
  const ph = rnd() * 10, sx = 0.9 + rnd() * 0.28, sz = 0.9 + rnd() * 0.28;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const n = 0.88 + 0.14 * Math.sin(x * 18 + ph) * Math.cos(z * 16 + ph * 0.7) + 0.06 * Math.sin((x + y + z) * 22 + ph);
    pos.setXYZ(i, x * n * sx, Math.max(-r * 0.28, y) * n * heightMul, z * n * sz);
  }
  geo.computeVertexNormals();
  return geo;
}

function makeCoalBedGeo(): BufferGeometry {
  const geo = new CylinderGeometry(BEACON.coalRadius, BEACON.coalRadius * 1.06, BEACON.coalHeight, 24, 1);
  const pos = geo.attributes.position as BufferAttribute, uv = geo.attributes.uv as BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i), d = Math.min(1, Math.hypot(x, z) / BEACON.coalRadius);
    pos.setY(i, y > 0 ? Math.max(0, 1 - d * d) * BEACON.coalHeight * 1.15 + 0.016 * Math.sin(x * 16) * Math.cos(z * 14) + 0.02 : -0.02);
    uv.setXY(i, 0.5 + x / (BEACON.coalRadius * 2.1), 0.5 + z / (BEACON.coalRadius * 2.1));
  }
  geo.computeVertexNormals();
  return geo;
}

let shared: { slag: MeshStandardMaterial; iron: MeshStandardMaterial; ash: MeshStandardMaterial; log: MeshStandardMaterial; coal: MeshStandardMaterial } | undefined;
function getMaterials() {
  if (shared) return shared;
  const stoneTex = makeNoiseTex('#42484f', '#22262b', '#5d6266', 11), ashTex = makeNoiseTex('#2d2a28', '#151312', '#4d4843', 53);
  const log = makeLogTextures(), coal = makeCoalTextures();
  return (shared = {
    slag: new MeshStandardMaterial({ color: BEACON.slagColor, map: ashTex ?? null, bumpMap: ashTex ?? null, bumpScale: 0.032, metalness: 0.16, roughness: 0.88 }),
    iron: new MeshStandardMaterial({ color: BEACON.ironColor, map: stoneTex ?? null, metalness: 0.72, roughness: 0.56 }),
    ash: new MeshStandardMaterial({ color: 0xffffff, map: ashTex ?? null, roughness: 0.98 }),
    log: new MeshStandardMaterial({ color: 0xffffff, map: log.map ?? null, bumpMap: log.map ?? null, bumpScale: 0.03, emissive: 0xffffff, emissiveMap: log.emissive ?? null, emissiveIntensity: 1.3, roughness: 0.95 }),
    coal: new MeshStandardMaterial({ color: 0x1a1715, map: coal.map ?? null, bumpMap: ashTex ?? null, bumpScale: 0.04, emissive: 0xffffff, emissiveMap: coal.emissive ?? null, emissiveIntensity: 2.3, roughness: 0.98 }),
  });
}

/** A campfire beacon in a sunken ring of dark slag stones with charred radial logs and two worn iron grate bars. */
export function createBeacon(scene: Scene, physics: RAPIER.World, [x, y, z]: Vector3Tuple): BeaconVisual {
  const assets = getMarkAssets(), mats = getMaterials(), group = new Group();
  group.position.set(x, y, z); scene.add(group);
  physics.createCollider(RAPIER.ColliderDesc.cylinder(BEACON.colliderHalfHeight, BEACON.colliderRadius).setTranslation(x, y + BEACON.colliderHalfHeight, z));

  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => (disposables.push(item), item);
  const scorch = addGroundLayer(group, assets.shadowTex, BEACON.scorchSize, 0xffffff, 0.62, false, 0.011);
  const pool = addGroundLayer(group, assets.glowTex, BEACON.poolSize, BEACON.poolColor, 0.16, true, 0.015);
  track(scorch.mat); track(pool.mat);

  const ash = new Mesh(track(new CylinderGeometry(BEACON.ashRadius, BEACON.ashRadius * 1.12, 0.032, 24)), mats.ash);
  ash.position.y = 0.016; ash.receiveShadow = true; group.add(ash);
  const coalMat = track(mats.coal.clone());
  const bed = new Mesh(track(makeCoalBedGeo()), coalMat);
  bed.position.y = 0.025; bed.receiveShadow = true; group.add(bed);

  const rnd = mulberry(221);
  for (let i = 0; i < BEACON.ringCount; i++) {
    const a = (i / BEACON.ringCount) * Math.PI * 2 + (rnd() - 0.5) * 0.2, sr = 0.15 + rnd() * 0.07;
    const rock = new Mesh(track(makeStoneGeo(sr, 0.72 + rnd() * 0.14, 221 + i * 13)), mats.slag);
    rock.position.set(Math.cos(a) * (BEACON.ringRadius + (rnd() - 0.5) * 0.07), sr * 0.18, Math.sin(a) * (BEACON.ringRadius + (rnd() - 0.5) * 0.07));
    rock.rotation.set((rnd() - 0.5) * 0.18, rnd() * Math.PI * 2, (rnd() - 0.5) * 0.18); rock.castShadow = rock.receiveShadow = true; group.add(rock);
  }
  for (let i = 0; i < 14; i++) {
    const a = rnd() * Math.PI * 2, d = Math.pow(rnd(), 0.7) * BEACON.coalRadius * 0.78, s = 0.038 + rnd() * 0.032;
    const chunk = new Mesh(track(makeStoneGeo(s, 0.58, 340 + i * 7)), i % 3 === 0 ? coalMat : mats.ash);
    chunk.position.set(Math.cos(a) * d, 0.045 + (1 - d / BEACON.coalRadius) * BEACON.coalHeight * 0.65, Math.sin(a) * d); group.add(chunk);
  }
  const logMat = track(mats.log.clone()), logGeo = track(new CylinderGeometry(0.048, 0.06, 0.58, 9).rotateZ(Math.PI / 2));
  for (let i = 0; i < 5; i++) {
    const a = (i / 5) * Math.PI * 2 + 0.25, log = new Mesh(logGeo, logMat);
    log.position.set(Math.cos(a) * 0.26, 0.12, Math.sin(a) * 0.26); log.rotation.set(0, -a, 0.24); log.castShadow = log.receiveShadow = true; group.add(log);
  }
  const barGeo = track(new BoxGeometry(0.028, 0.022, 0.62));
  for (const offset of [-0.1, 0.04]) {
    const bar = new Mesh(barGeo, mats.iron); bar.position.set(0.32 + offset, 0.18, 0.08); bar.rotation.set(0.04, 0.42, -0.05); bar.castShadow = true; group.add(bar);
  }

  const bodyMat = track(makeFlameMaterial(BEACON.flameSpread, BEACON.flameTall, false));
  const coreMat = track(makeFlameMaterial(BEACON.flameSpread * 0.65, BEACON.flameTall * 0.76, true));
  const smokeMat = track(makeSmokeMaterial(BEACON.smokeTall));
  const bodyFlames = new Mesh(track(makeQuadGeo(BEACON.flameCount, 701, BEACON.flameSize, true)), bodyMat);
  const coreFlames = new Mesh(track(makeQuadGeo(Math.ceil(BEACON.flameCount * 0.55), 733, BEACON.flameSize * 0.88, true)), coreMat);
  const smoke = new Mesh(track(makeQuadGeo(BEACON.smokeCount, 801, 0.6, false)), smokeMat);
  bodyFlames.frustumCulled = coreFlames.frustumCulled = smoke.frustumCulled = false;
  smoke.renderOrder = 1; bodyFlames.renderOrder = 2; coreFlames.renderOrder = 3;
  const sparks = makeSparkPoints(); track(sparks.points.geometry); track(sparks.mat);
  const farHalo = addGlowSprite(assets.glowTex, BEACON.emberColor, 1.65, 1.35, 0.14, BEACON.farHaloMinPx, BEACON.farHaloLift);
  farHalo.position.y = BEACON.lightHeight * 0.88; track(farHalo.material);
  const light = new PointLight(BEACON.lightColor, BEACON.lightIntensity, BEACON.lightDistance, BEACON.lightDecay);
  light.position.set(0, BEACON.lightHeight, 0);
  group.add(smoke, bodyFlames, coreFlames, sparks.points, farHalo, light);

  let time = 0, flare = 0, calm = 0, menuOpen = false;
  const apply = () => {
    const breath = 0.5 + 0.3 * Math.sin(time * 1.15) + 0.14 * Math.sin(time * 2.4 + 1.4) + 0.06 * Math.sin(time * 4.1 + 0.6);
    const pulse = 0.9 + 0.18 * breath + flare * 0.7, restCalm = 1 - calm * BEACON.calmStrength;
    light.intensity = BEACON.lightIntensity * pulse * restCalm;
    coalMat.emissiveIntensity = (2.6 + 0.65 * breath + flare * 2.2) * restCalm;
    logMat.emissiveIntensity = (1.2 + 0.35 * breath + flare * 1.15) * restCalm;
    pool.mat.opacity = (0.14 + 0.05 * breath + flare * 0.18) * restCalm;
    bodyMat.uniforms.uTime.value = coreMat.uniforms.uTime.value = smokeMat.uniforms.uTime.value = sparks.mat.uniforms.uTime.value = time;
    bodyMat.uniforms.uStrength.value = (0.9 + 0.2 * breath + flare * 0.68) * restCalm;
    coreMat.uniforms.uStrength.value = (0.9 + 0.22 * breath + flare * 0.78) * restCalm;
    smokeMat.uniforms.uStrength.value = (0.95 + flare * 0.45) * restCalm;
    sparks.mat.uniforms.uStrength.value = (0.9 + flare * 0.95) * (1 - calm * 0.25);
    farHalo.material.opacity = (0.18 + 0.05 * breath + flare * 0.18) * restCalm;
  };
  apply();

  return {
    update(dt) { time += dt; flare = Math.max(0, flare - dt * BEACON.flareDecay); calm = MathUtils.damp(calm, menuOpen ? 1 : 0, 4, dt); apply(); },
    rest(resting = true) { flare = 1; menuOpen = resting; apply(); },
    setMenuOpen(open) { menuOpen = open; },
    dispose() { scene.remove(group); for (const item of disposables) item.dispose(); },
  };
}
