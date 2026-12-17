import test from 'node:test';
import assert from 'node:assert/strict';
import { JetWake, SPRAY_HZ, TRACK_SEGMENTS, WAKE_OFFSET, JET_WAKE_WGSL } from '../src/water/JetWake.js';
import { Spray } from '../src/water/Spray.js';
import { WATER_FUNCS_WGSL, WATER_SHARED_BYTES, WATER_SHARED_FLOATS } from '../src/water/waterWgsl.js';
import { OCEAN_SURFACE_WGSL } from '../src/water/OceanSurface.js';

const track = WAKE_OFFSET + 4;
const nozzle = track + 4 * (TRACK_SEGMENTS + 1);
const attitude = nozzle + 4 * (SPRAY_HZ + 1);
const tolerance = (a, b, eps) => assert.ok(Math.abs(a - b) < eps, `${a} differs from ${b} by >= ${eps}`);
const pose = (yaw = 0, pitch = 0) => {
  const m = new Float32Array(16);
  m[4] = -Math.sin(yaw) * Math.sin(pitch);
  m[5] = Math.cos(pitch);
  m[6] = -Math.cos(yaw) * Math.sin(pitch);
  m[8] = Math.sin(yaw) * Math.cos(pitch);
  m[9] = Math.sin(pitch);
  m[10] = Math.cos(yaw) * Math.cos(pitch);
  return m;
};
const pack = (wake) => {
  const out = new Float32Array(WATER_SHARED_FLOATS).fill(-81);
  wake.pack(out);
  return out;
};

test('Jet wake fits one uniform slab, preserves impact slots and resets without ghost trails', () => {
  const wake = new JetWake();
  assert.equal(WATER_SHARED_BYTES % 16, 0);
  assert.equal(pack(wake)[WAKE_OFFSET], 0);
  wake.update(0, [12, 1, 4], pose(0, 0.13), 13);
  const f = pack(wake);
  assert.equal(f[WAKE_OFFSET], 1);
  assert.ok(f.subarray(0, WAKE_OFFSET).every(v => v === -81));
  assert.ok(f.subarray(WAKE_OFFSET).every(v => Number.isFinite(v) && v !== -81));
  tolerance(f[nozzle + 1], 4 - 0.018 * Math.sin(0.13) - 1.675 * Math.cos(0.13), 1e-5);
  tolerance(f[nozzle + 2], 1 + 0.018 * Math.cos(0.13) - 1.675 * Math.sin(0.13), 1e-5);
  wake.update(0.1, [-300, 0, 78], pose(Math.PI * 0.5), 13);
  const moved = pack(wake);
  for (let i = track; i < nozzle; i += 4) tolerance(moved[i + 1], 78, 1e-4);
  wake.clear();
  wake.pack(moved);
  assert.equal(moved[WAKE_OFFSET], 0);
  assert.equal(wake.spraying, false);
});

test('Track reprojects a banked turn by world distance, while nozzle samples follow emission time', () => {
  const radius = 36, speed = 15;
  for (const fps of [10, 60, 200]) {
    const wake = new JetWake();
    for (let frame = 0; frame <= fps * 4; frame++) {
      const time = frame / fps, yaw = time * speed / radius;
      wake.update(time, [radius * (1 - Math.cos(yaw)), 0, radius * Math.sin(yaw)], pose(yaw), speed);
    }
    const f = pack(wake);
    for (let i = track; i < nozzle; i += 4) {
      const arc = speed * 4 - (i - track) * 0.25 * 1.5;
      tolerance(f[i], radius * (1 - Math.cos(arc / radius)), 0.03);
      tolerance(f[i + 1], radius * Math.sin(arc / radius), 0.03);
    }
    for (let i = nozzle; i < attitude; i += 4) {
      const yaw = (4 - (i - nozzle) * 0.25 / SPRAY_HZ) * speed / radius;
      tolerance(f[i], radius * (1 - Math.cos(yaw)) - 1.675 * Math.sin(yaw), 0.03);
      tolerance(f[i + 1], radius * Math.sin(yaw) - 1.675 * Math.cos(yaw), 0.03);
    }
  }
});

test('Pitch, bank and heading stay on the nozzle clock across a wrap in yaw and a camera cut', () => {
  assert.equal(attitude + 4 * (SPRAY_HZ + 1), WATER_SHARED_FLOATS);
  for (const fps of [10, 60, 200]) {
    const wake = new JetWake();
    const frameAt = t => {
      const pitch = 0.19 * Math.sin(t * 2), roll = 0.44 * Math.cos(t * 1.6);
      const m = pose(Math.PI + 0.47 * (t - 1.5), pitch);
      m[1] = Math.sin(roll) * Math.cos(pitch);
      return m;
    };
    for (let i = 0; i <= fps * 2; ++i) {
      const t = i / fps;
      wake.update(t, [0, 0, -12 * t], frameAt(t), 12);
    }
    const f = pack(wake);
    for (let j = 0; j <= SPRAY_HZ; ++j) {
      const m = frameAt(2 - j / SPRAY_HZ);
      const length = Math.hypot(m[8], m[10]);
      const k = attitude + 4 * j;
      tolerance(f[k], m[8] / length, 0.002);
      tolerance(f[k + 1], m[10] / length, 0.002);
      tolerance(f[k + 2], m[9], 0.003);
      tolerance(f[k + 3], m[1], 0.003);
    }
    wake.update(2.1, [50, 0, 0], pose(), 12);
    const moved = pack(wake);
    for (let i = attitude; i < moved.length; i += 4) {
      assert.deepEqual([...moved.subarray(i, i + 4)], [0, 1, 0, 0]);
    }
  }
});

