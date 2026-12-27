import RAPIER from '@dimforge/rapier3d-compat';
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, CylinderGeometry, DoubleSide, Group, LinearFilter,
  MathUtils, Mesh, MeshStandardMaterial, PlaneGeometry, PointLight, Points, ShaderMaterial,
  SRGBColorSpace, TextureLoader, Vector3, type Scene, type Texture, type Vector3Tuple,
} from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { addGlowSprite, addGroundLayer, getMarkAssets, makeTexture } from './ground-mark.ts';

/** Visual and physical tuning for the Foundryman's Brazier beacon (`public/assets/props/beacon.glb`, 1.3x scale). */
const BEACON = {
  lightColor: 0xff8228, poolColor: 0xc25410, haloColor: 0xff9438,
  lightPos: [0, 1.05, 0] as Vector3Tuple, lightIntensity: 20.5, lightDistance: 16, lightDecay: 1.85,
  colliderRadius: 0.72, colliderHalfHeight: 0.85,
  sootSize: 1.56, sootY: 0.014, poolSize: 5.2, farHaloMinPx: 22, farHaloLift: 0.18,
  fireFile: 'beacon-fire.webp', fireCols: 8, fireRows: 8, fireFrames: 64, fireFps: 18,
  firePos: [0, 0.28, 0] as Vector3Tuple, fireWidth: 1.12, fireAspect: 1.18, fireGain: 0.96,
  sparkCount: 12, sparkHeight: 1.75, flareDecay: 0.76, calmStrength: 0.18,
};

export type BeaconVisual = {
  update: (dt: number) => void;
  rest: (resting?: boolean) => void;
  setMenuOpen: (open: boolean) => void;
  dispose: () => void;
};

let sharedFireTex: Texture | undefined;
let sharedSootTex: Texture | undefined;
let fireLoading = false;
const activeFireMats = new Set<ShaderMaterial>();
const tmpPos = new Vector3();

function getFireTex(): Texture | undefined {
  if (sharedFireTex || fireLoading || typeof document === 'undefined') return sharedFireTex;
  fireLoading = true;
  new TextureLoader().load(`${import.meta.env.BASE_URL}assets/props/${BEACON.fireFile}`, (tex) => {
    tex.colorSpace = SRGBColorSpace;
    tex.minFilter = tex.magFilter = LinearFilter;
    tex.generateMipmaps = false; // prevents mip bleed between 8x8 flipbook cells at distance
    tex.flipY = false;
    sharedFireTex = tex;
    for (const mat of activeFireMats) mat.uniforms.uMap.value = tex;
  });
  return sharedFireTex;
}

