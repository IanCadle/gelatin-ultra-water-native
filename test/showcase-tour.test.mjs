import { test } from 'node:test';
import assert from 'node:assert/strict';
import { OrbitCameraController } from '@gelatin/engine/viewer';
import { releaseScenes, releaseTour, nextTourIndex } from '../src/scene/showcaseTour.js';
import { isTrack } from '../src/scene/routes.js';
import { cameraMove, shotFrames, rate, colourDemo } from '../scripts/promo-capture.mjs';
import { titles } from '../scripts/promo-titles.mjs';
import { presets } from '../scripts/verify-pacing.mjs';

test('15 public scenes run in order, stop at sunset and allow an explicit repeat', () => {
  assert.deepEqual(releaseScenes, presets);
  const visited = [];
  for (let i = 0; i !== null && visited.length <= 15; i = nextTourIndex(i)) visited.push(releaseScenes[i]);
  assert.equal(new Set(visited).size, 15);
  assert.deepEqual(visited, presets);
  assert.equal(visited.at(-1), 'Golden hour');
  assert.equal(nextTourIndex(14, true), 0);
  assert.equal(releaseTour.reduce((s, [, t]) => s + t, 0), 109);
  assert.ok(releaseTour.every(([, t]) => t * 24 > 128));
});

test('every promo pose is finite and each non-tracked camera moves through space', () => {
  for (const name of releaseScenes) {
    const c = new OrbitCameraController({ maxDistance: 6000 });
    c.lookAt([4, 6, 150], [0, 5, 0]);
    const move = cameraMove(name, c);
    let a;
    for (let i = 0; i < shotFrames; i++) {
      move(i / (shotFrames - 1));
      const { eye, forward } = c.getCameraState(16 / 9);
      if (!i) a = Array.from(eye);
      assert.ok([...eye, ...forward].every(Number.isFinite));
      if (i === shotFrames - 1) assert.equal(a.some((v,j) => v !== eye[j]), !isTrack(name));
    }
  }
});

test('one minute of counter overlays follows the actual frame samples and hardware', () => {
  const clips = releaseScenes.map(name => ({ name, adapterName: 'NVIDIA GeForce RTX 3060', fps: 213.58,
    triangles: Array.from({length:shotFrames}, (_, i) => 1e6 + i) }));
  assert.equal(shotFrames * clips.length / rate, 60);
  const ass = titles(clips);
  assert.equal((ass.match(/213\.6\n/g) ?? []).length, 15);
  assert.equal((ass.match(/1,000,225\n/g) ?? []).length, 15);
  assert.equal((ass.match(/1,000,\d{3}\n/g) ?? []).length, 15 * 16);
  assert.match(ass, /0:00:59\.75,0:01:00\.00/);
  clips[1].adapterName = 'different GPU';
  assert.throws(() => titles(clips), /adapter/);
});

test('Lagoon demonstrates the menu once per second, beginning after pre-roll', t => {
  const app = {};
  const names = ['reef','clear','tropical','jade','toxic green','purple','rust orange','murky brown'];
  const inputs = names.map(value => ({
    value, title: value[0].toUpperCase() + value.slice(1), nextElementSibling: {},
    click() { this.checked = true; app.waterPreset = value; },
  }));
  t.after(() => { delete globalThis.getComputedStyle; });
  globalThis.getComputedStyle = () => ({ getPropertyValue: () => '#168573' });
  const { step, changes, palette } = colourDemo(app, inputs);
  for (let i=-45; i<shotFrames; i++) step(i);
  assert.deepEqual(changes.map(c => [c.frame, palette[c.index].name]),
    [[0,'jade'],[60,'rust orange'],[120,'purple'],[180,'reef']]);
  const clips = releaseScenes.map(name => ({ name, rate, frames: shotFrames,
    adapterName: 'NVIDIA GeForce RTX 3060', fps: 228, triangles: Array(shotFrames).fill(500000),
    colours: name === 'Lagoon' ? { palette, changes } : undefined }));
  const ass = titles(clips);
  assert.match(ass, /0:00:08\.00,0:00:12\.00,.*WATER COLOUR/);
  assert.match(ass, /0:00:10\.00,0:00:11\.00,.*Purple/);
  changes.pop();
  assert.throws(() => titles(clips), /Incomplete Lagoon palette/);
});
