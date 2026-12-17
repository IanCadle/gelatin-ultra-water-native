// Native WebGPU wave-driven caustics by area-ratio splatting (Evan Wallace):
// 4x MSAA additive splat onto rgba16float targets (storeOp: 'discard' on transient MSAA) +
// shared compute mipmap generation. Near: 512^2 (1.5 m in R), Deep: 256^2 (4 m in R, 10 m in G).
import { N, CASCADE_LENGTHS } from './OceanSim.js';
import { BOTH } from '../scene/waterVisibility.js';

const L = CASCADE_LENGTHS[2]; // 12 m
const ETA = 1 / 1.33;
const MAX_RATIO = 16;

const TARGETS = [
  { res: 512 },
  { res: 256 },
];

export const CAUSTIC_SLICES = [
  { depth: 1.5, target: 0, channel: 0, cells: 128, margin: 6 },
  { depth: 4.0, target: 1, channel: 0, cells: 64, margin: 7 },
  { depth: 10.0, target: 1, channel: 1, cells: 32, margin: 8 },
];

export const CAUSTICS_WGSL = /* wgsl */`
struct CausticUniforms {
  sunDir: vec4f,    // xyz = sunDir (towards sun), w = depth / L
  gridInfo: vec4f,  // x = cells, y = lod, z = margin, w = res
  maskRf: vec4f,    // xyz = rgb channel mask, w = unused
  flatOff: vec4f,   // xy = flat-water rf.xz / -rf.y precomputed on CPU
};

@group(0) @binding(0) var<uniform> u_c: CausticUniforms;
@group(0) @binding(1) var slopeArray: texture_2d_array<f32>;
@group(0) @binding(2) var linRepSmp: sampler;

struct CausticOut {
  @builtin(position) clip: vec4f,
  @location(0) oldPos: vec2f,
};

fn slopeBSpline(i: vec2f, cells: f32, lod: f32) -> vec2f {
  // The selected slope mip is exactly cells wide. Every vertex lies on a
  // texel centre, including the repeated margins. Fold the cubic weights
  // at compile time while keeping the original f32 order of operations.
  const f = vec2f(0.0);
  const f2 = f * f;
  const f3 = f2 * f;
  let w0 = (1.0 - 3.0 * f + 3.0 * f2 - f3) / 6.0;
  let w1 = (4.0 - 6.0 * f2 + 3.0 * f3) / 6.0;
  let w2 = (1.0 + 3.0 * f + 3.0 * f2 - 3.0 * f3) / 6.0;
  let w3 = f3 / 6.0;
  let g0 = w0 + w1;
  let g1 = w2 + w3;
  let h0 = (i - 0.5 + w1 / g0) / cells;
  let h1 = (i + 1.5 + w3 / g1) / cells;
  return g0.y * (
    g0.x * textureSampleLevel(slopeArray, linRepSmp, h0, 2, lod).xy +
    g1.x * textureSampleLevel(slopeArray, linRepSmp, vec2f(h1.x, h0.y), 2, lod).xy
  ) + g1.y * (
    g0.x * textureSampleLevel(slopeArray, linRepSmp, vec2f(h0.x, h1.y), 2, lod).xy +
    g1.x * textureSampleLevel(slopeArray, linRepSmp, h1, 2, lod).xy
  );
}

@vertex
fn vs_caustics(@location(0) pos: vec2f) -> CausticOut {
  let cells = u_c.gridInfo.x;
  let lod = u_c.gridInfo.y;
  let margin = u_c.gridInfo.z;
  let res = u_c.gridInfo.w;
  let sun = u_c.sunDir.xyz;

  let i = pos + 0.5 * cells;
  let t = (i + 0.5) / cells;
  let s = slopeBSpline(i, cells, lod);
  let r = refract(-sun, normalize(vec3f(-s.x, 1.0, -s.y)), ${ETA.toPrecision(9)});
  var d = (r.xz / max(-r.y, 0.05) - u_c.flatOff.xy) * u_c.sunDir.w;
  d = clamp(d, vec2f(-margin), vec2f(margin));
  let landed = t + d;
  // WebGPU clip Y=+1 is row 0 (uv.y=0), matching entryXZ / 12 sampling registration
  return CausticOut(vec4f(landed.x * 2.0 - 1.0, 1.0 - landed.y * 2.0, 0.0, 1.0), t * res);
}

@fragment
fn fs_caustics(i: CausticOut) -> @location(0) vec4f {
  let a = dpdx(i.oldPos);
  let b = dpdy(i.oldPos);
  let ratio = min(abs(a.x * b.y - a.y * b.x), ${MAX_RATIO.toFixed(1)});
  return vec4f(u_c.maskRf.rgb * ratio, 0.0);
}
`;

