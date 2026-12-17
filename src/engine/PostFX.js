// Native WebGPU Fused PostFX + Underwater Composite (17 legacy passes -> 2 passes!):
// Pass A (1 GPUComputePassEncoder, stage: 'postProcess'):
//   1. Underwater lens + half-res god-rays + apply (when nearSurface, else direct HDR input)
//   2. Parallel 128x128 R2-jittered Auto-Exposure metering & temporal EMA adaptation
//   3. Exact 6-level CoD AW 13-tap Karis-per-group downsample + 5x 9-tap additive tent upsample Bloom
// Pass B (1 RenderPass, stage: 'postProcess'):
//   Fused Exposure + Lens Droplets & Sliding Streaks + Bloom + Exact Ultra-Water Rec2020 AgX
//   (contrast=1.12, saturation=1.3) + Vignette 0.08 + IEC sRGB + TPDF dither!
import { WATER_UNIFORMS_WGSL } from '../water/waterWgsl.js';

const BLOOM_LEVELS = 6;

export const POST_UW_APPLY_WGSL = /* wgsl */`
${WATER_UNIFORMS_WGSL}

@group(0) @binding(0) var<uniform> u_w: WaterShared;
@group(0) @binding(1) var linClampSmp: sampler;
@group(0) @binding(2) var srcHdr: texture_2d<f32>;
@group(0) @binding(3) var sceneDepthTex: texture_depth_2d;
@group(0) @binding(4) var lensTex: texture_2d<f32>;
@group(0) @binding(5) var shaftsTex: texture_2d<f32>;
@group(0) @binding(6) var skyCube: texture_cube<f32>;
@group(0) @binding(7) var dstHdr: texture_storage_2d<rgba16float, write>;

fn isFront(a: f32) -> f32 { return step(1.5, a); }
fn isBack(a: f32) -> f32 { return select(0.0, 1.0, a < 0.0); }

fn sampleShaftsBilateral(uv: vec2f, dist: f32) -> vec3f {
  let hs = vec2f(textureDimensions(shaftsTex, 0));
  let st = uv * hs - 0.5;
  let f = fract(st);
  let i0 = vec2i(floor(st));
  let maxI = vec2i(hs) - vec2i(1);
  var sum = vec3f(0.0);
  var wsum = 1e-5;
  for (var k = 0; k < 4; k++) {
    let o = vec2i(k & 1, k >> 1);
    let t = textureLoad(shaftsTex, clamp(i0 + o, vec2i(0), maxI), 0);
    let wx = select(1.0 - f.x, f.x, o.x == 1);
    let wy = select(1.0 - f.y, f.y, o.y == 1);
    let w = wx * wy / (1e-3 + abs(t.a - dist) / max(dist, 0.5));
    sum += t.rgb * w;
    wsum += w;
  }
  return sum / wsum;
}

@compute @workgroup_size(8, 8, 1)
fn cs_uw_apply(@builtin(global_invocation_id) gid: vec3u) {
  let dim = textureDimensions(dstHdr);
  if (gid.x >= dim.x || gid.y >= dim.y) { return; }
  let uv0 = (vec2f(gid.xy) + 0.5) / vec2f(dim);
  let src = textureLoad(srcHdr, vec2i(gid.xy), 0);

  // Fast pass-through copy when camera is well above water
  if (u_w.underFlags.z < 0.5 || (u_w.camFwdSide.w < -0.5 && src.a >= 1.5)) {
    textureStore(dstHdr, vec2i(gid.xy), vec4f(src.rgb, 1.0));
    return;
  }

  let full = u_w.underFlags.x > 0.5;
  var d = u_w.underFlags.x;
  if (!full) { d = textureSampleLevel(lensTex, linClampSmp, uv0, 0.0).r; }
  let under = isBack(src.a) > 0.5 || (isFront(src.a) < 0.5 && d > 0.0);

  var meniscus = 1.0;
  // Outside the transition or without a water-face tag, the weight below
  // is exactly zero. Keep the same four taps wherever it can be nonzero.
  if (!full && abs(d) < 0.35 && (src.a >= 1.5 || src.a < 0.0)) {
    let px = 2.0 / vec2f(dim);
    var fSum = 0.0;
    var bSum = 0.0;
    let offs = array<vec2f, 4>(vec2f(px.x, 0.0), vec2f(-px.x, 0.0), vec2f(0.0, px.y), vec2f(0.0, -px.y));
    for (var k = 0; k < 4; k++) {
      let a = textureSampleLevel(srcHdr, linClampSmp, clamp(uv0 + offs[k], vec2f(0.001), vec2f(0.999)), 0.0).a;
      fSum += isFront(a);
      bSum += isBack(a);
    }
    meniscus -= u_w.underParams.w * max(isFront(src.a) * min(bSum, 1.0), isBack(src.a) * min(fSum, 1.0))
              * smoothstep(0.35, 0.1, abs(d));
  }

  if (!under) {
    textureStore(dstHdr, vec2i(gid.xy), vec4f(src.rgb * meniscus, 1.0));
    return;
  }
  d = max(d, 0.0);

  // WebGPU Y-down UV: map to upstream Y-up wobble phase (1.0 - uv0.y) and negate dy offset!
  let tTime = u_w.camPosTime.w;
  let uvYUp = 1.0 - uv0.y;
  let uv = clamp(uv0 + vec2f(sin(uvYUp * 37.0 + tTime * 1.9), -cos(uv0.x * 29.0 + tTime * 1.6)) * 0.0012, vec2f(0.001), vec2f(0.999));
  let pxI = clamp(vec2i(uv * vec2f(dim)), vec2i(0), vec2i(dim) - vec2i(1));
  var col = textureSampleLevel(srcHdr, linClampSmp, uv, 0.0).rgb;
  let tagA = textureLoad(srcHdr, pxI, 0).a;

  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let vFar = u_w.invProjMat * vec4f(ndc, 0.0, 1.0);
  let viewDir = normalize(vFar.xyz / max(abs(vFar.w), 1e-6) * select(1.0, -1.0, vFar.w < 0.0));
  let dir = normalize((u_w.camWorld * vec4f(viewDir, 0.0)).xyz);

  var dist = 1e5;
  if (tagA < 0.0) {
    dist = -tagA;
  } else if (tagA > 0.0 && tagA < 0.55) {
    dist = tagA * 100.0;
  } else {
    let z = textureLoad(sceneDepthTex, pxI, 0);
    if (z > 1e-6) {
      let vHit = u_w.invProjMat * vec4f(ndc, z, 1.0);
      let hp = vHit.xyz / max(abs(vHit.w), 1e-6) * select(1.0, -1.0, vHit.w < 0.0);
      dist = length(hp);
    }
  }

  let absorption = u_w.absorptionSkyLod.xyz;
  let sigT = absorption + vec3f(u_w.underParams.x);
  let ambient = textureSampleLevel(skyCube, linClampSmp, vec3f(0.0, 1.0, 0.0), u_w.absorptionSkyLod.w).rgb;
  let fogCol = u_w.scatterGlint.xyz * (ambient + u_w.sunColorFloatBias.xyz * max(u_w.sunDirBias.y, 0.0))
             * exp(-absorption * d * 0.5) * mix(0.55, 1.35, dir.y * 0.5 + 0.5);
  let T = exp(-sigT * dist);
  col = col * T + fogCol * (1.0 - T);
  if (u_w.underParams.y > 0.0) {
    col += u_w.sunColorFloatBias.xyz * sampleShaftsBilateral(uv, dist) * (u_w.underParams.x * u_w.underParams.y);
  }
  textureStore(dstHdr, vec2i(gid.xy), vec4f(col * meniscus, 1.0));
}
`;

