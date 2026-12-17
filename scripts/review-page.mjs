// A static companion to the live WebGPU tab. Copy only validated PNG names
// into the public preview directory. Logs and workspace paths stay private.
import { copyFile, mkdir, readFile, readdir, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { assertWaterVram, WATER_LIMIT_MIB } from '../src/engine/waterVram.js';
import { floor200 } from '../src/engine/benchmark.js';

// Only opt in to a specific local capture set. Never mix its timings into
// the current report or compare different camera positions and settings.
export async function matchedBaseline(root, id, current, { skipMoved = false } = {}) {
  if (!/^\d{13}-[0-9a-f]{10}$/.test(id)) throw new Error('Expected a review capture ID');
  const read = name => readFile(join(root, id, name + '.json'), 'utf8').then(JSON.parse);
  const status = await read('status');
  const capture = await read('captures');
  if (status.stage !== 'complete' || !status.images || status.digest !== capture.digest ||
      !status.digest.startsWith(id.slice(14)) || capture.shots.length !== status.images) {
    throw new Error('Expected a completed baseline capture');
  }
  const matched = new Set();
  for (const shot of current) {
    const prior = capture.shots.find(s => s.file === shot.file);
    // A new scene or capture time has no matching photo in an older build.
    // Existing pairs must still describe the same rendered frame.
    if (!prior) continue;
    if (['view', 'elapsed', 'width', 'height', 'quality', 'adapter'].some(key =>
      shot[key] == null || JSON.stringify(shot[key]) !== JSON.stringify(prior[key])) ||
      ![shot.eye, prior.eye].every(eye => Array.isArray(eye) && eye.length === 3 && eye.every(Number.isFinite))) {
      throw new Error('Mismatched comparison frame ' + shot.file);
    }
    // Only a change of camera position can be skipped. Validate both
    // vectors and every other comparison field before considering it.
    if (!shot.eye.every((x, i) => Math.abs(x - prior.eye[i]) < 1e-4)) {
      if (skipMoved === true) continue;
      throw new Error('Mismatched comparison frame ' + shot.file);
    }
    matched.add(shot.file);
  }
  return matched;
}

// Preserve the original [scene, fps, p99] tuples for summary-only reports.
// Older detailed runs have maxima and missed reads but no over-budget count.
// Never publish raw samples, error text or a zero for an unknown measurement.
export function reviewRows({ summary, results = [], config }) {
  return summary.map(s => {
    const row = [s.view, s.minFps, s.worstGpuP99Ms];
    const runs = results.filter(r => r.view === s.view);
    if (!runs.length && s.target250 == null && s.floor200 == null && s.worstGpuMaxMs == null &&
        s.gpuOver4Ms == null && s.gpuOver5Ms == null && s.missingGpuFrames == null) return row;
    const aggregate = (get, reduce) => {
      const values = runs.map(get);
      return values.length === config.runs && values.length && values.every(Number.isFinite)
        ? values.reduce(reduce) : null;
    };
    const add = (a, b) => a + b;
    const max = s.worstGpuMaxMs ?? aggregate(r => r.gpuMs?.max, (a, b) => Math.max(a, b));
    const over = s.gpuOver4Ms ?? aggregate(r => r.gpuOver4Ms, add);
    const over5 = s.gpuOver5Ms ?? aggregate(r => r.gpuOver5Ms, add);
    const missing = s.missingGpuFrames ?? aggregate(r => r.missingGpuFrames, add);
    // WaterQuery.missed already includes failed maps. Engine ring drops are
    // similarly included in missingGpuFrames rather than added a second time.
    const water = aggregate(r => r.readback?.missed, add);
    const incomplete = missing !== 0 || water !== 0 || !Number.isFinite(s.minFps) ||
      !Number.isFinite(s.worstGpuP99Ms) || !Number.isFinite(max) ||
      runs.some(r => r.readError || r.gpuDroppedSamples || r.readback?.mapFailures ||
        (config.frames != null && (r.frames !== config.frames || r.gpuMs?.count !== config.frames)));
    let state = 'incomplete';
    if (!incomplete && Number.isFinite(over) && s.target250 !== 'unknown') {
      if (s.minFps < 250 || s.worstGpuP99Ms > 4 || s.target250 === 'fail') state = 'below';
      else if (s.target250 === 'pass') state = over > 0 || max > 4 ? 'tail' : 'within';
    }
    // A detailed archive can establish the floor and the presence of
    // spikes from run timings even when the exact spike count was not saved.
    const checks = runs.map(floor200);
    let floor = 'incomplete';
    if (!incomplete && s.floor200 !== 'unknown' && !checks.includes('unknown')) {
      if (s.minFps < 200 || s.worstGpuP99Ms > 5 || s.floor200 === 'fail' || checks.includes('fail')) floor = 'below';
      else floor = over5 > 0 || max > 5 ? 'tail' : 'within';
    }
    return [...row, { max, over, over5, missing, water, state, floor }];
  });
}

// Keep no-draw controls separate from playback. A single missing clock in
// any measured run makes the corresponding aggregate unavailable.
export function playbackRows({ config, results = [], beachPlayback, tourPlayback, idleControl }) {
  const rows = [];
  function add(label, samples) {
    if (!samples.length) return;
    const sum = key => samples.reduce((n, s) => n + s[key], 0);
    const count = samples.reduce((n, s) => n + s.displayIntervalMs.count, 0);
    const timestamps = samples.every(s => Number.isSafeInteger(s.displayLateFrames));
    const arrivals = samples.every(s => s.arrivalMs?.count === s.displayIntervalMs.count &&
      Number.isSafeInteger(s.lateArrivals) && Number.isFinite(s.arrivalMs.max));
    rows.push([label, count, timestamps ? sum('displayLateFrames') : null,
      arrivals ? sum('lateArrivals') : null, arrivals ? Math.max(...samples.map(s => s.arrivalMs.max)) : null]);
  }
  if (config?.displayFrames) add('Short checks', results.filter(r => r.displayIntervalMs?.count));
  for (const [label, sample] of [['Beach walk', beachPlayback], ['Tour', tourPlayback], ['Idle', idleControl]]) {
    if (sample?.displayIntervalMs?.count) add(label, [sample]);
  }
  return rows;
}

export async function publishReview(root, preview, html, compareId, options) {
  const digest = createHash('sha256').update(html).digest('hex');
  const ids = (await readdir(root)).filter(id =>
    /^\d{13}-[0-9a-f]{10}$/.test(id) && id.endsWith(digest.slice(0, 10))).sort().reverse();
  let stills, report;
  for (const id of ids) {
    const json = name => readFile(join(root, id, name + '.json'), 'utf8').then(JSON.parse);
    const status = await json('status').catch(() => null);
    if (status?.stage !== 'complete' || status.digest !== digest) continue;
    if (!report || (status.full && !report.sampleBudgetMet)) {
      const run = await json('benchmark');
      if (run.valid && run.native1080pSettings && run.digest === digest) report = run;
    }
    if (!stills && status.images) {
      const capture = await json('captures');
      if (capture.digest === digest && capture.shots.length === status.images) {
        stills = { id, shots: capture.shots };
      }
    }
    if (stills && report?.sampleBudgetMet) break;
  }
  if (!stills || !report) return false;
  const matched = compareId ? await matchedBaseline(root, compareId, stills.shots, options) : new Set();
  const baseline = matched.size ? compareId.slice(14) : undefined;
  // A saved comparison must keep both sides even when the watcher publishes
  // another build, or when the same build is measured a second time.
  const pair = baseline ? { from: compareId, to: stills.id } : undefined;
  const dest = join(preview, 'stills');
  const current = pair ? join(dest, pair.to) : dest;
  await mkdir(current, { recursive: true });
  if (pair) await mkdir(join(dest, pair.from), { recursive: true });
  const shots = [];
  for (const { file, view, elapsed } of stills.shots) {
    if (!/^[a-z0-9-]+-\d{4}\.png$/.test(file)) throw new Error('Invalid review filename');
    await copyFile(join(root, stills.id, file), join(current, file));
    let comparable = matched.has(file);
    if (comparable) {
      try { await copyFile(join(root, compareId, file), join(dest, pair.from, file)); }
      catch (err) {
        if (err.code !== 'ENOENT') throw err;
        comparable = false;
      }
    }
    shots.push({ file, view, elapsed, comparable });
  }
  const rows = reviewRows(report);
  const data = { shots, rows, baseline, pair, build: digest.slice(0, 10), adapter: stills.shots[0].adapter,
    runs: report.config.runs, frames: report.config.frames, full: report.sampleBudgetMet };
  const p = report.beachPlayback;
  if (p?.displayIntervalMs?.count && Number.isFinite(p.arrivalMs?.max)) {
    data.playback = { seconds: p.seconds, count: p.displayIntervalMs.count, median: p.displayIntervalMs.p50,
      late: p.displayLateFrames, lateArrivals: p.lateArrivals, longest: p.arrivalMs.max, p99: p.arrivalMs.p99,
      missed: p.missed, cpuOver: p.cpuOver5Ms, rows: playbackRows(report) };
  }
  if (report.vram) {
    const v = report.vram;
    assertWaterVram(v, [...new Set(shots.map(shot => shot.view))]);
    data.memory = { live: v.liveMB, peak: v.peakMB, limit: WATER_LIMIT_MIB[v.profile],
      switches: v.checks.length, presets: v.presetChecks?.length ?? 0,
      largest: v.byLabel.slice(0, 8).map(b => [b.label, b.bytes / 1048576]) };
  }
  const page = await readFile(new URL('review-page.html', import.meta.url), 'utf8');
  const path = join(preview, 'Review.html');
  await writeFile(path + '.tmp', page.replace('/*DATA*/', () => JSON.stringify(data).replaceAll('<', '\\u003c')));
  await rename(path + '.tmp', path);
  return true;
}
