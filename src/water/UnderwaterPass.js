// Native WebGPU Underwater Compute Sub-Passes (merged into the frame's single postProcess compute pass!):
//   - cs_uw_lens (64x36): depth just inside the near plane for the meniscus line
//   - cs_uw_shafts (half-res): 24-step raymarched god-rays through live wave caustics + sun/floater shadows
// Works seamlessly with Reversed-Z depth AND negative-alpha water underside distance encoding!
import {
  WATER_UNIFORMS_WGSL,
  SHORE_FUNCS_WGSL,
  WATER_FUNCS_WGSL,
  CAUSTICS_SAMPLE_WGSL,
  SHADOW_SAMPLING_WGSL,
} from './waterWgsl.js';

const LENS_W = 64, LENS_H = 36;

export const UW_LENS_WGSL = /* wgsl */`
${WATER_UNIFORMS_WGSL}

@group(0) @binding(0) var<uniform> u_w: WaterShared;
@group(0) @binding(1) var linRepSmp: sampler;
@group(0) @binding(2) var linClampSmp: sampler;
@group(0) @binding(3) var dispArray: texture_2d_array<f32>;
@group(0) @binding(4) var shoreTex: texture_2d<f32>;
@group(0) @binding(5) var travelTex: texture_2d<f32>;
@group(0) @binding(6) var surfTex: texture_2d<f32>;
@group(0) @binding(7) var dstLens: texture_storage_2d<rgba16float, write>;
@group(0) @binding(8) var rockField: texture_2d_array<f32>;
@group(0) @binding(9) var<storage, read_write> lensWet: atomic<u32>;

${SHORE_FUNCS_WGSL}
${WATER_FUNCS_WGSL}

// Invert horizontal displacement at the footprint used by vs_ocean.
// Even when every FFT tap selects mip zero, the signed LOD controls the
// breaker pitch. A constant zero LOD can move the waterline by over 10 cm.
fn lensHeight(q: vec2f) -> f32 {
  var p = q;
  var previous = vec2f(0.0);
  var cell = 0.0;
  var d = vec3f(0.0);
  for (var i = 0; i < 8; i++) {
    cell = max(distance(p, u_w.camPosTime.xz), u_w.waveDampGrid.z) * u_w.waveDampGrid.w;
    let lod = log2(max(vec3f(cell * N_TEX) / u_w.cascadeLengths.xyz, vec3f(1e-4))) + 1.0;
    d = waterDisplacement(p, lod);
    let residual = (q - p) - d.xz;
    if (dot(residual, residual) < 9e-8) { break; }
    // Follow each ordinary step with a bounded secant correction.
    // This damps the oscillation of the inverse on steep wave faces.
    var stepSize = 1.0;
    if ((i & 1) != 0) {
      let denom = max(dot(previous, previous - residual), 1e-10);
      stepSize = clamp(dot(previous, previous) / denom, 0.45, 1.5);
    }
    previous = residual;
    p += stepSize * residual;
  }
  return d.y + wakeWave(wakeCoords(q), cell).x;
}

@compute @workgroup_size(8, 8, 1)
fn cs_uw_lens(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${LENS_W}u || gid.y >= ${LENS_H}u) { return; }
  let uv = (vec2f(gid.xy) + 0.5) / vec2f(${LENS_W}.0, ${LENS_H}.0);
  // WebGPU Reversed-Z near plane is ndcZ = 1.0, Y-down UV -> ndcY = 1.0 - uv.y * 2.0
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let v = u_w.invProjMat * vec4f(ndc, 1.0, 1.0);
  let viewNear = v.xyz / max(abs(v.w), 1e-6) * select(1.0, -1.0, v.w < 0.0);
  // A ray crossing the visible surface already has an explicit side tag.
  // Probe untagged rays 12 mm inside the frustum to overlap the tagged
  // region despite polar triangle and lens texture interpolation error.
  let nearW = (u_w.camWorld * vec4f(viewNear * 1.1, 1.0)).xyz;
  let depth = lensHeight(nearW.xz) - nearW.y;
  // Keep a 1 mm margin around zero. One wet sample anywhere on the
  // near plane retains the entire shaft map, including all filter taps.
  if (u_w.camFwdSide.w < -0.5 && !(depth <= -0.001)) { atomicStore(&lensWet, 1u); }
  textureStore(dstLens, vec2i(gid.xy), vec4f(depth, 0.0, 0.0, 1.0));
}
`;

