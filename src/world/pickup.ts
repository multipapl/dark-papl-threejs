import {
  AdditiveBlending,
  CanvasTexture,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  OctahedronGeometry,
  PlaneGeometry,
  Quaternion,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  TorusGeometry,
  Vector3,
  type Scene,
  type Texture,
  type Vector3Tuple,
} from 'three';
import type { Loot } from '../items.ts';

/** Visual tuning for pickable items on the ground. Edit freely to make them calmer, warmer, or larger. */
const PICKUP = {
  anchorHeight: 0.35, // matches the height game rules use for interaction range and sound
  weaponHeight: 0.31,
  itemHeight: 0.27,
  bobHeight: 0.018,
  bobSpeed: 1.25,
  breathSpeed: 1.85,
  ringTurnSpeed: 0.28, // radians/s (~22 s per turn)
  outerRingTurnSpeed: 0.2,
  rippleRate: 0.24, // cycles/s (~4.2 s per ripple)
  rippleOpacity: 0.42,
  weaponRippleSize: 0.88,
  itemRippleSize: 0.74,
  poolOpacity: 0.3,
  shadowOpacity: 0.36,
  nearRadius: 3.8, // metres where the glow begins to soften for close reading
  interactRadius: 2.0,
  nearCalm: 0.26, // how much the halo and rings ease off up close
  takeDuration: 0.55,
  takeLift: 0.38,
  takeRippleSize: 1.28,
  // Pale ivory/bone and cool moon-silver stay distinct from teal beacons and warm amber remnants.
  weapon: {
    core: 0xfff6e2,
    glow: 0xe8d7b2,
    ringInner: 0xf2e6cc,
    ringOuter: 0x8f7954,
    coreScale: [0.042, 0.064, 0.042] as Vector3Tuple,
    innerGlow: 0.26,
    outerGlow: 0.88,
    pinSize: [0.085, 0.48] as [number, number],
    shadowSize: 0.56,
    poolSize: 1.0,
  },
  item: {
    core: 0xf5f8ff,
    glow: 0xcad6ea,
    ringInner: 0xcfd9e6,
    ringOuter: 0xcfd9e6,
    coreScale: [0.038, 0.058, 0.038] as Vector3Tuple,
    innerGlow: 0.22,
    outerGlow: 0.76,
    pinSize: [0.072, 0.4] as [number, number],
    shadowSize: 0.48,
    poolSize: 0.86,
  },
};

const UP = new Vector3(0, 1, 0);

export type PickupVisual = {
  /** Anchor positioned at ground + `PICKUP.anchorHeight`; game rules read its position for range and sound. */
  mesh: Group;
  /** Advances idle breathing, near calming, and the take dissolve. Returns true once it can be disposed. */
  update: (dt: number, playerPos: Vector3) => boolean;
  /** Starts the short dissolve played when the item is picked up. */
  collect: () => void;
  /** Removes the object from the scene and frees its per-pickup materials. */
  dispose: () => void;
};

type SharedAssets = {
  glowTex?: Texture;
  coreTex?: Texture;
  shadowTex?: Texture;
  ringTex?: Texture;
  groundGeo: PlaneGeometry;
  knotGeo: OctahedronGeometry;
  ringInnerGeo: TorusGeometry;
  ringOuterGeo: TorusGeometry;
};

let shared: SharedAssets | undefined;

