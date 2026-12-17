// Native WebGPU 1-Pass Workgroup-Shared SRAM Tessendorf Ocean FFT Simulation:
// Collapses 37 legacy WebGL2 fragment passes (evolve + 16 FFT stages + 4 assemble + 16 mipgen)
// into ONE single GPUComputePassEncoder:
//   - cs_init_spectrum (only when params dirty): JONSWAP + directional spreading + capillary fade -> h0 buffer
//   - cs_fft_horizontal (fused evolve + four radix-4 butterflies in 8 KiB of workgroup memory)
//   - cs_fft_vertical_assemble (column iFFT + Jacobian/slope/turbulence -> dispArray & slopeArray)
//   - MipGenerator (4 mip levels per dispatch, 3 displacement and 4 slope layers)

export const N = 256;
export const CASCADE_LENGTHS = [600, 85, 12, 2.1];
const G = 9.81;
const SIGMA_RHO = 7.4e-5;
const LOOP = 300;
const CASCADES = CASCADE_LENGTHS.length;
// The 2.1 m band affects slope and roughness only. The surface, spray,
// camera lens and buoyancy probes sample displacement layers 0 through 2.
const DISP_LAYERS = 3;

export const defaultOceanParams = () => ({
  windSpeed: 9,
  windDirection: 20,
  fetchKm: 120,
  spreadBlend: 0.85,
  windSwell: 0.25,
  gamma: 3.3,
  shortWavesFade: 0.04,
  capillaryFade: 0.08,
  waveScale: 1,
  swellScale: 0.7,
  swellWindSpeed: 7,
  swellDirection: -15,
  swellFetchKm: 900,
  swellSwell: 1,
  choppiness: 0.85,
  foamRecovery: 0.7,
  timeScale: 1,
});

function jonswapParams(windSpeed, fetchKm) {
  const fetch = fetchKm * 1000;
  return {
    alpha: 0.076 * Math.pow((G * fetch) / (windSpeed * windSpeed), -0.22),
    peakOmega: 22 * Math.pow((windSpeed * fetch) / (G * G), -0.33),
  };
}

const OCEAN_COMMON_WGSL = /* wgsl */`
const N: u32 = ${N}u;
const PI: f32 = 3.14159265359;
const TWO_PI: f32 = 6.28318530718;
const G: f32 = ${G.toFixed(2)};
const ST: f32 = ${SIGMA_RHO.toExponential()};
const LOOP_S: f32 = ${LOOP.toFixed(1)};

fn cmul(a: vec2f, b: vec2f) -> vec2f {
  return vec2f(a.x * b.x - a.y * b.y, a.x * b.y + a.y * b.x);
}

fn omega(k: f32) -> f32 {
  return sqrt(G * k + ST * k * k * k);
}

fn cascadeLen(lengths: vec4f, c: u32) -> f32 {
  if (c == 0u) { return lengths.x; }
  if (c == 1u) { return lengths.y; }
  if (c == 2u) { return lengths.z; }
  return lengths.w;
}

fn cascadeCut(cuts: vec4f, c: u32) -> f32 {
  if (c == 0u) { return cuts.x; }
  if (c == 1u) { return cuts.y; }
  if (c == 2u) { return cuts.z; }
  return cuts.w;
}
`;

