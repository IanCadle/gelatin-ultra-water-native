import assert from 'node:assert/strict';
import test from 'node:test';
import { covePiles, coveRocks } from '../src/scene/cove.js';
import { trackPose } from '../src/scene/routes.js';
import { buildTerrain } from '../src/scene/terrainGeometry.js';
import { buildWrack } from '../src/scene/wrack.js';

const { heightAt } = buildTerrain();
const mesh = buildWrack(heightAt);
const { positions: p, normals: n, colors, indices, tiles } = mesh;

test('wrack is deterministic, locally culled and uses the pebble vertex layout', () => {
  assert.deepEqual(mesh, buildWrack(heightAt));
  assert.ok(p instanceof Float32Array && n instanceof Float32Array && colors instanceof Float32Array);
  assert.ok(indices instanceof Uint32Array && indices.length <= 25000 * 3);
  assert.equal(n.length, p.length);
  assert.equal(colors.length, p.length);
  assert.ok(colors.every(v => v > 0 && v <= 1));
  let next = 0;
  for (const { firstIndex, indexCount, bounds } of tiles) {
    assert.equal(firstIndex, next);
    assert.ok(indexCount > 0 && indexCount % 3 === 0);
    next += indexCount;
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (let i = firstIndex; i < next; i++) {
      assert.ok(indices[i] < p.length / 3);
      for (let d = 0; d < 3; d++) {
        const v = p[3 * indices[i] + d];
        box[d] = Math.min(box[d], v);
        box[d + 3] = Math.max(box[d + 3], v);
      }
    }
    assert.deepEqual(bounds, box);
    assert.ok(box[3] - box[0] < 10 && box[5] - box[2] < 6);
  }
  assert.equal(next, indices.length);
});

test('contact follows the wrack in both sand strips and preserves existing occlusion', () => {
  const layer = 256 * 256 * 4;
  const field = new Float32Array(5 * layer), shore = field.subarray(4 * layer);
  const contact = (x, z) => {
    const u = (x + 37) / 26, v = (z - 126.25) / 12;
    const i = Math.floor(1 + (u % 1) * 254), j = Math.floor(v * 256);
    return 4 * (256 * j + i) + Math.floor(u);
  };
  const stone = contact(-27.06, 130.46);
  shore[stone] = 0.8;
  assert.deepEqual(buildWrack(heightAt, field), mesh);
  assert.equal(shore[stone], Math.fround(0.8));
  assert.ok(field.subarray(0, 4 * layer).every(v => v === 0));
  assert.ok(shore.every((v, i) => i % 4 < 2 ? v >= 0 && v <= 0.81 : v === 0));
  for (let i = 0; i < p.length; i += 3) {
    assert.ok(shore[contact(p[i], p[i + 2])] > 0, 'gap below a strand');
  }
  assert.ok(shore.filter(v => v > 0).length < 1200, 'broad shadow outside the strand line');
});

test('each blade and branch closes, meets the sand and clears the rock footprints', () => {
  const obstacles = [...covePiles, ...coveRocks];
  const stride = p.length / 3, edges = new Set();
  function edge(a, b) {
    if (edges.delete(b * stride + a)) return;
    assert.ok(!edges.has(a * stride + b));
    edges.add(a * stride + b);
  }
  let first = 0, last = -1;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    assert.ok(Math.min(a, b, c) >= first);
    last = Math.max(last, a, b, c);
    edge(a, b); edge(b, c); edge(c, a);
    const u = 3 * a, v = 3 * b, w = 3 * c;
    const ax = p[v] - p[u], ay = p[v + 1] - p[u + 1], az = p[v + 2] - p[u + 2];
    const bx = p[w] - p[u], by = p[w + 1] - p[u + 1], bz = p[w + 2] - p[u + 2];
    const dot = (ay * bz - az * by) * (n[u] + n[v] + n[w])
      + (az * bx - ax * bz) * (n[u + 1] + n[v + 1] + n[w + 1])
      + (ax * by - ay * bx) * (n[u + 2] + n[v + 2] + n[w + 2]);
    assert.ok(dot > 0, 'folded or degenerate triangle');
    if (edges.size) continue;
    let low = Infinity, high = -Infinity;
    for (let k = first * 3; k <= last * 3; k += 3) {
      const x = p[k], z = p[k + 2], clearance = p[k + 1] - heightAt(x, z);
      assert.ok(Math.abs(Math.hypot(n[k], n[k + 1], n[k + 2]) - 1) < 1e-5);
      assert.ok(obstacles.every(o => (x - o.x) ** 2 + (z - o.z) ** 2 > o.r ** 2));
      low = Math.min(low, clearance);
      high = Math.max(high, clearance);
    }
    assert.ok(low < 0 && low > -0.016, 'missing contact or excessive penetration');
    assert.ok(high > 0.002 && high < 0.06, 'buried or unnaturally high');
    first = last + 1;
  }
  assert.equal(edges.size, 0);
  assert.equal(first, stride);
});

test('the walk, dry strand and shoreline have grounded foreground fragments', () => {
  const views = [70, 340, 1020].map(frame => trackPose('Beach walk', frame / 60));
  views.push({ eye: [-28, 2, 128], target: [-24, 0.27, 130.9] },
    { eye: [-6, 1.5, 132], target: [-16, 0.75, 135] });
  for (const { eye, target } of views) {
    const x = target[0] - eye[0], y = target[1] - eye[1], z = target[2] - eye[2];
    const level = Math.hypot(x, z), length = Math.hypot(level, y);
    let close = 0;
    for (let i = 0; i < p.length; i += 3) {
      const dx = p[i] - eye[0], dy = p[i + 1] - eye[1], dz = p[i + 2] - eye[2];
      const forward = (dx * x + dz * z) / level;
      const depth = (forward * level + dy * y) / length;
      const right = (dz * x - dx * z) / level;
      const down = (forward * y - dy * level) / length;
      if (depth > 0 && depth < 5 && Math.abs(right) < 0.7 * depth
        && down > 0.1 * depth && down < 0.44 * depth && p[i + 1] > heightAt(p[i], p[i + 2])) close++;
    }
    assert.ok(close > 100, `sparse near ${eye}`);
  }
});
