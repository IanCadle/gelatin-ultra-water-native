import test from 'node:test';
import assert from 'node:assert/strict';
import { createBenchmark, floor200, gpuWindows, suiteOptions, target250, timingTiers } from '../src/engine/benchmark.js';
import { GpuTimer } from '../src/engine/gpuTimer.js';
import { compareWater } from '../scripts/compare-water.mjs';

test('half-second diagnostics preserve positions, partial tails and missing GPU observations', () => {
  const timed = (ms, passes) => ({ gpu: { ms, passes } });
  const data = [timed(4, { opaque: 1.5, transparent: .7 }), timed(4.2, { opaque: 1 }), {}, {}, timed(2.4, {})];
  const windows = gpuWindows(data, .25);
  assert.deepEqual(windows.map(w => [w.firstFrame, w.frames, w.missing, w.over4Ms, w.gpuMaxMs]),
    [[0, 2, 0, 1, 4.2], [2, 2, 2, null, null], [4, 1, 0, 0, 2.4]]);
  assert.deepEqual(windows[0].meanPassMs, { opaque: 1.25, transparent: .35 });
  assert.equal(windows[1].gpuP50Ms, null);
  assert.deepEqual(windows.map(w => w.over5Ms), [0, null, 0]);
  assert.equal(gpuWindows([timed(5, {}), timed(5.001, {})])[0].over5Ms, 1);
  assert.throws(() => gpuWindows(data, 0), RangeError);
});

function harness(submitWater) {
  const frames = [], selections = [], events = [];
  const timer = new GpuTimer({ queue: { async onSubmittedWorkDone() {} } });
  const metadata = {
    view: 'Surf rock', width: 1920, height: 1080, msaa: 4, reflectionScale: .5,
    gpu: 'test adapter', driver: null, waterSha: 'water', engineSha: 'engine',
  };
  let refresh = 0;
  const bench = createBenchmark({
    timer,
    views: ['Surf rock', 'Flotsam'],
    selectView(name, { reset }) {
      metadata.view = name;
      selections.push([name, reset]);
    },
    renderFrame(dt) {
      timer.beginFrame();
      timer.begin('draw');
      frames.push(dt);
      timer.endFrame();
      return submitWater?.();
    },
    describe: () => ({ ...metadata }),
    enginePassSnapshot: () => ({ opaque: 0.94, transparent: 1.86 }),
    readback: () => ({ missed: frames.length, age: 2 }),
    sunChange() { events.push('change'); return () => events.push('restore'); },
    nextFrame: async () => (refresh += 16),
  });
  return { bench, frames, selections, events, timer, metadata };
}

test('tier gates include completed throughput, tail latency and complete timestamps', () => {
  function tiers(fps, p50, p99, missingGpuFrames = 0) {
    return Object.values(timingTiers({ fps, gpuMs: { p50, p99 }, missingGpuFrames }));
  }
  assert.deepEqual(tiers(300, 3.33, 5), ['pass', 'pass', 'pass']);
  assert.deepEqual(tiers(299, 3.33, 5), ['pass', 'pass', 'fail']);
  assert.deepEqual(tiers(300, 4.01, 5), ['pass', 'fail', 'fail']);
  assert.deepEqual(tiers(300, 3.33, 5.01), ['fail', 'fail', 'fail']);
  assert.deepEqual(tiers(250, 3.33, 4, 1), ['unknown', 'unknown', 'fail']);
  assert.equal(timingTiers({ fps: 300, gpuMs: { p99: 4, p50: 3 }, readback: { mapFailures: 1 } })[200], 'unknown');
});