export const OCEAN_INIT_WGSL = /* wgsl */`
${OCEAN_COMMON_WGSL}

struct InitUniforms {
  specA0: vec4f, // scale, angle, spreadBlend, swell
  specA1: vec4f,
  specB0: vec4f, // alpha, peakOmega, gamma, shortWavesFade
  specB1: vec4f,
  lengths: vec4f,
  cuts: vec4f,
  capFadeSeed: vec4f, // x = capFade, y = seed (as u32 bits via bitcast or float), zw = 0
};

@group(0) @binding(0) var<uniform> u_init: InitUniforms;
@group(0) @binding(1) var<storage, read_write> h0Buf: array<vec4f>;

fn pcg2d(vIn: vec2u) -> vec2u {
  var v = vIn * 1664525u + 1013904223u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v = v ^ (v >> vec2u(16u));
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v = v ^ (v >> vec2u(16u));
  return v;
}

fn gauss(id: vec2i, c: u32) -> vec2f {
  let seed = u32(u_init.capFadeSeed.y);
  let h = pcg2d(vec2u(id) + vec2u(c * 7919u, c * 104729u) + vec2u(seed));
  let u1 = (f32(h.x) + 1.0) / 4294967296.0;
  let u2 = f32(h.y) / 4294967296.0;
  let r = sqrt(-2.0 * log(u1));
  return r * vec2f(cos(TWO_PI * u2), sin(TWO_PI * u2));
}

fn jonswap(w: f32, a: vec4f, b: vec4f) -> f32 {
  let wp = b.y;
  let sigma = select(0.09, 0.07, w <= wp);
  let r = exp(-(w - wp) * (w - wp) / (2.0 * sigma * sigma * wp * wp));
  let iw = 1.0 / w;
  let q = wp * iw;
  return a.x * b.x * G * G * iw * iw * iw * iw * iw * exp(-1.25 * q * q * q * q) * pow(b.z, r);
}

fn normalisation(s: f32) -> f32 {
  let s2 = s * s;
  let s3 = s2 * s;
  let s4 = s3 * s;
  if (s < 5.0) { return -0.000564 * s4 + 0.00776 * s3 - 0.044 * s2 + 0.192 * s + 0.163; }
  return -4.80e-08 * s4 + 1.07e-05 * s3 - 9.53e-04 * s2 + 5.90e-02 * s + 3.93e-01;
}

fn directional(theta: f32, w: f32, a: vec4f, b: vec4f) -> f32 {
  let x = w / b.y;
  var s = select(6.97 * pow(x, 5.0), 9.77 * pow(x, -2.5), x > 1.0);
  s += 16.0 * tanh(min(x, 20.0)) * a.w * a.w;
  let t = theta - a.y;
  let cosine2s = normalisation(s) * pow(abs(cos(0.5 * t)), 2.0 * s);
  return mix((2.0 / PI) * cos(t) * cos(t), cosine2s, a.z);
}

fn evalH0(id: vec2i, c: u32) -> vec2f {
  let L = cascadeLen(u_init.lengths, c);
  let dk = TWO_PI / L;
  let k = vec2f(id - vec2i(i32(N / 2u))) * dk;
  let kl = length(k);
  let lo = select(cascadeCut(u_init.cuts, c - 1u), 1e-4, c == 0u);
  let hi = select(cascadeCut(u_init.cuts, c), 1e4, c == 3u);
  if (kl < lo || kl > hi) { return vec2f(0.0); }
  let w = omega(kl);
  let dwdk = (G + 3.0 * ST * kl * kl) / (2.0 * w);
  let theta = atan2(k.y, k.x);
  var S = 0.0;
  let specAs = array<vec4f, 2>(u_init.specA0, u_init.specA1);
  let specBs = array<vec4f, 2>(u_init.specB0, u_init.specB1);
  for (var i = 0u; i < 2u; i++) {
    if (specAs[i].x <= 0.0) { continue; }
    let fade = select(specBs[i].w, u_init.capFadeSeed.x, c == 3u);
    S += jonswap(w, specAs[i], specBs[i]) * directional(theta, w, specAs[i], specBs[i]) * exp(-fade * fade * kl * kl);
  }
  return gauss(id, c) * sqrt(max(2.0 * S * dwdk / kl * dk * dk, 0.0));
}

@compute @workgroup_size(8, 8, 1)
fn cs_init_spectrum(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= N || gid.y >= N || gid.z >= 4u) { return; }
  let id = vec2i(i32(gid.x), i32(gid.y));
  let negId = vec2i((i32(N) - id.x) % i32(N), (i32(N) - id.y) % i32(N));
  let a = evalH0(id, gid.z);
  let b = evalH0(negId, gid.z);
  let idx = (gid.z * N + gid.y) * N + gid.x;
  h0Buf[idx] = vec4f(a.x, a.y, b.x, -b.y);
}
`;

