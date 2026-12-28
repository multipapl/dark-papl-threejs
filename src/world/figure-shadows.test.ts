import assert from 'node:assert/strict';
import { test } from 'node:test';
import { packSquares } from './figure-shadows.ts';

test('the maps of fighters fill the square without lying on each other', () => {
  const sizes = [2048, 2048, 1024, 1024, 1024, 512, 512, 512, 512, 512, 512, 512, 512, 512];
  const corners = packSquares(sizes, 4096);
  sizes.forEach((size, i) => {
    const [x, y] = corners[i];
    assert.ok(x % size === 0 && y % size === 0 && x + size <= 4096 && y + size <= 4096, `${i} lies at ${x} ${y}`);
    corners.slice(0, i).forEach(([left, bottom], k) => {
      assert.ok(x >= left + sizes[k] || left >= x + size || y >= bottom + sizes[k] || bottom >= y + size, `${i} lies on ${k}`);
    });
  });
});