// Give each 8x8 block of the 128x128 meter its own workgroup. The previous
// single workgroup issued 64 distant HDR samples per lane on one core.
export const POST_AUTO_EXPOSURE_WGSL = /* wgsl */`
struct ExpUniforms {
  jitter: vec2f,
  kUpDown: vec2f,  // x = adaptUp, y = adaptDown (>= 1.0 snaps)
  range: vec2f,    // x = minLog2Lum, y = maxLog2Lum
  pad: vec2f,
};

@group(0) @binding(0) var<uniform> u_exp: ExpUniforms;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var linSmp: sampler;
struct ExpState {
  current: vec4f, // The composite reads only these first 16 bytes.
  blocks: array<f32, 256>,
};
@group(0) @binding(3) var<storage, read_write> expState: ExpState;

var<workgroup> sums: array<f32, 256>;

@compute @workgroup_size(8, 8, 1)
fn cs_meter(
  @builtin(workgroup_id) block: vec3u,
  @builtin(global_invocation_id) gid: vec3u,
  @builtin(local_invocation_index) lidx: u32
) {
  let cell = vec2f(gid.xy);
  let uv = vec2f((cell.x + u_exp.jitter.x) * (1.0 / 128.0), 1.0 - (cell.y + u_exp.jitter.y) * (1.0 / 128.0));
  let c = max(textureSampleLevel(hdrTex, linSmp, uv, 0.0).rgb, vec3f(0.0));
  let l = clamp(dot(c, vec3f(0.2126, 0.7152, 0.0722)), 1e-4, 64.0);
  sums[lidx] = log2(l);
  workgroupBarrier();
  // Preserve the original row-major f32 addition order in each block.
  if (lidx == 0u) {
    var acc = 0.0;
    for (var j = 0u; j < 64u; j++) { acc += sums[j]; }
    expState.blocks[block.x + 16u * block.y] = acc * (1.0 / 64.0);
  }
}

@compute @workgroup_size(16, 16, 1)
fn cs_auto_exposure(@builtin(local_invocation_index) lidx: u32) {
  sums[lidx] = expState.blocks[lidx];
  workgroupBarrier();

  for (var stride = 128u; stride > 0u; stride >>= 1u) {
    if (lidx < stride) { sums[lidx] += sums[lidx + stride]; }
    workgroupBarrier();
  }

  if (lidx == 0u) {
    let tgtLog = clamp(sums[0] * (1.0 / 256.0), u_exp.range.x, u_exp.range.y);
    let prev = expState.current.x;
    let k = select(u_exp.kUpDown.y, u_exp.kUpDown.x, tgtLog > prev);
    var nextVal = select(prev + (tgtLog - prev) * k, tgtLog, k >= 1.0);
    if (!(nextVal >= -30.0 && nextVal <= 30.0)) { nextVal = tgtLog; }
    expState.current = vec4f(nextVal, 0.0, 0.0, 0.0);
  }
}
`;

