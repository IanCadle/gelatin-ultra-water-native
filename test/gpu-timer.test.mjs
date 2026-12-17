import test from 'node:test';
import assert from 'node:assert/strict';
import { GpuTimer, decodeTimestamps, summarize } from '../src/engine/gpuTimer.js';

test('nearest rank preserves sample order and distinguishes zero from missing data', () => {
  const values = Array.from({ length: 100 }, (_, i) => 100 - i);
  assert.deepEqual(summarize(values), { count: 100, mean: 50.5, p50: 50, p95: 95, p99: 99, max: 100 });
  assert.equal(values[0], 100);
  assert.equal(summarize([null, NaN]), null);
  assert.equal(summarize([0]).p99, 0);
});

test('GPU span includes engine work, repeated passes aggregate and invalid pairs are rejected', () => {
  const t = 100000000000000000n;
  const raw = [0, 1, 2, 4, 5, 7, 98, 100].map(v => t + BigInt(v) * 100000n);
  const labels = ['ocean', 'caustics', 'caustics', 'composite'];
  assert.deepEqual(decodeTimestamps(raw, labels), { ms: 10, passes: { ocean: 0.1, caustics: 0.4, composite: 0.2 } });
  assert.equal(decodeTimestamps(raw, labels.slice(1)), null);
  assert.equal(decodeTimestamps(raw.slice(0, -1), labels), null);
  raw[3] = 1n;
  assert.equal(decodeTimestamps(raw, labels), null);
});

test('unsupported device returns CPU timings and throughput without fake GPU data', async () => {
  const timer = new GpuTimer({ features: new Set(), queue: { async onSubmittedWorkDone() {} } });
  const render = () => {
    timer.beginFrame();
    assert.equal(timer.writes('ocean'), undefined);
    timer.begin('frame');
    timer.endFrame();
  };
  const r = await timer.measure(render, 6, 2);
  assert.equal(r.cpuMs.count, 6);
  assert.equal(r.submitIntervalMs.count, 5);
  assert.equal(r.gpu, null);
  assert.equal(r.gpuMs, null);
    assert.equal(r.gpuOver5Ms, null);
  assert.equal(r.missingGpuFrames, 6);
  assert.deepEqual(r.passes, {});
  await assert.rejects(timer.measure(render, 0), RangeError);
  await assert.rejects(timer.measure(() => { throw new Error('render failed'); }, 1, 0), /render failed/);
  assert.equal(timer.busy, false);
});

function sharedProfiler(observe = frame => frame) {
  let frame = 0, done = Promise.resolve();
  const device = {
    features: new Set(['timestamp-query']),
    queue: { onSubmittedWorkDone() { assert.fail('requested a second completion promise'); } },
    createQuerySet() { assert.fail('allocated a second query ring'); },
  };
  const current = {
    gpuFrameSpanMs: null, gpuSampleFrameId: null, gpuDroppedSamples: 12,
    passTimingsMs: { custom: 0, opaque: 0 },
  };
  const viewer = { getTelemetry: () => ({ ...current }), getLastSubmissionPromise: () => done };
  const timer = new GpuTimer(device, { viewer });
  function render() {
    const id = frame++;
    const querySet = {};
    const used = new Set();
    function stage(beginIndex) {
      function acquireTimestampSlot() {
        assert.ok(!used.has(beginIndex), 'one pair per stage');
        used.add(beginIndex);
        return { querySet, beginIndex, endIndex: beginIndex + 1 };
      }
      timer.stage({ frame: id, acquireTimestampSlot, acquireTimestampWrites() {
        acquireTimestampSlot();
        return { querySet, beginningOfPassWriteIndex: beginIndex, endOfPassWriteIndex: beginIndex + 1 };
      } });
    }
    timer.beginFrame();
    stage(16);
    assert.deepEqual(timer.writes('ocean'), { querySet, beginningOfPassWriteIndex: 16, endOfPassWriteIndex: 17 });
    stage(18);
    assert.equal(timer.writes('floaterShadow'), undefined);
    if (id % 3) {
      const first = id % 3 === 1 ? 'caustics' : 'reflection';
      assert.deepEqual(timer.writes(first), { querySet, beginningOfPassWriteIndex: 18 });
      if (first === 'caustics') {
        assert.equal(timer.writes('caustics'), undefined);
        assert.equal(timer.writes('reflection'), undefined);
      }
      assert.deepEqual(timer.writes('mips'), { querySet, endOfPassWriteIndex: 19 });
    }
    stage(22);
    if (id % 2) assert.deepEqual(timer.writes('post'), { querySet, beginningOfPassWriteIndex: 22 });
    stage(22);
    const composite = timer.writes('composite');
    assert.equal(composite.endOfPassWriteIndex, 23);
    assert.equal(composite.beginningOfPassWriteIndex, id % 2 ? undefined : 22);
    assert.equal(used.size, id % 3 ? 3 : 2);
    timer.resolve({});
    done = new Promise(resolve => setImmediate(() => {
      const sample = observe(id, current);
      current.gpuSampleFrameId = sample;
      current.gpuFrameSpanMs = 3 + sample / 5;
      current.gpuFrameMs = 2;
      current.passTimingsMs = { custom: .75, opaque: 1.25 };
      resolve();
    }));
    timer.endFrame();
  }
  return { device, viewer, timer, render };
}

