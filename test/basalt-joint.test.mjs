import test from 'node:test';
import assert from 'node:assert/strict';
import { TERRAIN_WGSL } from '../src/scene/terrain.js';

const joint = TERRAIN_WGSL.match(/fn basaltJoint\([^\n]+\{([\s\S]+?)\n\}/)[1];
const cycles = Number(joint.match(/let cycles = ([\d.]+) \/ PI/)[1]) / Math.PI;
const mean = Number(joint.match(/let coverage = ([\d.]+) \* mix/)[1]);
function smooth(a, b, x) {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
}

// Width is the local change in the bed coordinate across a pixel, in metres.
function sharp(s, width) {
  return 1 - smooth(.012, .095 + width, Math.abs(Math.sin(s * 6.2)));
}

function coverage(s, width, depth) {
  const value = sharp(s, width);
  if (1 / depth >= .025 || width <= .02) return value;
  const span = width * cycles, radius = Math.min(.5, span);
  const offset = Math.abs(s * cycles - Math.round(s * cycles));
  const kernel = (1 - smooth(0, radius, offset)) / radius;
  const far = mean * (kernel + (1 - kernel) * smooth(.5, 1, span));
  const weight = (1 - smooth(.0125, .025, 1 / depth)) * smooth(.02, .065, width);
  return value + (far - value) * weight;
}

test('the basalt filter only touches unresolved coastal joints beyond 40 metres', () => {
  assert.match(TERRAIN_WGSL, /basaltJoint\(stratum, fwidth\(stratum\), i\.clip\.w,/);
  assert.match(joint, /if \(invDepth >= 0\.025 \|\| width <= 0\.02\) \{ return sharp; \}/);
  assert.match(joint, /abs\(fract\(stratum \* cycles \+ 0\.5\) - 0\.5\)/);
  assert.match(joint, /base \+ coverage \* max\(strength - base, 0\.0\)/);
  assert.equal(cycles, 6.2 / Math.PI);
  for (const d of [3, 25, 40, 80, 200]) for (const w of [0, .01, .02, .06, .3]) {
    if (d > 40 && w > .02) continue;
    for (let j = -500; j < 500; j++) assert.equal(coverage(j / 701, w, d), sharp(j / 701, w));
  }
});

test('distant basalt joints preserve the resolved line area while suppressing subpixel flashes', () => {
  const n = 8192;
  const sample = fn => Array.from({ length: n }, (_, i) => fn((i / n - .5) / cycles));
  const avg = a => a.reduce((s, v) => s + v, 0) / a.length;
  const area = avg(sample(s => sharp(s, 0)));
  assert.ok(Math.abs(mean - area) < .000005);
  for (const phase of [.45, .75, 1, 1.1, 1.5, 2, Math.PI, 5]) {
    const width = phase / 6.2;
    const filtered = sample(s => coverage(s, width, 190));
    assert.ok(Math.abs(avg(filtered) - area) < .000005);
    assert.ok(filtered.every(v => v >= 0 && v <= 1));
    if (phase >= 1) assert.ok(Math.max(...filtered) < .108);
    if (phase >= Math.PI) assert.ok(Math.max(...filtered) - Math.min(...filtered) < 1e-12);
  }
  // The Breakers outcrop spans roughly 1.07 radians per pixel at 1080p.
  // Sweep a quarter-pixel translation through every subpixel alignment.
  const width = 1.07 / 6.2;
  const rms = fn => Math.sqrt(avg(sample(s => (fn(s + width / 4, width, 190) - fn(s, width, 190)) ** 2)));
  assert.ok(rms(coverage) < .08 * rms(sharp));
});
