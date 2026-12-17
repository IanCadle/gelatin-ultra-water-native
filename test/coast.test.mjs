import test from 'node:test';
import assert from 'node:assert/strict';
import { mat4 } from '@gelatin/engine/core';
import { covePiles, coveRocks } from '../src/scene/cove.js';
import { buildGroves } from '../src/scene/groves.js';
import { islandHeight } from '../src/scene/islandHeight.js';
import { buildTerrain } from '../src/scene/terrainGeometry.js';
import { composeTRS, interleavePNCA, markCausticVertices, TerrainSystem } from '../src/scene/terrain.js';

const land = buildTerrain();

test('off-camera props preserve one batch per visible kind and unchanged caster slots', () => {
  const t = Object.create(TerrainSystem.prototype);
  const group = (start, count) => ({ start, count, vertexCount: 6, draw: {} });
  t._floaterGroups = [group(0, 5), group(5, 2), group(7, 1)];
  t._floaterBodies = [-2, 1, -2, 1, -2, -2, -2, 1].map(x => ({ waterBounds: [x, 0, 0, x + .5, 1, 1] }));
  t.floaterBaseSlot = 100;
  t.getPipeline = () => {};
  const draws = [], pass = {
    setPipeline() {}, setVertexBuffer() {}, setBindGroup() {},
    draw(n, count, offset, first) { draws.push([first, count]); },
  };
  const planes = new Float32Array(24);
  planes[0] = 1;
  t._drawProps(pass, 4, {}, planes);
  assert.deepEqual(draws, [[1, 3], [7, 1]]);
  draws.length = 0;
  planes[0] = -1;
  t._drawProps(pass, 1, {}, planes);
  assert.deepEqual(draws, [[0, 5], [5, 2]]);
  draws.length = 0;
  t.drawFloatersShadow(pass);
  assert.deepEqual(draws, [[100, 5], [105, 2], [107, 1]]);
});

test('the caustic envelope retains all three corners at both depth crossings', () => {
  const { positions: p, normals, indices } = land;
  const packed = interleavePNCA(p, normals);
  markCausticVertices(land, packed);
  let dry = 0, deep = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    const low = Math.min(p[3*a+1], p[3*b+1], p[3*c+1]);
    const high = Math.max(p[3*a+1], p[3*b+1], p[3*c+1]);
    if (low > 0 || high < -12) continue;
    assert.equal(packed[9*a+7] + packed[9*b+7] + packed[9*c+7], 3);
    if (high > 0) dry++;
    if (low < -12) deep++;
  }
  assert.ok(dry && deep);
  let skipped = 0;
  for (let g = 7; g < packed.length; g += 9) {
    if (packed[g] === 0) skipped++;
    assert.equal(packed[g - 1], 1);
    assert.equal(packed[g + 1], 1);
  }
  assert.ok(skipped > p.length / 6);
});

test('ridge subdivisions share both sides of every split edge and retain exact contact heights', () => {
  const { positions: p, indices, heightAt, tiles } = land;
  const base = 321 ** 2, count = p.length / 3;
  let beachFaces = 0;
  for (let i = 0; i < indices.length; i += 3) {
    const k = indices[i] * 3;
    if (p[k] > -48 && p[k] < 14 && p[k+2] > 119 && p[k+2] < 145) beachFaces++;
  }
  assert.ok(indices.length / 3 - beachFaces < 210000, 'retain the highland budget');
  assert.ok(beachFaces > 20000 && beachFaces < 30500, 'bound close sand relief to the beach route');
  const uses = new Map();
  const peaks = [0, 0, 0];
  for (let v = base; v < count; v++) {
    const [x, y, z] = p.subarray(v * 3, v * 3 + 3);
    if (x > -45 && x < 10 && z > 122 && z < 141) {
      assert.ok(Number.isFinite(y));
      continue;
    }
    assert.ok(y > 3, 'refinement reached the sand or seabed');
    assert.equal(y, Math.fround(islandHeight(x, z)));
    if (z > 210 && x > 150) peaks[0]++;
    if (z > 65 && x < -150) peaks[1]++;
    if (z < 40 && Math.abs(x) < 130) peaks[2]++;
  }
  assert.ok(peaks.every(n => n > 500), 'missing eastern horn, western horn or inner rim');
  for (const { firstIndex, indexCount, aabb } of tiles) {
    for (let i = firstIndex; i < firstIndex + indexCount; i += 3) {
      if (Math.max(indices[i], indices[i + 1], indices[i + 2]) < base) continue;
      let x = 0, y = 0, z = 0;
      for (let j = 0; j < 3; j++) {
        const a = indices[i + j], b = indices[i + (j + 1) % 3];
        x += p[3 * a]; y += p[3 * a + 1]; z += p[3 * a + 2];
        assert.ok(p[3 * a + 1] >= aabb[1] && p[3 * a + 1] <= aabb[4]);
        if (Math.max(a, b) < base) continue;
        const key = Math.min(a, b) * count + Math.max(a, b);
        uses.set(key, (uses.get(key) ?? 0) + (a < b ? 1 : -1));
      }
      assert.ok(Math.abs(heightAt(x / 3, z / 3) - y / 3) < 1e-5);
      assert.ok(heightAt.upperBound(x / 3, z / 3, 0) >= y / 3);
    }
  }
  for (const winding of uses.values()) assert.equal(winding, 0, 'unmatched ridge edge');
});

