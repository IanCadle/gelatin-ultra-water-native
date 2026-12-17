import { test } from 'node:test';
import assert from 'node:assert/strict';
import { closeRockInstance, tidalBasalt } from '../scripts/close-rock.mjs';

test('the close rock treatment requests separate film optics in world space', () => {
  const g = tidalBasalt().fieldGraph;
  assert.equal(g.normalSpace, 'world');
  assert.ok(g.hasClearcoatNormal && g.hasClearcoatIor && g.hasClearcoatRoughness);
  assert.match(g.wgsl, /outMat\.clearcoatIor = 1\.333/);
});

test('the GPU test reuses the single cove transform after the identity slot', () => {
  const data = new Float32Array(48);
  data.set([1,0,0,0,0,2,0,0,0,0,3,0,-13.2,.15,137.4,1], 32);
  const obj = { _modelData: data, covePatch: { count:1, fixedSurface:true, first:1 } };
  const { matrix } = closeRockInstance(obj);
  assert.deepEqual(matrix, data.subarray(32));
  assert.notEqual(matrix.buffer, data.buffer);
  obj.covePatch.count++;
  assert.throws(() => closeRockInstance(obj), /single fixed/);
  obj.covePatch.count--;
  data[35] = NaN;
  assert.throws(() => closeRockInstance(obj), /transform/);
});
