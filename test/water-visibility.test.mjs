import test from 'node:test';
import assert from 'node:assert/strict';
import { BOTH, DEEP, SHALLOW, WaterVisibility } from '../src/scene/waterVisibility.js';
import { composeTRS, drawPebbleTiles } from '../src/scene/terrain.js';
import { getFloaterTemplate } from '../src/scene/floaterMeshes.js';
import { WaveCaustics } from '../src/water/Caustics.js';

const away = [30, -5, 50, 40, 4, 80];
const planes = new Float32Array([1,0,0,5, -1,0,0,5, 0,1,0,20, 0,-1,0,20, 0,0,1,5, 0,0,-1,5]);
function coast(...boxes) {
  return new WaterVisibility({
    terTiles: boxes.map(aabb => ({ aabb })), rockPatches: [],
    scenery: { groups: [], reefBounds: away, pierBounds: away },
  });
}

test('pebble deposits preserve packed offsets, merge neighbours and skip submerged reflections', () => {
  const dry = [0, -0.1, 0, 1, 0.1, 1], wet = [1, -5, 2, 2, -4.2, 3];
  const range = { firstIndex: 96, baseVertex: 48, tiles: [dry, wet, away, wet, dry].map((bounds, i) =>
    ({ firstIndex: i * 12, indexCount: 12, bounds })) };
  const calls = [];
  const pass = { drawIndexed: (...args) => calls.push(args) };
  drawPebbleTiles(pass, planes, range, false);
  assert.deepEqual(calls.splice(0), [[24, 1, 96, 48], [24, 1, 132, 48]]);
  drawPebbleTiles(pass, planes, range, true);
  assert.deepEqual(calls, [[12, 1, 96, 48], [12, 1, 144, 48]]);
  const visibility = new WaterVisibility({ terTiles: [], rockPatches: [],
    scenery: { groups: [], reefBounds: away, pierBounds: away, pebbles: range } });
  assert.equal(visibility.caustics(planes, false), BOTH);
  assert.equal(visibility.reflects(planes), true);
});

test('water work is restricted to the visible depth bands, including the overlap and shafts', () => {
  const empty = coast(away, [-40, -4, -80, -30, 2, -50]);
  assert.equal(empty.reflects(planes), false);
  assert.equal(empty.caustics(planes, false), 0);
  assert.equal(empty.caustics(planes, true), BOTH);
  assert.equal(coast([-1, -.6, 0, 1, 9, 3]).caustics(planes, false), SHALLOW);
  assert.equal(coast([-1, -6, 0, 1, -4.1, 3]).caustics(planes, false), DEEP);
  assert.equal(coast([-1, -3, 0, 1, -1, 3]).caustics(planes, false), BOTH);
  assert.equal(coast([-1, 1, 0, 1, 2, 3]).caustics(planes, false), 0);
  assert.equal(coast([-1, 1, 0, 1, 2, 3]).reflects(planes), true);
});

test('a banked rider and hull remain inside their moving bounds even offshore', () => {
  const vis = coast(away);
  const body = { desc: getFloaterTemplate('jetski'), matrix: new Float32Array(16) };
  const p = body.desc.mesh.positions, m = body.matrix;
  composeTRS([0, 0, 0], [.12, .6, .55], [1,1,1], m, 0);
  vis.sync([body]);
  assert.ok(vis.reflects(planes));
  assert.ok(vis.caustics(planes, false) & SHALLOW);
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = m[k] * p[i] + m[k+4] * p[i+1] + m[k+8] * p[i+2] + m[k+12];
      assert.ok(v >= body.waterBounds[k] - 1e-6 && v <= body.waterBounds[k+3] + 1e-6);
    }
  }
  m[12] = -50;
  vis.sync([body]);
  assert.equal(vis.reflects(planes), false);
  assert.equal(vis.caustics(planes, false), 0);
});

test('each caustic target builds only its own mips, with one neutral reset at sunset', () => {
  const drawn = [], mips = [];
  const c = Object.assign(Object.create(WaveCaustics.prototype), {
    slices: [], targets: [0, 1].map(i => ({ msaaView: i, mipPlan: i })),
    mipgen: { encode(_, i) { mips.push(i); } },
  });
  function frame(mask, y = 1) {
    c.encodeRender({ beginRenderPass({ colorAttachments: [a] }) {
      drawn.push(a.view);
      return { setPipeline() {}, end() {} };
    } }, [0, y, 0], mask);
    c.encodeMips({});
  }
  frame(SHALLOW); frame(0); frame(DEEP); frame(0, -1); frame(BOTH, -1);
  assert.deepEqual(drawn, [0, 1, 0, 1]);
  assert.deepEqual(mips, drawn);
});
