// Physically based atmosphere after Hillaire 2020 (UnrealEngineSkyAtmosphere):
// Native WebGPU compute LUTs (transmittance 256x64, multiple-scattering 32x32, sky-view 192x108).
// Rebuilt ONLY when sun/atmosphere params change (0 per-frame cost!).

const RB = 6360, RT = 6460, OBS_H = 0.01;
const H_TOP = Math.sqrt(RT * RT - RB * RB);
const TRANS_W = 256, TRANS_H = 64, MS_RES = 32, SKY_W = 192, SKY_H = 108;

export const OBSERVER_ALTITUDE = OBS_H;

export function atmosphereCoefficients(p) {
  const m = p.turbidity * p.turbidity;
  return {
    rayleigh: [5.802e-3, 13.558e-3, 33.1e-3].map((v) => v * p.rayleigh),
    mieScattering: 3.996e-3 * m,
    mieExtinction: 4.44e-3 * m,
    ozone: [0.65e-3, 1.881e-3, 0.085e-3],
  };
}

function altitudeAt(h, mu, t) {
  const q = h * (2 * RB + h) + t * (2 * (RB + h) * mu + t);
  return q / (Math.sqrt(RB * RB + q) + RB);
}

export function transmittance(c, h, mu, out = [0, 0, 0]) {
  const r = RB + h;
  const d = Math.max(-r * mu + Math.sqrt(Math.max(r * r * (mu * mu - 1) + RT * RT, 0)), 0);
  const od = [0, 0, 0];
  for (let i = 0; i < 40; i++) {
    const a = Math.max(altitudeAt(h, mu, d * ((i + 0.5) / 40) ** 2), 0);
    const w = (2 * i + 1) * d / 1600;
    const dR = Math.exp(-a / 8) * w, dM = Math.exp(-a / 1.2) * w, dO = Math.max(0, 1 - Math.abs(a - 25) / 15) * w;
    for (let k = 0; k < 3; k++) od[k] += c.rayleigh[k] * dR + c.mieExtinction * dM + c.ozone[k] * dO;
  }
  for (let k = 0; k < 3; k++) out[k] = Math.exp(-od[k]);
  return out;
}

export const ATMO_COMMON_WGSL = /* wgsl */`
const PI: f32 = 3.14159265359;
const RB: f32 = ${RB.toFixed(1)};
const RT: f32 = ${RT.toFixed(1)};
const OBS_H: f32 = ${OBS_H};
const H_TOP: f32 = ${H_TOP.toFixed(4)};
const MIE_G: f32 = 0.8;
const GROUND_ALBEDO: f32 = 0.1;
const SKY_RES: vec2f = vec2f(${SKY_W}.0, ${SKY_H}.0);
const MS_RES_F: f32 = ${MS_RES}.0;

struct AtmoUniforms {
  rayleighIllum: vec4f, // xyz = rayleigh, w = sunIllum
  ozoneSunMu: vec4f,    // xyz = ozone, w = sunMu
  mieParams: vec4f,     // x = mieScattering, y = mieExtinction, z = cloudCoverage, w = first sky cube row
  sunDir: vec4f,        // xyz = sunDir
  sunColor: vec4f,      // xyz = sunColor
};

struct Medium {
  ray: vec3f,
  mie: f32,
  scat: vec3f,
  ext: vec3f,
};

fn toSub(u: vec2f, n: vec2f) -> vec2f { return u * (n - 1.0) / n + 0.5 / n; }
fn fromSub(u: vec2f, n: vec2f) -> vec2f { return (u - 0.5 / n) * n / (n - 1.0); }

fn altAt(h: f32, mu: f32, t: f32) -> vec2f {
  let q = h * (2.0 * RB + h) + t * (2.0 * (RB + h) * mu + t);
  let r = sqrt(RB * RB + q);
  return vec2f(q / (r + RB), r);
}

fn evalMedium(hIn: f32, u: AtmoUniforms) -> Medium {
  let h = max(hIn, 0.0);
  let dM = exp(-h / 1.2);
  let ray = u.rayleighIllum.xyz * exp(-h / 8.0);
  let mie = u.mieParams.x * dM;
  let scat = ray + vec3f(mie);
  let ext = ray + vec3f(u.mieParams.y * dM) + u.ozoneSunMu.xyz * max(0.0, 1.0 - abs(h - 25.0) / 15.0);
  return Medium(ray, mie, scat, ext);
}

fn distTop(r: f32, mu: f32) -> f32 {
  return max(-r * mu + sqrt(max(r * r * (mu * mu - 1.0) + RT * RT, 0.0)), 0.0);
}

fn transUv(h: f32, mu: f32) -> vec2f {
  let r = RB + h;
  let rho = sqrt(max(h, 0.0) * (2.0 * RB + h));
  let dMin = RT - r;
  let dMax = rho + H_TOP;
  return vec2f((distTop(r, mu) - dMin) / (dMax - dMin), rho / H_TOP);
}

fn sunVisible(h: f32, r: f32, muS: f32) -> f32 {
  return step(-sqrt(max(h, 0.0) * (2.0 * RB + h)) / r, muS);
}

fn rayleighPhase(c: f32) -> f32 { return 0.0596831 * (1.0 + c * c); }
fn miePhase(c: f32) -> f32 {
  let k = 1.0 + MIE_G * MIE_G - 2.0 * MIE_G * c;
  return (1.0 - MIE_G * MIE_G) / (4.0 * PI * k * sqrt(k));
}
`;

