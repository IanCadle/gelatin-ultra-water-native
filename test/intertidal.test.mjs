import assert from 'node:assert/strict';
import test from 'node:test';
import { buildTrimeshBVH, closestPoint } from '@gelatin/engine/sim';
import { buildForegroundRock } from '../src/scene/terrain.js';
import { buildIntertidal } from '../src/scene/intertidal.js';

// Actual Surf rock and Beach walk placements from the seeded island. Leave
// a free slot between them so an accidental instance/slot mixup is visible.
const models = new Float32Array(4 * 16);
models.set([
  8.2412958, 1.5139856, -3.2846451, 0, -.11534464, 5.5528026, 2.2700393, 0,
  3.0105267, -2.5457222, 6.3801274, 0, 364.1540222, -4.101409, -97.5747833, 1,
], 16);
models.set([
  -.93640512, -.18602623, 2.1862359, 0, .00119005, 1.8274212, .15600450, 0,
  -1.9198686, .07093492, -.81627923, 0, -13.2, -.07225525, 137.4, 1,
], 48);
const rock = buildForegroundRock(), slots = [1, 3];
const shellfish = buildIntertidal(rock, models, slots);

test('both splash zones use deterministic, bounded world-space tiles above mean sea level', () => {
  const { positions, indices, normals, colors, tiles } = shellfish;
  assert.equal(tiles.length, 2);
  assert.ok(indices.length / 3 > 30000 && indices.length / 3 < 60000);
  assert.equal(normals.length, positions.length);
  assert.equal(colors.length, positions.length);
  assert.ok(colors.every(c => c > 0 && c <= 1));
  let end = 0;
  for (const { firstIndex, indexCount, bounds } of tiles) {
    assert.equal(firstIndex, end);
    assert.ok(bounds[1] > .05 && bounds[4] < 1.3);
    end += indexCount;
    for (let i = firstIndex; i < end; i++) {
      const s = 3 * indices[i];
      for (let k = 0; k < 3; k++) assert.ok(positions[s+k] >= bounds[k] && positions[s+k] <= bounds[k+3]);
    }
  }
  assert.equal(end, indices.length);
  for (let i = 0; i < positions.length; i += 3) {
    assert.ok(Math.abs(Math.hypot(normals[i], normals[i+1], normals[i+2]) - 1) < 1e-5);
  }
  assert.deepEqual(buildIntertidal(rock, models, slots), shellfish);
});

test('each shell is rooted in a rendered basalt face with a species-sized crown', () => {
  const { positions: p, indices, tiles } = shellfish;
  for (let j = 0; j < slots.length; j++) {
    // Independently check the anchor against the full world-space rock.
    const world = rock.positions.map((_, i, v) => {
      const axis = i % 3, m = 16 * slots[j] + axis, a = i - axis;
      return v[a] * models[m] + v[a+1] * models[m+4] + v[a+2] * models[m+8] + models[m+12];
    });
    const tree = buildTrimeshBVH(world, rock.indices);
    const { firstIndex, indexCount } = tiles[j];
    let barnacles = 0, mussels = 0;
    for (let k = firstIndex; k < firstIndex + indexCount;) {
      const base = indices[k], top = indices[k+17];
      const sides = (top - base - 1) / 3;
      assert.ok(sides === 6 || sides === 8);
      const root = p.subarray(3*base, 3*base + 3);
      assert.ok(closestPoint(tree, root).distance < .00005);
      let radius = 0;
      for (let i = base + 1; i <= top; i++) {
        radius = Math.max(radius, Math.hypot(p[3*i] - root[0], p[3*i+1] - root[1], p[3*i+2] - root[2]));
      }
      if (sides === 6) {
        assert.ok(radius > .006 && radius < .041);
        barnacles++;
      } else {
        assert.ok(radius > .017 && radius < .054);
        assert.ok(root[1] < .61);
        mussels++;
      }
      k += sides * 18;
    }
    assert.ok(barnacles > 200 && mussels > 35);
  }
});
