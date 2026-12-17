import test from 'node:test';
import assert from 'node:assert/strict';
import { mat4 } from '@gelatin/engine/core';
import { extractFrustumPlanesRZ } from '../src/engine/frustum.js';
import { buildPebbles } from '../src/scene/pebbles.js';
import { BEACH_WALK_SECONDS, trackPose } from '../src/scene/routes.js';
import { drawPebbleTiles } from '../src/scene/terrain.js';
import { buildTerrain } from '../src/scene/terrainGeometry.js';
import { buildValley } from '../src/scene/valley.js';

// Verify complete solids in the actual draw order. Each stone is a contiguous
// run of vertex indices, beginning with the pole directly under its centre.
function checkBed({ positions: p, normals: n, colors, indices, tiles }, heightAt) {
  assert.equal(n.length, p.length);
  assert.equal(colors.length, p.length);
  assert.ok(colors.every(v => v > 0 && v <= 1));
  const stones = [];
  const stride = p.length / 3;
  let next = 0, lastVertex = -1;
  for (const { firstIndex, indexCount, bounds } of tiles) {
    assert.equal(firstIndex, next);
    assert.ok(indexCount > 0 && indexCount % 3 === 0);
    next += indexCount;
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    const edges = new Set();
    function pair(a, b) {
      if (edges.delete(b * stride + a)) return;
      assert.ok(!edges.has(a * stride + b));
      edges.add(a * stride + b);
    }
    let start = lastVertex + 1, sides = 0;
    for (let i = firstIndex; i < next; i += 3) {
      const a = indices[i], b = indices[i + 1], c = indices[i + 2];
      assert.ok(Math.min(a, b, c) >= start && Math.max(a, b, c) < stride);
      pair(a, b); pair(b, c); pair(c, a);
      lastVertex = Math.max(lastVertex, a, b, c);

      const u = 3 * a, v = 3 * b, w = 3 * c;
      if (a === start) {
        // Every edge joined to the underside pole must stay buried even if
        // the stone straddles two differently sloped terrain triangles.
        for (const k of [v, w]) assert.ok(p[k + 1] < heightAt(p[k], p[k + 2]), 'exposed bottom rim');
        sides++;
      }
      const ux = p[v] - p[u], uy = p[v + 1] - p[u + 1], uz = p[v + 2] - p[u + 2];
      const vx = p[w] - p[u], vy = p[w + 1] - p[u + 1], vz = p[w + 2] - p[u + 2];
      const facing = (uy * vz - uz * vy) * (n[u] + n[v] + n[w])
        + (uz * vx - ux * vz) * (n[u + 1] + n[v + 1] + n[w + 1])
        + (ux * vy - uy * vx) * (n[u + 2] + n[v + 2] + n[w + 2]);
      assert.ok(facing > 0, 'triangle degeneracy or inconsistent winding');

      if (edges.size) continue;
      const x = p[3 * start], z = p[3 * start + 2];
      const y = heightAt(x, z);
      assert.ok(p[3 * start + 1] < y, 'stone must enter the rendered bed');
      let rise = 0, radius = 0, tint = 0;
      for (let k = 3 * start; k <= 3 * lastVertex; k += 3) {
        for (let d = 0; d < 3; d++) {
          box[d] = Math.min(box[d], p[k + d]);
          box[d + 3] = Math.max(box[d + 3], p[k + d]);
        }
        assert.ok(Math.abs(Math.hypot(n[k], n[k + 1], n[k + 2]) - 1) < 1e-5);
        radius = Math.max(radius, Math.hypot(p[k] - x, p[k + 2] - z));
        rise = Math.max(rise, p[k + 1] - heightAt(p[k], p[k + 2]));
        tint = Math.max(tint, colors[k]);
      }
      assert.ok(rise > 0.2 * radius && radius > 0.005 && radius < 0.33);
      assert.ok(tint > 2 * colors[3 * start], 'buried edges darken towards the bed');
      const k = 3 * lastVertex;
      const centre = p[k + 1] - heightAt(p[k], p[k + 2]);
      stones.push({ x, y, z, radius, rise, sides, centre, start, vertices: lastVertex - start + 1 });
      sides = 0;
      start = lastVertex + 1;
    }
    assert.equal(edges.size, 0, 'no open seams or stones split across draws');
    assert.deepEqual(box, bounds, 'tight bounds in uploaded precision');
  }
  assert.equal(next, indices.length);
  assert.equal(lastVertex + 1, stride);
  return stones;
}

