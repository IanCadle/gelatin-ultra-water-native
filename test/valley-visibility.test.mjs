import assert from 'node:assert/strict';
import test from 'node:test';
import { buildValley } from '../src/scene/valley.js';
import { buildCrags } from '../src/scene/crags.js';
import { applyValleyVisibility } from '../src/scene/valleyVisibility.js';

const valley = buildValley(), crags = buildCrags(valley.heightAt);
const groundColors = valley.colors.slice(), cliffColors = crags.colors.slice();
applyValleyVisibility(valley, crags);

test('valley visibility preserves the upstream wetness field and the original cliff tint', () => {
  for (const [surface, original, minimum] of [[valley, groundColors, .56], [crags, cliffColors, .68]]) {
    const { colors } = surface;
    let shaded = 0, open = 0;
    for (let k = 0; k < colors.length; k += 3) {
      assert.equal(colors[k], original[k]);
      assert.equal(colors[k + 2], original[k + 2]);
      if (surface === crags) assert.ok(Math.abs((colors[k] + colors[k + 2]) * .5 - original[k + 1]) < 1e-6);
      const visibility = colors[k + 1];
      assert.ok(visibility >= minimum - 1e-6 && visibility <= 1);
      if (visibility < .85) shaded++;
      if (visibility > .96) open++;
    }
    assert.ok(shaded > 100 && open > 100);
  }
});

test('the visible undersides of the basalt slabs receive less diffuse light than their tops', () => {
  const { positions: p, normals: n, colors: c } = crags;
  for (const side of [-1, 1]) {
    let exposed = 0, sheltered = 0, tops = 0, undersides = 0;
    for (let k = 0; k < p.length; k += 3) {
      if (side * p[k] <= 0 || p[k + 1] <= valley.heightAt(p[k], p[k + 2])) continue;
      if (n[k + 1] > .68) { exposed += c[k + 1]; tops++; }
      if (n[k + 1] < -.68) { sheltered += c[k + 1]; undersides++; }
    }
    assert.ok(exposed / tops > sheltered / undersides + .045);
  }
});