export const ATMO_TRANS_WGSL = /* wgsl */`
${ATMO_COMMON_WGSL}

@group(0) @binding(0) var<uniform> u_atmo: AtmoUniforms;
@group(0) @binding(1) var dstTex: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8, 1)
fn cs_trans(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${TRANS_W}u || gid.y >= ${TRANS_H}u) { return; }
  let uv = (vec2f(gid.xy) + 0.5) / vec2f(${TRANS_W}.0, ${TRANS_H}.0);
  let rho = H_TOP * uv.y;
  let r = sqrt(rho * rho + RB * RB);
  let h = rho * rho / (r + RB);
  let dMin = RT - r;
  let d = mix(dMin, rho + H_TOP, uv.x);
  let mu = select(clamp((H_TOP * H_TOP - rho * rho - d * d) / (2.0 * r * d), -1.0, 1.0), 1.0, d <= 0.0);
  var od = vec3f(0.0);
  for (var i = 0; i < 40; i++) {
    let fi = f32(i);
    let ar = altAt(h, mu, d * (fi + 0.5) * (fi + 0.5) / 1600.0);
    od += evalMedium(ar.x, u_atmo).ext * (2.0 * fi + 1.0);
  }
  textureStore(dstTex, vec2i(gid.xy), vec4f(exp(-od * (d / 1600.0)), 1.0));
}
`;

export const ATMO_MS_WGSL = /* wgsl */`
${ATMO_COMMON_WGSL}

@group(0) @binding(0) var<uniform> u_atmo: AtmoUniforms;
@group(0) @binding(1) var transTex: texture_2d<f32>;
@group(0) @binding(2) var linSmp: sampler;
@group(0) @binding(3) var dstTex: texture_storage_2d<rgba16float, write>;

struct IntOut { L: vec3f, fms: vec3f };

fn sampleTrans(h: f32, mu: f32) -> vec3f {
  return textureSampleLevel(transTex, linSmp, transUv(h, mu), 0.0).rgb;
}

fn integrateMs(h: f32, mu: f32, muS: f32, nu: f32) -> IntOut {
  let r0 = RB + h;
  let gd = r0 * r0 * (mu * mu - 1.0) + RB * RB;
  let ground = mu < 0.0 && gd >= 0.0;
  let tMax = select(distTop(r0, mu), max(-r0 * mu - sqrt(max(gd, 0.0)), 0.0), ground);
  let pIso = 1.0 / (4.0 * PI);
  var L = vec3f(0.0);
  var T = vec3f(1.0);
  var fms = vec3f(0.0);
  let k = tMax / 400.0; // 20*20
  for (var i = 0; i < 20; i++) {
    let fi = f32(i);
    let t = k * (fi + 0.5) * (fi + 0.5);
    let dt = k * (2.0 * fi + 1.0);
    let ar = altAt(h, mu, t);
    let ht = ar.x;
    let r = ar.y;
    let muSt = clamp((r0 * muS + t * nu) / r, -1.0, 1.0);
    let m = evalMedium(ht, u_atmo);
    let S = sampleTrans(ht, muSt) * sunVisible(ht, r, muSt) * (m.ray * pIso + vec3f(m.mie * pIso));
    let Ts = exp(-m.ext * dt);
    let seg = (1.0 - Ts) / max(m.ext, vec3f(1e-7));
    L += T * S * seg;
    fms += T * m.scat * seg;
    T *= Ts;
  }
  if (ground) {
    let muSg = clamp((r0 * muS + tMax * nu) / RB, -1.0, 1.0);
    L += T * sampleTrans(0.0, muSg) * max(muSg, 0.0) * (GROUND_ALBEDO / PI);
  }
  return IntOut(L, fms);
}

@compute @workgroup_size(8, 8, 1)
fn cs_ms(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${MS_RES}u || gid.y >= ${MS_RES}u) { return; }
  let rawUv = (vec2f(gid.xy) + 0.5) / vec2f(MS_RES_F);
  let uv = fromSub(rawUv, vec2f(MS_RES_F));
  let muS = uv.x * 2.0 - 1.0;
  let h = max(uv.y * (RT - RB), OBS_H);
  let sinS = sqrt(max(1.0 - muS * muS, 0.0));
  var L = vec3f(0.0);
  var F = vec3f(0.0);
  for (var j = 0; j < 8; j++) {
    let mu = 1.0 - 2.0 * (f32(j) + 0.5) / 8.0;
    let sinV = sqrt(1.0 - mu * mu);
    for (var i = 0; i < 8; i++) {
      let nu = cos(2.0 * PI * (f32(i) + 0.5) / 8.0) * sinV * sinS + mu * muS;
      let res = integrateMs(h, mu, muS, nu);
      L += res.L;
      F += res.fms;
    }
  }
  textureStore(dstTex, vec2i(gid.xy), vec4f((L / 64.0) / max(vec3f(1.0) - F / 64.0, vec3f(1e-4)), 1.0));
}
`;

