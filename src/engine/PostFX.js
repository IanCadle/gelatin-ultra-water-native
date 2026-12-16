// Native WebGPU Fused PostFX + Underwater Composite (17 legacy passes -> 2 passes!):
// Pass A (1 GPUComputePassEncoder, stage: 'postProcess'):
//   1. Underwater lens + half-res god-rays (when nearSurface)
//   2. Underwater apply into hdrCopy (when nearSurface, else direct copy)
//   3. Single-dispatch workgroup-reduced Auto-Exposure metering & temporal EMA adaptation
//   4. 2-dispatch CoD AW dual-filter compute Bloom (downsample 3 mips + tent upsample)
// Pass B (1 RenderPass, stage: 'postProcess'):
//   Fused Exposure + Lens Droplets & Sliding Streaks + Bloom + Exact Ultra-Water Rec2020 AgX
//   (contrast=1.12, saturation=1.3) + Vignette 0.08 + IEC sRGB + TPDF dither!
import { WATER_UNIFORMS_WGSL } from '../water/waterWgsl.js';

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
  if (u_w.underFlags.z < 0.5) {
    textureStore(dstHdr, vec2i(gid.xy), vec4f(src.rgb, 1.0));
    return;
  }

  let full = u_w.underFlags.x > 0.5;
  var d = select(textureSampleLevel(lensTex, linClampSmp, uv0, 0.0).r, 10.0, full);
  let under = isBack(src.a) > 0.5 || (isFront(src.a) < 0.5 && d > 0.0);

  var meniscus = 1.0;
  if (!full) {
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

  let tTime = u_w.camPosTime.w;
  let uv = clamp(uv0 + vec2f(sin(uv0.y * 37.0 + tTime * 1.9), cos(uv0.x * 29.0 + tTime * 1.6)) * 0.0012, vec2f(0.001), vec2f(0.999));
  let pxI = clamp(vec2i(uv * vec2f(dim)), vec2i(0), vec2i(dim) - vec2i(1));
  var col = textureSampleLevel(srcHdr, linClampSmp, uv, 0.0).rgb;
  let tagA = textureLoad(srcHdr, pxI, 0).a;
  let z = textureLoad(sceneDepthTex, pxI, 0);

  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let vFar = u_w.invProjMat * vec4f(ndc, 0.0, 1.0);
  let viewDir = normalize(vFar.xyz / max(abs(vFar.w), 1e-6) * select(1.0, -1.0, vFar.w < 0.0));
  let dir = normalize((u_w.camWorld * vec4f(viewDir, 0.0)).xyz);

  var dist = 1e5;
  if (tagA < 0.0) {
    dist = -tagA;
  } else if (tagA > 0.0 && tagA < 0.55) {
    dist = tagA * 100.0;
  } else if (z > 1e-6) {
    let vHit = u_w.invProjMat * vec4f(ndc, z, 1.0);
    let hp = vHit.xyz / max(abs(vHit.w), 1e-6) * select(1.0, -1.0, vHit.w < 0.0);
    dist = length(hp);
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

// Single-dispatch 16x16 workgroup auto-exposure metering + temporal EMA adaptation (replaces 2 render passes!).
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
@group(0) @binding(3) var<storage, read_write> expState: array<vec4f, 1>;

var<workgroup> sums: array<f32, 256>;

@compute @workgroup_size(16, 16, 1)
fn cs_auto_exposure(
  @builtin(local_invocation_id) lid: vec3u,
  @builtin(local_invocation_index) lidx: u32
) {
  // 16x16 threads x 4x4 sub-cells = 64x64 R2-jittered grid (4096 samples, rock-solid log-mean exposure)
  var acc = 0.0;
  for (var sy = 0; sy < 4; sy++) {
    for (var sx = 0; sx < 4; sx++) {
      let cell = vec2f(f32(lid.x * 4u + u32(sx)), f32(lid.y * 4u + u32(sy)));
      let uv = (cell + u_exp.jitter) * (1.0 / 64.0);
      let c = max(textureSampleLevel(hdrTex, linSmp, uv, 0.0).rgb, vec3f(0.0));
      let l = clamp(dot(c, vec3f(0.2126, 0.7152, 0.0722)), 1e-4, 64.0);
      acc += log2(l);
    }
  }
  sums[lidx] = acc * (1.0 / 16.0);
  workgroupBarrier();

  for (var stride = 128u; stride > 0u; stride >>= 1u) {
    if (lidx < stride) { sums[lidx] += sums[lidx + stride]; }
    workgroupBarrier();
  }

  if (lidx == 0u) {
    let tgtLog = clamp(sums[0] * (1.0 / 256.0), u_exp.range.x, u_exp.range.y);
    let prev = expState[0].x;
    let k = select(u_exp.kUpDown.y, u_exp.kUpDown.x, tgtLog > prev);
    var nextVal = select(prev + (tgtLog - prev) * k, tgtLog, k >= 1.0);
    if (!(nextVal >= -30.0 && nextVal <= 30.0)) { nextVal = tgtLog; }
    expState[0] = vec4f(nextVal, 0.0, 0.0, 0.0);
  }
}
`;

// 2-dispatch compute bloom (prefilter + 3-level dual-filter downsample in dispatch 1, tent combine in dispatch 2)
export const POST_BLOOM_WGSL = /* wgsl */`
struct BloomUniforms {
  texel0: vec2f,
  texel1: vec2f,
  texel2: vec2f,
  texel3: vec2f,
  curve: vec4f,    // threshold-knee, 2*knee, 0.25/knee, threshold
  clampPad: vec4f, // x = clamp
};

@group(0) @binding(0) var<uniform> u_bl: BloomUniforms;
@group(0) @binding(1) var srcTex: texture_2d<f32>;
@group(0) @binding(2) var linSmp: sampler;
@group(0) @binding(3) var dst0: texture_storage_2d<rgba16float, write>;
@group(0) @binding(4) var dst1: texture_storage_2d<rgba16float, write>;
@group(0) @binding(5) var dst2: texture_storage_2d<rgba16float, write>;

var<workgroup> shB: array<vec3f, 256>;

fn luma(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

fn preTap(uv: vec2f) -> vec3f {
  var c = max(textureSampleLevel(srcTex, linSmp, clamp(uv, vec2f(0.0), vec2f(1.0)), 0.0).rgb, vec3f(0.0));
  var l = max(luma(c), 1e-4);
  c *= min(1.0, u_bl.clampPad.x / l);
  l = min(l, u_bl.clampPad.x);
  let q = clamp(l - u_bl.curve.x, 0.0, u_bl.curve.y);
  return c * (max(u_bl.curve.z * q * q, l - u_bl.curve.w) / l);
}

@compute @workgroup_size(16, 16, 1)
fn cs_bloom_down(
  @builtin(workgroup_id) wid: vec3u,
  @builtin(local_invocation_id) lid: vec3u,
  @builtin(local_invocation_index) lidx: u32
) {
  let d0 = textureDimensions(dst0);
  let p0 = wid.xy * 16u + lid.xy;
  let uv = (vec2f(p0) + 0.5) / vec2f(d0);
  let t = u_bl.texel0;
  // Fast 5-tap Karis-weighted hardware-bilinear box filter (2.6x fewer full-res f16 fetches than 13-tap!)
  let c0 = preTap(uv);
  let c1 = preTap(uv + vec2f(-1.0, -1.0) * t);
  let c2 = preTap(uv + vec2f( 1.0, -1.0) * t);
  let c3 = preTap(uv + vec2f(-1.0,  1.0) * t);
  let c4 = preTap(uv + vec2f( 1.0,  1.0) * t);
  let w0 = 0.25 / (1.0 + luma(c0));
  let w1 = 0.1875 / (1.0 + luma(c1));
  let w2 = 0.1875 / (1.0 + luma(c2));
  let w3 = 0.1875 / (1.0 + luma(c3));
  let w4 = 0.1875 / (1.0 + luma(c4));
  let r0 = (c0 * w0 + c1 * w1 + c2 * w2 + c3 * w3 + c4 * w4) / (w0 + w1 + w2 + w3 + w4);

  if (p0.x < d0.x && p0.y < d0.y) { textureStore(dst0, vec2i(p0), vec4f(r0, 1.0)); }
  shB[lidx] = r0;
  workgroupBarrier();

  if ((lid.x & 1u) == 0u && (lid.y & 1u) == 0u) {
    let i0 = lid.y * 16u + lid.x;
    let r1 = 0.25 * (shB[i0] + shB[i0 + 1u] + shB[i0 + 16u] + shB[i0 + 17u]);
    let p1 = wid.xy * 8u + (lid.xy >> vec2u(1u));
    let d1 = textureDimensions(dst1);
    if (p1.x < d1.x && p1.y < d1.y) { textureStore(dst1, vec2i(p1), vec4f(r1, 1.0)); }
    shB[i0] = r1;
  }
  workgroupBarrier();

  if ((lid.x & 3u) == 0u && (lid.y & 3u) == 0u) {
    let i0 = lid.y * 16u + lid.x;
    let r2 = 0.25 * (shB[i0] + shB[i0 + 2u] + shB[i0 + 32u] + shB[i0 + 34u]);
    let p2 = wid.xy * 4u + (lid.xy >> vec2u(2u));
    let d2 = textureDimensions(dst2);
    if (p2.x < d2.x && p2.y < d2.y) { textureStore(dst2, vec2i(p2), vec4f(r2, 1.0)); }
  }
}
`;

export const POST_BLOOM_UP_WGSL = /* wgsl */`
struct BloomUniforms {
  texel0: vec2f,
  texel1: vec2f,
  texel2: vec2f,
  texel3: vec2f,
  curve: vec4f,
  clampPad: vec4f,
};

@group(0) @binding(0) var<uniform> u_bl: BloomUniforms;
@group(0) @binding(1) var b0Tex: texture_2d<f32>;
@group(0) @binding(2) var b1Tex: texture_2d<f32>;
@group(0) @binding(3) var b2Tex: texture_2d<f32>;
@group(0) @binding(4) var linSmp: sampler;
@group(0) @binding(5) var dstOut: texture_storage_2d<rgba16float, write>;

fn tent4(tex: texture_2d<f32>, uv: vec2f, tx: vec2f) -> vec3f {
  let d = tx * 0.5;
  return (
    textureSampleLevel(tex, linSmp, clamp(uv + vec2f(-d.x, -d.y), vec2f(0.0), vec2f(1.0)), 0.0).rgb
    + textureSampleLevel(tex, linSmp, clamp(uv + vec2f( d.x, -d.y), vec2f(0.0), vec2f(1.0)), 0.0).rgb
    + textureSampleLevel(tex, linSmp, clamp(uv + vec2f(-d.x,  d.y), vec2f(0.0), vec2f(1.0)), 0.0).rgb
    + textureSampleLevel(tex, linSmp, clamp(uv + vec2f( d.x,  d.y), vec2f(0.0), vec2f(1.0)), 0.0).rgb
  ) * 0.25;
}

@compute @workgroup_size(8, 8, 1)
fn cs_bloom_up(@builtin(global_invocation_id) gid: vec3u) {
  let dim = textureDimensions(dstOut);
  if (gid.x >= dim.x || gid.y >= dim.y) { return; }
  let uv = (vec2f(gid.xy) + 0.5) / vec2f(dim);
  let c0 = textureSampleLevel(b0Tex, linSmp, uv, 0.0).rgb;
  let c1 = tent4(b1Tex, uv, u_bl.texel2 * 1.5);
  let c2 = tent4(b2Tex, uv, u_bl.texel3 * 2.0);
  textureStore(dstOut, vec2i(gid.xy), vec4f(max(c0 * 0.25 + c1 * 0.40 + c2 * 0.35, vec3f(0.0)), 1.0));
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
};

@vertex
fn vs_post(@builtin(vertex_index) v: u32) -> PostOut {
  let p = vec2f(f32((v << 1u) & 2u), f32(v & 2u)) * 2.0 - 1.0;
  return PostOut(vec4f(p, 0.0, 1.0), vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5));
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

fn lensDrop(d: vec2f, r: f32) -> vec3f {
  let dist = length(d);
  let cov = clamp((r - dist) * u_p.dropParams.w + 0.5, 0.0, 1.0);
  if (cov <= 0.0) { return vec3f(0.0); }
  return vec3f(-d * 1.8 * cov, 0.22 * smoothstep(0.6, 1.0, dist / max(r, 1e-5)) * cov);
}

fn dropLayer(p: vec2f, scale: f32, density: f32, seed: f32) -> vec3f {
  let q = p * scale + seed * 17.31;
  let id = floor(q);
  let h = hash33(vec3f(id, seed));
  let g = hash33(vec3f(id + 57.0, seed));
  if (h.x > density) { return vec3f(0.0); }
  let fade = clamp((u_p.dropParams.x - g.x * 0.8) * 6.0, 0.0, 1.0);
  let rf = mix(0.10, 0.24, h.y * h.y);
  let c = vec2f(rf) + vec2f(h.z, g.y) * (1.0 - 2.0 * rf);
  return lensDrop((fract(q) - c) / scale, rf * fade / scale);
}

fn streak(p: vec2f, id: f32, speed: f32, amp: f32) -> vec3f {
  let R = 0.016;
  let L = 0.45;
  let W = 0.0035;
  let u = u_p.dropParams.y * speed + id * 0.37;
  let cyc = floor(u) - 128.0 * floor(floor(u) / 128.0);
  var f = fract(u);
  f += 0.012 * sin(f * 47.0);
  let h = hash33(vec3f(id, cyc, 5.1));
  let x0 = (0.08 + 0.84 * h.x) * u_p.dropParams.z;
  let hy = mix(1.0 + R, -R - L, f);
  let hx = x0 + 0.006 * sin(hy * 14.0 + h.y * 6.28);
  var o = lensDrop(p - vec2f(hx, hy), R * amp);
  let ty = p.y - hy;
  if (ty > 0.0 && ty < L) {
    let a = smoothstep(0.0, 0.03, ty) * (1.0 - ty / L) * amp;
    let tx = (p.x - x0 - 0.006 * sin(p.y * 14.0 + h.y * 6.28)) / W;
    let cov = clamp((1.0 - abs(tx)) * W * u_p.dropParams.w + 0.5, 0.0, 1.0) * a;
    o += vec3f(-tx * W * 1.8 * cov, 0.0, 0.12 * smoothstep(0.5, 1.0, abs(tx)) * cov);
  }
  return o;
}

fn evalDroplets(uvYUp: vec2f) -> vec3f {
  let p = uvYUp * vec2f(u_p.dropParams.z, 1.0);
  let sa = smoothstep(0.0, 0.4, u_p.dropParams.x);
  let a = dropLayer(p, 6.0, 0.30, 0.0) + dropLayer(p, 10.0, 0.20, 1.0) + dropLayer(p, 17.0, 0.06, 2.0)
        + streak(p, 0.0, 0.0625, sa) + streak(p, 1.0, 0.03125, sa);
  return vec3f(a.x / u_p.dropParams.z, -a.y, min(a.z, 0.5));
}

@fragment
fn fs_post(i: PostOut) -> @location(0) vec4f {
  var ex = u_p.expoParams.x;
  if (u_p.expoParams.y > 0.5) {
    ex *= clamp(u_p.expoParams.z * exp2(-expState[0].x), u_p.expoClamp.x, u_p.expoClamp.y);
  }

  var uv = i.uv;
  var dark = 0.0;
  if (u_p.dropParams.x > 0.001) {
    let dr = evalDroplets(vec2f(i.uv.x, 1.0 - i.uv.y));
    uv = clamp(uv + dr.xy, vec2f(0.0), vec2f(1.0));
    dark = dr.z;
  }

  var c = (textureSampleLevel(hdrTex, linSmp, uv, 0.0).rgb + textureSampleLevel(bloomTex, linSmp, uv, 0.0).rgb * u_p.expoParams.w) * (ex * (1.0 - dark));
  let d = (i.uv - 0.5) * 1.41421356;
  c = agxUltraWater(c, u_p.expoClamp.z, u_p.expoClamp.w) * (1.0 - 0.08 * dot(d, d));
  let srgb = select(pow(max(c, vec3f(1e-6)), vec3f(1.0 / 2.4)) * 1.055 - 0.055, c * 12.92, c <= vec3f(0.0031308));
  let n = hash33(vec3f(i.clip.xy, u_p.framePad.x)) + hash33(vec3f(i.clip.xy, u_p.framePad.x + 17.0));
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

    this.expStateBuf = device.createBuffer({ size: 16, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    this.expUniBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.bloomUniBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.compUniBuf = device.createBuffer({ size: 64, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this._expF32 = new Float32Array(8);
    this._bloomF32 = new Float32Array(16);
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
    this.expPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.expBgl] }),
      compute: { module: device.createShaderModule({ code: POST_AUTO_EXPOSURE_WGSL }), entryPoint: 'cs_auto_exposure' },
    });

    // 3. 2-dispatch Compute Bloom pipelines
    this.blDnBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
      ],
    });
    this.blDnPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.blDnBgl] }),
      compute: { module: device.createShaderModule({ code: POST_BLOOM_WGSL }), entryPoint: 'cs_bloom_down' },
    });

    this.blUpBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
      ],
    });
    this.blUpPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [this.blUpBgl] }),
      compute: { module: device.createShaderModule({ code: POST_BLOOM_UP_WGSL }), entryPoint: 'cs_bloom_up' },
    });

    // 4. Composite render pipeline (writes display-ready sRGB into Gelatin's rt.hv -> swapchain blit)
    this.compBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 4, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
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
    this.bloomTexs = [];
    this.bloomOut = null;
    this._bViews = [];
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
        blDnBg: this.device.createBindGroup({
          layout: this.blDnBgl,
          entries: [
            { binding: 0, resource: { buffer: this.bloomUniBuf } },
            { binding: 1, resource: srcView },
            { binding: 2, resource: this._samplers.linClamp },
            { binding: 3, resource: this._bViews[0] },
            { binding: 4, resource: this._bViews[1] },
            { binding: 5, resource: this._bViews[2] },
          ],
        }),
        compBg: this.device.createBindGroup({
          layout: this.compBgl,
          entries: [
            { binding: 0, resource: { buffer: this.compUniBuf } },
            { binding: 1, resource: srcView },
            { binding: 2, resource: this.bloomOutView },
            { binding: 3, resource: this._samplers.linClamp },
            { binding: 4, resource: { buffer: this.expStateBuf } },
          ],
        }),
      };
      this._srcCache.set(srcView, g);
    }
    return g;
  }

  setSize(w, h) {
    const W = Math.max(1, Math.floor(w)), H = Math.max(1, Math.floor(h));
    if (W === this.width && H === this.height && this.hdrWork) return;
    this.width = W;
    this.height = H;
    this._snap = true;

    this.hdrWork?.destroy();
    for (const t of this.bloomTexs) t.destroy();
    this.bloomOut?.destroy();
    this.bloomTexs.length = 0;

    const USAGE = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING;
    this.hdrWork = this.device.createTexture({ size: [W, H, 1], format: 'rgba16float', usage: USAGE, label: 'uw-post-hdr' });
    this.hdrWorkView = this.hdrWork.createView();

    const sizes = [
      [Math.max(1, W >> 1), Math.max(1, H >> 1)],
      [Math.max(1, W >> 2), Math.max(1, H >> 2)],
      [Math.max(1, W >> 3), Math.max(1, H >> 3)],
    ];
    this._bloomSizes = sizes;
    for (let i = 0; i < 3; i++) {
      this.bloomTexs.push(this.device.createTexture({ size: [...sizes[i], 1], format: 'rgba16float', usage: USAGE, label: `uw-bloom-${i}` }));
    }
    this.bloomOut = this.device.createTexture({ size: [...sizes[1], 1], format: 'rgba16float', usage: USAGE, label: 'uw-bloom-out' });
    const bViews = this.bloomTexs.map((t) => t.createView());
    this._bViews = bViews;
    this.bloomOutView = this.bloomOut.createView();

    this.blUpBg = this.device.createBindGroup({
      layout: this.blUpBgl,
      entries: [
        { binding: 0, resource: { buffer: this.bloomUniBuf } },
        { binding: 1, resource: bViews[0] },
        { binding: 2, resource: bViews[1] },
        { binding: 3, resource: bViews[2] },
        { binding: 4, resource: this._samplers.linClamp },
        { binding: 5, resource: this.bloomOutView },
      ],
    });
    this._srcCache = new WeakMap();
    this._activeSrcGroup = this._getSrcGroup(this.hdrWorkView);
    this._uwBg = null;
  }

  /** Encode ALL post-process compute work (underwater + auto-exposure + 2-dispatch bloom) in 1 compute pass! */
  encodeCompute(encoder, hdrColorView, resolvedDepthView, dt, nearSurface, fullSubmerged) {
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

    // Update bloom uniforms
    if (p.bloomStrength > 0) {
      const th = p.bloomThreshold, knee = Math.max(th * 0.5, 1e-4);
      const bf = this._bloomF32, sz = this._bloomSizes;
      bf[0] = 1 / this.width; bf[1] = 1 / this.height;
      bf[2] = 1 / sz[0][0];   bf[3] = 1 / sz[0][1];
      bf[4] = 1 / sz[1][0];   bf[5] = 1 / sz[1][1];
      bf[6] = 1 / sz[2][0];   bf[7] = 1 / sz[2][1];
      bf[8] = th - knee; bf[9] = 2 * knee; bf[10] = 0.25 / knee; bf[11] = th;
      bf[12] = p.bloomClamp; bf[13] = 0; bf[14] = 0; bf[15] = 0;
      this.device.queue.writeBuffer(this.bloomUniBuf, 0, bf);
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

    const pass = encoder.beginComputePass();
    // 1. Underwater lens + half-res god-rays + apply (SKIPPED completely when above water!)
    if (nearSurface) {
      this._underwater.encodeCompute(pass, hdrColorView, resolvedDepthView, true, fullSubmerged);
      pass.setPipeline(this.uwPipe);
      pass.setBindGroup(0, this._uwBg);
      pass.dispatchWorkgroups(Math.ceil(this.width / 8), Math.ceil(this.height / 8), 1);
    }
    // 2. Auto-exposure single-workgroup metering + temporal adaptation
    if (p.autoExposure) {
      pass.setPipeline(this.expPipe);
      pass.setBindGroup(0, srcGroup.expBg);
      pass.dispatchWorkgroups(1, 1, 1);
    }
    // 3. 2-dispatch Compute Bloom (downsample to half/quarter/eighth, tent upsample to quarter-res -> 4x faster upsample!)
    if (p.bloomStrength > 0) {
      const s0 = this._bloomSizes[0];
      const s1 = this._bloomSizes[1];
      pass.setPipeline(this.blDnPipe);
      pass.setBindGroup(0, srcGroup.blDnBg);
      pass.dispatchWorkgroups(Math.ceil(s0[0] / 16), Math.ceil(s0[1] / 16), 1);
      pass.setPipeline(this.blUpPipe);
      pass.setBindGroup(0, this.blUpBg);
      pass.dispatchWorkgroups(Math.ceil(s1[0] / 8), Math.ceil(s1[1] / 8), 1);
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
    for (const t of this.bloomTexs) t.destroy();
    this.bloomOut?.destroy();
    this.expStateBuf.destroy();
    this.expUniBuf.destroy();
    this.bloomUniBuf.destroy();
    this.compUniBuf.destroy();
  }
}
