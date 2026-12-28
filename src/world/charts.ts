import { Box3, BufferAttribute, Mesh, MeshStandardMaterial, Vector3, type BufferGeometry, type Object3D } from 'three';

/**
 * A level laid out for its live light (`BounceLight`): every flat side of every thing gets a rectangle of texels on one picture, its chart, and
 * all triangles go into a tree that the card can walk through to find what a ray hits. No GPU here.
 */
const TEXELS = 4; // to a metre. The contact shadows of `Picture` do what is finer
const COARSE: Record<string, number> = { rock: 1, far: 0.08 }; // the same for materials of what nobody comes near to
export const MARGIN = 2; // texels around a chart that go on past its edge, as far as the smooth reading of the picture reaches
export const TILE = 16; // texels, the picture is worked on in such squares
export const LEAF = 2; // triangles

export type Atlas = {
  width: number;
  height: number;
  places: Float32Array; // for each texel where it is, and which chart it belongs to, half a one more where no triangle of that covers it, -1 for none
  charts: Float32Array; // 8 numbers: the way it faces, which of the movers it goes along with or -1, its colour, texels to a metre
  triangles: Float32Array; // 16 numbers: a corner, the two sides from there, and where the same are on the picture
  nodes: Float32Array; // 8 numbers, see `growTree`
  bounds: Box3; // of what people walk on and between
};

type Triangle = { corners: [Vector3, Vector3, Vector3]; at: number[][]; chart: number; box: Box3; middle: Vector3 };
type Chart = { normal: Vector3; corner: Vector3; right: Vector3; up: Vector3; from: number[]; size: number[]; density: number; mover: number; color: number[]; x: number; y: number };
type Tree = { box: Box3; axis: number; sides?: [Tree, Tree]; triangles?: Triangle[] };

