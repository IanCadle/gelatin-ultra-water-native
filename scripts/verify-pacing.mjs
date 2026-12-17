// Offline only. node scripts/verify-pacing.mjs <benchmark.json> [--full] [--inspect] [--tour]
// A short diagnostic can pass only for the playback it actually covered.
// GPU budget overruns belong to the throughput report, not the rAF gate.
import { readFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { assessPacing } from './check-pacing.mjs';
import { validationErrors } from './verify-water.mjs';

// Independent acceptance list. A truncated report can agree with its own
// summary and configuration while omitting a problematic view.
export const presets = ['Beach walk', 'Breakers', 'Lagoon', 'Underwater', 'River', 'Waterfall', 'Headwaters',
  'Aerial', 'Jet ski chase', 'Surf run', 'Pier dive', 'Flotsam', 'Surf rock', 'Open ocean', 'Golden hour'];
export const inspection = ['Gorge overlook', 'East wall', 'Pool edge', 'Above lip', 'Falls crest', 'Falls flank',
  'Over the falls', 'Falls sweep', 'Falls reference', 'Falls bank', 'Ravine', 'River bank', 'Dry strand',
  'Shoreline', 'Boulder wash', 'Wave impact', 'Palm roots', 'Diving stones', 'Coral shelf', 'Reef flank', 'Pier landing'];

// Archived reviews used a different preset order and a shorter route.
// Never infer which route to accept from the number of cuts that survived.
const archivePresets = ['Jet ski chase', 'Beach walk', 'Pier dive', 'Surf run', 'Golden hour', 'Breakers',
  'Lagoon', 'Surf rock', 'Open ocean', 'Aerial', 'Flotsam', 'Underwater', 'Waterfall', 'River', 'Headwaters'];
const archiveTour = ['Jet ski chase', 'Beach walk', 'Pier dive', 'Underwater', 'Waterfall', 'Headwaters',
  'River', 'Surf run', 'Aerial', 'Golden hour', 'Jet ski chase'];
const archived = report => report.pacingCheck?.tourScenes === undefined &&
  archivePresets.every((name, i) => report.config?.views?.[i] === name);
export const expectedTour = report => archived(report) ? archiveTour : [...presets, presets[0]];

export function verifyPacing(report, required = {}) {
  const { config: c = {}, results = [], pacingCheck: diagnostic, sampleBudgetMet: full } = report;
  const failures = new Set(), fail = message => failures.add(message);
  const publicViews = archived(report) ? archivePresets : presets;
  const views = required.inspect || c.views?.length > presets.length ? [...publicViews, ...inspection] : publicViews;
  const sameOrder = names => Array.isArray(names) && names.length === views.length && views.every((v, i) => names[i] === v);
  if (report.valid !== true || report.native1080pSettings !== true || report.displaySource !== 'requestAnimationFrame' ||
      report.failures?.length !== 0 || !Array.isArray(report.logs) || validationErrors(report.logs).length ||
      !/^[a-f0-9]{64}$/.test(report.digest)) fail('Invalid review or WebGPU errors');
  if (!sameOrder(c.views) || !sameOrder(report.summary?.map(s => s.view))) fail('Incomplete or misordered view list');
  if (![c.frames, c.warmup, c.runs, c.displayFrames].every(Number.isSafeInteger) ||
      !(c.frames >= 180 && c.warmup >= 30 && c.runs >= 1 && c.displayFrames >= 0) ||
      results.length !== views.length * c.runs) fail('Incomplete measurement budget');
  if (full !== true && (!diagnostic || required.full)) fail('Full suite required');
  if (full && !(c.frames >= 2000 && c.warmup >= 300 && c.runs >= 3 && c.displayFrames >= 120)) {
    fail('Incomplete full suite');
  }

  let shortIntervals = 0, shortArrivals = 0, playbackIntervals = 0;
  function cadence(label, sample, count) {
    const d = sample?.displayIntervalMs, a = sample?.arrivalMs;
    const limit = 1.5 * Math.min(1000 / 60, d?.p50);
    // Intervals are nonnegative. At least half of them meet the median.
    const complete = s => s?.count === count && [s.p50, s.mean, s.max].every(Number.isFinite) &&
      s.p50 > 0 && s.mean * 2 >= s.p50 && s.mean <= s.max + 1e-6 && s.max >= s.p50 && s.max <= limit;
    if (!complete(d) || sample?.displayLateFrames !== 0) fail(label + ' late or missing timestamps');
    // Archive builds without callback timing cannot certify zero hitches.
    if (!a || sample?.lateArrivals == null) fail('Callback timing unavailable');
    else if (!complete(a) || sample.lateArrivals !== 0) {
      fail(label + ' late or missing arrivals');
    }
  }
  const keys = new Set();
  // Earlier builds did not record separate short-run readback counters.
  const hasDisplayReads = results.some(r => Object.hasOwn(r, 'displayReadback'));
  for (const r of results) {
    const key = r.view + ' #' + r.run;
    if (!views.includes(r.view) || !Number.isSafeInteger(r.run) || r.run < 1 || r.run > c.runs ||
        keys.has(key)) fail('Missing or duplicate runs');
    keys.add(key);
    if (r.width !== 1920 || r.height !== 1080 || r.msaa !== 4 || r.resolution !== 1 || r.reflections !== true ||
        r.reflectionScale !== .5) fail(key + ' changed quality');
    if (r.frames !== c.frames || r.warmup !== c.warmup || r.cpuMs?.count !== c.frames ||
        r.gpuMs?.count !== c.frames || r.missingGpuFrames !== 0 || r.gpuDroppedSamples !== 0 || r.readError ||
        r.readback?.missed !== 0 || r.readback?.mapFailures !== 0) fail(key + ' incomplete samples');
    const expected = c.displayFrames && (!c.continuous || r.run === c.runs);
    if (expected) {
      cadence(key, r, c.displayFrames);
      if (hasDisplayReads && (r.displayReadback?.missed !== 0 || r.displayReadback?.mapFailures !== 0)) {
        fail(key + ' missing display readbacks');
      }
      shortIntervals += r.displayIntervalMs?.count ?? 0;
      shortArrivals += r.arrivalMs?.count ?? 0;
    } else if (r.displayIntervalMs || r.displayLateFrames || r.lateArrivals) fail(key + ' unexpected timing data');
  }
  function replay(name, sample, seconds, expectedViews) {
    const d = sample?.displayIntervalMs;
    if (!sample || !(sample.seconds >= seconds) || !Number.isSafeInteger(d?.count) || d.count < 2 ||
        !(Math.abs(d.mean * d.count - 1000 * sample.seconds) < .01) || sample.cpuMs?.count !== d.count) {
      fail(name + ' incomplete time coverage');
      return;
    }
    playbackIntervals += d.count;
    cadence(name, sample, d.count);
    if (sample.missed !== 0 || sample.mapFailures !== 0 ||
        (expectedViews && sample.diagnostics?.gpuDroppedSamples !== 0)) fail(name + ' missing samples');
    if (diagnostic) {
      const check = assessPacing(sample, seconds, { expectedViews, control: !expectedViews });
      if (!check.pass || sample.check?.pass !== true || !Array.isArray(sample.gaps) || sample.gaps.length !== 0 ||
          (diagnostic.heartbeat && !sample.heartbeat?.complete)) {
        fail(name + ' failed diagnostics' + (check.pass ? '' : ' (' + check.failures.join(', ') + ')'));
      }
    }
  }
  replay('Beach walk', report.beachPlayback, 76, ['Beach walk']);
  if (diagnostic) {
    if (diagnostic.pass !== true || diagnostic.targetHz !== 60) fail('Failed pacing check');
    replay('Idle', report.idleControl, 76);
    if (diagnostic.tour || report.tourPlayback) {
      const route = expectedTour(report);
      if (diagnostic.tourScenes !== undefined && diagnostic.tourScenes !== route.length - 1) fail('Wrong tour length');
      replay('Tour', report.tourPlayback, 110, route);
    }
  } else if (report.idleControl || report.tourPlayback || report.beachPlayback?.check) fail('Incomplete diagnostics');
  if (required.tour && !diagnostic?.tour) fail('Tour required');
  return { pass: !failures.size, failures: [...failures], digest: report.digest, full, diagnostic: !!diagnostic,
    tour: !!diagnostic?.tour, views: c.views?.length, shortIntervals, shortArrivals, playbackIntervals,
    shortReadbacksChecked: hasDisplayReads && shortIntervals > 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const { positionals, values } = parseArgs({ allowPositionals: true, options: {
    full: { type: 'boolean' }, inspect: { type: 'boolean' }, tour: { type: 'boolean' },
  } });
  if (positionals.length !== 1) throw new Error('Expected a benchmark.json path');
  const check = verifyPacing(JSON.parse(await readFile(positionals[0], 'utf8')), values);
  console.log(JSON.stringify(check, null, 2));
  if (!check.pass) process.exitCode = 1;
}
