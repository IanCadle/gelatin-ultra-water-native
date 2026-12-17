// Zero-stall GPU -> CPU water height & displacement query using @gelatin/engine/compute createReadbackRing (Gap G2).
// Runs in a single workgroup inside the main frame's preShadow compute pass (0 mid-frame stalls, 0 extra submits).
import { createReadbackRing } from '@gelatin/engine/compute';
import { WATER_UNIFORMS_WGSL, SHORE_FUNCS_WGSL, WATER_FUNCS_WGSL } from './waterWgsl.js';

export const WATER_QUERY_WGSL = /* wgsl */`
${WATER_UNIFORMS_WGSL}

struct QueryMeta {
  count: u32,
  pad0: u32,
  pad1: u32,
  pad2: u32,
};

@group(0) @binding(0) var<uniform> u_w: WaterShared;
@group(0) @binding(1) var<uniform> u_q: QueryMeta;
@group(0) @binding(2) var dispArray: texture_2d_array<f32>;
@group(0) @binding(3) var shoreTex: texture_2d<f32>;
@group(0) @binding(4) var travelTex: texture_2d<f32>;
@group(0) @binding(5) var surfTex: texture_2d<f32>;
@group(0) @binding(6) var linRepSmp: sampler;
@group(0) @binding(7) var linClampSmp: sampler;
@group(0) @binding(8) var<storage, read> queryPts: array<vec2f>;
@group(0) @binding(9) var<storage, read_write> queryOut: array<vec4f>;
@group(0) @binding(10) var rockField: texture_2d_array<f32>;

${SHORE_FUNCS_WGSL}
${WATER_FUNCS_WGSL}

@compute @workgroup_size(64, 1, 1)
fn cs_water_query(@builtin(global_invocation_id) gid: vec3u) {
  let idx = gid.x;
  if (idx >= u_q.count) { return; }
  let q = queryPts[idx];
  let d = waterAt(q, vec3f(0.0));
  queryOut[idx] = vec4f(d.y, d.x, d.z, 1.0);
}
`;

