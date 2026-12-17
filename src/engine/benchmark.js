import { summarize } from './gpuTimer.js';

const defaults = { frames: 2000, warmup: 300, runs: 3, displayFrames: 120, continuous: false };
const fixed = ['view', 'width', 'height', 'msaa', 'reflectionScale', 'reflections', 'resolution'];
const rates = [200, 250, 300];
const now = () => performance.now();

function integer(name, value, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer in [${min}, ${max}]`);
  }
}

// Automatic suites run only when explicitly requested, including on mobile.
export function suiteOptions(args) {
  if (!args.has('suite')) return null;
  const options = { ...defaults };
  const names = args.get('suite').trim();
  if (names && names !== 'all') options.views = names.split(',').map(v => v.trim());
  for (const key of ['frames', 'warmup', 'runs', 'displayFrames']) {
    if (args.has(key)) options[key] = Number(args.get(key));
  }
  options.continuous = args.get('continuous') === '1';
  options.download = args.get('download') === '1';
  return options;
}

export function downloadReport(report) {
  const blob = new Blob([JSON.stringify(report)], { type: 'application/json' });
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = `gelatin-water-${Date.now()}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

// Every tier requires its completed rate and the 200 FPS tail-latency gate.
// For higher tiers check the median as well. Partial timestamps cannot pass.
export function timingTiers({ fps, gpuMs, missingGpuFrames, gpuDroppedSamples, readError, readback }) {
  return Object.fromEntries(rates.map(rate => {
    let result;
    if (fps < rate) result = 'fail';
    else if (!Number.isFinite(fps) || !Number.isFinite(gpuMs?.p99) || !Number.isFinite(gpuMs?.p50) ||
        missingGpuFrames || gpuDroppedSamples || readError || readback?.mapFailures) result = 'unknown';
    else if (gpuMs.p99 > 5 || (rate === 250 && gpuMs.p50 > 4) || (rate === 300 && gpuMs.p50 > 3.33)) result = 'fail';
    else result = 'pass';
    return [rate, result];
  }));
}

// Keep historical tiers comparable. Both current thresholds require a
// clean run. Count individual long frames separately from the p99 test.
function assessRun({ fps, frames, gpuMs, missingGpuFrames, gpuDroppedSamples, readError, readback, timestampSource }, rate) {
  if (!Number.isFinite(fps) || !Number.isSafeInteger(frames) || frames <= 0 ||
      !Number.isFinite(gpuMs?.p99) || gpuMs.count !== frames || missingGpuFrames !== 0 ||
      gpuDroppedSamples || (timestampSource === 'gelatin' && gpuDroppedSamples !== 0) ||
      readError || readback?.mapFailures !== 0 || readback?.missed !== 0) return 'unknown';
  return fps < rate || gpuMs.p99 > 1000 / rate ? 'fail' : 'pass';
}

export const floor200 = run => assessRun(run, 200);
export const target250 = run => assessRun(run, 250);

function combine(states) {
  return states.includes('fail') ? 'fail' : states.includes('unknown') ? 'unknown' : 'pass';
}

// Keep enough detail to find a slow turn or dive even when --samples is
// off. Do the work after the last completion so it never enters throughput.
export function gpuWindows(samples, stepSeconds = 1 / 120) {
  if (!Number.isFinite(stepSeconds) || stepSeconds <= 0) throw new RangeError('Invalid time step');
  const windows = [];
  const stride = Math.max(1, Math.round(.5 / stepSeconds));
  for (let start = 0; start < samples.length; start += stride) {
    const section = samples.slice(start, start + stride);
    const valid = section.filter(s => Number.isFinite(s.gpu?.ms));
    const passes = {};
    for (const { gpu } of valid) {
      for (const [name, ms] of Object.entries(gpu.passes ?? {})) {
        passes[name] = (passes[name] ?? 0) + ms;
      }
    }
    for (const key in passes) passes[key] = +(passes[key] / valid.length).toFixed(4);
    const timings = summarize(valid.map(s => s.gpu.ms));
    windows.push({ firstFrame: start, frames: section.length, missing: section.length - valid.length,
      gpuP50Ms: timings?.p50 ?? null, gpuMaxMs: timings?.max ?? null,
      over4Ms: valid.length ? valid.filter(s => s.gpu.ms > 4).length : null,
      over5Ms: valid.length ? valid.filter(s => s.gpu.ms > 5).length : null,
      meanPassMs: passes });
  }
  return windows;
}

function summarizeView(view, results) {
  const selected = results.filter(result => result.view === view);
  const tiers = Object.fromEntries(rates.map(rate => [rate, combine(selected.map(s => s.tiers[rate]))]));
  const measured = selected.filter(s => s.gpuMs);
  const total = key => measured.length && measured.every(s => Number.isFinite(s[key]))
    ? measured.reduce((n, s) => n + s[key], 0) : null;
  return {
    view, runs: selected.length, tiers,
    floor200: combine(selected.map(s => s.floor200)), target250: combine(selected.map(s => s.target250)),
    minFps: Math.min(...selected.map(s => s.fps)),
    worstGpuP99Ms: selected.some(s => s.missingGpuFrames || !s.gpuMs) ? null : Math.max(...selected.map(s => s.gpuMs.p99)),
    worstGpuMaxMs: measured.length ? Math.max(...measured.map(s => s.gpuMs.max)) : null,
    gpuOver4Ms: total('gpuOver4Ms'), gpuOver5Ms: total('gpuOver5Ms'),
    missingGpuFrames: selected.reduce((n, s) => n + s.missingGpuFrames, 0),
    ...Object.fromEntries(fixed.slice(1).map(k => [k, selected[0][k]])),
  };
}

// rAF is a pacing proxy. Browsers do not expose actual panel scanout here.
// This is an independent run and never contributes to uncapped throughput.
async function displayPacing(count, render, fence, nextFrame, readback) {
  if (!count) return { displayIntervalMs: null, displaySamples: [] };
  const displaySamples = [], arrivalSamples = [], pending = [], reads = [];
  const before = readback?.();
  let previous = await nextFrame(), arrival = now();
  for (let i = 0; i < count; i++) {
    if (pending.length === 3) await pending.shift();
    const water = render(i ? Math.min(.1, displaySamples[i - 1] / 1000) : 1 / 60);
    if (water) {
      water.catch(() => {}); // observed below, after the last raw callback
      reads.push(water);
    }
    const done = fence();
    done.catch(() => {}); // awaited before reuse or at the end
    pending.push(done);
    // The timestamp may still be punctual when the main thread receives
    // the callback late. Arrival deltas never drive the simulation.
    const frame = await nextFrame(), enter = now();
    displaySamples.push(frame - previous);
    arrivalSamples.push(enter - arrival);
    previous = frame;
    arrival = enter;
  }
  // The submission fence can resolve before a water map. Retire both
  // before taking the final counters, without blocking the display loop.
  await Promise.all([...pending, ...reads]);
  const after = readback?.();
  const displayReadback = before && after ? {
    missed: after.missed - before.missed,
    mapFailures: (after.mapFailures ?? 0) - (before.mapFailures ?? 0),
  } : null;
  // Report callback gaps independently of uncapped GPU and CPU timings.
  // A missed refresh appears as roughly two periods, with small jitter.
  const displayIntervalMs = summarize(displaySamples);
  const limit = 1.5 * Math.min(1000 / 60, displayIntervalMs.p50);
  const displayLateFrames = displaySamples.filter(ms => ms > limit).length;
  const lateArrivals = arrivalSamples.filter(ms => ms > limit).length;
  return { displayIntervalMs, displayLateFrames, displaySamples, displayReadback,
    arrivalMs: summarize(arrivalSamples), lateArrivals, arrivalSamples };
}

export function createBenchmark({
  timer, renderFrame, views, selectView, describe, readback, sunChange, onProgress, enginePassSnapshot,
  nextFrame = () => new Promise(resolve => requestAnimationFrame(resolve)),
}) {
  const fence = () => timer.submitted();
  let active = false, boot = null;
  // Call immediately after the first submission. performance.now() uses the
  // navigation origin, including module fetches and CPU map generation.
  function noteBoot() {
    boot ??= fence().then(now, () => null);
  }

  async function exclusive(fn) {
    if (active || timer.busy) throw new Error('Benchmark already running');
    active = true;
    try { return await fn(); }
    finally { active = false; }
  }

  function snapshot() {
    const metadata = describe();
    // Historical results use `gpu` for mean GPU milliseconds.
    return { ...metadata, adapter: metadata.adapter ?? metadata.gpu ?? null };
  }

  function guardedRender(snapshot) {
    return dt => {
      const water = renderFrame(dt);
      const actual = describe();
      if (fixed.some(k => snapshot[k] !== actual[k])) throw new Error('View or quality changed during benchmark');
      return water;
    };
  }

  async function measure(frames, warmup, dt) {
    const metadata = snapshot();
    const render = guardedRender(metadata);
    const result = await timer.measure(() => render(dt), frames, warmup, readback);
    return {
      ...metadata, ...result, warmup, simulationStepSeconds: dt,
      // Retain the historical last reading. Only ID-matched frames or
      // dedicated water readbacks contribute to the percentiles.
      enginePassSnapshotMs: enginePassSnapshot?.() ?? null,
      bootMs: await boot, tiers: timingTiers(result), floor200: floor200(result), target250: target250(result),
      gpuWindows: gpuWindows(result.samples, dt),
      cpuOver5Ms: result.samples.filter(s => s.cpuMs > 5).length,
      submissionGapsOver5Ms: result.samples.filter(s => s.submitIntervalMs > 5).length,
      completionGapsOver5Ms: result.samples.filter(s => s.completionIntervalMs > 5).length,
    };
  }

  // Retain the older synchronous queue-fenced batch for comparisons to db057c7.
  // WaterQuery callbacks cannot advance during this burst.
  async function batch(frames) {
    integer('frames', frames, 1, 2000);
    const metadata = snapshot();
    const render = guardedRender(metadata);
    await fence();
    for (let i = 0; i < 20; i++) render(.005);
    await fence();
    const start = now();
    for (let i = 0; i < frames; i++) render(.005);
    await fence();
    const ms = (now() - start) / frames;
    return {
      ...metadata, frames, warmup: 20, ms, fps: 1000 / ms, simulationStepSeconds: .005,
      mode: 'batch', limitation: 'Synchronous burst blocks live buoyancy readbacks and provides no per-frame GPU percentiles.',
    };
  }

  async function suite(options) {
    const config = { ...defaults, views, ...options };
    const { frames, warmup, runs, displayFrames, continuous } = config;
    integer('frames', frames, 1, 100000);
    integer('warmup', warmup, 0, 100000);
    integer('runs', runs, 1, 100);
    integer('displayFrames', displayFrames, 0, 10000);
    if (!Array.isArray(config.views) || !config.views.length ||
        config.views.some(v => !views.includes(v)) || new Set(config.views).size !== config.views.length) {
      throw new RangeError(`Choose distinct views from ${views.join(', ')}`);
    }
    const dt = 1 / 120;
    const results = [], firstUse = [], switches = [];
    const initial = snapshot();
    const progress = (stage, view, run) => onProgress?.({ stage, view, run, runs });
    const enter = async (view, run) => {
      progress(run ? 'switch' : 'prewarm', view, run);
      const start = now();
      await selectView(view, { reset: true });
      const selected = now();
      renderFrame(dt);
      await fence();
      const end = now();
      const actual = describe();
      if (actual.view !== view) throw new Error(`Failed to select ${view}`);
      if (fixed.some(k => k !== 'view' && actual[k] !== initial[k])) throw new Error('Quality changed between views');
      return { view, run, selectionMs: selected - start, firstFrameMs: end - selected, totalMs: end - start };
    };
    // Separate first use, lighting changes and view switches from steady state.
    await fence();
    for (const view of config.views) firstUse.push(await enter(view, 0));
    let sunChangeMs = null;
    if (sunChange) {
      const start = now();
      const restore = await sunChange();
      try {
        renderFrame(dt);
        await fence();
        sunChangeMs = now() - start;
      } finally {
        if (restore) {
          await restore();
          renderFrame(dt);
        }
        await fence();
      }
    }
    for (const view of config.views) {
      for (let run = 1; run <= runs; run++) {
        const reset = run === 1 || !continuous;
        if (reset) switches.push(await enter(view, run));
        progress('uncapped', view, run);
        const result = await measure(frames, warmup, dt);
        // A display run changes simulation time. In continuous mode defer
        // pacing until the last repetition so measured paths are contiguous.
        const pace = displayFrames && (!continuous || run === runs);
        if (pace) progress('display', view, run);
        const display = await displayPacing(pace ? displayFrames : 0, guardedRender(result), fence, nextFrame, readback);
        if (options.samples === false) {
          delete result.samples;
          delete display.displaySamples;
          delete display.arrivalSamples;
        }
        results.push({ ...result, ...display, run, reset });
      }
    }
    const report = {
      config, createdAt: new Date().toISOString(), bootMs: await boot,
      sampleBudgetMet: runs >= 3 && warmup >= 300 && frames >= 2000,
      native1080pSettings: initial.width === 1920 && initial.height === 1080 && initial.msaa === 4 &&
        initial.reflections === true && initial.reflectionScale === .5 && initial.resolution === 1,
      displaySource: 'requestAnimationFrame', firstUse, sunChangeMs, switches, results,
      summary: config.views.map(view => summarizeView(view, results)),
    };
    if (options.download) downloadReport(report);
    return report;
  }

  return {
    noteBoot,
    run: (count = 300) => exclusive(() => measure(count, 30, .005)),
    batch: (count = 48) => exclusive(() => batch(count)),
    suite: (options = {}) => exclusive(() => suite(options)),
  };
}