test('ridge erosion preserves the cove, low sand bars and reef bed', () => {
  // Sampled heights before the highland pass, in metres.
  for (const [x, z, y] of [
    [5, 137, -.489343], [18, 144, -.585830], [-35, 121, 2.576352],
    [114, 143, 2.308693], [134, 218, .564157], [196, 305, 1.424752], [0, 250, -6.482084],
  ]) {
    assert.ok(Math.abs(islandHeight(x, z) - y) < 1e-5);
  }
});

test('extra cliff samples along X stay on the west wall with smooth, finite normals', () => {
  const { positions: p, normals, indices } = land;
  const detail = new Set();
  for (let i = 0; i < indices.length; i += 3) {
    for (let j = 0; j < 3; j++) {
      const a = 3 * indices[i + j], b = 3 * indices[i + (j + 1) % 3];
      const dx = Math.abs(p[a] - p[b]);
      if (Math.abs(p[a]) < 150 || dx === 0 || dx > 1.1) continue;
      // The transition triangle can extend one parent sample past the mask.
      assert.ok(p[a] >= -197 && p[a] <= -170 && p[a + 2] >= 99 && p[a + 2] <= 176);
      assert.ok(p[a + 1] > 15);
      assert.ok(Math.abs(Math.hypot(normals[a], normals[a + 1], normals[a + 2]) - 1) < 1e-5);
      detail.add(a);
    }
  }
  assert.ok(detail.size > 1000);
});

test('both inland-facing bluffs have cross-cutting channels and flatter ledges', () => {
  const { positions: p, normals: n } = land;
  for (const side of [-1, 1]) {
    let samples = 0, flanks = 0, ledges = 0;
    for (let i = 0; i < p.length; i += 3) {
      const span = side * p[i], y = p[i + 1], z = p[i + 2];
      if (span < 167 || span > 204 || y < 22 || y > 60 || z < 95 || z > 205) continue;
      samples++;
      // A smooth wall faces the lagoon along X. Incised gullies expose
      // their sides along Z and create upward-facing shelves between them.
      if (Math.abs(n[i + 2]) > .55) flanks++;
      if (n[i + 1] > .83) ledges++;
    }
    assert.ok(samples > 500 && flanks > .15 * samples && ledges > .10 * samples);
  }
});

test('both shrub levels root every stem and fit inside the previous triangle budget', () => {
  const { scrub, thicket, lowThicket } = buildGroves(land.heightAt, coveRocks.concat(covePiles));
  assert.ok(scrub.filter(s => s.x > 120 && s.x < 240 && s.z > 80 && s.z < 285).length > 300);
  const m = new Float32Array(16);
  for (const [mesh, budget] of [[thicket, 177804], [lowThicket, 86208]]) {
    assert.ok(scrub.length * mesh.indices.length / 3 <= budget);
    const p = mesh.positions, stems = [];
    for (let i = 0; i < p.length; i += 3) {
      if (p[i + 1] < 0 && !stems.some(j => p[j] === p[i] && p[j + 2] === p[i + 2])) stems.push(i);
    }
    assert.ok(stems.length > 0);
    for (const s of scrub) {
      composeTRS([s.x, s.y, s.z], [0, s.yaw, 0], [s.size, s.height, s.size], m, 0);
      for (const i of stems) {
        const x = m[12] + m[0] * p[i] + m[8] * p[i + 2];
        const z = m[14] + m[2] * p[i] + m[10] * p[i + 2];
        assert.ok(m[13] + m[5] * p[i + 1] < land.heightAt(x, z), 'stem exposed above rendered slope');
      }
    }
  }
});

test('terrain roots track both triangles of each cell, including stretched shelf cells', () => {
  const { positions, indices, heightAt } = land;
  for (let i = 0; i < indices.length; i += 351) {
    const center = [0, 0, 0];
    for (let j = 0; j < 3; j++) {
      for (let c = 0; c < 3; c++) center[c] += positions[indices[i + j] * 3 + c] / 3;
    }
    const [x, y, z] = center;
    assert.ok(Math.abs(heightAt(x, z) - y) < 1e-5);
  }
  for (const { x, z, r } of coveRocks.concat(covePiles)) {
    assert.ok(Math.max(Math.abs(x), Math.abs(z - 144)) + r < 28, 'outside full-weight contact tile');
    assert.ok(Math.abs(heightAt(x, z) - islandHeight(x, z)) < 0.12, 'visible bed and contact field diverge');
  }
  assert.ok(heightAt(0, 250) < -5.5, 'reef camera must clear seabed');
});

