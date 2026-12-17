import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTerrain } from '../src/scene/terrainGeometry.js';
import { ridgeRunoffVisibility } from '../src/scene/ridgeRunoff.js';
import { cellSize, runoff, side } from '../src/scene/ridgeRunoffData.js';

test('the erosion bake only shades exposed highland folds', () => {
  assert.equal(runoff.length, side * side);
  const { positions: p, indices } = buildTerrain();
  const sky = new Float32Array(p.length / 3);
  const darkened = [0, 0, 0];
  for (let i = 0; i < sky.length; ++i) {
    const x = p[3 * i], y = p[3 * i + 1], z = p[3 * i + 2];
    sky[i] = ridgeRunoffVisibility(x, y, z, 1);
    assert.ok(sky[i] >= 0.8 && sky[i] <= 1);
    assert.equal(ridgeRunoffVisibility(x, y, z, 0.45), 0.45);
    if (y <= 12) assert.equal(sky[i], 1);
    if (sky[i] < 0.96) {
      if (x > 150 && z > 90) darkened[0]++;
      if (x < -150 && z > 65) darkened[1]++;
      if (Math.abs(x) < 130 && z < 40) darkened[2]++;
    }
  }
  assert.ok(darkened.every(n => n > 100), 'expected channels on both horns and the rim');
  // A highland vertex can share a triangle with a much lower shoreline vertex.
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    if (Math.min(p[3 * a + 1], p[3 * b + 1], p[3 * c + 1]) <= 5) {
      assert.equal(sky[a] + sky[b] + sky[c], 3);
    }
  }
});

test('runoff is bilinear at irregular vertices and neutral outside the grid', () => {
  const half = (side - 1) / 2;
  const x = -100, z = -64;
  const i = (z / cellSize + half) * side + x / cellSize + half;
  const corners = [i, i + 1, i + side, i + side + 1].map(k => runoff.charCodeAt(k));
  assert.ok(new Set(corners).size > 1);
  const expected = 1 - 0.2 * corners.reduce((a, b) => a + b, 0) / (4 * 255);
  const center = ridgeRunoffVisibility(x + cellSize / 2, 80, z + cellSize / 2, 1);
  assert.ok(Math.abs(center - expected) < 1e-7);
  assert.equal(ridgeRunoffVisibility(side * cellSize, 20, 0, 0.95), 0.95);
});
