import test from 'node:test';
import assert from 'node:assert/strict';
import { buildJetSki } from '../src/scene/jetSkiMesh.js';
import { refineJetSki } from '../scripts/jet-ski-detail.mjs';

const mesh = buildJetSki().mesh;

test('medium test preserves the original hull and refines only the rider', () => {
  const detail = refineJetSki(mesh, 1, 3);
  assert.equal(detail.riderVertex, mesh.riderVertex);
  assert.equal(detail.indices.length, mesh.riderVertex + (mesh.positions.length / 3 - mesh.riderVertex) * 9);
  for (let i = 0; i < mesh.riderVertex; i++) {
    const j = detail.indices[i];
    assert.ok(j < mesh.riderVertex);
    for (let k = 0; k < 3; k++) {
      assert.equal(detail.positions[j * 3 + k] - mesh.positions[i * 3 + k], 0);
      assert.equal(detail.colors[j * 3 + k], mesh.colors[i * 3 + k]);
      assert.ok(Math.abs(detail.normals[j * 3 + k] - mesh.normals[i * 3 + k]) < 1e-6);
    }
  }
});

test('jet ski trial keeps the baked source intact and expands indices in draw order', () => {
  assert.equal(refineJetSki(mesh, 1, 1, false), mesh);
  const indexed = refineJetSki(mesh, 2, 3);
  const expanded = refineJetSki(mesh, 2, 3, false);
  assert.equal(expanded.riderVertex, 4 * mesh.riderVertex);
  assert.equal(expanded.helmetVertex, expanded.riderVertex + 9 * (mesh.helmetVertex - mesh.riderVertex));
  assert.equal(indexed.indices.length, expanded.positions.length / 3);
  for (const key of ['positions', 'normals', 'colors']) {
    for (let i = 0; i < indexed.indices.length; i++) {
      for (let j = 0; j < 3; j++) {
        assert.equal(expanded[key][i * 3 + j], indexed[key][indexed.indices[i] * 3 + j]);
      }
    }
  }
});

test('jet ski 8/9 trial curves the hull and rider while matching all shared edges', () => {
  const { positions, colors, normals, indices, riderVertex, helmetVertex } = refineJetSki(mesh, 8, 9);
  assert.ok(indices instanceof Uint32Array);
  assert.equal(riderVertex, mesh.riderVertex / 3 * 45);
  assert.equal(helmetVertex, riderVertex + (mesh.helmetVertex - mesh.riderVertex) / 3 * 55);
  assert.equal(indices.length, mesh.riderVertex * 64 + (mesh.positions.length / 3 - mesh.riderVertex) * 81);
  const edges = new Map();
  let start = 0, paired = 0, curved = 0;
  for (let i = 0; i < mesh.positions.length; i += 9) {
    const n = i < 3 * mesh.riderVertex ? 8 : 9;
    const row = r => start + r * (2 * n + 3 - r) / 2;
    const key = k => mesh.positions.subarray(i + 3 * k, i + 3 * k + 3).join(',');
    const paths = [t => row(0) + t, t => row(t) + n - t, t => row(n - t)];
    for (let side = 0; side < 3; side++) {
      const a = key(side), b = key((side + 1) % 3);
      const id = a < b ? a + '/' + b : b + '/' + a;
      const path = paths[side], previous = edges.get(id);
      const current = Array.from({ length: n + 1 }, (_, t) => path(a < b ? t : n - t));
      if (!previous) edges.set(id, current);
      else {
        paired++;
        assert.equal(previous.length, current.length);
        for (let t = 0; t <= n; t++) for (let j = 0; j < 3; j++) {
          assert.ok(positions[3 * previous[t] + j] === positions[3 * current[t] + j], 'split edge ' + id);
        }
      }
    }
    let offset = 0;
    for (let r = 0; r <= n; r++) for (let c = 0; c <= n - r; c++) {
      const k = 3 * (row(r) + c);
      assert.ok(Math.abs(Math.hypot(normals[k], normals[k+1], normals[k+2]) - 1) < 1e-5);
      for (let j = 0; j < 3; j++) {
        const s = i + j;
        const linear = v => ((n - r - c) * v[s] + c * v[s+3] + r * v[s+6]) / n;
        assert.ok(Math.abs(colors[k+j] - linear(mesh.colors)) < 1e-6, 'interpolated contact AO');
        offset = Math.max(offset, Math.abs(positions[k+j] - linear(mesh.positions)));
      }
    }
    assert.ok(offset < .025, 'unbounded spline displacement');
    if (offset > 1e-5) curved++;
    start += (n + 1) * (n + 2) / 2;
  }
  assert.equal(start * 3, positions.length);
  assert.ok(paired > 10000 && curved > mesh.positions.length / 18);
});
