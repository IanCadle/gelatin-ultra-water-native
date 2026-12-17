import test from 'node:test';
import assert from 'node:assert/strict';
import { presets, inspection, verifyPacing } from '../scripts/verify-pacing.mjs';
import { releaseTour } from '../src/scene/showcaseTour.js';

const intervals = count => ({ count, p50: 16, mean: 16, max: 17 });
function playback(seconds, control = false) {
  const count = seconds * 1000 / 16;
  return {
    seconds, hidden: false, displayIntervalMs: intervals(count), displayLateFrames: 0, lateArrivals: 0,
    arrivalMs: intervals(count), cpuMs: { count }, missed: 0, mapFailures: 0,
    diagnostics: control ? undefined : { gpuDroppedSamples: 0, missingGpuFrames: 0, gpuMs: { count, max: 9 } },
  };
}
const archivePresets = ['Jet ski chase', 'Beach walk', 'Pier dive', 'Surf run', 'Golden hour', 'Breakers',
  'Lagoon', 'Surf rock', 'Open ocean', 'Aerial', 'Flotsam', 'Underwater', 'Waterfall', 'River', 'Headwaters'];
function fixture({ quick = false, diagnostic = false, inspect = false, archived = false } = {}) {
  const views = [...(archived ? archivePresets : presets), ...(inspect ? inspection : [])];
  const runs = quick ? 1 : 3, warmup = quick ? 30 : 300, frames = quick ? 180 : 2000;
  const report = {
    digest: 'a'.repeat(64), valid: true, failures: [], logs: [], native1080pSettings: true,
    displaySource: 'requestAnimationFrame', sampleBudgetMet: !quick, summary: views.map(view => ({ view })),
    config: { frames, runs, warmup, views, displayFrames: quick ? 0 : 120 },
    beachPlayback: playback(76),
    results: views.flatMap(view => Array.from({ length: runs }, (_, i) => ({
      view, frames, warmup, run: i + 1, width: 1920, height: 1080, msaa: 4, resolution: 1,
      reflections: true, reflectionScale: .5, cpuMs: { count: frames }, gpuMs: { count: frames, max: 9 },
      gpuOver5Ms: 2, completionGapsOver5Ms: 5, gpuDroppedSamples: 0, missingGpuFrames: 0,
      readback: { missed: 0, mapFailures: 0 },
      ...(!quick && { displayIntervalMs: intervals(120), displayLateFrames: 0, arrivalMs: intervals(120), lateArrivals: 0 }),
    }))),
  };
  if (diagnostic) {
    report.pacingCheck = { pass: true, targetHz: 60, heartbeat: false, tour: false };
    report.idleControl = { ...playback(76, true), waterFrames: 0, expectedWaterFrames: 0, cuts: [], check: { pass: true }, gaps: [] };
    report.beachPlayback.diagnostics.transitions = [{ view: 'Beach walk', frame: 0 }];
    Object.assign(report.beachPlayback, {
      warmup: { missed: 0, mapFailures: 0, waterFrames: 1 }, check: { pass: true }, gaps: [],
      expectedWaterFrames: 4750, waterFrames: 4750, sceneSeconds: 76,
      cuts: [{ view: 'Beach walk', frame: 0, seconds: 0, sceneSeconds: 0 }],
    });
  }
  return report;
}

test('full pacing checks accept isolated GPU budget overruns without calling them a browser hitch', () => {
  assert.equal(verifyPacing(fixture(), { full: true }).pass, true);
  assert.equal(verifyPacing(fixture(), { inspect: true }).pass, false);
  const check = verifyPacing(fixture({ inspect: true }), { inspect: true, full: true });
  assert.equal(check.pass, true);
  assert.equal(check.shortIntervals, 12960);
  assert.equal(check.shortArrivals, 12960);
  assert.equal(check.playbackIntervals, 4750);
  const archive = fixture();
  for (const r of archive.results) { delete r.arrivalMs; delete r.lateArrivals; }
  assert.deepEqual(verifyPacing(archive).failures, ['Callback timing unavailable']);
});

