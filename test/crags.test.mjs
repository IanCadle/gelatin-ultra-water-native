import assert from 'node:assert/strict';
import test from 'node:test';
import { buildValley } from '../src/scene/valley.js';
import { buildCrags } from '../src/scene/crags.js';

const { heightAt } = buildValley();
const { positions: p, normals: n, colors, indices, tiles, anchors } = buildCrags(heightAt);

test('basalt tiles cover both walls with contiguous, bounded triangle ranges', () => {
  assert.equal(n.length, p.length);
  assert.equal(colors.length, p.length);
  assert.ok(colors.every(v => v > 0 && v < 1.5));
  assert.ok(tiles.length <= 14 && indices.length < 35000 * 3);
  let cursor = 0;
  for (const { firstIndex, indexCount, bounds } of tiles) {
    assert.equal(firstIndex, cursor);
    assert.ok(indexCount > 0 && indexCount % 3 === 0);
    const box = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (; cursor < firstIndex + indexCount; cursor++) {
      const j = indices[cursor] * 3;
      assert.ok(j < p.length);
      for (let k = 0; k < 3; k++) {
        box[k] = Math.min(box[k], p[j + k]);
        box[k + 3] = Math.max(box[k + 3], p[j + k]);
      }
    }
    assert.deepEqual(bounds, box);
  }
  assert.equal(cursor, indices.length);
  for (const side of [-1, 1]) {
    let shelves = 0, overhangs = 0;
    for (let j = 0; j < p.length; j += 3) {
      if (p[j] * side < 0) continue;
      const x = p[j], y = p[j + 1], z = p[j + 2];
      assert.ok(y > .5 && z >= -5 && Math.abs(x) > (z < -1 ? 6.5 : 4.1));
      assert.ok(Math.abs(Math.hypot(n[j], n[j + 1], n[j + 2]) - 1) < 1e-5);
      if (heightAt(x, z) < y && y < 17) {
        if (n[j + 1] > .68) shelves++;
        if (n[j + 1] < -.68) overhangs++;
      }
    }
    assert.ok(shelves > 100 && overhangs > 100);
  }
});

test('short exposed beds do not project into long wedges on the plunge walls', () => {
  // Include only complete faces above ground. A buried rim may have to
  // cross a much deeper fold in the valley to meet the parent rock.
  const exposed = i => p[i + 1] > heightAt(p[i], p[i + 2]);
  for (let j = 0; j < indices.length; j += 3) {
    const a = indices[j] * 3, b = indices[j + 1] * 3, c = indices[j + 2] * 3;
    const span = k => Math.max(p[a + k], p[b + k], p[c + k]) - Math.min(p[a + k], p[b + k], p[c + k]);
    const height = span(1);
    if (height >= .4 || !exposed(a) || !exposed(b) || !exposed(c)) continue;
    assert.ok(span(2) < (height < .1 ? 1.4 : 2), 'thin projecting shelf at triangle ' + j / 3);
  }
});

test('every connected plate penetrates the valley terrain and faces the plunge pool', () => {
  // Weld the duplicated vertices used by hard normals before walking
  // components, so a sharp edge does not count as a disconnected sliver.
  const weld = new Map(), parent = [];
  for (let i = 0; i < p.length; i += 3) {
    const key = [p[i], p[i + 1], p[i + 2]].join(',');
    if (!weld.has(key)) weld.set(key, i / 3);
    parent.push(weld.get(key));
  }
  function root(i) {
    while (parent[i] !== i) i = parent[i];
    return i;
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    const cross = (p[b] - p[a]) * (p[c + 1] - p[a + 1]) - (p[b + 1] - p[a + 1]) * (p[c] - p[a]);
    assert.ok(cross > 1e-7);
    parent[root(indices[i + 1])] = root(indices[i]);
    parent[root(indices[i + 2])] = root(indices[i]);
  }
  const attached = new Set();
  for (let i = 0; i < p.length; i += 3) {
    if (p[i + 1] < heightAt(p[i], p[i + 2])) attached.add(root(i / 3));
  }
  for (let i = 0; i < parent.length; i++) assert.ok(attached.has(root(i)), 'floating rock plate');
});

test('fern anchors lie on exposed ledges and remain repeatable across rebuilds', () => {
  assert.deepEqual(buildCrags(heightAt).anchors, anchors);
  const centres = [];
  for (let j = 0; j < indices.length; j += 3) {
    const a = indices[j] * 3, b = indices[j + 1] * 3, c = indices[j + 2] * 3;
    const up = (p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2]);
    if (up <= 0) continue;
    const axis = k => (p[a + k] + p[b + k] + p[c + k]) / 3;
    centres.push({ x: axis(0), y: axis(1), z: axis(2) });
  }
  for (const side of [-1, 1]) assert.ok(anchors.filter(p => p.x * side > 0).length > 15);
  for (const { x, y, z, height, size } of anchors) {
    assert.ok(centres.some(c => Math.abs(c.x - x) < 1e-5 && Math.abs(c.y - y) < 1e-5 && Math.abs(c.z - z) < 1e-5));
    assert.ok(y > heightAt(x, z) + .29 && height > 0 && size > 0);
  }
});
