import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OrbitCameraController } from '@gelatin/engine/viewer';
import { composeView } from '../src/scene/composition.js';
import { channel, LIP_LEVEL, LIP_HALF_WIDTH } from '../src/scene/headwaters.js';
import { riverCenter, valleyHeight } from '../src/scene/valley.js';

const camera = new OrbitCameraController({ fovY: 50 * Math.PI / 180, near: .12, far: 80000 });
const aspects = [9 / 21, 9 / 19.5, 9 / 16, .8, 1, 16 / 9, 21 / 9];

function frame(name, check) {
  for (const aspect of aspects) for (let i = 0; i <= 60; i++) {
    const { eye, target } = composeView(name, aspect, i / 60);
    const [x, y, z] = eye;
    assert.ok(y > Math.max(1.3, valleyHeight(x, z) + .8));
    camera.lookAt(eye, target);
    const { viewProjReversedZ: m } = camera.getCameraState(aspect);
    check((x, y, z) => {
      const w = m[3] * x + m[7] * y + m[11] * z + m[15];
      const u = .5 + .5 * (m[0] * x + m[4] * y + m[8] * z + m[12]) / w;
      const v = .5 - .5 * (m[1] * x + m[5] * y + m[9] * z + m[13]) / w;
      assert.ok(w > 0 && u > 0 && u < 1 && v > 0 && v < 1, name + ' landmark outside frame');
      return [u, v];
    });
  }
}

test('upper cascades lead diagonally to the entire lip even on a tall phone', () => {
  frame('Headwaters', project => {
    const step = channel(15.6);
    const [left, top] = project(step.center, step.level, -15.6);
    const [right, bottom] = project(0, LIP_LEVEL, 0);
    assert.ok(left < .5 && right > .5 && top < .23 && bottom > .58);
    project(step.center - .85 * step.width, step.level, -15.6);
    for (const x of [-LIP_HALF_WIDTH, LIP_HALF_WIDTH]) project(x, LIP_LEVEL, 0);
  });
});

test('frontal waterfall includes the top, plunge pool and next cascade', () => {
  frame('Waterfall', project => {
    const [u, start] = project(0, LIP_LEVEL, 0);
    const [, end] = project(0, .15, 2.9);
    assert.ok(Math.abs(u - .5) < .06 && end - start > .5 && end < .85);
    const step = channel(8.3);
    assert.ok(project(step.center, step.level, -8.3)[1] < start);
    for (const x of [-LIP_HALF_WIDTH, LIP_HALF_WIDTH]) project(x, LIP_LEVEL, 0);
  });
});

test('the river approach keeps the distant waterfall above the central boulders', () => {
  frame('River', project => {
    const [x, y] = project(0, .3, 3);
    const [u, v] = project(riverCenter(55.4) + .8, .2, 55.4);
    assert.ok(x < u && y < .3 && v > .4 && v < .65);
  });
});

test('interactive presets use the midpoint and unknown views retain their own camera', () => {
  assert.equal(composeView('Beach walk'), null);
  for (const name of ['River', 'Waterfall', 'Headwaters']) {
    assert.deepEqual(composeView(name), composeView(name, 16 / 9, .5));
    assert.deepEqual(composeView(name, 1, -1), composeView(name, 1, 0));
    assert.deepEqual(composeView(name, 1, 2), composeView(name, 1, 1));
  }
});
