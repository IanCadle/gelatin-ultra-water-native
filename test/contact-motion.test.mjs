import test from 'node:test';
import assert from 'node:assert/strict';
import { coveRocks } from '../src/scene/cove.js';
import { islandHeight } from '../src/scene/islandHeight.js';
import { buildRockGeometry, composeTRS, heroRock, placeRocks } from '../src/scene/terrain.js';
import { buildTerrain } from '../src/scene/terrainGeometry.js';
import { bakeRockField, bakeWavePaths } from '../src/water/rockField.js';
import { bakeShoreMapCpu, rockDome } from '../src/water/shoreMap.js';
import { WATER_FUNCS_WGSL } from '../src/water/waterWgsl.js';

// Match TerrainSystem's seed, order and transformations, including the draws
// for rocks outside this cove. Their random rotations advance the same stream.
function beachField() {
  const terrain = buildTerrain();
  let seed = 7;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  const spots = placeRocks(90, rand);
  spots.push({ ...heroRock, y: islandHeight(heroRock.x, heroRock.z) - 1.6, hero: true });
  for (const { x, z, r } of coveRocks) spots.push({ x, z, r, y: terrain.heightAt(x, z), local: true });
  const models = new Float32Array((spots.length + 1) * 16);
  spots.forEach((s, i) => {
    const rotation = [rand() * 0.6, rand() * Math.PI * 2, rand() * 0.6];
    const scale = s.hero ? [9, 6, 7.5] : s.local
      ? [s.r * 1.12, s.r * (0.83 + rand() * 0.29), s.r * 0.98]
      : [s.s * (0.8 + rand() * 0.6), s.s * (0.5 + rand() * 0.5), s.s * (0.8 + rand() * 0.6)];
    composeTRS([s.x, s.y, s.z], rotation, scale, models, (1 + i) * 16);
  });
  return bakeRockField({ ...buildRockGeometry(), models, spots, heroRock });
}

// All samples are inside both tiles. Use the uploaded texel centres but keep
// float32 CPU texels rather than quantizing them to the GPU half-float format.
function sampler(data, size, extent, centreZ = 0, layer = 0) {
  return (x, z, channel) => {
    const px = (x / extent + 0.5) * size - 0.5;
    const pz = ((z - centreZ) / extent + 0.5) * size - 0.5;
    const i = Math.floor(px), j = Math.floor(pz), u = px - i, v = pz - j;
    const a = 4 * (i + (j + layer * size) * size) + channel, b = a + size * 4;
    return (1 - v) * ((1 - u) * data[a] + u * data[a + 4]) + v * ((1 - u) * data[b] + u * data[b + 4]);
  };
}

function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// This is a primary-breaker stress test of the horizontal map, not a full
// renderer. Freeze group amplitude, omit FFT chop, secondary waves, noise,
// wakes and mesh LOD, and sweep the same incident phases in both cases.
function measure(map, field, current) {
  const shore = sampler(map.data, map.size, map.extent);
  const travel = sampler(map.travelData, map.size, map.extent);
  const rock = sampler(field, 256, 64, 144, 1);
  const path = sampler(field, 256, 64, 144, 3);
  const fx = -0.122, fz = -0.993, amp = 0.65, omega = 1.433;
  let maxGradient = 0, maxLag = 0;
  function point(x, z, phase) {
    const bed = shore(x, z, 0), depth = -bed;
    const k = omega / Math.sqrt(9.81 * Math.max(0.3, depth));
    const a = Math.min(amp * travel(x, z, 3) * smooth(-0.9, 0.5, depth), 0.42 * Math.max(0, depth) + 0.16);
    const rel = a / Math.max(0.05, depth);
    const pitch = Math.min((current ? .235 : .35) / (1.08 * k), 2 * a * smooth(0.16, 0.28, rel) * (1 - smooth(0.4, 0.6, rel)));
    const q = current
      ? Math.min(.58 - 1.08 * pitch * k, a * Math.hypot(k, 1 / Math.max(.55, depth)))
      : Math.min(.85 - 1.08 * pitch * k, a * k * 8);
    let ph = omega * travel(x, z, 0) + phase;
    if (current) {
      const lag = omega * path(x, z, 0) / Math.sqrt(9.81 * Math.max(0.65, depth));
      ph -= lag;
      maxLag = Math.max(maxLag, lag);
      // The path gradient steers fragment normals and foam, not vertices.
      maxGradient = Math.max(maxGradient, Math.hypot(path(x, z, 1), path(x, z, 2)));
    }
    const orbit = q * Math.sin(ph) / k + pitch * (0.5 + 0.5 * Math.cos(ph)) ** 6;
    const offset = orbit * (1 - 0.79 * rock(x, z, 3)) * (1 - 0.96 * smooth(-0.54, 0.025, bed));
    let dx = offset * travel(x, z, 1), dz = offset * travel(x, z, 2);
    let nx = rock(x, z, 0), nz = rock(x, z, 1);
    if (!current) {
      const norm = Math.max(0.001, Math.hypot(nx, nz));
      nx /= norm;
      nz /= norm;
    }
    const d = rock(x, z, 2), gap = Math.max(0, d);
    const wall = 1 - smooth(0, current ? 2.1 : 2.5, gap);
    const dot = nx * fx + nz * fz, face = Math.min(1, Math.max(0, -dot));
    const tx = fx - nx * dot, tz = fz - nz * dot;
    if (current) {
      const taper = smooth(0, 5, gap), bend = 0.14 * wall * face * smooth(0, 0.75, gap);
      dx = dx * taper + tx * bend;
      dz = dz * taper + tz * bend;
    } else {
      // Control from 9569bde. Project on the nearest face and push any
      // remaining penetration out of the rock after each orbit.
      const vn = dx * nx + dz * nz;
      dx += (tx * face * amp * 0.56 - nx * vn) * wall;
      dz += (tz * face * amp * 0.56 - nz * vn) * wall;
      if (d >= 0 && gap < Math.hypot(dx, dz) + 0.13) {
        const ex = x + dx, ez = z + dz, end = rock(ex, ez, 2);
        if (end < 0) {
          dx += rock(ex, ez, 0) * (0.015 - end);
          dz += rock(ex, ez, 1) * (0.015 - end);
        }
      }
    }
    return [x + dx, z + dz];
  }

  // Sample the signed area ratio of the forward-difference triangle
  // at each water-side grid vertex within four metres of either stack.
  const h = 0.2;
  let folds = 0, samples = 0, minimum = Infinity;
  for (let i = 0; i <= 95; i++) for (let j = 0; j <= 80; j++) {
    const x = -18 + i * h, z = 134 + j * h, gap = rock(x, z, 2);
    if (gap < 0 || gap > 4) continue;
    for (let s = 0; s < 16; s++) {
      const phase = s * 0.4;
      const [a, b] = point(x, z, phase);
      const [c, d] = point(x + h, z, phase);
      const [e, f] = point(x, z + h, phase);
      const ratio = ((c - a) * (f - b) - (d - b) * (e - a)) / (h * h);
      minimum = Math.min(minimum, ratio);
      if (ratio <= 0) folds++;
      samples++;
    }
  }
  return { samples, folds, minimum, maxGradient, maxLag };
}

