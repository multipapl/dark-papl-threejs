import {
  BoxGeometry, CustomBlending, FrontSide, GLSL3, InstancedBufferGeometry, MathUtils, Matrix4, Mesh, OrthographicCamera, PerspectiveCamera, Quaternion, Scene, ShaderMaterial, SkinnedMesh, SrcAlphaFactor, SrcColorFactor, Vector3, Vector4, ZeroFactor, Camera, Frustum, Sphere,
  type Object3D, type PointLight, type Texture, type WebGLRenderer,
} from 'three';
import { SHADOWS } from '../config.ts';
import { Painter, standIn } from './painter.ts';
import { edges, LAMPS, Layers, makeCells, makePack, paintDepth, type Patches, PLACE, SCREEN, sizeOf, SOFTER, turnTo } from './shadow-maps.ts';

/**
 * The shadows of whoever moves. Every fighter has a map of their own for every light that reaches them, just as large as they are, drawn anew in every
 * frame: a texel of it is finer than a pixel of the screen, so an edge glides with the body and does not jump from texel to texel.
 * All of them lie in one square, `ATLAS` texels wide, with smaller and smaller sizes for soft edges.
 * What is open of a light behind them is multiplied into what the still parts of the level leave open, so a shadow goes on inside the soft edge of another.
 */
const ATLAS = 8192;
const [LARGEST, SMALLEST] = [2048, 512]; // texels of a map
const SIZES = 5; // of each, half of the one before
const CELL = 16;
const TILES = 48; // maps at once
const FLESH = 0.17; // metres around a bone
const ROOM = 1.15; // times larger than the figure, and then it stays as it is while they fit: a map that moved with them would make the edge tremble
const SUN_REACH = 80; // metres a shadow is thrown by the sun

type Tile = { turn: Quaternion; middle: Vector3; half: number; size: number; seen: boolean };
type Wanted = { tile: Tile; parts: Mesh[]; slot: number; at: Vector3; near: number; far: number; reach: number; light: number; away: number };

const FRAGMENT = /* glsl */ `
  ${edges(CELL, CELL / 2, true)}
  ${PLACE}
  uniform mat4 turns[${TILES}]; // from the world to: right, up and away as the light sees it, from the middle of the map or from the lamp
  uniform vec4 shapes[${TILES}]; // half of its width in metres, or the tangent of half its angle, where its depth begins and ends, its texels
  uniform vec4 lights[${TILES}]; // where it lies in the atlas, which light, how large that is
  uniform highp usampler2D roughMap; // what the still parts leave open at every second pixel
  flat in int tile;
  ${[0, 1, 2, 3].map((i) => `layout(location = ${i}) out highp vec4 open${i};`).join('\n  ')}

  void main() {
    ivec2 at = ivec2(gl_FragCoord.xy);
    float ahead = texelFetch(aheadMap, at, 0).r;
    if (ahead == 0.0) discard;
    vec3 seen = placeAt(at, ahead), q = (turns[tile] * toWorld * vec4(seen, 1.0)).xyz;
    vec4 shape = shapes[tile], light = lights[tile];
    int slot = int(light.z);
    bool sun = slot == ${LAMPS};
    float past = q.z - shape.y;
    if (past < 0.0) discard;
    vec2 aside = abs(q.xy) / (sun ? 1.0 : q.z);
    if (max(aside.x, aside.y) > shape.x + (sun ? light.w * past : light.w / shape.y)) discard;
    // Nothing to hide where the level is in the way of the light, which is so for most of the lamps.
    ivec2 last = textureSize(roughMap, 0) - 1;
    uint lit = 0u;
    for (int i = 0; i < 4; i++) lit |= texelFetch(roughMap, min(at / 2 + ivec2(i & 1, i >> 1), last), 0)[slot >> 2];
    if ((lit >> uint((slot & 3) * 8) & 255u) == 0u) discard;
    vec3 n = mat3(turns[tile]) * (mat3(toWorld) * texelFetch(facingMap, at, 0).xyz);
    if (sun ? n.z > AWAY : dot(q, n) > AWAY * length(q)) discard; // the shadows of what stands still have made it dark

    float hidden = 0.0, covered = 0.0, limit = 1e9, least = pixelAt(seen);
    int level = ${SIZES - 1};
    for (int turn = 0; turn < 12; turn++) {
      ivec3 corner = ivec3(ivec2(light.xy) >> level, 0);
      int size = int(shape.w) >> level;
      Spot s;
      if (sun) {
        float texel = 2.0 * shape.x / float(size);
        s = sunSpot(corner, level, size, q.xy / texel + float(size) * 0.5, n, past, 1.0 / (shape.z - shape.y), texel, light.w, max(least, 2.5 * texel / float(1 << level)), BIAS);
      } else s = lampSpot(corner, level, size, 1 << level, shape.x, shape.y, shape.z, q, n, light.w, least, BIAS, vec2(0.0));
      if (look(s, 1.0, 0, level, hidden, covered, limit)) break;
    }
    float open = 1.0 - clamp(max(hidden, covered), 0.0, 1.0);
    if (open == 1.0) discard;
    vec4 all_[3] = vec4[3](vec4(1.0), vec4(1.0), vec4(1.0));
    all_[slot >> 2][slot & 3] = sqrt(open);
    open0 = all_[0];
    open1 = all_[1];
    open2 = all_[2];
    open3 = vec4(1.0);
  }`.replaceAll('BIAS', '0.0006'); // metres, for what the depths of both pictures cannot tell apart

