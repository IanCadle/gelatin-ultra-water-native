import test from 'node:test';
import assert from 'node:assert/strict';
import { Floaters } from '../src/scene/floaters.js';
import { buildTerrain } from '../src/scene/terrainGeometry.js';

test('seabed culling preserves contact through drift, grounding, and the grid edge', () => {
  const { heightAt } = buildTerrain();
  assert.equal(heightAt.upperBound(1199, 0, 2), Infinity);
  let exactCalls = 0, boundedCalls = 0;
  const exact = new Floaters({ heightAt: (x, z) => { exactCalls++; return heightAt(x, z); } });
  const bounded = (x, z) => { boundedCalls++; return heightAt(x, z); };
  bounded.upperBound = heightAt.upperBound;
  const fast = new Floaters({ heightAt: bounded });
  const a = exact.add('barrel', [5, .2, 154], .55);
  const b = fast.add('barrel', [5, .2, 154], .55);
  // Drift from the deep cove across the shore, then beyond the mesh.
  for (let i = 0; i < 240; i++) {
    const x = i < 220 ? 5 : 1201;
    const z = 154 - i * .125;
    for (const body of [a, b]) {
      body.pos[0] = x; body.pos[2] = z;
      body.angVel[2] = .5;
    }
    exact.step(1 / 60);
    fast.step(1 / 60);
    assert.deepEqual(b.pos, a.pos);
    assert.deepEqual(b.quat, a.quat);
    if (i === 30) assert.equal(boundedCalls, 0);
    if (i === 219) assert.ok(boundedCalls > 0 && boundedCalls < exactCalls);
  }
  assert.deepEqual(fast.impacts, exact.impacts);
});

test('passive floats ride successive crests and settle at their Archimedes draft', () => {
  for (const fps of [30, 60, 250]) {
    for (const kind of ['buoy', 'barrel', 'crate']) {
      const world = new Floaters({ heightAt: () => -12 });
      const b = world.add(kind, [0, .2, 0], 0);
      const result = new Float32Array(4 * b.world.length);
      const label = kind + ' at ' + fps + ' Hz';
      let high = -Infinity, low = Infinity;
      for (let i = 0; i < 12 * fps; i++) {
        const t = i / fps;
        // Two swell components, followed by calm water. Every point sees
        // the same height to isolate heave from rolling and pitching.
        const h = t < 6 ? .55 * Math.cos(2.4 * t) + .14 * Math.sin(5.8 * t) : 0;
        for (let j = 0; j < result.length; j += 4) result[j] = h;
        world.ingest({ result, resultCount: b.world.length, resultTime: t, resultTag: world.layout }, 0);
        world.step(1 / fps);
        if (t < .75 || t >= 6) continue;
        high = Math.max(high, b.pos[1]);
        low = Math.min(low, b.pos[1]);
        assert.ok(b.wet, label + ' lost all immersed cells');
      }
      assert.ok(high - low > 1, label + ' should still rise and fall with the swell');
      let fraction = 0;
      for (const p of b.world) fraction += Math.max(0, Math.min(1, .5 - p[1] / b.desc.cellHeight));
      assert.ok(Math.abs(fraction / b.world.length - b.desc.density / 1025) < .002, label);
      assert.ok(Math.abs(b.vel[1]) < .002, label);
    }
  }
});

test('vertical drag acts only while immersed', () => {
  const world = new Floaters({ heightAt: () => -12 });
  const b = world.add('barrel', [0, 3, 0], 0);
  world.step(.1);
  assert.equal(b.wet, false);
  assert.ok(Math.abs(b.vel[1] + .981) < 1e-6);
  for (let i = 0; i < 60; i++) world.step(1 / 60);
  assert.ok(b.wet);
  assert.ok(world.impacts.length > 0);
});