export function buildCausticGrid({ cells, margin }) {
  const lod = Math.log2(N / cells);
  if (!Number.isInteger(cells) || !Number.isInteger(lod) || lod < 0 || !Number.isInteger(margin) || margin < 0) {
    throw new RangeError('Caustic grid must align with an ocean slope mip');
  }
  const span = cells + 2 * margin;
  const cols = span + 1;
  const verts = new Float32Array(cols * cols * 2);
  let p = 0;
  for (let y = 0; y <= span; y++) {
    for (let x = 0; x <= span; x++) {
      verts[p++] = x - span * 0.5;
      verts[p++] = y - span * 0.5;
    }
  }
  const indices = new Uint32Array(span * span * 6);
  let k = 0;
  // Keep shared vertices close enough to reuse the four filtered taps.
  const tile = 8;
  for (let row = 0; row < span; row += tile) {
    for (let col = 0; col < span; col += tile) {
      const yEnd = Math.min(row + tile, span), xEnd = Math.min(col + tile, span);
      for (let y = row; y < yEnd; y++) for (let x = col; x < xEnd; x++) {
        const a = y * cols + x, b = a + 1, c = a + cols, d = c + 1;
        // The diagonal determines where the folded caustic cusps meet.
        indices[k++] = c; indices[k++] = a; indices[k++] = d;
        indices[k++] = a; indices[k++] = b; indices[k++] = d;
      }
    }
  }
  return { verts, indices, lod };
}