function bytes(mesh) {
  return mesh.positions.byteLength + mesh.colors.byteLength + mesh.normals.byteLength + mesh.indices.byteLength;
}

test('Closed shingle and cobbles sit on the beach, lagoon, pier and reef triangles', () => {
  const { heightAt } = buildTerrain();
  const mesh = buildPebbles(heightAt);
  assert.ok(bytes(mesh) < 7.75 * 1024 ** 2);
  const stones = checkBed(mesh, heightAt);
  assert.ok(stones.filter(p => p.y > 0 && p.radius < 0.05).length > 350);
  assert.ok(stones.filter(p => p.x < -10 && p.z > 141 && p.z < 167 && p.rise > 0.075).length > 80);
  assert.ok(stones.filter(p => p.x > 13 && p.x < 22 && p.z > 161 && p.z < 169 && p.rise > 0.075).length > 40);
  assert.ok(stones.filter(p => Math.abs(p.x) < 2 && p.z > 241 && p.z < 246 && p.rise > 0.075).length > 15);
  const pier = stones.filter(p => Math.hypot(p.x - 18, p.z - 165) < 2.4 && p.radius > 0.09);
  const reef = stones.filter(p => Math.abs(p.x) < 3.75 && Math.abs(p.z - 243) < 3.7 && p.radius > 0.09);
  // An oblique fracture moves the highest point onto the shoulder of
  // some cobbles. Retain both the broken and the water-rounded profiles.
  for (const bed of [pier, reef]) {
    const broken = bed.filter(p => p.rise - p.centre > 0.04 * p.radius);
    assert.ok(broken.length > 0.23 * bed.length && broken.length < 0.73 * bed.length);
  }
  const fines = stones.filter(p => p.sides === 6 && p.x > 16 && p.x < 19 && p.z > 162 && p.z < 165.5);
  assert.ok(fines.length >= 40 && fines.every(p => p.y < 0), 'small gravel settles in the pier scour');
  assert.ok(pier.length > 25 && pier.every(p => p.sides >= 24));
  assert.ok(reef.length > 60 && reef.every(p => p.sides >= 16));
  const wash = stones.filter(p => p.x > -19 && p.x < -9 && p.z > 131 && p.z < 138 && p.radius > 0.034);
  assert.ok(wash.length > 20 && wash.every(p => p.sides >= 12));
  // The walk passes within a few metres of this shingle. Preserve the
  // low fractured crowns and the variety of stone thicknesses.
  const heights = wash.map(p => p.rise / p.radius);
  assert.ok(Math.max(...heights) < 0.60, 'a domed cobble is sitting on top of the sand');
  assert.ok(Math.max(...heights) - Math.min(...heights) > 0.16, 'overly uniform beach pebbles');
  // The lip of an eroded valve rises around a shallow hollow. Verify the
  // three pockets against the rendered terrain, including their burial.
  const shells = stones.filter(p => p.y > 0.12 && p.y < 0.45 && p.rise - p.centre > 0.11 * p.radius);
  for (const [x, z] of [[-32, 132.4], [-14, 132.9], [-10, 132]]) {
    const pocket = shells.filter(p => Math.abs(p.x - x) < 1 && Math.abs(p.z - z) < 0.75);
    assert.ok(pocket.length >= 6 && pocket.every(p => p.centre > 0));
  }
  // The smallest grains have one buried pentagonal ring. Distinguish
  // them from the old two-ring chips when accounting for the new bands.
  const tide = stones.filter(p => p.vertices === 7 || p.sides === 7 || p.sides === 18);
  const triangles = tide.reduce((sum, p) => sum + 2 * p.vertices - 4, 0);
  assert.ok(triangles <= 85000, 'tide marks must fit the close-range detail budget');
  assert.ok(mesh.indices.length / 3 - triangles <= 172000, 'base shingle grew outside the beach');
  assert.ok(tide.every(p => p.y > 0.02 && p.y < 0.6 && p.z > 127 && p.z < 138));
  for (let x = -36; x < 12; x += 6) {
    const patch = tide.filter(p => p.x >= x && p.x < x + 6);
    assert.ok(patch.filter(p => p.vertices === 7).length > 140, 'missing mineral grains');
    assert.ok(patch.filter(p => p.sides === 7).length > 65, 'missing coarse fragments');
    assert.ok(patch.filter(p => p.sides === 18).length >= 8, 'missing fluted shells');
  }
  // Measure alternating ridges on the inside of the valve, compensating
  // for the slope of the beach. A painted stripe alone cannot pass.
  for (const shell of tide.filter(p => p.sides === 18)) {
    let relief = 0;
    for (let i = 0; i < shell.sides; i++) {
      const k = 3 * (shell.start + shell.vertices - 1 - shell.sides + i);
      const p = mesh.positions;
      relief += (i % 2 ? 1 : -1) * (p[k + 1] - heightAt(p[k], p[k + 2]));
    }
    assert.ok(relief > 0.25 * shell.radius && shell.centre > 0);
  }
});

