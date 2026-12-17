import test from 'node:test';
import assert from 'node:assert/strict';
import { WaterQuery } from '../src/water/WaterQuery.js';

globalThis.GPUBufferUsage ??= { MAP_READ: 1, COPY_SRC: 4, COPY_DST: 8, UNIFORM: 64, STORAGE: 128 };
globalThis.GPUShaderStage ??= { COMPUTE: 4 };

// Use Gelatin's real ring. Control when each staging buffer maps and what
// the GPU wrote, including failures after a successful map.
function fixture(capacity = 1, slots) {
  const device = {
    queue: { writeBuffer() {} },
    createBindGroupLayout() {}, createPipelineLayout() {}, createBindGroup() {},
    createShaderModule() {}, createComputePipeline() {},
    createBuffer() {
      return {
        mapAsync() {
          return new Promise((resolve, reject) => {
            this.copy.resolve = resolve;
            this.copy.reject = reject;
          });
        },
        getMappedRange() {
          if (this.copy.rangeError) throw new Error('mapped range unavailable');
          return new Float32Array([this.copy.tag, 0, 0, 1]).buffer;
        },
        unmap() {}, destroy() {},
      };
    },
  };
  const query = new WaterQuery(device, {}, { dispViews: [{}, {}] }, {}, {}, capacity, slots);
  function submit(tag) {
    const copy = { tag };
    query.prepare(new Float32Array(2), 1, tag, tag / 60);
    query.encodeCopy({ copyBufferToBuffer(src, offset, dst) { dst.copy = copy; } });
    copy.done = query.notifySubmitted();
    return copy;
  }
  return { query, submit };
}

test('moving points upload every frame but the count is written only on a size change', () => {
  const { query } = fixture(3), writes = [], points = new Float32Array(6);
  query.device.queue.writeBuffer = (dst, offset, src, start, bytes) => {
    writes.push(dst === query.metaBuf ? ['count', src[0]] : ['points', new Float32Array(src, start)[0], bytes]);
  };
  for (const [tag, n] of [1, 1, 3, 5, 0, 3, 1].entries()) {
    if (tag === 5) query.reset();
    points[0] = tag;
    query.prepare(points, n, tag, tag / 60);
  }
  assert.deepEqual(writes, [
    ['count', 1], ['points', 0, 8], ['points', 1, 8],
    ['count', 3], ['points', 2, 24], ['points', 3, 24], ['points', 5, 24],
    ['count', 1], ['points', 6, 8],
  ]);
  query.dispose();
});

test('failed maps and rejected range reads retire metadata and permit recovery', async () => {
  const { query, submit } = fixture();
  const first = submit(1);
  first.resolve();
  await first.done;
  query.poll();
  for (let tag = 2; tag <= 13; tag++) {
    const copy = submit(tag);
    if (tag % 2) copy.reject(new Error('map failed'));
    else { copy.rangeError = true; copy.resolve(); }
    await copy.done;
    query.poll();
    assert.equal(query._metaByFrame.size, 0);
    assert.equal(query.resultTag, 1);
    assert.equal(query.age, tag - 1);
  }
  assert.equal(query.mapFailures, 12);
  assert.equal(query.missed, 12);
  const next = submit(14);
  next.resolve();
  await next.done;
  query.poll();
  assert.equal(query.resultTag, 14);
  assert.equal(query.result[0], 14);
  assert.equal(query.age, 0);
  query.dispose();
});

test('a full ring and superseded readbacks are distinct from mapping failures', async () => {
  const { query, submit } = fixture();
  const a = submit(1), b = submit(2), c = submit(3);
  await submit(4).done;
  assert.equal(query.missed, 1);
  c.resolve();
  await c.done;
  // Resolve the older slots on either side of poll() for the newest frame.
  b.resolve();
  await b.done;
  query.poll();
  a.resolve();
  await a.done;
  query.poll();
  assert.equal(query.mapFailures, 0);
  assert.equal(query.missed, 1);
  assert.equal(query.resultTag, 3);
  assert.equal(query.result[0], 3);
  assert.equal(query.age, 1);
  assert.equal(query._metaByFrame.size, 0);
  query.dispose();
});

test('desktop stages six outstanding maps and still reports overflow without reverting to a stale sample', async () => {
  const { query, submit } = fixture(512, 6);
  const copies = [1, 2, 3, 4, 5, 6].map(submit);
  assert.equal(query.ring.pending, 6);
  assert.equal(query.missed, 0);
  await submit(7).done;
  assert.equal(query.missed, 1);
  for (const copy of copies.reverse()) {
    copy.resolve();
    await copy.done;
    query.poll();
    assert.equal(query.resultTag, 6);
    assert.equal(query.age, 1);
  }
  assert.equal(query.ring.pending, 0);
  assert.equal(query.mapFailures, 0);
  assert.equal(query._metaByFrame.size, 0);
  const next = submit(8);
  next.resolve();
  await next.done;
  query.poll();
  assert.equal(query.resultTag, 8);
  assert.equal(query.age, 0);
  query.dispose();
});

test('camera cuts and disposal invalidate outstanding readbacks without reporting failures', async () => {
  const { query, submit } = fixture();
  const failed = submit(1);
  failed.reject(new Error('map failed'));
  await failed.done;
  const a = submit(2), b = submit(3);
  query.reset();
  const current = submit(4);
  a.reject(new Error('previous shot'));
  b.resolve();
  await Promise.all([a.done, b.done]);
  query.poll();
  assert.equal(query.resultCount, 0);
  assert.equal(query.age, null);
  current.resolve();
  await current.done;
  query.poll();
  assert.equal(query.resultTag, 4);
  const pending = submit(5);
  query.dispose();
  pending.reject(new Error('buffer destroyed'));
  await pending.done;
  assert.equal(query._metaByFrame.size, 0);
  assert.equal(query.mapFailures, 1);
  assert.equal(query.missed, 1);
});
