import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { getFloaterTemplate } from '../src/scene/floaterMeshes.js';
import { buildJetSki, jetSkiGeometry } from '../src/scene/jetSkiMesh.js';
import { source } from '../src/scene/jetSkiVisibilityData.js';

test('Gelatin contact bake matches the moulds and preserves glazing and matte fabric', () => {
  const { positions, normals, colors: raw } = jetSkiGeometry();
  assert.equal(createHash('sha256').update(positions).update(normals).digest('hex'), source,
    'Run node scripts/bake-jet-ski-visibility.mjs');
  const { colors } = getFloaterTemplate('jetski').mesh;
  let shaded = 0, glazing = 0;
  for (let k = 0; k < colors.length; k += 3) {
    const gain = colors[k] / raw[k];
    assert.ok(gain >= .47999 && gain <= 1);
    if (gain < .87) shaded++;
    // Mirror the watercraft shader's two blue-channel thresholds. Only
    // mirrors, deflector and visor may enter its tinted glass range.
    if (colors[k] < .05 && colors[k+2] - colors[k+1] > .009) {
      assert.equal(gain, 1);
      assert.ok(colors[k+2] - colors[k+1] > .023);
      const y = positions[k+1], z = positions[k+2];
      assert.ok((y > 1.22 && z > -.1) || (y > .64 && y < .95 && z > .55));
      glazing++;
    }
  }
  assert.ok(shaded > 1000 && glazing > 100);
});

test('jet ski and rider are one deterministic, bounded mesh with outward-facing winding', () => {
  const tpl = getFloaterTemplate('jetski');
  assert.equal(tpl, getFloaterTemplate('jetski'));
  const { positions, normals, colors } = tpl.mesh;
  assert.deepEqual(tpl.mesh, buildJetSki().mesh);
  assert.equal(positions.length % 9, 0);
  assert.equal(normals.length, positions.length);
  assert.equal(colors.length, positions.length);
  assert.ok(colors.every((c) => c >= 0 && c <= 1));
  // Budget for the curved hull, separate fingers and helmet vents in the
  // same draw. Keep the full assembly within 48k unindexed vertices.
  assert.ok(positions.length / 9 <= 16_000);
  for (let i = 0; i < positions.length; i += 9) {
    const [ax, ay, az, bx, by, bz, cx, cy, cz] = positions.subarray(i, i + 9);
    const x = (by - ay) * (cz - az) - (bz - az) * (cy - ay);
    const y = (bz - az) * (cx - ax) - (bx - ax) * (cz - az);
    const z = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
    for (let j = i; j < i + 9; j += 3) {
      const [nx, ny, nz] = normals.subarray(j, j + 3);
      assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 1e-5);
      assert.ok(nx * x + ny * y + nz * z > 0, `flipped or degenerate triangle ${i / 9}`);
    }
  }
});

test('rider and helmet ranges are complete, non-overlapping triangles inside one mesh', () => {
  const { positions: p, riderVertex, helmetVertex } = buildJetSki().mesh;
  assert.ok(0 < riderVertex && riderVertex < helmetVertex && helmetVertex < p.length / 3);
  assert.equal(riderVertex % 3, 0);
  assert.equal(helmetVertex % 3, 0);
  for (let v = 0; v < p.length / 3; v++) {
    const y = p[3 * v + 1];
    if (v < riderVertex) assert.ok(y < 1);
    else if (v < helmetVertex) assert.ok(y > .15 && y < 1.35);
    else assert.ok(y > 1.18 && y < 1.53);
  }
});

test('vent creases blend into one smooth painted prow ahead of the hood latch', () => {
  const { positions: p, normals: n } = buildJetSki().mesh;
  const corners = new Map();
  for (let i = 0; i < p.length; i += 3) {
    if (Math.abs(p[i + 2] - 1.53) > 1e-6 || p[i + 1] < .476) continue;
    const key = p.slice(i, i + 3).join(',');
    if (!corners.has(key)) corners.set(key, new Set());
    corners.get(key).add(n.slice(i, i + 3).join(','));
  }
  assert.ok(corners.size >= 9);
  for (const normals of corners.values()) assert.equal(normals.size, 1);
});

test('balanced paired hull samples progress from transom to bow', () => {
  const { samples, size, density, volume } = getFloaterTemplate('jetski');
  assert.equal(samples.length, 8);
  assert.ok(Math.abs(size[0] - 1.22) < .001 && Math.abs(size[2] - 3.35) < .001);
  assert.ok(density * volume > 360 && density * volume < 430);
  let sumZ = 0;
  for (let i = 0; i < samples.length; i += 2) {
    const [x, y, z] = samples[i];
    assert.ok(x < 0 && -x < size[0] / 2 && Math.abs(z) < size[2] / 2);
    assert.equal(y, 0);
    assert.deepEqual(samples[i + 1], [-x, 0, z]);
    if (i) assert.ok(z > samples[i - 2][2]);
    sumZ += z;
  }
  assert.ok(Math.abs(sumZ) < 1e-6);
});

test('both bonnet stripes share normals with the fairing and retain sharp shoulder edges', () => {
  const { mesh: { positions: p, normals: n, colors: c } } = getFloaterTemplate('jetski');
  // Sample both sides above the louvres at the same longitudinal station.
  for (const side of [-1, 1]) for (const [width, height, hard] of [[.53, .96, false], [.435, .978, false], [.8, .81, true]]) {
    const normals = new Set(), colors = new Set();
    for (let k = 0; k < p.length; k += 3) {
      if (Math.abs(p[k] - side * width * .264) > 1e-6 ||
          Math.abs(p[k+1] - (.321 + height * (.58 - .321))) > 1e-6 ||
          Math.abs(p[k+2] - 1.36) > 1e-6) continue;
      normals.add(n.slice(k, k + 3).join(','));
      colors.add(c.slice(k, k + 3).join(','));
    }
    assert.equal(colors.size, 2, 'paint boundary');
    assert.equal(normals.size, hard ? 2 : 1);
  }
});

test('visor tint is continuous across the inner rings and remains in the glass palette', () => {
  const { mesh: { positions: p, colors: c } } = getFloaterTemplate('jetski');
  for (const [y, z] of [[1.329 - .013, .097 + .169], [1.372 - .007, .097 + .177]]) {
    const colors = new Set();
    for (let k = 0; k < p.length; k += 3) {
      if (Math.abs(p[k]) > 1e-6 || Math.abs(p[k+1] - y) > 1e-6 || Math.abs(p[k+2] - z) > 1e-6) continue;
      colors.add(c.slice(k, k + 3).join(','));
      assert.ok(c[k] < .05 && c[k+2] - c[k+1] > .023);
    }
    assert.equal(colors.size, 1);
  }
});
