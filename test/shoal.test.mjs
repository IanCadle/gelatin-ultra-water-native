import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { mat4 } from '@gelatin/engine/core';
import { covePiles } from '../src/scene/cove.js';
import { buildTerrain } from '../src/scene/terrainGeometry.js';
import { trackPose } from '../src/scene/routes.js';
import { buildFish, schools, sampleShoal, createShoal, SHOAL_WGSL } from '../src/scene/shoal.js';

test('silver fish mesh has a forked tail, unit normals and valid indexed triangles', async () => {
  const { vertices, indices } = buildFish();
  assert.ok(indices.length / 3 < 250);
  assert.ok(indices.every(index => index < vertices.length / 7));
  const tips = [], pectoral = [];
  for (let k = 0; k < vertices.length; k += 7) {
    const [x, y, z, fin, nx, ny, nz] = vertices.subarray(k, k + 7);
    assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < .0001);
    if (x < -.5) tips.push(y);
    if (fin > .39 && fin < .41) pectoral.push([x, y, z]);
  }
  assert.ok(Math.min(...tips) < -.13 && Math.max(...tips) > .13);
  assert.ok(pectoral.some(([, , z]) => z > .13));
  for (const [x, y, z] of pectoral) {
    assert.ok(pectoral.some(([a, b, c]) => x === a && y === b && z === -c));
  }
  for (let k = 0; k < indices.length; k += 3) {
    const a = indices[k] * 7, b = indices[k + 1] * 7, c = indices[k + 2] * 7;
    const [x, y, z] = vertices.subarray(a, a + 3);
    const u = vertices[b] - x, v = vertices[b + 1] - y, w = vertices[b + 2] - z;
    const p = vertices[c] - x, q = vertices[c + 1] - y, r = vertices[c + 2] - z;
    assert.ok(Math.hypot(v * r - w * q, w * p - u * r, u * q - v * p) > 1e-8, 'nonzero fin and body areas');
    assert.ok(vertices[a + 3] === vertices[b + 3] && vertices[a + 3] === vertices[c + 3], 'one fin type per face');
  }
  if (process.env.WATER_WGSL_VALIDATOR) {
    const { validateWgsl } = await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
    const r = await validateWgsl(SHOAL_WGSL);
    assert.ok(r.ok, r.error);
  }
});

test('habitat only changes the sign of the instance length, preserving metre samples and motion', () => {
  const path = new Float32Array(15 * 8), instances = path.slice();
  const signs = new Set();
  for (const school of schools) {
    for (const t of [0, school.phase, 14, 103]) {
      const count = sampleShoal(school, t, path);
      assert.equal(sampleShoal(school, t, instances, true), count);
      assert.equal(count * 8, instances.length);
      for (let i = 3; i < instances.length; i += 8) {
        signs.add(Math.sign(instances[i]));
        assert.equal(instances[i] < 0, school.reef);
        instances[i] = Math.abs(instances[i]);
      }
      assert.deepEqual(instances, path);
    }
  }
  assert.deepEqual(signs, new Set([1, -1]));
});

test('the body follows its path tangent and beats continuously through turns and dives', () => {
  const before = new Float64Array(8 * 32), at = before.slice(), after = before.slice();
  const dt = .0001;
  for (const school of schools) {
    for (let t = 0; t < 30; t += .125) {
      sampleShoal(school, t - dt, before);
      const count = sampleShoal(school, t, at);
      sampleShoal(school, t + dt, after);
      for (let k = 0; k < count * 8; k += 8) {
        for (let axis = 0; axis < 3; axis++) {
          const speed = (after[k + axis] - before[k + axis]) / (2 * dt);
          assert.ok(Math.abs(at[k + 4 + axis] - speed) < 1e-6, 'velocity must match the centreline');
        }
        const beat = (after[k + 7] - before[k + 7]) / (2 * dt);
        assert.ok(beat > 6 && beat < 23, 'tail phase advances continuously');
      }
    }
  }
});

test('fish swim in the water column, clear of the pier, each other and the camera', () => {
  const { heightAt } = buildTerrain();
  const poses = new Float32Array(8 * 32);
  for (const school of schools) {
    for (let frame = 0; frame < 30 * 24; frame++) {
      const time = frame / 24;
      const eye = school === schools[0] ? trackPose('Pier dive', time).eye : [0, -4, 250];
      const n = sampleShoal(school, time, poses);
      for (let k = 0; k < n * 8; k += 8) {
        const [x, y, z, size] = poses.subarray(k, k + 4);
        assert.ok(size > .22 && size < .5);
        assert.ok(y < -1.32 && y > heightAt(x,z) + .28);
        assert.ok(Math.hypot(x - eye[0], y - eye[1], z - eye[2]) > 1.5);
        for (let axis = 0; axis < 3; axis++) {
          const c = poses[k + axis], b = school.bounds;
          assert.ok(c - size*.6 > b[axis] && c + size*.6 < b[axis+3]);
        }
        for (const p of covePiles) assert.ok((p.x - x) ** 2 + (p.z - z) ** 2 > .75);
        for (let j = 0; j < k; j += 8) {
          assert.ok(Math.hypot(x - poses[j], y - poses[j+1], z - poses[j+2]) > .28);
        }
      }
    }
  }
});

