import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGroves, buildRiverGroves, settleGroves, groveContact } from '../src/scene/groves.js';
import { rockClearance } from '../src/scene/rockClearance.js';
import { buildTerrain } from '../src/scene/terrainGeometry.js';
import { covePiles, coveRocks } from '../src/scene/cove.js';
import { buildValley, riverCenter, riverHalfWidth } from '../src/scene/valley.js';
import { channel } from '../src/scene/headwaters.js';

test('palm bark folds stay upright and the crown fits both original detail budgets', () => {
  const { close, distant } = buildGroves(() => 0, []);
  const { positions, normals, colors } = close;
  const sides = 8, row = sides * 3;
  // No rolled edge should fold through the next one, even on the inside of
  // the bend. The grooves are narrow and darker than both adjacent rings.
  const rings = [];
  for (let j = 1; j <= 36; j++) {
    let light = 0;
    for (let i = 0; i < sides; i++) {
      const k = j * row + 3 * i;
      assert.ok(positions[k + 1] > positions[k + 1 - row]);
      const a = i * 2 * Math.PI / sides;
      assert.ok(normals[k] * Math.cos(a) + normals[k + 2] * Math.sin(a) > .7);
      light += colors[k];
    }
    rings.push({ y: positions[j * row + 1], light });
  }
  const grooves = rings.filter(({ y, light }, i) => i > 0 && y > .3 && y < 4 &&
    light < .8 * Math.min(rings[i - 1].light, rings[i + 1].light));
  assert.ok(grooves.length >= 5);
  // At the root flare even one inward fold leaves a spike in silhouette.
  // Compare each low triangle's winding with the outward bark normals.
  const { indices } = close;
  const rootStart = (rings.length + 1) * row;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = indices.subarray(i, i + 3).map(j => 3 * j);
    if (Math.min(positions[a + 1], positions[b + 1], positions[c + 1]) > .5) continue;
    const edge = j => [0, 1, 2].map(k => positions[j + k] - positions[a + k]);
    const [ux, uy, uz] = edge(b), [vx, vy, vz] = edge(c);
    const nx = normals[a] + normals[b] + normals[c];
    const nz = normals[a + 2] + normals[b + 2] + normals[c + 2];
    const fx = uy * vz - uz * vy, fy = uz * vx - ux * vz, fz = ux * vy - uy * vx;
    assert.ok(fx * nx + fz * nz > 0, 'folded root flare');
    // Below the first bark ring, keep the flare within 45° of vertical.
    if (Math.max(a, b, c) >= rootStart) assert.ok(fy < Math.hypot(fx, fz), 'root shoulder forms a shelf');
  }
  function crown(mesh, budget) {
    assert.ok(mesh.indices.length / 3 <= budget);
    assert.ok(mesh.colors.every(v => v > 0 && v <= 1));
    const { positions: p, normals: n } = mesh;
    let top = 0, radius = 0;
    for (let k = 0; k < p.length; k += 3) {
      assert.ok(Math.abs(Math.hypot(n[k], n[k + 1], n[k + 2]) - 1) < 1e-5);
      top = Math.max(top, p[k + 1]);
      radius = Math.max(radius, Math.hypot(p[k] - 2.11, p[k + 2]));
    }
    return { top, radius };
  }
  const near = crown(close, 2112), far = crown(distant, 338);
  assert.ok(Math.abs(near.top - far.top) < .15 && Math.abs(near.radius - far.radius) < .3);
});

test('every leaf panel shares an edge all the way to its stem, even at proxy detail', () => {
  const coast = buildGroves(() => 0, []);
  const river = buildRiverGroves(() => 0, riverCenter, riverHalfWidth);
  for (const g of [coast, river]) {
    for (const mesh of [g.thicket, g.lowThicket, g.bracken, g.lowBracken, g.marram]) {
      const { positions: v, indices } = mesh;
      const stems = new Set(), neighbours = [], edges = new Map();
      for (let i = 0; i < indices.length; i += 3) {
        neighbours[i] = [];
        for (let j = 0; j < 3; j++) {
          const a = indices[i + j], b = indices[i + (j + 1) % 3];
          if (v[a * 3 + 1] < 0 && Math.hypot(v[a * 3], v[a * 3 + 2]) < .38) stems.add(i);
          const edge = Math.min(a, b) * v.length + Math.max(a, b);
          if (edges.has(edge)) {
            const other = edges.get(edge);
            neighbours[other].push(i);
            neighbours[i].push(other);
          } else edges.set(edge, i);
        }
      }
      // Contact through a single point leaves detached-looking diamonds
      // whenever the frond is viewed from the side.
      for (const i of stems) for (const j of neighbours[i]) stems.add(j);
      assert.equal(stems.size, indices.length / 3);
    }
    assert.ok(g.marram.indices.length / 3 <= 80 && g.marram.positions.length / 3 <= 120);
    assert.ok(g.bracken.positions.length / 3 <= 143);
  }
});

