// Shared WGSL library for Ultra-Water native WebGPU shaders:
// WaterSharedUniforms (1040 B std140-aligned), shore/swash/eikonal breakers, Cauchy-Poisson impact rings,
// 4-cascade FFT displacement/slope sampling, wave caustics, and sun/floater PCF shadows.

export const WATER_SHARED_BYTES = 1040;
export const WATER_SHARED_FLOATS = WATER_SHARED_BYTES / 4; // 260 floats

export const WATER_UNIFORMS_WGSL = /* wgsl */`
const PI: f32 = 3.14159265359;
const TWO_PI: f32 = 6.28318530718;
const N_TEX: f32 = 256.0;
const CAUSTIC_L: f32 = 12.0;
const CAUSTIC_TEXELS_PER_M: f32 = 42.6666667; // 512 / 12

struct WaterShared {
  viewProj: mat4x4f,            // 0
  invViewProj: mat4x4f,         // 16
  viewMat: mat4x4f,             // 32
  projMat: mat4x4f,             // 48
  invProjMat: mat4x4f,          // 64
  camWorld: mat4x4f,            // 80
  reflMatrix: mat4x4f,          // 96
  sunShadowMatrix: mat4x4f,     // 112
  floatShadowMatrix: mat4x4f,   // 128
  camPosTime: vec4f,            // 144: xyz = camPos, w = time
  camFwdSide: vec4f,            // 148: xyz = camForward, w = camSide
  resolutionNearFar: vec4f,     // 152: xy = res, z = near, w = far
  sunDirBias: vec4f,            // 156: xyz = sunDir, w = sunShadowBias
  sunColorFloatBias: vec4f,     // 160: xyz = sunColor, w = floatShadowBias
  cascadeLengths: vec4f,        // 164: [600, 85, 12, 2.1]
  shoreWave: vec4f,             // 168: amplitude, wavelength, speed, steepness
  shoreParams: vec4f,           // 172: shoreExtent, windSpeed, swellDir.x, swellDir.y
  waveDampGrid: vec4f,          // 176: dampSwell, dampChop, gridScale, cellStep
  absorptionSkyLod: vec4f,      // 180: xyz = absorption, w = skyMaxLod
  scatterGlint: vec4f,          // 184: xyz = scatterColor, w = glint
  foamTintCaustic: vec4f,       // 188: xyz = foamTint, w = causticStrength
  sssParams: vec4f,             // 192: peak, view, shadow, debugMode
  foamParams: vec4f,            // 196: bias, scale, shoreBand, brightness
  rockParams: vec4f,            // 200: heroRock x, z, radius, unused
  opticsParams: vec4f,          // 204: roughness, refraction, reflDistort, fogDensity
  sprayParams: vec4f,           // 208: amount, size, maxDist, pxScale
  underParams: vec4f,           // 212: scattering, shafts, shaftRange, meniscus
  underFlags: vec4f,            // 216: fullSubmerged, frameMod64, nearSurface, rockCount
  impacts: array<vec4f, 8>,     // 220..252: x, z, age, amplitude
  impactSizes: array<vec4f, 2>, // 252..260: 8 splash radii packed in 2 vec4f
};

fn getImpactSize(u: WaterShared, idx: u32) -> f32 {
  let v = u.impactSizes[idx >> 2u];
  let lane = idx & 3u;
  if (lane == 0u) { return v.x; }
  if (lane == 1u) { return v.y; }
  if (lane == 2u) { return v.z; }
  return v.w;
}

fn modPos(a: f32, b: f32) -> f32 {
  return a - b * floor(a / b);
}

fn linearDepthRZ(d: f32, nearP: f32, farP: f32) -> f32 {
  return (nearP * farP) / max(nearP + d * (farP - nearP), 1e-6);
}

fn hash12(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(
    mix(hash12(i), hash12(i + vec2f(1.0, 0.0)), u.x),
    mix(hash12(i + vec2f(0.0, 1.0)), hash12(i + vec2f(1.0, 1.0)), u.x),
    u.y
  );
}
`;