// The two transforms share a butterfly implementation. Pack four complex
// fields in two vec4f values and keep the intermediate spectra at full f32.
const FFT_COMMON_WGSL = /* wgsl */`
${OCEAN_COMMON_WGSL}
const DISP_LAYERS = ${DISP_LAYERS}u;

struct StepUniforms {
  lengths: vec4f,
  params: vec4f, // x = time, y = lambda (choppiness), z = dt, w = foamRecovery
};

@group(0) @binding(0) var<uniform> u_step: StepUniforms;

var<workgroup> sm0: array<vec4f, 256>;
var<workgroup> sm1: array<vec4f, 256>;

struct Fields {
  a: vec4f,
  b: vec4f,
};

fn rotatePair(w: vec2f, v: vec4f) -> vec4f {
  return vec4f(cmul(w, v.xy), cmul(w, v.zw));
}
`;

const ROWS_WGSL = /* wgsl */`
@group(0) @binding(1) var<storage, read> h0Buf: array<vec4f>;
@group(0) @binding(2) var<storage, read_write> mid0Buf: array<vec4f>;
@group(0) @binding(3) var<storage, read_write> mid1Buf: array<vec4f>;

fn pack2(a: vec2f, b: vec2f) -> vec2f {
  return vec2f(a.x - b.y, a.y + b.x);
}

fn readPoint(srcX: u32, y: u32, c: u32) -> Fields {
  let L = cascadeLen(u_step.lengths, c);
  let k = vec2f(f32(i32(srcX) - 128), f32(i32(y) - 128)) * (TWO_PI / L);
  let kl = length(k);
  let ik = select(0.0, 1.0 / kl, kl > 1e-6);
  let W0 = TWO_PI / LOOP_S;
  let ph = TWO_PI * fract(floor(omega(kl) / W0) * (u_step.params.x / LOOP_S));
  let e = vec2f(cos(ph), sin(ph));
  let h0 = h0Buf[(c * N + y) * N + srcX];
  let h = cmul(h0.xy, e) + cmul(h0.zw, vec2f(e.x, -e.y));
  let ih = vec2f(-h.y, h.x);

  let dx = ih * (k.x * ik);
  let dz = ih * (k.y * ik);
  let dxdx = -h * (k.x * k.x * ik);
  let dzdz = -h * (k.y * k.y * ik);
  let dxdz = -h * (k.x * k.y * ik);
  let dydx = ih * k.x;
  let dydz = ih * k.y;

  return Fields(vec4f(pack2(dx, dz), pack2(h, dxdz)),
                vec4f(pack2(dydx, dydz), pack2(dxdx, dzdz)));
}

fn writePoint(x: u32, y: u32, c: u32, a: vec4f, b: vec4f) {
  let idx = midIndex(x, y, c);
  if (c < DISP_LAYERS) { mid0Buf[idx] = a; }
  mid1Buf[idx] = b;
}
`;