export const UW_SHAFTS_WGSL = /* wgsl */`
${WATER_UNIFORMS_WGSL}

@group(0) @binding(0) var<uniform> u_w: WaterShared;
@group(0) @binding(1) var linRepSmp: sampler;
@group(0) @binding(2) var cmpSmp: sampler_comparison;
@group(0) @binding(3) var causticsNearTex: texture_2d<f32>;
@group(0) @binding(4) var causticsDeepTex: texture_2d<f32>;
@group(0) @binding(5) var sunShadowTex: texture_depth_2d;
@group(0) @binding(6) var floatShadowTex: texture_depth_2d;
@group(0) @binding(7) var hdrColorTex: texture_2d<f32>;
@group(0) @binding(8) var sceneDepthTex: texture_depth_2d;
@group(0) @binding(9) var dstShafts: texture_storage_2d<rgba16float, write>;
@group(0) @binding(10) var<storage, read> lensWet: u32;

${CAUSTICS_SAMPLE_WGSL}
${SHADOW_SAMPLING_WGSL}

@compute @workgroup_size(8, 8, 1)
fn cs_uw_shafts(@builtin(global_invocation_id) gid: vec3u) {
  // Front-only water cannot write negative alpha. If every lens texel
  // is dry, bilinear filtering stays dry and cs_uw_apply never reads
  // shafts. Fully submerged frames skip the lens and must ignore the flag.
  if (u_w.camFwdSide.w < -0.5 && u_w.underFlags.x == 0.0 && lensWet == 0u) { return; }
  let outDim = textureDimensions(dstShafts);
  if (gid.x >= outDim.x || gid.y >= outDim.y) { return; }
  let uv = (vec2f(gid.xy) + 0.5) / vec2f(outDim);
  let fullDim = vec2i(textureDimensions(sceneDepthTex, 0));
  let px = clamp(vec2i(uv * vec2f(fullDim)), vec2i(0), fullDim - vec2i(1));

  let alpha = textureLoad(hdrColorTex, px, 0).a;

  // Reconstruct view ray direction (Reversed-Z)
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let vFar = u_w.invProjMat * vec4f(ndc, 0.0, 1.0);
  let viewDir = normalize(vFar.xyz / max(abs(vFar.w), 1e-6) * select(1.0, -1.0, vFar.w < 0.0));
  let dir = normalize((u_w.camWorld * vec4f(viewDir, 0.0)).xyz);

  var dist = 1e5;
  if (alpha < 0.0) {
    dist = -alpha;
  } else if (alpha > 0.0 && alpha < 0.55) {
    dist = alpha * 100.0;
  } else {
    let z = textureLoad(sceneDepthTex, px, 0);
    if (z > 1e-6) {
      let vHit = u_w.invProjMat * vec4f(ndc, z, 1.0);
      let hp = vHit.xyz / max(abs(vHit.w), 1e-6) * select(1.0, -1.0, vHit.w < 0.0);
      dist = length(hp);
    }
  }

  let camPos = u_w.camPosTime.xyz;
  let absorption = u_w.absorptionSkyLod.xyz;
  let sigT = absorption + vec3f(u_w.underParams.x);
  let sunDir = u_w.sunDirBias.xyz;
  let rs = refract(-sunDir, vec3f(0.0, 1.0, 0.0), 1.0 / 1.33);
  var acc = vec3f(0.0);
  // A rising ray from sea level or above breaks on its first sample.
  // Still write the geometry depth for the bilateral reconstruction.
  if (rs.y < -0.05 && (camPos.y < 0.0 || dir.y < 0.0)) {
    let range = min(dist, u_w.underParams.z);
    let STEPS = 24;
    let stepL = range / f32(STEPS);
    let fragCoordYUp = vec2f(f32(gid.x) + 0.5, f32(outDim.y - 1u - gid.y) + 0.5);
    let jit = fract(52.9829189 * fract(dot(fragCoordYUp, vec2f(0.06711056, 0.00583715))) + u_w.underFlags.y * 0.618034);
    let mu = dot(dir, -rs);
    let g = 0.7;
    let phase = (1.0 - g * g) / (4.0 * PI * pow(max(1.0 + g * g - 2.0 * g * mu, 0.01), 1.5)) + 0.04;
    let dbase = dir.xz - (rs.xz / rs.y) * dir.y;
    let lod = max(log2(max(length(dbase) * stepL * CAUSTIC_TEXELS_PER_M, 1.0)), 1.0);
    // Both the view and refracted sun distances vary linearly along
    // this ray. Integrate Beer-Lambert extinction by a geometric sequence
    // instead of evaluating three exponentials in each of the 24 steps.
    let pathStep = stepL * (1.0 + dir.y / rs.y);
    let tau = sigT * pathStep;
    let stepT = exp(-tau);
    // The jitter moves the shadow and caustic probes, not the energy
    // of an entire column of uniformly lit water. Integrate extinction
    // over the segment once. For near-zero optical thickness use the
    // endpoint mean to avoid cancellation, including a ray along the sun.
    let thin = abs(tau) < vec3f(.008);
    let meanT = select((1.0 - stepT) / select(tau, vec3f(1.0), thin),
                       .5 * (1.0 + stepT), thin);
    var beamT = exp(-sigT * (camPos.y / rs.y)) * meanT;
    for (var i = 0; i < STEPS; i++) {
      let s = (f32(i) + jit) * stepL;
      let p = camPos + dir * s;
      let pd = -p.y;
      if (pd <= 0.0 && dir.y >= 0.0) { break; }
      let transmission = beamT;
      beamT *= stepT;
      if (pd <= 0.0) { continue; }
      let entry = p.xz + (rs.xz / rs.y) * pd;
      let lit = sampleCombinedShadow(vec3f(entry.x, 0.0, entry.y));
      if (lit == 0.0) { continue; }
      acc += waveCaustic(entry, pd, lod) * lit * transmission * smoothstep(0.0, 0.6, pd);
    }
    acc *= phase * stepL;
  }
  textureStore(dstShafts, vec2i(gid.xy), vec4f(acc, min(dist, 65000.0)));
}
`;

