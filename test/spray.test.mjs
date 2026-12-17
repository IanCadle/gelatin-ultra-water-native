import test from 'node:test';
import assert from 'node:assert/strict';
import { Spray, SPRAY_WGSL } from '../src/water/Spray.js';
import { covePiles, coveRocks } from '../src/scene/cove.js';

globalThis.GPUBufferUsage ??= { COPY_DST: 8, STORAGE: 128 };
globalThis.GPUShaderStage ??= { VERTEX: 1, FRAGMENT: 2 };

function makeSpray(rocks, breakers = 0) {
  const descriptor = d => d;
  const device = {
    queue: { writeBuffer(buf, _, data) { buf.data = data; } },
    createBuffer: descriptor, createBindGroupLayout: descriptor,
    createBindGroup: descriptor, createPipelineLayout: descriptor,
    createRenderPipeline: descriptor, createShaderModule: descriptor,
  };
  const shore = { size: 1, extent: 512, data: [-1, 0, 0, 0], rockField: { label: 'rockField' } };
  return new Spray(device, {}, { parity: 0, dispViews: [{}, {}] }, shore, {}, {}, {}, rocks, breakers);
}

function record(spray, cam = null, vp = null) {
  const pipelines = [], draws = [], groups = [];
  const pass = {
    setPipeline(p) { pipelines.push(p.vertex.entryPoint); },
    setBindGroup(i) { groups.push(i); },
    draw(...args) { draws.push(args); },
  };
  spray.draw(pass, {}, cam, vp, false);
  return { pipelines, draws, groups };
}

const rocks = [
  { x: 0, z: 0, r: 1 }, { x: -9, z: 7, r: 4 },
  { x: 450, z: 0, r: 8.5 }, { x: 64, z: 0, r: 2 },
  { x: -64, z: 0, r: 3 },
];

test('Rock sector ranges preserve every original particle and enclose its launch site', () => {
  const spray = makeSpray(rocks);
  assert.deepEqual(spray.rockSectors.map(s => [s.firstInstance, s.count]), [
    [0, 256], [256, 128], [384, 128], [512, 128],
  ]);
  const expected = new Float32Array(128 * rocks.length * 4);
  let seed = 5;
  for (const s of spray.rockSectors) {
    const [x0, y0, z0, x1, y1, z1] = s.aabb;
    const liftSpeed = Number(SPRAY_WGSL.match(/const MAX_ROCK_LIFT = ([\d.]+)/)[1]);
    const crest = 1.16 * 2.68;
    const lift = liftSpeed ** 2 / (2 * 9.81); // Conservative, ignoring drag.
    assert.ok(lift < 2 && y0 < -0.3 && y1 >= crest + lift + 0.7 && y1 < 8);
    for (let i = s.firstInstance; i < s.firstInstance + s.count; i++) {
      const { x, z, r } = rocks[Math.floor(i / 128)];
      const pad = 1.08 * r + 3.2;
      assert.ok(x - pad >= x0 && x + pad <= x1 && z - pad >= z0 && z + pad <= z1);
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      expected.set([x, z, r, seed / 4294967296], i * 4);
    }
  }
  assert.deepEqual(spray.rockBuf.data, expected);
});

test('Narrow piles draw fewer droplets without changing nearby rock seeds or draw offsets', () => {
  const pile = { x: 0, z: 0, r: 0.2 };
  const full = makeSpray([rocks[0], rocks[2]]);
  const mixed = makeSpray([pile, rocks[2]]);
  assert.equal(mixed.rockCount, 48 + 128);
  assert.deepEqual(mixed.rockBuf.data.slice(48 * 4), full.rockBuf.data.slice(128 * 4));
  assert.deepEqual(record(mixed, [0, 0, 0]).draws, [[3, 48, 0, 0]]);
  assert.deepEqual(record(mixed, [450, 0, 0]).draws, [[3, 128, 0, 48]]);
  assert.deepEqual(record(mixed).draws, [[3, 176, 0, 0]]);
});

