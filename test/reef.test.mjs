import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { islandHeight } from '../src/scene/islandHeight.js';
import { covePiles } from '../src/scene/cove.js';
import { buildPier } from '../src/scene/pier.js';
import { buildReef } from '../src/scene/reef.js';
import { applyReefVisibility } from '../src/scene/reefVisibility.js';
import { source } from '../src/scene/reefVisibilityData.js';
import { buildTerrain } from '../src/scene/terrainGeometry.js';

function checkMesh({ positions: p, normals: n, colors, indices }, bounds) {
  assert.equal(p.length, n.length);
  assert.equal(p.length, colors.length);
  assert.equal(indices.length % 3, 0);
  assert.ok(indices.length && colors.every(Number.isFinite));
  for (let i = 0; i < p.length; i += 3) {
    for (let k = 0; k < 3; k++) assert.ok(p[i + k] >= bounds[k] && p[i + k] <= bounds[k + 3]);
    assert.ok(Math.abs(Math.hypot(n[i], n[i + 1], n[i + 2]) - 1) < 1e-5);
  }
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, c = indices[i + 2] * 3;
    assert.ok(Math.max(a, b, c) < p.length);
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = n[a] + n[b] + n[c], ny = n[a + 1] + n[b + 1] + n[c + 1], nz = n[a + 2] + n[b + 2] + n[c + 2];
    const facing = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * ny + (ux * vy - uy * vx) * nz;
    assert.ok(facing > 0, 'degenerate triangle or winding inconsistent with the lighting normals');
  }
}

test('Seeded reef stays submerged, fits the culling volume and includes moving blades', () => {
  const reef = buildReef(islandHeight);
  checkMesh(reef, [-25, -10, 214, 25, -0.25, 265]);
  // Hold the original allocation and track the close-up additions separately.
  const base = buildReef(islandHeight, { fine: false });
  assert.ok(base.indices.length / 3 <= 77297);
  assert.ok(base.positions.length / 3 <= 56761);
  assert.ok((reef.indices.length - base.indices.length) / 3 <= 11500);
  assert.ok((reef.positions.length - base.positions.length) / 3 <= 7300);
  assert.deepEqual(reef, buildReef(islandHeight));
  assert.ok(reef.colors.some((c, i) => i % 3 === 0 && c < 0));
  // Signed green is a material flag interpolated with the vertex colours.
  // A shared edge across the two signs would paint cracks onto the coral.
  let living = 0, rock = 0;
  for (let i = 0; i < reef.indices.length; i += 3) {
    const material = Math.sign(reef.colors[reef.indices[i] * 3 + 1]);
    for (let j = i; j < i + 3; j++) {
      const k = reef.indices[j] * 3;
      assert.equal(Math.sign(reef.colors[k + 1]), material);
      if (reef.colors[k] < 0) assert.equal(material, -1);
    }
    if (material < 0) living++;
    else rock++;
  }
  assert.ok(living > 10000 && rock > 10000);
});

test('near reef detail is local and the ray bake follows the rendered geometry without changing material flags', () => {
  const { heightAt } = buildTerrain();
  const reef = buildReef(heightAt);
  const { positions, indices, colors } = reef;
  assert.equal(createHash('sha256').update(positions).update(indices).digest('hex'), source,
    'Run node scripts/bake-reef-visibility.mjs');
  const base = buildReef(heightAt, { fine: false });
  // Count new points without depending on the insertion order of the rings.
  const keys = new Set();
  const key = (p, i) => [p[i], p[i+1], p[i+2]].join('/');
  for (let i = 0; i < base.positions.length; i += 3) keys.add(key(base.positions, i));
  let extra = 0, shaded = 0;
  const untinted = colors.slice();
  applyReefVisibility(reef);
  for (let i = 0; i < positions.length; i += 3) {
    if (!keys.has(key(positions, i))) {
      assert.ok(Math.hypot(positions[i], positions[i+2] - 250) < 12 && positions[i+2] < 250);
      extra++;
    }
    assert.equal(Math.sign(colors[i + 1]), Math.sign(untinted[i + 1]));
    if (colors[i] < 0) assert.equal(colors[i], untinted[i]);
    else {
      assert.ok(colors[i] >= .469 * untinted[i] && colors[i] <= untinted[i]);
      if (colors[i] < .85 * untinted[i]) shaded++;
    }
  }
  assert.ok(extra > 6000 && shaded > 1500);
  assert.throws(() => applyReefVisibility({ colors: new Float32Array(3) }), /Rebake/);
});