const COLUMNS_WGSL = /* wgsl */`
@group(0) @binding(1) var<storage, read> mid0Buf: array<vec4f>;
@group(0) @binding(2) var<storage, read> mid1Buf: array<vec4f>;
@group(0) @binding(3) var dispPrevTex: texture_2d_array<f32>;
@group(0) @binding(4) var dispOutTex: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(5) var slopeOutTex: texture_storage_2d_array<rgba16float, write>;

fn readPoint(y: u32, x: u32, c: u32) -> Fields {
  let idx = midIndex(x, y, c);
  // Both radix kernels keep identical barriers and independent A/B
  // butterflies. The last workgroup layer only needs the B transform.
  var a = vec4f(0.0);
  if (c < DISP_LAYERS) { a = mid0Buf[idx]; }
  return Fields(a, mid1Buf[idx]);
}

fn writePoint(tid: u32, x: u32, c: u32, raw0: vec4f, raw1: vec4f) {
  // Undo centred-k shift + assemble displacement, turbulence, and LEAN slope moments
  let shiftSgn = select(-1.0, 1.0, ((x + tid) & 1u) == 0u);
  let b = raw1 * shiftSgn; // Dyx, Dyz, Dxx, Dzz
  let lam = u_step.params.y;
  let dxx = lam * b.z;
  let dzz = lam * b.w;
  let slope = b.xy / max(vec2f(1.0 + dxx, 1.0 + dzz), vec2f(0.2));
  if (c < DISP_LAYERS) {
    let a = raw0 * shiftSgn; // Dx, Dz, Dy, Dxz
    let dt = u_step.params.z;
    let foamRec = u_step.params.w;
    let dxz = lam * a.w;
    let jac = (1.0 + dxx) * (1.0 + dzz) - dxz * dxz;
    let prev = textureLoad(dispPrevTex, vec2i(i32(x), i32(tid)), i32(c), 0).w;
    let turb = min(jac, prev + dt * foamRec / max(jac, 0.5));
    textureStore(dispOutTex, vec2i(i32(x), i32(tid)), i32(c), vec4f(lam * a.x, a.z, lam * a.y, turb));
  }
  textureStore(slopeOutTex, vec2i(i32(x), i32(tid)), i32(c), vec4f(slope.x, slope.y, slope.x * slope.x, slope.y * slope.y));
}
`;

// Gelatin's ocean-ifft.mjs uses 16x16 tiles between row and column transforms,
// reducing the stride within a tile from 256 to 16. Preserve the four-band
// water demo's original full-f32 intermediate buffers and spectrum.
const RADIX4_WGSL = /* wgsl */`
fn midIndex(x: u32, y: u32, c: u32) -> u32 {
  let tile = (y >> 4u) * 16u + (x >> 4u);
  return c * N * N + tile * 256u + (y & 15u) * 16u + (x & 15u);
}

struct Four {
  v0: vec4f,
  v1: vec4f,
  v2: vec4f,
  v3: vec4f,
};

// Positive exponent, unnormalised inverse transform. Multiplication by i
// amounts to swapping and negating components in both complex pairs.
fn butterfly(a: vec4f, b: vec4f, c: vec4f, d: vec4f) -> Four {
  let odd = b - d;
  let iOdd = vec4f(-odd.y, odd.x, -odd.w, odd.z);
  return Four((a + c) + (b + d), (a - c) + iOdd,
              (a + c) - (b + d), (a - c) - iOdd);
}

fn stageWrite(i: u32, m: u32, a: Four, b: Four) {
  sm0[i] = a.v0;
  sm0[i + m] = a.v1;
  sm0[i + 2u * m] = a.v2;
  sm0[i + 3u * m] = a.v3;
  sm1[i] = b.v0;
  sm1[i + m] = b.v1;
  sm1[i + 2u * m] = b.v2;
  sm1[i + 3u * m] = b.v3;
}

fn transform(tid: u32, line: u32, c: u32) {
  // Each lane reads four samples separated by N/4. Their digit-reversed
  // destinations are consecutive, so the unity-twiddle first stage can
  // execute directly in registers, before the first shared-memory write.
  let p0 = readPoint(tid, line, c);
  let p1 = readPoint(tid + 64u, line, c);
  let p2 = readPoint(tid + 128u, line, c);
  let p3 = readPoint(tid + 192u, line, c);
  let base = ((tid & 3u) << 6u) | ((tid & 12u) << 2u) | ((tid & 48u) >> 2u);
  stageWrite(base, 1u, butterfly(p0.a, p1.a, p2.a, p3.a),
                       butterfly(p0.b, p1.b, p2.b, p3.b));

  // The 64 butterflies in one stage own disjoint sets of four elements.
  // Only the three inter-stage boundaries require a barrier.
  for (var m = 4u; m <= 64u; m <<= 2u) {
    workgroupBarrier();
    let k = tid & (m - 1u);
    let i = (tid - k) * 4u + k;
    let angle = (0.5 * PI) * f32(k) / f32(m);
    let w = vec2f(cos(angle), sin(angle));
    let w2 = cmul(w, w);
    let w3 = cmul(w2, w);
    let a = butterfly(sm0[i], rotatePair(w, sm0[i + m]),
      rotatePair(w2, sm0[i + 2u * m]), rotatePair(w3, sm0[i + 3u * m]));
    let b = butterfly(sm1[i], rotatePair(w, sm1[i + m]),
      rotatePair(w2, sm1[i + 2u * m]), rotatePair(w3, sm1[i + 3u * m]));
    if (m == 64u) {
      writePoint(i, line, c, a.v0, b.v0);
      writePoint(i + 64u, line, c, a.v1, b.v1);
      writePoint(i + 128u, line, c, a.v2, b.v2);
      writePoint(i + 192u, line, c, a.v3, b.v3);
    } else {
      stageWrite(i, m, a, b);
    }
  }
}
`;