export class UnderwaterPass {
  constructor(device, sharedBuf, ocean, shore, caustics, shadows, samplers) {
    this.device = device;
    this.ocean = ocean;
    this.params = { scattering: 0.03, shafts: 2, shaftRange: 40, meniscus: 0.5 };
    this.frameMod64 = 0;

    const USAGE = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING;
    this.lensTex = device.createTexture({ size: [LENS_W, LENS_H, 1], format: 'rgba16float', usage: USAGE, label: 'uw-lens' });
    this.lensView = this.lensTex.createView();
    this.lensWet = device.createBuffer({ label: 'uw-lens-wet', size: 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.shaftTex = null;
    this.shaftView = null;
    this.shaftW = 1;
    this.shaftH = 1;

    const lBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
        { binding: 8, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 9, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    this.lensPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [lBgl] }),
      compute: { module: device.createShaderModule({ code: UW_LENS_WGSL }), entryPoint: 'cs_uw_lens' },
    });
    this.lensBg = [0, 1].map((p) => device.createBindGroup({
      layout: lBgl,
      entries: [
        { binding: 0, resource: { buffer: sharedBuf } },
        { binding: 1, resource: samplers.linRep },
        { binding: 2, resource: samplers.linClamp },
        { binding: 3, resource: ocean.dispViews[p] },
        { binding: 4, resource: shore.texture },
        { binding: 5, resource: shore.travel },
        { binding: 6, resource: shore.surf },
        { binding: 7, resource: this.lensView },
        { binding: 8, resource: shore.rockField },
        { binding: 9, resource: { buffer: this.lensWet } },
      ],
    }));