test('Beach walk primary swell keeps forward triangles facing up at rock contacts', t => {
  // The CPU reference below is deliberately limited. Revisit it if the
  // WGSL starts using path gradients for horizontal displacement as well.
  assert.match(WATER_FUNCS_WGSL, /offset = offset \* smoothstep\(0\.0, 5\.0, gap\)/);
  assert.match(WATER_FUNCS_WGSL, /let phase = noisePhase - path\.x;/);
  assert.match(WATER_FUNCS_WGSL, /response\.flow \+= path\.yz/);
  const map = bakeShoreMapCpu(islandHeight, 1800, 512, rockDome(heroRock));
  const raw = beachField();
  const before = measure(map, raw, false);
  const after = measure(map, bakeWavePaths(raw), true);
  t.diagnostic(JSON.stringify({ before, after }));
  assert.equal(before.samples, after.samples);
  assert.ok(before.samples > 70000 && before.folds > 500, 'the old projection must reproduce folds');
  assert.ok(after.maxGradient > 0.1 && after.maxGradient <= Math.SQRT2 && after.maxLag > 0.1);
  assert.equal(after.folds, 0);
  assert.ok(after.minimum > 0);
});

test('two aligned shore trains preserve spacing and the normal follows their combined displacement', () => {
  // Freeze the local bed, wave group and footprint as the fragment shader
  // does. Varying phase sweeps all positions on both sides of the lip.
  const wgsl = WATER_FUNCS_WGSL;
  assert.equal(wgsl.match(/orbitCompression\(a0, k0, depth, 0\.58 - 1\.08 \* pitch \* k0\)/g)?.length, 2);
  assert.equal(wgsl.match(/orbitCompression\(a1, k1, depth, 0\.19\)/g)?.length, 2);
  assert.match(wgsl, /orbitScale \* \(compression0 \+ bl1 \* qak1 \* cos1\)/);
  assert.match(wgsl, /\(1\.0 - sheet\) \* rise/);
  const k = .36, j = k / Math.sqrt(.61), pitch = .235 / (1.08 * k);
  const q = .58 - 1.08 * pitch * k, r = .19;
  const c = a => .5 + .5 * Math.cos(a);
  const rise = (a, b) => 1.6 * (.82 * k * c(a) ** .6 * Math.sin(a) + .39 * j * c(b) ** .6 * Math.sin(b));
  for (const scale of [0, .5, 1]) {
    for (let i = 0; i < 128; i++) for (let n = 0; n < 32; n++) {
      const a = i * Math.PI / 64, b = n * Math.PI / 16;
      const jacobian = 1 - scale * (q * Math.cos(a) - 3 * pitch * k * c(a) ** 5 * Math.sin(a) + r * Math.cos(b));
      assert.ok(jacobian >= .23);
      function point(s) {
        const f = a - s * k, g = b - s * j;
        return [s + scale * (q * Math.sin(f) / k + pitch * c(f) ** 6 + r * Math.sin(g) / j),
          .82 * (2 * c(f) ** 1.6 - .78) + .39 * (2 * c(g) ** 1.6 - .78)];
      }
      const [x0, y0] = point(-1e-4), [x1, y1] = point(1e-4);
      assert.ok(Math.abs(rise(a, b) / jacobian - (y1 - y0) / (x1 - x0)) < 1e-6);
    }
  }
});