test('Cove waterline projection reuses the existing rock draw and leaves pier posts analytic', () => {
  const spray = makeSpray([...coveRocks, ...covePiles]);
  const count = coveRocks.reduce((n, { r }) => n + Math.max(48, Math.min(128, Math.ceil(r * 128))), 0);
  assert.equal(spray.rockCount, count + 48 * covePiles.length);
  assert.deepEqual(record(spray, [0, 1, 144]).draws, [[3, spray.rockCount, 0, 0]]);
  const rock = SPRAY_WGSL.slice(SPRAY_WGSL.indexOf('fn vs_spray_rock('));
  const threshold = Number(rock.match(/let mapped = rr > ([\d.]+)/)[1]);
  assert.ok(covePiles.every(p => p.r <= threshold));
  assert.ok(coveRocks.every(r => r.r > threshold));
  // Apply detour time once for emission. The displacement solver applies
  // the same correction internally and must receive the original phase.
  assert.match(rock, /incidentPhase -= rockPhaseLag\(e, sh.x\)/);
  assert.match(rock, /swashWithPhase\(e, incidentPhase\)/);
  assert.match(rock, /waterDisplacementWithShore\(e, sh, surfSample\(e\), noisePhase,/);
});

test('The hero spray stratifies the incident arc and culls independently of nearby rocks', () => {
  const hero = { ...rocks[2], hero: true };
  const spray = makeSpray([rocks[0], hero, rocks[1]]);
  const [before, impact, after] = spray.rockSectors;
  assert.equal(impact.firstInstance, before.count);
  assert.equal(after.firstInstance, before.count + impact.count);
  assert.ok(impact.count > before.count && impact.count <= 2048);
  const data = spray.rockBuf.data;
  const ordinary = makeSpray([rocks[0], rocks[1]]);
  assert.deepEqual(data.slice(4 * after.firstInstance), ordinary.rockBuf.data.slice(4 * before.count));
  for (let j = 0; j < impact.count; ++j) {
    const k = 4 * (impact.firstInstance + j);
    assert.equal(data[k], hero.x);
    assert.equal(data[k + 1], hero.z);
    assert.equal(data[k + 2], -hero.r);
    assert.equal(data[k + 3], (j + .5) / impact.count);
  }
  assert.deepEqual(record(spray, [hero.x, 14, hero.z]).draws, [[3, impact.count, 0, impact.firstInstance]]);
  assert.deepEqual(record(spray).draws, [[3, spray.rockCount, 0, 0]]);
});

test('Airborne particles use the same analytic coverage shader and keep the water alpha tag', () => {
  const spray = makeSpray(rocks, 32);
  for (const pipe of [spray.breakerPipe, spray.rockPipe, spray.jetPipe, spray.splashPipe]) {
    const { module, entryPoint, targets } = pipe.fragment;
    assert.equal(entryPoint, 'fs_spray');
    assert.ok(module.code.includes('fn ' + entryPoint + '('));
    assert.ok(module.code.includes('fn ' + pipe.vertex.entryPoint + '('));
    assert.doesNotMatch(module.code, /foamTex/);
    assert.deepEqual(targets[0].blend.alpha, { srcFactor: 'zero', dstFactor: 'one', operation: 'add' });
  }
  for (const group of spray.bg0) {
    assert.equal(group.entries.find(e => e.binding === 8).resource.label, 'rockField');
    assert.deepEqual(group.entries.map(e => e.binding), group.layout.entries.map(e => e.binding));
  }
});

test('Jet spray alone uses the short shutter and capped drop aspect ratio', () => {
  const shader = makeSpray([]).jetPipe.vertex.module.code;
  const jet = shader.slice(shader.indexOf('fn vs_spray_jet('), shader.indexOf('fn crestAge('));
  assert.match(jet, /jetAttitude\[j\].*jetAttitude\[j \+ 1u\].*fract\(p\)/);
  assert.match(jet, /if \(launch\.w < 0\.03\) \{ return deadSpray\(\); \}/);
  assert.match(jet, /vi, true, carried\)/);
  assert.match(shader, /seed, vi, false, false\)/);
  // The shader stretches the disc by at most 'tail' radii in either
  // direction. Include the brightest, fastest drop at a seed of 1.
  const [, base, extra] = shader.match(/let tail = select\(3\.4, ([\d.]+) \+ ([\d.]+) \* seed, jet\)/);
  assert.ok(1 + Number(base) + Number(extra) < 2);
  assert.match(shader, /min\(width \* tail, shutter \* speed \* scale\)/);
  assert.doesNotMatch(jet, /FILAMENT/);
});