test('the two coastal shrub meshes share their roots and leaf tips within the original triangle budgets', () => {
  const { thicket, lowThicket } = buildGroves(() => 0, []);
  const near = thicket.positions, far = lowThicket.positions;
  const points = new Set();
  for (let i = 0; i < near.length; i += 3) points.add(near.subarray(i, i + 3).join(','));
  let roots = 0, tips = 0;
  for (let i = 0; i < far.length; i += 3) {
    if (!points.has(far.subarray(i, i + 3).join(','))) continue;
    if (far[i + 1] < 0) roots++;
    else tips++;
  }
  assert.equal(roots, 3);
  assert.ok(tips >= 12);
  assert.ok(thicket.indices.length / 3 <= 84 && lowThicket.indices.length / 3 <= 36);
});

test('sea grape retains both blade shoulders and tips as the proxy takes over', () => {
  const { bracken, lowBracken } = buildGroves(() => 0, []);
  const near = bracken.positions, far = lowBracken.positions;
  const vertices = new Set();
  for (let i = 0; i < near.length; i += 3) vertices.add(near.subarray(i, i + 3).join(','));
  for (let i = 0; i < far.length; i += 3) assert.ok(vertices.has(far.subarray(i, i + 3).join(',')));
  assert.ok(bracken.indices.length / 3 <= 60 && lowBracken.indices.length / 3 <= 24);
});

test('each shrub lobe and trailing vine connects to a buried stem in both detail levels', () => {
  const coast = buildGroves(() => 0, []);
  const inland = buildRiverGroves(() => 0, riverCenter, riverHalfWidth);
  const grove = [coast.thicket, coast.lowThicket, coast.bracken, coast.lowBracken];
  for (const mesh of [...grove, inland.thicket, inland.lowThicket, inland.bracken, inland.lowBracken]) {
    const { positions, indices } = mesh;
    const neighbours = Array.from({ length: positions.length / 3 }, () => []);
    for (let i = 0; i < indices.length; i += 3) {
      const [a, b, c] = indices.subarray(i, i + 3);
      neighbours[a].push(b, c);
      neighbours[b].push(a, c);
      neighbours[c].push(a, b);
    }
    const rooted = new Set();
    for (let i = 0; i < neighbours.length; i++) {
      const [x, y, z] = positions.subarray(3 * i, 3 * i + 3);
      assert.ok(y >= -1 && y <= 4 && Math.hypot(x, z) < 3);
      if (y < 0 && Math.hypot(x, z) < .38) rooted.add(i);
    }
    if (!grove.includes(mesh)) assert.equal(rooted.size, 1);
    // Set iteration visits the newly appended neighbours as well.
    for (const i of rooted) for (const v of neighbours[i]) rooted.add(v);
    assert.equal(rooted.size, neighbours.length);
  }
});

