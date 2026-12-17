import test from 'node:test';
import assert from 'node:assert/strict';
import { FrameTriangles } from '../src/engine/frameTriangles.js';
import { triangleAudit } from '../src/engine/triangleAudit.js';

function encoder() {
  const pass = { calls: [] };
  for (const key of ['setPipeline', 'setBindGroup', 'setIndexBuffer', 'setVertexBuffer',
    'draw', 'drawIndexed', 'drawIndirect', 'drawIndexedIndirect', 'executeBundles']) {
    pass[key] = function (...args) {
      assert.equal(this, pass);
      pass.calls.push([key, ...args]);
    };
  }
  return pass;
}

test('main-camera count preserves all encoded commands across two passes and resets each frame', () => {
  const triangles = new FrameTriangles(), opaque = encoder(), transparent = encoder();
  const offsets = new Uint32Array([0, 256]), curtain = {}, plume = {};
  const commands = [
    ['setBindGroup', 0, {}, offsets, 1, 1],
    ['setBindGroup', 1, {}, [512]],
    ['setVertexBuffer', 0, {}, 32, 100],
    ['setIndexBuffer', {}, 'uint32', 16, 84],
    ['drawIndexed', 21, 8, 12, -23, 7], ['draw', 6], ['draw', 15, 0],
  ];
  const first = triangles.count(opaque);
  for (const [method, ...args] of commands) first[method](...args);
  assert.deepEqual(opaque.calls, commands);
  assert.equal(triangles.total, 58);
  const next = triangles.count(transparent, curtain);
  assert.equal(first, next);
  next.setPipeline(curtain);
  next.draw(10, 4);
  next.draw(1, 10);
  next.setPipeline(plume);
  next.draw(3, 30, 0, 5);
  assert.equal(triangles.total, 58 + 32 + 30);
  assert.deepEqual(transparent.calls.at(-1), ['draw', 3, 30, 0, 5]);
  next.setPipeline(curtain);
  triangles.begin();
  assert.equal(triangles.total, 0);
  triangles.count(opaque).drawIndexed(8);
  assert.equal(triangles.total, 2);
});

test('live geometry totals agree with the capture audit across ocean and waterfall draws', () => {
  const triangles = new FrameTriangles();
  const terrain = {
    drawMain(p) { p.drawIndexed(36, 42); },
    drawStaticShadow(p) { p.drawIndexed(3000); },
    drawFloatersShadow(p) { p.drawIndexed(1200); },
    drawReflection(p) { p.drawIndexed(330, 9); },
  };
  const draw = (n, instances) => ({ draw(p) { p.draw(n, instances); } });
  const surface = draw(300, 2), spray = draw(3, 100), shoal = draw(90, 30), snow = draw(3, 60);
  const river = draw(300, 3), falls = {
    curtain: {},
    draw(p) {
      p.setPipeline({});
      p.draw(3, 27);
      p.setPipeline(this.curtain);
      p.draw(100, 5);
      p.setPipeline({});
      p.draw(3, 120, 0, 27);
    },
  };
  const audit = triangleAudit({ terrain, surface, shoal, spray, snow, caustics: {} });
  const pass = encoder();
  for (const inland of [false, true]) {
    audit.start(river, falls);
    audit.begin();
    triangles.begin();
    terrain.drawStaticShadow(pass);
    terrain.drawFloatersShadow(pass);
    terrain.drawReflection(pass);
    const first = triangles.count(pass);
    terrain.drawMain(first);
    if (!inland) shoal.draw(first);
    const water = triangles.count(pass, falls.curtain);
    for (const mesh of inland ? [river, falls] : [surface, spray, snow]) mesh.draw(water);
    audit.end();
    const { totals } = audit.result();
    assert.equal(triangles.total, totals.main);
    assert.ok(totals.recurring > triangles.total);
  }
});

test('opaque command ranges do not suppress rendering or publish a partial total', () => {
  const triangles = new FrameTriangles(), pass = encoder();
  for (const command of [['drawIndirect', {}, 4], ['drawIndexedIndirect', {}, 12], ['executeBundles', [{}]]]) {
    const [key, ...args] = command;
    triangles.begin();
    triangles.count(pass).draw(3);
    triangles[key](...args);
    assert.deepEqual(pass.calls.at(-1), command);
    triangles.count(pass).drawIndexed(90);
    assert.equal(triangles.total, null);
  }
  triangles.begin();
  triangles.count(pass).draw(3);
  assert.equal(triangles.total, 1);
});