// Exact CoD AW 13-tap Karis-per-group prefilter downsample (full -> 1/2 res)
export const POST_BLOOM_WGSL = /* wgsl */`
struct BloomPreUniforms {
  texelClamp: vec4f, // xy = source texel size (1/W, 1/H), z = clamp, w = unused
  curve: vec4f,      // threshold-knee, 2*knee, 0.25/knee, threshold
};

@group(0) @binding(0) var<uniform> u_bl: BloomPreUniforms;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var linSmp: sampler;
@group(0) @binding(3) var dstTex: texture_storage_2d<rgba16float, write>;

fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

fn preTap(uv: vec2f) -> vec3f {
  var c = max(textureSampleLevel(srcTex, linSmp, clamp(uv, vec2f(0.0), vec2f(1.0)), 0.0).rgb, vec3f(0.0));
  var l = max(luma(c), 1e-4);
  c *= min(1.0, u_bl.texelClamp.z / l);
  l = min(l, u_bl.texelClamp.z);
  let q = clamp(l - u_bl.curve.x, 0.0, u_bl.curve.y);
  return c * (max(u_bl.curve.z * q * q, l - u_bl.curve.w) / l);
}

fn karis(a: vec3f, b: vec3f, c: vec3f, d: vec3f, e: vec3f, f: vec3f,
         g: vec3f, h: vec3f, k: vec3f, j: vec3f, m: vec3f, n: vec3f, o: vec3f) -> vec4f {
  let g0 = (a + b + d + e) * 0.25;
  let g1 = (b + c + e + f) * 0.25;
  let g2 = (d + e + g + h) * 0.25;
  let g3 = (e + f + h + k) * 0.25;
  let g4 = (j + m + n + o) * 0.25;
  let w0 = 0.125 / (1.0 + luma(g0));
  let w1 = 0.125 / (1.0 + luma(g1));
  let w2 = 0.125 / (1.0 + luma(g2));
  let w3 = 0.125 / (1.0 + luma(g3));
  let w4 = 0.5   / (1.0 + luma(g4));
  let r = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
  return vec4f(r, 1.0);
}

// Odd source dimensions do not have a 2:1 grid. Preserve the fractional
// sample locations on resize rather than rounding the image to even sizes.
@compute @workgroup_size(8, 8, 1)
fn cs_bloom_prefilter(@builtin(global_invocation_id) gid: vec3u) {
  let dim = textureDimensions(dstTex);
  if (gid.x >= dim.x || gid.y >= dim.y) { return; }
  let uv = (vec2f(gid.xy) + 0.5) / vec2f(dim);
  let t = u_bl.texelClamp.xy;
  let r = karis(
    preTap(uv + vec2f(-2.0,  2.0) * t), preTap(uv + vec2f(0.0,  2.0) * t), preTap(uv + vec2f(2.0,  2.0) * t),
    preTap(uv + vec2f(-2.0,  0.0) * t), preTap(uv),                          preTap(uv + vec2f(2.0,  0.0) * t),
    preTap(uv + vec2f(-2.0, -2.0) * t), preTap(uv + vec2f(0.0, -2.0) * t), preTap(uv + vec2f(2.0, -2.0) * t),
    preTap(uv + vec2f(-1.0,  1.0) * t), preTap(uv + vec2f(1.0,  1.0) * t),
    preTap(uv + vec2f(-1.0, -1.0) * t), preTap(uv + vec2f(1.0, -1.0) * t)
  );
  textureStore(dstTex, vec2i(gid.xy), r);
}

// For a 2:1 reduction, adjacent outputs share all but one row/column of
// their 3x3 wide taps and 2x2 inner taps. Store the two lattices separately.
// 181 filtered samples per 8x8 tile, down from 832. Keep preTap in f32.
var<workgroup> wide: array<vec3f, 100>;
var<workgroup> inner: array<vec3f, 81>;

@compute @workgroup_size(8, 8, 1)
fn cs_bloom_prefilter_tiled(@builtin(global_invocation_id) gid: vec3u,
                            @builtin(local_invocation_id) lid: vec3u,
                            @builtin(local_invocation_index) lane: u32) {
  let dim = textureDimensions(dstTex);
  let origin = vec2f(gid.xy - lid.xy);
  for (var k = lane; k < 100u; k += 64u) {
    let p = origin + vec2f(f32(k % 10u), f32(k / 10u)) - 0.5;
    wide[k] = preTap(p / vec2f(dim));
  }
  for (var k = lane; k < 81u; k += 64u) {
    let p = origin + vec2f(f32(k % 9u), f32(k / 9u));
    inner[k] = preTap(p / vec2f(dim));
  }
  // Even the lanes outside the final partial tile contribute halo samples.
  workgroupBarrier();
  if (gid.x >= dim.x || gid.y >= dim.y) { return; }
  let a = lid.x + 10u * lid.y;
  let b = lid.x + 9u * lid.y;
  let r = karis(
    wide[a + 20u], wide[a + 21u], wide[a + 22u],
    wide[a + 10u], wide[a + 11u], wide[a + 12u],
    wide[a],       wide[a + 1u],  wide[a + 2u],
    inner[b + 9u], inner[b + 10u], inner[b], inner[b + 1u]
  );
  textureStore(dstTex, vec2i(gid.xy), r);
}
`;

// Exact CoD AW 13-tap dual-filter downsample (levels 1..5: 1/4 -> 1/64)
export const POST_BLOOM_DOWN_WGSL = /* wgsl */`
struct BloomStepUniforms {
  texel: vec4f, // xy = source texel size
};

@group(0) @binding(0) var<uniform> u_st: BloomStepUniforms;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var linSmp: sampler;
@group(0) @binding(3) var dstTex: texture_storage_2d<rgba16float, write>;

fn tap(uv: vec2f) -> vec3f {
  return textureSampleLevel(srcTex, linSmp, clamp(uv, vec2f(0.0), vec2f(1.0)), 0.0).rgb;
}

@compute @workgroup_size(8, 8, 1)
fn cs_bloom_down(@builtin(global_invocation_id) gid: vec3u) {
  let dim = textureDimensions(dstTex);
  if (gid.x >= dim.x || gid.y >= dim.y) { return; }
  let uv = (vec2f(gid.xy) + 0.5) / vec2f(dim);
  let t = u_st.texel.xy;
  let a = tap(uv + vec2f(-2.0,  2.0) * t);
  let b = tap(uv + vec2f( 0.0,  2.0) * t);
  let c = tap(uv + vec2f( 2.0,  2.0) * t);
  let d = tap(uv + vec2f(-2.0,  0.0) * t);
  let e = tap(uv);
  let f = tap(uv + vec2f( 2.0,  0.0) * t);
  let g = tap(uv + vec2f(-2.0, -2.0) * t);
  let h = tap(uv + vec2f( 0.0, -2.0) * t);
  let k = tap(uv + vec2f( 2.0, -2.0) * t);
  let j = tap(uv + vec2f(-1.0,  1.0) * t);
  let m = tap(uv + vec2f( 1.0,  1.0) * t);
  let n = tap(uv + vec2f(-1.0, -1.0) * t);
  let o = tap(uv + vec2f( 1.0, -1.0) * t);
  let g0 = (a + b + d + e) * 0.25;
  let g1 = (b + c + e + f) * 0.25;
  let g2 = (d + e + g + h) * 0.25;
  let g3 = (e + f + h + k) * 0.25;
  let g4 = (j + m + n + o) * 0.25;
  let r = g4 * 0.5 + (g0 + g1 + g2 + g3) * 0.125;
  textureStore(dstTex, vec2i(gid.xy), vec4f(r, 1.0));
}
`;