test('250 target requires a four millisecond p99 and complete sampling in every run', async () => {
  const run = { fps: 250, gpuMs: { count: 100, p50: 3.5, p99: 4, max: 6 }, frames: 100,
    missingGpuFrames: 0, gpuDroppedSamples: 0, readback: { missed: 0, mapFailures: 0 } };
  assert.equal(target250(run), 'pass');
  assert.equal(target250({ ...run, fps: 249.99 }), 'fail');
  assert.equal(target250({ ...run, gpuDroppedSamples: 1 }), 'unknown');
  assert.equal(target250({ ...run, frames: 101 }), 'unknown');
  assert.equal(target250({ ...run, readback: { missed: 1 } }), 'unknown');
  const slow = { ...run, gpuMs: { ...run.gpuMs, p99: 4.01 } };
  assert.equal(timingTiers(slow)[250], 'pass');
  assert.equal(target250(slow), 'fail');
  const { bench, timer } = harness();
  const runs = [run, slow, run];
  timer.measure = async () => ({ ...runs.shift(), gpuOver4Ms: 1, samples: [] });
  const report = await bench.suite({ views: ['Flotsam'], frames: 100, runs: 3, warmup: 0, displayFrames: 0 });
  const [row] = report.summary;
  assert.equal(row.target250, 'fail');
  assert.equal(row.worstGpuMaxMs, 6);
  assert.equal(row.gpuOver4Ms, 3);
  assert.equal(report.sampleBudgetMet, false);
});

test('the 200 FPS floor distinguishes clean sampling, throughput, p99 and isolated spikes', async () => {
  const run = { fps: 200, gpuMs: { count: 2000, p99: 5, max: 5.3 }, frames: 2000,
    gpuOver4Ms: 20, gpuOver5Ms: 1, missingGpuFrames: 0, gpuDroppedSamples: 0,
    readback: { missed: 0, mapFailures: 0 }, samples: [] };
  assert.equal(floor200(run), 'pass');
  assert.equal(target250(run), 'fail');
  assert.equal(floor200({ ...run, fps: 199.999 }), 'fail');
  assert.equal(floor200({ ...run, gpuMs: { ...run.gpuMs, p99: 5.001 } }), 'fail');
  for (const changed of [{ gpuDroppedSamples: 1 }, { missingGpuFrames: 1 }, { frames: 1999 },
    { readError: 'lost' }, { readback: { missed: 1, mapFailures: 0 } }, { readback: { missed: 0, mapFailures: 1 } },
    { readback: null }, { timestampSource: 'gelatin', gpuDroppedSamples: undefined }]) {
    assert.equal(floor200({ ...run, ...changed }), 'unknown');
  }
  const { bench, timer } = harness();
  const runs = [run, run, run, run, { ...run, fps: 199.9, gpuMs: { ...run.gpuMs, max: 8.9 } }, run];
  timer.measure = async () => runs.shift();
  const report = await bench.suite({ frames: 2000, runs: 3, warmup: 300, displayFrames: 0 });
  assert.equal(report.sampleBudgetMet, true);
  assert.deepEqual(report.summary.map(r => [r.floor200, r.target250, r.worstGpuMaxMs, r.gpuOver5Ms, r.minFps]),
    [['pass', 'fail', 5.3, 3, 200], ['fail', 'fail', 8.9, 3, 199.9]]);
});

test('URL suite opts in, accepts selected paths and retains full acceptance defaults', () => {
  assert.equal(suiteOptions(new URLSearchParams('profile')), null);
  assert.deepEqual(suiteOptions(new URLSearchParams('suite=all')), {
    frames: 2000, runs: 3, warmup: 300, displayFrames: 120, continuous: false, download: false,
  });
  const opts = suiteOptions(new URLSearchParams('suite=Surf+rock,Flotsam&frames=6&warmup=2&displayFrames=0&continuous=1'));
  assert.deepEqual(opts.views, ['Surf rock', 'Flotsam']);
  assert.equal(opts.frames, 6);
  assert.equal(opts.continuous, true);
});