export const ATMO_SKYVIEW_WGSL = /* wgsl */`
${ATMO_COMMON_WGSL}

@group(0) @binding(0) var<uniform> u_atmo: AtmoUniforms;
@group(0) @binding(1) var transTex: texture_2d<f32>;
@group(0) @binding(2) var msTex: texture_2d<f32>;
@group(0) @binding(3) var linSmp: sampler;
@group(0) @binding(4) var dstTex: texture_storage_2d<rgba16float, write>;

fn sampleTrans(h: f32, mu: f32) -> vec3f {
  return textureSampleLevel(transTex, linSmp, transUv(h, mu), 0.0).rgb;
}

fn sampleMs(h: f32, muS: f32) -> vec3f {
  let uv = clamp(vec2f(muS * 0.5 + 0.5, h / (RT - RB)), vec2f(0.0), vec2f(1.0));
  return textureSampleLevel(msTex, linSmp, toSub(uv, vec2f(MS_RES_F)), 0.0).rgb;
}

@compute @workgroup_size(8, 8, 1)
fn cs_skyview(@builtin(global_invocation_id) gid: vec3u) {
  if (gid.x >= ${SKY_W}u || gid.y >= ${SKY_H}u) { return; }
  let rawUv = (vec2f(gid.xy) + 0.5) / SKY_RES;
  let uv = fromSub(rawUv, SKY_RES);
  let cosPhi = 1.0 - 2.0 * uv.x * uv.x;
  let elev = 0.5 * PI * uv.y * uv.y;
  let mu = sin(elev);
  let cosE = cos(elev);
  let v = vec3f(cosE * cosPhi, mu, cosE * sqrt(max(1.0 - cosPhi * cosPhi, 0.0)));
  let sunMu = u_atmo.ozoneSunMu.w;
  let s = vec3f(sqrt(max(1.0 - sunMu * sunMu, 0.0)), sunMu, 0.0);
  let nu = dot(v, s);

  let r0 = RB + OBS_H;
  let gd = r0 * r0 * (mu * mu - 1.0) + RB * RB;
  let ground = mu < 0.0 && gd >= 0.0;
  let tMax = select(distTop(r0, mu), max(-r0 * mu - sqrt(max(gd, 0.0)), 0.0), ground);
  let pR = rayleighPhase(nu);
  let pM = miePhase(nu);
  var L = vec3f(0.0);
  var T = vec3f(1.0);
  let k = tMax / 1024.0; // 32*32
  for (var i = 0; i < 32; i++) {
    let fi = f32(i);
    let t = k * (fi + 0.5) * (fi + 0.5);
    let dt = k * (2.0 * fi + 1.0);
    let ar = altAt(OBS_H, mu, t);
    let ht = ar.x;
    let r = ar.y;
    let muSt = clamp((r0 * sunMu + t * nu) / r, -1.0, 1.0);
    let m = evalMedium(ht, u_atmo);
    var S = sampleTrans(ht, muSt) * sunVisible(ht, r, muSt) * (m.ray * pR + vec3f(m.mie * pM));
    S += m.scat * sampleMs(ht, muSt);
    let Ts = exp(-m.ext * dt);
    let seg = (1.0 - Ts) / max(m.ext, vec3f(1e-7));
    L += T * S * seg;
    T *= Ts;
  }
  textureStore(dstTex, vec2i(gid.xy), vec4f(L * u_atmo.rayleighIllum.w, 1.0));
}
`;