test('the windward scrub belt follows the sand contour and grounds each bough on the cay', () => {
  const { heightAt } = buildTerrain();
  const g = buildGroves(heightAt, covePiles.concat(coveRocks));
  const belt = g.scrub.filter(p => p.x > 254 && p.z >= -85 && p.z < 155);
  for (let z = -85; z < 155; z += 20) {
    const span = belt.filter(p => p.z >= z && p.z < z + 20);
    assert.ok(span.some(p => p.bracken && heightAt(p.x, p.z) > 3));
    assert.ok(span.some(p => heightAt(p.x, p.z) < 4.5));
  }
  assert.ok(belt.filter(p => p.x > 330 && p.z > 140).length >= 4);
  for (const [distant, budget] of [[false, 177804], [true, 86208]]) {
    const crown = distant ? g.lowBracken : g.bracken;
    const fan = distant ? g.lowThicket : g.thicket;
    const triangles = g.scrub.reduce((total, p) => total + (p.bracken ? crown : fan).indices.length / 3, 0);
    assert.ok(triangles <= budget);
    const verts = crown.positions;
    for (const p of belt) {
      if (!p.bracken) continue;
      const c = Math.cos(p.yaw) * p.size, s = Math.sin(p.yaw) * p.size;
      for (let j = 0; j < verts.length; j += 3) {
        if (verts[j + 1] >= 0) continue;
        const x = p.x + c * verts[j] + s * verts[j + 2];
        const z = p.z - s * verts[j] + c * verts[j + 2];
        assert.ok(p.y + p.height * verts[j + 1] < heightAt(x, z));
      }
    }
  }
});

test('river colonies follow the rendered banks and plunge wall, with a clear central channel', () => {
  const { heightAt } = buildValley();
  const grow = () => buildRiverGroves(heightAt, riverCenter, riverHalfWidth);
  const { palms, scrub, grass, close, thicket, bracken, marram } = grow();
  assert.deepEqual(grow().scrub, scrub);
  const ferns = scrub.reduce((sum, p) => sum + (p.bracken ? bracken : thicket).indices.length, 0);
  const triangles = (palms.length * close.indices.length + ferns +
    grass.length * marram.indices.length) / 3;
  assert.ok(triangles < 400000);
  for (const group of [palms, scrub, grass]) {
    for (const { x, y, z } of group) {
      assert.ok(y > 0 && y <= heightAt(x, z));
      if (z < -3.8) {
        const { level, center, width } = channel(-z);
        assert.ok(Math.abs(x - center) > width + .9 && y > level + .1);
      } else if (z > 6) assert.ok(Math.abs(x - riverCenter(z)) > .54 * riverHalfWidth(z));
      else assert.ok(Math.abs(x) > 6);
    }
    for (const side of [-1, 1]) {
      assert.ok(group.some(p => p.z > 49 && p.z < 77 && (p.x - riverCenter(p.z)) * side > 0));
    }
  }
  assert.ok(scrub.filter(p => p.z < 6 && p.y > 2 && p.y < 15).length > 30);
  for (const side of [-1, 1]) {
    const bank = scrub.filter(p => p.z < -4 && (p.x - channel(-p.z).center) * side > 0);
    assert.ok(bank.some(p => p.z < -150) && bank.some(p => p.z > -20));
    assert.ok(bank.filter(p => p.bracken).length > 20 && bank.filter(p => !p.bracken).length > 20);
    assert.ok(grass.some(p => p.z < -4 && (p.x - channel(-p.z).center) * side > 0));
  }
});

test('palm flares and every grass blade reach the soil on both banks and the coast', () => {
  const { heightAt: valley } = buildValley();
  const { heightAt: island } = buildTerrain();
  const river = buildRiverGroves(valley, riverCenter, riverHalfWidth);
  const coast = buildGroves(island, covePiles.concat(coveRocks));
  assert.ok(river.palms.length > 70 && coast.palms.length > 160);
  assert.ok(river.palms.every(p => p.z > 5), 'trunk on the sheer headwall or upper stream');
  for (const p of river.palms) {
    assert.ok(p.y <= 5, 'palm above the soil-bearing banks');
    const radius = Math.max(1, 1.25 * p.size);
    for (let j = 0; j < 12; j++) {
      const a = j * Math.PI / 6;
      const y = valley(p.x + radius * Math.cos(a), p.z + radius * Math.sin(a));
      assert.ok(y > 0 && Math.abs(y - p.y) <= radius, 'tiny shelf on a steep cliff');
    }
  }
  for (const [field, g] of [[valley, river], [island, coast]]) {
    for (const p of g.palms) {
      for (let j = 0; j < 8; j++) {
        const a = j * Math.PI / 4, r = .53 * p.size;
        const y = field(p.x + r * Math.cos(a), p.z + r * Math.sin(a));
        assert.ok(y > 0 && Math.abs(y - p.y) <= .8 * r, 'unsupported palm on a bare face');
      }
    }
    for (const [plants, mesh] of [[g.palms, g.close], [g.palms, g.distant], [g.grass, g.marram]]) {
      const v = mesh.positions;
      for (let i = 0; i < v.length; i += 3) {
        if (v[i + 1] >= 0) continue;
        for (const p of plants) {
          const a = Math.atan2(v[i + 2], v[i]) - p.yaw;
          const r = Math.hypot(v[i], v[i + 2]) * p.size;
          const y = field(p.x + r * Math.cos(a), p.z + r * Math.sin(a));
          assert.ok(p.y + p.height * v[i + 1] < y, 'exposed root above a rendered triangle');
        }
      }
    }
  }
});