// Exact 9-tap 3x3 tent upsample added onto the finer pyramid level (levels 4..0 -> full 6-level additive sum!)
export const POST_BLOOM_UP_WGSL = /* wgsl */`
struct BloomStepUniforms {
  texel: vec4f, // xy = coarse source texel size
};

@group(0) @binding(0) var<uniform> u_st: BloomStepUniforms;
@group(0) @binding(1) var coarseTex: texture_2d<f32>;
@group(0) @binding(2) var baseTex: texture_2d<f32>;
@group(0) @binding(3) var linSmp: sampler;
@group(0) @binding(4) var dstTex: texture_storage_2d<rgba16float, write>;

fn ctap(uv: vec2f) -> vec3f {
  return textureSampleLevel(coarseTex, linSmp, clamp(uv, vec2f(0.0), vec2f(1.0)), 0.0).rgb;
}

@compute @workgroup_size(8, 8, 1)
fn cs_bloom_up(@builtin(global_invocation_id) gid: vec3u) {
  let dim = textureDimensions(dstTex);
  if (gid.x >= dim.x || gid.y >= dim.y) { return; }
  let uv = (vec2f(gid.xy) + 0.5) / vec2f(dim);
  let t = u_st.texel.xy;
  let s = ctap(uv + vec2f(-t.x, -t.y))
        + ctap(uv + vec2f( 0.0, -t.y)) * 2.0
        + ctap(uv + vec2f( t.x, -t.y))
        + ctap(uv + vec2f(-t.x,  0.0)) * 2.0
        + ctap(uv) * 4.0
        + ctap(uv + vec2f( t.x,  0.0)) * 2.0
        + ctap(uv + vec2f(-t.x,  t.y))
        + ctap(uv + vec2f( 0.0,  t.y)) * 2.0
        + ctap(uv + vec2f( t.x,  t.y));
  let base = textureLoad(baseTex, vec2i(gid.xy), 0).rgb;
  textureStore(dstTex, vec2i(gid.xy), vec4f(max(base + s * (1.0 / 16.0), vec3f(0.0)), 1.0));
}
`;

