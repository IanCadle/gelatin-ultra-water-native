import { summarize } from './gpuTimer.js';

// Live animation only. Keep oscillator, camera, craft and water on one
// clock. A late callback must not cause a second, large camera lurch on
// the next frame. Repay an isolated delay over several normal callbacks.
// Timing reports and the mobile governor always use the raw interval.
export class PlaybackClock {
  constructor() { this.reset(); }

  reset() {
    this.period = 0;
    this.debt = 0;
    this.late = 0;
    this.longestMs = 0;
    this.consecutive = 0;
  }

  advance(seconds) {
    if (!(seconds > 0)) return 0;
    this.longestMs = Math.max(this.longestMs, seconds * 1000);
    const dt = Math.min(.1, seconds);
    if (!this.period) {
      this.period = dt;
      return dt;
    }
    const late = dt > 1.5 * this.period;
    const early = dt < .72 * this.period;
    if (late) this.late++;
    // A single short interval after a delay is not a faster display.
    // Count either direction separately, leaving isolated samples out of
    // the period estimate. Always keep the raw interval in the time due.
    if (late) this.consecutive = Math.max(0, this.consecutive) + 1;
    else if (early) this.consecutive = Math.min(0, this.consecutive) - 1;
    else this.consecutive = 0;
    if (Math.abs(this.consecutive) >= 3) {
      this.period = dt;
      this.consecutive = 0;
    } else if (!late && !early) {
      this.period += (dt - this.period) * .125;
    }
    const due = dt + this.debt;
    const step = Math.min(.1, due, Math.max(1.08 * this.period, late ? 0 : dt));
    this.debt = Math.min(.1, due - step);
    return step;
  }
}

// Only the standalone reviewer owns the timing queue during this replay.
// Keep numeric columns, then materialise context for outliers after the run.
// Gelatin retains 32 completed samples. Drain in batches with room for the
// three in-flight frames, never waiting on a submission or mapping a buffer.
function replayDiagnostics({ query, timer, viewer, verify, cuts, Observer = globalThis.PerformanceObserver }) {
  const enters = [], pending = [], age = [], missed = [], ids = [];
  const spans = new Map(), tasks = [], drain = { drain: true };
  let lastMissed = query.missed, lastId = timer.frameId;
  const timings = () => timer.engine && viewer.getTimings?.(drain);
  const initialDrops = timings()?.gpuDroppedSamples;
  let drops = null;
  function collect() {
    const t = timings();
    if (!t) return;
    if (Number.isFinite(initialDrops)) drops = t.gpuDroppedSamples - initialDrops;
    for (const s of t.samples) spans.set(s.frameId, s.gpuFrameSpanMs);
  }
  let observer;
  if (Observer?.supportedEntryTypes?.includes('longtask')) {
    observer = new Observer(list => tasks.push(...list.getEntries()));
    observer.observe({ type: 'longtask' });
  }
  return {
    after(enter, waiting) {
      enters.push(enter);
      pending.push(waiting);
      age.push(query.age);
      missed.push(query.missed - lastMissed);
      lastMissed = query.missed;
      const id = timer.frameId;
      ids.push(timer.engine && Number.isSafeInteger(id) && id !== lastId ? id : null);
      lastId = id;
      if (ids.length % 24 === 0) collect();
    },
    stop() {
      if (!observer) return;
      tasks.push(...observer.takeRecords());
      observer.disconnect();
    },
    report(startArrival, intervals, arrivals, cpu, threshold) {
      collect();
      const outliers = [];
      let at = 0, count = 0;
      const context = i => ({
        cpuMs: cpu[i], pendingWaterBefore: pending[i], waterAgeFrames: age[i], missedWater: missed[i],
        engineFrameId: ids[i], gpuSpanMs: spans.get(ids[i]) ?? null,
      });
      for (let i = 0; i < intervals.length; i++) {
        at += intervals[i];
        if (intervals[i] <= threshold && arrivals[i] <= threshold && cpu[i] <= 5 && !missed[i]) continue;
        if (++count > 32) continue;
        const from = i ? enters[i - 1] : startArrival, until = enters[i] + cpu[i];
        outliers.push({
          frame: i, seconds: at / 1000, displayIntervalMs: intervals[i], arrivalMs: arrivals[i],
          previous: i ? context(i - 1) : null, current: context(i),
          longTasks: observer ? tasks.filter(t => t.startTime < until && t.startTime + t.duration > from)
            .map(t => ({ offsetMs: t.startTime - from, durationMs: t.duration })) : null,
        });
      }
      const report = { outliers, omitted: count - outliers.length, gpuDroppedSamples: drops };
      report.maxPendingWaterBefore = pending.reduce((n, value) => Math.max(n, value ?? 0), 0);
      report.maxWaterAgeFrames = age.reduce((n, value) => Math.max(n, value ?? 0), 0);
      if (verify) {
        // Count a repeated ID only once. No adjacent-frame substitutions.
        const matched = new Set(ids.filter(id => id != null && Number.isFinite(spans.get(id)) && spans.get(id) > 0));
        report.missingGpuFrames = ids.length - matched.size;
        report.gpuMs = summarize(Array.from(matched, id => spans.get(id)));
        // A cut's draw can delay the *next* callback. Keep both timings
        // even for smooth cuts and for gaps beyond the outlier list.
        if (cuts) report.transitions = cuts.map(({ view, frame }) => {
          const sample = i => i < 0 || i >= ids.length ? null : {
            ...context(i), displayIntervalMs: intervals[i], arrivalMs: arrivals[i],
          };
          return { view, frame, previous: sample(frame - 1), current: sample(frame), next: sample(frame + 1) };
        });
      }
      return report;
    },
  };
}

