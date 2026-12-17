import assert from 'node:assert/strict';
import test from 'node:test';
import { computeVertexNormals } from '../src/scene/terrainGeometry.js';
import { buildValley, riverCenter, riverHalfWidth, valleyHeight } from '../src/scene/valley.js';
import { channel, LIP_HALF_WIDTH, LIP_LEVEL, splitHeadwaters, UPPER_REACH } from '../src/scene/headwaters.js';

const { positions: p, normals: n, colors, indices, heightAt, tiles, headwaters } = buildValley();

test('The upper river meets the complete 88-segment curtain and stays connected through the gorge', () => {
  const {vertices: v, indices: ix, columns, rows} = headwaters;
  const stride = 8 * (columns + 1);
  assert.equal(columns, 88);
  assert.equal(v[2], -UPPER_REACH);
  assert.equal(v.length, (rows + 1) * stride);
  assert.ok(v.every(Number.isFinite));
  assert.equal(ix.length, rows * columns * 6);
  for (let i = 0; i <= columns; i++) {
    const a = rows * stride + i * 8;
    assert.ok(Math.abs(v[a] - LIP_HALF_WIDTH * (2 * i / columns - 1)) < 1e-6);
    assert.equal(v[a + 1], LIP_LEVEL);
    assert.equal(v[a + 2], 0);
    assert.equal(v[a + 4], 0);
  }
  for (let i = 0; i < ix.length; i += 3) {
    const a = 8 * ix[i], b = 8 * ix[i + 1], c = 8 * ix[i + 2];
    assert.ok((v[b + 2] - v[a + 2]) * (v[c] - v[a]) - (v[b] - v[a]) * (v[c + 2] - v[a + 2]) > 0);
  }
  // Test the actual triangles, including between sampled cross sections.
  // The final bank segment runs into the sill boulders at x = ±4 m.
  for (let j = 0; j < rows; j++) {
    for (const column of [0, columns / 2, columns]) {
      const a = j * stride + 8 * column;
      assert.ok(v[a + 4] < v[a + stride + 4], 'downstream travel must advance');
      for (let k = 0; k < 16; k++) {
        const at = d => v[a+d] + (v[a+d+stride] - v[a+d]) * k / 16;
        const depth = at(1) - heightAt(at(0), at(2));
        if (column === columns / 2) assert.ok(depth > .22, 'blocked centre at ' + at(2));
        else if (j < rows - 1) assert.ok(depth < -.12, 'open bank at ' + at(2));
      }
    }
  }
});

test('The exposed lip uses short, nearly aligned triangles all the way to the bank foam', () => {
  const { vertices: v, columns, rows } = headwaters;
  const stride = (columns + 1) * 8;
  const pitch = 2 * LIP_HALF_WIDTH / columns;
  let checked = 0;
  for (let i = 0; i <= columns; i++) {
    const p = rows * stride + i * 8;
    if (Math.abs(v[p]) > 3.82) continue; // Full curtain coverage before the outer feather.
    const shift = Math.abs(v[p] - v[p - stride]);
    assert.ok(shift < pitch * .5, 'last row shifts by ' + shift + ' m at column ' + i);
    checked++;
  }
  assert.equal(checked, 85);
});

test('Foam reaches the lip at the channel speed across all 89 streamlines', () => {
  const { vertices: v, columns, rows } = headwaters;
  const stride = (columns + 1) * 8;
  // Follow the real channel through the last half metre. The buried bank
  // extension contracts here, while the river stays nearly straight.
  for (let j = rows - 2; j <= rows; j++) {
    const z = v[j * stride + 2], prevZ = v[(j - 1) * stride + 2];
    const c = channel(-z), prev = channel(-prevZ);
    for (let i = 0; i <= columns; i++) {
      const p = j * stride + i * 8;
      const dx = c.center - prev.center + (c.width - prev.width) * (2 * i / columns - 1);
      const seconds = Math.hypot(dx, c.level - prev.level, z - prevZ) / c.speed;
      const elapsed = v[p + 4] - v[p - stride + 4];
      assert.ok(Math.abs(elapsed - seconds) < 2e-5,
        'column ' + i + ' at z=' + z + ' took ' + elapsed + ' s instead of ' + seconds + ' s');
    }
  }
});