test('narrow tide strips cull more gravel without fragmenting visible draws', () => {
  const { positions, indices, tiles } = buildPebbles(buildTerrain().heightAt);
  // Rejoin the strips into their original 10 m cells using the first
  // stone's centre. Both layouts submit the same underlying index buffer.
  const coarse = [];
  for (const tile of tiles) {
    const i = 3 * indices[tile.firstIndex];
    const cell = Math.floor(positions[i] / 10) + 128 * Math.floor(positions[i + 2] / 10);
    if (coarse.at(-1)?.cell !== cell) {
      coarse.push({ cell, ...tile, bounds: tile.bounds.slice() });
      continue;
    }
    const group = coarse.at(-1);
    group.indexCount += tile.indexCount;
    for (let j = 0; j < 6; j++) {
      group.bounds[j] = (j < 3 ? Math.min : Math.max)(group.bounds[j], tile.bounds[j]);
    }
  }
  const vp = new Float32Array(16), view = vp.slice(), projection = vp.slice();
  mat4.perspectiveReversedZ(50 * Math.PI / 180, 16 / 9, 0.12, 80000, projection);
  function measure(layout, shots) {
    let triangles = 0, calls = 0;
    const pass = { drawIndexed(count) { triangles += count / 3; calls++; } };
    for (const { eye, target } of shots) {
      mat4.lookAt(eye, target, [0, 1, 0], view);
      mat4.multiply(projection, view, vp);
      drawPebbleTiles(pass, extractFrustumPlanesRZ(vp), { tiles: layout, firstIndex: 0, baseVertex: 0 }, false);
    }
    return { triangles, calls };
  }
  const impact = [{ eye: [-13.9, 2.8, 143.6], target: [-13.6, 0.5, 137.5] }];
  const walk = Array.from({ length: BEACH_WALK_SECONDS }, (_, t) => trackPose('Beach walk', t));
  for (const [shots, limit] of [[impact, 0.85], [walk, 0.97]]) {
    const before = measure(coarse, shots), after = measure(tiles, shots);
    assert.ok(after.triangles > 0 && after.triangles < before.triangles * limit);
    assert.ok(after.calls <= before.calls + 2 * shots.length);
  }
});

test('The river point bar and plunge pool contain grounded gravel above and below water', () => {
  const { heightAt } = buildValley();
  const mesh = buildPebbles(heightAt, true);
  assert.ok(bytes(mesh) < 2 * 1024 ** 2);
  const stones = checkBed(mesh, heightAt);
  const bend = stones.filter(p => p.z > 54 && p.z < 63 && p.x > 0);
  assert.ok(bend.filter(p => p.y < 0).length > 85 && bend.filter(p => p.y > 0).length > 60);
  assert.ok(stones.filter(p => p.z < 24 && p.radius > 0.1).length > 75);
  assert.ok(stones.filter(p => p.z > 65 && p.z < 76 && p.x < -5).length > 200);
  assert.ok(stones.filter(p => p.y > 0).length > 110);
});

