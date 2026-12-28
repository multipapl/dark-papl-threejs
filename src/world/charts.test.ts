import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BoxGeometry, Group, Mesh, MeshStandardMaterial, Vector3 } from 'three';
import { growTree, isInside, layOut, LEAF, MARGIN } from './charts.ts';

function scene() {
  const stone = new MeshStandardMaterial();
  const [floor, wall, door] = [new Mesh(new BoxGeometry(10, 1, 8), stone), new Mesh(new BoxGeometry(1, 3, 8), stone), new Mesh(new BoxGeometry(2, 3, 0.2), stone)];
  wall.position.set(2, 2, 0);
  const mover = new Group().add(door);
  mover.position.set(-2, 2, 1);
  for (const part of [floor, wall, mover]) part.updateMatrixWorld(true);
  return { meshes: [floor, wall, door], mover, atlas: layOut([floor, wall, door], [mover]) };
}

test('every flat side has texels of its own, where the side is, and the meshes know where', () => {
  const { meshes, mover, atlas: { width, height, places, charts } } = scene();
  assert.ok(isInside(meshes[2], mover) && !isInside(meshes[0], mover));
  assert.equal(charts.length / 8, 18);
  const at = new Vector3();
  for (const mesh of meshes) {
    const { position, normal, uv1 } = mesh.geometry.attributes;
    for (let i = 0; i < position.count; i += 3) {
      // The middle of a triangle: the texel there has to lie near it and face the same way.
      const [u, v] = [0, 1].map((side) => [0, 1, 2].reduce((sum, k) => sum + uv1.array[(i + k) * 2 + side], 0) / 3);
      const texel = (Math.floor(v * height) * width + Math.floor(u * width)) * 4;
      at.set(0, 0, 0);
      for (const k of [0, 1, 2]) at.add(new Vector3().fromBufferAttribute(position, i + k).applyMatrix4(mesh.matrixWorld).divideScalar(3));
      assert.ok(at.distanceTo(new Vector3().fromArray(places, texel)) < 0.2);
      assert.equal(places[texel + 3] % 1, 0, 'a triangle covers it');
      const chart = places[texel + 3] * 8;
      assert.ok(new Vector3().fromBufferAttribute(normal, i).distanceTo(new Vector3().fromArray(charts, chart)) < 1e-6);
      assert.equal(charts[chart + 3], mesh === meshes[2] ? 0 : -1);
    }
  }
  assert.ok(MARGIN >= 2, 'the smooth reading takes in two texels to each side');
});

test('a walk through the tree meets all triangles from every corner, and what moves only after its sign', () => {
  const { atlas: { nodes, triangles } } = scene();
  const count = nodes.length / 64;
  for (let corner = 0; corner < 8; corner++) {
    const met: number[] = [];
    let signs = 0;
    for (let node = corner * count, steps = 0; node >= 0; steps++) {
      assert.ok(steps <= count);
      const kind = nodes[node * 8 + 3];
      if (kind < 0) signs++;
      if (kind <= 0) node++;
      else {
        const first = Math.floor(kind / (LEAF + 1));
        for (let i = 0; i < kind % (LEAF + 1); i++) met.push(first + i);
        assert.equal(signs, first + 1 > 24 ? 1 : 0);
        node = nodes[node * 8 + 7];
      }
    }
    assert.deepEqual(met.sort((a, b) => a - b), Array.from({ length: triangles.length / 16 }, (_, i) => i));
  }
  assert.equal(growTree([[], []], []).length, 0);
});