const VERTEX = /* glsl */ `
  uniform mat4 turns[${TILES}];
  uniform vec4 shapes[${TILES}], lights[${TILES}];
  uniform float reaches[${TILES}];
  uniform mat4 toScreen;
  flat out int tile;
  void main() {
    tile = gl_InstanceID;
    vec4 shape = shapes[tile], light = lights[tile];
    bool sun = int(light.z) == ${LAMPS}, end = position.z > 0.0;
    float z = end ? reaches[tile] : shape.y;
    float wide = sun ? shape.x + light.w * (z - shape.y) : (shape.x + light.w / shape.y) * z;
    gl_Position = toScreen * vec4(transpose(mat3(turns[tile])) * (vec3(position.xy * 2.0 * wide, z) - turns[tile][3].xyz), 1.0);
    gl_Position.z = 0.0; // or it is cut off where it reaches past the camera or the farthest thing it sees
  }`;

const place = new Vector3();
const ball = new Sphere();

const low = new Vector3(), high = new Vector3(), point = new Vector3(), back = new Quaternion();
const NOWHERE = new Vector3(), UNTURNED = new Quaternion();
// Kept from frame to frame: a new object for every bone of everybody was half of all the garbage of the game.
const spots: number[] = [], seen: number[] = [];

/**
 * How far the parts of a figure reach, as somebody at `from` sees them who is turned by `back`: for each point x and y, how far away, and how much
 * larger it is, one after another in `out`. Returns how many numbers that are, what lies behind them is old.
 */
function outline(parts: Mesh[], from: Vector3, back: Quaternion, out: number[]): number {
  let end = 0;
  for (const part of parts) {
    if (part instanceof SkinnedMesh) {
      for (const bone of part.skeleton.bones) {
        place.setFromMatrixPosition(bone.matrixWorld).sub(from).applyQuaternion(back);
        out[end++] = place.x;
        out[end++] = place.y;
        out[end++] = -place.z;
        out[end++] = FLESH * part.matrixWorld.getMaxScaleOnAxis();
      }
      continue;
    }
    if (!part.geometry.boundingBox) part.geometry.computeBoundingBox();
    const { min, max } = part.geometry.boundingBox!;
    for (let i = 0; i < 8; i++) {
      place.set(i & 1 ? min.x : max.x, i & 2 ? min.y : max.y, i & 4 ? min.z : max.z).applyMatrix4(part.matrixWorld).sub(from).applyQuaternion(back);
      out[end++] = place.x;
      out[end++] = place.y;
      out[end++] = -place.z;
      out[end++] = 0.01;
    }
  }
  return end;
}

