// Native WebGPU Hillaire 2020 HDR Sky + Clouds Cubemap (1024^2 x 6 rgba16float, 11 mips) +
// zero-overdraw sky background render pass (Reversed-Z z=0 equal test) with limb-darkened analytic sun disc.
import { Atmosphere, ATMO_COMMON_WGSL, OBSERVER_ALTITUDE, atmosphereCoefficients, transmittance } from './atmosphere.js';
import { WATER_UNIFORMS_WGSL } from '../water/waterWgsl.js';

const CUBE_SIZE = 1024;
const IRR_SIZE = 32;
const PREF_SIZE = 64;
const PREF_MIPS = 5;
const CLOUD_SIZE = 96;
const BAND_ROWS = 8;

function matchesSky(next, p, elevation, azimuth, cloudCoverage) {
  return next && next.elevation === elevation && next.azimuth === azimuth &&
    next.cloudCoverage === cloudCoverage && next.turbidity === p.turbidity &&
    next.rayleigh === p.rayleigh && next.sunIntensity === p.sunIntensity;
}

const smoothstepJs = (x, a, b) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// Reusable periodic noise volume, built on the GPU during the first cloudy sky bake.
// Whole-cell wrapping keeps both interpolation and Worley sites continuous at tile seams.
export const CLOUD_NOISE_WGSL = /* wgsl */`
@group(0) @binding(0) var dst: texture_storage_3d<rgba8unorm, write>;

fn site(cell: vec3i, period: i32) -> vec3f {
  let i = vec3u(cell & vec3i(period - 1));
  var h = (i.x * 1597334677u) ^ (i.y * 3812015801u) ^ (i.z * 2798796415u) ^ 0xf24512a9u;
  h = (h ^ (h >> 16u)) * 0x7feb352du;
  h = (h ^ (h >> 15u)) * 0x846ca68bu;
  h ^= h >> 16u;
  return vec3f(vec3u(h, h >> 10u, h >> 20u) & vec3u(1023u)) / 1023.0;
}

fn valueNoise(uv: vec3f, period: i32) -> f32 {
  let p = uv * f32(period);
  let i = vec3i(p);
  let u = smoothstep(vec3f(0.0), vec3f(1.0), fract(p));
  var v = 0.0;
  for (var k = 0; k < 8; k++) {
    let corner = vec3i(k & 1, (k >> 1u) & 1, k >> 2u);
    let w = mix(1.0 - u, u, vec3f(corner));
    v += site(i + corner, period).x * w.x * w.y * w.z;
  }
  return v;
}

fn cellular(uv: vec3f, period: i32) -> f32 {
  let p = uv * f32(period);
  let i = vec3i(p);
  var r2 = 1.0;
  for (var z = -1; z <= 1; z++) {
    for (var y = -1; y <= 1; y++) {
      for (var x = -1; x <= 1; x++) {
        let cell = i + vec3i(x, y, z);
        let delta = p - (vec3f(cell) + site(cell, period));
        r2 = min(r2, dot(delta, delta));
      }
    }
  }
  return 1.0 - sqrt(r2);
}

@compute @workgroup_size(4, 4, 4)
fn cs_cloud_noise(@builtin(global_invocation_id) id: vec3u) {
  let uv = (vec3f(id) + 0.5) / ${CLOUD_SIZE}.0;
  let weather = mix(valueNoise(uv, 8), valueNoise(uv, 16), 0.28);
  let billow = mix(cellular(uv, 16), cellular(uv, 32), 0.33);
  // The previously unused alpha channel carries the fine turbulent edges.
  // A whole number of periods keeps the field continuous across its seams.
  textureStore(dst, vec3i(id), vec4f(mix(weather, billow, 0.33), billow, valueNoise(uv, 32), valueNoise(uv, 64)));
}
`;

