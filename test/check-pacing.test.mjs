import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assessPacing, checkPacing, pacingGaps } from '../scripts/check-pacing.mjs';

const good = {
  seconds: 76, hidden: false, missed: 0, mapFailures: 0, displayLateFrames: 0, lateArrivals: 0,
  displayIntervalMs: { count: 4750, p50: 16, max: 16 }, arrivalMs: { count: 4750, max: 17 },
  cpuMs: { count: 4750 }, diagnostics: { gpuMs: { count: 4750 }, gpuDroppedSamples: 0, missingGpuFrames: 0,
    transitions: [{ view: 'Beach walk', frame: 0 }] },
  cuts: [{ view: 'Beach walk', frame: 0, seconds: 0, sceneSeconds: 0 }], waterFrames: 4750, expectedWaterFrames: 4750,
  sceneSeconds: 76, warmup: { missed: 0, mapFailures: 0, waterFrames: 1 },
};

test('pacing gate checks both raw clocks, sample integrity, visibility and view coverage', () => {
  const assess = changes => assessPacing({ ...good, ...changes }, 76, { expectedViews: ['Beach walk'] });
  assert.equal(assess({}).pass, true);
  for (const changes of [
    { displayLateFrames: 1 }, { lateArrivals: 1 }, { missed: 1 }, { mapFailures: 1 }, { hidden: true },
    { seconds: 75.99 }, { diagnostics: null }, { diagnostics: { ...good.diagnostics, gpuDroppedSamples: 1 } },
    { diagnostics: { ...good.diagnostics, missingGpuFrames: 1 } }, { cuts: [{ view: 'Pier dive' }] },
    { waterFrames: 4749 }, { sceneSeconds: 75 }, { warmup: { ...good.warmup, missed: 1 } },
    { displayIntervalMs: { count: 4750, p50: 33, max: 33 } }, { arrivalMs: { count: 4750, max: 24.01 } },
    { heartbeat: { complete: false } }, { arrivalMs: { count: 4749, max: 16 } },
  ]) assert.equal(assess(changes).pass, false, JSON.stringify(changes));
  assert.equal(assessPacing(good, 76, { control: true }).pass, false);
  const idle = { ...good, diagnostics: null, waterFrames: 0, expectedWaterFrames: 0, cuts: [] };
  assert.equal(assessPacing(idle, 76, { control: true }).pass, true);
  assert.equal(assessPacing({ ...idle, cuts: good.cuts }, 76, { control: true }).pass, false);
  assert.equal(assessPacing({ ...idle, expectedWaterFrames: 1 }, 76, { control: true }).pass, false);
});

test('water query coverage follows incoming cut frames, including the final coastal frame', () => {
  const expectedViews = ['Pier dive', 'Waterfall', 'Headwaters', 'River', 'Surf run'];
  const cuts = [0, 150, 200, 250, 4749].map((frame, i) => ({
    view: expectedViews[i], frame, seconds: frame ? (frame + 1) * .016 : 0, sceneSeconds: 0,
  }));
  const diagnostics = { ...good.diagnostics, transitions: cuts.map(({ view, frame }) => ({ view, frame })) };
  const assess = n => assessPacing({ ...good, diagnostics, cuts, sceneSeconds: 0,
    waterFrames: n, expectedWaterFrames: n }, 76, { expectedViews });
  assert.equal(assess(151).pass, true);
  for (const n of [1, 150, 152, 4750]) assert.deepEqual(assess(n).failures, ['Water queries do not match route']);
  const beach = assessPacing({ ...good, expectedWaterFrames: 1, waterFrames: 1 }, 76, { expectedViews: ['Beach walk'] });
  assert.equal(beach.pass, false);
});