test('a level spot on a steep face cannot host even a relocated river palm', () => {
  const palm = { x: 0, z: 10, y: 3, size: 1, height: 1, yaw: 0 };
  const g = { palms: [palm], scrub: [], grass: [] };
  const shelf = (x, z) => Math.hypot(x, z - 10) < .75 ? 3 : 9;
  settleGroves(g, shelf, [], [], true);
  assert.deepEqual(g.palms, []);
});

test('tilted, anisotropic rocks exclude roots and leaning trunks without clearing unrelated plants', () => {
  const mesh = new Float32Array([
    1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 1, 0, 0, -1,
  ]);
  // Rotate a long axis towards Z, tilt up by 30 degrees and translate.
  const models = new Float32Array([
    0, 1.5, -1.5 * Math.sqrt(3), 0, 0, .25 * Math.sqrt(3), .25, 0, .5, 0, 0, 0, 5, 3, -3, 1,
  ]);
  const plant = (x, z) => ({ x, y: 3, z, size: 1, height: 1, yaw: 0 });
  const clear = rockClearance(mesh, models);
  const leaning = plant(3.55, -3);
  assert.ok(clear(leaning, .7, 11));
  assert.ok(!clear(leaning, .7, 11, 2.15, 0));
  assert.ok(clear({ x: 5, z: -3, y: 5 }, .4, 1), 'soil above a buried rock should be usable');
  assert.ok(!clear(plant(5, -5.5), .1, .5), 'the tilted end extends beyond the base radius');
  assert.ok(clear(plant(5.45, -5.5), .01, .5), 'the diagonals should clear empty corners');
  const g = { palms: [leaning, plant(14, 3)], grass: [plant(5, -5), plant(10, 2)], scrub: [plant(4.4, -3)] };
  const other = structuredClone(g);
  for (const group of [g, other]) settleGroves(group, () => 3, mesh, models, true);
  assert.deepEqual(g, other);
  assert.equal(g.palms.length, 2);
  assert.ok(g.palms.every(p => p.z < -5.5 || p.z > -.5 || p.x < 2 || p.x > 6));
  assert.ok(g.palms.some(p => p.x === 14 && p.z === 3));
  assert.deepEqual(g.grass, [plant(10, 2)]);
  assert.deepEqual(g.scrub, []);
});

test('grove contacts darken occupied soil and filter continuously across both atlas axes', () => {
  const plant = (x, z) => ({ x, y: 1, z, yaw: 0, size: 1, height: 1 });
  for (const inland of [false, true]) {
    // Put one plant astride each channel boundary. Compare both shared
    // texels on either side of the seam, including the unshaded margins.
    const at = n => inland ? plant(0, 4 + n * 19) : plant(-50.8 + n * 25.4, 120);
    const group = { palms: [at(1)], scrub: [at(2)], grass: [at(3)] };
    const mask = groveContact(group, inland);
    assert.equal(mask.length, 256 * 128 * 4);
    assert.ok(mask.every(v => v >= 0 && v < .73));
    assert.deepEqual(mask, groveContact(group, inland));
    for (let c = 0; c < 3; c++) {
      let peak = 0;
      for (let k = 0; k < (inland ? 256 : 128); k++) {
        for (let t = 0; t < 2; t++) {
          const i = inland ? 256 * t + k : 256 * k + t;
          const a = mask[4 * i + c + 1], b = mask[4 * (i + (inland ? 256 * 126 : 254)) + c];
          assert.ok(Math.abs(a - b) < 1e-5);
          peak = Math.max(peak, a);
        }
      }
      assert.ok(peak > .3);
    }
    assert.equal(mask[0], 0);
  }
});
