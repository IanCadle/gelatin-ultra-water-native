import test from 'node:test';
import assert from 'node:assert/strict';
import { buildRockGeometry, composeTRS } from '../src/scene/terrain.js';
import { bakeRockField, bakeWavePaths } from '../src/water/rockField.js';

const heroRock = { x: 320, z: -98 };
// A square section on the water plane. Its four horizontal edges exercise
// intersections that fall exactly on vertices shared by multiple triangles.
const bipyramid = {
  positions: new Float32Array([-1, 0, -1, 1, 0, -1, 1, 0, 1, -1, 0, 1, 0, 1, 0, 0, -1, 0]),
  indices: new Uint32Array([4, 1, 0, 4, 2, 1, 4, 3, 2, 4, 0, 3, 5, 0, 1, 5, 1, 2, 5, 2, 3, 5, 3, 0]),
};

function bake(mesh, transforms, size) {
  const models = new Float32Array((transforms.length + 1) * 16);
  const spots = transforms.map(([pos, scale, rotation = [0, 0, 0]], i) => {
    composeTRS(pos, rotation, scale, models, (i + 1) * 16);
    return { x: pos[0], z: pos[2], r: 1 };
  });
  const field = bakeRockField({ ...mesh, models, spots, heroRock, size });
  assert.ok(field instanceof Float32Array);
  assert.equal(field.length, size * size * 8);
  const read = (layer, x, z) => {
    const index = d => Math.floor((d / 64 + .5) * size);
    const k = ((layer * size + index(z)) * size + index(x)) * 4;
    return field.subarray(k, k + 4);
  };
  return { field, read, models };
}

test('rock field gives signed metres and smooth outward normals, including partial blocks', () => {
  const size = 128;
  const { field, read } = bake(bipyramid, [
    [[heroRock.x, 0, heroRock.z], [3, 2, 2]],
    [[0, -4, 144], [8, 1, 8]], // submerged
    [[0, 3, 144], [4, 1, 4]], // above the water
  ], size);
  for (let j = 0; j < size; j++) for (let i = 0; i < size; i++) {
    const x = Math.abs((i + .5) * 64 / size - 32) - 3;
    const z = Math.abs((j + .5) * 64 / size - 32) - 2;
    const d = Math.hypot(Math.max(0, x), Math.max(0, z)) + Math.min(0, Math.max(x, z));
    const k = (j * size + i) * 4;
    assert.ok(Math.abs(field[k + 2] - d) < 3e-6);
    assert.ok(Math.abs(Math.hypot(field[k], field[k + 1]) - 1) < 1e-6);
    assert.ok(field[k + 3] >= 0 && field[k + 3] <= 1);
    assert.ok(field[k + 4 * size * size + 2] > 32);
    assert.equal(field[k + 4 * size * size + 3], 0);
  }
  assert.ok(read(0, -3, 0)[0] < -.99);
  assert.ok(read(0, 0, 2)[1] > .99);
  const corner = read(0, 3, 2);
  assert.ok(corner[0] > .6 && corner[1] > .6);
});

test('overlapping footprints do not generate internal reflecting seams', () => {
  const { read } = bake(bipyramid, [
    [[-1, 0, 144], [2, 1, 2]],
    [[1, 0, 144], [2, 1, 2]],
  ], 128);
  // The two squares form a single rectangle from -3 to 3 and -2 to 2.
  assert.equal(read(1, .75, .25)[2], -1.75);
  assert.equal(read(1, 1.25, .25)[2], -1.75);
  assert.equal(read(1, -.75, 2.25)[2], .25);
});

