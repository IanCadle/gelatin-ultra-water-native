import test from 'node:test';
import assert from 'node:assert/strict';
import { OCEAN_SURFACE_WGSL } from '../src/water/OceanSurface.js';
import { POST_COMPOSITE_WGSL, POST_UW_APPLY_WGSL } from '../src/engine/PostFX.js';
import { UW_SHAFTS_WGSL } from '../src/water/UnderwaterPass.js';

const f = Math.fround;

test('lens beads keep the image upright and meet the undistorted contact line inside their tile', () => {
  const lens = POST_COMPOSITE_WGSL.split('fn lensDrop(')[1].split('fn dropLayer(')[0];
  const [, base, skew, taper] = lens.match(/dot\(q, axis\) \* \(([\d.]+) \+ ([\d.]+) \* seed \+ ([\d.]+) \* h\)/).map(Number);
  const [, bend] = lens.match(/-d \* ([\d.]+) \* cov/).map(Number);
  // Rotating the axes preserves length. Width must only contract the
  // footprint, even at the widest point and for either extreme seed.
  assert.ok(base + Math.min(0, skew) - Math.abs(taper) >= 1);
  assert.ok(bend > 0 && bend < 1);
  assert.match(lens, /1\.0 - smoothstep\([\d.]+, 1\.0, dist\)/);
  assert.match(lens, /smoothstep\(0\.0, [\d.]+, r \* u_p.dropParams.w\)/);
});

test('sliding lens trails preserve sample order and ease back to the scene at both edges', () => {
  const trail = POST_COMPOSITE_WGSL.split('fn streak(')[1].split('fn evalDroplets(')[0];
  const [, bend] = trail.match(/-tx \* W \* ([\d.]+) \* cov/).map(Number);
  assert.ok(bend > 0 && bend < 1, 'a wet film must bend rays without crossing its centreline');
  const [, width] = trail.match(/let W = ([\d.]+);/).map(Number);
  const [, inner] = trail.match(/let rim = smoothstep\(([\d.]+), 1\.0, abs\(tx\)\)/).map(Number);
  assert.ok(trail.includes('-tx * W * ' + bend + ' * cov * (1.0 - rim)'));
  // Sweep subpixel offsets through a wet trail, its fringe and the clear
  // image. A reversed interval repeats a strip of the seabed at Pier dive 534.
  const clamp = x => Math.min(1, Math.max(0, x));
  for (const height of [240, 719, 1080, 2160, 8192]) {
    const w = width * height;
    for (const amp of [0, .004, .187, .4, .65, 1]) {
      let last = -Infinity;
      for (let i = -512; i <= 512; i++) {
        const tx = i / 256, x = tx * w;
        const cov = clamp((1 - Math.abs(tx)) * w + .5) * amp;
        const t = clamp((Math.abs(tx) - inner) / (1 - inner));
        const rim = t * t * (3 - 2 * t);
        const sample = x - x * bend * cov * (1 - rim);
        assert.ok(sample > last);
        if (Math.abs(tx) >= 1 || !amp) assert.equal(sample, x);
        if (tx === .25 && amp === 1) assert.ok(sample < x, 'retain refraction inside a wet trail');
        last = sample;
      }
    }
  }
});

test('a sliding head and trail can cross a stationary bead without inverting their shared centre', () => {
  const lens = POST_COMPOSITE_WGSL.split('fn lensDrop(')[1].split('fn dropLayer(')[0];
  const trail = POST_COMPOSITE_WGSL.split('fn streak(')[1].split('fn evalDroplets(')[0];
  const [, bead] = lens.match(/-d \* ([\d.]+) \* cov/).map(Number);
  const [, inner] = lens.match(/1\.0 - smoothstep\(([\d.]+), 1\.0, dist\)/).map(Number);
  const [, bend] = trail.match(/-tx \* W \* ([\d.]+) \* cov/).map(Number);
  const [, radius] = trail.match(/let R = ([\d.]+);/).map(Number);
  const [, rise] = trail.match(/smoothstep\(0\.0, ([\d.]+), ty\)/).map(Number);
  const smooth = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);
  // Both beads and the film can overlap, e.g. near Pier dive frame 1061.
  // Full wetness, no longitudinal fade and aligned centres bound the bend.
  for (let i = 0; i <= 1024; i++) {
    const y = i / 1024;
    const head = 1 - smooth((y - inner) / (1 - inner));
    const film = smooth(y * radius / rise);
    assert.ok(bead * (1 + head) + bend * film < 1);
  }
});

