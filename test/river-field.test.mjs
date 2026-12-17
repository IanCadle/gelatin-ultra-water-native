import assert from 'node:assert/strict';
import test from 'node:test';
import { bakeRiverField } from '../src/water/riverField.js';

const center = () => 0;
const width = () => 8;
const straight = (x, z) => Math.max(Math.abs(x) - 8, 1 - z);

function sample(field, x, z) {
  const k = 4 * (Math.floor((z + 8) * 4) * 256 + Math.floor((x + 32) * 4));
  return field.subarray(k, k + 4);
}

test('river tiles align to world texel centres and measure the actual zero-height bank', () => {
  const field = bakeRiverField((x, z) => Math.max(Math.abs(x) - 8.05, 1 - z), center, width, []);
  assert.ok(field instanceof Float32Array);
  assert.equal(field.length, 256 * 512 * 4);
  const at = (x, z = 32.125) => sample(field, x, z);
  assert.deepEqual(Array.from(at(-31.875, -7.875)), [0, 0, -8, 0]);
  assert.deepEqual(Array.from(at(31.875, 119.875)), [0, 0, -8, 0]);
  assert.ok(Math.abs(at(7.875)[2] - 0.175) < 1e-5);
  assert.ok(Math.abs(at(8.125)[2] + 0.075) < 1e-5);
  assert.equal(at(0.125, 0.875)[2], -0.125);
  assert.equal(at(0.125, 1.125)[2], 0.125);
  assert.ok(at(0.125, 3.625)[3] > 0.9, 'plunge mixes more than midstream');
  assert.equal(at(0.125)[1], 1.5);
  assert.ok(at(7.875)[1] < 0.3 && at(7.875)[3] > at(0.125)[3]);
});

test('a tilted channel carries water parallel to the centreline and a widening reach fans out', () => {
  const bend = z => 0.45 * (z - 53);
  const widthAt = z => 8 + Math.sin((z - 53.125) * 0.4);
  const field = bakeRiverField((x, z) => Math.abs(x - bend(z)) - widthAt(z), bend, widthAt);
  const [vx, vz] = sample(field, 0.125, 53.125);
  assert.ok(Math.abs(vx / vz - 0.45) < 0.01);
  assert.ok(Math.abs(Math.hypot(vx, vz) - 1.5) < 1e-5);
  assert.ok(sample(field, 4.125, 53.125)[0] > vx);
  assert.ok(sample(field, -3.875, 53.125)[0] < vx);
});

test('a cylinder splits the current, shelters its wake and releases it downstream', () => {
  const rock = { x: 0.125, z: 54.125, r: 1.5 };
  const field = bakeRiverField(straight, center, width, [rock]);
  const at = (dx, dz) => sample(field, rock.x + dx, rock.z + dz);
  assert.deepEqual(Array.from(at(0, 0)), [0, 0, -1.5, 0]);
  assert.equal(at(1.75, 0)[2], 0.25);
  assert.ok(at(1.75, 0)[1] > 1.5, 'accelerate around the shoulder');
  assert.ok(at(1.75, 0)[3] > 0.6);
  for (const side of [-1, 1]) {
    assert.ok(at(side, -2)[0] * side > 0.25, 'outward approach');
    assert.ok(at(side, 2)[0] * side < -0.25, 'inward return');
  }
  assert.ok(at(0, 3)[1] < 0 && at(0, 3)[1] > -0.25, 'gentle return current between lee eddies');
  assert.ok(at(0, 5)[1] < 0.4 * at(0, -5)[1]);
  assert.ok(at(0, 3)[3] > at(0, -3)[3]);
  assert.equal(at(0, 15)[1], 1.5);
});

test('overlapping rocks, out-of-bounds centres and close bank contacts stay finite and bounded', () => {
  const field = bakeRiverField(straight, center, width, [
    { x: 7.75, z: 19, r: 2 }, { x: 6.625, z: 19.75, r: 1.8 },
    { x: 1, z: 120.25, r: 1 }, { x: -34, z: -8.25, r: 3 },
  ]);
  assert.ok(sample(field, 1, 119.875)[2] < 0);
  let invalid = 0;
  for (let k = 0; k < field.length; k += 4) {
    const speed = Math.hypot(field[k], field[k + 1]), d = field[k + 2], mix = field[k + 3];
    if (!(speed <= 2.35001 && Math.abs(d) <= 8 && mix >= 0 && mix <= 1)) invalid++;
    if (d <= 0 && (speed || mix)) invalid++;
  }
  assert.equal(invalid, 0);
});
