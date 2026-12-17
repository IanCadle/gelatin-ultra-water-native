// CPU encoding, asynchronous GPU timestamps and completed throughput are separate clocks.
export function summarize(values) {
  const sorted = values.filter(Number.isFinite).sort((a, b) => a - b);
  const count = sorted.length;
  if (!count) return null;
  const percentile = p => sorted[Math.ceil(count * p / 100) - 1];
  return {
    count, mean: sorted.reduce((sum, x) => sum + x, 0) / count,
    p50: percentile(50), p95: percentile(95), p99: percentile(99), max: sorted[count - 1],
  };
}

const MAX_PASSES = 16;
const BYTES = MAX_PASSES * 2 * 8;
const DEPTH = 3;

// The shared renderer fence can settle in the same turn as Gelatin's
// mapAsync.then(...).catch(...).finally(...). Let finally release the slot
// before reusing it. Buoyancy mapping starts *after* the renderer requested
// its fence, so include that promise too. Up to three frames stay in flight.
export async function retireFrame(...work) {
  await Promise.all(work);
  await Promise.resolve();
}

function makeSlot(device) {
  const querySet = device.createQuerySet({ type: 'timestamp', count: MAX_PASSES * 2, label: 'uw timestamps' });
  const resolve = device.createBuffer({
    size: BYTES, usage: GPUBufferUsage.QUERY_RESOLVE | GPUBufferUsage.COPY_SRC, label: 'uw resolve',
  });
  const read = device.createBuffer({
    size: BYTES, usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ, label: 'uw readback',
  });
  return { querySet, resolve, read, labels: [], encoded: false };
}

export function decodeTimestamps(raw, labels) {
  const end = labels.length * 2 - 1;
  if (labels[0] !== 'ocean' || labels.at(-1) !== 'composite' ||
      raw.length <= end || raw[0] === 0n || raw[end] <= raw[0]) return null;
  const passes = {};
  for (let i = 0; i < labels.length; i++) {
    const start = raw[2 * i], stop = raw[2 * i + 1];
    if (!start || stop < start || start < raw[0] || stop > raw[end]) return null;
    // Some adapters quantize short passes to zero. Aggregate repeated caustic slices.
    passes[labels[i]] = (passes[labels[i]] ?? 0) + Number(stop - start) / 1e6;
  }
  // Includes the engine-owned opaque, depth and transparent work between our passes.
  return { ms: Number(raw[end] - raw[0]) / 1e6, passes };
}

export class GpuTimer {
  constructor(device, { live = false, viewer = null, detailed = false } = {}) {
    this.device = device;
    this.viewer = viewer;
    this.live = live;
    this.available = Boolean(device.features?.has('timestamp-query') && device.createQuerySet);
    // Gelatin c50e6de exposes frame-aligned spans. Only allocate the water
    // ring for older engines or explicit per-subpass diagnostics.
    const t = this.available && !detailed && (viewer?.getTimings?.() ?? viewer?.getTelemetry?.());
    this.engine = Boolean(t && 'gpuFrameSpanMs' in t && 'gpuSampleFrameId' in t &&
      Number.isSafeInteger(t.gpuDroppedSamples) && Number.isFinite(t.passTimingsMs?.custom));
    this.ms = {};
    this.total = 0;
    this.slot = null;
  }

  submitted() {
    return this.viewer?.getLastSubmissionPromise?.() ?? this.device.queue.onSubmittedWorkDone();
  }

  stage(ctx) {
    if (this.engine) this.ctx = ctx;
  }

  // One pair per Gelatin stage. Caustics and reflection share their final
  // mip pass. Shadows are covered by the frame span but have no separate
  // slot. Post compute is optional, the swapchain composite always runs.
  engineWrites(name) {
    const ctx = this.ctx;
    if (name === 'ocean') {
      this.mips = this.post = null;
      const writes = ctx?.acquireTimestampWrites?.();
      this.oceanId = writes ? ctx.frame : null;
      return writes ?? undefined;
    }
    if (name === 'caustics' || name === 'reflection' || name === 'post') {
      const end = name === 'post' ? 'post' : 'mips';
      if (this[end]) return;
      const slot = this[end] = ctx?.acquireTimestampSlot?.();
      if (slot) return { querySet: slot.querySet, beginningOfPassWriteIndex: slot.beginIndex };
      return;
    }
    if (name !== 'mips' && name !== 'composite') return;
    const slot = name === 'mips' ? this.mips : this.post;
    const writes = slot ? { querySet: slot.querySet, endOfPassWriteIndex: slot.endIndex }
      : ctx?.acquireTimestampWrites?.();
    if (name === 'composite' && writes && ctx?.frame === this.oceanId) this.frameId = this.oceanId;
    return writes ?? undefined;
  }