// Exact Ultra-Water PostFX Composite: Auto-Exposure + Lens Droplets + Bloom + Rec2020 AgX Look + Vignette + IEC sRGB + TPDF Dither!
export const POST_COMPOSITE_WGSL = /* wgsl */`
struct CompUniforms {
  expoParams: vec4f, // x = exposure, y = auto (0/1), z = keyValue, w = bloomStrength
  expoClamp: vec4f,  // x = minExp, y = maxExp, z = contrast, w = saturation
  dropParams: vec4f, // x = droplets (0..1), y = time, z = aspect, w = resY
  framePad: vec4f,   // x = frame (0..255)
};

@group(0) @binding(0) var<uniform> u_p: CompUniforms;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var bloomTex: texture_2d<f32>;
@group(0) @binding(3) var linSmp: sampler;
@group(0) @binding(4) var<storage, read> expState: array<vec4f, 1>;

struct PostOut {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) exposure: f32,
  @location(2) @interpolate(flat) streak0: vec4f,
  @location(3) @interpolate(flat) streak1: vec4f,
};

@vertex
fn vs_post(@builtin(vertex_index) v: u32) -> PostOut {
  let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u)) * 2.0 - 1.0;
  var o: PostOut;
  o.clip = vec4f(p, 0.0, 1.0);
  o.uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  // Compute frame-wide values at the three vertices of the screen triangle.
  o.exposure = u_p.expoParams.x;
  if (u_p.expoParams.y > 0.5) {
    o.exposure *= clamp(u_p.expoParams.z * exp2(-expState[0].x), u_p.expoClamp.x, u_p.expoClamp.y);
  }
  if (u_p.dropParams.x > 0.001) {
    o.streak0 = streakHead(0.0, 0.0625);
    o.streak1 = streakHead(1.0, 0.03125);
  }
  return o;
}

fn agxContrast(x: vec3f) -> vec3f {
  let x2 = x * x;
  let x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

fn agxUltraWater(cIn: vec3f, contrast: f32, saturation: f32) -> vec3f {
  let SRGB_TO_REC2020 = mat3x3f(
    vec3f(0.6274, 0.0691, 0.0164),
    vec3f(0.3293, 0.9195, 0.0880),
    vec3f(0.0433, 0.0113, 0.8956)
  );
  let REC2020_TO_SRGB = mat3x3f(
    vec3f(1.6605, -0.1246, -0.0182),
    vec3f(-0.5876, 1.1329, -0.1006),
    vec3f(-0.0728, -0.0083, 1.1187)
  );
  let AGX_INSET = mat3x3f(
    vec3f(0.856627153315983, 0.137318972929847, 0.11189821299995),
    vec3f(0.0951212405381588, 0.761241990602591, 0.0767994186031903),
    vec3f(0.0482516061458583, 0.101439036467562, 0.811302368396859)
  );
  let AGX_OUTSET = mat3x3f(
    vec3f(1.1271005818144368, -0.1413297634984383, -0.14132976349843826),
    vec3f(-0.11060664309660323, 1.157823702216272, -0.11060664309660294),
    vec3f(-0.016493938717834573, -0.016493938717834257, 1.2519364065950405)
  );
  var c = AGX_INSET * (SRGB_TO_REC2020 * max(cIn, vec3f(0.0)));
  c = clamp((log2(max(c, vec3f(1e-10))) + 12.47393) / 16.5, vec3f(0.0), vec3f(1.0));
  c = agxContrast(c);
  c = pow(max(c, vec3f(0.0)), vec3f(contrast));
  let l = dot(c, vec3f(0.2126, 0.7152, 0.0722));
  c = vec3f(l) + saturation * (c - vec3f(l));
  c = AGX_OUTSET * c;
  return clamp(REC2020_TO_SRGB * pow(max(c, vec3f(0.0)), vec3f(2.2)), vec3f(0.0), vec3f(1.0));
}

fn hash33(pIn: vec3f) -> vec3f {
  var p = fract(pIn * vec3f(0.1031, 0.1030, 0.0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.xxy + p.yxx) * p.zyx);
}

fn lensDrop(d: vec2f, r: f32, seed: f32) -> vec3f {
  if (r < 1e-5 || dot(d, d) >= r * r) { return vec3f(0.0); }
  // Gravity flattens the lower lobe. Keep the entire footprint inside
  // the original radius, even for a tilted bead near a tile boundary.
  let axis = normalize(vec2f(1.0, (seed - 0.5) * 0.48));
  let q = d / r;
  let h = dot(q, vec2f(-axis.y, axis.x));
  let w = dot(q, axis) * (1.16 + 0.18 * seed + 0.14 * h);
  let dist = length(vec2f(w, h));
  // Ease back to the undisturbed image at the contact line. A displacement
  // smaller than d keeps the image upright through the centre of the bead.
  let cov = (1.0 - smoothstep(0.56, 1.0, dist)) * smoothstep(0.0, 1.5, r * u_p.dropParams.w);
  let rim = smoothstep(0.32, 0.85, dist) * cov;
  let shade = (0.055 + 0.21 * dot(q, vec2f(0.6, -0.8))) * rim;
  return vec3f(-d * 0.46 * cov, shade);
}

fn dropLayer(p: vec2f, scale: f32, density: f32, seed: f32) -> vec3f {
  let q = p * scale + seed * 17.31;
  let id = floor(q);
  let h = hash33(vec3f(id, seed));
  if (h.x > density) { return vec3f(0.0); }
  let g = hash33(vec3f(id + 57.0, seed));
  let fade = clamp((u_p.dropParams.x - g.x * 0.8) * 6.0, 0.0, 1.0);
  let rf = mix(0.10, 0.24, h.y * h.y);
  let c = vec2f(rf) + vec2f(h.z, g.y) * (1.0 - 2.0 * rf);
  return lensDrop((fract(q) - c) / scale, 0.80 * rf * fade / scale, g.z);
}

fn streakHead(id: f32, speed: f32) -> vec4f {
  let R = 0.016;
  let L = 0.45;
  let u = u_p.dropParams.y * speed + id * 0.37;
  let cyc = floor(u) - 128.0 * floor(floor(u) / 128.0);
  var f = fract(u);
  f += 0.012 * sin(f * 47.0);
  let h = hash33(vec3f(id, cyc, 5.1));
  let x0 = (0.08 + 0.84 * h.x) * u_p.dropParams.z;
  let hy = mix(1.0 + R, -R - L, f);
  let hx = x0 + 0.006 * sin(hy * 14.0 + h.y * 6.28);
  return vec4f(hx, hy, x0, h.y);
}

fn streak(p: vec2f, head: vec4f, amp: f32) -> vec3f {
  let R = 0.016;
  let L = 0.45;
  let W = 0.0035;
  let x0 = head.z;
  // The head and tail can drift by 0.006. Keep the half-pixel coverage
  // outside both radii even as a droplet evaporates.
  if (abs(p.x - x0) > 0.00601 + max(R * amp, W) + 0.5 / u_p.dropParams.w) {
    return vec3f(0.0);
  }
  var o = lensDrop(p - head.xy, R * amp, head.w);
  let ty = p.y - head.y;
  if (ty > 0.0 && ty < L) {
    // The head already bends the image. Let it clear a stationary bead
    // before the trailing film reaches its full strength.
    let a = smoothstep(0.0, 0.04, ty) * (1.0 - ty / L) * amp;
    let tx = (p.x - x0 - 0.006 * sin(p.y * 14.0 + head.w * 6.28)) / W;
    let cov = clamp((1.0 - abs(tx)) * W * u_p.dropParams.w + 0.5, 0.0, 1.0) * a;
    // Match the bead's bend at the centre. Ease back to undistorted
    // sampling at the rim so a sliding film never reverses the image.
    let rim = smoothstep(0.5, 1.0, abs(tx));
    o += vec3f(-tx * W * 0.46 * cov * (1.0 - rim), 0.0, 0.12 * rim * cov);
  }
  return o;
}

fn evalDroplets(uvYUp: vec2f, streak0: vec4f, streak1: vec4f) -> vec3f {
  let p = uvYUp * vec2f(u_p.dropParams.z, 1.0);
  let sa = smoothstep(0.0, 0.4, u_p.dropParams.x);
  let a = dropLayer(p, 6.0, 0.30, 0.0) + dropLayer(p, 10.0, 0.20, 1.0) + dropLayer(p, 17.0, 0.06, 2.0)
        + streak(p, streak0, sa) + streak(p, streak1, sa);
  return vec3f(a.x / u_p.dropParams.z, -a.y, min(a.z, 0.5));
}

@fragment
fn fs_post(i: PostOut) -> @location(0) vec4f {
  var uv = i.uv;
  var dark = 0.0;
  if (u_p.dropParams.x > 0.001) {
    let dr = evalDroplets(vec2f(i.uv.x, 1.0 - i.uv.y), i.streak0, i.streak1);
    uv = clamp(uv + dr.xy, vec2f(0.0), vec2f(1.0));
    dark = dr.z;
  }

  var c = (textureSampleLevel(hdrTex, linSmp, uv, 0.0).rgb + textureSampleLevel(bloomTex, linSmp, uv, 0.0).rgb * u_p.expoParams.w) * (i.exposure * (1.0 - dark));
  let d = (i.uv - 0.5) * 1.41421356;
  c = agxUltraWater(c, u_p.expoClamp.z, u_p.expoClamp.w) * (1.0 - 0.08 * dot(d, d));
  let srgb = select(pow(max(c, vec3f(1e-6)), vec3f(1.0 / 2.4)) * 1.055 - 0.055, c * 12.92, c <= vec3f(0.0031308));
  let fc = vec2f(i.clip.x, u_p.dropParams.w - i.clip.y);
  let n = hash33(vec3f(fc, u_p.framePad.x)) + hash33(vec3f(fc, u_p.framePad.x + 17.0));
  return vec4f(clamp(srgb + (n - 1.0) * (1.0 / 255.0), vec3f(0.0), vec3f(1.0)), 1.0);
}
`;

