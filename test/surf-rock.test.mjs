import test from 'node:test';
import assert from 'node:assert/strict';
import { TERRAIN_WGSL } from '../src/scene/terrain.js';
import { coveRocks } from '../src/scene/cove.js';
import { SPRAY_WGSL } from '../src/water/Spray.js';
import { OCEAN_SURFACE_WGSL } from '../src/water/OceanSurface.js';

const film = TERRAIN_WGSL.slice(TERRAIN_WGSL.indexOf('fn rockRunoff('), TERRAIN_WGSL.indexOf('fn evalSwash('));
const spray = SPRAY_WGSL.slice(SPRAY_WGSL.indexOf('fn rockImpact('), SPRAY_WGSL.indexOf('fn vs_spray_rock('));

test('clinging foam follows the incident rock spray and uses the same reflected path', () => {
  const pulse = source => source.match(/let pulse = max\([^;]+;/)[0].replaceAll('launch', 'phase').replace(/\s+/g, '');
  assert.equal(pulse(film), pulse(spray));
  assert.match(film, /wall = sampleRockField\(p\.xz\)/);
  assert.match(film, /e = p\.xz \+ wall\.xy \* \(gap - wall\.z\)/);
  assert.match(film, /shoreNoisePhase\(e\) - rockPhaseLag\(e, sh\.x\)/);
  assert.match(film, /phase = omega \* \(tr\.x \+ t\) \+ offset - 2\.0 \* k \* gap/);
  assert.match(TERRAIN_WGSL, /if \(!useRunoff\) \{ sw = evalSwash/);
  assert.doesNotMatch(film, /textureSample|textureLoad|waterDisplacement/);
  assert.match(OCEAN_SURFACE_WGSL, /let wash = i\.contact\.z;/);
  const cover = OCEAN_SURFACE_WGSL.split('let washCover =')[1].split('if (sCover >= cover)')[0];
  assert.doesNotMatch(cover, /textureSample|textureLoad/);
});

test('the exposed film lingers after impact, recedes by the trough and never exceeds full coverage', () => {
  const smooth = (a, b, x) => {
    const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
    return t * t * (3 - 2 * t);
  };
  const values = pattern => film.match(pattern).slice(1).map(Number);
  const [lo, hi, lag] = values(/drain = smoothstep\(([-\d.]+), ([\d.]+), cos\(phase - ([\d.]+)\)/);
  const [hold] = values(/strength = pulse \+ ([\d.]+) \* drain \* \(1\.0 - pulse\)/);
  const [thin, thick] = values(/foam = .* \* \(([\d.]+) \+ ([\d.]+) \* strength\)/);
  // Follow an isolated primary crest without a second wave at the wall.
  const strength = phase => {
    const pulse = smooth(-0.38, 0.92, Math.cos(phase));
    return pulse + hold * smooth(lo, hi, Math.cos(phase - lag)) * (1 - pulse);
  };
  assert.equal(strength(0), 1);
  assert.ok(strength(Math.PI / 2) > 3 * strength(-Math.PI / 2));
  assert.ok(strength(Math.PI) < 0.25);
  for (let step = 0; step <= 360; ++step) {
    const alpha = thin + thick * strength(step * Math.PI / 180);
    assert.ok(alpha >= 0 && alpha <= 1);
  }
});

test('rock impacts reserve more emitters for torn strands than diffuse mist', () => {
  const mist = Number(spray.match(/let mist = r2 < ([\d.]+)/)[1]);
  const jets = Number(spray.match(/let filament = r2 < ([\d.]+)/)[1]);
  assert.ok(mist > 0 && mist < 0.1 && jets - mist > 3 * mist && jets < 0.5);
  assert.match(spray, /select\(select\(DROP, FILAMENT, filament\), SPINDRIFT, mist\)/);
});

test('the cove film reaches every boulder and samples moisture outside the solid waterline', () => {
  const [, x, z] = TERRAIN_WGSL.match(/let toCove = abs\(p\.xz - vec2f\(([\d.]+), ([\d.]+)\)/);
  const radius = +TERRAIN_WGSL.match(/let cove = max\(toCove\.x, toCove\.y\) < ([\d.]+)/)[1];
  for (const rock of coveRocks) {
    assert.ok(Math.max(Math.abs(rock.x - x), Math.abs(rock.z - z)) + 1.8 * rock.r < radius);
  }
  assert.match(TERRAIN_WGSL, /useRunoff = cove \|\|/);
  assert.match(film, /let memory = coastalSample\(e\)/);
  assert.match(film, /retained = memory\.z .*p\.y/);
  assert.match(TERRAIN_WGSL, /surfaceMode\(\) == 0u .*history = coastalSample\(i\.wPos\.xz\)/);
});

test('the landward film and displaced surface share wave phase, shelter and thin-sheet limits', () => {
  const surface = OCEAN_SURFACE_WGSL.slice(OCEAN_SURFACE_WGSL.indexOf('fn interact('));
  const front = film.match(/let front = (uprush\([^;]+)/)[1]
    .replace('uprush(e,', 'uprush(xz,').replace('amplitude', 'amp').replace('omega * t + offset', 'omega * u_w.camPosTime.w + noisePhase');
  assert.equal(front, surface.match(/let wave = (uprush\([^;]+)/)[1]);
  const reach = film.match(/let sheet = (front\.x .*?) - sh\.x/)[1].replaceAll('front.', 'wave.').replace('wall.w', 'lee');
  assert.equal(reach, surface.match(/let reach = ([^;]+)/)[1]);
  const wedge = source => source.match(/clamp\(sheet \* [^)]+\)/)[0];
  assert.equal(wedge(film), wedge(surface));
});