test('The bow contact term affects only foam in the shared probe and ocean wake shader', () => {
  assert.ok(WATER_FUNCS_WGSL.includes(JET_WAKE_WGSL));
  assert.ok(OCEAN_SURFACE_WGSL.includes(JET_WAKE_WGSL));
  assert.match(WATER_FUNCS_WGSL, /d\.y \+= wakeWave\(wakeCoords\(q\), 0\.0\)\.x/);
  assert.match(OCEAN_SURFACE_WGSL, /wp\.y \+= wakeWave\(wake, cell\)\.x/);
  const contact = JET_WAKE_WGSL.slice(JET_WAKE_WGSL.indexOf('let chine ='));
  assert.match(contact, /foam = max\(foam, wet \* contact/);
  assert.match(contact, /return vec4f\(h, slope, foam\)/);
});

test('Throttle cut ends spray before foam, idle yaw cannot rotate old water, decay is time based', () => {
  for (const fps of [15, 60, 200]) {
    const wake = new JetWake();
    wake.update(0, [0, 0, 0], pose(), 12, 1, 1);
    for (let frame = 1; frame <= 3 * fps; frame++) {
      const t = frame / fps;
      wake.update(t, [0, 0, 12 * t - 2 * t * t], pose(), 12 - 4 * t, 1, 0);
      if (frame === fps) {
        assert.equal(wake.spraying, false);
        assert.equal(wake.active, true);
        assert.equal(pack(wake)[nozzle + 3], 0);
      }
    }
    const before = pack(wake);
    const old = track + 16 * 4;
    assert.ok(before[old + 3] > 1.2);
    for (let frame = 1; frame <= 2 * fps; frame++) {
      wake.update(3 + frame / fps, [0, 0, 18], pose(2 * frame / fps), 0, 1, 0);
    }
    const after = pack(wake);
    assert.equal(after[old], before[old]);
    assert.equal(after[old + 1], before[old + 1]);
    tolerance(after[old + 3] - 1, (before[old + 3] - 1) * Math.exp(-1), 1e-5);
    for (let frame = 1; frame <= 6 * fps; frame++) {
      wake.update(5 + frame / fps, [0, 0, 18], pose(), 0, 1, 0);
    }
    assert.equal(wake.active, false);
    wake.update(11.1, [0, 0, 18.1], pose(), 1.5, 1, 1);
    assert.equal(wake.spraying, true);
    tolerance(pack(wake)[old + 3], 1, 1e-6);
  }
});

test('Airborne interval leaves a gap in both trailing foam and spray', () => {
  const wake = new JetWake();
  for (let frame = 0; frame <= 60; frame++) {
    const time = frame / 60;
    wake.update(time, [0, 0, 12 * time], pose(), 12, time >= 0.25 && time <= 0.75 ? 0 : 1);
  }
  const f = pack(wake);
  tolerance(f[track + 4 * 4 + 3], 1, 1e-6);
  tolerance(f[nozzle + (SPRAY_HZ / 2) * 4 + 3], 0, 1e-6);
  assert.ok(f[nozzle + 3] > 0.8 && f[track + 3] > 1.8);
});

test('Jet spray uses one instanced draw in the existing pass, none when inactive or disabled', () => {
  const depth = {}, jetPipe = {}, bg = {};
  const spray = Object.assign(Object.create(Spray.prototype), {
    params: { amount: 1, distance: 350 }, ocean: { parity: 0 },
    _bg1Depth: depth, _bg1: bg, bg0: [bg], jetPipe,
    breakerCount: 0, splashCount: 0, rockCount: 0,
  });
  let draws = 0;
  const pass = {
    setPipeline(p) { assert.equal(p, jetPipe); },
    setBindGroup(_, group) { assert.equal(group, bg); },
    draw(vertices, particles) {
      assert.equal(vertices, 3);
      assert.equal(particles, 3072);
      draws++;
    },
  };
  spray.draw(pass, depth, null, null, false);
  assert.equal(draws, 0);
  spray.draw(pass, depth, null, null, false, true);
  assert.equal(draws, 1);
  spray.params.amount = 0;
  spray.draw(pass, depth, null, null, false, true);
  assert.equal(draws, 1);
});