// Keep the original 256-lane, linear-layout path for controlled GPU A/B runs.
// Only the selected kernels are compiled and dispatched.
const RADIX2_WGSL = /* wgsl */`
fn midIndex(x: u32, y: u32, c: u32) -> u32 {
  return (c * N + y) * N + x;
}

fn transform(tid: u32, line: u32, c: u32) {
  let p = readPoint(reverseBits(tid) >> 24u, line, c);
  sm0[tid] = p.a;
  sm1[tid] = p.b;
  workgroupBarrier();
  for (var s = 0u; s < 8u; s++) {
    let half = 1u << s;
    let isOdd = (tid & half) != 0u;
    let partner = tid ^ half;
    let j = tid & (half - 1u);
    let ang = PI * f32(j) / f32(half);
    let tw = vec2f(cos(ang), sin(ang));
    let a0 = sm0[tid];
    let b0 = sm0[partner];
    let a1 = sm1[tid];
    let b1 = sm1[partner];
    workgroupBarrier();
    let sgn = select(1.0, -1.0, isOdd);
    sm0[tid] = select(a0, b0, isOdd) + sgn * rotatePair(tw, select(b0, a0, isOdd));
    sm1[tid] = select(a1, b1, isOdd) + sgn * rotatePair(tw, select(b1, a1, isOdd));
    workgroupBarrier();
  }
  writePoint(tid, line, c, sm0[tid], sm1[tid]);
}
`;

export function oceanFftShaders(radix = 4) {
  if (radix !== 4 && radix !== 2) throw new RangeError('Expected FFT radix 2 or 4');
  const kernel = radix === 4 ? RADIX4_WGSL : RADIX2_WGSL;
  const shader = (io, name, axis) => /* wgsl */`
${FFT_COMMON_WGSL}
${io}
${kernel}
@compute @workgroup_size(${radix === 4 ? 64 : 256}, 1, 1)
fn ${name}(@builtin(workgroup_id) wid: vec3u, @builtin(local_invocation_id) lid: vec3u) {
  transform(lid.x, wid.${axis}, wid.z);
}
`;
  return {
    horizontal: shader(ROWS_WGSL, 'cs_fft_horizontal', 'y'),
    vertical: shader(COLUMNS_WGSL, 'cs_fft_vertical_assemble', 'x'),
  };
}

const DEFAULT_FFT = oceanFftShaders();
export const OCEAN_FFT_H_WGSL = DEFAULT_FFT.horizontal;
export const OCEAN_FFT_V_ASSEMBLE_WGSL = DEFAULT_FFT.vertical;

