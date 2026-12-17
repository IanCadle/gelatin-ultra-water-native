import test from 'node:test';
import assert from 'node:assert/strict';
import { CASCADE_LENGTHS, N, oceanFftShaders } from '../src/water/OceanSim.js';

const f = Math.fround;
const mul = ([r, i], [x, y]) => [f(f(r * x) - f(i * y)), f(f(r * y) + f(i * x))];

// Simulate a complex pair from either workgroup array with f32 rounding.
function butterfly(dst, i, m, a, b, c, d) {
  const sx = f(a[0] + c[0]), sy = f(a[1] + c[1]);
  const dx = f(a[0] - c[0]), dy = f(a[1] - c[1]);
  const tx = f(b[0] + d[0]), ty = f(b[1] + d[1]);
  const ix = f(d[1] - b[1]), iy = f(b[0] - d[0]);
  dst[i] = [f(sx + tx), f(sy + ty)];
  dst[i + m] = [f(dx + ix), f(dy + iy)];
  dst[i + m * 2] = [f(sx - tx), f(sy - ty)];
  dst[i + m * 3] = [f(dx - ix), f(dy - iy)];
}

function digitBase(t) {
  return ((t & 3) << 6) | ((t & 12) << 2) | ((t & 48) >> 2);
}

function radix4(src) {
  const sm = new Array(N);
  for (let t = 0; t < 64; t++) {
    butterfly(sm, digitBase(t), 1, src[t], src[t + 64], src[t + 128], src[t + 192]);
  }
  for (let m = 4; m <= 64; m <<= 2) {
    for (let t = 0; t < 64; t++) {
      const k = t & (m - 1), i = 4 * (t - k) + k;
      const angle = f(f(Math.PI / 2) * k / m);
      const w = [f(Math.cos(angle)), f(Math.sin(angle))];
      const w2 = mul(w, w), w3 = mul(w2, w);
      butterfly(sm, i, m, sm[i], mul(w, sm[i + m]), mul(w2, sm[i + 2 * m]), mul(w3, sm[i + 3 * m]));
    }
  }
  return sm;
}

function tile(x, y, c) {
  return c * N * N + ((y >> 4) * 16 + (x >> 4)) * 256 + (y & 15) * 16 + (x & 15);
}

test('64 disjoint butterflies per stage, three barriers per axis, no overlapping tiles across cascades', () => {
  assert.equal(N, 256);
  assert.equal(CASCADE_LENGTHS.length, 4);
  for (const m of [1, 4, 16, 64]) {
    const writes = new Uint8Array(N);
    for (let t = 0; t < 64; t++) {
      const k = t & (m - 1);
      const i = m === 1 ? digitBase(t) : 4 * (t - k) + k;
      for (let d = 0; d < 4; d++) writes[i + d * m]++;
    }
    assert.ok(writes.every(count => count === 1));
  }
  const cells = new Uint8Array(CASCADE_LENGTHS.length * N * N);
  for (let c = 0; c < CASCADE_LENGTHS.length; c++) {
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) cells[tile(x, y, c)]++;
  }
  assert.ok(cells.every(count => count === 1));
  for (const shader of Object.values(oceanFftShaders())) {
    assert.match(shader, /@workgroup_size\(64, 1, 1\)/);
    assert.equal(shader.match(/workgroupBarrier\(\)/g).length, 1);
    assert.match(shader, /for \(var m = 4u; m <= 64u; m <<= 2u\) \{\s*workgroupBarrier\(\)/);
  }
  for (const shader of Object.values(oceanFftShaders(2))) {
    assert.match(shader, /@workgroup_size\(256, 1, 1\)/);
    assert.match(shader, /s < 8u/);
    assert.doesNotMatch(shader, /stageWrite/);
  }
  assert.throws(() => oceanFftShaders(3), RangeError);
});

test('tiled 256² radix-4 inverse FFT matches direct double-precision inverse DFT in both channels', t => {
  // Dense reference uses neither butterfly indexing nor the tiled layout.
  const cos = Float64Array.from({ length: N }, (_, i) => Math.cos(2 * Math.PI * i / N));
  const sin = Float64Array.from({ length: N }, (_, i) => Math.sin(2 * Math.PI * i / N));
  function dft(src) {
    return Array.from({ length: N }, (_, j) => {
      let r = 0, i = 0;
      for (let k = 0; k < N; k++) {
        const p = (k * j) % N;
        r += src[k][0] * cos[p] - src[k][1] * sin[p];
        i += src[k][0] * sin[p] + src[k][1] * cos[p];
      }
      return [r, i];
    });
  }
  let state = 1337;
  const random = () => ((state = (Math.imul(state, 1664525) + 1013904223) >>> 0) / 4294967296 - .5);
  const tiled = new Array(N * N), reference = new Array(N * N);
  for (let y = 0; y < N; y++) {
    const row = Array.from({ length: N }, (_, x) => {
      const a = .08 / (1 + (x - 128) ** 2 + (y - 128) ** 2);
      return [f(a * random()), f(a * random())];
    });
    radix4(row).forEach((v, x) => { tiled[tile(x, y, 0)] = v; });
    dft(row).forEach((v, x) => { reference[y * N + x] = v; });
  }
  let peak = 0, error = 0;
  for (let x = 0; x < N; x++) {
    const actual = radix4(Array.from({ length: N }, (_, y) => tiled[tile(x, y, 0)]));
    const expected = dft(Array.from({ length: N }, (_, y) => reference[y * N + x]));
    for (let y = 0; y < N; y++) for (let i = 0; i < 2; i++) {
      peak = Math.max(peak, Math.abs(expected[y][i]));
      error = Math.max(error, Math.abs(actual[y][i] - expected[y][i]));
    }
  }
  t.diagnostic(`Peak ${peak}, max absolute error ${error}`);
  assert.ok(peak > .05 && error < 1e-6);
});
