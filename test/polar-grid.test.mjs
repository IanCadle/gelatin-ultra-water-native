import test from 'node:test';
import assert from 'node:assert/strict';
import { buildPolarGrid, OceanSurface } from '../src/water/OceanSurface.js';
import { trackPose } from '../src/scene/routes.js';

// The original fine and coarse grids both hand off to sectors after 49
// strips. The last ring in each mesh is the horizon skirt.
for (const [angular, rings] of [[384, 520], [192, 275]]) {
  test(`tiled ${angular}-angle ocean retains every oriented triangle in its draw range`, () => {
    const { verts, indices, coreCount, sectors } = buildPolarGrid(angular);
    const vertices = 1 + angular * rings;
    assert.equal(verts.length, 2 * vertices);
    assert.ok(indices instanceof Uint32Array);
    assert.ok(indices.every(i => i < vertices));
    assert.equal(indices.length, 3 * angular + 6 * angular * (rings - 1));
    for (let a = 0; a < angular; a++) {
      assert.equal(indices[3 * a], 0);
      assert.equal(indices[3 * a + 1], 1 + (a + 1) % angular);
      assert.equal(indices[3 * a + 2], 1 + a);
    }

    // Decode each triangle pair by its inner corner. This checks the old
    // diagonal and winding independently of tile order, including the seam.
    const visited = new Uint8Array(angular * (rings - 1));
    let offset = 3 * angular;
    function checkRange(r0, r1, a0, a1) {
      const end = offset + (r1 - r0) * (a1 - a0) * 6;
      for (; offset < end; offset += 6) {
        const left = indices[offset];
        const ring = Math.floor((left - 1) / angular), a = (left - 1) % angular;
        assert.ok(ring >= r0 && ring < r1 && a >= a0 && a < a1);
        assert.equal(visited[left - 1]++, 0);
        const right = a === angular - 1 ? left + 1 - angular : left + 1;
        assert.equal(indices[offset + 1], right);
        assert.equal(indices[offset + 2], left + angular);
        assert.equal(indices[offset + 3], right);
        assert.equal(indices[offset + 4], right + angular);
        assert.equal(indices[offset + 5], left + angular);
      }
    }
    checkRange(0, 49, 0, angular);
    assert.equal(coreCount, offset);
    assert.equal(sectors.length, 8);
    const width = angular / 8;
    for (const [s, sector] of sectors.entries()) {
      assert.equal(sector.firstIndex, offset);
      assert.equal(sector.halfSpan, Math.PI / 8);
      assert.equal(sector.midAngle, (s + .5) * Math.PI / 4);
      // An 8x8 patch reuses the 9x9 vertices along its shared edges.
      assert.equal(new Set(indices.subarray(offset, offset + 8 * 8 * 6)).size, 81);
      const guardEnd = 49 + sector.guardCount / (width * 6);
      assert.ok(Number.isInteger(guardEnd) && guardEnd < rings - 1);
      assert.ok(verts[(1 + guardEnd * angular) * 2] >= 6);
      checkRange(49, guardEnd, s * width, (s + 1) * width);
      assert.equal(offset, sector.firstIndex + sector.guardCount);
      checkRange(guardEnd, rings - 1, s * width, (s + 1) * width);
      assert.equal(sector.count, offset - sector.firstIndex);
    }
    assert.equal(offset, indices.length);
    assert.ok(visited.every(count => count === 1));
  });
}

test('Pier dive draws displaced near rings once on both sides of the lens while retaining distant culling', () => {
  const grid = buildPolarGrid(384);
  const inputs = [{}, {}, {}];
  const ocean = Object.assign(Object.create(OceanSurface.prototype), {
    _bg1Key: inputs, ocean: { parity: 0 }, bg0: [{}], grids: [grid], coarse: 0, params: {},
  });
  const draws = new Map();
  const pass = {
    setPipeline() {}, setBindGroup() {}, setVertexBuffer() {}, setIndexBuffer() {},
    drawIndexed(count, instances, first) {
      assert.equal(instances, 1);
      assert.ok(!draws.has(first));
      draws.set(first, count);
    },
  };
  // At 432 the first visible wave is carried forward from sector 2,
  // behind the camera. By 456 the top-only pass needs sector 0 as well.
  for (const [frame, side, missing] of [[252, 0], [420, 1], [432, 0, 2], [444, -1, 0], [456, -1, 0]]) {
    const { eye, target } = trackPose('Pier dive', frame / 60);
    const d = target.map((v, i) => v - eye[i]);
    const forward = d.map(v => v / Math.hypot(...d));
    ocean.params.camSide = side;
    ocean.getGridParams(eye[1]);
    draws.clear();
    ocean.draw(pass, ...inputs, forward);
    assert.equal(draws.get(0), grid.coreCount);
    for (const s of grid.sectors) {
      const count = draws.get(s.firstIndex);
      assert.ok(count === s.guardCount || count === s.count);
    }
    if (missing != null) {
      const s = grid.sectors[missing];
      assert.equal(draws.get(s.firstIndex), s.guardCount);
    }
  }
  for (const y of [1.99, 2.8, 3.68, -4]) {
    ocean.params.camSide = y > 0 ? -1 : 1;
    ocean.getGridParams(y);
    draws.clear();
    ocean.draw(pass, ...inputs, [0, 0, -1]);
    assert.ok(draws.size < grid.sectors.length + 1);
    for (const s of grid.sectors) {
      if (draws.has(s.firstIndex)) assert.equal(draws.get(s.firstIndex), s.count);
    }
  }
});