test('The upper water normals follow the tilted ledges in world space, including bends', () => {
  const {vertices: v, columns, rows} = headwaters;
  const stride = (columns + 1) * 8;
  let slanted = 0, steep = 0;
  for (let row = 1; row < rows; row++) for (let i = 1; i < columns; i++) {
    const k = row * stride + i * 8;
    const nx = -v[k + 6], nz = v[k + 5];
    if (Math.abs(nx) > .15) slanted++;
    if (nz > 1.2) steep++;
    for (const step of [8, stride]) {
      const delta = axis => v[k + step + axis] - v[k - step + axis];
      const dot = nx * delta(0) + delta(1) + nz * delta(2);
      assert.ok(Math.abs(dot) < 1e-6, 'gradient must be perpendicular to each mesh tangent');
    }
  }
  assert.ok(slanted > 200 && steep > 200);
});

test('Local rock wakes reshape flow without moving the upper water mesh or the seam', () => {
  const {vertices: v, columns, rows} = headwaters;
  const copy = v.slice();
  splitHeadwaters({...headwaters, vertices: copy}, [{x: 1.2, y: 16.17, z: -3.1, r: .77, sy: .84}]);
  assert.ok(copy.every(Number.isFinite));
  assert.notDeepEqual(copy, v);
  for (let i = 0; i < v.length; i += 8) {
    for (const j of [0, 1, 2, 4, 5, 6]) assert.equal(copy[i+j], v[i+j]);
    assert.ok(copy[i + 7] >= 0 && copy[i + 7] <= 1);
  }
  assert.deepEqual(copy.slice(rows * (columns + 1) * 8), v.slice(rows * (columns + 1) * 8));
});

test('Culling tiles have contiguous draw ranges and tight bounds including all shared edges', () => {
  assert.ok(tiles.length > 1);
  let cursor = 0;
  for (const { bounds, firstIndex, indexCount } of tiles) {
    assert.equal(firstIndex, cursor);
    assert.ok(indexCount > 0 && indexCount % 6 === 0);
    const expected = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (; cursor < firstIndex + indexCount; cursor++) {
      const start = 3 * indices[cursor];
      for (let axis = 0; axis < 3; axis++) {
        const value = p[start + axis];
        expected[axis] = Math.min(expected[axis], value);
        expected[axis + 3] = Math.max(expected[axis + 3], value);
      }
    }
    assert.deepEqual(bounds, expected);
  }
  assert.equal(cursor, indices.length);
});

test('Tile order preserves every original triangle and the exact row-major normals', () => {
  let cols = 1;
  while (p[3 * cols + 2] === p[2]) cols++;
  const rows = p.length / (3 * cols);
  const cells = (cols - 1) * (rows - 1);
  assert.equal(indices.length, cells * 6);
  const original = new Uint32Array(indices.length), visited = new Uint8Array(cells);
  for (let k = 0; k < indices.length; k += 6) {
    const a = indices[k], col = a % cols, row = Math.floor(a / cols);
    assert.ok(col < cols - 1 && row < rows - 1);
    const cell = row * (cols - 1) + col;
    assert.equal(visited[cell], 0);
    visited[cell] = 1;
    const c = a + cols;
    original.set([a, c, a + 1, a + 1, c, c + 1], cell * 6);
    for (let j = 0; j < 6; j++) assert.equal(indices[k + j], original[cell * 6 + j]);
  }
  assert.deepEqual(n, computeVertexNormals(p, original));
});

test('Valley geometry has upward winding, unit normals and finite linear colours', () => {
  assert.ok(p instanceof Float32Array && n instanceof Float32Array && colors instanceof Float32Array);
  assert.ok(indices instanceof Uint32Array);
  assert.equal(p.length, n.length);
  assert.equal(p.length, colors.length);
  assert.equal(indices.length % 3, 0);
  assert.ok(indices.length > 0 && indices.length <= 150000 * 3);
  assert.ok(p.every(Number.isFinite) && colors.every(c => c >= 0 && c <= 1));
  for (let i = 0; i < n.length; i += 3) {
    assert.ok(n[i + 1] > 0 && Math.abs(Math.hypot(n[i], n[i + 1], n[i + 2]) - 1) < 1e-5);
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = 3 * indices[i], b = 3 * indices[i + 1], c = 3 * indices[i + 2];
    const up = (p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2]);
    assert.ok(up > 0);
    if (!(i % 147)) {
      const x = (p[a] + p[b] + p[c]) / 3, z = (p[a + 2] + p[b + 2] + p[c + 2]) / 3;
      assert.ok(Math.abs(heightAt(x, z) - (p[a + 1] + p[b + 1] + p[c + 1]) / 3) < 1e-5);
    }
  }
});

