import test from 'node:test';
import assert from 'node:assert/strict';
import { triangleAudit } from '../src/engine/triangleAudit.js';

test('camera audit counts instancing and strips and separates shadow refreshes from the normal frame', () => {
  const calls = [];
  const pass = {
    draw(...args) { assert.equal(this, pass); calls.push(args); },
    drawIndexed(...args) { assert.equal(this, pass); calls.push(args); },
    setPipeline() { assert.equal(this, pass); },
    end() { assert.equal(this, pass); },
  };
  const terrain = {
    drawMain(p) { p.drawIndexed(21, 8, 12, 23, 7); },
    drawReflection(p) { p.drawIndexed(18); },
    drawStaticShadow(p) { p.drawIndexed(30, 10); },
    drawFloatersShadow(p) { p.draw(12, 2); },
  };
  const shoal = { draw: p => p.drawIndexed(6, 3) };
  const small = () => ({ draw: p => p.draw(3, 7) });
  const caustics = { encodeRender(encoder) {
    const p = encoder.beginRenderPass({});
    p.drawIndexed(9);
    p.end();
  }};
  const falls = { curtain: {}, draw(p) {
    p.setPipeline(this.curtain);
    p.draw(10, 4);
    p.setPipeline({});
    p.draw(3, 30);
  }};
  const audit = triangleAudit({ terrain, shoal, surface: small(), spray: small(), snow: small(), caustics });
  audit.start(null, null);
  assert.equal(audit.result(), undefined);
  for (let run = 0; run < 2; run++) {
    audit.start(null, falls);
    for (let i = 0; i < 2; i++) {
      audit.begin();
      if (!i) terrain.drawStaticShadow(pass);
      terrain.drawMain(pass);
      shoal.draw(pass);
      terrain.drawReflection(pass);
      terrain.drawFloatersShadow(pass);
      caustics.encodeRender({ beginRenderPass: () => pass });
      falls.draw(pass);
      audit.end();
    }
    assert.deepEqual(audit.result(), { frames: 2, minMain: 124, maxMain: 124, totals: {
      opaque: 124, water: 64, particles: 60, reflection: 12, movingShadow: 16,
      caustics: 6, staticShadow: 100, main: 248, recurring: 282,
    }});
  }
  assert.deepEqual(calls[1], [21, 8, 12, 23, 7]);
});