test('Sea fans retain tapered forks and staghorn shoots vary in arc, growth band and pigment', () => {
  const { positions: p, colors: c, indices } = buildReef(islandHeight);
  const tones = new Set();
  let forks = 0, links = 0, thick = 0, fine = 0;
  let short = 0, long = 0, bent = 0, narrow = 0, broad = 0, shoots = 0, domes = 0;
  // A branch starts with a strip of quads. Measure the rings of the
  // foreground colonies directly, independently of their emission order.
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i], n = indices[i + 2] - a - 1;
    if (n < 3 || n > 6 || indices[i + 1] !== a + 1 || indices[i + 6 * n - 3] !== a + n - 1) continue;
    const v = 3 * a;
    if (c[v + 1] >= 0 || c[v] <= 0) continue;
    if (n === 3 && Math.hypot(p[v] + 2.5, p[v + 2] - 245.4) < 1.68) {
      if (indices[i + 18] === a + 3 && indices[i + 20] === a + 6) forks++;
      else links++;
      const edge = Math.hypot(p[v] - p[v + 3], p[v + 1] - p[v + 4], p[v + 2] - p[v + 5]);
      if (p[v + 1] < -4.8 && edge > .045) thick++;
      if (p[v + 1] > -4.8 && edge < .014) fine++;
    }
    if (n < 5 || Math.hypot(p[v] - 2.9, p[v + 2] - 244.1) > 1.44) continue;
    // Count each shoot once, starting at its root rather than an inner ring.
    if (indices[i-3] === a-1 && indices[i-2] === a && indices[i-1] === a+n-1) continue;
    const end = i + 18 * n;
    if (indices[end] !== a + 3 * n) continue;
    const pointed = indices[end + 2] === a + 4 * n;
    const rounded = indices[end + 2] === a + 4 * n + 1 &&
      indices[end + 6 * n] === a + 4 * n && indices[end + 6 * n + 2] === a + 5 * n;
    if (!pointed && !rounded) continue;
    shoots++;
    const delta = (ring) => {
      const d = [0, 0, 0], start = v + 3 * n * ring;
      for (let k = 0; k < 3 * n; k++) d[k % 3] += (p[start + k + 3 * n] - p[start + k]) / n;
      return d;
    };
    const u = delta(0), m = delta(1), w = delta(2), tip = Math.hypot(...w);
    const length = Math.hypot(...u) + Math.hypot(...m) + tip;
    if (length < .225) short++;
    if (length > .37) long++;
    if (tip / length < .16) narrow++;
    if (tip / length > .24) broad++;
    const cosine = (a, b) => (a[0]*b[0] + a[1]*b[1] + a[2]*b[2]) / (Math.hypot(...a) * Math.hypot(...b));
    if (cosine(u, w) < .95) bent++;
    assert.ok(Math.min(cosine(u, m), cosine(m, w)) > .7, 'distribute each bend across both shoulders');
    if (rounded) {
      domes++;
      assert.ok(cosine(w, delta(3)) > .999, 'each rounded cap follows the local growth axis');
    }
    tones.add(c[v + 9 * n + 2].toFixed(2));
  }
  assert.ok(forks > 880 && links > 35 && links < forks * .18, 'retain sparse connections and free growing tips');
  assert.ok(thick > 20 && fine > 80, 'preserve strong basal veins and fine perimeter growth');
  assert.equal(shoots, 140);
  assert.ok(domes >= 80);
  assert.ok(short > 8 && long > 25 && bent > 60, 'keep both short and long curved shoots');
  assert.ok(narrow > 15 && broad > 12 && tones.size > 20, 'vary the length and colour of the new growth');
});

test('near staghorn corallites have pale lips and recessed centres', () => {
  const { positions: p, colors, indices } = buildReef(islandHeight);
  let cups = 0;
  for (let i = 0; i + 35 < indices.length; i += 3) {
    // Four side quads followed by a rim that closes at a single centre.
    const a = indices[i], cap = i + 24;
    if (indices[i + 2] !== a + 5 || indices[cap] !== a + 4 || indices[cap + 2] !== a + 8 ||
        indices[cap + 9] !== a + 7 || indices[cap + 10] !== a + 4 || indices[cap + 11] !== a + 8) continue;
    if (colors[3 * a + 1] >= 0 || Math.hypot(p[3 * a] - 2.9, p[3 * a + 2] - 244.1) > 1.44) continue;
    const ring = v => [0, 1, 2].map(d => .5 * (p[3 * v + d] + p[3 * (v + 2) + d]));
    const foot = ring(a), lip = ring(a + 4), centre = 3 * (a + 8);
    const axis = lip.map((x, k) => x - foot[k]);
    const inset = lip.reduce((s, x, k) => s + axis[k] * (x - p[centre + k]), 0) / Math.hypot(...axis);
    if (inset <= 0) continue;
    const rim = 3 * (a + 4);
    const radius = Math.hypot(...lip.map((x, k) => x - p[rim + k]));
    assert.ok(inset > .11 * radius && inset < .19 * radius);
    assert.ok(colors[centre] < .55 * colors[rim]);
    cups++;
  }
  assert.ok(cups > 350, 'retain growth on the sides of the near colony');
});