// Single-thread dispatch reading mip-8 (1x1) mean slope variance across all 4 cascades (kills 800k vertex texture fetches/frame!)
export const OCEAN_SLOPE_VAR_WGSL = /* wgsl */`
@group(0) @binding(0) var slopeTex: texture_2d_array<f32>;
@group(0) @binding(1) var<storage, read_write> outVar: array<vec4f, 1>;

@compute @workgroup_size(1, 1, 1)
fn cs_slope_var() {
  let m0 = textureLoad(slopeTex, vec2i(0, 0), 0, 8);
  let m1 = textureLoad(slopeTex, vec2i(0, 0), 1, 8);
  let m2 = textureLoad(slopeTex, vec2i(0, 0), 2, 8);
  let m3 = textureLoad(slopeTex, vec2i(0, 0), 3, 8);
  outVar[0] = vec4f(m0.z + m0.w + m1.z + m1.w + m2.z + m2.w + m3.z + m3.w, 0.0, 0.0, 0.0);
}
`;

const CLEAR_TURB_WGSL = /* wgsl */`
@group(0) @binding(0) var dstTex: texture_storage_2d_array<rgba16float, write>;
@compute @workgroup_size(8, 8, 1)
fn cs_clear_turb(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${N}u || gid.y >= ${N}u || gid.z >= ${DISP_LAYERS}u) { return; }
  textureStore(dstTex, vec2i(gid.xy), i32(gid.z), vec4f(0.0, 0.0, 0.0, 1.0));
}
`;