    this.sBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'comparison' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'depth', viewDimension: '2d' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'depth', viewDimension: '2d' } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 8, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'depth', viewDimension: '2d' } },
        { binding: 9, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
        { binding: 10, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
      ],
    });
    this.shaftPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.sBgl] }),
      compute: { module: device.createShaderModule({ code: UW_SHAFTS_WGSL }), entryPoint: 'cs_uw_shafts' },
    });

    this._sharedBuf = sharedBuf;
    this._caustics = caustics;
    this._shadows = shadows;
    this._samplers = samplers;
    this._shaftBg = null;
    this._shaftKey = [null, null, null];
    this.setSize(64, 64);
  }

  setSize(w, h) {
    const sw = Math.max(1, Math.ceil(w / 2)), sh = Math.max(1, Math.ceil(h / 2));
    if (this.shaftTex && sw === this.shaftW && sh === this.shaftH) return;
    this.shaftTex?.destroy();
    this.shaftW = sw;
    this.shaftH = sh;
    this.shaftTex = this.device.createTexture({
      size: [sw, sh, 1], format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
      label: 'uw-shafts',
    });
    this.shaftView = this.shaftTex.createView();
    this._shaftBg = null;
  }

  /** Encode lens depth + half-res god-rays inside the shared postProcess compute pass. */
  encodeCompute(pass, hdrColorView, resolvedDepthView, nearSurface, fullSubmerged) {
    if (!nearSurface) return;
    this.frameMod64 = (this.frameMod64 + 1) & 63;
    if (!fullSubmerged) {
      pass.setPipeline(this.lensPipe);
      pass.setBindGroup(0, this.lensBg[this.ocean.parity]);
      pass.dispatchWorkgroups(Math.ceil(LENS_W / 8), Math.ceil(LENS_H / 8), 1);
    }
    if (this.params.shafts > 0 && hdrColorView && resolvedDepthView) {
      if (!this._shaftBg || this._shaftKey[0] !== hdrColorView || this._shaftKey[1] !== resolvedDepthView || this._shaftKey[2] !== this.shaftView) {
        this._shaftKey = [hdrColorView, resolvedDepthView, this.shaftView];
        this._shaftBg = this.device.createBindGroup({
          layout: this.sBgl,
          entries: [
            { binding: 0, resource: { buffer: this._sharedBuf } },
            { binding: 1, resource: this._samplers.linRep },
            { binding: 2, resource: this._samplers.cmp },
            { binding: 3, resource: this._caustics.nearView },
            { binding: 4, resource: this._caustics.deepView },
            { binding: 5, resource: this._shadows.sunDepthView },
            { binding: 6, resource: this._shadows.floatDepthView },
            { binding: 7, resource: hdrColorView },
            { binding: 8, resource: resolvedDepthView },
            { binding: 9, resource: this.shaftView },
            { binding: 10, resource: { buffer: this.lensWet } },
          ],
        });
      }
      pass.setPipeline(this.shaftPipe);
      pass.setBindGroup(0, this._shaftBg);
      pass.dispatchWorkgroups(Math.ceil(this.shaftW / 8), Math.ceil(this.shaftH / 8), 1);
    }
  }

  dispose() {
    this.lensTex.destroy();
    this.lensWet.destroy();
    this.shaftTex?.destroy();
  }
}