  beginFrame() {
    if (!this.live && !this.busy) return;
    this.start = performance.now();
    this.label = null;
    this.cpu = {};
  }

  begin(label) {
    if (!this.live && !this.busy) return;
    const now = performance.now();
    if (this.label) this.cpu[this.label] = (this.cpu[this.label] ?? 0) + now - this.since;
    this.label = label;
    this.since = now;
  }

  endFrame() {
    if (!this.live && !this.busy) return;
    this.begin(null);
    this.cpuMs = this.since - this.start;
    if (!this.live) return;
    this.total = this.total ? this.total * 0.9 + this.cpuMs * 0.1 : this.cpuMs;
    for (const [k, v] of Object.entries(this.cpu)) this.ms[k] = (this.ms[k] ?? v) * 0.9 + v * 0.1;
  }

  // Call only when a pass is actually opened. Culled passes consume no indices.
  writes(name) {
    if (this.engine) return this.engineWrites(name);
    const s = this.slot;
    if (!s) return undefined;
    if (s.labels.length >= MAX_PASSES) throw new Error('Water timestamp capacity exceeded');
    const index = s.labels.length * 2;
    s.labels.push(name);
    return { querySet: s.querySet, beginningOfPassWriteIndex: index, endOfPassWriteIndex: index + 1 };
  }

  resolve(encoder) {
    this.ctx = null;
    const s = this.slot;
    if (!s) return;
    const count = s.labels.length * 2;
    encoder.resolveQuerySet(s.querySet, 0, count, s.resolve, 0);
    encoder.copyBufferToBuffer(s.resolve, 0, s.read, 0, count * 8);
    s.encoded = true;
  }

  async readFrame(s) {
    if (!s?.encoded) return null;
    await s.read.mapAsync(GPUMapMode.READ);
    try {
      return decodeTimestamps(new BigUint64Array(s.read.getMappedRange()), s.labels);
    } finally {
      s.read.unmap();
    }
  }

