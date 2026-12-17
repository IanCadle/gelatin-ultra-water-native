import test from 'node:test';
import assert from 'node:assert/strict';
import { mat4 } from '@gelatin/engine/core';
import { extractFrustumPlanesRZ, aabbInFrustum } from '../src/engine/frustum.js';
import { buildTerrain } from '../src/scene/terrainGeometry.js';
import { coastIndices, TerrainSystem } from '../src/scene/terrain.js';
import { trackPose } from '../src/scene/routes.js';

const land = buildTerrain();
const { positions: p, indices } = land;
const { main, mirror, packed } = coastIndices(land);

test('coast ranges preserve the original shadow stream and sea-clipped mirror order', () => {
  assert.deepEqual(packed.subarray(0, indices.length), indices);
  let cursor = indices.length;
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], b = indices[i + 1], c = indices[i + 2];
    if (Math.max(p[3*a+1], p[3*b+1], p[3*c+1]) < -.02) continue;
    assert.equal(packed[cursor++], a);
    assert.equal(packed[cursor++], b);
    assert.equal(packed[cursor++], c);
  }
  assert.equal(cursor, packed.length);
  cursor = 0;
  for (const tile of [...main, ...mirror]) {
    assert.equal(tile.firstIndex, cursor);
    for (const { first, end, bounds } of tile.ranges) {
      assert.equal(first, cursor);
      assert.ok(end > first && end % 3 === 0);
      for (; cursor < end; cursor++) {
        const k = 3 * packed[cursor];
        for (let d = 0; d < 3; d++) {
          assert.ok(bounds[d] <= p[k+d] && p[k+d] <= bounds[d+3]);
        }
      }
    }
    assert.equal(cursor, tile.firstIndex + tile.indexCount);
  }
  assert.equal(cursor, packed.length);
});

// Independently reject a triangle only if all three corners lie outside
// the same plane. An oblique mirror retains the ordinary four sides.
function outside(i, planes, seaClip) {
  for (let j = 0; j < (seaClip ? 16 : 24); j += 4) {
    let k = 0;
    for (; k < 3; k++) {
      const a = 3 * packed[i+k];
      if (p[a]*planes[j] + p[a+1]*planes[j+1] + p[a+2]*planes[j+2] + planes[j+3] >= 0) break;
    }
    if (k === 3) return true;
  }
  return false;
}

test('finer coast rejection omits only off-camera faces from each previously visible tile', () => {
  const projection = mat4.perspectiveReversedZ(50 * Math.PI / 180, 16 / 9, .12, 80000, new Float32Array(16));
  const terrain = Object.assign(Object.create(TerrainSystem.prototype), {
    _planes: new Float32Array(24), _coastSides: new Float32Array(24),
    terTiles: main, mirrorTiles: mirror, visibleTiles: new Uint8Array(main.length),
    worldAabb: land.aabb, aboveAabb: land.aboveAabb, rocksAabb: land.aabb,
    rockPatches: [], rockDraw: {}, terDraw: {}, _drawProps() {}, _drawScenery() {}, getPipeline() {},
  });
  for (const pose of [
    { eye: [-13.9, 2.8, 143.6], target: [-13.6, .5, 137.5] },
    trackPose('Pier dive', 7.25), trackPose('Pier dive', 8.9), trackPose('Beach walk', 17),
  ]) for (const [reflected, seaClip] of [[false, false], [true, false], [true, true]]) {
    const side = reflected ? -1 : 1;
    const flip = ([x, y, z]) => [x, side * y, z];
    const view = mat4.lookAt(flip(pose.eye), flip(pose.target), [0, side, 0], new Float32Array(16));
    const vp = mat4.multiply(projection, view, new Float32Array(16));
    const planes = extractFrustumPlanesRZ(vp);
    const drawn = new Uint8Array(packed.length / 3);
    let end = -1, submitted = 0, previous = 0;
    const pass = {
      setBindGroup() {}, setPipeline() {}, setVertexBuffer() {}, setIndexBuffer() {},
      drawIndexed(count, instances, first) {
        assert.ok(first > end, 'ordered, adjacent runs must be coalesced');
        assert.equal(instances, 1);
        assert.ok(count > 0 && count % 3 === 0 && first % 3 === 0);
        end = first + count;
        drawn.fill(1, first / 3, end / 3);
        submitted += count;
      },
    };
    terrain._drawCulledStatic(pass, 4, null, '', vp, reflected, 1080, seaClip);
    for (const t of seaClip ? mirror : main) {
      if ((reflected && t.aabb[4] <= -.5) || !aabbInFrustum(planes, ...t.aabb)) continue;
      previous += t.indexCount;
      for (let i = t.firstIndex; i < t.firstIndex + t.indexCount; i += 3) {
        if (!drawn[i / 3]) assert.ok(outside(i, planes, seaClip), 'a potential raster triangle was lost');
      }
    }
    assert.ok(submitted > 0 && submitted < previous);
  }
});
