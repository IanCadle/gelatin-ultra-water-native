import test from 'node:test';
import assert from 'node:assert/strict';
import { getFloaterTemplate } from '../src/scene/floaterMeshes.js';
import { interleavePNCA } from '../src/scene/terrain.js';
import { markJetSkiFabric } from '../src/scene/jetSkiFinish.js';

test('the vest and helmet retain different finishes even when the paint swatch is shared', () => {
  const mesh = getFloaterTemplate('jetski').mesh;
  const { positions, normals, colors, riderVertex, helmetVertex } = mesh;
  const packed = interleavePNCA(positions, normals, colors);
  const original = packed.slice();
  assert.ok(0 < riderVertex && riderVertex < helmetVertex && helmetVertex < packed.length / 9);
  assert.equal(riderVertex % 3, 0);
  assert.equal(helmetVertex % 3, 0);
  markJetSkiFabric(mesh, packed);
  const counts = { steel: 0, glass: 0, paint: 0, cloth: 0, trim: 0 };
  for (let triangle = 0; triangle < packed.length; triangle += 27) {
    const parts = new Set();
    for (let k = triangle; k < triangle + 27; k += 9) {
      const rr = packed[k + 6], g = packed[k + 7], b = packed[k + 8];
      const r = Math.abs(rr);
      assert.equal(rr < 0, k >= 9 * riderVertex && k < 9 * helmetVertex);
      packed[k + 6] = r;
      // Mirror the shader thresholds to catch a changed tint or a darker
      // visibility bake turning part of a face into a different material.
      const glass = b - g > 0.009 && r < 0.05;
      const steel = r > 0.1 && r < 0.33 && b > g && g > r;
      parts.add(glass ? 'glass' : steel ? 'steel' : rr < 0 ? 'cloth' : r > 0.2 ? 'paint' : 'trim');
    }
    assert.equal(parts.size, 1, 'finish changes within face ' + triangle / 27);
    ++counts[parts.values().next().value];
  }
  for (const [material, count] of Object.entries(counts)) assert.ok(count > 0, material);
  assert.deepEqual(packed, original, 'the sign flag is losslessly reversible');
  assert.deepEqual(interleavePNCA(positions, normals, colors), original, 'template stays unchanged');
});