// Assumes caller declares: u_w: WaterShared, shoreTex, travelTex, surfTex, linClampSmp
export const SHORE_FUNCS_WGSL = /* wgsl */`
fn shoreSample(xz: vec2f) -> vec4f {
  let uv = xz / u_w.shoreParams.x + 0.5;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return vec4f(-60.0, 1e4, 0.0, 0.0); }
  return textureSampleLevel(shoreTex, linClampSmp, uv, 0.0);
}

fn travelSample(xz: vec2f) -> vec4f {
  let uv = xz / u_w.shoreParams.x + 0.5;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return vec4f(0.0); }
  return textureSampleLevel(travelTex, linClampSmp, uv, 0.0);
}

fn surfSample(xz: vec2f) -> f32 {
  let uv = xz / u_w.shoreParams.x + 0.5;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0))) { return 6.0; }
  return textureSampleLevel(surfTex, linClampSmp, uv, 0.0).r;
}

fn shoreNoisePhase(xz: vec2f) -> f32 {
  return vnoise(xz * 0.0042) * 9.0 + vnoise(xz * 0.011 + 7.0) * 2.5;
}

fn shoreGroup(xz: vec2f) -> f32 {
  let t = u_w.camPosTime.w;
  return 0.45 + 0.55 * vnoise(xz * 0.004 + vec2f(t * 0.021, -t * 0.017));
}

fn shoreExposure(dir: vec2f) -> f32 {
  return mix(0.25, 1.0, smoothstep(-0.3, 0.7, dot(dir, u_w.shoreParams.zw)));
}

fn shoreDir(sh: vec4f, tr: vec4f) -> vec2f {
  if (dot(tr.yz, tr.yz) > 0.25) { return normalize(tr.yz); }
  return -sh.zw / max(length(sh.zw), 1e-3);
}
`;

export const SWASH_FUNCS_WGSL = /* wgsl */`
struct Swash {
  R: f32,
  s: f32,
  w: f32,
  dir: vec2f,
};

fn swashAt(xz: vec2f) -> Swash {
  var o = Swash(0.0, 0.0, 1.0, vec2f(0.0));
  let sh = shoreSample(xz);
  if (sh.y > 60.0 || u_w.shoreWave.x <= 0.0) { return o; }
  o.dir = shoreDir(sh, travelSample(xz));
  let A = min(u_w.shoreWave.x * shoreExposure(o.dir) * shoreGroup(xz), 0.42 * surfSample(xz) + 0.02);
  o.R = 0.55 * A * smoothstep(0.35, 0.8, length(sh.zw));
  o.w = sqrt(9.81 * TWO_PI / u_w.shoreWave.y) * u_w.shoreWave.z;
  o.s = fract((o.w * u_w.camPosTime.w + shoreNoisePhase(xz)) / TWO_PI);
  return o;
}
`;