/** Puts squares into a larger one, each at a whole multiple of its own size. They have to come sorted, the largest first. */
export function packSquares(sizes: number[], side: number): [number, number][] {
  let used = 0; // in the smallest squares, along a curve that fills every square before it goes on to the next
  return sizes.map((size) => {
    let [x, y] = [0, 0];
    for (let bit = 0; 2 ** bit < side / SMALLEST; bit++) {
      x |= ((used >> (2 * bit)) & 1) << bit;
      y |= ((used >> (2 * bit + 1)) & 1) << bit;
    }
    used += (size / SMALLEST) ** 2;
    return [x * SMALLEST, y * SMALLEST];
  });
}

export class Figures {
  private renderer: WebGLRenderer;
  private patches: Patches;
  private work: Layers;
  private maps: Layers;
  private cells: Layers;
  private before: Layers;
  private packOf = makePack(0, 0, true);
  private cellsOf = makeCells(CELL);
  private painter = new Painter(paintDepth);
  private sunEye = new OrthographicCamera();
  private lampEye = new PerspectiveCamera();
  private tiles = new Map<string, Tile>();
  private shade = new ShaderMaterial({
    glslVersion: GLSL3,
    side: FrontSide, // `turns` mirror, so these are the far sides: one of them is there also for a camera inside
    depthTest: false,
    depthWrite: false,
    transparent: true,
    blending: CustomBlending, // times what is there
    blendSrc: ZeroFactor,
    blendDst: SrcColorFactor,
    blendSrcAlpha: ZeroFactor,
    blendDstAlpha: SrcAlphaFactor,
    uniforms: {
      ...SCREEN,
      roughMap: { value: null as Texture | null },
      shadowMaps: { value: null },
      shadowCells: { value: null },
      turns: { value: Array.from({ length: TILES }, () => new Matrix4()) },
      shapes: { value: Array.from({ length: TILES }, () => new Vector4()) },
      lights: { value: Array.from({ length: TILES }, () => new Vector4()) },
      reaches: { value: new Array<number>(TILES).fill(0) },
      toScreen: { value: new Matrix4() },
    },
    vertexShader: VERTEX,
    fragmentShader: FRAGMENT,
  });
  private boxes = new Mesh(new InstancedBufferGeometry(), this.shade);
  private stage = new Scene().add(this.boxes);
  private eye = new Camera();

  constructor(renderer: WebGLRenderer, patches: Patches) {
    this.renderer = renderer;
    this.patches = patches;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    this.work = new Layers(renderer, gl.DEPTH_COMPONENT16, ATLAS, 1);
    this.maps = new Layers(renderer, gl.RGBA16UI, ATLAS / 2, 1, { sizes: SIZES });
    this.cells = new Layers(renderer, gl.RGBA16UI, ATLAS / CELL, 1, { sizes: SIZES });
    this.before = new Layers(renderer, gl.RGBA16UI, ATLAS / CELL, 1);
    this.packOf.uniforms.from.value = this.work.texture;
    this.cellsOf.uniforms.maps.value = this.maps.texture;
    this.cellsOf.uniforms.finer.value = this.before.texture;
    this.shade.uniforms.shadowMaps.value = this.maps.texture;
    this.shade.uniforms.shadowCells.value = this.cells.texture;
    const box = new BoxGeometry();
    this.boxes.geometry.index = box.index;
    this.boxes.geometry.setAttribute('position', box.attributes.position);
    this.boxes.frustumCulled = false;
  }

  /** To compile its shaders ahead. */
  get standIns(): Mesh[] {
    return [...this.painter.standIns, ...[this.packOf, this.cellsOf, this.shade].map(standIn)];
  }

  /** `along` is the way of the sun, `sees` whether a lamp gets past the level to a place, `rough` what the level leaves open at every second pixel. The result goes into `open`. */
  render(parts: Mesh[], lamps: PointLight[], camera: PerspectiveCamera, along: Vector3, sees: (lamp: PointLight, point: Vector3) => boolean, rough: Texture, open: Layers): void {
    this.shade.uniforms.roughMap.value = rough;
    const { tiles } = this;
    for (const tile of tiles.values()) tile.seen = false;
    const wanted = this.want(parts, lamps, camera, along, sees);
    for (const [key, tile] of tiles) if (!tile.seen) tiles.delete(key);
    if (!wanted.length) return;
    this.draw(wanted);
    this.shade.uniforms.toScreen.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.throw_(wanted.length, open);
  }

