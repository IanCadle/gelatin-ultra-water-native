// Shared WebGPU 1.0 compute mipmap generator (2D, 2D-array, Cube; rgba16float & rgba8unorm)
// and IEEE-754 float32 -> float16 converter for filterable baseline WebGPU 1.0 textures.

const _f32 = new Float32Array(1);
const _u32 = new Uint32Array(_f32.buffer);

/** Convert a single finite JS number to IEEE-754 binary16 (uint16). */
export function floatToHalf(val) {
  _f32[0] = val;
  const x = _u32[0];
  const sign = (x >>> 16) & 0x8000;
  let exp = ((x >>> 23) & 0xff) - 112;
  let mant = x & 0x007fffff;
  if (exp <= 0) {
    if (exp < -10) return sign;
    mant = (mant | 0x00800000) >>> (1 - exp);
    return sign | ((mant + 0x00001000) >>> 13);
  }
  if (exp >= 31) return sign | 0x7bff; // clamp to finite half max (65504)
  return sign | (exp << 10) | ((mant + 0x00001000) >>> 13);
}

/** Pack a Float32Array into a Uint16Array of IEEE-754 half-floats. */
export function f32ToF16Array(src) {
  const out = new Uint16Array(src.length);
  for (let i = 0; i < src.length; i++) out[i] = floatToHalf(src[i]);
  return out;
}

// 4-mip workgroup-shared power-of-two downsampler (1 dispatch -> up to 4 mip levels, <= 4 storage textures, 4 KB workgroup SRAM).
function buildPow2MipWgsl(format) {
  return /* wgsl */`
struct MipInfo {
  srcW: u32,
  srcH: u32,
  mipCount: u32,
  layerCount: u32,
};

@group(0) @binding(0) var<uniform> u_mip: MipInfo;
@group(0) @binding(1) var srcTex: texture_2d_array<f32>;
@group(0) @binding(2) var dst1: texture_storage_2d_array<${format}, write>;
@group(0) @binding(3) var dst2: texture_storage_2d_array<${format}, write>;
@group(0) @binding(4) var dst3: texture_storage_2d_array<${format}, write>;
@group(0) @binding(5) var dst4: texture_storage_2d_array<${format}, write>;

var<workgroup> tile: array<vec4f, 256>;

fn loadSrc(p: vec2u, layer: u32) -> vec4f {
  let c = min(p, vec2u(u_mip.srcW - 1u, u_mip.srcH - 1u));
  return textureLoad(srcTex, vec2i(c), i32(layer), 0);
}

@compute @workgroup_size(16, 16, 1)
fn cs_mip_pow2(
  @builtin(workgroup_id) wid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
  @builtin(local_invocation_index) lidx: u32
) {
  let layer = wid.z;
  if (layer >= u_mip.layerCount) { return; }
  let w1 = max(u_mip.srcW >> 1u, 1u);
  let h1 = max(u_mip.srcH >> 1u, 1u);
  let p1 = wid.xy * 16u + lid.xy;
  let b0 = p1 * 2u;
  let c1 = 0.25 * (
    loadSrc(b0, layer) +
    loadSrc(b0 + vec2u(1u, 0u), layer) +
    loadSrc(b0 + vec2u(0u, 1u), layer) +
    loadSrc(b0 + vec2u(1u, 1u), layer)
  );
  if (p1.x < w1 && p1.y < h1) {
    textureStore(dst1, vec2i(p1), i32(layer), c1);
  }
  tile[lidx] = c1;
  workgroupBarrier();

  if (u_mip.mipCount >= 2u && (lid.x & 1u) == 0u && (lid.y & 1u) == 0u) {
    let i0 = lid.y * 16u + lid.x;
    let c2 = 0.25 * (tile[i0] + tile[i0 + 1u] + tile[i0 + 16u] + tile[i0 + 17u]);
    let p2 = wid.xy * 8u + (lid.xy >> vec2u(1u));
    let w2 = max(w1 >> 1u, 1u);
    let h2 = max(h1 >> 1u, 1u);
    if (p2.x < w2 && p2.y < h2) {
      textureStore(dst2, vec2i(p2), i32(layer), c2);
    }
    tile[i0] = c2;
  }
  workgroupBarrier();

  if (u_mip.mipCount >= 3u && (lid.x & 3u) == 0u && (lid.y & 3u) == 0u) {
    let i0 = lid.y * 16u + lid.x;
    let c3 = 0.25 * (tile[i0] + tile[i0 + 2u] + tile[i0 + 32u] + tile[i0 + 34u]);
    let p3 = wid.xy * 4u + (lid.xy >> vec2u(2u));
    let w3 = max(w2_calc(w1), 1u);
    let h3 = max(w2_calc(h1), 1u);
    if (p3.x < w3 && p3.y < h3) {
      textureStore(dst3, vec2i(p3), i32(layer), c3);
    }
    tile[i0] = c3;
  }
  workgroupBarrier();

  if (u_mip.mipCount >= 4u && (lid.x & 7u) == 0u && (lid.y & 7u) == 0u) {
    let i0 = lid.y * 16u + lid.x;
    let c4 = 0.25 * (tile[i0] + tile[i0 + 4u] + tile[i0 + 64u] + tile[i0 + 68u]);
    let p4 = wid.xy * 2u + (lid.xy >> vec2u(3u));
    let w4 = max(u_mip.srcW >> 4u, 1u);
    let h4 = max(u_mip.srcH >> 4u, 1u);
    if (p4.x < w4 && p4.y < h4) {
      textureStore(dst4, vec2i(p4), i32(layer), c4);
    }
  }
}

fn w2_calc(w1: u32) -> u32 { return max(w1 >> 2u, 1u); }
`;
}

