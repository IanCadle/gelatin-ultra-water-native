// Optional standalone review only. --pacing adds the full Beach walk and
// an equal idle control. --pacing-tour includes all live cuts and the wrap.
// --heartbeat is a separate diagnostic run with timer probes on two threads.
import { replayTrack } from '../src/engine/playback.js';
import { retireFrame } from '../src/engine/gpuTimer.js';
import { BEACH_WALK_SECONDS } from '../src/scene/routes.js';

// Compare raw rAF intervals and arrival times independently. Do not let a
// sustained slowdown lower the bar below the review browser's 60 Hz target.
const maxPeriodMs = 1000 / 60;
const threshold = median => 1.5 * Math.min(maxPeriodMs, median);

// The cut frame belongs to the incoming view. Reconstruct the number of
// ocean draws independently of both live counters, including the tour wrap.
const inlandViews = new Set(['Waterfall', 'Headwaters', 'River']);
function routeWaterFrames({ cuts, seconds, displayIntervalMs, diagnostics }, expectedViews) {
  const count = displayIntervalMs?.count, transitions = diagnostics?.transitions;
  if (!Number.isSafeInteger(count) || !Array.isArray(cuts) || !cuts.length || cuts.length !== expectedViews.length ||
      !Array.isArray(transitions) || transitions.length !== cuts.length ||
      cuts[0]?.frame !== 0 || cuts[0]?.seconds !== 0) return null;
  let water = 0;
  for (let i = 0; i < cuts.length; i++) {
    const cut = cuts[i], previous = cuts[i - 1], transition = transitions[i];
    if (!cut || cut.view !== expectedViews[i] || cut.sceneSeconds !== 0 ||
        !Number.isSafeInteger(cut.frame) || cut.frame >= count ||
        !Number.isFinite(cut.seconds) || cut.seconds > seconds ||
        (previous && (cut.frame <= previous.frame || cut.seconds <= previous.seconds)) ||
        transition?.view !== cut.view || transition.frame !== cut.frame) return null;
    if (previous) {
      // Only the initial cut precedes the first tick. Subsequent cut
      // timestamps include the tick at their zero-based frame index.
      const ticks = cut.frame - (i === 1 ? -1 : previous.frame);
      if ((cut.seconds - previous.seconds) * 1000 > ticks * displayIntervalMs.max + 1e-6) return null;
      if (!inlandViews.has(previous.view)) water += cut.frame - previous.frame;
    }
  }
  const last = cuts.at(-1);
  const remaining = cuts.length === 1 ? count : count - last.frame - 1;
  if ((seconds - last.seconds) * 1000 > remaining * displayIntervalMs.max + 1e-6) return null;
  return water + (inlandViews.has(last.view) ? 0 : count - last.frame);
}

export function assessPacing(result, seconds, { control = false, expectedViews } = {}) {
  const { displayIntervalMs: display, arrivalMs: arrival, diagnostics } = result;
  const failures = [];
  const limit = threshold(display?.p50);
  if (!Number.isFinite(result.seconds) || result.seconds < seconds || result.hidden !== false || !Number.isSafeInteger(display?.count) ||
      display.count < 2 || arrival?.count !== display.count || result.cpuMs?.count !== display.count ||
      !Number.isFinite(limit) || limit <= 0) failures.push('Incomplete playback');
  if (result.displayLateFrames !== 0 || !(display?.max > 0 && display.max <= limit)) failures.push('Late frame timestamp');
  if (result.lateArrivals !== 0 || !(arrival?.max > 0 && arrival.max <= limit)) failures.push('Late callback');
  if (result.missed !== 0 || result.mapFailures !== 0) failures.push('Water readback');
  if (control) {
    if (result.waterFrames !== 0 || result.expectedWaterFrames !== 0 ||
        !Array.isArray(result.cuts) || result.cuts.length) failures.push('Idle control drew frames');
  } else {
    if (result.warmup?.missed !== 0 || result.warmup?.mapFailures !== 0 ||
        result.warmup?.waterFrames !== 1) failures.push('Incomplete warm-up');
    if (!Number.isSafeInteger(result.waterFrames) || result.waterFrames <= 0 ||
        result.waterFrames !== result.expectedWaterFrames) failures.push('Incomplete water queries');
    if (diagnostics?.gpuDroppedSamples !== 0 || diagnostics?.missingGpuFrames !== 0 ||
        diagnostics?.gpuMs?.count !== display?.count) failures.push('Incomplete GPU timestamps');
    if (expectedViews) {
      const required = routeWaterFrames(result, expectedViews);
      if (required === null) failures.push('Incomplete camera route');
      else {
        if (required !== result.waterFrames) failures.push('Water queries do not match route');
        const elapsed = result.seconds - result.cuts.at(-1).seconds;
        if (!Number.isFinite(result.sceneSeconds) || result.sceneSeconds < 0 ||
            Math.abs(result.sceneSeconds - elapsed) > maxPeriodMs / 1000) failures.push('Incomplete simulation time');
      }
    }
  }
  if (result.heartbeat && !result.heartbeat.complete) failures.push('Incomplete timer probes');
  return { thresholdMs: limit, failures, pass: failures.length === 0 };
}