export class WaveCaustics {
  constructor(device, ocean, mipgen, samplers) {
    this.device = device;
    this.ocean = ocean;
    this.mipgen = mipgen;
    this.flat = false;

    const bgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 2, visibility: GPUShaderStage.VERTEX, sampler: { type: 'filtering' } },
      ],
    });
    const mod = device.createShaderModule({ code: CAUSTICS_WGSL });
    this.pipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
      vertex: {
        module: mod,
        entryPoint: 'vs_caustics',
        buffers: [{ arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }] }],
      },
      fragment: {
        module: mod,
        entryPoint: 'fs_caustics',
        targets: [{
          format: 'rgba16float',
          blend: {
            color: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
            alpha: { srcFactor: 'one', dstFactor: 'one', operation: 'add' },
          },
        }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      multisample: { count: 4 },
    });

    // Resolved mipmapped rgba16float targets + transient 4x MSAA render targets (storeOp: 'discard')
    this.targets = TARGETS.map(({ res }, idx) => {
      const mipCount = Math.floor(Math.log2(res)) + 1;
      const tex = device.createTexture({
        size: [res, res, 1],
        mipLevelCount: mipCount,
        format: 'rgba16float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
        label: idx === 0 ? 'uw-caustics-near' : 'uw-caustics-deep',
      });
      const msaaTex = device.createTexture({
        size: [res, res, 1],
        sampleCount: 4,
        format: 'rgba16float',
        usage: GPUTextureUsage.RENDER_ATTACHMENT,
        label: idx === 0 ? 'uw-caustics-near-msaa' : 'uw-caustics-deep-msaa',
      });
      const mipPlan = mipgen.preparePow2(tex, res, res, mipCount, 1, 'rgba16float');
      return {
        res,
        mipCount,
        tex,
        msaaTex,
        msaaView: msaaTex.createView(),
        mip0View: tex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }),
        view: tex.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: mipCount }),
        mipPlan,
      };
    });

    this.slices = CAUSTIC_SLICES.map((s) => {
      const { verts, indices, lod } = buildCausticGrid(s);
      const vb = device.createBuffer({ size: verts.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(vb, 0, verts);
      const ib = device.createBuffer({ size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(ib, 0, indices);
      const uBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const uF32 = new Float32Array(16);
      uF32[4] = s.cells;
      uF32[5] = lod;
      uF32[6] = (s.margin - 1) / s.cells;
      uF32[7] = TARGETS[s.target].res;
      uF32[8 + s.channel] = 1.0;
      const bg = device.createBindGroup({
        layout: bgl,
        entries: [
          { binding: 0, resource: { buffer: uBuf } },
          { binding: 1, resource: ocean.currentSlopeView },
          { binding: 2, resource: samplers.linRep },
        ],
      });
      return { ...s, vb, ib, indexCount: indices.length, uBuf, uF32, bg };
    });

    this.nearView = this.targets[0].view;
    this.deepView = this.targets[1].view;
    this._needsMipgen = false;

    // Seed initial flat 1.0 state
    const enc = device.createCommandEncoder();
    this.encodeRender(enc, [0, -1, 0], BOTH);
    const cp = enc.beginComputePass();
    this.encodeMips(cp);
    cp.end();
    device.queue.submit([enc.finish()]);
  }

  /** Draw only depth bands with visible receivers. Shafts use both. */
  encodeRender(encoder, sunDir, mask = BOTH, timer = null) {
    const up = sunDir[1] > 0;
    // Clear both targets on sunset so a newly visible band also stays neutral.
    if (!up) mask = this.flat ? 0 : BOTH;
    this._needsMipgen = mask;
    if (!mask) return;
    this.flat = !up;

    if (up && (sunDir[0] !== this.lastX || sunDir[1] !== this.lastY || sunDir[2] !== this.lastZ)) {
      this.lastX = sunDir[0]; this.lastY = sunDir[1]; this.lastZ = sunDir[2];
      const len = Math.hypot(this.lastX, this.lastY, this.lastZ) || 1;
      const sx = this.lastX / len, sy = this.lastY / len, sz = this.lastZ / len;
      const k = 1 - ETA * ETA * Math.max(0, 1 - sy * sy);
      const rfy = Math.max(Math.sqrt(Math.max(k, 0)), 0.05);
      const flatX = (-ETA * sx) / rfy;
      const flatZ = (-ETA * sz) / rfy;
      for (const s of this.slices) {
        s.uF32[0] = sx; s.uF32[1] = sy; s.uF32[2] = sz; s.uF32[3] = s.depth / L;
        s.uF32[12] = flatX; s.uF32[13] = flatZ;
        this.device.queue.writeBuffer(s.uBuf, 0, s.uF32);
      }
    }

    const clearVal = up ? { r: 0, g: 0, b: 0, a: 1 } : { r: 1, g: 1, b: 1, a: 1 };
    for (let ti = 0; ti < this.targets.length; ti++) {
      if (!(mask & (1 << ti))) continue;
      const t = this.targets[ti];
      const pass = encoder.beginRenderPass({
        timestampWrites: timer?.writes('caustics'),
        colorAttachments: [{
          view: t.msaaView,
          resolveTarget: t.mip0View,
          clearValue: clearVal,
          loadOp: 'clear',
          storeOp: 'discard',
        }],
      });
      if (up) {
        pass.setPipeline(this.pipeline);
        for (const s of this.slices) {
          if (s.target !== ti) continue;
          pass.setBindGroup(0, s.bg);
          pass.setVertexBuffer(0, s.vb);
          pass.setIndexBuffer(s.ib, 'uint32');
          pass.drawIndexed(s.indexCount);
        }
      }
      pass.end();
    }
  }

  /** Encode mipmap pyramid for both caustics targets inside the shared mipgen compute pass. */
  encodeMips(computePass) {
    if (!this._needsMipgen) return;
    for (let i = 0; i < this.targets.length; i++) {
      if (this._needsMipgen & (1 << i)) this.mipgen.encode(computePass, this.targets[i].mipPlan);
    }
    this._needsMipgen = 0;
  }

  dispose() {
    for (const t of this.targets) { t.tex.destroy(); t.msaaTex.destroy(); }
    for (const s of this.slices) { s.vb.destroy(); s.ib.destroy(); s.uBuf.destroy(); }
  }
}
