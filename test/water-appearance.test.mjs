import test from 'node:test';
import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { OCEAN_SURFACE_WGSL as ocean } from '../src/water/OceanSurface.js';
import { RIVER_WGSL as river } from '../src/water/RiverSurface.js';
import { FALLS_WGSL as falls, FALL_LIP_WGSL as brink } from '../src/water/Falls.js';
import { channel } from '../src/scene/headwaters.js';
import { LIGHTING_HELPERS_WGSL as lighting } from '@gelatin/engine/gpu';
import { WATER_UNIFORMS_WGSL } from '../src/water/waterWgsl.js';

function smooth(a, b, value) {
  const u = Math.max(0, Math.min(1, (value - a) / (b - a)));
  return u * u * (3 - 2 * u);
}

test('grazing water over a solid retains its optical depth past the foam collar', () => {
  assert.match(ocean, /let interfaceDepth = max\(column, mix\(vth, thick, immersion\)\)/);
  assert.match(ocean, /var turb = [^;]+smoothstep\(0.1, 0.8, column\)/);
  const [, cap, start, end] = ocean.match(/column = mix\(vth, min\(thick, ([\d.]+)\), solid \* \(1\.0 - smoothstep\(([\d.]+), ([\d.]+), viewSlope\)/);
  function contact(thick, y, bed, dist) {
    const slope = Math.max(.02, y), vth = thick * slope;
    const solid = smooth(.38, 1.25, bed - vth) * (1 - smooth(60, 95, dist));
    const immersion = solid * (1 - smooth(.65, 1.4, thick));
    const collar = vth + (thick - vth) * immersion;
    let column = vth;
    if ((thick < 1.4 || (slope < .25 && vth < .8)) && dist < 95) {
      column += (Math.min(thick, +cap) - vth) * solid * (1 - smooth(+start, +end, slope));
    }
    const fade = .12 - .095 * immersion + dist * .0005;
    return [smooth(0, fade, collar), smooth(0, fade, Math.max(collar, column)), column];
  }
  // A rising ray through a breaker previously mixed 87% raw timber back
  // into the image at the outer edge of the 1.4 m contact treatment.
  const [before, after] = contact(1.4, -.2, 3, 5);
  assert.ok(before < .14 && after === 1);
  for (let i = 0; i <= 700; i++) {
    const ray = i / 100;
    if (ray >= .2) assert.equal(contact(ray, -.2, 3, 5)[1], 1);
    for (const config of [[-.2, .38, 5], [.25, 3, 5], [-.2, 3, 95]]) {
      const [old, next] = contact(ray, ...config);
      assert.equal(old, next);
    }
  }
  for (const side of [-1e-6, 1e-6]) {
    const [, , atLimit] = contact((.8 + side) / .1, .1, 3, 5);
    assert.ok(Math.abs(atLimit - .8) < 2e-6);
    const [, , atBed] = contact(2, -.2, .04 + .38 + side, 5);
    assert.ok(Math.abs(atBed - .04) < 1e-9);
  }
});

test('offshore flecks reuse the wind sample and cannot start another foam lookup', () => {
  assert.match(ocean, /let fetch = damp\.x \* smoothstep\(/);
  assert.match(ocean, /crestLace = fetch \* resolve \* rim \* flecks;/);
  assert.match(ocean, /let drainage = max\(max\(leadingEdge, i\.flow\.z\), 0\.69 \* bubbles\)/);
  const composite = ocean.indexOf('cover = max(cover, max(0.64 * collar, crestLace))');
  assert.ok(composite > ocean.lastIndexOf('textureSampleGrad(foamTex'));
  assert.ok(ocean.match(/textureSampleGrad\(foamTex/g).length <= 11);
  // The fourth upper-river lookup is for steep rapids or the flat
  // approach to the falls. These regions must stay disjoint.
  assert.ok(river.replace(brink, '').match(/textureSampleGrad\(foamTex/g).length <= 4);
  assert.equal(brink.match(/textureSampleGrad\(foamTex/g).length, 1);
  assert.match(river, /if \(rapid > 0\.0\) \{[^}]*textureSampleGrad\(foamTex/);
  assert.match(river, /if \(p\.y > -1\.15\) \{[^}]*brinkColor\(/);
  for (let s = 0; s <= 1.32; s += .01) assert.ok(channel(s).speed < 2.35);
});

test('ocean, river and waterfall link the standalone Gelatin lighting include exactly once', () => {
  assert.doesNotMatch(lighting, /@binding|tonemap|u_frame/);
  assert.ok(!WATER_UNIFORMS_WGSL.includes(lighting));
  for (const shader of [river, ocean, falls]) {
    assert.equal(shader.split(lighting).length, 2);
    for (const name of ['PI', 'TWO_PI', 'INV_PI']) {
      assert.equal(shader.match(new RegExp('\\bconst\\s+' + name + '\\b', 'g'))?.length, 1);
    }
    const water = shader.replace(lighting, '');
    for (const name of shader === falls ? ['fSch'] : ['fSch', 'vGgx', 'dGgx']) {
      assert.ok(water.includes(name + '('));
    }
  }
});

test('river advection has continuous value and slope when either texture wraps', () => {
  assert.match(river, /w = smoothstep\(0\.0, 1\.0, abs\(a \* 2\.0 - 1\.0\)\)/);
  const fract = t => t - Math.floor(t);
  const flow = t => {
    const a = fract(t), b = fract(a + .5);
    const w = smooth(0, 1, Math.abs(2 * a - 1));
    // Distinct non-periodic test patches with different slopes. A single
    // phase or a linear crossfade leaves a discontinuity at each reset.
    return (1 - w) * (1.2 + 3 * a) + w * (-.3 - 2 * b);
  };
  const dt = 1e-6;
  for (const t of [0, .5, 1, 1.5]) {
    const before = (flow(t) - flow(t - dt)) / dt;
    const after = (flow(t + dt) - flow(t)) / dt;
    assert.ok(Math.abs(before - after) < .0002);
  }
});

test('splash highlights stay inside their sprite with bounded premultiplied coverage', () => {
  const [, offset] = falls.match(/detail = vec3f\(glint \* ([\d.]+), smoothstep/);
  const [, cutoff] = falls.match(/let sparkle = 1\.0 - smoothstep\(0\.0, ([\d.]+),/);
  const [, core, rim, spec] = falls.match(/mix\(mask, mask \* \(([\d.]+) \+ ([\d.]+) \* \(1\.0 - edge\)\) \+ ([\d.]+) \* sparkle/);
  assert.ok(+offset + Math.sqrt(+cutoff) < 1);
  // The strongest possible sparkle at each radius is on the same side
  // as the projected sun. All other orientations reduce this bound.
  for (let i = 0; i <= 1000; i++) {
    const r = i / 1000;
    const mask = smooth(.01, .93, 1 - r * r);
    const sparkle = 1 - smooth(0, +cutoff, Math.max(0, r - offset) ** 2);
    const resolved = mask * (+core + rim * r * r) + spec * sparkle;
    assert.ok(resolved >= 0 && resolved <= 1);
  }
});

test('Naga validates both river entry points', { skip: !process.env.WATER_WGSL_VALIDATOR }, async () => {
  const { validateWgsl } = await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  const result = await validateWgsl(river);
  assert.ok(result.ok, result.error);
});