  /** Draws their maps. */
  private draw(wanted: Wanted[]): void {
    const { renderer } = this;
    this.work.aim();
    renderer.clear(false, true, false);
    const { turns, shapes, lights, reaches } = this.shade.uniforms;
    const corners = packSquares(wanted.map(({ tile }) => tile.size), ATLAS);
    wanted.forEach(({ tile: { turn, half, size, middle }, parts, slot, at, near, far, reach, light }, i) => {
      const sun = slot === LAMPS;
      const eye = sun ? this.sunEye : this.lampEye;
      if (sun) Object.assign(this.sunEye, { left: -half, right: half, top: half, bottom: -half });
      else this.lampEye.fov = MathUtils.radToDeg(2 * Math.atan(half));
      Object.assign(eye, { near, far });
      eye.updateProjectionMatrix();
      eye.position.copy(sun ? middle : at);
      eye.quaternion.copy(turn);
      eye.updateMatrixWorld();
      const [left, bottom] = corners[i];
      this.work.aim({ left, bottom, across: size, up: size });
      this.painter.draw(renderer, parts, eye);
      turns.value[i].makeScale(1, 1, -1).multiply(eye.matrixWorldInverse);
      shapes.value[i].set(half, near, far, size);
      lights.value[i].set(left, bottom, slot, light);
      reaches.value[i] = reach;
    });

    const patches = wanted.map(({ tile: { size } }, i) => [...corners[i], size, size].map((at) => at / ATLAS));
    const { to } = this.cellsOf.uniforms;
    for (let size = 0; size < SIZES; size++) {
      this.packOf.uniforms.every.value = 2 ** size;
      this.maps.aim({ size });
      this.patches.paint(renderer, this.packOf, patches);
      to.value.setScalar(size ? ATLAS / CELL : 0);
      if (size) this.cells.copyTo(this.before, 0, size - 1);
      this.cells.aim({ size });
      this.patches.paint(renderer, this.cellsOf, patches);
    }
  }

  /** Works out the shadows behind them: a box over the screen for each, as far as it can reach. */
  private throw_(count: number, open: Layers): void {
    (this.boxes.geometry as InstancedBufferGeometry).instanceCount = count;
    open.aim();
    this.renderer.render(this.stage, this.eye);
  }

