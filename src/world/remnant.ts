import {
  AdditiveBlending,
  BufferAttribute,
  DoubleSide,
  Group,
  MathUtils,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
  ShaderMaterial,
  Vector3,
  type Scene,
  type Texture,
  type Vector3Tuple,
} from 'three';
import { addGlowSprite, getMarkAssets, makeTexture } from './ground-mark.ts';

export type FloorSample = (x: number, z: number, refY: number) => number | undefined;

/** Visual tuning for the blood stain left on death. Zero PointLights to avoid shader recompiles on death/recovery. */
const REMNANT = {
  stainSize: 2.1,
  gridSegments: 14,
  baseOffset: 0.014,
  glowOffset: 0.022,
  maxRise: 0.36, // ignore walls taller than knee height around the stain
  maxDrop: 0.4, // fade out instead of floating over a cliff or step edge
  breathSpeed: 1.35,
  takeDuration: 0.72,
  stainOpacity: 0.94,
  // Deep oxblood/crimson with quiet warm ember life — distinct from amber beacons and pale gold pickups.
  lightColor: 0x8a1016,
  lightOpacity: 0.34,
  coreColor: 0xc93832,
  moteColor: 0xe36252,
  moteCount: 4,
  wispWidth: 0.54,
  wispHeight: 2.1,
  // Minimum screen size (CSS px) on the low heart keeps the stain locatable across a yard.
  farGlowMinPx: 18,
  farCoreMinPx: 7,
  farLift: 0.14,
};