test('Contact masks stay aligned to both dive beds without changing wave paths or geometry', () => {
  const { heightAt } = buildTerrain();
  const size = 256, stride = size * size * 4;
  const field = new Float32Array(4 * stride);
  for (let i = 0; i < field.length; i++) if (i < 2 * stride || i % 4 !== 3) field[i] = i;
  const mesh = buildPebbles(heightAt, false, field);
  assert.deepEqual(mesh, buildPebbles(heightAt));
  for (let i = 0; i < field.length; i++) if (i < 2 * stride || i % 4 !== 3) assert.equal(field[i], i);
  for (const [layer, x, z] of [[2, 18, 165], [3, 0, 243]]) {
    const alpha = (i, j) => field[layer * stride + (j * size + i) * 4 + 3];
    for (let i = 0; i < size; i++) {
      assert.equal(alpha(i, 0) + alpha(i, size - 1) + alpha(0, i) + alpha(size - 1, i), 0);
    }
    const p = mesh.positions;
    let contacts = 0;
    for (let k = 0; k < p.length; k += 3) {
      const dx = p[k] - x, dz = p[k + 2] - z;
      if (Math.max(Math.abs(dx), Math.abs(dz)) > 4.8) continue;
      if (heightAt(p[k], p[k + 2]) - p[k + 1] < 0.05 || mesh.normals[k + 1] > -0.85) continue;
      const value = alpha(Math.floor((0.5 + dx / 12) * size), Math.floor((0.5 + dz / 12) * size));
      assert.ok(value > 0.4 && value < 0.83);
      contacts++;
    }
    assert.ok(contacts > 40);
  }
});

test('Beach and lagoon contacts share filtered borders and preserve every dive texel', () => {
  const { heightAt } = buildTerrain();
  const n = 256, stride = n * n * 4;
  const original = new Float32Array(4 * stride);
  const extended = new Float32Array(5 * stride);
  const mesh = buildPebbles(heightAt, false, extended);
  assert.deepEqual(mesh, buildPebbles(heightAt, false, original));
  assert.deepEqual(extended.subarray(0, 4 * stride), original);
  const layer = extended.subarray(4 * stride);
  assert.equal(layer.length * 2, 512 * 1024, 'one extra RGBA16F layer on the GPU');
  assert.ok(layer.every(v => v >= 0 && v <= 0.78));
  const at = (i, j, c) => layer[4 * (j * n + i) + c];
  for (const c of [0, 2]) {
    for (let j = 0; j < n; j++) {
      assert.equal(at(254, j, c), at(0, j, c + 1));
      assert.equal(at(255, j, c), at(1, j, c + 1));
      assert.equal(at(0, j, c) + at(255, j, c + 1), 0);
      for (const k of [c, c + 1]) assert.equal(at(j, 0, k) + at(j, 255, k), 0);
    }
  }
  // Sample at the exact centres of the visible deposits, including shallow
  // and deep terrain on each side of the lighting change at 80 cm.
  function shade(x, z) {
    const lagoon = z >= 138.25;
    const q = lagoon ? (x + 35) / 18.5 : (x + 37) / 26;
    const h = lagoon ? (z - 138.25) / 26 : (z - 126.25) / 12;
    const c = (lagoon ? 2 : 0) + Math.floor(q);
    const u = (q % 1) * 254 + 0.5, v = h * 256 - 0.5;
    const i = Math.floor(u), j = Math.floor(v);
    const row = k => at(i, k, c) * (1 - u + i) + at(i + 1, k, c) * (u - i);
    return row(j) * (1 - v + j) + row(j + 1) * (v - j);
  }
  const stones = checkBed(mesh, heightAt);
  const contacts = [0, 0, 0, 0];
  for (const { x, y, z, radius } of stones) {
    if (z > 127 && z < 138 && x > -36 && x < 14 && radius >= 0.035) {
      assert.ok(shade(x, z) > 0.12);
      if (x > -19 && x < -9) {
        // The centre is hidden inside the stone. Check visible sand at the rim.
        const rim = 0.5 * (shade(x - radius, z) + shade(x + radius, z));
        assert.ok(rim > 0.28, 'filtered contact should reach the edge of the wash shingle');
      }
      contacts[x < -11 ? 0 : 1]++;
    }
    if (z > 139 && z < 163 && x > -34 && x < 1 && radius >= 0.075) {
      assert.ok(shade(x, z) > 0.25);
      contacts[y > -0.8 ? 2 : 3]++;
    }
  }
  assert.ok(contacts.every(n => n > 10));
});