export const SKY_CUBE_BAKE_WGSL = /* wgsl */`
${ATMO_COMMON_WGSL}

// Local tangent space, kilometres. A common condensation level gives cumulus flat bases.
const CLOUD_FLOOR: f32 = 1.3;
const CLOUD_DEPTH: f32 = 1.85;
const CLOUD_H: f32 = CLOUD_FLOOR + CLOUD_DEPTH * 0.5;
const WATER_BODY: vec3f = vec3f(0.02, 0.035, 0.045);

@group(0) @binding(0) var<uniform> u_atmo: AtmoUniforms;
@group(0) @binding(1) var transTex: texture_2d<f32>;
@group(0) @binding(2) var skyViewTex: texture_2d<f32>;
@group(0) @binding(3) var linSmp: sampler;
@group(0) @binding(4) var dstCube: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(5) var clouds: texture_3d<f32>;
@group(0) @binding(6) var repeatSmp: sampler;

fn sampleTrans(h: f32, mu: f32) -> vec3f {
  return textureSampleLevel(transTex, linSmp, transUv(h, mu), 0.0).rgb;
}

fn sampleSkyView(d: vec3f, sunDir: vec3f) -> vec3f {
  let v = sqrt(asin(clamp(d.y, 0.0, 1.0)) / (0.5 * PI));
  let cosPhi = dot(d.xz, sunDir.xz) * inverseSqrt(max(dot(d.xz, d.xz) * dot(sunDir.xz, sunDir.xz), 1e-12));
  let u = sqrt(clamp(0.5 - 0.5 * cosPhi, 0.0, 1.0));
  return textureSampleLevel(skyViewTex, linSmp, toSub(vec2f(u, v), SKY_RES), 0.0).rgb;
}

fn faceDir(uv: vec2f, face: u32) -> vec3f {
  let c = uv * 2.0 - 1.0;
  if (face == 0u) { return vec3f( 1.0, -c.y, -c.x); }
  if (face == 1u) { return vec3f(-1.0, -c.y,  c.x); }
  if (face == 2u) { return vec3f( c.x,  1.0,  c.y); }
  if (face == 3u) { return vec3f( c.x, -1.0, -c.y); }
  if (face == 4u) { return vec3f( c.x, -c.y,  1.0); }
  return vec3f(-c.x, -c.y, -1.0);
}

fn cloudUV(p: vec3f) -> vec3f {
  // Wind shear displaces the high towers a little farther downwind than
  // their bases. Both the solar and viewing rays traverse the same volume.
  let rise = p.y - CLOUD_FLOOR;
  let q = p + vec3f(0.113, 0.0, -0.058) * (rise * rise);
  return q * vec3f(1.0, 1.18, 1.0) / 24.0 + vec3f(0.37, 0.61, 0.18);
}

fn cloudShape(p: vec3f, h: f32, threshold: f32) -> f32 {
  let field = textureSampleLevel(clouds, repeatSmp, cloudUV(p), 0.0);
  let weather = field.r + 0.085 * (field.a - 0.5);
  let y = h - 0.23;
  return weather - threshold - 0.365 * y * y - 0.25 * smoothstep(0.78, 1.0, h);
}

// Four increasingly broad steps along the solar ray. The multiple-scattering
// term below uses the same optical depth with a longer effective mean free path.
fn cloudShadow(p: vec3f, sun: vec3f, threshold: f32) -> f32 {
  var od = 0.0;
  var stepLen = 0.095;
  var t = 0.0;
  for (var j = 0; j < 4; j++) {
    let q = p + sun * (t + 0.5 * stepLen);
    let h = (q.y - CLOUD_FLOOR) / CLOUD_DEPTH;
    if (h >= 1.0 || h < 0.0) { break; }
    od += smoothstep(-0.035, 0.135, cloudShape(q, h, threshold)) * stepLen;
    t += stepLen;
    stepLen *= 2.1;
  }
  return od * 8.0;
}

// Integrate premultiplied radiance and remaining transmission front to back.
// Sample on concentric shells centred on the observer. Neighbouring rays share
// sample radii even at grazing angles, avoiding horizon stripes and dither noise.
fn cloudLayer(d: vec3f, sunDir: vec3f, sun: vec3f, ambient: vec3f, coverage: f32) -> vec4f {
  let threshold = 0.81 - coverage * 0.49;
  let base = CLOUD_FLOOR - OBS_H;
  let logStep = log((base + CLOUD_DEPTH) / base) / 24.0;
  let first = floor(-log(d.y) / logStep) + 0.5;
  let mu = clamp(dot(d, sunDir), -1.0, 1.0);
  let silver = 0.07 / (1.07 - mu);
  var through = 1.0;
  var light = vec3f(0.0);
  for (var k = 0; k <= 24; k++) {
    let t = base * exp((first + f32(k)) * logStep);
    let h = (t * d.y - base) / CLOUD_DEPTH;
    if (h <= 0.0 || h >= 1.0) { continue; }
    let ds = t * logStep;
    let p = d * t + vec3f(0.0, OBS_H, 0.0);
    let shape = cloudShape(p, h, threshold);
    let detailWeight = min(1.0, 0.20 / ds);
    if (shape < -0.018 - 0.13 * detailWeight) { continue; }
    // Resolve folds from about 200 m down to 25 m with a single lookup.
    // Fade their contribution on long, low rays near the horizon.
    let detail = textureSampleLevel(clouds, repeatSmp, cloudUV(p).zxy * 15.36, 0.0);
    let erosion = detailWeight * dot(detail - vec4f(0.495, 0.47, 0.5, 0.5), vec4f(0.083, 0.097, 0.046, 0.026));
    let density = smoothstep(-0.018, 0.119, shape + erosion) * smoothstep(0.0, 0.089, h);
    if (density <= 0.0) { continue; }
    // Replace the coarse estimate for the first few metres of the solar
    // ray with local density. Thin wisps admit more light than their core.
    let local = density - smoothstep(-0.035, 0.135, shape);
    let od = max(0.0, cloudShadow(p, sunDir, threshold) + 0.31 * local);
    let direct = exp(-od);
    let diffuse = exp(-0.29 * od);
    let sunlight = sun * (0.018 + 0.085 * diffuse + (0.175 + 0.5 * silver) * direct);
    let inscatter = ambient * (0.68 + 0.6 * h) + sunlight;
    let alpha = 1.0 - exp(-density * ds * 10.0);
    light += through * alpha * inscatter;
    through *= 1.0 - alpha;
    if (through < 0.008) { break; }
  }
  return vec4f(light, through);
}

@compute @workgroup_size(8, 8, 1)
fn cs_bake_sky_cube(@builtin(global_invocation_id) local: vec3u) {
  // The spare fourth Mie lane is zero for a full bake. A staged strip
  // uses the exact same integer texel coordinates and cloud integration.
  let gid = local + vec3u(0u, u32(u_atmo.mieParams.w), 0u);
  if (gid.x >= ${CUBE_SIZE}u || gid.y >= ${CUBE_SIZE}u || gid.z >= 6u) { return; }
  let uv = (vec2f(gid.xy) + 0.5) / f32(${CUBE_SIZE}u);
  let d = normalize(faceDir(uv, gid.z));
  let sunDir = u_atmo.sunDir.xyz;
  let sunColor = u_atmo.sunColor.xyz;
  let cloudCov = u_atmo.mieParams.z;
  let up = sampleSkyView(vec3f(0.0, 1.0, 0.0), sunDir);

  if (d.y < 0.0) {
    let F = 0.02 + 0.98 * pow(1.0 + d.y, 5.0);
    let body = WATER_BODY * (sunColor * max(sunDir.y, 0.0) + up);
    textureStore(dstCube, vec2i(gid.xy), i32(gid.z), vec4f(mix(body, sampleSkyView(vec3f(d.x, -d.y, d.z), sunDir), F), 1.0));
    return;
  }

  var col = sampleSkyView(d, sunDir);
  var vis = 1.0;
  if (d.y > 0.025 && cloudCov > 0.0) {
    let c = dot(d, sunDir);
    let r0 = RB + OBS_H;
    let rc = RB + CLOUD_H;
    let t = -r0 * d.y + sqrt(r0 * r0 * d.y * d.y + (rc - r0) * (rc + r0));
    let muV = (r0 * d.y + t) / rc;
    let muS = clamp((r0 * sunDir.y + t * c) / rc, -1.0, 1.0);
    let sun = u_atmo.rayleighIllum.w * sampleTrans(CLOUD_H, muS) * sunVisible(CLOUD_H, rc, muS);
    let layer = cloudLayer(d, sunDir, sun, up, cloudCov);
    let tv = clamp(sampleTrans(OBS_H, d.y) / max(sampleTrans(CLOUD_H, muV), vec3f(1e-4)), vec3f(0.0), vec3f(1.0));
    let fade = smoothstep(0.025, 0.115, d.y);
    col = mix(col, layer.rgb + col * layer.a, tv * fade);
    vis = mix(1.0, layer.a, fade);
  }
  textureStore(dstCube, vec2i(gid.xy), i32(gid.z), vec4f(col, vis));
}
`;