test('Gelatin stages share one query ring and fence, including culled passes and frame zero', async () => {
  const { timer, render } = sharedProfiler();
  const r = await timer.measure(render, 8, 0);
  assert.equal(r.timestampSource, 'gelatin');
  assert.equal(r.gpuDroppedSamples, 0);
  assert.equal(r.missingGpuFrames, 0);
  assert.equal(r.gpuPasses.custom.count, 8);
  assert.equal(r.gpuPasses.custom.mean, .75);
  assert.equal(r.gpuMs.max, 4.4);
  assert.equal(r.gpuOver4Ms, 2);
  assert.equal(r.gpuOver5Ms, 0);
  assert.equal(r.telemetryCpuMs.count, 8);
  assert.equal(r.unattributedGpuMs.p50, 1.6);
  assert.deepEqual(r.samples.map(s => s.gpu.gpuSampleFrameId), [0, 1, 2, 3, 4, 5, 6, 7]);
  assert.ok(r.samples.every(s => s.gpu.gpuSampleFrameId === s.engineFrameId));
});

test('stale, repeated and coalesced Gelatin readings cannot fill unrelated frames', async () => {
  const { timer, render } = sharedProfiler((id, current) => {
    if (id === 0 || id === 5) current.gpuDroppedSamples++;
    return [0, 1, 1, 4, 4, 4, 6][id];
  });
  const r = await timer.measure(render, 5, 2);
  assert.equal(r.gpuDroppedSamples, 1, 'exclude warm-up and previous views');
  assert.equal(r.missingGpuFrames, 3);
  assert.deepEqual(r.samples.map(s => s.gpu?.gpuSampleFrameId), [undefined, undefined, 4, undefined, 6]);
});

test('Gelatin timing queue matches coalesced results by ID without touching the memory ledger', async () => {
  const samples = [];
  const { viewer, render, device, timer } = sharedProfiler(id => {
    samples.unshift({ frameId: id, gpuFrameSpanMs: id + 1, passTimingsMs: { custom: .6 } });
    return id;
  });
  viewer.getTelemetry = assert.fail;
  viewer.getTimings = options => ({
    gpuDroppedSamples: 0, passTimingsMs: { custom: 0 }, gpuFrameSpanMs: null, gpuSampleFrameId: null,
    samples: options?.drain && samples.length >= 2 ? samples.splice(0) : [],
  });
  assert.equal(new GpuTimer(device, { viewer }).engine, true);
  const result = await timer.measure(render, 6, 0);
  assert.deepEqual(result.samples.map(s => s.gpu?.ms), [1, 2, 3, 4, 5, 6]);
});

test('GPU spike counts exclude the exact 4 and 5 ms boundaries', async () => {
  const { timer, render } = sharedProfiler();
  const r = await timer.measure(render, 13, 0);
  assert.equal(r.gpuMs.max, 5.4);
  assert.equal(r.gpuOver4Ms, 7);
  assert.equal(r.gpuOver5Ms, 2);
});