function makeStainTexture(): Texture | undefined {
  return makeTexture(256, (ctx, s) => {
    const c = s / 2;
    const blob = (cx: number, cy: number, rx: number, ry: number, lobes: number, seed: number, inner: string, mid: string, outer: string) => {
      ctx.save();
      ctx.translate(cx, cy);
      ctx.beginPath();
      const steps = 64;
      for (let i = 0; i <= steps; i++) {
        const a = (i / steps) * Math.PI * 2;
        const n =
          1 +
          0.16 * Math.sin(a * lobes + seed) +
          0.1 * Math.sin(a * (lobes + 2) - seed * 1.7) +
          0.055 * Math.sin(a * (lobes * 2 + 1) + seed * 0.6);
        const px = Math.cos(a) * rx * n;
        const py = Math.sin(a) * ry * n;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      const g = ctx.createRadialGradient(-rx * 0.08, -ry * 0.08, 0, 0, 0, Math.max(rx, ry) * 1.25);
      g.addColorStop(0.0, inner);
      g.addColorStop(0.58, mid);
      g.addColorStop(0.88, outer);
      g.addColorStop(1.0, 'rgba(28,4,6,0)');
      ctx.fillStyle = g;
      ctx.fill();
      ctx.restore();
    };

    // Soft dark dried-blood bleed halo
    blob(c, c, s * 0.34, s * 0.3, 3, 0.7, 'rgba(38,5,7,0.82)', 'rgba(46,6,9,0.52)', 'rgba(28,4,6,0)');
    // Main irregular spill and side tongues
    blob(c, c, s * 0.28, s * 0.23, 5, 1.4, 'rgba(104,13,18,0.97)', 'rgba(68,8,12,0.92)', 'rgba(34,5,7,0.34)');
    blob(c + s * 0.14, c - s * 0.07, s * 0.14, s * 0.1, 4, 2.9, 'rgba(88,11,15,0.92)', 'rgba(54,7,10,0.78)', 'rgba(28,4,6,0)');
    blob(c - s * 0.16, c + s * 0.1, s * 0.13, s * 0.09, 3, 4.1, 'rgba(82,10,14,0.9)', 'rgba(50,6,9,0.74)', 'rgba(28,4,6,0)');
    blob(c + s * 0.04, c + s * 0.16, s * 0.1, s * 0.08, 4, 5.2, 'rgba(78,9,13,0.84)', 'rgba(46,6,8,0.58)', 'rgba(28,4,6,0)');

    // Coagulated darker patches inside the pool
    ctx.globalCompositeOperation = 'source-atop';
    for (let i = 0; i < 6; i++) {
      const a = i * 1.07 + 0.4;
      const r = s * (0.12 + (i % 2) * 0.07);
      const px = c + Math.cos(a) * r;
      const py = c + Math.sin(a) * r;
      const g = ctx.createRadialGradient(px, py, 0, px, py, s * 0.09);
      g.addColorStop(0, 'rgba(20,2,4,0.45)');
      g.addColorStop(1, 'rgba(20,2,4,0)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, s, s);
    }
    ctx.globalCompositeOperation = 'source-over';

    // Deeper wet ruby heart where the player fell
    blob(c - s * 0.02, c - s * 0.02, s * 0.125, s * 0.105, 3, 2.2, 'rgba(156,22,26,0.92)', 'rgba(104,13,18,0.6)', 'rgba(68,8,12,0)');

    // Quiet satellite flecks around the spill
    const flecks = [
      [0.24, -0.18, 0.026],
      [-0.27, -0.11, 0.021],
      [-0.1, 0.28, 0.024],
      [0.28, 0.14, 0.019],
      [0.06, -0.27, 0.018],
      [-0.29, 0.19, 0.016],
      [0.33, -0.02, 0.013],
    ];
    for (const [fx, fy, fr] of flecks) {
      blob(c + s * fx, c + s * fy, s * fr, s * fr * 0.85, 3, fx * 19, 'rgba(70,8,12,0.88)', 'rgba(44,6,8,0.52)', 'rgba(24,3,5,0)');
    }
  });
}

type DrapedPlane = { geo: PlaneGeometry; baseXZ: Float32Array; rgba: Float32Array };

function makeDrapedPlane(size: number, segments: number): DrapedPlane {
  const geo = new PlaneGeometry(size, size, segments, segments);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position as BufferAttribute;
  const baseXZ = new Float32Array(pos.count * 2);
  const rgba = new Float32Array(pos.count * 4);
  for (let i = 0; i < pos.count; i++) {
    baseXZ[i * 2] = pos.getX(i);
    baseXZ[i * 2 + 1] = pos.getZ(i);
    rgba[i * 4] = rgba[i * 4 + 1] = rgba[i * 4 + 2] = rgba[i * 4 + 3] = 1;
  }
  geo.setAttribute('color', new BufferAttribute(rgba, 4));
  return { geo, baseXZ, rgba };
}

function drapePlane(plane: DrapedPlane, x: number, y: number, z: number, offsetY: number, sampleFloor: FloorSample | undefined, additive: boolean): void {
  const pos = plane.geo.attributes.position as BufferAttribute;
  const col = plane.geo.attributes.color as BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const hy = sampleFloor ? sampleFloor(x + plane.baseXZ[i * 2], z + plane.baseXZ[i * 2 + 1], y) : y;
    let alpha = 1;
    let dy = 0;
    if (hy === undefined) {
      alpha = 0;
      dy = -0.05;
    } else {
      dy = hy - y;
      if (dy < -REMNANT.maxDrop) {
        alpha = 0;
        dy = -REMNANT.maxDrop * 0.25;
      } else if (dy > REMNANT.maxRise) {
        alpha = 0;
        dy = 0.01;
      } else if (dy < -REMNANT.maxDrop * 0.52) {
        alpha = MathUtils.smoothstep(dy, -REMNANT.maxDrop, -REMNANT.maxDrop * 0.52);
      } else if (dy > REMNANT.maxRise * 0.65) {
        alpha = 1 - MathUtils.smoothstep(dy, REMNANT.maxRise * 0.65, REMNANT.maxRise);
      }
    }
    pos.setY(i, dy + offsetY);
    const rgb = additive ? alpha : 1;
    plane.rgba[i * 4] = plane.rgba[i * 4 + 1] = plane.rgba[i * 4 + 2] = rgb;
    plane.rgba[i * 4 + 3] = alpha;
  }
  pos.needsUpdate = true;
  col.needsUpdate = true;
  plane.geo.computeBoundingSphere();
}

/** Single Y-axis billboard ribbon with a gentle organic sway — no cross-plane seam, no rigid beam look. */
function makeWispMaterial(): ShaderMaterial {
  return new ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: DoubleSide,
    toneMapped: false,
    blending: AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0.68 },
      uTake: { value: 0 },
    },
    vertexShader: `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform float uTime;
      uniform float uOpacity;
      uniform float uTake;
      varying vec2 vUv;
      void main() {
        float v = clamp(vUv.y, 0.0, 1.0);
        float sway = (sin(v * 5.2 - uTime * 1.15) * 0.075 + sin(v * 9.0 - uTime * 1.7 + 1.4) * 0.025) * smoothstep(0.0, 0.45, v);
        float u = (vUv.x - 0.5 - sway) * 2.0;
        float width = mix(0.46, 0.14, pow(max(v, 0.0001), 0.72));
        float body = exp(-(u * u) / (width * width));
        float cw = width * 0.34;
        float core = exp(-(u * u) / (cw * cw));
        float vert = smoothstep(0.0, 0.12, v) * pow(max(1.0 - v, 0.0), 1.35);
        float ripple = 0.86 + 0.14 * sin(v * 7.5 - uTime * 2.1);
        float alpha = clamp((body * 0.5 + core * 0.62) * vert * ripple, 0.0, 1.0) * uOpacity;
        vec3 deep = vec3(0.56, 0.045, 0.06);
        vec3 warm = vec3(0.95, 0.34, 0.25);
        vec3 col = mix(deep, warm, clamp(core * (1.0 - v * 0.62) + uTake * 0.28, 0.0, 1.0));
        gl_FragColor = vec4(col * alpha, alpha);
      }
    `,
  });
}

