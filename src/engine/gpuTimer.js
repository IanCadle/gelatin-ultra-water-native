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
  constructor(device) {
    this.device = device;
    this.available = Boolean(device.features?.has('timestamp-query') && device.createQuerySet);
    this.ms = {};
    this.total = 0;
    this.slot = null;
  }

  beginFrame() {
    this.start = performance.now();
    this.label = null;
    this.cpu = {};
  }

  begin(label) {
    const now = performance.now();
    if (this.label) this.cpu[this.label] = (this.cpu[this.label] ?? 0) + now - this.since;
    this.label = label;
    this.since = now;
  }

  endFrame() {
    this.begin(null);
    this.cpuMs = this.since - this.start;
    this.total = this.total ? this.total * 0.9 + this.cpuMs * 0.1 : this.cpuMs;
    for (const [k, v] of Object.entries(this.cpu)) this.ms[k] = (this.ms[k] ?? v) * 0.9 + v * 0.1;
  }

  // Call only when a pass is actually opened. Culled passes consume no indices.
  writes(name) {
    const s = this.slot;
    if (!s) return undefined;
    if (s.labels.length >= MAX_PASSES) throw new Error('Water timestamp capacity exceeded');
    const index = s.labels.length * 2;
    s.labels.push(name);
    return { querySet: s.querySet, beginningOfPassWriteIndex: index, endOfPassWriteIndex: index + 1 };
  }

  resolve(encoder) {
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

  async measure(render, count, warmup = 30) {
    if (!Number.isSafeInteger(count) || count < 1 || count > 100000) throw new RangeError('Expected 1–100000 frames');
    if (this.busy) throw new Error('Benchmark already running');
    this.busy = true;
    const queue = this.device.queue;
    const slots = [], pending = [], samples = [];
    let readError = null;
    try {
      if (this.available) for (let i = 0; i < DEPTH; i++) slots.push(makeSlot(this.device));
      await queue.onSubmittedWorkDone();
      // Yield every few frames so WaterQuery can retire its asynchronous readbacks.
      for (let i = 0; i < warmup; i++) {
        render();
        if ((i + 1) % DEPTH === 0) await queue.onSubmittedWorkDone();
      }
      await queue.onSubmittedWorkDone();
      const start = performance.now();
      let previous = start;
      for (let i = 0; i < count; i++) {
        const k = i % DEPTH;
        if (pending[k]) await pending[k];
        const slot = slots[k];
        if (slot) { slot.labels.length = 0; slot.encoded = false; }
        this.slot = slot;
        render();
        this.slot = null;
        const submitted = performance.now();
        const sample = { frame: i, cpuMs: this.cpuMs, cpu: this.cpu, gpu: null,
          submitIntervalMs: i ? submitted - previous : null };
        previous = submitted;
        samples.push(sample);
        const read = this.readFrame(slot).then(value => { sample.gpu = value; },
          error => { readError ??= String(error); });
        // Keep a rolling window, including on devices without timestamp support.
        pending[k] = Promise.all([read, queue.onSubmittedWorkDone()]);
        pending[k].catch(() => {}); // observed below, even if an earlier slot is still busy
      }
      await Promise.all(pending);
      const ms = (performance.now() - start) / count;
      const gpu = summarize(samples.map(s => s.gpu?.ms));
      const breakdown = field => {
        const labels = new Set(samples.flatMap(s => Object.keys(field(s) ?? {})));
        return Object.fromEntries([...labels].map(k => [k, summarize(samples.map(s => field(s)?.[k]))]));
      };
      const gpuPasses = breakdown(s => s.gpu?.passes);
      return {
        frames: count, ms, fps: 1000 / ms, gpu: gpu?.mean ?? null, gpuMs: gpu,
        cpuMs: summarize(samples.map(s => s.cpuMs)), cpuPasses: breakdown(s => s.cpu),
        submitIntervalMs: summarize(samples.map(s => s.submitIntervalMs)),
        timestampSupported: this.available, missingGpuFrames: count - (gpu?.count ?? 0), readError,
        gpuPasses, passes: Object.fromEntries(Object.entries(gpuPasses).map(([k, v]) => [k, v.mean])),
        samples,
      };
    } finally {
      this.slot = null;
      await Promise.allSettled(pending);
      for (const s of slots) { s.read.destroy(); s.resolve.destroy(); s.querySet.destroy(); }
      this.busy = false;
    }
  }
}