/** Lays out these meshes. They get geometry of their own, with the place on the picture as `uv1`. Everything inside of `movers[i]` goes along with it. */
export function layOut(meshes: Mesh[], movers: Object3D[]): Atlas {
  const charts: Chart[] = [];
  const triangles: Triangle[][] = Array.from({ length: movers.length + 1 }, () => []); // what stands still comes first
  const bounds = new Box3();
  const finish: (() => void)[] = [];
  let lowest = Infinity; // of what somebody can stand on
  for (const mesh of meshes) {
    const mover = movers.findIndex((mover) => isInside(mesh, mover));
    const material = mesh.material as MeshStandardMaterial;
    const density = COARSE[material.name] ?? TEXELS;
    const near = !(material.name in COARSE);
    if (near) bounds.expandByObject(mesh);
    const geometry: BufferGeometry = (mesh.geometry = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry.clone());
    const { position } = geometry.attributes;
    const flip = mesh.matrixWorld.determinant() < 0;
    const own = new Map<string, Chart>();
    const uv = new Float32Array(position.count * 2);
    for (let i = 0; i < position.count; i += 3) {
      const corners = [0, 1, 2].map((k) => new Vector3().fromBufferAttribute(position, i + k).applyMatrix4(mesh.matrixWorld)) as Triangle['corners'];
      const normal = new Vector3().crossVectors(corners[1].clone().sub(corners[0]), corners[2].clone().sub(corners[0]));
      if (normal.lengthSq() < 1e-12) continue;
      normal.normalize();
      if (flip) normal.negate();
      if (near && normal.y > 0.7) lowest = Math.min(lowest, corners[0].y);
      const key = [...normal.toArray(), normal.dot(corners[0])].map((x) => Math.round(x * 200)).join();
      let chart = own.get(key);
      if (!chart) {
        const right = Math.abs(normal.y) > 0.999 ? new Vector3(1, 0, 0) : new Vector3(0, 1, 0).cross(normal).normalize();
        chart = { normal, corner: corners[0], right, up: normal.clone().cross(right).normalize(), from: [Infinity, Infinity], size: [-Infinity, -Infinity], density, mover, color: material.color.toArray(), x: 0, y: 0 };
        own.set(key, chart);
        charts.push(chart);
      }
      const { right, up, from, size } = chart;
      const at = corners.map((corner) => [corner.dot(right), corner.dot(up)]);
      for (const point of at) for (const side of [0, 1]) [from[side], size[side]] = [Math.min(from[side], point[side]), Math.max(size[side], point[side])];
      const box = new Box3().setFromPoints(corners);
      const [a, b, c] = flip ? [0, 2, 1] : [0, 1, 2]; // so that the front is where the light comes to
      triangles[mover + 1].push({ corners: [corners[a], corners[b], corners[c]], at: [at[a], at[b], at[c]], chart: charts.indexOf(chart), box, middle: box.getCenter(new Vector3()) });
      const used = chart;
      finish.push(() => at.forEach((point, k) => onPicture(used, point).forEach((x, side) => (uv[(i + k) * 2 + side] = x))));
    }
    geometry.setAttribute('uv1', new BufferAttribute(uv, 2));
  }
  for (const chart of charts) {
    const { from, size: end, density } = chart;
    const count = end.map((x, side) => Math.max(Math.ceil((x - from[side]) * density - 0.01), 1));
    chart.from = from.map((x, side) => (x + end[side] - count[side] / density) / 2); // in the middle, or the only texel of a thin bar would lie beside it
    chart.size = count.map((x) => x + 2 * MARGIN);
  }

  bounds.min.y = Math.max(bounds.min.y, lowest - 1);

  const [width, height] = pack(charts);
  for (const write of finish) write();
  for (const mesh of meshes) {
    const { uv1 } = mesh.geometry.attributes;
    for (let i = 0; i < uv1.count; i++) uv1.setXY(i, uv1.getX(i) / width, uv1.getY(i) / height);
  }

  const places = new Float32Array(width * height * 4).fill(-1);
  const place = new Vector3();
  charts.forEach(({ normal, corner, right, up, from, size, density, x, y }, index) => {
    for (let v = 0; v < size[1]; v++) {
      for (let u = 0; u < size[0]; u++) {
        place.copy(normal).multiplyScalar(corner.dot(normal)).addScaledVector(right, from[0] + (u + 0.5 - MARGIN) / density).addScaledVector(up, from[1] + (v + 0.5 - MARGIN) / density);
        places.set([place.x, place.y, place.z, index + 0.5], ((y + v) * width + x + u) * 4);
      }
    }
  });

  for (const { at, chart } of triangles.flat()) {
    const [a, b, c] = at.map((point) => onPicture(charts[chart], point));
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
    const [left, top, right, bottom] = [Math.min(a[0], b[0], c[0]), Math.min(a[1], b[1], c[1]), Math.max(a[0], b[0], c[0]), Math.max(a[1], b[1], c[1])];
    for (let y = Math.ceil(top - 0.5); y + 0.5 <= bottom; y++) {
      for (let x = Math.ceil(left - 0.5); x + 0.5 <= right; x++) {
        const sides = [[a, b], [b, c], [c, a]].map(([p, q]) => ((q[0] - p[0]) * (y + 0.5 - p[1]) - (q[1] - p[1]) * (x + 0.5 - p[0])) / area);
        if (sides.every((side) => side > -1e-6)) places[(y * width + x) * 4 + 3] = chart;
      }
    }
  }

  const ordered: Triangle[] = [];
  const nodes = growTree(triangles, ordered);
  const packed = ordered.flatMap(({ corners: [a, b, c], at, chart }) => {
    const [p, q, r] = at.map((point) => onPicture(charts[chart], point));
    return [...a.toArray(), p[0], ...b.clone().sub(a).toArray(), p[1], ...c.clone().sub(a).toArray(), chart, q[0] - p[0], q[1] - p[1], r[0] - p[0], r[1] - p[1]];
  });
  return {
    width, height, places, bounds, nodes, triangles: Float32Array.from(packed),
    charts: Float32Array.from(charts.flatMap(({ normal, mover, color, density }) => [...normal.toArray(), mover, ...color, density])),
  };
}

export function isInside(part: Object3D, parent: Object3D): boolean {
  for (let at: Object3D | null = part; at; at = at.parent) if (at === parent) return true;
  return false;
}