// Assumes caller declares: dispArray, linRepSmp + SHORE_FUNCS_WGSL
export const WATER_FUNCS_WGSL = /* wgsl */`
fn impactWaves(xz: vec2f, kMax: f32) -> vec3f {
  if (u_w.rockParams.w < 0.5) { return vec3f(0.0); }
  var o = vec3f(0.0);
  for (var i = 0u; i < 8u; i++) {
    let e = u_w.impacts[i];
    if (e.w <= 0.0) { continue; }
    let dv = xz - e.xy;
    let r = length(dv) + 1e-3;
    let L = getImpactSize(u_w, i);
    let k = 9.81 * e.z * e.z / (4.0 * r * r);
    let kl2 = k * k * L * L;
    let amp = e.w * 2.72 * kl2 * exp(-kl2 - k * k / (kMax * kMax) - 0.12 * e.z) * L / (L + r);
    let ph = k * r;
    o.x += amp * cos(ph);
    let g = (dv / r) * (amp * k * sin(ph));
    o.y += g.x;
    o.z += g.y;
  }
  return o;
}

fn cascadeDamp(depth: f32) -> vec3f {
  let swell = smoothstep(2.0, u_w.waveDampGrid.x, depth);
  let chop = smoothstep(-0.4, 2.0, depth) * mix(u_w.waveDampGrid.y, 1.0, smoothstep(0.0, 10.0, depth));
  return vec3f(swell, chop, chop);
}

struct Shore {
  disp: vec3f,
  slope: vec2f,
  foam: f32,
  wave0: vec4f,
  breaking0: f32,
  dir: vec2f,
  lip: f32,
  residual: f32,
};

fn shoreWavesCore(xz: vec2f, sh: vec4f, S: f32, noisePhase: f32, group: f32, cell: f32) -> Shore {
  var o = Shore(vec3f(0.0), vec2f(0.0), 0.0, vec4f(0.0), 0.0, vec2f(0.0), 0.0, 0.0);
  let depth = -sh.x;
  let sdf = sh.y;
  let gl = length(sh.zw);
  var env = smoothstep(180.0, 70.0, sdf) * smoothstep(0.35, 0.8, gl) * smoothstep(-0.9, 0.5, depth);
  if (env <= 0.0 || u_w.shoreWave.x <= 0.0) { return o; }
  let tr = travelSample(xz);
  let dir = shoreDir(sh, tr);
  o.dir = dir;
  env *= shoreExposure(dir);
  let shoal = select(pow(clamp(max(depth, 0.6) / 14.0, 0.04, 1.0), -0.25), tr.w, dot(tr.yz, tr.yz) > 0.25);
  let cel = sqrt(9.81 * clamp(depth, 0.3, 14.0));
  let amax = 0.42 * min(max(depth, 0.0), S) + 0.14 * smoothstep(0.5, 2.0, S) + 0.02;
  let gate = smoothstep(1.4, 1.05, depth / max(S, 0.05));
  var pinch = 0.85;
  for (var i = 0; i < 2; i++) {
    let lambda = u_w.shoreWave.y * select(0.61, 1.0, i == 0);
    let w = sqrt(9.81 * TWO_PI / lambda) * u_w.shoreWave.z;
    let k = w / cel;
    let a = min(u_w.shoreWave.x * select(0.45, 1.0, i == 0) * env * shoal * group, amax * select(0.5, 1.0, i == 0));
    let ph = w * (tr.x + u_w.camPosTime.w) + noisePhase * select(1.37, 1.0, i == 0) + f32(i) * 2.1;
    let cosPh = cos(ph);
    let c = 0.5 + 0.5 * cosPh;
    let s = sin(ph);
    let P = 1.6;
    let cp = pow(max(c, 0.0), P - 1.0);
    let rel = a / max(depth, 0.05);
    let energy = smoothstep(0.03, 0.2, a);
    var breaking = 0.0;
    if (rel > 0.12 && gate > 0.0 && energy > 0.0) {
      let cycle = floor((ph + PI) / TWO_PI);
      let early = vnoise(xz * 0.03 + vec2f(cycle * 7.3, cycle * 3.1 + f32(i) * 31.0));
      breaking = smoothstep(0.12 + 0.14 * early, 0.3 + 0.2 * early, rel) * gate * energy;
    }
    var pitch = select(0.0, 2.0 * u_w.shoreWave.w * a * smoothstep(0.16, 0.28, rel) * (1.0 - smoothstep(0.4, 0.6, rel)) * gate, i == 0);
    pitch = min(pitch, 0.35 / (1.08 * k));
    pitch *= 1.0 - smoothstep(0.03, 0.1, k * cell / TWO_PI);
    pinch -= 1.08 * pitch * k;
    let qak = min(pinch, u_w.shoreWave.w * a * k * 8.0);
    pinch -= qak;
    let c5 = c * c * c * c * c;
    let bl = 1.0 - smoothstep(0.1, 0.3, k * cell / TWO_PI);
    o.disp.y += bl * a * (2.0 * cp * c - 0.78);
    let dxz = bl * dir * ((qak / k) * s + pitch * c5 * c);
    o.disp.x += dxz.x;
    o.disp.z += dxz.y;
    o.slope += bl * dir * (a * k * P * cp * s / max(1.0 - qak * cosPh + 3.0 * pitch * k * c5 * s, 0.2));
    let psi = modPos(ph + PI, TWO_PI) - PI;
    let big = smoothstep(0.2, 0.5, a);
    let tail = max(exp(-max(psi, 0.0) * mix(0.45, 1.0, big)), 0.65 * smoothstep(0.3, 0.55, rel) * smoothstep(2.4, 0.3, psi));
    let f = breaking * smoothstep(mix(-0.7, -0.35, big), 0.0, psi) * tail * mix(0.55, 1.0, big);
    o.foam += f;
    if (i == 0) {
      o.wave0 = vec4f(a, k, w, ph);
      o.breaking0 = breaking;
      o.lip = breaking * c5 * smoothstep(0.6, -0.2, psi);
      o.residual = smoothstep(0.18, 0.4, rel) * (0.3 + 0.45 * exp(-modPos(ph, TWO_PI) * 0.4)) * gate * energy;
    }
  }
  return o;
}

fn shoreWavesWithSurf(xz: vec2f, sh: vec4f, S: f32, noisePhase: f32, group: f32, cell: f32) -> Shore {
  if (sh.y >= 180.0 || -sh.x <= -0.9 || u_w.shoreWave.x <= 0.0) {
    return Shore(vec3f(0.0), vec2f(0.0), 0.0, vec4f(0.0), 0.0, vec2f(0.0), 0.0, 0.0);
  }
  return shoreWavesCore(xz, sh, S, noisePhase, group, cell);
}

fn shoreWaves(xz: vec2f, sh: vec4f, cell: f32) -> Shore {
  let depth = -sh.x;
  if (sh.y >= 180.0 || depth <= -0.9 || u_w.shoreWave.x <= 0.0) {
    return Shore(vec3f(0.0), vec2f(0.0), 0.0, vec4f(0.0), 0.0, vec2f(0.0), 0.0, 0.0);
  }
  return shoreWavesCore(xz, sh, surfSample(xz), shoreNoisePhase(xz), shoreGroup(xz), cell);
}

// Lean fragment-only shore waves (unrolled i=0,1; skips unused disp, skips pow() on 99% of shore, skips exp() when breaking==0!)
struct ShoreFrag {
  slope: vec2f,
  foam: f32,
  wave0: vec4f,
  dir: vec2f,
  lip: f32,
  residual: f32,
};

fn shoreWavesFrag(xz: vec2f, sh: vec4f, S: f32, cell: f32) -> ShoreFrag {
  var o = ShoreFrag(vec2f(0.0), 0.0, vec4f(0.0), vec2f(0.0), 0.0, 0.0);
  let depth = -sh.x;
  let sdf = sh.y;
  if (sdf >= 180.0 || depth <= -0.9 || u_w.shoreWave.x <= 0.0) { return o; }
  let gl = length(sh.zw);
  var env = smoothstep(180.0, 70.0, sdf) * smoothstep(0.35, 0.8, gl) * smoothstep(-0.9, 0.5, depth);
  if (env <= 0.0) { return o; }
  let tr = travelSample(xz);
  let dir = shoreDir(sh, tr);
  o.dir = dir;
  env *= shoreExposure(dir);
  var shoal = tr.w;
  if (dot(tr.yz, tr.yz) <= 0.25) {
    shoal = inverseSqrt(sqrt(clamp(max(depth, 0.6) / 14.0, 0.04, 1.0)));
  }
  let invCel = inverseSqrt(9.81 * clamp(depth, 0.3, 14.0));
  let amax = 0.42 * min(max(depth, 0.0), S) + 0.14 * smoothstep(0.5, 2.0, S) + 0.02;
  let gate = smoothstep(1.4, 1.05, depth / max(S, 0.05));
  let noisePhase = shoreNoisePhase(xz);
  let group = shoreGroup(xz);
  let invDepth = 1.0 / max(depth, 0.05);
  let baseAmp = u_w.shoreWave.x * env * shoal * group;
  let tTr = tr.x + u_w.camPosTime.w;
  let cellOver2Pi = cell * (1.0 / TWO_PI);

  // Wave 0 (primary swell train, with plunging lip & residual foam)
  let w0 = sqrt(9.81 * TWO_PI / u_w.shoreWave.y) * u_w.shoreWave.z;
  let k0 = w0 * invCel;
  let a0 = min(baseAmp, amax);
  let ph0 = w0 * tTr + noisePhase;
  let cos0 = cos(ph0);
  let c0 = 0.5 + 0.5 * cos0;
  let s0 = sin(ph0);
  let cp0 = pow(max(c0, 0.0), 0.6);
  let rel0 = a0 * invDepth;
  let energy0 = smoothstep(0.03, 0.2, a0);
  var brk0 = 0.0;
  if (rel0 > 0.12 && gate > 0.0 && energy0 > 0.0) {
    let cyc0 = floor((ph0 + PI) / TWO_PI);
    let e0 = vnoise(xz * 0.03 + vec2f(cyc0 * 7.3, cyc0 * 3.1));
    brk0 = smoothstep(0.12 + 0.14 * e0, 0.3 + 0.2 * e0, rel0) * gate * energy0;
  }
  var pitch = 2.0 * u_w.shoreWave.w * a0 * smoothstep(0.16, 0.28, rel0) * (1.0 - smoothstep(0.4, 0.6, rel0)) * gate;
  pitch = min(pitch, 0.35 / (1.08 * k0)) * (1.0 - smoothstep(0.03, 0.1, k0 * cellOver2Pi));
  var pinch = 0.85 - 1.08 * pitch * k0;
  let qak0 = min(pinch, u_w.shoreWave.w * a0 * k0 * 8.0);
  pinch -= qak0;
  let c0_2 = c0 * c0;
  let c0_5 = c0_2 * c0_2 * c0;
  let bl0 = 1.0 - smoothstep(0.1, 0.3, k0 * cellOver2Pi);
  o.slope = bl0 * dir * (a0 * k0 * 1.6 * cp0 * s0 / max(1.0 - qak0 * cos0 + 3.0 * pitch * k0 * c0_5 * s0, 0.2));
  o.wave0 = vec4f(a0, k0, w0, ph0);
  if (brk0 > 0.0) {
    let psi0 = modPos(ph0 + PI, TWO_PI) - PI;
    let big0 = smoothstep(0.2, 0.5, a0);
    let tail0 = max(exp(-max(psi0, 0.0) * mix(0.45, 1.0, big0)), 0.65 * smoothstep(0.3, 0.55, rel0) * smoothstep(2.4, 0.3, psi0));
    o.foam += brk0 * smoothstep(mix(-0.7, -0.35, big0), 0.0, psi0) * tail0 * mix(0.55, 1.0, big0);
    o.lip = brk0 * c0_5 * smoothstep(0.6, -0.2, psi0);
  }
  if (rel0 > 0.18 && gate > 0.0 && energy0 > 0.0) {
    o.residual = smoothstep(0.18, 0.4, rel0) * (0.3 + 0.45 * exp(-modPos(ph0, TWO_PI) * 0.4)) * gate * energy0;
  }

  // Wave 1 (secondary crossed harmonic — pitch is identically 0, no c5, no lip/residual!)
  let w1 = w0 * 1.2803688; // 1 / sqrt(0.61)
  let k1 = w1 * invCel;
  let a1 = min(baseAmp * 0.45, amax * 0.5);
  let ph1 = w1 * tTr + noisePhase * 1.37 + 2.1;
  let cos1 = cos(ph1);
  let c1 = 0.5 + 0.5 * cos1;
  let s1 = sin(ph1);
  let cp1 = pow(max(c1, 0.0), 0.6);
  let rel1 = a1 * invDepth;
  let qak1 = min(pinch, u_w.shoreWave.w * a1 * k1 * 8.0);
  let bl1 = 1.0 - smoothstep(0.1, 0.3, k1 * cellOver2Pi);
  o.slope += bl1 * dir * (a1 * k1 * 1.6 * cp1 * s1 / max(1.0 - qak1 * cos1, 0.2));
  if (rel1 > 0.12 && gate > 0.0) {
    let energy1 = smoothstep(0.03, 0.2, a1);
    if (energy1 > 0.0) {
      let cyc1 = floor((ph1 + PI) / TWO_PI);
      let e1 = vnoise(xz * 0.03 + vec2f(cyc1 * 7.3, cyc1 * 3.1 + 31.0));
      let brk1 = smoothstep(0.12 + 0.14 * e1, 0.3 + 0.2 * e1, rel1) * gate * energy1;
      if (brk1 > 0.0) {
        let psi1 = modPos(ph1 + PI, TWO_PI) - PI;
        let big1 = smoothstep(0.2, 0.5, a1);
        let tail1 = max(exp(-max(psi1, 0.0) * mix(0.45, 1.0, big1)), 0.65 * smoothstep(0.3, 0.55, rel1) * smoothstep(2.4, 0.3, psi1));
        o.foam += brk1 * smoothstep(mix(-0.7, -0.35, big1), 0.0, psi1) * tail1 * mix(0.55, 1.0, big1);
      }
    }
  }
  return o;
}

// Lean vertex-only shore displacement (skips breaking/foam/slope/lip/residual/vnoise!)
fn shoreDispOnly(xz: vec2f, sh: vec4f, S: f32, noisePhase: f32, group: f32, cell: f32) -> vec3f {
  let depth = -sh.x;
  let sdf = sh.y;
  if (sdf >= 180.0 || depth <= -0.9 || u_w.shoreWave.x <= 0.0) { return vec3f(0.0); }
  let gl = length(sh.zw);
  var env = smoothstep(180.0, 70.0, sdf) * smoothstep(0.35, 0.8, gl) * smoothstep(-0.9, 0.5, depth);
  if (env <= 0.0) { return vec3f(0.0); }
  let tr = travelSample(xz);
  let dir = shoreDir(sh, tr);
  env *= shoreExposure(dir);
  var shoal = tr.w;
  if (dot(tr.yz, tr.yz) <= 0.25) {
    shoal = inverseSqrt(sqrt(clamp(max(depth, 0.6) / 14.0, 0.04, 1.0)));
  }
  let invCel = inverseSqrt(9.81 * clamp(depth, 0.3, 14.0));
  let amax = 0.42 * min(max(depth, 0.0), S) + 0.14 * smoothstep(0.5, 2.0, S) + 0.02;
  let gate = smoothstep(1.4, 1.05, depth / max(S, 0.05));
  let baseAmp = u_w.shoreWave.x * env * shoal * group;
  let tTr = tr.x + u_w.camPosTime.w;
  let cellOver2Pi = cell * (1.0 / TWO_PI);

  let w0 = sqrt(9.81 * TWO_PI / u_w.shoreWave.y) * u_w.shoreWave.z;
  let k0 = w0 * invCel;
  let a0 = min(baseAmp, amax);
  let ph0 = w0 * tTr + noisePhase;
  let c0 = 0.5 + 0.5 * cos(ph0);
  let s0 = sin(ph0);
  let cp0 = pow(max(c0, 0.0), 0.6);
  let rel0 = a0 / max(depth, 0.05);
  var pitch = 2.0 * u_w.shoreWave.w * a0 * smoothstep(0.16, 0.28, rel0) * (1.0 - smoothstep(0.4, 0.6, rel0)) * gate;
  pitch = min(pitch, 0.35 / (1.08 * k0)) * (1.0 - smoothstep(0.03, 0.1, k0 * cellOver2Pi));
  var pinch = 0.85 - 1.08 * pitch * k0;
  let qak0 = min(pinch, u_w.shoreWave.w * a0 * k0 * 8.0);
  pinch -= qak0;
  let c0_2 = c0 * c0;
  let c0_6 = c0_2 * c0_2 * c0_2;
  let bl0 = 1.0 - smoothstep(0.1, 0.3, k0 * cellOver2Pi);
  var disp = vec3f(0.0);
  disp.y = bl0 * a0 * (2.0 * cp0 * c0 - 0.78);
  let dxz0 = bl0 * dir * ((qak0 / k0) * s0 + pitch * c0_6);
  disp.x = dxz0.x;
  disp.z = dxz0.y;

  let w1 = w0 * 1.2803688;
  let k1 = w1 * invCel;
  let a1 = min(baseAmp * 0.45, amax * 0.5);
  let ph1 = w1 * tTr + noisePhase * 1.37 + 2.1;
  let c1 = 0.5 + 0.5 * cos(ph1);
  let s1 = sin(ph1);
  let cp1 = pow(max(c1, 0.0), 0.6);
  let qak1 = min(pinch, u_w.shoreWave.w * a1 * k1 * 8.0);
  let bl1 = 1.0 - smoothstep(0.1, 0.3, k1 * cellOver2Pi);
  disp.y += bl1 * a1 * (2.0 * cp1 * c1 - 0.78);
  let dxz1 = bl1 * dir * ((qak1 / k1) * s1);
  disp.x += dxz1.x;
  disp.z += dxz1.y;
  return disp;
}

fn waterDisplacementWithShore(xz: vec2f, sh: vec4f, S: f32, noisePhase: f32, group: f32, lod: vec3f) -> vec3f {
  let damp = cascadeDamp(-sh.x);
  var d = vec3f(0.0);
  if (damp.x > 0.001) {
    d += textureSampleLevel(dispArray, linRepSmp, xz / u_w.cascadeLengths.x, 0, max(lod.x, 0.0)).xyz * damp.x;
  }
  if (damp.y > 0.001) {
    d += textureSampleLevel(dispArray, linRepSmp, xz / u_w.cascadeLengths.y, 1, max(lod.y, 0.0)).xyz * damp.y
       + textureSampleLevel(dispArray, linRepSmp, xz / u_w.cascadeLengths.z, 2, max(lod.z, 0.0)).xyz * damp.z;
  }
  d += shoreDispOnly(xz, sh, S, noisePhase, group, exp2(lod.x - 1.0) * u_w.cascadeLengths.x / N_TEX);
  d.y += impactWaves(xz + d.xz, 2.0 * N_TEX / (exp2(lod.z - 1.0) * u_w.cascadeLengths.z)).x;
  return d;
}

fn waterDisplacement(xz: vec2f, lod: vec3f) -> vec3f {
  let sh = shoreSample(xz);
  let damp = cascadeDamp(-sh.x);
  var d = textureSampleLevel(dispArray, linRepSmp, xz / u_w.cascadeLengths.x, 0, max(lod.x, 0.0)).xyz * damp.x
        + textureSampleLevel(dispArray, linRepSmp, xz / u_w.cascadeLengths.y, 1, max(lod.y, 0.0)).xyz * damp.y
        + textureSampleLevel(dispArray, linRepSmp, xz / u_w.cascadeLengths.z, 2, max(lod.z, 0.0)).xyz * damp.z;
  d += shoreWaves(xz, sh, exp2(lod.x - 1.0) * u_w.cascadeLengths.x / N_TEX).disp;
  d.y += impactWaves(xz + d.xz, 2.0 * N_TEX / (exp2(lod.z - 1.0) * u_w.cascadeLengths.z)).x;
  return d;
}

fn waterAt(q: vec2f, lod: vec3f) -> vec3f {
  var p = q;
  var d = vec3f(0.0);
  for (var i = 0; i < 4; i++) {
    d = waterDisplacement(p, lod);
    p = q - d.xz;
  }
  return waterDisplacement(p, lod);
}
`;

