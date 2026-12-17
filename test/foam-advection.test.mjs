import test from 'node:test';
import assert from 'node:assert/strict';
import { OCEAN_SURFACE_WGSL as ocean } from '../src/water/OceanSurface.js';
import { COASTAL_MEMORY_WGSL as history } from '../src/water/CoastalMemory.js';

test('cove history follows the velocity of the rendered foam through swash and drawdown', () => {
  const cap = ocean.match(/let excursion = (min\([^)]+\))/)[1];
  assert.ok(history.includes('speedScale = omega * ' + cap + ' * 0.25'));
  assert.ok(history.includes('let runSpeed = clamp(speedScale * runRate, -1.77, 1.77) * film'));
  assert.ok(ocean.includes('runTravel = stream * (shallow * excursion)'));
  const analytic = history.match(/let runRate = select\(([\s\S]*?)\);/)[1].replaceAll('sw.s','s');
  const profile = ocean.match(/fn swashLevel\(s: f32\)[^{]+\{\s*return select\(([^;]+)\);/)[1];
  const [drain, rise, pick] = profile.split(', ');
  assert.equal(analytic.replace(/\s/g, ''), ['-' + drain.replace('cos','sin') + ' / 0.7', rise.replace('sin','cos') + ' / 0.3', pick].join(',').replace(/\s/g,''));
  const excursion = Number(cap.match(/min\(([\d.]+)/)[1]);
  const period = Math.sqrt(2 * Math.PI * 30 / 9.81);
  const omega = 2 * Math.PI / period;
  const level = s => s < .3 ? Math.sin(s / .3 * 1.5708) : Math.cos((s - .3) / .7 * 1.5708);
  const rate = s => s < .3 ? Math.cos(s / .3 * 1.5708) / .3 : -Math.sin((s - .3) / .7 * 1.5708) / .7;
  const eps = 1e-6;
  for (let i = 1; i < 1000; i++) {
    const s = i / 1000;
    const drift = excursion * (level(s + eps) - level(s - eps)) / (2 * eps * period);
    const velocity = omega * excursion * .25 * rate(s);
    assert.ok(Math.abs(drift - velocity) < .00001);
    assert.ok(Math.abs(velocity) / 60 < .03, 'transport must stay within the rock backtrace guard');
  }
  assert.doesNotMatch(ocean, /contact \*= .*shore\.dir \* tTime/);
  assert.doesNotMatch(history, /sw\.dir \* \(u_tick\.x/);
});
