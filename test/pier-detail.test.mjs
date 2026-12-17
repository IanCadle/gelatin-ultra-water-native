import test from 'node:test';
import assert from 'node:assert/strict';
import { createSpatialWorld } from '@gelatin/engine/sim';
import { buildPier, PIER_LIFT } from '../src/scene/pier.js';
import { islandHeight } from '../src/scene/islandHeight.js';
import { covePiles, pierFrame } from '../src/scene/cove.js';

test('pier detail stays deterministic and shares smooth edges within the draw budget', () => {
  const full = buildPier(islandHeight), proxy = buildPier(islandHeight, true);
  assert.deepEqual(full, buildPier(islandHeight));
  assert.ok(full.positions.length / 3 < 26664); // Previous flat-shaded pier
  assert.ok(full.indices.length / 3 < 26000);
  assert.ok(proxy.indices.length / 3 < 3808);
  for (const { x, z, r } of covePiles) {
    if (islandHeight(x, z) > 0) continue;
    let contact = 0;
    const { positions: p, normals: n } = full;
    for (let j = 0; j < p.length; j += 3) {
      if (p[j + 1] !== 0) continue;
      const dx = p[j] - x, dz = p[j + 2] - z;
      if (Math.abs(Math.hypot(dx, dz) - r) > 1e-5) continue;
      assert.ok((n[j] * dx + n[j + 2] * dz) / r > 0.9999);
      contact++;
    }
    assert.ok(contact >= 12, 'the waterline must follow the full pile radius');
  }
});

test('both pier meshes clear the measured Pier dive crests while the approach stays in the sand', () => {
  // GPU probe 1797548129885-6f56e23299. Highest water in mm, rounded up,
  // over 1,080 frames at fixed offsets ±1.28, ±1.1, ±.5 and 0 at t = i / 40.
  // The final measurement is at the ladder, 30 cm beyond the landing.
  const crest = [1, 1, 2, 475, 631, 572, 535, 493, 429, 343, 267, 192, 118, 72, 71,
    149, 331, 569, 705, 717, 789, 856, 861, 973, 1117, 1218, 1324, 1333, 1475, 1639,
    1650, 1610, 1669, 1492, 1577, 1601, 1852, 2044, 2023, 1815, 1739, 1742];
  const end = pierFrame(1);
  for (const simplified of [false, true]) {
    const { positions: p, indices } = buildPier(islandHeight, simplified);
    for (let j = 0; j < p.length; j += 3) {
      const x = p[j], y = p[j + 1], z = p[j + 2];
      // Piles with their barnacles and the ladder legs and steps extend
      // into the sea. The deck, stringers and knees must clear the crest.
      if (covePiles.some(q => Math.hypot(x - q.x, z - q.z) < q.r + .05)) continue;
      const across = (x - end.x) * end.nx + (z - end.z) * end.nz;
      const along = (z - end.z) * end.nx - (x - end.x) * end.nz;
      if (along > .24 && along < .36 && across > 0 && across < .69) continue;
      const i = Math.round((z - 124) * 40 / 39);
      const high = Math.max(...crest.slice(Math.max(0, i - 1), i + 2)) / 1000;
      assert.ok(y > high + .1, 'low timber around bay ' + i / 4);
    }
    const world = createSpatialWorld();
    try {
      world.addBody({ type: 'static', shape: 'trimesh', positions: p, indices });
      const points = Array.from({ length: 200 }, (_, i) => {
        const { x, z, nx, nz } = pierFrame((i + .5) / 200);
        return [x - .5 * nx, 5, z - .5 * nz];
      });
      const hits = world.raycastBatch(points, points.map(() => [0, -1, 0]), 5);
      assert.equal(hits.hitCount, points.length);
      const deck = Array.from(hits.distances, d => 5 - d);
      assert.ok(deck[0] <= islandHeight(points[0][0], points[0][2]));
      for (let i = 0; i < deck.length; i++) {
        const expected = 1.65 + 1.28 * Math.min(1, (i + .5) / 180);
        assert.ok(Math.abs(deck[i] - expected) < .008, 'board height ' + i);
      }
    } finally { world.dispose(); }
  }
});