const CUBE_FACE_DIR_WGSL = /* wgsl */`
const PI: f32 = 3.14159265359;
const TWO_PI: f32 = 6.28318530718;

fn faceDir(uv: vec2f, face: u32) -> vec3f {
  let c = uv * 2.0 - 1.0;
  if (face == 0u) { return vec3f( 1.0, -c.y, -c.x); }
  if (face == 1u) { return vec3f(-1.0, -c.y,  c.x); }
  if (face == 2u) { return vec3f( c.x,  1.0,  c.y); }
  if (face == 3u) { return vec3f( c.x, -1.0, -c.y); }
  if (face == 4u) { return vec3f( c.x, -c.y,  1.0); }
  return vec3f(-c.x, -c.y, -1.0);
}

fn radicalInverseVdC(bitsIn: u32) -> f32 {
  var b = (bitsIn << 16u) | (bitsIn >> 16u);
  b = ((b & 0x55555555u) << 1u) | ((b & 0xAAAAAAAAu) >> 1u);
  b = ((b & 0x33333333u) << 2u) | ((b & 0xCCCCCCCCu) >> 2u);
  b = ((b & 0x0F0F0F0Fu) << 4u) | ((b & 0xF0F0F0F0u) >> 4u);
  b = ((b & 0x00FF00FFu) << 8u) | ((b & 0xFF00FF00u) >> 8u);
  return f32(b) * 2.3283064365386963e-10;
}
`;

