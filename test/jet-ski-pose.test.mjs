import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { getFloaterTemplate } from '../src/scene/floaterMeshes.js';
import { TerrainSystem, TERRAIN_WGSL, SHADOW_DEPTH_WGSL } from '../src/scene/terrain.js';

test('the rider and its shadow rotate only the complete helmet', () => {
  const { helmetVertex, positions } = getFloaterTemplate('jetski').mesh;
  assert.ok(helmetVertex > 0 && helmetVertex * 3 < positions.length);
  assert.equal(helmetVertex % 3, 0);
  for (const shader of [TERRAIN_WGSL, SHADOW_DEPTH_WGSL]) {
    assert.ok(shader.includes(`const HELMET_FIRST = ${helmetVertex}u;`));
    assert.match(shader, /== 6u && vi >= HELMET_FIRST\) \{ m = riderPose\(m\);/);
  }
  for (let k = 3 * helmetVertex; k < positions.length; k += 3) {
    const x = positions[k], y = positions[k+1], z = positions[k+2];
    assert.ok(y > 1.16, 'a non-helmet part would rotate');
    assert.ok(.12 * (Math.abs(x) + Math.abs(z - .043)) < .05, 'exceeds headroom for culling');
  }
});

test('multiple riders use the correct shadow transforms when grouped with other props', () => {
  const t = Object.create(TerrainSystem.prototype);
  t.shTerBg1 = 'props';
  t.floaterBaseSlot = 110;
  t._floaterGroups = [
    { start: 0, count: 4 }, { start: 4, count: 2, shadow: 'riders' }, { start: 6, count: 1 },
  ];
  const draws = [];
  let group;
  t.drawFloatersShadow({
    setPipeline() {}, setVertexBuffer() {},
    setBindGroup(i, value) { if (i === 1) group = value; },
    draw(n, count, first, slot) { draws.push([group, slot, count]); },
  });
  assert.deepEqual(draws, [['props',110,4], ['riders',4,2], ['props',116,1]]);
});

test('the detailed craft uses the same indexed triangle range and instance in all three views', () => {
  const t = Object.create(TerrainSystem.prototype);
  t.floaterBaseSlot = 110;
  t.getPipeline = () => ({});
  const index = {};
  t._floaterGroups = [{ start: 4, count: 1, shadow: {}, draw: {}, ib: index, indexCount: 929142 * 3 }];
  const calls = [];
  const pass = {
    setPipeline() {}, setBindGroup() {}, setVertexBuffer() {},
    setIndexBuffer(buffer, format) {
      assert.equal(buffer, index);
      assert.equal(format, 'uint32');
    },
    drawIndexed(...args) { calls.push(args); },
  };
  t._drawProps(pass, 4, {});
  t._drawProps(pass, 1, {});
  t.drawFloatersShadow(pass);
  assert.deepEqual(calls, Array(3).fill([929142 * 3, 1, 0, 0, 4]));
});

test('the visor footprint is sampled before terrain depth can cause divergent control flow', () => {
  const footprint = TERRAIN_WGSL.indexOf('jetPixelHeight = fwidth(i.jetLocal.y)');
  const early = TERRAIN_WGSL.indexOf('surfaceMode() == 0u && wdepth >= 0.8');
  assert.ok(footprint > 0 && footprint < early);
  assert.doesNotMatch(TERRAIN_WGSL.slice(early), /fwidth\(i\.jetLocal/);
});

test('Naga validates the posed rider in main, mirror and shadow shaders',
  { skip: !process.env.WATER_WGSL_VALIDATOR }, async () => {
    const { validateWgsl } = await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
    for (const shader of [TERRAIN_WGSL, SHADOW_DEPTH_WGSL]) {
      const result = await validateWgsl(shader);
      assert.ok(result.ok, result.error);
    }
  });