// Single-step arbitrary-size 2D bilinear mip downsampler (handles NPOT planar reflection cleanly).
function buildNpotMipWgsl(format) {
  return /* wgsl */`
struct NpotMipInfo {
  dstW: u32,
  dstH: u32,
  pad0: u32,
  pad1: u32,
};

@group(0) @binding(0) var<uniform> u_npot: NpotMipInfo;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var srcSmp: sampler;
@group(0) @binding(3) var dstTex: texture_storage_2d<${format}, write>;

@compute @workgroup_size(8, 8, 1)
fn cs_mip_npot(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= u_npot.dstW || gid.y >= u_npot.dstH) { return; }
  let uv = (vec2f(gid.xy) + 0.5) / vec2f(f32(u_npot.dstW), f32(u_npot.dstH));
  let c = textureSampleLevel(srcTex, srcSmp, uv, 0.0);
  textureStore(dstTex, vec2i(gid.xy), c);
}
`;
}

export const MIP_POW2_F16_WGSL = buildPow2MipWgsl('rgba16float');
export const MIP_POW2_U8_WGSL = buildPow2MipWgsl('rgba8unorm');
export const MIP_NPOT_F16_WGSL = buildNpotMipWgsl('rgba16float');

export class MipGenerator {
  constructor(device) {
    this.device = device;
    this.sampler = device.createSampler({
      magFilter: 'linear', minFilter: 'linear',
      addressModeU: 'clamp-to-edge', addressModeV: 'clamp-to-edge',
    });
    this._pow2 = new Map();
    this._npot = new Map();
    this._dummies = new Map();
    this._plans = new WeakMap();
    this._buffers = [];
  }