// Cosine-weighted hemisphere irradiance bake (32^2 x 6 rgba16float) matching Three.js PMREMGenerator diffuse IBL
// (integrates full sphere including lower dark-ocean hemisphere; baked only inside sky.update() -> 0 steady-state cost!).
export const SKY_IRR_BAKE_WGSL = /* wgsl */`
${CUBE_FACE_DIR_WGSL}

@group(0) @binding(0) var skyCube: texture_cube<f32>;
@group(0) @binding(1) var linSmp: sampler;
@group(0) @binding(2) var dstIrr: texture_storage_2d_array<rgba16float, write>;

@compute @workgroup_size(8, 8, 1)
fn cs_bake_sky_irr(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${IRR_SIZE}u || gid.y >= ${IRR_SIZE}u || gid.z >= 6u) { return; }
  let uv = (vec2f(gid.xy) + 0.5) / f32(${IRR_SIZE}u);
  let N = normalize(faceDir(uv, gid.z));
  let upVec = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(N.y) > 0.999);
  let T = normalize(cross(upVec, N));
  let B = cross(N, T);

  const SAMPLES: u32 = 128u;
  const SA_TEXEL: f32 = 4.0 * PI / (6.0 * f32(${CUBE_SIZE}u) * f32(${CUBE_SIZE}u));
  var acc = vec3f(0.0);
  for (var i = 0u; i < SAMPLES; i++) {
    let u1 = (f32(i) + 0.5) / f32(SAMPLES);
    let u2 = radicalInverseVdC(i);
    let cosTheta = sqrt(max(1.0 - u2, 1e-6));
    let sinTheta = sqrt(max(u2, 0.0));
    let phi = TWO_PI * u1;
    let L = T * (cos(phi) * sinTheta) + B * (sin(phi) * sinTheta) + N * cosTheta;
    let saSample = PI / (f32(SAMPLES) * max(cosTheta, 0.05));
    let lod = clamp(0.5 * log2(saSample / SA_TEXEL), 2.0, 6.0);
    acc += textureSampleLevel(skyCube, linSmp, L, lod).rgb;
  }
  textureStore(dstIrr, vec2i(gid.xy), i32(gid.z), vec4f(acc / f32(SAMPLES), 1.0));
}
`;

