import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaybackClock, replayTrack } from '../src/engine/playback.js';

test('the replay reports callback stalls even when the clock limits camera steps', async () => {
  let before, now;
  const times = [0, 16, 32, 64, 80, 96, 112];
  const clock = new PlaybackClock();
  const steps = [];
  const result = await replayTrack(.11, t => { before = t; }, t => {
    steps.push(clock.advance((t - before) / 1000));
    now += t === 64 ? 7 : 1;
    before = t;
  }, { next: () => (now = times.shift()), now: () => now });
  assert.equal(result.displayLateFrames, 1);
  assert.equal(result.lateArrivals, 1);
  assert.equal(result.worstAt, .064);
  assert.equal(result.cpuOver5Ms, 1);
  assert.equal(result.cpuMs.max, 7);
  assert.equal(result.displayIntervalMs.max, 32);
  assert.ok(Math.max(...steps) < .018);
});

test('regular callbacks use real time, one missed refresh does not double the camera step', () => {
  for (const hz of [30, 60, 90, 120, 144, 165, 240]) {
    const p = 1 / hz;
    const clock = new PlaybackClock();
    for (let i = 0; i < 60; i++) assert.equal(clock.advance(p), p);
    let elapsed = clock.advance(2 * p);
    assert.ok(elapsed <= 1.081 * p);
    for (let i = 0; i < 16; i++) {
      const dt = clock.advance(p);
      assert.ok(dt <= 1.081 * p && dt >= p);
      elapsed += dt;
    }
    assert.ok(Math.abs(elapsed - 18 * p) < 1e-9);
    assert.equal(clock.debt, 0);
    assert.equal(clock.late, 1);
    assert.equal(clock.longestMs, 2000 * p);
  }
});

test('a short interval cannot slow the next three normal camera steps', () => {
  for (const hz of [30, 60, 120, 144]) {
    const clock = new PlaybackClock(), p = 1 / hz;
    clock.advance(p);
    assert.equal(clock.advance(.3 * p), .3 * p);
    for (let i = 0; i < 3; i++) assert.equal(clock.advance(p), p);
    assert.equal(clock.late, 0);
    assert.equal(clock.debt, 0);
    // A sustained transition still switches to the new frequency.
    for (let i = 0; i < 3; i++) assert.equal(clock.advance(p / 2), p / 2);
    assert.equal(clock.period, p / 2);
    assert.ok(clock.advance(p) < .55 * p);
    assert.equal(clock.late, 1);
  }
});

test('a display change settles and visibility resets do not leak catch-up motion', () => {
  const clock = new PlaybackClock();
  for (const hz of [120, 60, 30, 120, 144]) {
    for (let i = 0; i < 40; i++) clock.advance(1 / hz);
    assert.equal(clock.advance(1 / hz), 1 / hz);
  }
  clock.advance(.08);
  assert.ok(clock.debt > 0);
  clock.reset();
  assert.equal(clock.advance(-.01), 0);
  assert.equal(clock.advance(1 / 60), 1 / 60);
  assert.equal(clock.late, 0);
});

test('review correlates delayed callbacks and missed reads with exact GPU IDs in batches', async () => {
  const query = { ring: { pending: 0 }, missed: 7, age: 1 };
  const timer = { frameId: 100, engine: true };
  let now, i = -1, drains = 0, disconnected = false;
  class Observer {
    static supportedEntryTypes = ['longtask'];
    observe({ type }) { assert.equal(type, 'longtask'); }
    takeRecords() { return [{ startTime: 35, duration: 61 }, { startTime: 300, duration: 60 }]; }
    disconnect() { disconnected = true; }
  }
  const viewer = {
    getTimings({ drain }) {
      assert.equal(drain, true);
      ++drains;
      return { gpuDroppedSamples: drains === 1 ? 3 : 4, samples: drains !== 2 ? [] : [
        { frameId: 104, gpuFrameSpanMs: 3.9 }, { frameId: 102, gpuFrameSpanMs: 4.2 },
      ] };
    },
  };
  const result = await replayTrack(.464, () => {}, () => {
    timer.frameId++;
    if (i === 3) { query.age = 4; query.missed++; }
    else query.age = 1;
    query.ring.pending = 0;
    now += 1;
  }, {
    next() {
      ++i;
      const frame = 16 * i + (i >= 3 ? 64 : 0);
      now = frame + (i === 3 ? 4 : 0);
      query.ring.pending = i === 3 ? 3 : 0;
      return frame;
    },
    now: () => now, diagnostics: { query, timer, viewer, Observer },
  });
  assert.equal(disconnected, true);
  assert.equal(drains, 3);
  assert.equal(result.displayIntervalMs.count, 25);
  assert.equal(result.displayLateFrames, 1);
  assert.equal(result.lateArrivals, 1);
  assert.equal(result.diagnostics.gpuDroppedSamples, 1);
  assert.deepEqual(result.diagnostics.outliers, [{
    frame: 2, seconds: .112, displayIntervalMs: 80, arrivalMs: 84,
    previous: { cpuMs: 1, pendingWaterBefore: 0, waterAgeFrames: 1, missedWater: 0, engineFrameId: 102, gpuSpanMs: 4.2 },
    current: { cpuMs: 1, pendingWaterBefore: 3, waterAgeFrames: 4, missedWater: 1, engineFrameId: 103, gpuSpanMs: null },
    longTasks: [{ offsetMs: 3, durationMs: 61 }],
  }]);
});

test('water misses, CPU stalls and arrival-only gaps remain distinct without optional browser or GPU APIs', async () => {
  const query = { ring: { pending: 1 }, missed: 0, age: null };
  let now, stamp = -16;
  const result = await replayTrack(.080, () => {}, t => {
    if (t === 16) query.missed++;
    now += t === 64 ? 6 : 1;
  }, {
    next() { stamp += 16; now = stamp + (stamp === 32 ? 10 : 0); return stamp; },
    now: () => now, diagnostics: { query, timer: {}, viewer: {}, Observer: null },
  });
  assert.equal(result.displayLateFrames, 0);
  assert.equal(result.lateArrivals, 1);
  assert.equal(result.cpuOver5Ms, 1);
  const { outliers, gpuDroppedSamples } = result.diagnostics;
  assert.deepEqual(outliers.map(o => o.frame), [0, 1, 3]);
  assert.equal(outliers[0].previous, null);
  assert.equal(outliers[0].longTasks, null);
  assert.equal(outliers[1].current.gpuSpanMs, null);
  assert.equal(gpuDroppedSamples, null);
});
