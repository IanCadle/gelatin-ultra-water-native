import test from 'node:test';
import assert from 'node:assert/strict';
import { islandHeight } from '../src/scene/islandHeight.js';
import { covePiles, coveRocks } from '../src/scene/cove.js';
import { bakeShoreMapCpu, rockDome } from '../src/water/shoreMap.js';
import { SHORE_WAVES_WGSL } from '../src/water/waterWgsl.js';
import { bakeContactTile, coastalDecay, COASTAL_MEMORY_WGSL } from '../src/water/CoastalMemory.js';

test('25 cm contact cells use analytic pile radii and cast a directional lee without modifying the bed', () => {
  const travelData = new Float32Array(16 * 16 * 4);
  for (let i = 2; i < travelData.length; i += 4) travelData[i] = -1;
  const shore = { travelData, size: 16, extent: 600 };
  const bed = (x, z) => (144 - z) * 0.0625;
  const pile = { x: 0.125, z: 144.125, r: 0.1 };
  const { data, obstacles } = bakeContactTile(bed, [pile, { x: 500, z: 0, r: 2 }], shore);
  assert.equal(data.length, 256 * 256 * 4);
  assert.deepEqual(obstacles, new Float32Array([pile.x, pile.z, pile.r, 0]));
  const cell = (x, z) => {
    const i = 4 * (128 + x + 256 * (128 + z));
    return data.slice(i, i + 4);
  };
  assert.equal(cell(0, 0)[0], bed(pile.x, pile.z));
  assert.ok(Math.abs(cell(0, 0)[1] + 0.1) < 1e-6);
  assert.ok(Math.abs(cell(1, 0)[1] - 0.15) < 1e-6);
  assert.equal(cell(0, 2)[2], 0, 'upstream');
  assert.ok(cell(0, -2)[2] > 0, 'downstream');
  assert.equal(cell(5, -2)[2], 0, 'across the flow');
  assert.equal(cell(0, -20)[2], 0, 'beyond the pile shadow');
});

test('a rock circle cannot replace a nearby pile or cast a second shadow across the cove', () => {
  const travelData = new Float32Array(16 * 16 * 4);
  for (let i = 2; i < travelData.length; i += 4) travelData[i] = -1;
  const shore = { travelData, size: 16, extent: 600 };
  const pile = { x: 0.125, z: 144.125, r: 0.2 };
  const rock = { x: 1.125, z: 144.125, r: 1.3 };
  const pileOnly = bakeContactTile(() => -1, [pile], shore);
  const both = bakeContactTile(() => -1, [rock, pile], shore);
  for (let i = 0; i < both.data.length; i += 4) {
    assert.equal(both.data[i + 2], pileOnly.data[i + 2], 'only posts cast analytic shadows');
    assert.equal(both.data[i + 3], 1, 'pile backtrace must survive even inside the rock proxy');
  }
  assert.ok(both.data[(128 + 128 * 256) * 4 + 1] < -0.2, 'the all-circle CPU SDF remains available');
});