test('paths arrive directly upwave and split around a solid without changing its waterline', () => {
  const size = 256, stride = size * size * 4;
  const { field } = bake(bipyramid, [[[0, 0, 144], [3, 2, 2]]], size);
  const waves = bakeWavePaths(field, size);
  assert.equal(waves.length, 4 * stride);
  const withShading = bakeWavePaths(field, size, 5);
  assert.deepEqual(withShading.subarray(0, 4 * stride), waves);
  assert.ok(withShading.subarray(4 * stride).every(x => x === 0));
  assert.throws(() => bakeWavePaths(field, size, 3), RangeError);
  const pathAt = (x, z) => 3 * stride + 4 * ((128 + z * 4) * size + 128 + x * 4);
  for (let i = 0; i < stride * 2; i += 4) {
    assert.equal(waves[i + 2], field[i + 2]);
    assert.ok(Math.hypot(waves[i], waves[i + 1]) <= 1.000001);
    assert.ok(waves[i + 3] >= 0 && waves[i + 3] <= 1);
    assert.ok(waves[i + 2 * stride] >= 0 && waves[i + 2 * stride] <= 6);
    if (i < stride) assert.ok(waves[i + 2 * stride] < 0.002, 'empty hero tile has no detour');
  }
  assert.ok(waves[pathAt(0, 3)] < 0.002, 'incoming crest is unaffected');
  assert.ok(waves[pathAt(0, -3)] > 1, 'lee receives the longer path');
  assert.ok(waves[pathAt(0, -3)] > waves[pathAt(0, -12)], 'two fronts rejoin downstream');
  assert.ok(waves[pathAt(-2, -3) + 1] > 0.1 && waves[pathAt(2, -3) + 1] < -0.1);
});

test('opposing rock normals cancel across a narrow channel without switching sides abruptly', () => {
  const size = 256;
  const { field } = bake(bipyramid, [
    [[-2.375, 0, 144], [2, 1, 2]], [[2.375, 0, 144], [2, 1, 2]],
  ], size);
  const paths = bakeWavePaths(field, size);
  const k = 4 * ((size + size / 2) * size + size / 2);
  assert.ok(field[k - 4] > 0.99 && field[k] < -0.99);
  assert.ok(paths[k - 4] < 0.5 && paths[k] > -0.5);
  assert.ok(paths[k + 2] > 0, 'channel is still open');
});

test('lee follows the incoming wave and scales with the actual width of each obstacle', () => {
  const { read } = bake(bipyramid, [
    [[heroRock.x, 0, heroRock.z], [3.5, 1, 3.5]],
    [[0, 0, 144], [1, 1, 1]],
  ], 256);
  for (const [layer, fx, fz, halfSide] of [[0, -.966, .259, 3.5], [1, -.122, -.993, 1]]) {
    const width = halfSide * (Math.abs(fx) + Math.abs(fz));
    const lee = (along, side = 0) => read(layer, fx * along - fz * side, fz * along + fx * side)[3];
    assert.equal(lee(-2 * width), 0);
    assert.ok(lee(1.6 * width) > .98);
    assert.equal(lee(2 * width, 3 * width), 0);
    assert.ok(lee(4 * width) < lee(2 * width));
    assert.equal(lee(7.25 * width), 0);
    assert.equal(lee(10) > .5, layer === 0);
  }
});

test('a tilted procedural rock matches independent vertical ray hits at sea level', () => {
  const mesh = buildRockGeometry();
  const { read, models } = bake(mesh, [
    [[heroRock.x + 1, -2, heroRock.z - 1], [8, 6, 6], [.36, 1.19, .42]],
  ], 128);
  const points = [];
  for (let i = 0; i < mesh.positions.length; i += 3) {
    const [x, y, z] = mesh.positions.subarray(i, i + 3);
    points.push([16, 17, 18].map(k => x * models[k] + y * models[k + 4] + z * models[k + 8] + models[k + 12]));
  }
  const faces = [];
  for (let k = 0; k < mesh.indices.length; k += 3) {
    faces.push(Array.from(mesh.indices.subarray(k, k + 3), index => points[index]));
  }
  let occupied = 0, asymmetric = 0;
  for (let z = -9.75; z < 10; z += .5) for (let x = -9.75; x < 10; x += .5) {
    let hits = 0;
    for (const [a, b, c] of faces) {
      const dx = x + heroRock.x - a[0], dz = z + heroRock.z - a[2];
      const bx = b[0] - a[0], bz = b[2] - a[2], cx = c[0] - a[0], cz = c[2] - a[2];
      const det = bx * cz - bz * cx;
      if (!det) continue;
      const u = (dx * cz - dz * cx) / det, v = (dz * bx - dx * bz) / det;
      if (u >= 0 && v >= 0 && u + v <= 1 && a[1] * (1 - u - v) + b[1] * u + c[1] * v > 0) hits++;
    }
    const inside = read(0, x, z)[2] < 0;
    assert.equal(inside, hits % 2 === 1);
    if (inside) occupied++;
    if (inside && read(0, 2 - x, -2 - z)[2] > 0) asymmetric++;
  }
  assert.ok(occupied > 100 && asymmetric > 20);
});