export class PostFX {
  constructor(device, sharedBuf, sky, underwater, samplers, swapFormat = 'bgra8unorm') {
    this.device = device;
    this._sharedBuf = sharedBuf;
    this._sky = sky;
    this._underwater = underwater;
    this._samplers = samplers;
    this.swapFormat = swapFormat;

    this.params = {
      exposure: 1.0,
      autoExposure: true,
      keyValue: 0.18,
      adaptUp: 2.5,
      adaptDown: 1.0,
      minExposure: 0.05,
      maxExposure: 20.0,
      bloomStrength: 0.05,
      bloomThreshold: 1.5,
      bloomClamp: 64.0,
      contrast: 1.12,
      saturation: 1.3,
      droplets: 0.0,
    };

    this._snap = true;
    this._frame = 0;
    this._time = 0;
    this.width = 0;
    this.height = 0;

    this.expStateBuf = device.createBuffer({ size: 16 + 256 * 4, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.expUniBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.bloomPreBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.compUniBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this._expF32 = new Float32Array(8);
    this._bloomPreF32 = new Float32Array(8);
    this._compF32 = new Float32Array(16);

    // 1. Underwater apply / HDR copy pipeline
    this.uwBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'depth', viewDimension: '2d' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: 'cube' } },
        { binding: 7, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
      ],
    });
    this.uwPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.uwBgl] }),
      compute: { module: device.createShaderModule({ code: POST_UW_APPLY_WGSL }), entryPoint: 'cs_uw_apply' },
    });

    // 2. Auto-exposure compute pipeline
    this.expBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    const expLayout = device.createPipelineLayout({ bindGroupLayouts: [this.expBgl] });
    const expModule = device.createShaderModule({ code: POST_AUTO_EXPOSURE_WGSL });
    this.meterPipe = device.createComputePipeline({
      layout: expLayout, compute: { module: expModule, entryPoint: 'cs_meter' },
    });
    this.expPipe = device.createComputePipeline({
      layout: expLayout, compute: { module: expModule, entryPoint: 'cs_auto_exposure' },
    });

    // 3. Exact 6-level CoD AW Compute Bloom pipelines (prefilter + 5 downsamples + 5 additive 9-tap tent upsamples)
    this.blPreBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
      ],
    });
    const preLayout = device.createPipelineLayout({ bindGroupLayouts: [this.blPreBgl] });
    const preModule = device.createShaderModule({ code: POST_BLOOM_WGSL });
    const makePrefilter = entryPoint => device.createComputePipeline({
      layout: preLayout, compute: { module: preModule, entryPoint },
    });
    this.blPrePipe = makePrefilter('cs_bloom_prefilter');
    this.blPreTiledPipe = makePrefilter('cs_bloom_prefilter_tiled');

    this.blDnBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
      ],
    });
    this.blDnPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.blDnBgl] }),
      compute: { module: device.createShaderModule({ code: POST_BLOOM_DOWN_WGSL }), entryPoint: 'cs_bloom_down' },
    });

    this.blUpBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
      ],
    });
    this.blUpPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.blUpBgl] }),
      compute: { module: device.createShaderModule({ code: POST_BLOOM_UP_WGSL }), entryPoint: 'cs_bloom_up' },
    });

    // 4. Composite render pipeline (writes display-ready sRGB directly to swapchain!)
    this.compBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 4, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      ],
    });
    const compMod = device.createShaderModule({ code: POST_COMPOSITE_WGSL });
    this.compPipe = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.compBgl] }),
      vertex: { module: compMod, entryPoint: 'vs_post' },
      fragment: { module: compMod, entryPoint: 'fs_post', targets: [{ format: swapFormat }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      multisample: { count: 1 },
    });

    this.hdrWork = null;
    this.bloomDown = [];
    this.bloomUp = [];
    this._bloomDownViews = [];
    this._bloomUpViews = [];
    this._bloomStepBufs = [];
    this._bloomDownSteps = [];
    this._bloomUpSteps = [];
    this._bloomSizes = [];
    this._uwBg = null;
    this._uwKey = [null, null, null];
    this._srcCache = new WeakMap();
    this._activeSrcGroup = null;
    this.setSize(64, 64);
  }

  _getSrcGroup(srcView) {
    let g = this._srcCache.get(srcView);
    if (!g) {
      g = {
        expBg: this.device.createBindGroup({
          layout: this.expBgl,
          entries: [
            { binding: 0, resource: { buffer: this.expUniBuf } },
            { binding: 1, resource: srcView },
            { binding: 2, resource: this._samplers.linClamp },
            { binding: 3, resource: { buffer: this.expStateBuf } },
          ],
        }),
        blPreBg: this.device.createBindGroup({
          layout: this.blPreBgl,
          entries: [
            { binding: 0, resource: { buffer: this.bloomPreBuf } },
            { binding: 1, resource: srcView },
            { binding: 2, resource: this._samplers.linClamp },
            { binding: 3, resource: this._bloomDownViews[0] },
          ],
        }),
        compBg: this.device.createBindGroup({
          layout: this.compBgl,
          entries: [
            { binding: 0, resource: { buffer: this.compUniBuf } },
            { binding: 1, resource: srcView },
            { binding: 2, resource: this._bloomUpViews[0] },
            { binding: 3, resource: this._samplers.linClamp },
            { binding: 4, resource: { buffer: this.expStateBuf, size: 16 } },
          ],
        }),
      };
      this._srcCache.set(srcView, g);
    }
    return g;
  }

  reset() {
    this._snap = true;
    this._frame = this._time = this.params.droplets = 0;
  }

  setSize(w, h) {
    const W = Math.max(1, Math.floor(w)), H = Math.max(1, Math.floor(h));
    if (W === this.width && H === this.height && this.hdrWork) return;
    this.width = W;
    this.height = H;
    this._snap = true;
    this._prefilter = (W | H) & 1 ? this.blPrePipe : this.blPreTiledPipe;
    this._bloomThreshold = undefined;

    this.hdrWork?.destroy();
    for (const t of this.bloomDown) t.destroy();
    for (const t of this.bloomUp) t.destroy();
    for (const b of this._bloomStepBufs) b.destroy();
    this.bloomDown.length = 0;
    this.bloomUp.length = 0;
    this._bloomStepBufs.length = 0;
    this._bloomDownSteps.length = 0;
    this._bloomUpSteps.length = 0;

    const USAGE = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING;
    this.hdrWork = this.device.createTexture({ size: [W, H, 1], format: 'rgba16float', usage: USAGE, label: 'uw-post-hdr' });
    this.hdrWorkView = this.hdrWork.createView();

    const sizes = [];
    let bw = W, bh = H;
    for (let i = 0; i < BLOOM_LEVELS; i++) {
      bw = Math.max(1, bw >> 1);
      bh = Math.max(1, bh >> 1);
      sizes.push([bw, bh]);
      this.bloomDown.push(this.device.createTexture({ size: [bw, bh, 1], format: 'rgba16float', usage: USAGE, label: `uw-bloom-dn-${i}` }));
      if (i < BLOOM_LEVELS - 1) {
        this.bloomUp.push(this.device.createTexture({ size: [bw, bh, 1], format: 'rgba16float', usage: USAGE, label: `uw-bloom-up-${i}` }));
      }
    }
    this._bloomSizes = sizes;
    this._bloomDownViews = this.bloomDown.map((t) => t.createView());
    this._bloomUpViews = this.bloomUp.map((t) => t.createView());

    const mkStepBuf = (tx, ty) => {
      const buf = this.device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      this.device.queue.writeBuffer(buf, 0, new Float32Array([tx, ty, 0, 0]));
      this._bloomStepBufs.push(buf);
      return buf;
    };

    // Downsample chain: level 0 -> 1 -> 2 -> 3 -> 4 -> 5
    for (let i = 1; i < BLOOM_LEVELS; i++) {
      const [sw, sh] = sizes[i - 1];
      const [dw, dh] = sizes[i];
      const buf = mkStepBuf(1 / sw, 1 / sh);
      const bg = this.device.createBindGroup({
        layout: this.blDnBgl,
        entries: [
          { binding: 0, resource: { buffer: buf } },
          { binding: 1, resource: this._bloomDownViews[i - 1] },
          { binding: 2, resource: this._samplers.linClamp },
          { binding: 3, resource: this._bloomDownViews[i] },
        ],
      });
      this._bloomDownSteps.push({ bg, wx: Math.ceil(dw / 8), wy: Math.ceil(dh / 8) });
    }

    // Additive tent upsample chain: 5+4 -> U4, U4+3 -> U3, U3+2 -> U2, U2+1 -> U1, U1+0 -> U0
    for (let i = BLOOM_LEVELS - 2; i >= 0; i--) {
      const [cw, ch] = sizes[i + 1];
      const [dw, dh] = sizes[i];
      const buf = mkStepBuf(1 / cw, 1 / ch);
      const coarseView = i === BLOOM_LEVELS - 2 ? this._bloomDownViews[i + 1] : this._bloomUpViews[i + 1];
      const bg = this.device.createBindGroup({
        layout: this.blUpBgl,
        entries: [
          { binding: 0, resource: { buffer: buf } },
          { binding: 1, resource: coarseView },
          { binding: 2, resource: this._bloomDownViews[i] },
          { binding: 3, resource: this._samplers.linClamp },
          { binding: 4, resource: this._bloomUpViews[i] },
        ],
      });
      this._bloomUpSteps.push({ bg, wx: Math.ceil(dw / 8), wy: Math.ceil(dh / 8) });
    }

    this._srcCache = new WeakMap();
    this._activeSrcGroup = this._getSrcGroup(this.hdrWorkView);
    this._uwBg = null;
  }

  /** Encode ALL post-process compute work (underwater + 128x128 auto-exposure + 6-level CoD AW bloom) in 1 compute pass! */
  encodeCompute(encoder, hdrColorView, resolvedDepthView, dt, nearSurface, fullSubmerged, timer = null) {
    if (!hdrColorView || !resolvedDepthView) return;
    const p = this.params;
    const safeDt = dt > 0 ? Math.min(dt, 1) : 0;
    this._frame = (this._frame + 1) & 255;
    this._time = (this._time + safeDt) % 4096;

    // Update auto-exposure uniforms
    if (p.autoExposure) {
      const f = this._frame;
      const key = Math.max(p.keyValue, 1e-4);
      const lo = Math.max(Math.min(p.minExposure, p.maxExposure), 1e-4);
      const hi = Math.max(p.minExposure, p.maxExposure, 1e-4);
      const ef = this._expF32;
      ef[0] = (f * 0.7548776662466927) % 1;
      ef[1] = (f * 0.5698402909980532) % 1;
      ef[2] = this._snap ? 1 : 1 - Math.exp(-safeDt * p.adaptUp);
      ef[3] = this._snap ? 1 : 1 - Math.exp(-safeDt * p.adaptDown);
      ef[4] = Math.log2(key / hi);
      ef[5] = Math.log2(key / lo);
      ef[6] = 0; ef[7] = 0;
      this.device.queue.writeBuffer(this.expUniBuf, 0, ef);
      this._snap = false;
    } else {
      this._snap = true;
    }

    // Only the dimensions, threshold and clamp affect this persistent buffer.
    if (p.bloomStrength > 0 && (this._bloomThreshold !== p.bloomThreshold || this._bloomClamp !== p.bloomClamp)) {
      const th = p.bloomThreshold, knee = Math.max(th * 0.5, 1e-4);
      const bf = this._bloomPreF32;
      bf[0] = 1 / this.width; bf[1] = 1 / this.height; bf[2] = p.bloomClamp; bf[3] = 0;
      bf[4] = th - knee; bf[5] = 2 * knee; bf[6] = 0.25 / knee; bf[7] = th;
      this.device.queue.writeBuffer(this.bloomPreBuf, 0, bf);
      this._bloomThreshold = th;
      this._bloomClamp = p.bloomClamp;
    }

    // Update composite uniforms
    const cf = this._compF32;
    cf[0] = p.exposure; cf[1] = p.autoExposure ? 1 : 0; cf[2] = p.keyValue; cf[3] = p.bloomStrength;
    cf[4] = Math.min(p.minExposure, p.maxExposure); cf[5] = Math.max(p.minExposure, p.maxExposure); cf[6] = p.contrast; cf[7] = p.saturation;
    cf[8] = Math.min(Math.max(p.droplets, 0), 1); cf[9] = this._time; cf[10] = this.width / Math.max(1, this.height); cf[11] = this.height;
    cf[12] = this._frame; cf[13] = 0; cf[14] = 0; cf[15] = 0;
    this.device.queue.writeBuffer(this.compUniBuf, 0, cf);

    const activeView = nearSurface ? this.hdrWorkView : hdrColorView;
    const srcGroup = this._getSrcGroup(activeView);
    this._activeSrcGroup = srcGroup;

    if (nearSurface && (!this._uwBg || this._uwKey[0] !== hdrColorView || this._uwKey[1] !== resolvedDepthView || this._uwKey[2] !== this._underwater.shaftView)) {
      this._uwKey = [hdrColorView, resolvedDepthView, this._underwater.shaftView];
      this._uwBg = this.device.createBindGroup({
        layout: this.uwBgl,
        entries: [
          { binding: 0, resource: { buffer: this._sharedBuf } },
          { binding: 1, resource: this._samplers.linClamp },
          { binding: 2, resource: hdrColorView },
          { binding: 3, resource: resolvedDepthView },
          { binding: 4, resource: this._underwater.lensView },
          { binding: 5, resource: this._underwater.shaftView },
          { binding: 6, resource: this._sky.cube },
          { binding: 7, resource: this.hdrWorkView },
        ],
      });
    }

    if (!nearSurface && !p.autoExposure && !(p.bloomStrength > 0)) return;

    // Reset the lens reduction in the same command stream as its two dispatches.
    if (nearSurface && !fullSubmerged) encoder.clearBuffer(this._underwater.lensWet);
    const pass = encoder.beginComputePass({ timestampWrites: timer?.writes('post') });
    // 1. Underwater lens + half-res god-rays + apply (SKIPPED completely when above water!)
    if (nearSurface) {
      this._underwater.encodeCompute(pass, hdrColorView, resolvedDepthView, true, fullSubmerged);
      pass.setPipeline(this.uwPipe);
      pass.setBindGroup(0, this._uwBg);
      pass.dispatchWorkgroups(Math.ceil(this.width / 8), Math.ceil(this.height / 8), 1);
    }
    // 2. The dispatch boundary makes all 256 block means visible to the
    // original reduction tree. Both kernels share the same pipeline layout.
    if (p.autoExposure) {
      pass.setPipeline(this.meterPipe);
      pass.setBindGroup(0, srcGroup.expBg);
      pass.dispatchWorkgroups(16, 16, 1);
      pass.setPipeline(this.expPipe);
      pass.dispatchWorkgroups(1, 1, 1);
    }
    // 3. Exact 6-level CoD AW 13-tap Karis downsample + 5x 9-tap additive tent upsample (1 compute pass!)
    if (p.bloomStrength > 0) {
      const s0 = this._bloomSizes[0];
      pass.setPipeline(this._prefilter);
      pass.setBindGroup(0, srcGroup.blPreBg);
      pass.dispatchWorkgroups(Math.ceil(s0[0] / 8), Math.ceil(s0[1] / 8), 1);

      pass.setPipeline(this.blDnPipe);
      for (let i = 0; i < this._bloomDownSteps.length; i++) {
        const st = this._bloomDownSteps[i];
        pass.setBindGroup(0, st.bg);
        pass.dispatchWorkgroups(st.wx, st.wy, 1);
      }

      pass.setPipeline(this.blUpPipe);
      for (let i = 0; i < this._bloomUpSteps.length; i++) {
        const st = this._bloomUpSteps[i];
        pass.setBindGroup(0, st.bg);
        pass.dispatchWorkgroups(st.wx, st.wy, 1);
      }
    }
    pass.end();
  }

  /** Draw final AgX + Droplets + Bloom composite directly to swapchain (eliminates Gelatin's redundant composite pass!). */
  drawComposite(renderPass) {
    if (!this._activeSrcGroup) return;
    renderPass.setPipeline(this.compPipe);
    renderPass.setBindGroup(0, this._activeSrcGroup.compBg);
    renderPass.draw(3);
  }

  dispose() {
    this.hdrWork?.destroy();
    for (const t of this.bloomDown) t.destroy();
    for (const t of this.bloomUp) t.destroy();
    for (const b of this._bloomStepBufs) b.destroy();
    this.expStateBuf.destroy();
    this.expUniBuf.destroy();
    this.bloomPreBuf.destroy();
    this.compUniBuf.destroy();
  }
}