export class OceanSim {
  constructor(device, mipgen, params = defaultOceanParams(), { radix = 4 } = {}) {
    const fft = radix === 4 ? DEFAULT_FFT : oceanFftShaders(radix);
    this.radix = radix;
    this.device = device;
    this.mipgen = mipgen;
    this.params = params;
    this.lengths = CASCADE_LENGTHS;
    this.time = 0;
    this.dirty = true;
    this.parity = 0;
    this.mipCount = Math.floor(Math.log2(N)) + 1; // 9 mips (256..1)

    const layerBytes = N * N * 16; // One vec4f per sample, 1 MiB per layer.
    const STOR = GPUBufferUsage.STORAGE;
    this.h0Buf = device.createBuffer({ size: CASCADES * layerBytes, usage: STOR, label: 'ocean-h0' });
    this.mid0Buf = device.createBuffer({ size: DISP_LAYERS * layerBytes, usage: STOR, label: 'ocean-mid0' });
    this.mid1Buf = device.createBuffer({ size: CASCADES * layerBytes, usage: STOR, label: 'ocean-mid1' });
    this.slopeVarBuf = device.createBuffer({ size: 16, usage: STOR | GPUBufferUsage.COPY_DST, label: 'ocean-slope-var' });

    this.initUniformBuf = device.createBuffer({ size: 112, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this.stepUniformBuf = device.createBuffer({ size: 32, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this._initF32 = new Float32Array(28);
    this._stepF32 = new Float32Array(8);

    const texUsage = GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING;
    const mkArr = (label, layers) => device.createTexture({
      size: [N, N, layers],
      mipLevelCount: this.mipCount,
      format: 'rgba16float',
      usage: texUsage,
      label,
    });
    // Ping-pong displacement arrays (for turbulence temporal carry), single slope array (overwritten each frame)
    this.dispTex = [mkArr('ocean-disp-0', DISP_LAYERS), mkArr('ocean-disp-1', DISP_LAYERS)];
    this.slopeTex = mkArr('ocean-slope', CASCADES);
    const view = (tex, layers, mipLevelCount = this.mipCount) => tex.createView({
      dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: layers, baseMipLevel: 0, mipLevelCount,
    });
    this.dispViews = this.dispTex.map(t => view(t, DISP_LAYERS));
    this.slopeView = view(this.slopeTex, CASCADES);
    const dispBase = this.dispTex.map(t => view(t, DISP_LAYERS, 1));
    const slopeBase = view(this.slopeTex, CASCADES, 1);

    this._dispMipPlans = this.dispTex.map((t) => mipgen.preparePow2(t, N, N, this.mipCount, DISP_LAYERS, 'rgba16float'));
    this._slopeMipPlan = mipgen.preparePow2(this.slopeTex, N, N, this.mipCount, CASCADES, 'rgba16float');

    // Pipelines
    const initBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    this.initPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [initBgl] }),
      compute: { module: device.createShaderModule({ code: OCEAN_INIT_WGSL }), entryPoint: 'cs_init_spectrum' },
    });
    this.initBg = device.createBindGroup({
      layout: initBgl,
      entries: [
        { binding: 0, resource: { buffer: this.initUniformBuf } },
        { binding: 1, resource: { buffer: this.h0Buf } },
      ],
    });

    const hBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    this.hPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [hBgl] }),
      compute: { module: device.createShaderModule({ code: fft.horizontal }), entryPoint: 'cs_fft_horizontal' },
    });
    this.hBg = device.createBindGroup({
      layout: hBgl,
      entries: [
        { binding: 0, resource: { buffer: this.stepUniformBuf } },
        { binding: 1, resource: { buffer: this.h0Buf } },
        { binding: 2, resource: { buffer: this.mid0Buf } },
        { binding: 3, resource: { buffer: this.mid1Buf } },
      ],
    });

    const vBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'read-only-storage' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d-array' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d-array' } },
      ],
    });
    this.vPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [vBgl] }),
      compute: { module: device.createShaderModule({ code: fft.vertical }), entryPoint: 'cs_fft_vertical_assemble' },
    });
    this.vBg = [0, 1].map((prev) => device.createBindGroup({
      layout: vBgl,
      entries: [
        { binding: 0, resource: { buffer: this.stepUniformBuf } },
        { binding: 1, resource: { buffer: this.mid0Buf } },
        { binding: 2, resource: { buffer: this.mid1Buf } },
        { binding: 3, resource: dispBase[prev] },
        { binding: 4, resource: dispBase[prev ^ 1] },
        { binding: 5, resource: slopeBase },
      ],
    }));

    const varBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'storage' } },
      ],
    });
    this.varPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [varBgl] }),
      compute: { module: device.createShaderModule({ code: OCEAN_SLOPE_VAR_WGSL }), entryPoint: 'cs_slope_var' },
    });
    this.varBg = device.createBindGroup({
      layout: varBgl,
      entries: [
        { binding: 0, resource: this.slopeView },
        { binding: 1, resource: { buffer: this.slopeVarBuf } },
      ],
    });

    // Initialise turbulence to 1 (no foam) on first use and on camera cuts.
    const clrBgl = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d-array' } }],
    });
    const clrPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [clrBgl] }),
      compute: { module: device.createShaderModule({ code: CLEAR_TURB_WGSL }), entryPoint: 'cs_clear_turb' },
    });
    this.clearPipe = clrPipe;
    this.clearGroups = dispBase.map(resource => device.createBindGroup({
      layout: clrBgl, entries: [{ binding: 0, resource }],
    }));
    this.reset();
  }

  reset() {
    this.time = this.parity = 0;
    this.needsClear = true;
  }

  get currentDispView() { return this.dispViews[this.parity]; }
  get currentSlopeView() { return this.slopeView; }

  _writeInitUniforms() {
    const p = this.params, f = this._initF32;
    const wind = jonswapParams(p.windSpeed, p.fetchKm);
    const swell = jonswapParams(p.swellWindSpeed, p.swellFetchKm);
    const rad = Math.PI / 180;
    f[0] = p.waveScale; f[1] = p.windDirection * rad; f[2] = p.spreadBlend; f[3] = p.windSwell;
    f[4] = p.swellScale * p.waveScale; f[5] = p.swellDirection * rad; f[6] = 1; f[7] = p.swellSwell;
    f[8] = wind.alpha; f[9] = wind.peakOmega; f[10] = p.gamma; f[11] = p.shortWavesFade;
    f[12] = swell.alpha; f[13] = swell.peakOmega; f[14] = p.gamma; f[15] = p.shortWavesFade;
    f[16] = CASCADE_LENGTHS[0]; f[17] = CASCADE_LENGTHS[1]; f[18] = CASCADE_LENGTHS[2]; f[19] = CASCADE_LENGTHS[3];
    f[20] = (2 * Math.PI / CASCADE_LENGTHS[1]) * 6;
    f[21] = (2 * Math.PI / CASCADE_LENGTHS[2]) * 6;
    f[22] = (2 * Math.PI / CASCADE_LENGTHS[3]) * 6;
    f[23] = 0;
    f[24] = p.capillaryFade; f[25] = 1337; f[26] = 0; f[27] = 0;
    this.device.queue.writeBuffer(this.initUniformBuf, 0, f);
  }

  /** Encode spectrum init (if dirty) + fused H-FFT + fused V-FFT/Assemble + 9-mip pyramid onto `pass`. */
  encode(pass, dt) {
    if (this.needsClear) {
      // The other texture is overwritten in full by the vertical FFT.
      pass.setPipeline(this.clearPipe);
      pass.setBindGroup(0, this.clearGroups[this.parity]);
      pass.dispatchWorkgroups(32, 32, DISP_LAYERS);
      this.needsClear = false;
    }
    const p = this.params;
    const simDt = dt * p.timeScale;
    this.time = (this.time + simDt) % LOOP;

    if (this.dirty) {
      this._writeInitUniforms();
      pass.setPipeline(this.initPipe);
      pass.setBindGroup(0, this.initBg);
      pass.dispatchWorkgroups(32, 32, CASCADES);
      this.dirty = false;
    }

    const sf = this._stepF32;
    sf[0] = CASCADE_LENGTHS[0]; sf[1] = CASCADE_LENGTHS[1]; sf[2] = CASCADE_LENGTHS[2]; sf[3] = CASCADE_LENGTHS[3];
    sf[4] = this.time; sf[5] = p.choppiness; sf[6] = simDt; sf[7] = p.foamRecovery;
    this.device.queue.writeBuffer(this.stepUniformBuf, 0, sf);

    // 1. Evolve and transform rows in 8 KiB workgroup memory.
    pass.setPipeline(this.hPipe);
    pass.setBindGroup(0, this.hBg);
    pass.dispatchWorkgroups(1, N, CASCADES);

    // 2. Transform columns and assemble Jacobian, slopes and turbulence.
    const prev = this.parity;
    const next = prev ^ 1;
    pass.setPipeline(this.vPipe);
    pass.setBindGroup(0, this.vBg[prev]);
    pass.dispatchWorkgroups(N, 1, CASCADES);

    // 3. Full 9-level mip pyramids for both dispTex[next] and slopeTex + 1-thread mip-8 variance summary
    this.mipgen.encode(pass, this._dispMipPlans[next]);
    this.mipgen.encode(pass, this._slopeMipPlan);
    pass.setPipeline(this.varPipe);
    pass.setBindGroup(0, this.varBg);
    pass.dispatchWorkgroups(1, 1, 1);

    this.parity = next;
  }

  dispose() {
    this.h0Buf.destroy();
    this.mid0Buf.destroy();
    this.mid1Buf.destroy();
    this.slopeVarBuf.destroy();
    this.initUniformBuf.destroy();
    this.stepUniformBuf.destroy();
    for (const t of this.dispTex) t.destroy();
    this.slopeTex.destroy();
  }
}
