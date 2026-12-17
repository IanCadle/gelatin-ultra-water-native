import test from 'node:test';
import assert from 'node:assert/strict';
import { sceneCounts, densityCount } from '../src/scene/sceneCounts.js';
import { coastOutcrops } from '../scripts/outcrops.mjs';
import { basaltMaterial, gradeOutcrops } from '../scripts/coast-stress.mjs';
import { attachIntegrated, prepareOutcrops, outcropLevel } from '../scripts/coast-integrated.mjs';
import { buildRockGeometry } from '../src/scene/terrain.js';
import { buildMeshletHierarchy } from '@gelatin/engine/meshlet';
import { mat4 } from '@gelatin/engine/core';
import { loadMeshletWasm } from '@gelatin/engine/wasm';

test('source totals count placed instances once at full detail in each environment', () => {
  const terrain = {
    terIndexCount: 36,
    rockPatches: [{ count: 2, range: { count: 30 } }, { count: 1, range: { count: 45 } }],
    rockLevels: [{ count: 30 }, { count: 9 }],
    scenery: {
      groups: [{ count: 4, template: { count: 6 } }, { count: 2, template: { count: 12 } }],
      pebbles: { count: 21 }, pier: { count: 9 }, reef: { count: 33 },
    },
  };
  const valley = {
    tiles: [{ indexCount: 12 }, { indexCount: 18 }],
    patches: [{}, {}, {}],
    scenery: { groups: [{ count: 5, template: { count: 9 } }], crags: { count: 6 } },
  };
  assert.deepEqual(sceneCounts(terrain), {
    ground: 12, rocks: 35, plants: 16, pebbles: 7, pier: 3, reef: 11, total: 84,
  });
  assert.deepEqual(sceneCounts(terrain, valley), {
    ground: 10, rocks: 30, plants: 15, crags: 2, total: 57,
  });
  assert.throws(() => sceneCounts({ ...terrain, terIndexCount: 37 }), /Invalid source/);
});

test('density targets include the original scene and round to the nearest extra instance', () => {
  assert.equal(densityCount(100, 1, 40), 0);
  assert.equal(densityCount(1_986_951, 20, 40_500), 932);
  assert.equal(densityCount(1_986_951, 50, 40_500), 2404);
  assert.equal(densityCount(2_044_783, 20, 40_500), 959);
  for (const args of [[0, 20, 2], [10, 1.5, 2], [10, 20, -1], [Infinity, 50, 1]]) {
    assert.throws(() => densityCount(...args), /Invalid density/);
  }
});

test('larger trials preserve every earlier transform while leaving the existing coast clear', () => {
  const terrain = {
    heightAt: (x, z) => z < 60 ? -2 : 12 + x * .01 + z * .02,
    rockCount: 0, floaterBaseSlot: 1,
  };
  assert.deepEqual(coastOutcrops(terrain, 0), []);
  // Place a rock, palm and scrub where the unobstructed generator put stones.
  // This makes the collision test independent of a particular RNG seed.
  const anchors = [];
  for (const { pos: [x, , z] } of coastOutcrops(terrain, 80)) {
    if (anchors.every(a => Math.hypot(x - a.x, z - a.z) > 30)) anchors.push({ x, z });
    if (anchors.length === 3) break;
  }
  assert.equal(anchors.length, 3);
  const models = new Float32Array(4 * 16);
  anchors.forEach(({ x, z }, i) => {
    const offset = (i + 1) * 16;
    models[offset] = models[offset + 5] = models[offset + 10] = 2;
    models[offset + 12] = x;
    models[offset + 14] = z;
  });
  const coast = {
    ...terrain, _modelData: models, rockCount: 1, floaterBaseSlot: 4,
    scenery: { groups: [{ first: 2, template: { baseVertex: 0 } },
      { first: 3, template: { baseVertex: 8 } }] },
  };
  const smaller = coastOutcrops(coast, 932);
  const larger = coastOutcrops(coast, 2404);
  assert.equal(smaller.length, 932);
  assert.equal(larger.length, 2404);
  assert.deepEqual(larger.slice(0, smaller.length), smaller);
  const radii = [3.2, 5.35, 2.05];
  for (const { pos: [x, y, z], scale: [radius, sy] } of larger) {
    const h = coast.heightAt(x, z);
    assert.ok(y > 0 && y < h && y + sy > h);
    const reach = 1.5 * radius;
    assert.ok(Math.abs(x) >= 54 + reach || z + reach <= 112);
    anchors.forEach((a, i) => {
      assert.ok(Math.hypot(x - a.x, z - a.z) >= radii[i] + reach - 1e-4);
    });
  }
});

test('invalid sizes and entirely submerged terrain fail instead of silently reducing density', () => {
  assert.throws(() => coastOutcrops({}, -1), RangeError);
  assert.throws(() => coastOutcrops({}, 1.1), RangeError);
  assert.throws(() => coastOutcrops({ heightAt: () => -1, floaterBaseSlot: 1 }, 1),
    /Insufficient dry basalt sites/);
});