// A still-running worker during a gap distinguishes main-thread silence
// from a wider pause. Neither timer proves a specific cause or panel scanout.
async function startHeartbeat() {
  const source = `
    onmessage = ({data: origin}) => {
      const offset = performance.timeOrigin - origin;
      const times = [];
      const timer = setInterval(() => times.push(performance.now() + offset), 8);
      onmessage = () => { clearInterval(timer); postMessage(times); };
      postMessage('ready');
    };`;
  const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
  const worker = new Worker(url);
  const request = data => new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(new Error('Heartbeat worker timeout')), 10000);
    worker.onmessage = e => { clearTimeout(timeout); resolve(e.data); };
    worker.onerror = e => { clearTimeout(timeout); reject(new Error(e.message)); };
    worker.postMessage(data);
  });
  try { await request(performance.timeOrigin); }
  catch (error) { worker.terminate(); throw error; }
  finally { URL.revokeObjectURL(url); }
  const main = [];
  const timer = setInterval(() => main.push(performance.now()), 8);
  const origin = performance.timeOrigin;
  const clockOffset = () => Date.now() - (origin + performance.now());
  const initialOffsetMs = clockOffset();
  return async () => {
    clearInterval(timer);
    const finalOffsetMs = clockOffset();
    try { return { main, worker: await request('stop'), origin, initialOffsetMs, finalOffsetMs }; }
    finally { worker.terminate(); }
  };
}

// Use the page's monotonic clock for every duration. Absolute timestamps
// are only for comparing probe runs to an independent local process.
function utcWindow(origin, from, until) {
  const fromEpochMs = origin + from, untilEpochMs = origin + until;
  return { fromEpochMs, untilEpochMs,
    fromUtc: new Date(fromEpochMs).toISOString(), untilUtc: new Date(untilEpochMs).toISOString() };
}

function coverage(times, from, until, origin) {
  let last = from, gap = 0, ticks = 0, start = from;
  for (const time of times) {
    if (time < from) continue;
    if (time >= until) break;
    ticks++;
    if (time - last > gap) { start = last; gap = time - last; }
    last = time;
  }
  if (until - last > gap) { start = last; gap = until - last; }
  return { ticks, maxSilenceMs: gap, longestSilence: utcWindow(origin, start, start + gap) };
}

export function pacingGaps({ startStamp, startArrival, intervals, arrivals }, limit, beats) {
  const gaps = [];
  let arrival = startArrival, elapsed = 0;
  for (let i = 0; i < intervals.length; i++) {
    const from = arrival;
    arrival += arrivals[i];
    elapsed += intervals[i];
    if (intervals[i] <= limit && arrivals[i] <= limit) continue;
    const stamp = startStamp + elapsed;
    gaps.push({ frame: i, seconds: elapsed / 1000, displayIntervalMs: intervals[i], arrivalMs: arrivals[i],
      ...(beats && { arrivalWindow: utcWindow(beats.origin, from, arrival),
        timestampWindow: utcWindow(beats.origin, stamp - intervals[i], stamp),
        main: coverage(beats.main, from, arrival, beats.origin),
        worker: coverage(beats.worker, from, arrival, beats.origin) }) });
  }
  if (!beats) return { gaps };
  const { origin, initialOffsetMs, finalOffsetMs } = beats;
  const main = coverage(beats.main, startArrival, arrival, origin);
  const worker = coverage(beats.worker, startArrival, arrival, origin);
  return { gaps, heartbeat: { phase: utcWindow(origin, startArrival, arrival), initialOffsetMs, finalOffsetMs,
    main, worker, complete: main.ticks > 1 && worker.ticks > 1 } };
}