test('three full slots retire map callbacks before the next submission, including warm-up', async () => {
  const t = { gpuFrameSpanMs: null, gpuSampleFrameId: null, gpuDroppedSamples: 0, passTimingsMs: { custom: 0 } };
  let active = 0, water = 0, peak = 0, missed = 0, frame = 0, done = Promise.resolve();
  const timer = new GpuTimer({ features: new Set(['timestamp-query']), createQuerySet: assert.fail }, {
    viewer: { getTelemetry: () => t, getLastSubmissionPromise: () => done },
  });
  function render() {
    const id = frame++;
    timer.beginFrame();
    timer.stage({ frame: id, acquireTimestampWrites: () => ({}) });
    timer.writes('ocean');
    timer.writes('composite');
    timer.resolve({});
    // Like Gelatin, request the timestamp mapping before queue completion.
    // When both settle together, mapping remains true until finally runs.
    done = new Promise(resolve => setImmediate(resolve));
    if (active === 3) t.gpuDroppedSamples++;
    else {
      peak = Math.max(++active, peak);
      done.then(() => {
        t.gpuSampleFrameId = id;
        t.gpuFrameSpanMs = 3;
        t.passTimingsMs = { custom: 1 };
      }).catch(assert.fail).finally(() => active--);
    }
    timer.endFrame();
    if (id < 40) return;
    // The buoyancy map starts after the renderer's completion request.
    if (water === 3) { missed++; return; }
    water++;
    return done.then(() => new Promise(resolve => setImmediate(() => { water--; resolve(); })));
  }
  const r = await timer.measure(render, 180, 30, () => ({ missed }));
  assert.equal(peak, 3);
  assert.equal(t.gpuDroppedSamples, 0);
  assert.equal(r.missingGpuFrames, 0);
  assert.equal(r.readback.missed, 0);
  assert.equal(water, 0);
});

test('older engines and explicit diagnostics retain per-pass timestamp support', () => {
  const { device, viewer } = sharedProfiler();
  assert.equal(new GpuTimer(device, { viewer, detailed: true }).engine, false);
  viewer.getTelemetry = () => ({ gpuFrameMs: 1.2, passTimingsMs: { opaque: .5 } });
  assert.equal(new GpuTimer(device, { viewer }).engine, false);
});

test('three in-flight slots resolve only active pairs, survive a map failure and release resources', async () => {
  globalThis.GPUBufferUsage = { COPY_SRC: 1, COPY_DST: 2, QUERY_RESOLVE: 4, MAP_READ: 8 };
  globalThis.GPUMapMode = { READ: 1 };
  let destroyed = 0, active = 0, peak = 0, frame = 0;
  const resource = () => ({ destroy() { destroyed++; } });
  const timer = new GpuTimer({
    features: new Set(['timestamp-query']), queue: { async onSubmittedWorkDone() {} },
    createQuerySet: resource,
    createBuffer({ size }) {
      return {
        ...resource(), data: new ArrayBuffer(size),
        async mapAsync() {
          assert.ok(!this.busy);
          this.busy = true;
          peak = Math.max(++active, peak);
          const i = frame;
          await new Promise(resolve => setImmediate(resolve));
          if (i === 4) { active--; this.busy = false; throw new Error('map failed'); }
        },
        getMappedRange() { return this.data; },
        unmap() { active--; this.busy = false; },
      };
    },
  });
  const r = await timer.measure(() => {
    timer.beginFrame();
    frame++;
    const labels = frame % 2 ? ['ocean', 'reflection', 'composite'] : ['ocean', 'composite'];
    labels.forEach((name, i) => {
      const writes = timer.writes(name);
      assert.equal(writes.beginningOfPassWriteIndex, 2 * i);
      assert.equal(writes.endOfPassWriteIndex, 2 * i + 1);
    });
    timer.resolve({
      resolveQuerySet(set, offset, count, dest) {
        assert.equal(count, labels.length * 2);
        const data = new BigUint64Array(dest.data);
        for (let i = 0; i < count; i++) data[i] = 1n + BigInt(i * frame * 1000000);
      },
      copyBufferToBuffer(src, a, dst, b, bytes) {
        assert.equal(bytes, labels.length * 16);
        new Uint8Array(dst.data).set(new Uint8Array(src.data, 0, bytes));
      },
    });
    timer.endFrame();
  }, 8, 0);
  assert.equal(peak, 3);
  assert.equal(active, 0);
  assert.equal(destroyed, 9);
  assert.equal(r.gpuMs.count, 7);
  assert.equal(r.missingGpuFrames, 1);
  assert.match(r.readError, /map failed/);
  assert.equal(r.gpuPasses.reflection.count, 4);
  assert.deepEqual(r.samples.map(s => s.gpu?.ms), [5, 6, 15, undefined, 25, 18, 35, 24]);
});