// Assumes caller declares: causticsNearTex, causticsDeepTex, linRepSmp
export const CAUSTICS_SAMPLE_WGSL = /* wgsl */`
fn waveCaustic(entryXZ: vec2f, depth: f32, lod: f32) -> f32 {
  let uv = entryXZ * (1.0 / CAUSTIC_L);
  var v = textureSampleLevel(causticsNearTex, linRepSmp, uv, max(lod, 0.0)).r;
  if (depth > 1.5) {
    let deepLod = max(lod - 1.0, 0.0) + log2(max(depth / 10.0, 1.0));
    let d = textureSampleLevel(causticsDeepTex, linRepSmp, uv, deepLod).rg;
    if (depth < 4.0) {
      v = mix(v, d.r, (depth - 1.5) / 2.5);
    } else {
      v = mix(d.r, d.g, clamp((depth - 4.0) / 6.0, 0.0, 1.0));
    }
  }
  return mix(1.0, v, clamp(depth / 1.5, 0.0, 1.0));
}
`;

// Assumes caller declares: sunShadowTex, floatShadowTex, cmpSmp
export const SHADOW_SAMPLING_WGSL = /* wgsl */`
fn sampleFloatShadow(p: vec3f) -> f32 {
  let bias = u_w.sunColorFloatBias.w;
  if (bias <= 0.0) { return 1.0; }
  let sc = u_w.floatShadowMatrix * vec4f(p, 1.0);
  let uv = vec2f(sc.x * 0.5 + 0.5, 0.5 - sc.y * 0.5);
  let z = sc.z;
  if (any(uv <= vec2f(0.0)) || any(uv >= vec2f(1.0)) || z <= 0.0 || z >= 1.0) { return 1.0; }
  return textureSampleCompareLevel(floatShadowTex, cmpSmp, uv, clamp(z - bias, 0.0, 1.0));
}

fn sampleSunShadowOnly(p: vec3f) -> f32 {
  let sc = u_w.sunShadowMatrix * vec4f(p, 1.0);
  let uv = vec2f(sc.x * 0.5 + 0.5, 0.5 - sc.y * 0.5);
  let z = sc.z;
  if (any(uv <= vec2f(0.0)) || any(uv >= vec2f(1.0)) || z <= 0.0 || z >= 1.0) { return 1.0; }
  return textureSampleCompareLevel(sunShadowTex, cmpSmp, uv, clamp(z - u_w.sunDirBias.w, 0.0, 1.0));
}

fn sampleCombinedShadow(p: vec3f) -> f32 {
  return min(sampleSunShadowOnly(p), sampleFloatShadow(p));
}
`;
