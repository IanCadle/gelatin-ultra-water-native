import test from 'node:test';
import assert from 'node:assert/strict';
import { getFloaterTemplate } from '../src/scene/floaterMeshes.js';

test('both barrel ends close the rim with outward-facing triangles', () => {
  const { mesh: { positions: p }, size } = getFloaterTemplate('barrel');
  for (const sign of [-1, 1]) {
    const end = sign * size[0] / 2;
    let area = 0, radius = 0;
    for (let i = 0; i < p.length; i += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.subarray(i, i + 9);
      if (ax !== end || bx !== end || cx !== end) continue;
      const crossX = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
      assert.ok(sign * crossX > 0, `back-facing cap at x=${end}`);
      area += sign * crossX / 2;
      radius = Math.max(radius, Math.hypot(ay, az), Math.hypot(by, bz), Math.hypot(cy, cz));
    }
    // The inscribed rim polygon covers nearly the full disk.
    assert.ok(area > .98 * Math.PI * radius ** 2 && area <= Math.PI * radius ** 2);
  }
});

test('timber, ironwork and buoy caps keep outward winding within the original triangle budgets', () => {
  for (const [kind, budget] of [['barrel', 2872], ['crate', 492], ['buoy', 2976]]) {
    const { mesh: { positions: p, normals: n, colors: c } } = getFloaterTemplate(kind);
    assert.ok(p.length / 9 <= budget);
    assert.equal(n.length, p.length);
    assert.equal(c.length, p.length);
    assert.ok(c.every(k => k >= 0 && k <= 1));
    for (let i = 0; i < p.length; i += 9) {
      const [ax, ay, az, bx, by, bz, cx, cy, cz] = p.subarray(i, i + 9);
      const nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
      const ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
      const nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
      for (let j = i; j < i + 9; j += 3) {
        assert.ok(Math.abs(Math.hypot(n[j], n[j+1], n[j+2]) - 1) < 1e-5);
        assert.ok(nx * n[j] + ny * n[j+1] + nz * n[j+2] > 0, 'flipped ' + kind + ' triangle ' + i / 9);
      }
    }
  }
});

test('visual detailing preserves the float dimensions and displacement used for buoyancy', () => {
  for (const [kind, expected, volume] of [
    ['crate', [.9, .9, .9], .729],
    ['barrel', [.95, .664, .664], .28218588982904846],
    ['buoy', [1, 2.1, 1], .5346518667686546],
  ]) {
    const tpl = getFloaterTemplate(kind);
    assert.equal(tpl.samples.length, 8);
    assert.ok(tpl.size.every((d, i) => Math.abs(d - expected[i]) < 1e-6), kind);
    assert.ok(Math.abs(tpl.volume - volume) < 1e-9, kind);
  }
});

test('the lantern has a continuous central lens between the buoy mast and the red cap', () => {
  const { mesh: { positions: p } } = getFloaterTemplate('buoy');
  // A ring inside the cage must cover every section of the 14 cm opening.
  for (let h = 1.07; h < 1.21; h += .01) {
    let triangles = 0;
    for (let i = 0; i < p.length; i += 9) {
      const y = [p[i+1], p[i+4], p[i+7]];
      if (Math.min(...y) > h || Math.max(...y) < h) continue;
      if (Math.hypot(p[i], p[i+2]) < .07) triangles++;
    }
    assert.ok(triangles >= 12, 'missing lens at ' + h);
  }
});