test('independent timer clocks separate main, worker, and delayed timestamp recovery', () => {
  const timeline = { startStamp: 98, startArrival: 100, intervals: [16, 16, 120], arrivals: [16, 116, 4] };
  const main = [108, 116, 232], worker = Array.from({ length: 17 }, (_, i) => 100 + i * 8);
  const origin = Date.parse('2026-12-17T19:18:51.188Z');
  const { gaps, heartbeat } = pacingGaps(timeline, 24, { main, worker, origin });
  assert.equal(heartbeat.complete, true);
  assert.equal(heartbeat.phase.fromUtc, '2026-12-17T19:18:51.288Z');
  assert.equal(heartbeat.phase.untilEpochMs, origin + 236);
  assert.equal(gaps.length, 2);
  assert.equal(gaps[0].arrivalMs, 116);
  assert.equal(gaps[0].main.maxSilenceMs, 116);
  assert.equal(gaps[0].worker.maxSilenceMs, 8);
  assert.equal(gaps[0].arrivalWindow.fromEpochMs, origin + 116);
  assert.equal(gaps[0].arrivalWindow.untilEpochMs, origin + 232);
  assert.equal(gaps[0].timestampWindow.untilEpochMs, origin + 130);
  assert.deepEqual(gaps[0].arrivalWindow, gaps[0].main.longestSilence);
  assert.equal(gaps[1].displayIntervalMs, 120);
  assert.equal(gaps[1].arrivalMs, 4);
  assert.equal(pacingGaps(timeline, 24, { main, worker: [], origin }).heartbeat.complete, false);
  assert.equal(pacingGaps(timeline, 24).gaps[0].arrivalWindow, undefined);
});

test('live paths run before the control, retire final GPU work, and include cuts and late arrivals', async t => {
  let stamp = 0, now = 0, elapsed = 0, view, touring = false, draws = 0, submissions = 0;
  const query = { missed: 0, mapFailures: 0, frame: 0, age: 1, ring: { slotCount: 6, pending: 0 } };
  const queued = [];
  let outstanding;
  const timer = { frameId: 0, engine: true, submitted() {
    submissions++;
    if (outstanding) { queued.push(outstanding); outstanding = null; }
    return Promise.resolve();
  } };
  const viewer = { getTimings: () => ({ gpuDroppedSamples: 0, samples: queued.splice(0) }) };
  function renderFrame() {
    draws++;
    query.frame++;
    if (outstanding) queued.push(outstanding);
    outstanding = { frameId: ++timer.frameId, gpuFrameSpanMs: 4 };
    return Promise.resolve();
  }
  t.mock.method(performance, 'now', () => now);
  globalThis.document = Object.assign(new EventTarget(), { hidden: false });
  globalThis.requestAnimationFrame = callback => {
    stamp += 16;
    // Same display interval, callback alone arrives late during the idle control.
    now = stamp + (stamp === 80064 ? 10 : 0);
    callback(stamp);
  };
  t.after(() => { delete globalThis.document; delete globalThis.requestAnimationFrame; });
  const report = { native1080pSettings: true };
  const tour = [['Pier dive', 1], ['Surf run', 1]];
  await checkPacing(report, {
    query, timer, viewer, renderFrame, tour, heartbeat: false, isInland: () => false,
    selectView(name) { view = name; },
    startTour() { touring = true; view = tour[0][0]; },
    reset() { elapsed = 0; },
    currentView: () => view, sceneTime: () => elapsed,
    tick() {
      elapsed += .016;
      if (touring && elapsed >= 1) {
        elapsed = 0;
        view = view === 'Pier dive' ? 'Surf run' : 'Pier dive';
      }
      now += .9;
      return renderFrame();
    },
  });
  assert.equal(report.beachPlayback.check.pass, true);
  assert.equal(report.beachPlayback.diagnostics.gpuMs.count, 4750);
  assert.equal(report.tourPlayback.check.pass, true);
  assert.equal(report.pacingCheck.tourScenes, tour.length);
  assert.deepEqual(report.tourPlayback.cuts.map(c => c.view), ['Pier dive', 'Surf run', 'Pier dive']);
  const cut = report.tourPlayback.diagnostics.transitions[1];
  assert.equal(cut.frame, report.tourPlayback.cuts[1].frame);
  assert.equal(cut.current.gpuSpanMs, 4);
  assert.ok(Math.abs(cut.current.cpuMs - .9) < 1e-6);
  assert.equal(cut.next.engineFrameId - cut.previous.engineFrameId, 2);
  assert.equal(report.idleControl.displayLateFrames, 0);
  assert.equal(report.idleControl.lateArrivals, 1);
  assert.equal(report.idleControl.gaps[0].arrivalMs, 26);
  assert.equal(report.pacingCheck.pass, false);
  assert.equal(submissions, 4);
  assert.equal(draws, 2 + 4750 + 188);
});