test('screen droplets keep their half pixel antialiasing fringe throughout evaporation', () => {
  assert.ok(POST_COMPOSITE_WGSL.includes('0.00601 + max(R * amp, W) + 0.5 / u_p.dropParams.w'));
  for (const h of [240, 719, 1080, 2160, 8192]) {
    for (const amp of [0, .004, .187, .4, 1]) {
      const radius = f(.016 * amp);
      const cutoff = f(.00601 + Math.max(radius, .0035) + .5 / h);
      for (const sign of [1, -1]) for (const dy of [-.006, .006]) {
        const dist = Math.abs(f(sign * cutoff - dy));
        const head = (radius - dist) * h + .5;
        const tail = (1 - Math.abs(dist / .0035)) * .0035 * h + .5;
        assert.ok(head < 0 && tail < 0);
      }
    }
  }
});

test('only rising rays above sea level bypass the full shaft integral regardless of depth', () => {
  assert.ok(UW_SHAFTS_WGSL.includes('camPos.y < 0.0 || dir.y < 0.0'));
  assert.ok(POST_UW_APPLY_WGSL.includes('u_w.camFwdSide.w < -0.5 && src.a >= 1.5'));
  for (const y of [0, 1e-8, .1, .83, 1.5]) for (const dy of [0, .001, .15, 1]) {
    for (const jitter of [0, .1, .5, .99999]) for (const distance of [.02, 1, 15, 40]) {
      for (let i = 0; i < 24; i++) {
        const depth = -(y + dy * ((i + jitter) * distance / 24));
        assert.ok(depth <= 0);
      }
    }
  }
});

test('skipped residue never wins the foam comparison, including equal coverage', () => {
  assert.ok(OCEAN_SURFACE_WGSL.includes('residual > 0.0 && residual >= cover'));
  for (const shore of [0, .12, .48, .99]) for (const history of [0, .15, .61, 1]) {
    const residual = Math.max(history, shore);
    for (const cover of [1e-6, .1, .79, .99999, residual]) {
      if (residual >= cover) continue;
      for (const amount of [0, .1, .9, 1]) {
        assert.ok(Math.max(residual * amount, .78 * history * amount) < cover);
      }
    }
  }
});

function scalarCount(lam, u) {
  let p = f(Math.exp(-lam)), cumulative = p;
  let n = 0;
  while (u > cumulative && n < 14) {
    n++;
    p = f(p * f(lam / n));
    cumulative = f(cumulative + p);
  }
  return n;
}

function pair(lam, x, y) {
  let p = f(Math.exp(-lam)), cumulative = p;
  const n = [0, 0];
  if (p >= f(.9999)) return n;
  for (let k = 0; k < 14; k++) {
    if (x <= cumulative && y <= cumulative) break;
    if (x > cumulative) n[0]++;
    if (y > cumulative) n[1]++;
    p = f(p * f(lam / (k + 1)));
    cumulative = f(cumulative + p);
  }
  return n;
}

test('two glint draws share probabilities without changing either count', () => {
  assert.ok(OCEAN_SURFACE_WGSL.includes('let pending = u > vec2f(F);'));
  assert.ok(OCEAN_SURFACE_WGSL.includes('p *= lam / f32(k + 1);'));
  const limits = [.0001, .001, .013, .17, .43, .49, .68, .8, .97, .9999].map(f);
  for (const lam of [0, .00001, .0000999, .0001, .0001001, .002, .23, .72, 1, 2.4, 4.1, 5.99, 6].map(f)) {
    const values = [...limits, Math.min(f(.9999), f(Math.exp(-lam)))];
    for (const x of values) for (const y of values) {
      assert.deepEqual(pair(lam, x, y), [scalarCount(lam, x), scalarCount(lam, y)]);
    }
  }
});

test('only exact history tick endpoints bypass the two-layer interpolation', () => {
  assert.ok(OCEAN_SURFACE_WGSL.includes('let oddWeight = abs(fract(tick * 0.5) * 2.0 - 1.0);'));
  assert.ok(OCEAN_SURFACE_WGSL.includes('if (oddWeight == 0.0 || oddWeight == 1.0)'));
  assert.ok(OCEAN_SURFACE_WGSL.includes('uv, i32(oddWeight), 0.0) * (seam * fade)'));
  for (let i = 1; i <= 480; i++) for (const phase of [0, .0001, .19, .5, .9999]) {
    const tick = f(f((i + phase) / 60) * 60);
    const now = Math.floor(tick), dt = tick - now;
    const history = [0, 0];
    history[(now - 1) & 1] = f(.15 + .12 * Math.sin(now - 1));
    history[now & 1] = f(.15 + .12 * Math.sin(now));
    const expected = history[(now - 1) & 1] * (1 - dt) + history[now & 1] * dt;
    const odd = Math.abs((tick * .5 % 1) * 2 - 1);
    const single = odd === 1 || odd === 0;
    const value = single ? history[odd] : history[0] * (1 - odd) + history[1] * odd;
    assert.equal(single, dt === 0);
    assert.equal(value, expected);
  }
});