  _getPow2(format) {
    let entry = this._pow2.get(format);
    if (!entry) {
      const code = format === 'rgba8unorm' ? MIP_POW2_U8_WGSL : MIP_POW2_F16_WGSL;
      const bgl = this.device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d-array' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format, viewDimension: '2d-array' } },
          { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format, viewDimension: '2d-array' } },
          { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format, viewDimension: '2d-array' } },
          { binding: 5, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format, viewDimension: '2d-array' } },
        ],
      });
      const pipeline = this.device.createComputePipeline({
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
        compute: { module: this.device.createShaderModule({ code }), entryPoint: 'cs_mip_pow2' },
      });
      entry = { bgl, pipeline };
      this._pow2.set(format, entry);
    }
    return entry;
  }

  _getNpot(format) {
    let entry = this._npot.get(format);
    if (!entry) {
      const code = format === 'rgba16float' ? MIP_NPOT_F16_WGSL : buildNpotMipWgsl(format);
      const bgl = this.device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
          { binding: 2, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
          { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format, viewDimension: '2d' } },
        ],
      });
      const pipeline = this.device.createComputePipeline({
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
        compute: { module: this.device.createShaderModule({ code }), entryPoint: 'cs_mip_npot' },
      });
      entry = { bgl, pipeline };
      this._npot.set(format, entry);
    }
    return entry;
  }

  _dummy(format, layers, slot = 0) {
    const key = `${format}:${layers}:${slot}`;
    let d = this._dummies.get(key);
    if (!d) {
      const tex = this.device.createTexture({
        size: [1, 1, layers], format,
        usage: GPUTextureUsage.STORAGE_BINDING,
      });
      d = { tex, view: tex.createView({ dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: layers, baseMipLevel: 0, mipLevelCount: 1 }) };
      this._dummies.set(key, d);
    }
    return d.view;
  }

  /** Pre-build cached bind groups for all mip steps of a power-of-two 2D / 2D-array / Cube texture. */
  preparePow2(texture, width, height, mipLevelCount, layers = 1, format = 'rgba16float') {
    if (mipLevelCount <= 1) return [];
    const { bgl, pipeline } = this._getPow2(format);
    const d1 = this._dummy(format, layers, 1);
    const d2 = this._dummy(format, layers, 2);
    const d3 = this._dummy(format, layers, 3);
    const steps = [];
    for (let base = 0; base < mipLevelCount - 1; base += 4) {
      const count = Math.min(4, mipLevelCount - 1 - base);
      const srcW = Math.max(1, width >> base);
      const srcH = Math.max(1, height >> base);
      const buf = this.device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      this.device.queue.writeBuffer(buf, 0, new Uint32Array([srcW, srcH, count, layers]));
      this._buffers.push(buf);
      const viewOf = (mip) => texture.createView({
        dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: layers, baseMipLevel: mip, mipLevelCount: 1,
      });
      const bg = this.device.createBindGroup({
        layout: bgl,
        entries: [
          { binding: 0, resource: { buffer: buf } },
          { binding: 1, resource: viewOf(base) },
          { binding: 2, resource: viewOf(base + 1) },
          { binding: 3, resource: count >= 2 ? viewOf(base + 2) : d1 },
          { binding: 4, resource: count >= 3 ? viewOf(base + 3) : d2 },
          { binding: 5, resource: count >= 4 ? viewOf(base + 4) : d3 },
        ],
      });
      const w1 = Math.max(1, srcW >> 1);
      const h1 = Math.max(1, srcH >> 1);
      steps.push({ pipeline, bg, wx: Math.ceil(w1 / 16), wy: Math.ceil(h1 / 16), wz: layers });
    }
    this._plans.set(texture, steps);
    return steps;
  }

  /** Pre-build cached bind groups for all mip steps of an arbitrary (NPOT) 2D texture. */
  prepareNpot2D(texture, width, height, mipLevelCount, format = 'rgba16float') {
    if (mipLevelCount <= 1) return [];
    const { bgl, pipeline } = this._getNpot(format);
    const steps = [];
    for (let m = 1; m < mipLevelCount; m++) {
      const dstW = Math.max(1, width >> m);
      const dstH = Math.max(1, height >> m);
      const buf = this.device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      this.device.queue.writeBuffer(buf, 0, new Uint32Array([dstW, dstH, 0, 0]));
      this._buffers.push(buf);
      const bg = this.device.createBindGroup({
        layout: bgl,
        entries: [
          { binding: 0, resource: { buffer: buf } },
          { binding: 1, resource: texture.createView({ dimension: '2d', baseMipLevel: m - 1, mipLevelCount: 1 }) },
          { binding: 2, resource: this.sampler },
          { binding: 3, resource: texture.createView({ dimension: '2d', baseMipLevel: m, mipLevelCount: 1 }) },
        ],
      });
      steps.push({ pipeline, bg, wx: Math.ceil(dstW / 8), wy: Math.ceil(dstH / 8), wz: 1 });
    }
    this._plans.set(texture, steps);
    return steps;
  }

  /** Encode a previously prepared mip plan onto an already-open GPUComputePassEncoder. */
  encode(pass, textureOrSteps) {
    const steps = Array.isArray(textureOrSteps) ? textureOrSteps : this._plans.get(textureOrSteps);
    if (!steps?.length) return;
    for (const s of steps) {
      pass.setPipeline(s.pipeline);
      pass.setBindGroup(0, s.bg);
      pass.dispatchWorkgroups(s.wx, s.wy, s.wz);
    }
  }

  dispose() {
    for (const b of this._buffers) b.destroy();
    this._buffers.length = 0;
    for (const d of this._dummies.values()) d.tex.destroy();
    this._dummies.clear();
  }
}