function makeTexture(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): Texture | undefined {
  if (typeof document === 'undefined') return undefined; // plain Node tests have no canvas
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d')!, size);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function getShared(): SharedAssets {
  if (shared) return shared;

  const glowTex = makeTexture(128, (ctx, s) => {
    const h = s / 2;
    const g = ctx.createRadialGradient(h, h, 0, h, h, h);
    g.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    g.addColorStop(0.2, 'rgba(255,255,255,0.62)');
    g.addColorStop(0.48, 'rgba(255,255,255,0.18)');
    g.addColorStop(0.76, 'rgba(255,255,255,0.04)');
    g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });

  const coreTex = makeTexture(64, (ctx, s) => {
    const h = s / 2;
    const g = ctx.createRadialGradient(h, h, 0, h, h, h);
    g.addColorStop(0.0, 'rgba(255,255,255,1.0)');
    g.addColorStop(0.28, 'rgba(255,255,255,0.88)');
    g.addColorStop(0.58, 'rgba(255,255,255,0.22)');
    g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });

  const shadowTex = makeTexture(128, (ctx, s) => {
    const h = s / 2;
    const g = ctx.createRadialGradient(h, h, 0, h, h, h);
    g.addColorStop(0.0, 'rgba(8,10,14,0.8)');
    g.addColorStop(0.4, 'rgba(8,10,14,0.45)');
    g.addColorStop(0.72, 'rgba(8,10,14,0.12)');
    g.addColorStop(1.0, 'rgba(8,10,14,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });

  const ringTex = makeTexture(128, (ctx, s) => {
    const h = s / 2;
    const g = ctx.createRadialGradient(h, h, h * 0.72, h, h, h);
    g.addColorStop(0.0, 'rgba(255,255,255,0.0)');
    g.addColorStop(0.34, 'rgba(255,255,255,0.32)');
    g.addColorStop(0.55, 'rgba(255,255,255,1.0)');
    g.addColorStop(0.76, 'rgba(255,255,255,0.28)');
    g.addColorStop(1.0, 'rgba(255,255,255,0.0)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });

  const groundGeo = new PlaneGeometry(1, 1);
  groundGeo.rotateX(-Math.PI / 2);
  shared = {
    glowTex,
    coreTex,
    shadowTex,
    ringTex,
    groundGeo,
    knotGeo: new OctahedronGeometry(1, 0),
    ringInnerGeo: new TorusGeometry(0.16, 0.0075, 8, 44),
    ringOuterGeo: new TorusGeometry(0.22, 0.0058, 8, 48),
  };
  return shared;
}

function addGroundLayer(
  geometry: PlaneGeometry,
  parent: Group,
  map: Texture | undefined,
  size: number,
  color: number,
  opacity: number,
  additive: boolean,
  offsetY: number,
): { mesh: Mesh; mat: MeshBasicMaterial } {
  const mat = new MeshBasicMaterial({
    map: map ?? null,
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: !additive,
    blending: additive ? AdditiveBlending : NormalBlending,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  const mesh = new Mesh(geometry, mat);
  mesh.scale.setScalar(size);
  mesh.position.y = offsetY;
  parent.add(mesh);
  return { mesh, mat };
}

function addGlowSprite(map: Texture | undefined, color: number, sx: number, sy: number, opacity: number): Sprite {
  const mat = new SpriteMaterial({
    map: map ?? null,
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: false,
    blending: AdditiveBlending,
  });
  const sprite = new Sprite(mat);
  sprite.scale.set(sx, sy, 1);
  return sprite;
}

/** Something to pick up: a quiet pearl knot inside slender tilted rings over faint fading floor ripples. */
export function createPickup(scene: Scene, [x, y, z]: Vector3Tuple, loot: Loot, normal?: Vector3Tuple): PickupVisual {
  const assets = getShared();
  const isWeapon = 'weapon' in loot;
  const look = isWeapon ? PICKUP.weapon : PICKUP.item;
  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => {
    disposables.push(item);
    return item;
  };

  const group = new Group();
  group.position.set(x, y + PICKUP.anchorHeight, z);
  scene.add(group);

  // Ground layer sits back at floor level and aligns with slopes via surface normal.
  const ground = new Group();
  ground.position.y = -PICKUP.anchorHeight;
  if (normal) ground.quaternion.copy(new Quaternion().setFromUnitVectors(UP, new Vector3(...normal).normalize()));
  group.add(ground);

  const shadow = addGroundLayer(assets.groundGeo, ground, assets.shadowTex, look.shadowSize, 0xffffff, PICKUP.shadowOpacity, false, 0.012);
  const pool = addGroundLayer(assets.groundGeo, ground, assets.glowTex, look.poolSize, look.glow, PICKUP.poolOpacity, true, 0.016);
  const ripples = [0, 0.5].map(() => {
    const r = addGroundLayer(assets.groundGeo, ground, assets.ringTex, 0.2, look.glow, 0.3, true, 0.02);
    track(r.mat);
    return r;
  });
  const takeRing = addGroundLayer(assets.groundGeo, ground, assets.ringTex, 0.2, look.core, 0, true, 0.024);
  takeRing.mesh.visible = false;
  track(shadow.mat);
  track(pool.mat);
  track(takeRing.mat);

  const baseY = (isWeapon ? PICKUP.weaponHeight : PICKUP.itemHeight) - PICKUP.anchorHeight;
  const knot = new Group();
  knot.position.y = baseY;
  group.add(knot);

  // toneMapped: false keeps the pearl brighter than its additive halo under ACES exposure 0.5.
  const coreMat = track(new MeshBasicMaterial({ color: look.core, transparent: true, opacity: 0.98, toneMapped: false }));
  const core = new Mesh(assets.knotGeo, coreMat);
  core.scale.set(...look.coreScale);
  knot.add(core);

  const innerGlow = addGlowSprite(assets.coreTex, look.core, look.innerGlow, look.innerGlow, 0.72);
  const outerGlow = addGlowSprite(assets.glowTex, look.glow, look.outerGlow, look.outerGlow, 0.38);
  const pin = addGlowSprite(assets.coreTex, look.glow, look.pinSize[0], look.pinSize[1], isWeapon ? 0.34 : 0.28);
  pin.position.y = 0.08;
  track(innerGlow.material);
  track(outerGlow.material);
  track(pin.material);
  knot.add(innerGlow, outerGlow, pin);

  const ringMat1 = track(new MeshBasicMaterial({ color: look.ringInner, transparent: true, opacity: 0.82 }));
  const ring1 = new Mesh(assets.ringInnerGeo, ringMat1);
  ring1.rotation.set(0.56, 0, 0.34);
  knot.add(ring1);

  let ring2: Mesh | undefined;
  let ringMat2: MeshBasicMaterial | undefined;
  if (isWeapon) {
    ringMat2 = track(new MeshBasicMaterial({ color: look.ringOuter, transparent: true, opacity: 0.76 }));
    ring2 = new Mesh(assets.ringOuterGeo, ringMat2);
    ring2.rotation.set(-0.62, 0.4, -0.36);
    knot.add(ring2);
  }

  const phase = (((x * 1.7 + z * 3.1) % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  let time = 0;
  let taking = false;
  let takeTime = 0;
  let nearMix = 0;

  const applyPose = () => {
    const takeP = taking ? takeTime / PICKUP.takeDuration : 0;
    const breath = 0.5 + 0.5 * Math.sin(time * PICKUP.breathSpeed + phase);
    const fade = 1 - Math.pow(takeP, 1.3);
    const calm = 1 - nearMix * PICKUP.nearCalm;

    knot.position.y = baseY + Math.sin(time * PICKUP.bobSpeed + phase) * PICKUP.bobHeight + takeP * PICKUP.takeLift;
    core.rotation.y = time * 0.25 + phase;
    const pulse = 0.95 + 0.08 * breath;
    core.scale.set(
      look.coreScale[0] * pulse * (1 - takeP * 0.72),
      look.coreScale[1] * pulse * (1 + takeP * 0.42),
      look.coreScale[2] * pulse * (1 - takeP * 0.72),
    );
    coreMat.opacity = 0.98 * fade;

    ring1.rotation.y = time * PICKUP.ringTurnSpeed + phase;
    ring1.scale.setScalar(1 - nearMix * 0.08 - takeP * 0.65);
    ringMat1.opacity = 0.82 * calm * fade;
    if (ring2 && ringMat2) {
      ring2.rotation.y = -time * PICKUP.outerRingTurnSpeed + phase;
      ring2.scale.setScalar(1 - nearMix * 0.08 - takeP * 0.55);
      ringMat2.opacity = 0.76 * calm * fade;
    }

    const haloPulse = 0.94 + 0.12 * breath;
    innerGlow.material.opacity = 0.72 * calm * haloPulse * fade;
    innerGlow.scale.setScalar(look.innerGlow * haloPulse * (1 + takeP * 0.6));
    outerGlow.material.opacity = 0.38 * calm * haloPulse * fade;
    outerGlow.scale.setScalar(look.outerGlow * haloPulse * (1 + takeP * 0.75));
    pin.material.opacity = (isWeapon ? 0.34 : 0.28) * haloPulse * calm * fade;
    pin.scale.set(look.pinSize[0] * (1 - takeP * 0.5), look.pinSize[1] * (1 + takeP * 0.45), 1);

    shadow.mat.opacity = PICKUP.shadowOpacity * fade;
    pool.mat.opacity = (PICKUP.poolOpacity + 0.09 * breath) * fade;

    const rate = PICKUP.rippleRate * (1 - nearMix * 0.32);
    const maxRipple = isWeapon ? PICKUP.weaponRippleSize : PICKUP.itemRippleSize;
    ripples.forEach((ripple, i) => {
      const life = (((time * rate + i * 0.5 + phase * 0.15) % 1) + 1) % 1;
      const ease = 1 - Math.pow(1 - life, 2.2);
      ripple.mesh.scale.setScalar(0.18 + ease * maxRipple);
      ripple.mat.opacity = Math.pow(1 - life, 1.8) * PICKUP.rippleOpacity * calm * fade;
    });

    takeRing.mesh.visible = takeP > 0;
    if (takeP > 0) {
      const ease = 1 - Math.pow(1 - takeP, 2.5);
      takeRing.mesh.scale.setScalar(0.24 + ease * PICKUP.takeRippleSize);
      takeRing.mat.opacity = (1 - takeP) * 0.82;
    }
  };

  applyPose();

  return {
    mesh: group,
    update(dt, playerPos) {
      time += dt;
      const distance = group.position.distanceTo(playerPos);
      const near = 1 - MathUtils.clamp((distance - PICKUP.interactRadius) / (PICKUP.nearRadius - PICKUP.interactRadius), 0, 1);
      nearMix = MathUtils.damp(nearMix, near, 5, dt);
      if (taking) takeTime = Math.min(takeTime + dt, PICKUP.takeDuration);
      applyPose();
      return taking && takeTime >= PICKUP.takeDuration;
    },
    collect() {
      taking = true;
    },
    dispose() {
      scene.remove(group);
      for (const item of disposables) item.dispose();
    },
  };
}