test('history agrees with the cove mesh boundary and shifted arrival for breakers and swash', () => {
  assert.match(COASTAL_MEMORY_WGSL, /textureLoad\(rockField, pixel, 1, 0\)/);
  assert.match(COASTAL_MEMORY_WGSL, /min\(rock\.z, pileGap\)/);
  assert.match(COASTAL_MEMORY_WGSL, /rock\.z \* rock\.z < dot\(stepBack, stepBack\)/);
  assert.match(COASTAL_MEMORY_WGSL, /textureLoad\(rockField, pixel, 3, 0\)\.x/);
  assert.match(COASTAL_MEMORY_WGSL, /shoreNoisePhase\(xz\) - omega \* extraDistance/);
  assert.match(COASTAL_MEMORY_WGSL, /shoreWavesWithSurf\(xz, sh, surfSample\(xz\), noisePhase/);
  assert.match(COASTAL_MEMORY_WGSL, /swashWithPhase\(xz, noisePhase\)/);
  assert.match(COASTAL_MEMORY_WGSL, /result\.xy \* wet, result\.z, result\.w \* wet/);
});

test('the visible lip, spindrift and history share a single noise sample per breaking wave', () => {
  const source = SHORE_WAVES_WGSL;
  const profile = source.slice(source.indexOf('fn breakerAt('), source.indexOf('struct Shore {'));
  assert.equal(source.match(/\bvnoise\(/g)?.length, 1);
  assert.doesNotMatch(profile, /texture|u_w\.|u_tick/);
  assert.match(profile, /rel <= 0\.12 \|\| limit <= 0\.0.*return b;[\s\S]*vnoise\(/);
  assert.match(source, /let b = breakerAt\(xz, ph, f32\(i\), a, rel, gate \* energy, c5\)/);
  assert.match(source, /o\.breaking0 = b\.strength/);
  assert.match(source, /let b0 = breakerAt\(xz, ph0, 0\.0, a0, rel0, gate \* energy0, c0_5\)/);
  assert.match(source, /breakerAt\(xz, ph1, 1\.0, a1, rel1, gate \* energy1, 0\.0\)\.foam/);
  assert.doesNotMatch(source.slice(source.indexOf('fn shoreDispOnly(')), /breakerAt\(/);
  assert.ok(COASTAL_MEMORY_WGSL.includes(profile));
  assert.match(COASTAL_MEMORY_WGSL, /let collision = face \* max\(power \* compression, edge\)/);
});

test('even a depth-limited crest has connected white patches and clear gaps', () => {
  // At rel >= 0.5 the depth test saturates for every possible noise value.
  // Probe 14 crests across the same 256 m transect at the cove cell spacing.
  const [kx, kz, scale] = SHORE_WAVES_WGSL.match(/let p = \(([\d.]+) \* xz \+ ([\d.]+) \* vec2f\(xz\.y, -xz\.x\)\) \* \(1\.0 \+ ([\d.]+) \* train/).slice(1).map(Number);
  const [dx, dz, offset] = SHORE_WAVES_WGSL.match(/vnoise\(p \+ vec2f\(cycle \* ([\d.]+), cycle \* ([\d.]+) \+ train \* ([\d.]+)/).slice(1).map(Number);
  const [lo, hi] = SHORE_WAVES_WGSL.match(/onset \* limit \* \(1\.0 - smoothstep\(([\d.]+), ([\d.]+), delay\)/).slice(1).map(Number);
  const fract = x => x - Math.floor(x);
  const smooth = t => t * t * (3 - 2 * t);
  const mix = (a, b, t) => a + t * (b - a);
  function hash(x, z) {
    const a = fract(x * 0.1031), b = fract(z * 0.1031);
    const d = a * (b + 33.33) + b * (a + 33.33) + a * (a + 33.33);
    return fract((a + b + 2 * d) * (a + d));
  }
  function noise(x, z) {
    const i = Math.floor(x), j = Math.floor(z);
    const u = smooth(x - i), v = smooth(z - j);
    return mix(mix(hash(i, j), hash(i + 1, j), u), mix(hash(i, j + 1), hash(i + 1, j + 1), u), v);
  }
  function checkTrain(train) {
    const frequency = 1 + scale * train;
    let white = 0, gaps = 0, active = 0, patches = 0, count = 0;
    for (let cycle = 1; cycle <= 14; cycle++) {
      let previous = false;
      for (let x = -128; x < 128; x += 0.25) {
        const delay = noise((kx * x + kz * 168) * frequency + dx * cycle,
          (kx * 168 - kz * x) * frequency + dz * cycle + offset * train);
        const strength = 1 - smooth(Math.min(1, Math.max(0, (delay - lo) / (hi - lo))));
        count++;
        if (strength < 0.25) gaps++;
        if (strength > 0.8) white++;
        if (strength > 0.5) { active++; if (!previous) patches++; }
        previous = strength > 0.5;
      }
    }
    assert.ok(gaps / count > 0.18 && white / count > 0.35);
    const meanLength = 0.25 * active / patches;
    assert.ok(meanLength > 5 && meanLength < 20, 'avoid both scattered specks and long uniform stripes');
  }
  checkTrain(0);
  checkTrain(1);
});

test('cove rocks leave global shoreline distance and incoming phase continuous across the tile edge', () => {
  const shore = bakeShoreMapCpu(islandHeight, 1800, 64);
  const original = structuredClone(shore);
  const { data } = bakeContactTile(islandHeight, [...covePiles, ...coveRocks], shore);
  assert.deepEqual(shore, original);
  assert.ok(data.every(Number.isFinite));
  for (const { x, z, r } of [...covePiles, ...coveRocks]) {
    const i = Math.floor((x + 32) * 4), j = Math.floor((z - 112) * 4);
    const sdf = data[(j * 256 + i) * 4 + 1];
    assert.ok(sdf <= Math.SQRT2 * 0.125 - r + 1e-6, `missing circle at ${x}, ${z}`);
  }
  // Both passes evaluate the very same wave profile. Only the clock is snapped.
  assert.ok(COASTAL_MEMORY_WGSL.includes(SHORE_WAVES_WGSL.replaceAll('u_w.camPosTime.w', 'u_tick.x')));
});

test('foam decay is independent of frame rate and the sand dries after the foam disappears', () => {
  const [crest, residue, wet, splash] = coastalDecay(1);
  assert.ok(0 < splash && splash < crest && crest < residue && residue < wet && wet < 1);
  for (const fps of [30, 60, 144, 200, 300]) {
    coastalDecay(1 / fps).forEach((fraction, i) => {
      assert.ok(Math.abs(fraction ** fps - coastalDecay(1)[i]) < 1e-12);
    });
  }
});

test('worker transfers exact beach, travel, shelter and local contact fields and reuses matching obstacles', async () => {
  const request = { extent: 1800, size: 64, rock: { x: 364.15, z: -97.57 } };
  const expected = bakeShoreMapCpu(islandHeight, request.extent, request.size, rockDome(request.rock));
  const footprints = [...coveRocks, ...covePiles];
  expected.contact = bakeContactTile(islandHeight, footprints, expected);
  const previous = globalThis.self;
  let received;
  globalThis.self = {
    postMessage(map, transfer) {
      received = structuredClone(map, { transfer });
      for (const view of [map.data, map.travelData, map.surfData, map.contact.data, map.contact.obstacles]) {
        assert.equal(view.byteLength, 0);
      }
    },
  };
  try {
    await import('../src/water/shoreMap.worker.js');
    self.onmessage({ data: request });
    assert.deepEqual(received, expected);
    assert.equal(bakeContactTile(islandHeight, footprints, received), received.contact);
    assert.notEqual(bakeContactTile(islandHeight, covePiles, received), received.contact);
  } finally {
    if (previous === undefined) delete globalThis.self;
    else globalThis.self = previous;
  }
});
