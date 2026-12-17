import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { UW_LENS_WGSL as lens, UW_SHAFTS_WGSL as shafts } from '../src/water/UnderwaterPass.js';
import { ANGULAR, OCEAN_SURFACE_WGSL as ocean } from '../src/water/OceanSurface.js';
import { MARINE_SNOW_WGSL as snow } from '../src/water/MarineSnow.js';

test('the crossing lens follows the displaced polar vertex footprint even below mip zero', () => {
  const sample = lens.slice(lens.indexOf('fn lensHeight('));
  const [, lod] = ocean.slice(ocean.indexOf('fn vs_ocean(')).match(/(let lod = log2\([^;]+;)/);
  assert.ok(sample.includes(lod));
  assert.match(sample, /cell = max\(distance\(p, u_w\.camPosTime\.xz\), u_w\.waveDampGrid\.z\) \* u_w\.waveDampGrid\.w/);
  assert.match(sample, /d = waterDisplacement\(p, lod\)/);
  assert.match(sample, /let depth = lensHeight\(nearW\.xz\) - nearW\.y/);
  // On Pier dive exit the inverse maps to a vertex roughly 1.8 m away.
  // Zero LOD incorrectly reconstructs a 1.17 m cell and damps the crest.
  const recoveredCell = level => 2 ** (level - 1) * 600 / 256;
  for (const scale of [1, 1.4]) for (const r of [.4, 1, 1.8]) {
    const cell = Math.max(r * scale, scale) * 2 * Math.PI / ANGULAR;
    const level = Math.log2(cell * 256 / 600) + 1;
    assert.ok(level < 0 && Math.abs(recoveredCell(level) - cell) < 1e-8);
    assert.ok(recoveredCell(0) > 25 * cell);
  }
});

test('inverse steps converge on a steep face before the entry waterline changes sides', () => {
  const sample = lens.slice(lens.indexOf('fn lensHeight('));
  const [, count] = sample.match(/i < (\d+); i\+\+/);
  const [, min, max] = sample.match(/clamp\(dot\(previous, previous\) \/ denom, ([\d.]+), ([\d.]+)\)/);
  assert.match(sample, /dot\(previous, previous - residual\)/);
  assert.match(sample, /p \+= stepSize \* residual/);
  // Approximate the .42 m offset and .64 contraction at Pier dive 249.
  // Four fixed steps leave a 7 cm horizontal error and expose the bottom.
  const residual = p => .42 - 1.64 * p;
  const depth = p => .003 - .15 * residual(p);
  let fixed = 0;
  for (let i = 0; i < 4; i++) fixed += residual(fixed);
  assert.ok(depth(fixed) < 0);
  let p = 0, previous = 0;
  for (let i = 0; i < +count; i++) {
    const e = residual(p);
    if (e * e < 9e-8) break;
    const step = previous ** 2 / Math.max(previous * (previous - e), 1e-10);
    p += e * (i & 1 ? Math.max(+min, Math.min(+max, step)) : 1);
    previous = e;
  }
  assert.ok(Math.abs(residual(p)) < .0003 && depth(p) > 0);
});

test('shaft attenuation integrates a uniformly lit column independently of the jitter', () => {
  const [, epsilon] = shafts.match(/thin = abs\(tau\) < vec3f\(([.\d]+)\)/);
  assert.match(shafts, /beamT = exp\(-sigT \* \(camPos\.y \/ rs\.y\)\) \* meanT;/);
  assert.match(shafts, /let s = \(f32\(i\) \+ jit\) \* stepL;/);
  // Positive, zero and negative optical thickness occur when the view
  // ray crosses, follows or rises more steeply than the refracted light.
  const f = Math.fround;
  for (const tau of [-.2, -.008, -.004, -.00001, 0, 1e-8, .0079, .008, .0081, .13, .83, 2, 10]) {
    const step = f(Math.exp(-tau));
    const mean = f(Math.abs(tau) < +epsilon ? (1 + step) * .5 : (1 - step) / tau);
    let sum = 0, beam = mean;
    for (let i = 0; i < 24; i++) {
      sum = f(sum + beam);
      beam = f(beam * step);
    }
    const integral = tau === 0 ? 24 : -Math.expm1(-24 * tau) / tau;
    assert.ok(Math.abs(sum / integral - 1) < 1e-5, `optical thickness ${tau}`);
  }
});

test('marine snow retains its distance tag and radial shading preserves average brightness', () => {
  const [, center, falloff] = snow.match(/i.col \* \(([.\d]+) - ([.\d]+) \* r2\)/);
  // Squared radius is uniform with respect to area on the unit disc.
  assert.ok(+center - falloff > 0);
  assert.equal(+center - .5 * falloff, 1);
  assert.match(snow, /clamp\(i.dist \* 0.01, 0.0001, 0.5\)/);
});

test('Naga validates the lens, shaft and particle shaders', { skip: !process.env.WATER_WGSL_VALIDATOR }, async () => {
  const { validateWgsl } = await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  for (const source of [lens, shafts, snow]) {
    const result = await validateWgsl(source);
    assert.ok(result.ok, result.error);
  }
});
