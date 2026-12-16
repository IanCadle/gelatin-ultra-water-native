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
  assert.equal(r.missingGpuFrames, 6);
  assert.deepEqual(r.passes, {});
  await assert.rejects(timer.measure(render, 0), RangeError);
  await assert.rejects(timer.measure(() => { throw new Error('render failed'); }, 1, 0), /render failed/);
  assert.equal(timer.busy, false);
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