test('the wet channel continues down the scoured face and fades before the shoulders', () => {
  let face = 0, banks = 0;
  for (let k = 0; k < p.length; k += 3) {
    const x = Math.abs(p[k]), y = p[k + 1], z = p[k + 2], wet = colors[k + 2];
    if (z <= 0) continue;
    if (x <= LIP_HALF_WIDTH - .7 && y > 1 && y < 15 && z < 1) {
      assert.ok(wet > .94);
      face++;
    }
    if (x >= LIP_HALF_WIDTH + 1 || z >= 1 || y < -.6) assert.equal(wet, 0);
    else if (wet > .01 && wet < .94 && x > 3.3) banks++;
  }
  assert.ok(face > 30 && banks > 4);
});

test('the submerged toe varies across the cliff while the sill stays level', () => {
  const toe = [];
  for (let i = -10; i <= 10; i++) {
    const x = i * .4;
    let z = 0;
    while (z < 1 && heightAt(x, z) > 0) z += .005;
    assert.ok(z > .18 && z < .9);
    toe.push(z);
  }
  assert.ok(Math.max(...toe) - Math.min(...toe) > .15);
});

test('the wet ledges stay below the lowest and slowest curtain trajectory', () => {
  // Include the lowest wave trough and both 28.2 cm layer offsets.
  // The longitudinal release speed is bounded below by 1.135 m/s.
  const origin = LIP_LEVEL - .061 - 2 * .282;
  for (let i = -40; i <= 40; i++) {
    for (let j = 0; j <= 100; j++) {
      const z = j / 100, y = origin - .5 * 9.81 * (z / 1.135) ** 2;
      assert.ok(heightAt(i / 10, z) < y);
    }
  }
});

test('The chute clears the face and lands in a deep pool between high shoulders', () => {
  for (const sample of [heightAt, valleyHeight]) {
    for (let x = -4; x <= 4; x += 0.25) {
      assert.equal(sample(x, 0), 15.5);
      assert.ok(sample(x, 1) < -2.5);
    }
    assert.ok(sample(0, 3) < -3 && sample(0, 3) > -5);
    for (const side of [-1, 1]) {
      assert.ok(sample(15 * side, -2) > 30);
      for (const z of [4, 8, 12, 16, 20]) {
        assert.ok(sample(12 * side, z) < 0);
        assert.ok(sample(19 * side, z) > 0);
      }
    }
    assert.ok(sample(6, 27) < 0);
  }
});

test('The shader centreline remains wet through the bends and banks rise close to its half width', () => {
  for (let z = 0; z <= 105; z += 0.25) {
    const t = Math.max(0, z - 20);
    assert.equal(riverCenter(z), 6 * Math.sin(t * 0.105) + 4 * Math.sin(t * 0.053));
    if (z < 30) continue;
    const x = riverCenter(z), width = riverHalfWidth(z);
    assert.ok(width >= 6 && width <= 10.1);
    assert.ok(heightAt(x, z) < -0.5 && heightAt(x, z) > -2.5);
    for (const side of [-1, 1]) {
      assert.ok(heightAt(x + side * (width - 1.6), z) < 0);
      assert.ok(heightAt(x + side * (width + 1.6), z) > 0);
    }
  }
});

test('Both sides of the falls have eroded vertical ribs and soil-bearing shelves', () => {
  for (const side of [-1, 1]) {
    let samples = 0, steep = 0, shelves = 0, east = 0, west = 0;
    for (let i = 0; i < p.length; i += 3) {
      const x = side * p[i], y = p[i + 1], z = p[i + 2];
      if (x < 6 || x > 15 || y < 3 || y > 21 || z < -2.6 || z > 4) continue;
      samples++;
      if (n[i + 1] < 0.25) steep++;
      if (n[i + 1] > 0.55) shelves++;
      if (n[i] > 0.4) east++;
      if (n[i] < -0.4) west++;
    }
    assert.ok(steep > samples * 0.45 && shelves > samples * 0.08);
    assert.ok(Math.min(east, west) > samples * 0.07, 'ribs should expose both side faces');
  }
});

test('Gravel aprons rise gradually from the river before the steep outer walls', () => {
  for (let z = 30; z < 105; z += 0.5) {
    for (const side of [-1, 1]) {
      const bank = riverCenter(z) + side * riverHalfWidth(z);
      const toe = heightAt(bank + side * 2, z);
      assert.ok(toe > 0 && toe < 1.85, 'no vertical cut at the waterline');
      assert.ok(heightAt(bank + side * 6, z) > toe);
    }
  }
});