// GGX importance-sampled specular PMREM prefilter bake (64^2 x 6 rgba16float, 5 mips: rough = 0, 0.25, 0.5, 0.75, 1.0).
export const SKY_PREF_BAKE_WGSL = /* wgsl */`
${CUBE_FACE_DIR_WGSL}

struct PrefParams {
  size: u32,
  pad0: u32,
  rough: f32,
  pad1: f32,
};

@group(0) @binding(0) var<uniform> u_pref: PrefParams;
@group(0) @binding(1) var skyCube: texture_cube<f32>;
@group(0) @binding(2) var linSmp: sampler;
@group(0) @binding(3) var dstPref: texture_storage_2d_array<rgba16float, write>;

@compute @workgroup_size(8, 8, 1)
fn cs_bake_sky_pref(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= u_pref.size || gid.y >= u_pref.size || gid.z >= 6u) { return; }
  let uv = (vec2f(gid.xy) + 0.5) / f32(u_pref.size);
  let N = normalize(faceDir(uv, gid.z));
  if (u_pref.rough <= 0.001) {
    let sharp = textureSampleLevel(skyCube, linSmp, N, 0.0).rgb;
    textureStore(dstPref, vec2i(gid.xy), i32(gid.z), vec4f(sharp, 1.0));
    return;
  }

  let upVec = select(vec3f(0.0, 1.0, 0.0), vec3f(1.0, 0.0, 0.0), abs(N.y) > 0.999);
  let T = normalize(cross(upVec, N));
  let B = cross(N, T);
  let a = max(u_pref.rough * u_pref.rough, 1e-4);
  let a2 = a * a;

  const SAMPLES: u32 = 64u;
  const SA_TEXEL: f32 = 4.0 * PI / (6.0 * f32(${CUBE_SIZE}u) * f32(${CUBE_SIZE}u));
  var acc = vec3f(0.0);
  var wSum = 0.0;
  for (var i = 0u; i < SAMPLES; i++) {
    let u1 = (f32(i) + 0.5) / f32(SAMPLES);
    let u2 = radicalInverseVdC(i);
    let phi = TWO_PI * u1;
    let cosTheta = sqrt(clamp((1.0 - u2) / (1.0 + (a2 - 1.0) * u2), 0.0, 1.0));
    let sinTheta = sqrt(max(1.0 - cosTheta * cosTheta, 0.0));
    let H = T * (cos(phi) * sinTheta) + B * (sin(phi) * sinTheta) + N * cosTheta;
    let L = 2.0 * dot(N, H) * H - N;
    let NoL = dot(N, L);
    if (NoL > 0.0) {
      let denom = cosTheta * cosTheta * (a2 - 1.0) + 1.0;
      let D = a2 / max(PI * denom * denom, 1e-6);
      let pdf = max(D * 0.25, 1e-6);
      let saSample = 1.0 / (f32(SAMPLES) * pdf);
      let lod = clamp(0.5 * log2(saSample / SA_TEXEL), 0.0, f32(${Math.log2(CUBE_SIZE)}u));
      acc += textureSampleLevel(skyCube, linSmp, L, lod).rgb * NoL;
      wSum += NoL;
    }
  }
  textureStore(dstPref, vec2i(gid.xy), i32(gid.z), vec4f(acc / max(wSum, 1e-5), 1.0));
}
`;

export const SKY_BG_WGSL = /* wgsl */`
${WATER_UNIFORMS_WGSL}

@group(0) @binding(0) var<uniform> u_w: WaterShared;
@group(0) @binding(1) var skyCube: texture_cube<f32>;
@group(0) @binding(2) var linSmp: sampler;

struct SkyBgOut {
  @builtin(position) clip: vec4f,
  @location(0) ndc: vec2f,
};

@vertex
fn vs_sky_bg(@builtin(vertex_index) vi: u32) -> SkyBgOut {
  let p = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u)) * 2.0 - 1.0;
  // Reversed-Z far plane is z = 0.0
  return SkyBgOut(vec4f(p, 0.0, 1.0), p);
}

@fragment
fn fs_sky_bg(i: SkyBgOut) -> @location(0) vec4f {
  let farH = u_w.invProjMat * vec4f(i.ndc, 0.0, 1.0);
  let viewDir = normalize(farH.xyz / max(abs(farH.w), 1e-6) * select(1.0, -1.0, farH.w < 0.0));
  let rotDir = (u_w.camWorld * vec4f(viewDir, 0.0)).xyz;
  let d = normalize(rotDir);
  let sky = textureSampleLevel(skyCube, linSmp, vec3f(d.x, max(d.y, 0.0), d.z), 0.0);
  let c = dot(d, u_w.sunDirBias.xyz);
  let disc = smoothstep(0.999985, 0.999992, c) * (0.6 + 0.4 * smoothstep(0.999985, 1.0, c));
  let col = sky.rgb + u_w.sunColorFloatBias.xyz * (disc * 900.0 + pow(max(c, 0.0), 2200.0) * 1.5) * step(0.0, d.y) * sky.a;
  return vec4f(col, 1.0);
}
`;