test('rolling benchmark separates readback lag, GPU timestamps and host intervals', async () => {
  const { bench, timer, frames } = harness();
  timer.beginFrame();
  timer.begin('idle');
  timer.endFrame();
  assert.equal(timer.cpu, undefined, 'normal path does not allocate profiling records');
  bench.noteBoot();
  const result = await bench.run(5);
  assert.equal(frames.length, 35);
  assert.ok(frames.every(dt => dt === .005));
  assert.equal(result.readback.missed, 5);
  assert.equal(result.readback.ageFrames.p99, 2);
  assert.equal(result.cpuPasses.draw.count, 5);
  assert.deepEqual(result.enginePassSnapshotMs, { opaque: 0.94, transparent: 1.86 });
  assert.equal(result.tiers[300] === 'pass', false);
  assert.equal(result.submitIntervalMs.count, 4);
  assert.equal(result.completionIntervalMs.count, 4);
  assert.equal(result.gpuMs, null);
  assert.equal(result.gpu, null);
  assert.equal(result.adapter, 'test adapter');
  assert.equal(result.unattributedGpuMs, null);
  assert.equal(result.engineSha, 'engine');
  assert.ok(result.bootMs > 0);
  assert.equal(timer.total, 0);
});

test('benchmark retains each asynchronous buoyancy map until the frame slot is free', async () => {
  let active = 0, peak = 0;
  const { bench } = harness(() => {
    peak = Math.max(peak, ++active);
    return new Promise(resolve => setImmediate(() => { active--; resolve(); }));
  });
  await bench.run(8);
  assert.equal(peak, 3);
  assert.equal(active, 0);
});

test('short display checks count late water failures without serialising the callbacks', async () => {
  let active = 0, peak = 0, display = false;
  const reads = { missed: 3, mapFailures: 2, age: 1 };
  const timer = new GpuTimer({ queue: { async onSubmittedWorkDone() {} } });
  let stamp = 0;
  const bench = createBenchmark({
    timer, views: ['Surf rock'], selectView() {}, describe: () => ({ view: 'Surf rock' }),
    readback: () => ({ ...reads }),
    nextFrame() { display = true; return stamp += 33; },
    renderFrame() {
      timer.beginFrame();
      timer.endFrame();
      if (!display) return;
      peak = Math.max(peak, ++active);
      return new Promise(resolve => setImmediate(() => {
        if (--active === 0) { reads.missed++; reads.mapFailures++; }
        resolve();
      }));
    },
  });
  const { results: [r] } = await bench.suite({ frames: 6, warmup: 1, runs: 1, displayFrames: 4 });
  assert.equal(peak, 4);
  assert.equal(active, 0);
  assert.deepEqual(r.displayReadback, { missed: 1, mapFailures: 1 });
  assert.equal(r.readback.missed, 0);
  assert.equal(r.displayLateFrames, 4);
});

test('reset suites prewarm and measure each view separately from rAF, sun changes and switches', async () => {
  const { bench, selections, events } = harness();
  const result = await bench.suite({ frames: 6, runs: 2, warmup: 2, displayFrames: 4 });
  assert.equal(selections.length, 6);
  assert.equal(result.firstUse.length, 2);
  assert.equal(result.switches.length, 4);
  assert.equal(result.summary.length, 2);
  assert.equal(result.summary[0].worstGpuMaxMs, null);
  assert.equal(result.summary[0].gpuOver4Ms, null);
  assert.equal(result.summary[0].gpuOver5Ms, null);
  assert.equal(result.summary[0].missingGpuFrames, 12);
  assert.equal(result.sampleBudgetMet, false);
  assert.deepEqual(events, ['change', 'restore']);
  for (const r of result.results) {
    assert.equal(r.samples.length, 6);
    assert.equal(r.reset, true);
    assert.equal(r.simulationStepSeconds, 1 / 120);
    assert.equal(r.displayIntervalMs.count, 4);
    assert.equal(r.displayLateFrames, 0);
    assert.equal(r.displayIntervalMs.p99, 16);
  }
});