test('Rock draws skip distant sectors and coalesce adjacent visible sectors, with one bind', () => {
  const spray = makeSpray(rocks);
  assert.deepEqual(record(spray, [0, 0, 0]), {
    pipelines: ['vs_spray_rock'], groups: [0, 1],
    draws: [[3, 256, 0, 0], [3, 256, 0, 384]],
  });
  assert.deepEqual(record(spray, [450, 0, 0]).draws, [[3, 128, 0, 256]]);
  assert.deepEqual(record(spray, [0, 0, 900]), { pipelines: [], groups: [], draws: [] });
  assert.deepEqual(record(spray).draws, [[3, spray.rockCount, 0, 0]]);
});

test('Frustum padding retains drifting spray at the edge while culling offscreen rocks', () => {
  // Orthographic volume -1..1 along X, Y and 0..1 along Z.
  const vp = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  const spray = makeSpray([rocks[2], { x: 0, z: -8, r: 8.5 }, rocks[4]]);
  assert.deepEqual(record(spray, null, vp).draws, [[3, 128, 0, 128]]);
});

test('Empty rocks keep a valid storage binding and visible breaker sectors merge into one draw', () => {
  const spray = makeSpray([], 512);
  assert.equal(spray.rockBuf.size, 16);
  assert.equal(spray.rockSectors.length, 0);
  assert.ok(spray.breakerSectors.length > 1);
  assert.deepEqual(record(spray), {
    pipelines: ['vs_spray_breaker'], groups: [0, 1], draws: [[3, 512, 0, 0]],
  });
});

test('Breaker cells retain the entire original emitter field and cull far sides of a bay', () => {
  const spray = makeSpray([], 2048);
  const data = spray.emitBuf.data;
  const expected = new Set();
  let seed = 11;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  // In the one-texel fixture all proposals pass the original depth/SDF test.
  for (let i = 0; i < 2048; i++) {
    rand(); rand();
    expected.add(Float32Array.of((rand() - 0.5) * 512, (rand() - 0.5) * 512, rand(), rand()).join());
  }
  let first = 0;
  for (const s of spray.breakerSectors) {
    assert.equal(s.firstInstance, first);
    const [x0, , z0, x1, , z1] = s.aabb;
    assert.ok(x1 - x0 <= 512 / 32 + 13 && z1 - z0 <= 512 / 32 + 13);
    for (let i = first; i < first + s.count; i++) {
      const emitter = data.subarray(i * 4, i * 4 + 4);
      assert.ok(expected.delete(emitter.join()));
      const pad = 0.33 + 5.3 * 0.8 + 1.1; // jitter, flight and largest mist halo
      assert.ok(emitter[0] - pad >= x0 && emitter[0] + pad <= x1 && emitter[1] - pad >= z0 && emitter[1] + pad <= z1);
    }
    first += s.count;
  }
  assert.equal(expected.size, 0);
  spray.params.distance = 50;
  const submitted = new Set();
  for (const [, count, , offset] of record(spray, [0, 0, 0]).draws) {
    for (let i = offset; i < offset + count; i++) submitted.add(i);
  }
  assert.ok(submitted.size < spray.breakerCount / 4);
  for (let i = 0; i < spray.breakerCount; i++) {
    if (Math.hypot(data[4 * i], data[4 * i + 1]) <= 50) assert.ok(submitted.has(i));
  }
});