export class WaterQuery {
  constructor(device, sharedBuf, ocean, shore, samplers, capacity = 512, slots = 3) {
    this.device = device;
    this.ocean = ocean;
    this.capacity = capacity;

    this.metaBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.ptsBuf = device.createBuffer({ size: capacity * 8, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.outBuf = device.createBuffer({ size: capacity * 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_SRC });
    this.ring = createReadbackRing(device, capacity * 16, { slots, label: 'uw-water-query' });

    const bgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 8, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 9, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 10, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d-array' } },
      ],
    });
    this.pipeline = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
      compute: { module: device.createShaderModule({ code: WATER_QUERY_WGSL }), entryPoint: 'cs_water_query' },
    });
    this.bindGroups = [0, 1].map((p) => device.createBindGroup({
      layout: bgl,
      entries: [
        { binding: 0, resource: { buffer: sharedBuf } },
        { binding: 1, resource: { buffer: this.metaBuf } },
        { binding: 2, resource: ocean.dispViews[p] },
        { binding: 3, resource: shore.texture },
        { binding: 4, resource: shore.travel },
        { binding: 5, resource: shore.surf },
        { binding: 6, resource: samplers.linRep },
        { binding: 7, resource: samplers.linClamp },
        { binding: 8, resource: { buffer: this.ptsBuf } },
        { binding: 9, resource: { buffer: this.outBuf } },
        { binding: 10, resource: shore.rockField },
      ],
    }));

    this._metaU32 = new Uint32Array(4);
    this._pendingCount = 0;
    this._copySeq = 0;
    this._metaByFrame = new Map();
    this._lastGen = 0;
    this.frame = 0;
    // Lifetime counters survive shot resets. Misses include a full ring and
    // failed readbacks, so a benchmark can report the latter separately.
    this.missed = this.mapFailures = 0;
    this.sampleFrame = null;

    // Public readback state matching upstream Floaters contract
    this.result = new Float32Array(capacity * 4);
    this.resultCount = 0;
    this.resultTag = -1;
    this.resultTime = 0;
  }

  // Never rewind the ring's frame counter. Pending callbacks from an earlier
  // shot can still complete, but have no matching metadata after a cut.
  reset() {
    this._metaByFrame.clear();
    this._pendingCount = this.resultCount = 0;
    this.resultTag = -1;
    this.sampleFrame = null;
  }

  get age() { return this.sampleFrame === null ? null : this.frame - this.sampleFrame; }

  /** Pull latest completed ring snapshot (non-blocking, zero stalls). */
  poll() {
    const snap = this.ring.latest();
    if (snap.generation > this._lastGen) {
      this._lastGen = snap.generation;
      const meta = this._metaByFrame.get(snap.frame);
      if (meta) {
        const f32 = this.ring.latestFloat32();
        const n4 = Math.min(meta.count, this.capacity) * 4;
        this.result.set(f32.subarray(0, n4), 0);
        this.resultCount = meta.count;
        this.resultTag = meta.tag;
        this.resultTime = meta.time;
        this.sampleFrame = meta.frame;
      }
      for (const k of this._metaByFrame.keys()) {
        if (k <= snap.frame) this._metaByFrame.delete(k);
      }
    }
  }

  /** Stage query points for this frame's compute dispatch. */
  prepare(xz, count, tag, time) {
    this.frame++;
    const n = Math.min(count | 0, this.capacity);
    this._pendingCount = n;
    this._queuedTag = tag;
    this._queuedTime = time;
    if (n <= 0) return;
    // Only the point count lives on the GPU. Its uniform survives cuts,
    // and is unchanged while the camera and the same hulls move.
    if (this._metaU32[0] !== n) {
      this._metaU32[0] = n;
      this.device.queue.writeBuffer(this.metaBuf, 0, this._metaU32);
    }
    this.device.queue.writeBuffer(this.ptsBuf, 0, xz.buffer, xz.byteOffset, n * 8);
  }

  /** Encode single-workgroup query dispatch onto the open preShadow compute pass. */
  encodeDispatch(pass) {
    if (this._pendingCount <= 0) return;
    pass.setPipeline(this.pipeline);
    pass.setBindGroup(0, this.bindGroups[this.ocean.parity]);
    pass.dispatchWorkgroups(Math.ceil(this._pendingCount / 64), 1, 1);
  }

  /** Encode zero-stall copy into ReadbackRing right after compute pass closes. */
  encodeCopy(encoder) {
    if (this._pendingCount <= 0) return;
    const copyBytes = Math.min(this._pendingCount, this.capacity) * 16;
    const copied = this.ring.encodeCopy(encoder, this.outBuf, 0, copyBytes);
    if (copied) {
      this._copySeq++;
      this._metaByFrame.set(this._copySeq, {
        frame: this.frame,
        count: this._pendingCount,
        tag: this._queuedTag,
        time: this._queuedTime,
      });
      this._needsSubmitKick = true;
    } else this.missed++;
  }

  /** Start mapping after submission. The render loop never waits for this. */
  async notifySubmitted() {
    if (!this._needsSubmitKick) return;
    this._needsSubmitKick = false;
    const seq = this._copySeq;
    try {
      if (await this.ring.onSubmitted()) return;
    } catch {
      // Reading the mapped range can reject even after mapAsync succeeded.
    }
    // Gelatin also returns false when a newer copy finished first. Ignore
    // superseded samples and callbacks invalidated by a cut or disposal.
    if (!this._metaByFrame.delete(seq) || seq < this.ring.latest().frame) return;
    this.mapFailures++;
    this.missed++;
  }

  dispose() {
    this.reset();
    this._needsSubmitKick = false;
    this.ring.dispose();
    this.metaBuf.destroy();
    this.ptsBuf.destroy();
    this.outBuf.destroy();
  }
}