function shoalRecorder() {
  globalThis.GPUBufferUsage ??= { VERTEX: 32, INDEX: 16, COPY_DST: 8 };
  globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2 };
  const draws = [], uploads = [];
  let destroyed = 0, allocated = 0;
  const identity = x => x;
  const device = {
    createBuffer({size}) { allocated++; return { size, destroy() { destroyed++; } }; },
    queue: { writeBuffer(buffer, offset, src, start = 0, size = src.length) {
      assert.ok(offset + size * src.BYTES_PER_ELEMENT <= buffer.size);
      uploads.push(src.slice(start, start + size));
    } }, createBindGroupLayout: identity,
    createBindGroup: identity, createShaderModule: identity, createRenderPipeline: identity, createPipelineLayout: identity,
  };
  const pass = { setPipeline() {}, setVertexBuffer() {}, setIndexBuffer() {}, setBindGroup() {},
    drawIndexed(indexCount, instances) { draws.push(instances); assert.ok(indexCount > 0 && instances > 8); } };
  const shoal = createShoal(device, {}, 4, { nearView: {}, deepView: {} }, { linRep: {} });
  assert.equal(uploads.length, 2);
  uploads.length = 0;
  const vp = new Float32Array(16), view = vp.slice(), proj = vp.slice();
  mat4.perspectiveReversedZ(50 * Math.PI / 180, 16 / 9, .12, 80000, proj);
  function draw({eye, target}, time, msaa = 4) {
    mat4.lookAt(eye, target, [0, 1, 0], view);
    mat4.multiply(proj, view, vp);
    shoal.draw(pass, vp, eye, msaa, time);
  }
  function dispose() {
    shoal.dispose();
    assert.equal(destroyed, allocated);
  }
  return { vp, draws, uploads, draw, dispose };
}

test('both camera routes see a single instanced draw and distant views skip uploads', () => {
  const { vp, draws, uploads, draw, dispose } = shoalRecorder();
  draw({ eye: [0, 120, 250], target: [0, -4, 242] }, 0);
  draw({ eye: [100, -1, 100], target: [17, -2, 166] }, 0);
  const shots = [trackPose('Pier dive', 5.17), { eye: [0, -4, 250], target: [0, -4.8, 242] }];
  for (let i = 0; i < shots.length; i++) {
    const t = schools[i].phase;
    draw(shots[i], t, i ? 1 : 4);
    assert.equal(draws.length, i + 1);
    const data = new Float32Array(8 * 32), n = sampleShoal(schools[i], t, data);
    let inFrame = 0;
    const pitch = [], depths = [], lengths = [];
    for (let k = 0; k < n * 8; k += 8) {
      pitch.push(Math.atan2(data[k+5], Math.hypot(data[k+4], data[k+6])));
      depths.push(data[k+1]);
      lengths.push(data[k+3]);
      const clip = row => vp[row] * data[k] + vp[row+4] * data[k+1] + vp[row+8] * data[k+2] + vp[row+12];
      if (Math.max(Math.abs(clip(0)), Math.abs(clip(1))) < .95 * clip(3)) inFrame++;
    }
    assert.ok(inFrame >= n * .75);
    const span = v => Math.max(...v) - Math.min(...v);
    assert.ok(span(pitch) > .4 && span(depths) > .4 && span(lengths) > .13,
      'the school should have different sizes, depths and swimming angles');
  }
  assert.equal(uploads.length, 2);
  dispose();
});

test('the pier shoal stays continuous across both dives and through refracted views', () => {
  const { draws, uploads, draw, dispose } = shoalRecorder();
  const packed = new Float32Array(15 * 8);
  for (const frame of [30, 195, 196, 439, 440, 647, 648, 903, 904]) {
    const time = frame / 60;
    draw(trackPose('Pier dive', time), time);
    sampleShoal(schools[0], time, packed, true);
    assert.deepEqual(draws.splice(0), [15], 'frame ' + frame);
    assert.deepEqual(uploads.splice(0), [packed], 'frame ' + frame);
  }
  // All fish are below the bottom edge despite the orbit box intersecting.
  draw(trackPose('Pier dive', 534 / 60), 534 / 60);
  assert.equal(draws.length, 0);
  assert.equal(uploads.length, 0);
  dispose();
});

test('two visible schools share one upload and draw, retaining their individual poses', () => {
  const { draws, uploads, draw, dispose } = shoalRecorder();
  const time = 1;
  draw({ eye: [0, -4, 250], target: [0, -4.8, 242] }, time);
  const expected = new Float32Array(30 * 8);
  sampleShoal(schools[0], time, expected, true);
  sampleShoal(schools[1], time, expected.subarray(15 * 8), true);
  assert.deepEqual(draws, [30]);
  assert.deepEqual(uploads, [expected]);
  dispose();
});
