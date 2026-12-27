import {
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  OctahedronGeometry,
  TorusGeometry,
  type Scene,
  type Vector3,
  type Vector3Tuple,
} from 'three';
import type { Loot } from '../items.ts';
import { addGlowSprite, addGroundLayer, alignToNormal, getMarkAssets } from './ground-mark.ts';

/** Visual tuning for pickable items on the ground. */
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
  poolOpacity: 0.32,
  shadowOpacity: 0.36,
  nearRadius: 3.8, // metres where the glow begins to soften for close reading
  interactRadius: 2.0,
  nearCalm: 0.26, // how much the halo and rings ease off up close
  takeDuration: 0.55,
  takeLift: 0.38,
  takeRippleSize: 1.28,
  // Minimum screen sizes (CSS px) keep pickups a small clear warm point at 40, 80 and 150 m without sub-pixel flicker.
  coreMinPx: 5,
  haloMinPx: 15,
  farLift: 0.06, // slight lift when far-clamped so the horizon line of the floor does not halve the point
  // Both kinds stay warm against the cold blue-grey stone, white-hot at the centre; weapons glow slightly richer.
  // Distinct from deep amber beacons and the oxblood remnant stain.
  weapon: {
    core: 0xfff8ea,
    glow: 0xffcb82,
    ringInner: 0xffe4b5,
    ringOuter: 0xa67a3f,
    coreScale: [0.042, 0.064, 0.042] as Vector3Tuple,
    innerGlow: 0.26,
    outerGlow: 0.88,
    pinSize: [0.085, 0.48] as [number, number],
    shadowSize: 0.56,
    poolSize: 1.0,
  },
  item: {
    core: 0xfffaf0,
    glow: 0xf2c88e,
    ringInner: 0xf0d6ad,
    ringOuter: 0xf0d6ad,
    coreScale: [0.038, 0.058, 0.038] as Vector3Tuple,
    innerGlow: 0.22,
    outerGlow: 0.76,
    pinSize: [0.072, 0.4] as [number, number],
    shadowSize: 0.48,
    poolSize: 0.86,
  },
};

let geos: { knot: OctahedronGeometry; ringInner: TorusGeometry; ringOuter: TorusGeometry } | undefined;
function getGeos() {
  return (geos ??= {
    knot: new OctahedronGeometry(1, 0),
    ringInner: new TorusGeometry(0.16, 0.0075, 8, 44),
    ringOuter: new TorusGeometry(0.22, 0.0058, 8, 48),
  });
}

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

/** Something to pick up: a quiet pearl knot inside slender tilted rings over faint fading floor ripples. */
export function createPickup(scene: Scene, [x, y, z]: Vector3Tuple, loot: Loot, normal?: Vector3Tuple): PickupVisual {
  const assets = getMarkAssets();
  const { knot: knotGeo, ringInner, ringOuter } = getGeos();
  const isWeapon = 'weapon' in loot;
  const look = isWeapon ? PICKUP.weapon : PICKUP.item;
  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => (disposables.push(item), item);

  const group = new Group();
  group.position.set(x, y + PICKUP.anchorHeight, z);
  scene.add(group);

  const ground = new Group();
  ground.position.y = -PICKUP.anchorHeight;
  alignToNormal(ground, normal);
  group.add(ground);

  const shadow = addGroundLayer(ground, assets.shadowTex, look.shadowSize, 0xffffff, PICKUP.shadowOpacity, false, 0.012);
  const pool = addGroundLayer(ground, assets.glowTex, look.poolSize, look.glow, PICKUP.poolOpacity, true, 0.016);
  const ripples = [0, 0.5].map(() => addGroundLayer(ground, assets.ringTex, 0.2, look.glow, 0.3, true, 0.02));
  const takeRing = addGroundLayer(ground, assets.ringTex, 0.2, look.core, 0, true, 0.024);
  takeRing.mesh.visible = false;
  for (const layer of [shadow, pool, ...ripples, takeRing]) track(layer.mat);

  const baseY = (isWeapon ? PICKUP.weaponHeight : PICKUP.itemHeight) - PICKUP.anchorHeight;
  const knot = new Group();
  knot.position.y = baseY;
  group.add(knot);

  // toneMapped: false keeps the white-hot pearl brighter than its warm halo under ACES exposure 0.5.
  const coreMat = track(new MeshBasicMaterial({ color: look.core, transparent: true, opacity: 0.98, toneMapped: false, fog: false }));
  const core = new Mesh(knotGeo, coreMat);
  core.scale.set(...look.coreScale);
  knot.add(core);

  const innerGlow = addGlowSprite(assets.coreTex, look.core, look.innerGlow, look.innerGlow, 0.72, PICKUP.coreMinPx, PICKUP.farLift);
  const outerGlow = addGlowSprite(assets.glowTex, look.glow, look.outerGlow, look.outerGlow, 0.42, PICKUP.haloMinPx, PICKUP.farLift);
  const pin = addGlowSprite(assets.coreTex, look.glow, look.pinSize[0], look.pinSize[1], isWeapon ? 0.34 : 0.28);
  pin.position.y = 0.08;
  for (const s of [innerGlow, outerGlow, pin]) track(s.material);
  knot.add(innerGlow, outerGlow, pin);

  const ringSpecs = isWeapon
    ? [
        { geo: ringInner, color: look.ringInner, opacity: 0.82, rot: [0.56, 0, 0.34], speed: PICKUP.ringTurnSpeed, shrink: 0.65 },
        { geo: ringOuter, color: look.ringOuter, opacity: 0.76, rot: [-0.62, 0.4, -0.36], speed: -PICKUP.outerRingTurnSpeed, shrink: 0.55 },
      ]
    : [{ geo: ringInner, color: look.ringInner, opacity: 0.82, rot: [0.56, 0, 0.34], speed: PICKUP.ringTurnSpeed, shrink: 0.65 }];
  const rings = ringSpecs.map((spec) => {
    const mat = track(new MeshBasicMaterial({ color: spec.color, transparent: true, opacity: spec.opacity, fog: false }));
    const mesh = new Mesh(spec.geo, mat);
    mesh.rotation.set(spec.rot[0], spec.rot[1], spec.rot[2]);
    knot.add(mesh);
    return { mesh, mat, spec };
  });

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

    for (const { mesh, mat, spec } of rings) {
      mesh.rotation.y = time * spec.speed + phase;
      mesh.scale.setScalar(1 - nearMix * 0.08 - takeP * spec.shrink);
      mat.opacity = spec.opacity * calm * fade;
    }

    const haloPulse = 0.94 + 0.12 * breath;
    innerGlow.material.opacity = 0.72 * calm * haloPulse * fade;
    innerGlow.scale.setScalar(look.innerGlow * haloPulse * (1 + takeP * 0.6));
    outerGlow.material.opacity = 0.42 * calm * haloPulse * fade;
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