test('separate display readbacks must cover every short check when available', () => {
  const r = fixture();
  assert.equal(verifyPacing(r).shortReadbacksChecked, false);
  for (const run of r.results) run.displayReadback = { missed: 0, mapFailures: 0 };
  assert.equal(verifyPacing(r).shortReadbacksChecked, true);
  assert.equal(verifyPacing(r).pass, true);
  for (const field of ['missed', 'mapFailures']) {
    r.results[1].displayReadback[field]++;
    assert.equal(verifyPacing(r).pass, false);
    r.results[1].displayReadback[field]--;
  }
  delete r.results[1].displayReadback;
  assert.equal(verifyPacing(r).pass, false);
});

test('a passing summary cannot hide failed validation, a missing run or a single skipped interval', () => {
  for (const mutate of [
    r => { r.valid = false; }, r => { r.logs.push({ type: 'error', text: 'device lost' }); },
    r => { r.results[3].width = 1280; }, r => { r.results[3].readback.missed++; },
    r => { r.results.pop(); }, r => { r.results[1].run = 1; }, r => { r.config.views.pop(); },
    r => { r.results[5].gpuMs.count--; }, r => { r.results[0].gpuDroppedSamples++; },
    r => { r.results[2].displayIntervalMs.count--; }, r => { r.results[8].displayLateFrames++; },
    r => { r.results[8].arrivalMs.count--; }, r => { r.results[8].lateArrivals++; },
    r => { r.results[6].arrivalMs.max = 31; }, r => { r.results[6].arrivalMs.max = 1; },
    r => { r.results[6].arrivalMs.mean = .05; }, r => { delete r.results[6].arrivalMs.p50; },
    r => { r.results[5].displayIntervalMs.max = 24.01; }, r => { r.beachPlayback.lateArrivals = 1; },
    r => { r.beachPlayback.arrivalMs.max = 30; }, r => { r.beachPlayback.displayIntervalMs.mean = 10; },
    r => { r.beachPlayback.mapFailures++; }, r => { delete r.beachPlayback; },
  ]) {
    const r = fixture();
    mutate(r);
    assert.equal(verifyPacing(r).pass, false, String(mutate));
  }
});

test('only explicit diagnostics may omit short runs and their own raw clocks still control acceptance', () => {
  const r = fixture({ quick: true, diagnostic: true });
  assert.equal(verifyPacing(r).pass, true);
  assert.equal(verifyPacing(r, { full: true }).pass, false);
  assert.equal(verifyPacing(r, { tour: true }).pass, false);
  assert.equal(verifyPacing(fixture({ quick: true })).pass, false);
  for (const mutate of [
    s => { s.idleControl.lateArrivals = 1; }, s => { s.idleControl.gaps.push({ frame: 2 }); },
    s => { s.beachPlayback.diagnostics.missingGpuFrames++; }, s => { s.pacingCheck.tour = true; },
    s => { s.pacingCheck.heartbeat = true; }, s => { delete s.idleControl; },
  ]) {
    const s = structuredClone(r);
    mutate(s);
    assert.equal(verifyPacing(s).pass, false, String(mutate));
  }
});

function tourFixture({ archived = true, inspect = true } = {}) {
  const r = fixture({ diagnostic: true, archived, inspect });
  r.pacingCheck.tour = true;
  if (!archived) r.pacingCheck.tourScenes = 15;
  const names = archived ? ['Jet ski chase', 'Beach walk', 'Pier dive', 'Underwater', 'Waterfall', 'Headwaters',
    'River', 'Surf run', 'Aerial', 'Golden hour', 'Jet ski chase'] :
    [...releaseTour.map(([name]) => name), releaseTour[0][0]];
  // Fixed 16 ms callbacks. A cut resets scene time on the first frame at
  // or past the duration. The incoming shot owns that zero-based frame.
  let ticks = 0;
  const durations = archived ? [0, 15, 15, 18, 7, 9, 7, 9, 16, 6, 7] : [0, ...releaseTour.map(([, seconds]) => seconds)];
  const cuts = durations.map((duration, i) => {
    ticks += Math.ceil(duration / .016);
    return { view: names[i], frame: Math.max(0, ticks - 1), seconds: ticks * .016, sceneSeconds: 0 };
  });
  r.tourPlayback = {
    ...r.beachPlayback, ...playback(110), sceneSeconds: 110 - cuts.at(-1).seconds, cuts,
    expectedWaterFrames: archived ? 5311 : 5561, waterFrames: archived ? 5311 : 5561,
  };
  r.tourPlayback.diagnostics.transitions = cuts.map(({ view, frame }) => ({ view, frame }));
  return r;
}