export class SkySystem {
  constructor(device, mipgen, sharedBuf, samplers, msaa = 4, stageTour = false) {
    this.device = device;
    this.mipgen = mipgen;
    this.cubeSize = CUBE_SIZE;
    this.tourCopies = 0;
    this.maxLod = Math.log2(CUBE_SIZE);
    this.sunDir = [0, 1, 0];
    this.sunColor = [1, 1, 1];
    this.params = { elevation: 3.5, azimuth: 205, turbidity: 1.8, rayleigh: 1, cloudCoverage: 0.38, sunIntensity: 9 };

    this.atmoBuf = device.createBuffer({ size: 80, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
    this._atmoF32 = new Float32Array(20);
    this.atmosphere = new Atmosphere(device, this.atmoBuf, samplers.linClamp);

    const mipCount = this.maxLod + 1;
    this.cubeTex = device.createTexture({
      size: [CUBE_SIZE, CUBE_SIZE, 6],
      mipLevelCount: mipCount,
      format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING | (stageTour ? GPUTextureUsage.COPY_DST : 0),
      label: 'uw-sky-cube',
    });
    this.cube = this.cubeTex.createView({ dimension: 'cube', baseMipLevel: 0, mipLevelCount: mipCount });
    this._cubeMip0 = this.cubeTex.createView({ dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: 6, baseMipLevel: 0, mipLevelCount: 1 });
    this._cubeMipPlan = mipgen.preparePow2(this.cubeTex, CUBE_SIZE, CUBE_SIZE, mipCount, 6, 'rgba16float');

    // PMREM diffuse irradiance (32^2 x 6) & GGX specular prefilter (64^2 x 6, 5 mips) — baked strictly on sun updates
    this.irrTex = device.createTexture({
      size: [IRR_SIZE, IRR_SIZE, 6],
      mipLevelCount: 1,
      format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
      label: 'uw-sky-irr-cube',
    });
    this.irrCube = this.irrTex.createView({ dimension: 'cube', baseMipLevel: 0, mipLevelCount: 1 });
    this._irrStorage = this.irrTex.createView({ dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: 6, baseMipLevel: 0, mipLevelCount: 1 });

    this.prefTex = device.createTexture({
      size: [PREF_SIZE, PREF_SIZE, 6],
      mipLevelCount: PREF_MIPS,
      format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
      label: 'uw-sky-pref-cube',
    });
    this.prefCube = this.prefTex.createView({ dimension: 'cube', baseMipLevel: 0, mipLevelCount: PREF_MIPS });

    const irrBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: 'cube' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d-array' } },
      ],
    });
    this.irrPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [irrBgl] }),
      compute: { module: device.createShaderModule({ code: SKY_IRR_BAKE_WGSL }), entryPoint: 'cs_bake_sky_irr' },
    });
    this.irrBg = device.createBindGroup({
      layout: irrBgl,
      entries: [
        { binding: 0, resource: this.cube },
        { binding: 1, resource: samplers.linClamp },
        { binding: 2, resource: this._irrStorage },
      ],
    });

    const prefBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: 'cube' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d-array' } },
      ],
    });
    this.prefPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [prefBgl] }),
      compute: { module: device.createShaderModule({ code: SKY_PREF_BAKE_WGSL }), entryPoint: 'cs_bake_sky_pref' },
    });
    this._prefMips = [];
    for (let m = 0; m < PREF_MIPS; m++) {
      const sz = Math.max(1, PREF_SIZE >> m);
      const rough = m / (PREF_MIPS - 1);
      const buf = device.createBuffer({ size: 16, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST });
      const ab = new ArrayBuffer(16);
      new Uint32Array(ab, 0, 2).set([sz, 0]);
      new Float32Array(ab, 8, 2).set([rough, 0]);
      device.queue.writeBuffer(buf, 0, ab);
      const view = this.prefTex.createView({ dimension: '2d-array', baseArrayLayer: 0, arrayLayerCount: 6, baseMipLevel: m, mipLevelCount: 1 });
      const bg = device.createBindGroup({
        layout: prefBgl,
        entries: [
          { binding: 0, resource: { buffer: buf } },
          { binding: 1, resource: this.cube },
          { binding: 2, resource: samplers.linClamp },
          { binding: 3, resource: view },
        ],
      });
      this._prefMips.push({ sz, buf, bg });
    }

    this.cloudTex = device.createTexture({
      size: [CLOUD_SIZE, CLOUD_SIZE, CLOUD_SIZE],
      dimension: '3d', format: 'rgba8unorm',
      usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.TEXTURE_BINDING,
      label: 'uw-cloud-noise',
    });
    const cloudView = this.cloudTex.createView({ dimension: '3d' });
    const cloudSampler = device.createSampler({
      addressModeU: 'repeat', addressModeV: 'repeat', addressModeW: 'repeat',
      magFilter: 'linear', minFilter: 'linear',
    });
    const cloudBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '3d' } },
      ],
    });
    this.cloudPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [cloudBgl] }),
      compute: { module: device.createShaderModule({ code: CLOUD_NOISE_WGSL }), entryPoint: 'cs_cloud_noise' },
    });
    this.cloudBg = device.createBindGroup({ layout: cloudBgl, entries: [{ binding: 0, resource: cloudView }] });
    this.cloudReady = false;

    const bakeBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d-array' } },
        { binding: 5, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '3d' } },
        { binding: 6, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
      ],
    });
    this.bakePipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [bakeBgl] }),
      compute: { module: device.createShaderModule({ code: SKY_CUBE_BAKE_WGSL }), entryPoint: 'cs_bake_sky_cube' },
    });
    const bakeGroup = output => device.createBindGroup({
      layout: bakeBgl,
      entries: [
        { binding: 0, resource: { buffer: this.atmoBuf } },
        { binding: 1, resource: this.atmosphere.transView },
        { binding: 2, resource: this.atmosphere.skyView },
        { binding: 3, resource: samplers.linClamp },
        { binding: 4, resource: output },
        { binding: 5, resource: cloudView },
        { binding: 6, resource: cloudSampler },
      ],
    });
    this.bakeBg = bakeGroup(this._cubeMip0);
    if (stageTour) {
      // A single desktop mip (48 MiB). The active cube, irradiance and
      // specular maps keep their views and bindings across every cut.
      this._tourTex = device.createTexture({
        size: [CUBE_SIZE, CUBE_SIZE, 6], format: 'rgba16float',
        usage: GPUTextureUsage.STORAGE_BINDING | GPUTextureUsage.COPY_SRC, label: 'uw-tour-sky',
      });
      this._tourBg = bakeGroup(this._tourTex.createView({ dimension: '2d-array' }));
    }

    this.bgBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: 'cube' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
      ],
    });
    this.bgMod = device.createShaderModule({ code: SKY_BG_WGSL });
    this.bgBg = device.createBindGroup({
      layout: this.bgBgl,
      entries: [
        { binding: 0, resource: { buffer: sharedBuf } },
        { binding: 1, resource: this.cube },
        { binding: 2, resource: samplers.linClamp },
      ],
    });
    this._bgPipes = new Map();
    this.bgPipe = this.getBgPipeline(msaa);
  }

  getBgPipeline(msaa) {
    let p = this._bgPipes.get(msaa);
    if (!p) {
      p = this.device.createRenderPipeline({
        layout: this.device.createPipelineLayout({ bindGroupLayouts: [this.bgBgl] }),
        vertex: { module: this.bgMod, entryPoint: 'vs_sky_bg' },
        fragment: { module: this.bgMod, entryPoint: 'fs_sky_bg', targets: [{ format: 'rgba16float' }] },
        primitive: { topology: 'triangle-list', cullMode: 'none' },
        depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'equal' },
        multisample: { count: msaa },
      });
      this._bgPipes.set(msaa, p);
    }
    return p;
  }

  _writeSun(p, sunDir, sunColor) {
    const phi = ((90 - p.elevation) * Math.PI) / 180;
    const theta = (p.azimuth * Math.PI) / 180;
    // Spherical coordinates (r=1, polar phi, azimuth theta): (sin(phi)*sin(theta), cos(phi), sin(phi)*cos(theta))
    const sinPhi = Math.sin(phi);
    sunDir[0] = sinPhi * Math.sin(theta);
    sunDir[1] = Math.cos(phi);
    sunDir[2] = sinPhi * Math.cos(theta);

    const c = atmosphereCoefficients(p);
    const T = transmittance(c, OBSERVER_ALTITUDE, Math.max(sunDir[1], 0));
    const fade = smoothstepJs(p.elevation, -2, 2);
    const sc = p.sunIntensity * fade;
    sunColor[0] = T[0] * sc;
    sunColor[1] = T[1] * sc;
    sunColor[2] = T[2] * sc;

    const f = this._atmoF32;
    f[0] = c.rayleigh[0]; f[1] = c.rayleigh[1]; f[2] = c.rayleigh[2]; f[3] = Math.PI * p.sunIntensity;
    f[4] = c.ozone[0]; f[5] = c.ozone[1]; f[6] = c.ozone[2]; f[7] = sunDir[1];
    f[8] = c.mieScattering; f[9] = c.mieExtinction; f[10] = p.cloudCoverage; f[11] = 0;
    f[12] = sunDir[0]; f[13] = sunDir[1]; f[14] = sunDir[2]; f[15] = 0;
    f[16] = sunColor[0]; f[17] = sunColor[1]; f[18] = sunColor[2]; f[19] = 0;
    this.device.queue.writeBuffer(this.atmoBuf, 0, f);
  }

  _prepareTables(pass, p) {
    this.atmosphere.encode(pass, p);
    if (!this.cloudReady && p.cloudCoverage > 0) {
      pass.setPipeline(this.cloudPipe);
      pass.setBindGroup(0, this.cloudBg);
      pass.dispatchWorkgroups(CLOUD_SIZE / 4, CLOUD_SIZE / 4, CLOUD_SIZE / 4);
      this.cloudReady = true;
    }
  }

  // Call only on tour frames without a live sky update. The atmosphere
  // tables and their uniform are private to the baker. Scene draws read
  // the finished maps and WaterShared, so the current lighting stays put.
  prepareTour(encoder, [elevation, azimuth, cloudCoverage = .36], timer = null) {
    if (!this._tourTex) return;
    let next = this._next;
    if (!matchesSky(next, this.params, elevation, azimuth, cloudCoverage)) {
      next = this._next = { ...this.params, elevation, azimuth, cloudCoverage, row: 0 };
    }
    if (next.row === CUBE_SIZE) return;
    const pass = encoder.beginComputePass({ timestampWrites: timer?.writes('sky') });
    if (!next.row) {
      this._writeSun(next, [], []);
      this._prepareTables(pass, next);
    } else {
      this._atmoF32[11] = next.row;
      this.device.queue.writeBuffer(this.atmoBuf, 0, this._atmoF32);
    }
    pass.setPipeline(this.bakePipe);
    pass.setBindGroup(0, this._tourBg);
    pass.dispatchWorkgroups(CUBE_SIZE / 8, BAND_ROWS / 8, 6);
    pass.end();
    next.row += BAND_ROWS;
  }

  update(encoder = null, timer = null) {
    const p = this.params;
    const ready = this._next?.row === CUBE_SIZE && matchesSky(this._next, p, p.elevation, p.azimuth, p.cloudCoverage);
    this._next = null;
    this._writeSun(p, this.sunDir, this.sunColor);
    const ownEnc = !encoder;
    const enc = encoder ?? this.device.createCommandEncoder();
    if (ready) {
      enc.copyTextureToTexture({ texture: this._tourTex }, { texture: this.cubeTex }, [CUBE_SIZE, CUBE_SIZE, 6]);
      this.tourCopies++;
    }
    const pass = enc.beginComputePass({ timestampWrites: timer?.writes('sky') });
    if (!ready) {
      this._prepareTables(pass, p);
      pass.setPipeline(this.bakePipe);
      pass.setBindGroup(0, this.bakeBg);
      pass.dispatchWorkgroups(CUBE_SIZE / 8, CUBE_SIZE / 8, 6);
    }
    this.mipgen.encode(pass, this._cubeMipPlan);
    pass.setPipeline(this.irrPipe);
    pass.setBindGroup(0, this.irrBg);
    pass.dispatchWorkgroups(Math.ceil(IRR_SIZE / 8), Math.ceil(IRR_SIZE / 8), 6);
    pass.setPipeline(this.prefPipe);
    for (let m = 0; m < this._prefMips.length; m++) {
      const pm = this._prefMips[m];
      pass.setBindGroup(0, pm.bg);
      pass.dispatchWorkgroups(Math.ceil(pm.sz / 8), Math.ceil(pm.sz / 8), 6);
    }
    pass.end();
    if (ownEnc) this.device.queue.submit([enc.finish()]);
  }

  drawBackground(renderPass, msaa = 4) {
    renderPass.setPipeline(this.getBgPipeline(msaa));
    renderPass.setBindGroup(0, this.bgBg);
    renderPass.draw(3);
  }

  dispose() {
    this.atmosphere.dispose();
    this._tourTex?.destroy();
    this.cloudTex.destroy();
    this.cubeTex.destroy();
    this.irrTex.destroy();
    this.prefTex.destroy();
    for (const pm of this._prefMips) pm.buf.destroy();
    this.atmoBuf.destroy();
  }
}
