import test from 'node:test';
import assert from 'node:assert/strict';
import { CAUSTIC_SLICES, buildCausticGrid } from '../src/water/Caustics.js';
import { N } from '../src/water/OceanSim.js';

const f32 = Math.fround;

// The two one-dimensional lookups combine into the four bilinear taps.
// Round each weight before addition to match the original shader.
function cubic(i, f, width) {
  const w0 = f32((1 - f) ** 3 / 6);
  const w1 = f32((4 - 6 * f * f + 3 * f ** 3) / 6);
  const w2 = f32((1 + 3 * f + 3 * f * f - 3 * f ** 3) / 6);
  const w3 = f32(f ** 3 / 6);
  const g0 = f32(w0 + w1), g1 = f32(w2 + w3);
  const h0 = f32(f32(i - .5 + f32(w1 / g0)) / width);
  const h1 = f32(f32(i + 1.5 + f32(w3 / g1)) / width);
  return [h0, h1, g0, g1];
}

for (const slice of CAUSTIC_SLICES) {
  const { cells, margin } = slice;
  const span = cells + 2 * margin, cols = span + 1;
  const { verts, indices, lod } = buildCausticGrid(slice);

  test(`caustic mip ${lod} keeps the same cubic taps through both margins`, () => {
    const width = N >> lod;
    assert.equal(width, cells);
    assert.equal(verts.length, 2 * cols * cols);
    for (let k = 0; k < cols; k++) {
      const x = verts[k * 2];
      assert.equal(x, verts[k * cols * 2 + 1]);
      const i = f32(x + .5 * cells);
      const uv = f32((i + .5) / cells);
      const st = f32(f32(uv * width) - .5);
      const original = Math.floor(st);
      assert.equal(i, k - margin);
      assert.deepEqual(cubic(i, 0, cells), cubic(original, st - original, width));
    }
  });

  test(`caustic mip ${lod} tiles every quad once with the original winding and diagonal`, () => {
    assert.equal(indices.length, span * span * 6);
    assert.ok(indices.every(i => i < cols * cols));
    assert.equal(new Set(indices.subarray(0, 8 * 8 * 6)).size, 81);
    const seen = new Uint8Array(span * span);
    for (let k = 0; k < indices.length; k += 6) {
      const a = indices[k + 1], x = a % cols, y = Math.floor(a / cols);
      assert.ok(x < span && y < span);
      assert.equal(seen[x + y * span]++, 0);
      assert.equal(indices[k], a + cols);
      assert.equal(indices[k + 2], a + cols + 1);
      assert.equal(indices[k + 3], a);
      assert.equal(indices[k + 4], a + 1);
      assert.equal(indices[k + 5], a + cols + 1);
    }
    assert.ok(seen.every(n => n === 1));
  });
}

test('caustic grids reject mismatched mip sizes and fractional margins', () => {
  for (const cells of [N * 2, 96, .5]) assert.throws(() => buildCausticGrid({ cells, margin: 6 }), RangeError);
  assert.throws(() => buildCausticGrid({ cells: 128, margin: 6.5 }), RangeError);
});