let sharedStainTex: Texture | undefined;

export type RemnantVisual = {
  /** Moves the stain to `position`, draping it onto slopes and fading edges over drops. Cancels any take dissolve. */
  place: (position: Vector3Tuple, sampleFloor?: FloorSample) => void;
  /** Starts the short reclaim moment where light and embers pull toward `playerPos` and vanish. */
  collect: (playerPos: Vector3) => void;
  /** Hides the stain immediately (used when dying with zero motes). */
  hide: () => void;
  /** Advances breathing, rising embers, Y-billboard facing, and the take dissolve. */
  update: (dt: number, playerPos: Vector3) => void;
  dispose: () => void;
};

/** What a dead player leaves behind: an irregular draped blood stain with a quiet rising crimson wisp. */
export function createRemnant(scene: Scene): RemnantVisual {
  const assets = getMarkAssets();
  sharedStainTex ??= makeStainTexture();
  const disposables: { dispose: () => void }[] = [];
  const track = <T extends { dispose: () => void }>(item: T): T => (disposables.push(item), item);

  const group = new Group();
  group.visible = false;
  scene.add(group);

  const stainPlane = makeDrapedPlane(REMNANT.stainSize, REMNANT.gridSegments);
  track(stainPlane.geo);
  const stainMat = track(
    new MeshBasicMaterial({
      fog: false,
      map: sharedStainTex ?? null,
      color: 0xffffff,
      transparent: true,
      opacity: REMNANT.stainOpacity,
      depthWrite: false,
      vertexColors: true,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    }),
  );
  const stainMesh = new Mesh(stainPlane.geo, stainMat);
  group.add(stainMesh);

  // Fake floor light draped onto the exact same stone surface — no PointLight.
  const glowPlane = makeDrapedPlane(REMNANT.stainSize * 1.4, REMNANT.gridSegments);
  track(glowPlane.geo);
  const glowMat = track(
    new MeshBasicMaterial({
      fog: false,
      map: assets.glowTex ?? null,
      color: REMNANT.lightColor,
      transparent: true,
      opacity: REMNANT.lightOpacity,
      depthWrite: false,
      toneMapped: false,
      blending: AdditiveBlending,
      vertexColors: true,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    }),
  );
  const glowMesh = new Mesh(glowPlane.geo, glowMat);
  group.add(glowMesh);

  const wispGeo = track(new PlaneGeometry(REMNANT.wispWidth, REMNANT.wispHeight));
  wispGeo.translate(0, REMNANT.wispHeight / 2, 0);
  const wispMat = track(makeWispMaterial());
  const wisp = new Mesh(wispGeo, wispMat);
  wisp.position.y = 0.02;
  // Turn around Y to face whichever camera renders it — smooth from every angle with no extra parameter.
  wisp.onBeforeRender = (_renderer, _scene, camera) => {
    const dx = camera.position.x - wisp.parent!.position.x;
    const dz = camera.position.z - wisp.parent!.position.z;
    wisp.rotation.y = Math.atan2(dx, dz);
    wisp.updateMatrixWorld();
  };
  group.add(wisp);

  const baseGlow = addGlowSprite(assets.glowTex, REMNANT.lightColor, 0.9, 0.56, 0.34, REMNANT.farGlowMinPx, REMNANT.farLift);
  baseGlow.position.y = 0.12;
  const heart = addGlowSprite(assets.coreTex, REMNANT.coreColor, 0.22, 0.32, 0.5, REMNANT.farCoreMinPx, REMNANT.farLift);
  heart.position.y = 0.16;
  for (const s of [baseGlow, heart]) track(s.material);
  group.add(baseGlow, heart);

  const motes = Array.from({ length: REMNANT.moteCount }, (_, i) => {
    const sprite = addGlowSprite(assets.coreTex, i % 2 === 0 ? REMNANT.moteColor : REMNANT.coreColor, 0.07, 0.095, 0.78);
    track(sprite.material);
    group.add(sprite);
    return { sprite, phase: i / REMNANT.moteCount, r: 0.07 + (i % 2) * 0.08, ang: i * 1.57 };
  });

  let time = 0;
  let active = false;
  let taking = false;
  let takeTime = 0;
  const takePull = new Vector3();

  const applyPose = (playerPos?: Vector3) => {
    const takeP = taking ? Math.min(takeTime / REMNANT.takeDuration, 1) : 0;
    const easeIn = takeP * takeP;
    const pull = Math.pow(takeP, 1.25);
    const flare = 1 + Math.sin(takeP * Math.PI) * 0.42;
    const fade = 1 - Math.pow(takeP, 1.35);
    const breath = 0.5 + 0.5 * Math.sin(time * REMNANT.breathSpeed);

    takePull.set(0, 0, 0);
    if (taking && playerPos) {
      takePull.set(playerPos.x - group.position.x, playerPos.y + 1.0 - group.position.y, playerPos.z - group.position.z);
    }

    const stainShrink = 1 - easeIn * 0.65;
    stainMesh.scale.set(stainShrink, 1, stainShrink);
    stainMat.opacity = REMNANT.stainOpacity * fade;

    glowMesh.scale.set(1 - easeIn * 0.45, 1, 1 - easeIn * 0.45);
    glowMat.opacity = (REMNANT.lightOpacity + 0.11 * breath) * fade;

    wispMat.uniforms.uTime.value = time;
    wispMat.uniforms.uTake.value = takeP;
    wispMat.uniforms.uOpacity.value = (0.66 + 0.14 * breath) * flare * (1 - Math.pow(takeP, 1.35));
    wisp.scale.set(1 + 0.08 * breath - takeP * 0.48, 0.94 + 0.1 * breath + takeP * 0.22, 1);
    wisp.position.set(takePull.x * pull * 0.8, 0.02 + pull * 0.48, takePull.z * pull * 0.8);

    baseGlow.position.set(takePull.x * pull, 0.12 + pull * 0.48, takePull.z * pull);
    baseGlow.scale.set(0.9 * (0.94 + 0.1 * breath), 0.56 * (0.94 + 0.12 * breath), 1);
    baseGlow.material.opacity = (0.32 + 0.1 * breath) * flare * fade;

    heart.position.set(takePull.x * pull, 0.16 + pull * 0.6, takePull.z * pull);
    heart.material.opacity = (0.48 + 0.14 * breath) * flare * fade;

    for (const m of motes) {
      const life = (((time * 0.34 + m.phase) % 1) + 1) % 1;
      const a = m.ang + time * 0.58 + life * 1.1;
      const rad = m.r * (1 - life * 0.55);
      m.sprite.position.set(
        MathUtils.lerp(Math.cos(a) * rad, takePull.x, pull),
        MathUtils.lerp(0.08 + life * 1.55, takePull.y, pull),
        MathUtils.lerp(Math.sin(a) * rad, takePull.z, pull),
      );
      m.sprite.material.opacity = Math.sin(life * Math.PI) * 0.78 * flare * fade;
    }
  };

  return {
    place([x, y, z], sampleFloor) {
      active = true;
      taking = false;
      takeTime = 0;
      group.visible = true;
      group.position.set(x, y, z);
      drapePlane(stainPlane, x, y, z, REMNANT.baseOffset, sampleFloor, false);
      drapePlane(glowPlane, x, y, z, REMNANT.glowOffset, sampleFloor, true);
      applyPose();
    },
    collect(playerPos) {
      if (!active) return;
      taking = true;
      takeTime = 0;
      applyPose(playerPos);
    },
    hide() {
      active = false;
      taking = false;
      takeTime = 0;
      group.visible = false;
    },
    update(dt, playerPos) {
      if (!group.visible) return;
      time += dt;
      if (taking) {
        takeTime = Math.min(takeTime + dt, REMNANT.takeDuration);
        if (takeTime >= REMNANT.takeDuration) {
          active = false;
          taking = false;
          group.visible = false;
          return;
        }
      }
      applyPose(playerPos);
    },
    dispose() {
      scene.remove(group);
      for (const item of disposables) item.dispose();
    },
  };
}