// Replay through the normal tick path. Report the browser's unmodified
// timestamps and actual callback arrivals separately from animation time.
// This is outside all uncapped measurements and never waits on GPU work
// in the loop. A timestamp alone can hide a late main-thread callback.
export async function replayTrack(seconds, start, tick, {
  next = () => new Promise(resolve => requestAnimationFrame(resolve)),
  now = () => performance.now(),
  diagnostics, afterLoop, maxPeriodMs = Infinity,
} = {}) {
  const first = await next(), startArrival = now();
  let stamp = first, arrival = startArrival;
  start(first);
  const intervals = [], arrivals = [], cpu = [];
  let worstAt = 0, longest = 0;
  const trace = diagnostics && replayDiagnostics(diagnostics);
  try {
    do {
      const frame = await next();
      const waiting = diagnostics?.query.ring.pending;
      const enter = now();
      tick(frame);
      cpu.push(now() - enter);
      intervals.push(frame - stamp);
      arrivals.push(enter - arrival);
      if (frame - stamp > longest) {
        longest = frame - stamp;
        worstAt = (frame - first) / 1000;
      }
      trace?.after(enter, waiting);
      arrival = enter;
      stamp = frame;
    } while (stamp - first < seconds * 1000);
  } finally {
    trace?.stop();
  }
  // Diagnostic builds can retire outstanding work for the final timestamp
  // batch. This runs outside the timed interval, never during playback.
  if (afterLoop) await afterLoop({ startStamp: first, startArrival, intervals, arrivals });
  const displayIntervalMs = summarize(intervals);
  const threshold = 1.5 * Math.min(maxPeriodMs, displayIntervalMs.p50);
  return {
    seconds: (stamp - first) / 1000, displayIntervalMs, worstAt,
    displayLateFrames: intervals.filter(ms => ms > threshold).length,
    arrivalMs: summarize(arrivals), lateArrivals: arrivals.filter(ms => ms > threshold).length,
    cpuMs: summarize(cpu), cpuOver5Ms: cpu.filter(ms => ms > 5).length,
    ...(trace && { diagnostics: trace.report(startArrival, intervals, arrivals, cpu, threshold) }),
  };
}
