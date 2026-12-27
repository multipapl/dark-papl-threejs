import {
  AdditiveBlending,
  CanvasTexture,
  Mesh,
  MeshBasicMaterial,
  NormalBlending,
  PlaneGeometry,
  Quaternion,
  Sprite,
  SpriteMaterial,
  SRGBColorSpace,
  Vector2,
  Vector3,
  type Object3D,
  type Texture,
  type Vector3Tuple,
} from 'three';

const UP = new Vector3(0, 1, 0);

/** Shared textures and floor quad used by pickups and the remnant stain. */
export type MarkAssets = {
  glowTex?: Texture;
  coreTex?: Texture;
  shadowTex?: Texture;
  ringTex?: Texture;
  groundGeo: PlaneGeometry;
};

let shared: MarkAssets | undefined;

export function makeTexture(size: number, draw: (ctx: CanvasRenderingContext2D, s: number) => void): Texture | undefined {
  if (typeof document === 'undefined') return undefined; // plain Node tests have no canvas
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  draw(canvas.getContext('2d')!, size);
  const texture = new CanvasTexture(canvas);
  texture.colorSpace = SRGBColorSpace;
  return texture;
}

function radialTexture(size: number, inner: number, stops: [number, string][]): Texture | undefined {
  return makeTexture(size, (ctx, s) => {
    const h = s / 2;
    const g = ctx.createRadialGradient(h, h, h * inner, h, h, h);
    for (const [at, color] of stops) g.addColorStop(at, color);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, s, s);
  });
}

export function getMarkAssets(): MarkAssets {
  if (shared) return shared;
  const groundGeo = new PlaneGeometry(1, 1);
  groundGeo.rotateX(-Math.PI / 2);
  shared = {
    glowTex: radialTexture(128, 0, [
      [0.0, 'rgba(255,255,255,1.0)'],
      [0.2, 'rgba(255,255,255,0.62)'],
      [0.48, 'rgba(255,255,255,0.18)'],
      [0.76, 'rgba(255,255,255,0.04)'],
      [1.0, 'rgba(255,255,255,0.0)'],
    ]),
    coreTex: radialTexture(64, 0, [
      [0.0, 'rgba(255,255,255,1.0)'],
      [0.28, 'rgba(255,255,255,0.88)'],
      [0.58, 'rgba(255,255,255,0.22)'],
      [1.0, 'rgba(255,255,255,0.0)'],
    ]),
    shadowTex: radialTexture(128, 0, [
      [0.0, 'rgba(8,10,14,0.8)'],
      [0.4, 'rgba(8,10,14,0.45)'],
      [0.72, 'rgba(8,10,14,0.12)'],
      [1.0, 'rgba(8,10,14,0.0)'],
    ]),
    ringTex: radialTexture(128, 0.72, [
      [0.0, 'rgba(255,255,255,0.0)'],
      [0.34, 'rgba(255,255,255,0.32)'],
      [0.55, 'rgba(255,255,255,1.0)'],
      [0.76, 'rgba(255,255,255,0.28)'],
      [1.0, 'rgba(255,255,255,0.0)'],
    ]),
    groundGeo,
  };
  return shared;
}

export function alignToNormal(object: Object3D, normal?: Vector3Tuple): void {
  if (!normal) {
    object.quaternion.identity();
    return;
  }
  object.quaternion.setFromUnitVectors(UP, new Vector3(...normal).normalize());
}

export function addGroundLayer(
  parent: Object3D,
  map: Texture | undefined,
  size: number,
  color: number,
  opacity: number,
  additive: boolean,
  offsetY: number,
  geometry = getMarkAssets().groundGeo,
): { mesh: Mesh; mat: MeshBasicMaterial } {
  const mat = new MeshBasicMaterial({
    map: map ?? null,
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    toneMapped: !additive,
    fog: !additive, // what glows is seen from any distance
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

/** Additive billboard sprite with optional minimum screen size (CSS px) so distant points stay crisp without shimmering. */
export function addGlowSprite(
  map: Texture | undefined,
  color: number,
  sx: number,
  sy: number,
  opacity: number,
  minPx = 0,
  farLift = 0,
): Sprite {
  const mat = new SpriteMaterial({
    map: map ?? null,
    color,
    transparent: true,
    opacity,
    depthWrite: false,
    depthTest: true,
    toneMapped: false,
    fog: false,
    blending: AdditiveBlending,
  });
  const sprite = new Sprite(mat);
  sprite.scale.set(sx, sy, 1);
  if (minPx > 0) {
    const viewSize = new Vector2();
    const pos = new Vector3();
    const quat = new Quaternion();
    const scale = new Vector3();
    // Runs right before WebGLRenderer computes modelViewMatrix; keeps depth test intact.
    sprite.onBeforeRender = (renderer, _scene, camera) => {
      sprite.matrixWorld.decompose(pos, quat, scale);
      const minAxis = Math.min(scale.x, scale.y);
      if (minAxis <= 0.0001) return;
      renderer.getSize(viewSize);
      const dist = camera.position.distanceTo(pos);
      const worldPerPx = (2 * dist) / (camera.projectionMatrix.elements[5] * Math.max(viewSize.y, 1));
      const mul = Math.max(1, (minPx * worldPerPx) / minAxis);
      if (mul > 1.001) {
        if (farLift > 0) pos.y += farLift * (mul - 1) * minAxis;
        scale.multiplyScalar(mul);
        sprite.matrixWorld.compose(pos, quat, scale);
      }
    };
  }
  return sprite;
}