test('graded basalt keeps all transforms, ordering and source budget while prioritising larger rocks', async () => {
  await loadMeshletWasm();
  const instances = coastOutcrops({ heightAt: () => 16, rockCount: 0, floaterBaseSlot: 1 }, 2404);
  const { placed, distribution, meshes } = gradeOutcrops(instances, 49 * 1_986_951);
  assert.deepEqual(distribution, [{ count: 1897, triangles: 8000 }, { count: 507, triangles: 162000 }]);
  assert.equal(placed.length, instances.length);
  for (let i = 0; i < placed.length; i++) {
    const { assetIndex, ...transform } = placed[i];
    assert.deepEqual(transform, instances[i]);
    assert.equal(meshes[assetIndex].stats.perLodTriangles[0], distribution[assetIndex].triangles);
  }
  const sizes = [0, 1].map(k => placed.filter(p => p.assetIndex === k).map(p => p.scale[0]));
  assert.equal(sizes[1].length, 507);
  assert.ok(Math.max(...sizes[0]) <= Math.min(...sizes[1]));
  assert.match(basaltMaterial().fieldGraph.wgsl, /cameraPos/);
});

test('integrated coast uses the same matrices and locks whole cuts at the nearest point on the route', async () => {
  await loadMeshletWasm();
  const mesh = buildRockGeometry(44, true);
  const { positions, normals, indices } = mesh;
  const asset = buildMeshletHierarchy({ positions, normals, indices });
  const instances = coastOutcrops({ heightAt: () => 24, rockCount: 0, floaterBaseSlot: 1 }, 959);
  const { levels, tiles, models } = prepareOutcrops(mesh, asset, instances);
  assert.equal(tiles.reduce((n, tile) => n + tile.count, 0), instances.length);
  const matrices = new Set(instances.map(p => mat4.fromTRS(p.pos, p.rot, p.scale).join(',')));
  const track = [-38, 129.55, 6, 129.75];
  for (const tile of tiles) {
    for (let j = tile.first; j < tile.first + tile.count; j++) {
      assert.ok(matrices.delete(models.subarray(j * 16, j * 16 + 16).join(',')));
    }
    const start = outcropLevel(tile, levels, 1158, track, [-38, 2, 129.6], false);
    const end = outcropLevel(tile, levels, 1158, track, [6, 1.5, 129.7], false);
    assert.equal(start, end);
    assert.ok(levels[start].firstIndex + levels[start].count <= asset.triangleIndices.length);
    assert.ok(outcropLevel(tile, levels, 579, track, [-16, -2, 129.7], true) >= start);
  }
  assert.equal(matrices.size, 0);
});

test('integrated trial submits all three passes and removes its buffers and cached sun shadow', t => {
  const oldUsage = globalThis.GPUBufferUsage;
  t.after(() => {
    if (oldUsage) globalThis.GPUBufferUsage = oldUsage;
    else delete globalThis.GPUBufferUsage;
  });
  globalThis.GPUBufferUsage = { COPY_DST: 8, VERTEX: 32, INDEX: 16, STORAGE: 128 };
  let invalidations = 0, live = 0, submitted = 0;
  function createBuffer() { live++; return { destroy() { live--; } }; }
  const terrain = {
    device: { createBuffer, queue: { writeBuffer() {} } },
    _valleyBinding: () => ({ buf: createBuffer() }), getPipeline() {},
  };
  const pass = {
    setPipeline() {}, setBindGroup() {}, setIndexBuffer() {}, setVertexBuffer() {},
    drawIndexed(n, instances) { submitted += n / 3 * instances; },
  };
  const mesh = buildRockGeometry(4, true);
  const { positions, normals, indices } = mesh;
  const asset = buildMeshletHierarchy({ positions, normals, indices });
  const instances = coastOutcrops({ heightAt: () => 20, rockCount: 0, floaterBaseSlot: 1 }, 20);
  const handle = attachIntegrated(terrain, mesh, asset, instances, () => invalidations++);
  assert.equal(invalidations, 1);
  const n = instances.length * mesh.indices.length / 3;
  terrain.outcrops.draw(pass, 4, null, null, 1080, null, null, false);
  assert.equal(submitted, n);
  terrain.outcrops.draw(pass, 1, null, null, 540, null, null, true);
  assert.equal(submitted, 2 * n);
  terrain.outcrops.shadow(pass);
  assert.equal(submitted, 2 * n + asset.stats.perLodTriangles.at(-1) * instances.length);
  const stats = handle.stats();
  assert.equal(stats.visibleTriangles, n);
  assert.ok(stats.mirrorActive && stats.shadowActive);
  assert.equal(stats.msaa, 4);
  handle.detach();
  assert.equal(terrain.outcrops, null);
  assert.equal(live, 0);
  assert.equal(invalidations, 2);
});