export class Atmosphere {
  constructor(device, uniformBuf, sampler) {
    this.device = device;
    const mk = (w, h, label) => device.createTexture({
      size: [w, h, 1], format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
      label,
    });
    this.transTex = mk(TRANS_W, TRANS_H, 'uw-atmo-trans');
    this.msTex = mk(MS_RES, MS_RES, 'uw-atmo-ms');
    this.skyTex = mk(SKY_W, SKY_H, 'uw-atmo-skyview');
    this.transView = this.transTex.createView();
    this.msView = this.msTex.createView();
    this.skyView = this.skyTex.createView();

    const tBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
      ],
    });
    this.transPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [tBgl] }),
      compute: { module: device.createShaderModule({ code: ATMO_TRANS_WGSL }), entryPoint: 'cs_trans' },
    });
    this.transBg = device.createBindGroup({
      layout: tBgl,
      entries: [{ binding: 0, resource: { buffer: uniformBuf } }, { binding: 1, resource: this.transView }],
    });

    const mBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
      ],
    });
    this.msPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [mBgl] }),
      compute: { module: device.createShaderModule({ code: ATMO_MS_WGSL }), entryPoint: 'cs_ms' },
    });
    this.msBg = device.createBindGroup({
      layout: mBgl,
      entries: [
        { binding: 0, resource: { buffer: uniformBuf } },
        { binding: 1, resource: this.transView },
        { binding: 2, resource: sampler },
        { binding: 3, resource: this.msView },
      ],
    });

    const sBgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.COMPUTE, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 2, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 3, visibility: GPUShaderStage.COMPUTE, sampler: { type: 'filtering' } },
        { binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d' } },
      ],
    });
    this.skyPipe = device.createComputePipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [sBgl] }),
      compute: { module: device.createShaderModule({ code: ATMO_SKYVIEW_WGSL }), entryPoint: 'cs_skyview' },
    });
    this.skyBg = device.createBindGroup({
      layout: sBgl,
      entries: [
        { binding: 0, resource: { buffer: uniformBuf } },
        { binding: 1, resource: this.transView },
        { binding: 2, resource: this.msView },
        { binding: 3, resource: sampler },
        { binding: 4, resource: this.skyView },
      ],
    });
  }

  encode(pass, params) {
    // Both tables integrate all ray and sun angles. Only the scattering
    // medium can change their values when the tour cuts to another scene.
    const { turbidity, rayleigh, elevation, sunIntensity } = params ?? {};
    const prior = this._cached;
    if (!params || !prior || prior.turbidity !== turbidity || prior.rayleigh !== rayleigh) {
      pass.setPipeline(this.transPipe);
      pass.setBindGroup(0, this.transBg);
      pass.dispatchWorkgroups(Math.ceil(TRANS_W / 8), Math.ceil(TRANS_H / 8), 1);

      pass.setPipeline(this.msPipe);
      pass.setBindGroup(0, this.msBg);
      pass.dispatchWorkgroups(Math.ceil(MS_RES / 8), Math.ceil(MS_RES / 8), 1);
    } else if (prior.elevation === elevation && prior.sunIntensity === sunIntensity) {
      // Sky view stores relative azimuth. The cube handles clouds and bearing.
      return;
    }
    this._cached = params ? { turbidity, rayleigh, elevation, sunIntensity } : null;

    pass.setPipeline(this.skyPipe);
    pass.setBindGroup(0, this.skyBg);
    pass.dispatchWorkgroups(Math.ceil(SKY_W / 8), Math.ceil(SKY_H / 8), 1);
  }

  dispose() {
    this.transTex.destroy();
    this.msTex.destroy();
    this.skyTex.destroy();
  }
}