test('ABBA tool compares corresponding repetitions and rejects mismatched quality', () => {
  const row = { view: 'Open ocean', run: 1, width: 1920, height: 1080, msaa: 4, frames: 48, mode: 'batch' };
  const reports = [2.3, 2.4, 2.6, 2.4].map(ms => ({ results: [
    { ...row, ms }, { ...row, view: 'Surf rock', ms: ms + 2 },
  ] }));
  const [ocean, surf] = compareWater(reports);
  assert.equal(ocean.withinThreePercent, false);
  assert.equal(surf.withinSurfBudget, true);
  assert.equal(ocean.candidateMs, 2.5);
  reports[0].valid = false;
  assert.throws(() => compareWater(reports), /failed validation/);
  reports[0].valid = true;
  reports[1].results[0].fftRadix = 4;
  assert.throws(() => compareWater(reports), /Inconsistent fftRadix/);
  reports[2].results[0].fftRadix = 4;
  reports[1].results[0].msaa = 1;
  assert.throws(() => compareWater(reports), /mismatched msaa/);
});

test('continuous mode advances each path across runs without a display pass or reset in between', async () => {
  const { bench, selections } = harness();
  const r = await bench.suite({ views: ['Flotsam'], frames: 5, runs: 3, warmup: 0, displayFrames: 2, continuous: true });
  assert.equal(selections.length, 2);
  assert.deepEqual(r.results.map(v => v.reset), [true, false, false]);
  assert.deepEqual(r.results.map(v => v.displaySamples.length), [0, 0, 2]);
});

test('per-view display samples catch a late callback even when rAF stamps and simulation stay regular', async t => {
  let time = 0, i = 0;
  t.mock.method(performance, 'now', () => time);
  const frames = [], metadata = { view: 'Beach walk' };
  const timer = {
    submitted: () => Promise.resolve(),
    measure: async () => ({ fps: 240, samples: [], frames: 2 }),
  };
  const bench = createBenchmark({
    timer, views: [metadata.view], describe: () => metadata, selectView() {},
    renderFrame(dt) { frames.push(dt); },
    async nextFrame() {
      const stamp = i++ * 16;
      time = stamp + (stamp === 32 ? 10 : 0);
      return stamp;
    },
  });
  const options = { frames: 2, runs: 1, displayFrames: 3 };
  const [r] = (await bench.suite(options)).results;
  assert.deepEqual(r.displaySamples, [16, 16, 16]);
  assert.deepEqual(r.arrivalSamples, [16, 26, 6]);
  assert.equal(r.displayLateFrames, 0);
  assert.equal(r.lateArrivals, 1);
  assert.equal(r.arrivalMs.max, 26);
  assert.equal(r.fps, 240);
  assert.deepEqual(frames.slice(-3), [1 / 60, .016, .016]);
  i = 0;
  const [compact] = (await bench.suite({ ...options, samples: false })).results;
  assert.equal(compact.arrivalMs.count, 3);
  assert.equal(compact.lateArrivals, 1);
  assert.ok(!('arrivalSamples' in compact || 'displaySamples' in compact));
});

test('invalid, overlapping and resized measurements abort cleanly and allow the next batch', async () => {
  const { bench, frames, metadata, timer } = harness();
  await assert.rejects(bench.suite({ views: ['unknown'] }), RangeError);
  await assert.rejects(bench.suite({ frames: -1 }), RangeError);
  await assert.rejects(bench.suite({ runs: 0 }), RangeError);
  const first = bench.run(3);
  const second = bench.run(3);
  metadata.width = 1600;
  await assert.rejects(second, /already running/);
  await assert.rejects(first, /quality changed/);
  assert.equal(timer.busy, false);
  const before = frames.length;
  const batch = await bench.batch();
  assert.equal(frames.length - before, 68);
  assert.match(batch.limitation, /readbacks/);
  assert.equal(batch.gpuMs, undefined);
});