test('long shoots close through a rounded rim and moving seagrass narrows to a point', () => {
  const { positions, colors, indices } = buildReef(islandHeight);
  let domes = 0, blades = 0;
  for (let k = 0; k < indices.length; k += 3) {
    const a = indices[k], b = indices[k + 1], c = indices[k + 2];
    if (colors[3 * a + 1] >= 0 || colors[3 * a] <= 0) continue;
    if (colors[3 * b] > 0 && colors[3 * c] < 0) {
      const tip = k + 8 * 3;
      assert.equal(indices[tip], a + 8);
      assert.equal(indices[tip + 1], a + 9);
      assert.equal(indices[tip + 2], a + 10, 'last segment must meet at a single growing tip');
      assert.ok(colors[3 * (a + 10)] < 0);
      blades++;
    }
    // Four six-sided rings carry the branch base, bend, neck and rim.
    const cap = k + 3 * 6 * 6; // three bands of six quads
    if (b !== a + 1 || c !== a + 7 || indices[cap] !== a + 18 || indices[cap + 2] !== a + 24) continue;
    const diameter = (i) => Math.hypot(...[0, 1, 2].map(d =>
      positions[3 * i + d] - positions[3 * (i + 3) + d]));
    const ratio = diameter(a + 18) / diameter(a + 12);
    assert.ok(ratio > .6 && ratio < .8, 'rolled edge between the branch and its apex');
    domes++;
  }
  assert.ok(domes >= 20 && blades > 300);
});

test('The near reef has exposed ledges, overhangs and rooted colonies on the rendered seabed', () => {
  const { heightAt } = buildTerrain();
  const reef = buildReef(heightAt);
  checkMesh(reef, [-25, -10, 214, 25, -0.25, 265]);
  const { positions: p, normals: n, colors } = reef;
  for (const [x, z] of [[-2.5, 245.4], [2.9, 244.1], [-4.1, 239.8]]) {
    let buried = 0, upward = 0, downward = 0, crown = 0;
    for (let i = 0; i < p.length; i += 3) {
      if (colors[i] < 0 || Math.hypot(p[i] - x, p[i + 2] - z) > 1.3) continue;
      const rise = p[i + 1] - heightAt(p[i], p[i + 2]);
      if (rise < 0) buried++;
      if (rise > 1.55) crown++;
      if (rise > 0.3 && rise < 1.2) {
        if (n[i + 1] > 0.45) upward++;
        if (n[i + 1] < -0.45) downward++;
      }
    }
    assert.ok(buried > 0 && crown > 200, 'base must enter the sand and retain a branching crown');
    assert.ok(upward > 75 && downward > 75, 'retain both light-facing and sheltered surfaces');
  }
});

test('both edges of each seagrass root emerge from sand clear of the limestone', () => {
  const { heightAt } = buildTerrain();
  const { positions: p, colors: c, indices } = buildReef(heightAt);
  const roots = new Set();
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, d = indices[i + 2] * 3;
    // Fixed lower edge of a moving strip. Its two faces use separate vertices.
    if (c[a] > 0 && c[b] > 0 && c[d] < 0) { roots.add(a); roots.add(b); }
  }
  const points = [];
  for (const i of roots) {
    const x = p[i], z = p[i + 2], y = heightAt(x, z);
    assert.ok(p[i + 1] < y && p[i + 1] > y - .05);
    points.push({ x, y, z });
  }
  assert.ok(points.length > 400);
  for (let i = 0; i < indices.length; i += 3) {
    const a = indices[i] * 3, b = indices[i + 1] * 3, d = indices[i + 2] * 3;
    if (c[a + 1] < 0) continue;
    const minX = Math.min(p[a], p[b], p[d]), maxX = Math.max(p[a], p[b], p[d]);
    const minZ = Math.min(p[a+2], p[b+2], p[d+2]), maxZ = Math.max(p[a+2], p[b+2], p[d+2]);
    const edge = (u, v, x, z) => (p[v+2] - p[u+2]) * (x - p[u]) - (p[v] - p[u]) * (z - p[u+2]);
    const area = edge(a, b, p[d], p[d+2]);
    if (area <= 0) continue;
    for (const { x, y, z } of points) {
      if (x < minX || x > maxX || z < minZ || z > maxZ) continue;
      const u = edge(b, d, x, z), v = edge(d, a, x, z), w = edge(a, b, x, z);
      if (u < 0 || v < 0 || w < 0) continue;
      assert.ok((u * p[a+1] + v * p[b+1] + w * p[d+1]) / area <= y);
    }
  }
});

test('Pier and reflection proxy cover the same water contacts with fewer triangles in the proxy', () => {
  const pier = buildPier(islandHeight), proxy = buildPier(islandHeight, true);
  assert.ok(proxy.indices.length < pier.indices.length / 2);
  for (const mesh of [pier, proxy]) {
    checkMesh(mesh, [8, -5, 121, 25, 6, 168]);
    const p = mesh.positions;
    for (const { x, z, r } of covePiles) {
      const ground = islandHeight(x, z);
      let bottom = Infinity, top = -Infinity;
      for (let i = 0; i < p.length; i += 3) {
        if (Math.abs(Math.hypot(p[i] - x, p[i + 2] - z) - r) > 1e-4) continue;
        bottom = Math.min(bottom, p[i + 1]);
        top = Math.max(top, p[i + 1]);
      }
      assert.ok(bottom < ground && top > 1.65);
    }
  }
});
