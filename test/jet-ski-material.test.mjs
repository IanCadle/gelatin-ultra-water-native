import test from 'node:test';
import assert from 'node:assert/strict';
import { getFloaterTemplate } from '../src/scene/floaterMeshes.js';
import { JET_SKI_FINISH_WGSL } from '../src/scene/jetSkiFinish.js';
import { TERRAIN_WGSL } from '../src/scene/terrain.js';

test('the baked rider keeps a single weave pitch per face and both vest channels cross the foam', () => {
  const { riderVertex, helmetVertex, colors, positions } = getFloaterTemplate('jetski').mesh;
  const sides = new Set(), channels = new Set();
  let knit = 0, ripstop = 0, gloves = 0, soles = 0;
  for (let v = riderVertex; v < helmetVertex; v += 3) {
    const distances = [];
    for (let j = v; j < v + 3; j++) {
      const k = j * 3;
      const [r, g, b] = colors.subarray(k, k + 3);
      const [x, y, z] = positions.subarray(k, k + 3);
      if (r > .10 && r < .33 && b > g && g > r) continue;
      assert.equal(r > .20, colors[v * 3] > .20, 'pitch must stay fixed through the contact bake');
      if (r > .20) ripstop++;
      else knit++;
      if (z >= .348) {
        gloves++;
        assert.ok(y > .85 && y < 1.06 && Math.abs(x) > .20);
      }
      if (y <= .284) {
        soles++;
        assert.ok(z < .01 && Math.abs(x) > .22);
      }
      if (y > .88 && Math.abs(x) < .225 && r - g > .13) {
        sides.add(Math.sign(x));
        distances.push(y + .27 * z + .54 * x * x - 1.046);
      }
    }
    for (const seam of [-.043, .043]) {
      if (Math.min(...distances) < seam && Math.max(...distances) > seam) channels.add(seam);
    }
  }
  assert.ok(knit && ripstop && gloves && soles);
  assert.ok(sides.has(-1) && sides.has(1));
  assert.equal(channels.size, 2);
});

test('filtered reinforcement fades before Nyquist without changing average textile brightness', () => {
  const smooth = x => x * x * (3 - 2 * x);
  const weight = dx => 1 - smooth(Math.min(1, Math.max(0, (dx - .21) / .28)));
  for (const rate of [73, 81, 210, 260]) {
    assert.equal(weight(rate * .0005), 1);
    assert.equal(weight(rate * .007), 0);
    let previous = 1;
    for (let i = 1; i <= 100; i++) {
      const response = weight(i * .01);
      assert.ok(response <= previous && response >= 0);
      if (i >= 50) assert.equal(response, 0);
      let sum = 0;
      for (let j = 0; j < 32; j++) sum += Math.cos(j * Math.PI / 16) * response;
      assert.ok(Math.abs(sum) < 1e-12);
      previous = response;
    }
  }
  assert.match(JET_SKI_FINISH_WGSL, /1\.0 - smoothstep\(vec2f\(0\.21\), vec2f\(0\.49\), fwidth\(yarn\)\)/);
  assert.match(JET_SKI_FINISH_WGSL, /dot\(cos\(TWO_PI \* yarn\), threadWeight\)/);
});

test('surface finishes share the existing filtered samples and apply reflectance to both GGX and IBL', () => {
  const reads = JET_SKI_FINISH_WGSL.match(/textureSample\w*\(/g);
  assert.equal(reads.length, 2);
  assert.match(TERRAIN_WGSL, /jetDielectric = finish\.dielectric/);
  assert.match(TERRAIN_WGSL, /let F0 = mix\(vec3f\(dielectric\), albedo, metal\)/);
  assert.match(TERRAIN_WGSL, /let fssD = vec3f\(dielectric \* fab\.x \+ fab\.y\)/);
  assert.ok(TERRAIN_WGSL.indexOf('let finish = jetSkiFinish(i, Ng)') <
    TERRAIN_WGSL.indexOf('surfaceMode() == 0u && wdepth >= 0.8'));
});