test('seeded groves have rooted trunks, two-sided leaves and lower-cost silhouettes', () => {
  const grow = () => buildGroves(land.heightAt, coveRocks.concat(covePiles));
  const { palms, scrub, grass, close, distant, marram, thicket, lowThicket } = grow();
  assert.deepEqual(palms, grow().palms);
  assert.ok(palms.length && grass.length && scrub.length);
  for (const { x, y, z } of palms) {
    assert.equal(land.heightAt(x, z), y);
    assert.ok(y > 1.5);
    assert.ok(covePiles.every(p => Math.hypot(x - p.x, z - p.z) > 1.2));
  }
  assert.ok(distant.indices.length < close.indices.length / 5);
  assert.ok(lowThicket.indices.length < thicket.indices.length / 2);
  assert.ok(palms.some(p => p.x > 100 && p.x < 150 && p.z > 130 && p.z < 185), 'the eastern shore lost its palm canopy');
  // Match the static extents used by the main and reflected patch cullers.
  for (const [mesh, radius, height] of [[close, 8, 16], [distant, 8, 16], [marram, .65, 1], [thicket, 3, 4], [lowThicket, 3, 4]]) {
    const { positions, normals, indices, colors } = mesh;
    assert.ok(positions.every(Number.isFinite) && colors.every(v => v > 0 && v < 1));
    assert.equal(normals.length, positions.length);
    assert.equal(colors.length, positions.length);
    assert.ok(indices.every(i => i < positions.length / 3));
    for (let i = 0; i < normals.length; i += 3) {
      assert.ok(Math.hypot(positions[i], positions[i + 2]) <= radius);
      assert.ok(positions[i + 1] >= -1 && positions[i + 1] <= height);
      assert.ok(Math.abs(Math.hypot(normals[i], normals[i + 1], normals[i + 2]) - 1) < 1e-5);
    }
  }
});

function camera(eye, target) {
  const view = new Float32Array(16), projection = new Float32Array(16), vp = new Float32Array(16);
  mat4.lookAt(eye, target, [0, 1, 0], view);
  mat4.perspectiveReversedZ(0.9, 16 / 9, 0.2, 80000, projection);
  mat4.multiply(projection, view, vp);
  return vp;
}

test('main, mirror and shadow draws share model slots and skip out-of-view scenery', () => {
  globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, UNIFORM: 64, STORAGE: 128, COPY_DST: 8 };
  globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2 };
  globalThis.GPUTextureUsage ??= { COPY_DST: 2, TEXTURE_BINDING: 4 };
  const device = {
    createBuffer: desc => ({ ...desc, destroy() {} }),
    createTexture: () => ({ createView() {}, destroy() {} }),
    createShaderModule() {}, createBindGroupLayout() {}, createPipelineLayout() {},
    createRenderPipeline: desc => desc, createBindGroup: desc => desc,
    queue: { writeBuffer() {}, writeTexture() {} },
  };
  const terrain = new TerrainSystem(device, {}, { extent: 1800 }, {}, {}, {}, {});
  const { scenery, floaterBaseSlot } = terrain;
  let vb, ib, indexBytes;
  const draws = [], slots = [];
  const pass = {
    setPipeline() {}, setBindGroup() {},
    setVertexBuffer(i, b) { vb = b; },
    setIndexBuffer(b, format) {
      assert.equal(format, b === terrain.rockIb ? 'uint16' : 'uint32');
      ib = b;
      indexBytes = format === 'uint16' ? 2 : 4;
    },
    drawIndexed(n, count = 1, first = 0, base = 0, slot = 0) {
      assert.ok((first + n) * indexBytes <= ib.size);
      assert.ok(base * 36 < vb.size);
      assert.ok(slot + count <= floaterBaseSlot);
      if (vb === scenery.vb) draws.push(first);
    },
    draw(n, count, first, slot) { slots.push([slot, count]); },
  };
  terrain.drawMain(pass, 4, camera([0, 9, 1400], [0, 0, 1800]));
  assert.equal(draws.length, 0);
  terrain.drawMain(pass, 4, camera([0, 6, 180], [12, 1, 144]));
  assert.ok(draws.includes(scenery.pier.firstIndex));
  terrain.drawMain(pass, 4, camera([0, -4, 250], [0, -5, 241]));
  assert.ok(draws.includes(scenery.reef.firstIndex));
  draws.length = 0;
  terrain.drawReflection(pass, {});
  assert.ok(draws.includes(scenery.pierProxy.firstIndex));
  assert.ok(!draws.includes(scenery.reef.firstIndex));
  terrain.drawStaticShadow(pass);
  assert.ok(draws.includes(scenery.reef.firstIndex));
  terrain.syncFloaters(['crate', 'barrel', 'crate'].map(kind => ({ kind, matrix: new Float32Array(16) })));
  terrain.drawMain(pass);
  terrain.drawFloatersShadow(pass);
  assert.deepEqual(slots, [[0, 2], [2, 1], [floaterBaseSlot, 2], [floaterBaseSlot + 2, 1]]);
  terrain.dispose();
});