export async function checkPacing(report, {
  query, timer, viewer, renderFrame, tick, selectView, isInland, reset, currentView, sceneTime, startTour, tour, heartbeat,
}) {
  async function prime(start) {
    // No playback samples are trimmed. Report the single setup frame
    // separately, including any miss, even if the next cut resets age.
    const { missed, mapFailures, frame } = query;
    const begin = performance.now();
    start();
    const water = renderFrame(0);
    await retireFrame(timer.submitted(), water);
    return { ms: performance.now() - begin, missed: query.missed - missed,
      mapFailures: query.mapFailures - mapFailures, waterFrames: query.frame - frame };
  }
  async function run(seconds, expectedViews, warmup) {
    const control = !expectedViews;
    const stop = heartbeat && await startHeartbeat();
    let hidden = document.hidden, timeline, beats;
    const visibility = () => { hidden = true; };
    document.addEventListener('visibilitychange', visibility);
    const { missed, mapFailures, frame } = query;
    const reads = new Array(query.ring.slotCount), cuts = [];
    let first, n = 0, expectedWaterFrames = 0;
    let result;
    try {
      result = await replayTrack(seconds, stamp => {
        if (control) return;
        reset(stamp);
        first = stamp;
        cuts.push({ view: currentView(), frame: 0, seconds: 0, sceneSeconds: sceneTime() });
      }, stamp => {
        if (control) return;
        reads[n % reads.length] = tick(stamp);
        const view = currentView();
        if (!isInland(view)) expectedWaterFrames++;
        if (view !== cuts.at(-1).view) {
          cuts.push({ view, frame: n, seconds: (stamp - first) / 1000, sceneSeconds: sceneTime() });
        }
        n++;
      }, {
        maxPeriodMs, diagnostics: control ? null : { query, timer, viewer, verify: true, cuts },
        async afterLoop(samples) {
          timeline = samples;
          if (!control) await retireFrame(timer.submitted(), ...reads);
        },
      });
    } finally {
      document.removeEventListener('visibilitychange', visibility);
      if (stop) beats = await stop();
    }
    Object.assign(result, { hidden, cuts, warmup, expectedWaterFrames, waterFrames: query.frame - frame, missed: query.missed - missed,
      mapFailures: query.mapFailures - mapFailures, sceneSeconds: sceneTime() },
      pacingGaps(timeline, threshold(result.displayIntervalMs.p50), beats));
    result.check = assessPacing(result, seconds, { control, expectedViews });
    return result;
  }

  const beach = await run(BEACH_WALK_SECONDS, ['Beach walk'], await prime(() => selectView('Beach walk')));
  beach.simulatedSeconds = beach.sceneSeconds;
  report.beachPlayback = beach;
  if (tour) {
    const names = tour.map(([name]) => name);
    const duration = tour.reduce((sum, [, seconds]) => sum + seconds, 0);
    // The next scene begins at elapsed zero. Include rounding at each
    // cut and allow a final second to observe the return to the first view.
    report.tourPlayback = await run(duration + 1, [...names, names[0]], await prime(startTour));
  }
  // Always run control last. A long idle period can change GPU clocks.
  report.idleControl = await run(BEACH_WALK_SECONDS);
  const checks = [beach.check, report.idleControl.check];
  if (tour) checks.push(report.tourPlayback.check);
  report.pacingCheck = { targetHz: 60, heartbeat, tour: !!tour,
    ...(tour && { tourScenes: tour.length }),
    pass: report.native1080pSettings === true && checks.every(c => c.pass) };
}