  /** Which figure needs a map for which light, the largest first. */
  private want(parts: Mesh[], lamps: PointLight[], camera: PerspectiveCamera, along: Vector3, sees: (lamp: PointLight, point: Vector3) => boolean): Wanted[] {
    const figures = new Map<Object3D, Mesh[]>();
    for (const part of parts) {
      let root: Object3D = part;
      while (root.parent?.parent && !root.userData.moves) root = root.parent; // what stands in the scene itself, or a door or a lift
      const own = figures.get(root);
      if (own) own.push(part);
      else figures.set(root, [part]);
    }
    const view = new Frustum().setFromProjectionMatrix(new Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse));
    const eye = new Vector3().setFromMatrixPosition(camera.matrixWorld);
    const pixel = (2 * camera.projectionMatrixInverse.elements[5]) / (SCREEN.aheadMap.value!.image as { height: number }).height;
    const sunTurn = turnTo(along, new Vector3(0, 1, 0));
    const lights = lamps.map((lamp) => lamp.getWorldPosition(new Vector3()));
    const wanted: Wanted[] = [];
    for (const [root, own] of figures) {
      low.setScalar(Infinity);
      high.setScalar(-Infinity);
      const end = outline(own, NOWHERE, UNTURNED, spots);
      for (let i = 0; i < end; i += 4) {
        const x = spots[i], y = spots[i + 1], z = -spots[i + 2], more = spots[i + 3];
        low.min(place.set(x - more, y - more, z - more));
        high.max(place.set(x + more, y + more, z + more));
      }
      const centre = low.clone().add(high).multiplyScalar(0.5);
      const radius = low.distanceTo(high) / 2;
      const away = Math.max(centre.distanceTo(eye) - radius / 2, 1);

      const add = (slot: number, at: Vector3, reach: number, light: number, lit?: () => boolean) => {
        const sun = slot === LAMPS;
        const way = sun ? along : centre.clone().sub(at).normalize();
        if (!shows(view, centre, radius, way, sun ? 12 : reach - centre.distanceTo(at)) || (lit && !lit())) return;
        const key = `${root.id} ${slot}`;
        let tile = tiles.get(key);
        // How large it is in this map, how near and how far.
        const measure = ({ turn, middle }: Tile) => {
          let wide = 0, near = Infinity, far = -Infinity;
          const end = outline(own, sun ? middle : at, back.copy(turn).invert(), seen);
          for (let i = 0; i < end; i += 4) {
            const z = seen[i + 2], more = seen[i + 3], aside = Math.max(Math.abs(seen[i]), Math.abs(seen[i + 1])) + more;
            near = Math.min(near, z - more);
            far = Math.max(far, z + more);
            wide = Math.max(wide, sun ? aside : aside / Math.max(z - more, 0.1));
          }
          return { wide, near: sun ? near : Math.max(near, 0.05), far };
        };
        let size = tile && measure(tile);
        if (!tile || size!.wide > tile.half || size!.wide < tile.half * 0.6) {
          tile = { turn: sun ? sunTurn.clone() : turnTo(way, new Vector3(0, Math.abs(way.y) > 0.9 ? 0 : 1, Math.abs(way.y) > 0.9 ? 1 : 0)), middle: centre.clone(), half: 0, size: tile?.size ?? 0, seen: true };
          size = measure(tile);
          tile.half = Math.min(size.wide * ROOM, 4); // more than that only when it stands around the lamp itself
          tiles.set(key, tile);
        }
        tile.seen = true;
        // On the floor behind them the light of a lamp has spread out more.
        const texels = (sun ? 2 * tile.half : 4 * tile.half * centre.distanceTo(at)) / (away * pixel * 0.35);
        if (!(texels < tile.size * 1.2 && texels > tile.size * 0.4)) tile.size = MathUtils.clamp(MathUtils.ceilPowerOfTwo(texels), SMALLEST, LARGEST);
        wanted.push({ tile, parts: own, slot, at, near: size!.near, far: size!.far, reach, light, away });
      };
      const { tiles } = this;
      add(LAMPS, centre, SUN_REACH, Math.tan(SHADOWS.sunSize / 2) * SOFTER);
      lamps.forEach((lamp, slot) => {
        const at = lights[slot];
        if (centre.distanceTo(at) - radius >= lamp.distance) return;
        add(slot, at, lamp.distance, sizeOf(lamp), () => {
          for (let i = 0; i < end; i += 12) if (sees(lamp, point.set(spots[i], spots[i + 1], -spots[i + 2]))) return true; // every third point
          return false;
        });
      });
    }
    // Whoever is farthest away gets a smaller map when there is no more room, and none if that does not help.
    wanted.sort((a, b) => a.away - b.away).splice(TILES);
    const sizes = wanted.map(({ tile }) => tile.size);
    for (let i = sizes.length - 1, left = ATLAS ** 2 - sizes.reduce((sum, size) => sum + size ** 2, 0); left < 0 && i >= 0; i--) {
      left += sizes[i] ** 2 - SMALLEST ** 2;
      sizes[i] = SMALLEST;
    }
    return wanted.map((one, i) => ({ ...one, tile: { ...one.tile, size: sizes[i] } })).sort((a, b) => b.tile.size - a.tile.size);
  }
}

/** Is it in the picture, or the shadow it throws some metres along the light? */
function shows(view: Frustum, centre: Vector3, radius: number, way: Vector3, reach: number): boolean {
  for (let far = 0; far <= Math.max(reach, 0); far += radius) {
    ball.set(place.copy(centre).addScaledVector(way, far), radius * (1 + far / 6));
    if (view.intersectsSphere(ball)) return true;
  }
  return false;
}