function getSootTex(): Texture | undefined {
  if (sharedSootTex) return sharedSootTex;
  return (sharedSootTex = makeTexture(128, (ctx, s) => {
    const g = ctx.createRadialGradient(s / 2, s / 2, s * 0.04, s / 2, s / 2, s * 0.5);
    g.addColorStop(0.0, 'rgba(18,16,15,0.88)');
    g.addColorStop(0.42, 'rgba(64,61,58,0.52)'); // pale wood-ash ring around dark soot core
    g.addColorStop(0.74, 'rgba(42,39,37,0.18)');
    g.addColorStop(1.0, 'rgba(20,18,17,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  }));
}

function makeFireMat(phase: number): ShaderMaterial {
  const mat = new ShaderMaterial({
    transparent: true, depthWrite: false, side: DoubleSide, toneMapped: false, fog: false, blending: AdditiveBlending,
    uniforms: { uMap: { value: getFireTex() ?? null }, uPhase: { value: phase }, uStrength: { value: 1 }, uGrid: { value: [BEACON.fireCols, BEACON.fireRows] }, uFrames: { value: BEACON.fireFrames } },
    vertexShader: `varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform float uPhase, uStrength, uFrames; uniform vec2 uGrid; varying vec2 vUv;
      vec2 frameUv(float idx, vec2 uv) { return (vec2(mod(idx, uGrid.x), floor(idx / uGrid.x)) + clamp(uv, 0.015, 0.985)) / uGrid; }
      void main() {
        float p = mod(uPhase, uFrames), i0 = floor(p);
        vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
        vec3 col = mix(texture2D(uMap, frameUv(i0, uv)).rgb, texture2D(uMap, frameUv(mod(i0 + 1.0, uFrames), uv)).rgb, fract(p)) * uStrength;
        float edgeX = smoothstep(0.0, 0.12, vUv.x) * smoothstep(1.0, 0.88, vUv.x);
        float baseMask = 1.0 - smoothstep(0.68, 0.96, abs(vUv.x - 0.5) * 2.0 + (1.0 - smoothstep(0.0, 0.30, vUv.y)) * 0.16);
        col *= edgeX * baseMask * smoothstep(0.0, 0.08, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
        float lum = max(col.r, max(col.g, col.b));
        if (lum < 0.008) discard;
        gl_FragColor = vec4(col, lum);
      }
    `,
  });
  activeFireMats.add(mat);
  return mat;
}

function makeSparks() {
  const n = BEACON.sparkCount, pos = new Float32Array(n * 3), alpha = new Float32Array(n);
  const life = Float32Array.from({ length: n }, (_, i) => i / n);
  const speed = Float32Array.from({ length: n }, (_, i) => 0.24 + ((i * 37) % 10) * 0.024);
  const geo = new BufferGeometry();
  const posAttr = new BufferAttribute(pos, 3), alphaAttr = new BufferAttribute(alpha, 1);
  geo.setAttribute('position', posAttr); geo.setAttribute('aAlpha', alphaAttr);
  const mat = new ShaderMaterial({
    transparent: true, depthWrite: false, toneMapped: false, fog: false, blending: AdditiveBlending,
    uniforms: { uStrength: { value: 1 } },
    vertexShader: `attribute float aAlpha; varying float vAlpha; void main() { vAlpha = aAlpha; vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(10.0 / max(-mv.z, 0.5), 1.5, 4.5); }`,
    fragmentShader: `uniform float uStrength; varying float vAlpha; void main() { float a = smoothstep(1.0, 0.15, length(gl_PointCoord - 0.5) * 2.0) * vAlpha * uStrength; if (a < 0.01) discard; gl_FragColor = vec4(vec3(1.0, 0.56, 0.16) * a, a); }`,
  });
  const points = new Points(geo, mat);
  points.frustumCulled = false;
  const step = (dt: number, mul: number) => {
    for (let i = 0; i < n; i++) {
      const t = (life[i] = (life[i] + dt * speed[i] * mul) % 1);
      const a = i * 2.399 + t * 2.4, r = (0.12 + ((i * 19) % 10) * 0.032) * (0.7 + t * 1.2);
      pos.set([Math.cos(a) * r, BEACON.firePos[1] + 0.18 + Math.pow(t, 0.88) * BEACON.sparkHeight, Math.sin(a) * r], i * 3);
      alpha[i] = Math.sin(t * Math.PI);
    }
    posAttr.needsUpdate = alphaAttr.needsUpdate = true;
  };
  step(0, 1);
  return { points, mat, step };
}

/** A realistic foundryman's brazier loaded from `public/assets/props/beacon.glb` with a looping fire flipbook. */
export function createBeacon(scene: Scene, physics: RAPIER.World, [x, y, z]: Vector3Tuple, yaw = 0): BeaconVisual {
  const assets = getMarkAssets(), group = new Group();
  group.position.set(x, y, z); group.rotation.y = yaw; scene.add(group);
  physics.createCollider(RAPIER.ColliderDesc.cylinder(BEACON.colliderHalfHeight, BEACON.colliderRadius).setTranslation(x, y + BEACON.colliderHalfHeight, z));

  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => (disposables.push(item), item);
  const soot = addGroundLayer(group, getSootTex(), BEACON.sootSize, 0xffffff, 0.82, false, BEACON.sootY);
  const pool = addGroundLayer(group, assets.glowTex, BEACON.poolSize, BEACON.poolColor, 0.16, true, 0.015);
  const farHalo = addGlowSprite(assets.glowTex, BEACON.haloColor, 1.65, 1.4, 0.11, BEACON.farHaloMinPx, BEACON.farHaloLift);
  farHalo.position.set(...BEACON.lightPos);
  track(soot.mat); track(pool.mat); track(farHalo.material);
  group.add(farHalo);

  // Simple fallback shown until the GLB loads or when assets are not on disk.
  const fallback = new Mesh(
    track(new CylinderGeometry(0.42, 0.48, 0.28, 12)),
    track(new MeshStandardMaterial({ color: 0x2b2420, emissive: 0xd94b08, emissiveIntensity: 1.5, roughness: 0.9 })),
  );
  fallback.position.y = 0.14;
  group.add(fallback);

  const emberMats: MeshStandardMaterial[] = [];
  let disposed = false;
  if (typeof document !== 'undefined') {
    new GLTFLoader().load(
      `${import.meta.env.BASE_URL}assets/props/beacon.glb`,
      ({ scene: model }) => {
        if (disposed) return;
        model.traverse((part) => {
          if (!(part instanceof Mesh)) return;
          part.castShadow = part.receiveShadow = true;
          if (part.material instanceof MeshStandardMaterial && part.material.name.toLowerCase().includes('ember')) emberMats.push(part.material);
        });
        fallback.visible = false;
        group.add(model);
      },
      undefined,
      (err) => console.warn('Missing beacon.glb, keeping fallback.', err),
    );
  }

  const fireH = BEACON.fireWidth * BEACON.fireAspect;
  const fireGeo = track(new PlaneGeometry(BEACON.fireWidth, fireH));
  fireGeo.translate(0, fireH * 0.48, 0);
  const fireOffsets = [0, 23.7];
  const fireMats = fireOffsets.map((offset, i) => {
    const mat = track(makeFireMat(offset)), plane = new Mesh(fireGeo, mat);
    plane.position.set(...BEACON.firePos); plane.renderOrder = 2 + i;
    plane.onBeforeRender = (_r, _s, cam) => {
      plane.getWorldPosition(tmpPos);
      plane.rotation.y = Math.atan2(cam.position.x - tmpPos.x, cam.position.z - tmpPos.z) - group.rotation.y + (i - 0.5) * 0.44;
      plane.updateMatrixWorld();
    };
    group.add(plane);
    return mat;
  });

  const sparks = makeSparks(); track(sparks.points.geometry); track(sparks.mat);
  const light = new PointLight(BEACON.lightColor, BEACON.lightIntensity, BEACON.lightDistance, BEACON.lightDecay);
  light.position.set(...BEACON.lightPos);
  group.add(sparks.points, light);

  let breathPhase = 0, firePhase = 0, flare = 0, calm = 0, menuOpen = false;
  const apply = () => {
    const breath = 0.5 + 0.28 * Math.sin(breathPhase) + 0.14 * Math.sin(breathPhase * 2.13 + 1.4) + 0.08 * Math.sin(breathPhase * 3.71 + 0.5);
    const restCalm = 1 - calm * BEACON.calmStrength;
    light.intensity = BEACON.lightIntensity * (0.88 + 0.2 * breath + flare * 0.55) * restCalm;
    pool.mat.opacity = (0.14 + 0.05 * breath + flare * 0.14) * restCalm;
    farHalo.material.opacity = (0.10 + 0.03 * breath + flare * 0.12) * restCalm;
    sparks.mat.uniforms.uStrength.value = (0.68 + 0.2 * breath + flare * 0.55) * restCalm;
    for (const m of emberMats) m.emissiveIntensity = (2.4 + 0.65 * breath + flare * 1.9) * restCalm;
    fireMats.forEach((m, i) => {
      m.uniforms.uPhase.value = (firePhase + fireOffsets[i]) % BEACON.fireFrames;
      m.uniforms.uStrength.value = (BEACON.fireGain / (fireOffsets.length * 0.72)) * (0.94 + 0.16 * breath + flare * 0.42) * restCalm;
    });
  };
  apply();

  return {
    update(dt) {
      breathPhase = (breathPhase + dt * 1.15) % (Math.PI * 2000);
      const speedMul = (0.96 + 0.08 * Math.sin(breathPhase * 0.7)) * (1 - calm * 0.15) * (1 + flare * 0.22);
      firePhase = (firePhase + dt * BEACON.fireFps * speedMul) % BEACON.fireFrames;
      sparks.step(dt, speedMul);
      flare = Math.max(0, flare - dt * BEACON.flareDecay);
      calm = MathUtils.damp(calm, menuOpen ? 1 : 0, 4, dt);
      apply();
    },
    rest(resting = true) { flare = 1; menuOpen = resting; apply(); },
    setMenuOpen(open) { menuOpen = open; },
    dispose() {
      disposed = true; scene.remove(group);
      for (const m of fireMats) activeFireMats.delete(m);
      for (const item of disposables) item.dispose();
    },
  };
}