test('an archived ten-scene tour requires all cuts and the final return to the first view', () => {
  const r = tourFixture();
  const required = { inspect: true, full: true, tour: true };
  assert.equal(verifyPacing(r, required).pass, true);
  r.tourPlayback.cuts.pop();
  assert.equal(verifyPacing(r, required).pass, false);
});

test('release playback and inspection both require the fifteen public views in order and the wrap', () => {
  assert.deepEqual(releaseTour.map(([name]) => name), presets);
  assert.equal(releaseTour.reduce((sum, [, seconds]) => sum + seconds, 0), 109);
  assert.ok(releaseTour.every(([, seconds]) => seconds >= 6), 'allow enough draws for all sky bands');
  for (const inspect of [false, true]) {
    const r = tourFixture({ archived: false, inspect });
    const required = { inspect, full: true, tour: true };
    const check = verifyPacing(r, required);
    assert.equal(check.pass, true, String(check.failures));
    assert.equal(check.views, inspect ? 36 : 15);
    for (const mutate of [
      s => { s.tourPlayback = tourFixture().tourPlayback; },
      s => { s.tourPlayback.cuts.pop(); s.tourPlayback.diagnostics.transitions.pop(); },
      s => { s.tourPlayback.cuts[4].view = s.tourPlayback.diagnostics.transitions[4].view = 'Waterfall'; },
      s => { s.config.views.reverse(); s.summary.reverse(); },
      s => { s.pacingCheck.tourScenes = 10; },
    ]) {
      const changed = structuredClone(r);
      mutate(changed);
      assert.equal(verifyPacing(changed, required).pass, false, String(mutate));
    }
  }
});

test('a passing summary cannot certify a malformed route or two agreeing but incomplete water counters', () => {
  const r = tourFixture();
  for (const mutate of [
    t => { t.cuts = null; }, t => { t.cuts[1] = null; }, t => { t.cuts[0].seconds = .01; },
    t => { t.cuts[0].frame = t.diagnostics.transitions[0].frame = 1; },
    t => { t.cuts[3].frame = t.diagnostics.transitions[3].frame = t.cuts[2].frame; },
    t => { t.cuts[3].frame = t.diagnostics.transitions[3].frame = 2000.5; },
    t => { t.cuts.at(-1).frame = t.diagnostics.transitions.at(-1).frame = t.displayIntervalMs.count; },
    t => { t.cuts[3].seconds = t.cuts[2].seconds; }, t => { delete t.cuts[5].seconds; },
    t => { t.cuts[2].seconds = 15.1; },
    t => { t.cuts.at(-1).frame = t.diagnostics.transitions.at(-1).frame = t.displayIntervalMs.count - 1; },
    t => { t.cuts.at(-1).seconds = 111; }, t => { t.cuts[1].sceneSeconds = .01; },
    t => { t.diagnostics.transitions[3].frame++; }, t => { t.diagnostics.transitions.pop(); },
    t => { t.sceneSeconds = 0; }, t => { t.waterFrames = t.expectedWaterFrames = 1; },
  ]) {
    const report = structuredClone(r);
    mutate(report.tourPlayback);
    assert.equal(verifyPacing(report, { full: true, inspect: true, tour: true }).pass, false, String(mutate));
  }
});