test('horizontal grain follows the two end beams and last board across the pilings', () => {
  const { x, z, nx, nz } = pierFrame(1);
  const { positions: p, colors: c, indices } = buildPier(islandHeight);
  const timbers = new Set();
  for (let i = 0; i < indices.length; i += 3) {
    const tagged = c[3 * indices[i]] < 0;
    for (let j = i; j < i + 3; j++) {
      const k = 3 * indices[j];
      assert.equal(c[k] < 0, tagged, 'the grain direction must be constant across each face');
      if (!tagged) continue;
      const dx = p[k] - x, dz = p[k + 2] - z;
      const span = Math.abs(nx * dx + nz * dz);
      const along = nx * dz - nz * dx;
      if (span < 1.2) {
        assert.ok(span > 1.109 && span < 1.129);
        assert.ok(along > -.21 && along < 0);
        assert.ok(p[k + 1] > 1.55 + PIER_LIFT && p[k + 1] <= 1.65 + PIER_LIFT);
        timbers.add('board');
        continue;
      }
      assert.ok(Math.abs(along) < .131);
      assert.ok(p[k + 1] > 1.11 + PIER_LIFT && p[k + 1] < 1.55 + PIER_LIFT);
      assert.ok(Math.abs(span - 1.51) < 1e-5 || Math.abs(span - 1.55) < 1e-5);
      timbers.add(span.toFixed(2));
    }
  }
  assert.deepEqual(timbers, new Set(['1.51', '1.55', 'board']));
  assert.ok(buildPier(islandHeight, true).colors.every(v => v >= 0), 'mirror reads plain albedo');
});

test('rescue ring and submerged ladder retain their silhouettes in reflections', () => {
  const end = pierFrame(1);
  for (const simplified of [false, true]) {
    const { positions: p, colors: c } = buildPier(islandHeight, simplified);
    let ring = 0, canvas = 0, left = false, right = false;
    for (let j = 0; j < p.length; j += 3) {
      const x = p[j] - end.x, z = p[j + 2] - end.z;
      const cross = end.nx * x + end.nz * z, height = p[j + 1];
      const along = -end.nz * x + end.nx * z;
      if (c[j] > 3 * c[j + 1]) {
        const radius = Math.hypot(cross + 1.29, height - 1.91 - PIER_LIFT);
        assert.ok(radius > 0.22 && radius < 0.38 && along > 0.22 && along < 0.39);
        ring++;
      }
      // Torus material must stay out of the pier shader's wood and
      // polished-metal masks. Exclude the central mounting pin.
      const radius = Math.hypot(cross + 1.29, height - 1.91 - PIER_LIFT);
      if (Math.abs(Math.hypot(radius - .298, along - .305) - .074) < 1e-5 && c[j] <= 3 * c[j+1]) {
        assert.ok((c[j+1] - c[j+2]) / c[j+1] < .11 && c[j+2] <= c[j+1]);
        canvas++;
      }
      if (along > 0.26 && along < 0.34 && height < -1) {
        left ||= Math.abs(cross - 0.05) < 0.04;
        right ||= Math.abs(cross - 0.64) < 0.04;
      }
    }
    assert.ok(ring > 48 && canvas >= 20 && left && right);
  }
});

test('Gelatin rays meet the same twelve swim ladder treads and post faces in both passes', () => {
  const { x, z, nx, nz } = pierFrame(1);
  for (const simplified of [false, true]) {
    const { positions, indices } = buildPier(islandHeight, simplified);
    const world = createSpatialWorld();
    try {
      world.addBody({ type: 'static', shape: 'trimesh', positions, indices });
      const rays = Array.from({ length: 12 }, (_, i) => [.34, 2.65 - .32 * i, .3535]);
      rays.push([-1.29, 1.02, .2], [1.29, 1.02, .2]);
      const origins = rays.map(([u, y]) => [x + u * nx - nz, y, z + u * nz + nx]);
      const hits = world.raycastBatch(origins, rays.map(() => [nz, 0, -nx]), 1);
      assert.equal(hits.hitCount, rays.length);
      for (const [i, [, , depth]] of rays.entries()) {
        // The eight-sided reflection proxy inscribes the physical post.
        assert.ok(Math.abs(1 - hits.distances[i] - depth) < (i < 12 ? .001 : .016));
      }
    } finally { world.dispose(); }
  }
});