  async measure(render, count, warmup = 30, readback) {
    if (!Number.isSafeInteger(count) || count < 1 || count > 100000) throw new RangeError('Expected 1–100000 frames');
    if (!Number.isSafeInteger(warmup) || warmup < 0 || warmup > 100000) throw new RangeError('Expected 0-100000 warm-up frames');
    if (this.busy) throw new Error('Benchmark already running');
    this.busy = true;
    const slots = [], pending = [], samples = [];
    let readError = null;
    try {
      if (this.available && !this.engine) for (let i = 0; i < DEPTH; i++) slots.push(makeSlot(this.device));
      await retireFrame(this.submitted());
      // Yield every few frames so WaterQuery can retire its asynchronous readbacks.
      const warm = [];
      for (let i = 0; i < warmup; i++) {
        warm.push(render());
        if (warm.length === DEPTH || i + 1 === warmup) {
          await retireFrame(this.submitted(), ...warm);
          warm.length = 0;
        }
      }
      const before = readback?.();
      const byId = this.engine ? new Map() : null;
      // Only the benchmark consumes the timing queue. A timing-only read
      // avoids cloning the VRAM ledger on every completed frame.
      const drain = { drain: true };
      const snapshot = () => this.viewer.getTimings?.(drain) ?? this.viewer.getTelemetry();
      const firstDrop = this.engine ? snapshot().gpuDroppedSamples : null;
      let lastDrop = firstDrop;
      // Batches can arrive out of order. Older packages expose only
      // the most recent result. Never reuse a span for a different ID.
      const record = (id, t) => {
        const row = byId.get(id);
        if (!row || row.gpu) return;
        const ms = t.gpuFrameSpanMs, passes = t.passTimingsMs;
        if (!Number.isFinite(ms) || ms <= 0 || !(passes?.custom > 0) ||
            !Object.values(passes).every(v => Number.isFinite(v) && v >= 0)) return;
        row.gpu = { ms, passes, gpuSampleFrameId: id };
      };
      const readEngine = () => {
        const t = snapshot();
        lastDrop = t.gpuDroppedSamples;
        if (t.samples) for (const sample of t.samples) record(sample.frameId, sample);
        record(t.gpuSampleFrameId, t);
      };
      const start = performance.now();
      let previous = start, lastCompleted = null;
      for (let i = 0; i < count; i++) {
        const k = i % DEPTH;
        if (pending[k]) await pending[k];
        const slot = slots[k];
        if (slot) { slot.labels.length = 0; slot.encoded = false; }
        this.slot = slot;
        this.frameId = null;
        const water = render();
        this.slot = null;
        const submitted = performance.now();
        const sample = { frame: i, cpuMs: this.cpuMs, cpu: this.cpu, gpu: null,
          submitIntervalMs: i ? submitted - previous : null };
        if (readback) sample.queryAgeFrames = readback().age;
        previous = submitted;
        samples.push(sample);
        if (this.engine) {
          sample.engineFrameId = this.frameId;
          if (Number.isSafeInteger(this.frameId) && this.frameId >= 0 && !byId.has(this.frameId)) {
            byId.set(this.frameId, sample);
          } else readError ??= 'Missing or duplicate Gelatin frame ID or timestamp endpoints';
        }
        const read = slot && this.readFrame(slot).then(value => { sample.gpu = value; },
          error => { readError ??= String(error); });
        // Keep a rolling window, including on devices without timestamp support.
        const done = this.submitted().then(() => {
          // Host observation of completion can be batched by the browser. Never
          // present these intervals as GPU durations or display refresh times.
          const now = performance.now();
          sample.completionIntervalMs = lastCompleted === null ? null : now - lastCompleted;
          lastCompleted = now;
          if (this.engine) {
            readEngine();
            sample.telemetryCpuMs = performance.now() - now;
          }
        });
        pending[k] = retireFrame(done, water, read);
        pending[k].catch(() => {}); // observed below, even if an earlier slot is still busy
      }
      await Promise.all(pending);
      if (this.engine) readEngine();
      const ms = (lastCompleted - start) / count;
      const gpu = summarize(samples.map(s => s.gpu?.ms));
      // The full span also covers engine passes and gaps between custom passes.
      const unattributedGpuMs = summarize(samples.map(({ gpu }) => gpu &&
        gpu.ms - Object.values(gpu.passes).reduce((a, b) => a + b, 0)));
      const ageFrames = summarize(samples.map(s => s.queryAgeFrames));
      const breakdown = field => {
        const labels = new Set(samples.flatMap(s => Object.keys(field(s) ?? {})));
        return Object.fromEntries([...labels].map(k => [k, summarize(samples.map(s => field(s)?.[k]))]));
      };
      const gpuPasses = breakdown(s => s.gpu?.passes);
      let over4 = 0, over5 = 0;
      for (const { gpu } of samples) {
        if (gpu?.ms > 4) over4++;
        if (gpu?.ms > 5) over5++;
      }
      return {
        frames: count, ms, fps: 1000 / ms, gpu: gpu?.mean ?? null, gpuMs: gpu,
        gpuOver4Ms: gpu ? over4 : null, gpuOver5Ms: gpu ? over5 : null,
        telemetryCpuMs: this.engine ? summarize(samples.map(s => s.telemetryCpuMs)) : null,
        cpuMs: summarize(samples.map(s => s.cpuMs)), cpuPasses: breakdown(s => s.cpu),
        submitIntervalMs: summarize(samples.map(s => s.submitIntervalMs)),
        completionIntervalMs: summarize(samples.map(s => s.completionIntervalMs)),
        readback: readback ? {
          missed: readback().missed - before.missed,
          mapFailures: (readback().mapFailures ?? 0) - (before.mapFailures ?? 0),
          ageFrames, missingAgeFrames: count - (ageFrames?.count ?? 0),
        } : null,
        unattributedGpuMs,
        timestampSource: this.engine ? 'gelatin' : this.available ? 'water' : null,
        gpuDroppedSamples: this.engine ? lastDrop - firstDrop : null,
        timestampSupported: this.available, missingGpuFrames: count - (gpu?.count ?? 0), readError,
        gpuPasses, passes: Object.fromEntries(Object.entries(gpuPasses).map(([k, v]) => [k, v.mean])),
        samples,
      };
    } finally {
      this.ctx = this.slot = null;
      await Promise.allSettled(pending);
      for (const s of slots) { s.read.destroy(); s.resolve.destroy(); s.querySet.destroy(); }
      this.busy = false;
    }
  }
}