function onPicture({ x, y, from, density }: Chart, [u, v]: number[]): number[] {
  return [x + MARGIN + (u - from[0]) * density, y + MARGIN + (v - from[1]) * density];
}

/** Rows of charts, the tallest first, below a row of tiles that stays free for the sky. Returns the size of the picture, in whole tiles. */
function pack(charts: Chart[]): [number, number] {
  const area = charts.reduce((sum, { size: [w, h] }) => sum + w * h, 0);
  const whole = (size: number) => Math.ceil(size / TILE) * TILE;
  const width = whole(Math.max(Math.sqrt(area * 1.05), 64, ...charts.map(({ size }) => size[0])));
  let [x, y, row] = [0, TILE, 0];
  for (const chart of [...charts].sort((a, b) => b.size[1] - a.size[1])) {
    const [w, h] = chart.size;
    if (x + w > width) [x, y, row] = [0, y + row, 0];
    [chart.x, chart.y] = [x, y];
    x += w;
    row = Math.max(row, h);
  }
  return [width, whole(y + row)];
}

/**
 * The same trees eight times, for rays into each of the eight corners of space, so that they meet the nearer half first. A node is a box:
 * its low corner, then for a leaf its first triangle * (LEAF + 1) + how many, or 0; its high corner, then where to go on when the ray
 * misses it or is done with it, -1 at the end. A ray that hits the box goes on with the next node. Before each tree of
 * something that moves stands a node with -(which one + 1): from there on the ray starts elsewhere.
 */
export function growTree(groups: Triangle[][], ordered: Triangle[]): Float32Array {
  const trees = groups.map((triangles) => (triangles.length ? divide(triangles) : undefined));
  const firsts = new Map<Tree, number>();
  const nodes: number[][] = [];
  const write = (tree: Tree, corner: number) => {
    const { box, axis, sides, triangles } = tree;
    const node = [...box.min.toArray(), 0, ...box.max.toArray(), 0];
    nodes.push(node);
    if (triangles) {
      if (!firsts.has(tree)) firsts.set(tree, ordered.push(...triangles) - triangles.length);
      node[3] = firsts.get(tree)! * (LEAF + 1) + triangles.length;
    } else for (const side of (corner >> axis) & 1 ? [1, 0] : [0, 1]) write(sides![side], corner);
    node[7] = nodes.length;
  };
  const starts: number[] = [];
  for (let corner = 0; corner < 8; corner++) {
    starts.push(nodes.length);
    trees.forEach((tree, i) => {
      if (!tree) return;
      if (i) nodes.push([0, 0, 0, -i, 0, 0, 0, 0]);
      write(tree, corner);
    });
    // Whatever leads past the last node of this corner is the end.
    for (let i = starts[corner]; i < nodes.length; i++) if (nodes[i][7] === nodes.length) nodes[i][7] = -1;
  }
  return Float32Array.from(nodes.flat());
}

function divide(triangles: Triangle[]): Tree {
  const box = triangles.reduce((sum, triangle) => sum.union(triangle.box), new Box3());
  if (triangles.length <= LEAF) return { box, axis: 0, triangles };
  // Where the two halves have the least surface, so that few rays have to look into both.
  let best = { cost: Infinity, axis: 0, count: 0 };
  const sorted = [0, 1, 2].map((axis) => [...triangles].sort((a, b) => a.middle.getComponent(axis) - b.middle.getComponent(axis)));
  sorted.forEach((order, axis) => {
    const costs = new Array<number>(order.length).fill(0);
    const [left, right] = [new Box3(), new Box3()];
    for (let i = 1; i < order.length; i++) {
      costs[i] += surface(left.union(order[i - 1].box)) * i;
      costs[order.length - i] += surface(right.union(order[order.length - i].box)) * i;
    }
    for (let i = 1; i < order.length; i++) if (costs[i] < best.cost) best = { cost: costs[i], axis, count: i };
  });
  const order = sorted[best.axis];
  return { box, axis: best.axis, sides: [divide(order.slice(0, best.count)), divide(order.slice(best.count))] };
}

function surface(box: Box3): number {
  const { x, y, z } = box.getSize(new Vector3());
  return x * y + y * z + z * x;
}
