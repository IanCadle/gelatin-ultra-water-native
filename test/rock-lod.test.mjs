import test from 'node:test';
import assert from 'node:assert/strict';
import { isWasmLoaded, loadMeshletWasm } from '@gelatin/engine/wasm';
import { bankRockSink, buildForegroundRock, buildRockGeometry, buildRockLevels, composeTRS, rockLevel } from '../src/scene/terrain.js';

test('bank boulders and their smaller neighbours need bearing around the tilted base', () => {
  const { positions } = buildRockGeometry();
  const model = new Float32Array(16);
  // Both surfaces have identical height at the anchor. Only the bench
  // reaches far enough under the downhill side to seat the stone.
  const bench = x => .8 * (x - 4), wall = x => 2.5 * (x - 4);
  for (const r of [1, .53]) {
    const sy = .94 * r;
    composeTRS([4, .16 * r, -11], [.24, 1.5, .21], [1.14 * r, sy, r], model, 0);
    const seat = heightAt => bankRockSink(heightAt, positions, model, r, sy);
    assert.equal(seat(() => 0), 0);
    assert.equal(seat(wall), null);
    const sink = seat(bench);
    assert.ok(sink > 0 && sink <= .34 * sy);
    model[13] -= sink;
    assert.ok(Math.abs(seat(bench) ?? Infinity) < 1e-6);
  }
});

// Cluster packing can reorder faces and rotate the first corner. Keep the
// winding when matching each face to the original, full-resolution mesh.
function faces(indices, n) {
  const keys = [];
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    if (a < b && a < c) keys.push((a * n + b) * n + c);
    else if (b < c) keys.push((b * n + c) * n + a);
    else keys.push((c * n + a) * n + b);
  }
  return keys.sort((a, b) => a - b);
}

test('foreground basalt adds real relief and keeps every triangle of a single closed meshlet cut', () => {
  const mesh = buildForegroundRock();
  const { pool, levels } = buildRockLevels(mesh, { maxLodLevels: 1, autoLodLevels: false });
  const n = mesh.positions.length / 3;
  assert.equal(n, 35340);
  assert.equal(levels[0].count, 70676 * 3);
  assert.ok(mesh.normals.every(Number.isFinite));
  assert.ok(mesh.colors.every(Number.isFinite));
  assert.deepEqual(faces(pool.subarray(0, levels[0].count), n), faces(mesh.indices, n));
  const edges = new Set();
  for (let i = 0; i < levels[0].count; i += 3) {
    const a = pool[i], b = pool[i + 1], c = pool[i + 2];
    edges.add(a * n + b).add(b * n + c).add(c * n + a);
  }
  assert.equal(edges.size, levels[0].count);
  for (const edge of edges) assert.ok(edges.has((edge % n) * n + Math.floor(edge / n)));
});

function checkHierarchy() {
  const mesh = buildRockGeometry();
  const { pool, levels } = buildRockLevels(mesh);
  const n = mesh.positions.length / 3;
  assert.ok(pool instanceof Uint32Array && pool.every(index => index < n));
  assert.ok(levels.length > 1);
  assert.equal(levels[0].count, 8000 * 3);
  assert.equal(levels[0].error, 0);
  assert.deepEqual(faces(pool.subarray(0, levels[0].count), n), faces(mesh.indices, n));

  let offset = 0;
  for (const [i, { firstIndex, count, error }] of levels.entries()) {
    assert.equal(firstIndex, offset);
    assert.ok(count > 0 && count % 3 === 0);
    offset += count;
    // Every edge occurs once in each direction within this draw alone.
    const edges = new Set();
    for (let j = firstIndex; j < offset; j += 3) {
      const a = pool[j], b = pool[j + 1], c = pool[j + 2];
      assert.ok(a !== b && b !== c && c !== a);
      edges.add(a * n + b).add(b * n + c).add(c * n + a);
    }
    assert.equal(edges.size, count);
    for (const edge of edges) assert.ok(edges.has((edge % n) * n + Math.floor(edge / n)));

    if (!i) continue;
    assert.ok(count < levels[i - 1].count && error > levels[i - 1].error);
    // Motion through the 1.35–1.8 px band must retain the previous level
    // in either direction, even when the two backends choose different cuts.
    assert.equal(rockLevel(levels, 1.55 / error, i - 1), i - 1);
    assert.equal(rockLevel(levels, 1.55 / error, i), i);
    assert.ok(rockLevel(levels, 1.34 / error, i - 1) >= i);
    assert.ok(rockLevel(levels, 1.81 / error, i) < i);
  }
  assert.equal(offset, pool.length);
  const last = levels.length - 1;
  assert.equal(rockLevel(levels, 1e4, last), 0);
  assert.equal(rockLevel(levels, 1), last);
  for (const scale of [10, 25, 50, 100, 250, 500]) {
    const expected = levels.findLastIndex(level => level.error * scale <= 1.35);
    assert.equal(rockLevel(levels, scale), expected);
  }
}

// Loading the optional kernel registers it for the rest of this test process.
test('JavaScript rock levels preserve closed surfaces and stable projected detail', () => {
  assert.equal(isWasmLoaded().meshlet, false);
  checkHierarchy();
});

test('WASM rock levels preserve closed surfaces and stable projected detail', async t => {
  try {
    if (!await loadMeshletWasm()) return t.skip('Optional Gelatin meshlet kernel unavailable');
  } catch (error) {
    if (error.code === 'ENOENT') return t.skip('Gelatin source checkout has no built meshlet kernel');
    throw error;
  }
  assert.equal(isWasmLoaded().meshlet, true);
  checkHierarchy();
});
