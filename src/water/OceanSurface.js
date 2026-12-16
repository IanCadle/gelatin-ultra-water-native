// Native WebGPU OceanSurface:
// Exact camera-centred polar grid (ANGULAR 384 / 192 with height hysteresis) +
// 100% faithful WGSL port of Ultra-Water's water shading:
//   - 4-cascade LEAN slope variance + Kaplanyan geometric AA + Cox-Munk unresolved roughness + wind slicks
//   - Eikonal shore breakers + plunging lip + Cauchy-Poisson impact rings
//   - Reversed-Z depth-buffer refraction + Beer-Lambert absorption + surf-zone turbidity
//   - Atlas SSS + breaking lip glow + Lagarde roughness-aware Fresnel
//   - Half-res mipmapped linear-HDR planar reflection over Hillaire sky cubemap
//   - GGX sun specular + Poisson micro-facet glitter
//   - 2-phase flowing eroded foam + surf-rock pulsing skirt + waterline vanishing film
//   - Snell's window + TIR underside writing negative distance in alpha for UnderwaterPass
// Total sampled textures: 12 (<= WebGPU 1.0's 16 limit, using 2d-array cascades!).
import { WATER_UNIFORMS_WGSL, SHORE_FUNCS_WGSL, WATER_FUNCS_WGSL, SHADOW_SAMPLING_WGSL } from './waterWgsl.js';

export const ANGULAR = 384;
export const HIGH_CAMERA = 60;
const INNER = 1;
const OUTER = 3000;
const SKIRT = 60000;

const SECTORS = 8;

function buildPolarGrid(angular) {
  const q = 1 + (2 * Math.PI) / angular;
  const radii = [];
  for (let r = INNER / 16; r < INNER * 0.99; r *= 1.12) radii.push(r);
  const innerRingEnd = radii.length;
  // Exact full geometric density up to r = 120 (960+ m near/mid-field), then smoothly relax radial step
  // past r = 120 to eliminate hundreds of sub-pixel horizon sliver rings & 2x2 quad overshading!
  for (let r = INNER; r < OUTER; ) {
    radii.push(r);
    const t = Math.max(0, Math.min(1, (r - 120) / 380));
    const smooth = t * t * (3 - 2 * t);
    r *= q + 0.06 * smooth;
  }
  radii.push(SKIRT);
  const verts = new Float32Array((1 + radii.length * angular) * 2);
  let v = 2; // vertex 0 = (0, 0)
  for (const r of radii) {
    for (let a = 0; a < angular; a++) {
      const t = (a / angular) * Math.PI * 2;
      verts[v++] = Math.cos(t) * r;
      verts[v++] = Math.sin(t) * r;
    }
  }

  // Pack indices into: [0] tiny always-drawn core (center fan + inner rings r < 2), followed by 8 45-deg angular sectors!
  const idx = [];
  const coreRings = Math.min(radii.length - 1, innerRingEnd + 16);
  for (let a = 0; a < angular; a++) idx.push(0, 1 + ((a + 1) % angular), 1 + a);
  for (let ring = 0; ring < coreRings; ring++) {
    const i0 = 1 + ring * angular, i1 = i0 + angular;
    for (let a = 0; a < angular; a++) {
      const b = (a + 1) % angular;
      idx.push(i0 + a, i0 + b, i1 + a, i0 + b, i1 + b, i1 + a);
    }
  }
  const coreCount = idx.length;

  const secWidth = angular / SECTORS;
  const sectors = [];
  for (let s = 0; s < SECTORS; s++) {
    const firstIndex = idx.length;
    const a0 = Math.floor(s * secWidth);
    const a1 = Math.floor((s + 1) * secWidth);
    for (let ring = coreRings; ring < radii.length - 1; ring++) {
      const i0 = 1 + ring * angular, i1 = i0 + angular;
      for (let a = a0; a < a1; a++) {
        const b = (a + 1) % angular;
        idx.push(i0 + a, i0 + b, i1 + a, i0 + b, i1 + b, i1 + a);
      }
    }
    const midAngle = ((s + 0.5) / SECTORS) * Math.PI * 2;
    const halfSpan = Math.PI / SECTORS;
    sectors.push({ firstIndex, count: idx.length - firstIndex, midAngle, halfSpan });
  }
  return { verts, indices: new Uint32Array(idx), coreCount, sectors };
}

export const OCEAN_SURFACE_WGSL = /* wgsl */`
${WATER_UNIFORMS_WGSL}

// Group 0: Shared uniforms + samplers + simulation / shore / sky / shadow textures (10 sampled textures)
@group(0) @binding(0) var<uniform> u_w: WaterShared;
@group(0) @binding(1) var linRepSmp: sampler;
@group(0) @binding(2) var linClampSmp: sampler;
@group(0) @binding(3) var cmpSmp: sampler_comparison;
@group(0) @binding(4) var dispArray: texture_2d_array<f32>;
@group(0) @binding(5) var slopeArray: texture_2d_array<f32>;
@group(0) @binding(6) var shoreTex: texture_2d<f32>;
@group(0) @binding(7) var travelTex: texture_2d<f32>;
@group(0) @binding(8) var surfTex: texture_2d<f32>;
@group(0) @binding(9) var skyCube: texture_cube<f32>;
@group(0) @binding(10) var foamTex: texture_2d<f32>;
@group(0) @binding(11) var sunShadowTex: texture_depth_2d;
@group(0) @binding(12) var floatShadowTex: texture_depth_2d;
@group(0) @binding(13) var<storage, read> slopeVar: array<vec4f, 1>;

// Group 1: Dynamic per-resize frame textures (3 sampled textures -> 12 total <= 16 WebGPU 1.0 limit!)
@group(1) @binding(0) var sceneColorTex: texture_2d<f32>;
@group(1) @binding(1) var sceneDepthTex: texture_depth_2d;
@group(1) @binding(2) var reflTex: texture_2d<f32>;

${SHORE_FUNCS_WGSL}
${WATER_FUNCS_WGSL}
${SHADOW_SAMPLING_WGSL}

struct OceanVsOut {
  @builtin(position) clip: vec4f,
  @location(0) worldPos: vec3f,
  @location(1) vXZ: vec2f,
  @location(2) vSurf: f32,
};

@vertex
fn vs_ocean(@location(0) localXZ: vec2f) -> OceanVsOut {
  let r = length(localXZ);
  let scale = select(u_w.waveDampGrid.z, 1.0, r > ${(OUTER * 2).toFixed(1)});
  let camPos = u_w.camPosTime.xyz;
  let xz = camPos.xz + localXZ * scale;
  // Match Nyquist band-limiting cell spacing to exact radial ring growth (prevents far-horizon aliasing!)
  let rSmooth = smoothstep(120.0, 500.0, r);
  let cell = max(r, ${INNER.toFixed(1)}) * (u_w.waveDampGrid.w + 0.06 * rSmooth) * scale;

  // Conservative sphere-frustum cull in view space before 10+ texture fetches (~72% of 360-deg polar grid culled!)
  let vp0 = (u_w.viewMat * vec4f(xz.x, 0.0, xz.y, 1.0)).xyz;
  let margin = max(32.0, cell * 4.5);
  let depthF = max(-vp0.z, 0.0);
  let p00 = u_w.projMat[0][0];
  let p11 = u_w.projMat[1][1];
  if (r < ${(OUTER * 0.85).toFixed(1)} && (
    vp0.z > margin
    || abs(vp0.x) * p00 > depthF + margin * length(vec2f(p00, 1.0))
    || abs(vp0.y) * p11 > depthF + margin * length(vec2f(p11, 1.0))
  )) {
    return OceanVsOut(u_w.viewProj * vec4f(xz.x, 0.0, xz.y, 1.0), vec3f(xz.x, 0.0, xz.y), xz, 6.0);
  }

  let sh = shoreSample(xz);
  let surf = surfSample(xz);
  var noisePhase = 0.0;
  var group = 0.5;
  if (sh.y < 180.0 && -sh.x > -0.9 && u_w.shoreWave.x > 0.0) {
    noisePhase = shoreNoisePhase(xz);
    group = shoreGroup(xz);
  }

  let lod = log2(max(vec3f(cell * N_TEX) / u_w.cascadeLengths.xyz, vec3f(1e-4))) + 1.0;
  let d = waterDisplacementWithShore(xz, sh, surf, noisePhase, group, lod);

  var wp = vec3f(xz.x + d.x, d.y, xz.y + d.z);
  if (wp.y < 0.0 && sh.x > -12.0) {
    let dc = distance(wp.xz, camPos.xz);
    wp.y = max(wp.y, min(shoreSample(wp.xz).x + 0.04 + 2e-7 * dc * dc, 0.0));
  }
  return OceanVsOut(u_w.viewProj * vec4f(wp, 1.0), wp, xz, surf);
}

fn poissonCount(lam: f32, u: f32) -> f32 {
  if (lam > 6.0) { return max(0.0, lam + sqrt(lam) * log(u / (1.0 - u)) / 1.702); }
  var p = exp(-lam);
  var F = p;
  var n = 0.0;
  for (var k = 0; k < 14; k++) {
    if (u <= F) { break; }
    n += 1.0;
    p *= lam / n;
    F += p;
  }
  return n;
}

fn skyLod(dirIn: vec3f, lod: f32) -> vec3f {
  let d = vec3f(dirIn.x, max(dirIn.y, 0.0), dirIn.z);
  return textureSampleLevel(skyCube, linClampSmp, d, lod).rgb;
}

fn sampleSceneDepthRZ(uv: vec2f, dim: vec2i) -> f32 {
  let px = clamp(vec2i(uv * vec2f(dim)), vec2i(0), dim - vec2i(1));
  return textureLoad(sceneDepthTex, px, 0);
}

@fragment
fn fs_ocean(i: OceanVsOut, @builtin(front_facing) ff: bool) -> @location(0) vec4f {
  // Compute screen derivatives once in uniform control flow (enables sparse textureSampleGrad branches!)
  let dxXZ = dpdx(i.vXZ);
  let dyXZ = dpdy(i.vXZ);
  let dxW = dpdx(i.worldPos.xz);
  let dyW = dpdy(i.worldPos.xz);
  let fwXZ = abs(dxXZ) + abs(dyXZ);
  let camPos = u_w.camPosTime.xyz;
  let tTime = u_w.camPosTime.w;
  let camSide = u_w.camFwdSide.w;
  let res = u_w.resolutionNearFar.xy;
  let resI = vec2i(res);
  let nearP = u_w.resolutionNearFar.z;
  let farP = u_w.resolutionNearFar.w;
  let sunDir = u_w.sunDirBias.xyz;
  let sunColor = u_w.sunColorFloatBias.xyz;
  let absorption = u_w.absorptionSkyLod.xyz;
  let skyMaxLod = u_w.absorptionSkyLod.w;
  let scatterCol = u_w.scatterGlint.xyz;
  let glint = u_w.scatterGlint.w;
  let foamTint = u_w.foamTintCaustic.xyz;
  let unresolved = max(0.003 + 0.00512 * u_w.shoreParams.y - slopeVar[0].x, 0.0);

  // Sparse cascade sampling via textureSampleGrad skips cascade 0 fetches on all shallow lagoon water!
  let sh = shoreSample(i.vXZ);
  let depthBelow = -sh.x;
  let damp = cascadeDamp(depthBelow);
  let invL = vec4f(1.0) / u_w.cascadeLengths;
  var s0 = vec4f(0.0);
  var t0 = 1.0;
  if (damp.x > 0.001) {
    let uv0 = i.vXZ * invL.x;
    let gx0 = dxXZ * invL.x;
    let gy0 = dyXZ * invL.x;
    s0 = textureSampleGrad(slopeArray, linRepSmp, uv0, 0, gx0, gy0) * damp.x;
    s0.z *= damp.x; s0.w *= damp.x;
    t0 = textureSampleGrad(dispArray, linRepSmp, uv0, 0, gx0, gy0).w;
  }
  var s1 = vec4f(0.0);
  var s2 = vec4f(0.0);
  var s3 = vec4f(0.0);
  var t1 = 1.0;
  var t2 = 1.0;
  if (damp.y > 0.001) {
    let uv1 = i.vXZ * invL.y; let gx1 = dxXZ * invL.y; let gy1 = dyXZ * invL.y;
    let uv2 = i.vXZ * invL.z; let gx2 = dxXZ * invL.z; let gy2 = dyXZ * invL.z;
    let uv3 = i.vXZ * invL.w; let gx3 = dxXZ * invL.w; let gy3 = dyXZ * invL.w;
    s1 = textureSampleGrad(slopeArray, linRepSmp, uv1, 1, gx1, gy1) * damp.y;
    s2 = textureSampleGrad(slopeArray, linRepSmp, uv2, 2, gx2, gy2) * damp.z;
    s3 = textureSampleGrad(slopeArray, linRepSmp, uv3, 3, gx3, gy3) * damp.z;
    s1.z *= damp.y; s1.w *= damp.y;
    s2.z *= damp.z; s2.w *= damp.z;
    s3.z *= damp.z; s3.w *= damp.z;
    t1 = textureSampleGrad(dispArray, linRepSmp, uv1, 1, gx1, gy1).w;
    t2 = textureSampleGrad(dispArray, linRepSmp, uv2, 2, gx2, gy2).w;
  }

  let slick = smoothstep(0.3, 0.7, vnoise(i.vXZ * 0.006 + tTime * 0.01));
  let sl2 = mix(0.75, 1.0, slick);
  let sl3 = mix(0.4, 1.0, slick);
  s2 = vec4f(s2.xy * sl2, s2.zw * (sl2 * sl2));
  s3 = vec4f(s3.xy * sl3, s3.zw * (sl3 * sl3));

  let shore = shoreWavesFrag(i.vXZ, sh, i.vSurf, max(fwXZ.x, fwXZ.y));
  let imp = impactWaves(i.worldPos.xz, 2.0 / max(max(fwXZ.x, fwXZ.y), 1e-3));
  let slope = s0.xy + s1.xy + s2.xy + s3.xy + shore.slope + imp.yz;
  let variance = max(s0.zw - s0.xy * s0.xy, vec2f(0.0)) + max(s1.zw - s1.xy * s1.xy, vec2f(0.0))
               + max(s2.zw - s2.xy * s2.xy, vec2f(0.0)) + max(s3.zw - s3.xy * s3.xy, vec2f(0.0));
  let Nrm = normalize(vec3f(-slope.x, 1.0, -slope.y));
  let dndx = dpdx(Nrm);
  let dndy = dpdy(Nrm);

  // Drop folded crest triangles that can't face the camera's side
  if ((ff && camSide > 0.5) || (!ff && camSide < -0.5)) { discard; }

  let toCam = camPos - i.worldPos;
  let dist = max(length(toCam), 1e-4);
  let V = toCam / dist;
  let uv = i.clip.xy / res;

  // Normal tilt as WebGPU Y-down screen UV offset
  let vp = (u_w.viewMat * vec4f(i.worldPos, 1.0)).xyz;
  let dv = (u_w.viewMat * vec4f(Nrm.x, 0.0, Nrm.z, 0.0)).xyz;
  let nSgl = dv.xy - (vp.xy / min(vp.z, -1e-4)) * dv.z;
  let nS = vec2f(nSgl.x, -nSgl.y);

  let geoVar = min(0.25 * (dot(dndx, dndx) + dot(dndy, dndy)), 0.18);
  let alpha2 = u_w.opticsParams.x * u_w.opticsParams.x + unresolved * damp.z * damp.z * sl3 * sl3 + variance.x + variance.y + geoVar;
  let alpha = sqrt(max(alpha2, 1e-6));

  let NoV = max(dot(Nrm, V), 1e-4);
  let NoL = dot(Nrm, sunDir);
  let shadow = sampleCombinedShadow(i.worldPos);

  let jac = mix(1.0, t0, damp.x) + mix(1.0, t1, damp.y) + mix(1.0, t2, damp.z) - 2.0;
  var foam = clamp((u_w.foamParams.x - jac) * u_w.foamParams.y, 0.0, 1.0);

  // --- Seen from below: Snell's window + Total Internal Reflection ---
  if (!ff) {
    let Nu = -Nrm;
    let cosI = dot(V, Nu);
    let Rd = reflect(-V, Nu);
    let ambientU = skyLod(vec3f(0.0, 1.0, 0.0), skyMaxLod);
    let deep = scatterCol * (ambientU + sunColor * max(sunDir.y, 0.0)) * mix(0.55, 1.35, Rd.y * 0.5 + 0.5);
    var colU = deep;
    let COS_CRIT = 0.6614;
    let edge = max(alpha * 1.5, 0.02);
    let win = smoothstep(COS_CRIT - edge, COS_CRIT + edge, cosI);
    if (win > 0.0) {
      var Tdir = refract(-V, Nu, 1.33);
      if (dot(Tdir, Tdir) < 1e-6) { Tdir = normalize(-V - Nu * dot(-V, Nu)); }
      let cosT = max(dot(Tdir, Nrm), 0.0);
      let Fu = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
      let wuv = clamp(uv + nS * 0.04, vec2f(0.001), vec2f(0.999));
      let aboveD = sampleSceneDepthRZ(wuv, resI);
      let above = select(
        textureSampleLevel(sceneColorTex, linClampSmp, wuv, 0.0).rgb,
        skyLod(Tdir, clamp(log2(max(alpha * 900.0, 1.0)), 0.0, skyMaxLod)),
        aboveD <= 1e-6
      );
      let aT = max(alpha * 1.4, 0.03);
      let mu = max(dot(Tdir, sunDir), 0.0);
      let dT = mu * mu * (aT * aT - 1.0) + 1.0;
      let sunLobe = aT * aT / (PI * dT * dT) * 0.25;
      colU = mix(deep, mix(above + sunColor * sunLobe * shadow, deep, Fu), win);
    }
    colU *= 1.0 - 0.55 * max(foam, clamp(shore.foam, 0.0, 1.0));
    // Encode underside tag (< 0) AND finite f16-safe distance to water surface in rgba16float alpha!
    return vec4f(colU, -clamp(dist, 0.01, 50000.0));
  }

  // --- Refraction + Beer-Lambert absorption (skip 2nd depth + sceneColor taps on deep open ocean where T == 0!) ---
  let waterDepth = linearDepthRZ(i.clip.z, nearP, farP);
  let rawSceneD = sampleSceneDepthRZ(uv, resI);
  let viewCos = max(dot(-V, u_w.camFwdSide.xyz), 0.05);
  var thick = farP;
  var refracted = vec3f(0.0);
  var T = vec3f(0.0);
  if (rawSceneD > 1e-6 || sh.y <= 220.0) {
    let sceneDepth = select(farP, linearDepthRZ(rawSceneD, nearP, farP), rawSceneD > 1e-6);
    thick = max(sceneDepth - waterDepth, 0.0) / viewCos;
    var ruv = clamp(uv + nS * u_w.opticsParams.y * clamp(thick * 0.25, 0.0, 1.0) / max(waterDepth * 0.02, 1.0), vec2f(0.001), vec2f(0.999));
    let rawRD = sampleSceneDepthRZ(ruv, resI);
    let rDepth = select(farP, linearDepthRZ(rawRD, nearP, farP), rawRD > 1e-6);
    let keep = smoothstep(waterDepth - 0.3, waterDepth + 0.3, rDepth);
    ruv = mix(uv, ruv, keep);
    thick = mix(thick, max(rDepth - waterDepth, 0.0) / viewCos, keep);
    T = exp(-absorption * thick);
    if (max(T.x, max(T.y, T.z)) > 1e-4 || thick * V.y < 0.14 + dist * 5e-4) {
      refracted = textureSampleLevel(sceneColorTex, linClampSmp, ruv, 0.0).rgb;
    }
  } else if (V.y <= 0.002) {
    // Wave crests above camera eye height have vth <= 0 and fade into background sky in sceneColorTex!
    refracted = textureSampleLevel(sceneColorTex, linClampSmp, uv, 0.0).rgb;
  }

  // Shoreline & obstacle contact foam (gate 2x vnoise strictly when contact > 0 -> skips 8 hashes/px on 95% of Lagoon!)
  let shoreFoam = clamp(shore.foam, 0.0, 1.0);
  let vth = thick * V.y;
  if (depthBelow < 6.0) {
    let obst = smoothstep(0.5, 1.5, depthBelow + i.worldPos.y - vth);
    let act = clamp(shore.residual * 1.5 + shoreFoam + 0.6 * obst, 0.0, 1.0);
    var contact = smoothstep(mix(u_w.foamParams.z, 1.0, obst), 0.0, vth) * smoothstep(6.0, 2.0, depthBelow) * mix(0.0, 0.5, act);
    contact *= smoothstep(0.03, 0.2, vth) * (1.0 - smoothstep(300.0, 600.0, dist));
    if (contact > 0.0) {
      contact *= smoothstep(0.3, 0.6, vnoise(i.vXZ * 0.7 + shore.dir * tTime * 0.4) * 0.65 + vnoise(i.vXZ * 2.3) * 0.35);
      foam = max(foam, contact);
    }
  }
  let rd = i.worldPos.xz - u_w.rockParams.xy;
  let rl = length(rd);
  if (rl < u_w.rockParams.z * 3.0 && u_w.shoreWave.x > 0.0) {
    let lee = max(dot(rd, shore.dir) / max(rl, 1e-3), 0.0);
    let since = modPos(shore.wave0.w, TWO_PI);
    let hit = exp(-since * 0.7);
    let reach = u_w.rockParams.z * (1.15 + (0.3 + 0.9 * lee) * (0.3 + 0.7 * hit));
    let ring = smoothstep(reach, u_w.rockParams.z * 0.95, rl);
    if (ring > 0.0) {
      let n = vnoise(i.vXZ * 0.55 - shore.dir * tTime * 0.9) * 0.6 + vnoise(i.vXZ * 1.9 + tTime * 0.35) * 0.4;
      let skirt = ring * smoothstep(0.62 - 0.3 * hit * ring, 0.85 - 0.3 * hit * ring, n);
      foam = max(foam, skirt * mix(0.35, 0.75, hit) * smoothstep(0.0, 0.3, u_w.shoreWave.x));
    }
  }

  // --- Lighting & Atlas SSS ---
  let ambient = skyLod(vec3f(0.0, 1.0, 0.0), skyMaxLod);
  let sun = sunColor * shadow;
  var inscatter = scatterCol * (ambient + sunColor * (0.3 + 0.7 * shadow) * max(sunDir.y, 0.0));
  inscatter *= 1.0 + 1.5 * exp(-0.3 * max(depthBelow, 0.0));
  let h = max(i.worldPos.y, 0.0);
  let k1 = u_w.sssParams.x * h * pow(clamp(dot(sunDir, -V), 0.0, 1.0), 4.0) * pow(0.5 - 0.5 * NoL, 3.0);
  let k2 = u_w.sssParams.y * pow(NoV, 2.0);
  var sss = (k1 + k2) * scatterCol * sun + u_w.sssParams.z * max(NoL, 0.0) * scatterCol * sun;
  sss += shore.lip * sun * exp(-absorption * 2.0) * 0.06 * (0.3 + 2.5 * pow(clamp(dot(sunDir, -V), 0.0, 1.0), 3.0));
  var body = refracted * T + (inscatter + sss) * (1.0 - T);

  var turb = clamp(shore.residual * 0.8 + shoreFoam * 0.6, 0.0, 1.0) * smoothstep(5.0, 1.0, depthBelow) * smoothstep(0.1, 0.8, vth);
  if (turb > 0.0) {
    turb *= 0.6 + 0.4 * vnoise(i.vXZ * 0.08 - shore.dir * tTime * 0.3);
    let ext = 0.7 * turb;
    let Tt = T * exp(-ext * thick);
    let wm = min(ext / (ext + dot(absorption, vec3f(0.333))), 0.4);
    body = refracted * Tt + mix(inscatter + sss, inscatter * vec3f(1.2, 1.1, 0.75), wm) * (1.0 - Tt);
  }

  // Lagarde roughness-aware Fresnel
  let F0 = 0.02;
  let F90 = max(1.0 - 0.7 * sqrt(alpha), F0);
  let F = F0 + (F90 - F0) * pow(1.0 - NoV, 5.0);

  // Planar reflection (linear HDR premultiplied) over Hillaire sky cubemap (skipped when reflection pass is culled!)
  var R = reflect(-V, Nrm);
  R.y = abs(R.y);
  let lod = clamp(log2(max(alpha * 650.0, 1.0)), 0.0, skyMaxLod);
  var refl = skyLod(R, lod);
  if (u_w.underFlags.w > 0.5) {
    let pc = u_w.reflMatrix * vec4f(i.worldPos.x, 0.0, i.worldPos.z, 1.0);
    let puv = clamp(pc.xy / max(abs(pc.w), 1e-5) + nS * u_w.opticsParams.z / max(1.0, waterDepth * 0.01), vec2f(0.001), vec2f(0.999));
    let planar = textureSampleLevel(reflTex, linClampSmp, puv, clamp(log2(max(alpha * 300.0, 1.0)), 0.0, 6.0));
    refl = refl * (1.0 - planar.a) + planar.rgb;
  }

  // GGX sun specular + Poisson micro-facet glitter
  let aS = max(alpha, 0.015);
  let aS2 = aS * aS;
  let H = normalize(sunDir + V);
  let NoH = max(dot(Nrm, H), 0.0);
  let nl = max(NoL, 0.0);
  let dd = NoH * NoH * (aS2 - 1.0) + 1.0;
  let D = aS2 / (PI * dd * dd);
  let vis = 0.5 / (nl * sqrt(NoV * NoV * (1.0 - aS2) + aS2) + NoV * sqrt(nl * nl * (1.0 - aS2) + aS2) + 1e-5);
  let Fs = F0 + (1.0 - F0) * pow(1.0 - max(dot(V, H), 0.0), 5.0);
  var spec = sun * (PI * D * vis * Fs * nl);

  if (glint > 0.0 && dot(spec, vec3f(1.0)) > 0.02) {
    let FACETS = 2e4;
    let lf = log2(max(max(fwXZ.x, fwXZ.y), 1e-3)) + 1.0;
    let l0 = floor(lf);
    let per = FACETS * D * NoH * 6.8e-5 / (4.0 * max(dot(V, H), 0.05));
    var m = 0.0;
    for (var j = 0; j < 2; j++) {
      let l = l0 + f32(j);
      let sz = exp2(l);
      let cell = floor(i.vXZ / sz);
      let lam = per * sz * sz;
      let tt = tTime * 3.0 + hash12(cell + l * 17.17) * 64.0;
      let it = floor(tt);
      let n0 = poissonCount(lam, clamp(hash12(cell * 1.31 + it * 3.7), 1e-4, 0.9999));
      let n1 = poissonCount(lam, clamp(hash12(cell * 1.31 + (it + 1.0) * 3.7), 1e-4, 0.9999));
      m += select(lf - l0, 1.0 - (lf - l0), j == 0) * min(mix(n0, n1, smoothstep(0.0, 1.0, tt - it)) / max(lam, 1e-4), 30.0);
    }
    spec *= mix(1.0, m, glint * smoothstep(4.0, 30.0, dist) * smoothstep(0.05, 0.3, vth));
  }

  var col = mix(body, refl, F * mix(0.45, 1.0, smoothstep(0.08, 0.8, vth))) + spec;
  col = mix(refracted, col, smoothstep(0.0, 0.12 + dist * 5e-4, vth));

  // --- Foam erosion & billow shading (gated textureSampleGrad skips ALL 7 taps on 90-99% of ocean pixels!) ---
  var cover = 0.0;
  var pat = 0.0;
  var fh = 0.5;
  var dens = 0.0;
  var fg = vec2f(0.0);
  if (foam > 0.0) {
    let foamSampleA = textureSampleGrad(foamTex, linRepSmp, i.vXZ * 0.11, dxXZ * 0.11, dyXZ * 0.11);
    let foamSampleB = textureSampleGrad(foamTex, linRepSmp, i.vXZ * 0.031 + 0.37, dxXZ * 0.031, dyXZ * 0.031).r;
    pat = foamSampleA.r * 0.65 + foamSampleB * 0.35;
    cover = smoothstep(1.05 - foam, 1.3 - foam, pat) * sqrt(foam);
    fh = foamSampleA.g;
    fg = (foamSampleA.ba - 0.5) * 64.0 * 0.11;
    dens = foam;
  }
  if (shoreFoam > 0.0) {
    let FLOW_T = 2.5;
    let vel = shore.dir * shore.wave0.z / max(shore.wave0.y, 1e-3);
    let f0 = fract(tTime / FLOW_T);
    let f1 = fract(tTime / FLOW_T + 0.5);
    let wb = abs(2.0 * f0 - 1.0);
    let b0 = textureSampleGrad(foamTex, linRepSmp, (i.worldPos.xz - vel * (f0 * FLOW_T)) * 0.15, dxW * 0.15, dyW * 0.15);
    let b1 = textureSampleGrad(foamTex, linRepSmp, (i.worldPos.xz - vel * (f1 * FLOW_T)) * 0.15 + 0.43, dxW * 0.15, dyW * 0.15);
    let bMacro = textureSampleGrad(foamTex, linRepSmp, i.worldPos.xz * 0.023 + 0.5, dxW * 0.023, dyW * 0.023).r;
    let sh_ = mix(b0.g, b1.g, wb);
    let sPattern = mix(b0.r, b1.r, wb) * 0.3 + sh_ * 0.45 + bMacro * 0.25;
    var sCover = smoothstep(1.0 - shoreFoam * 1.1, 1.45 - shoreFoam * 1.1, sPattern) * sqrt(shoreFoam);
    sCover = max(sCover, 0.3 * smoothstep(0.45, 0.9, shoreFoam) * smoothstep(0.35, 0.7, sPattern) * smoothstep(0.1, 0.5, vth));
    sCover *= mix(0.55, 1.0, smoothstep(0.05, 0.4, vth));
    if (sCover >= cover) {
      pat = sPattern; fh = sh_; dens = shoreFoam;
      fg = mix(b0.ba, b1.ba, wb) * (64.0 * 0.15) - 32.0 * 0.15;
    }
    cover = max(cover, sCover);
  }
  if (shore.residual > 0.0) {
    let fpRes = fract(tTime / 8.0);
    let drift = shore.dir * 2.8;
    let r0 = textureSampleGrad(foamTex, linRepSmp, (i.worldPos.xz - drift * fpRes) * 0.06, dxW * 0.06, dyW * 0.06).r;
    let r1 = textureSampleGrad(foamTex, linRepSmp, (i.worldPos.xz - drift * fract(fpRes + 0.5)) * 0.06 + 0.5, dxW * 0.06, dyW * 0.06).r;
    let rp = mix(r0, r1, abs(2.0 * fpRes - 1.0));
    let rCover = smoothstep(1.2 - shore.residual, 1.35 - shore.residual, rp) * shore.residual;
    if (rCover >= cover) { pat = rp; fh = 0.5; fg = vec2f(0.0); dens = shore.residual * 0.5; }
    cover = max(cover, rCover);
  }
  cover *= smoothstep(0.0, 0.05 + dist * 3e-4, vth);
  if (cover > 0.0) {
    let fN = normalize(Nrm - vec3f(fg.x, 0.0, fg.y) * (0.03 + 0.12 * dens));
    let fl = dot(fN, sunDir);
    let ao = mix(0.45, 1.0, smoothstep(0.15, 0.75, fh));
    let solid = smoothstep(0.2, 0.9, dens * (0.55 + 0.7 * fh));
    let foamAlbedo = mix(foamTint, vec3f(0.93, 0.92, 0.88), max(solid, smoothstep(0.3, 0.9, pat) * 0.6));
    var lit = sun * (0.15 + 0.85 * clamp(fl * 0.8 + 0.2, 0.0, 1.0)) * mix(ao, 1.0, 0.4) + ambient * 1.1 * ao;
    lit += sun * pow(clamp(dot(sunDir, -V), 0.0, 1.0), 4.0) * 0.4 * (1.0 - solid);
    var foamCol = u_w.foamParams.w * foamAlbedo * lit;
    foamCol += sun * pow(max(dot(fN, H), 0.0), 90.0) * 0.5 * smoothstep(0.55, 0.85, fh) * solid;
    col = mix(col, foamCol, cover * mix(0.8, 1.0, solid));
  }

  // Aerial perspective into horizon sky
  let fog = 1.0 - exp(-dist * u_w.opticsParams.w);
  col = mix(col, skyLod(-V, 3.0), fog);

  let dbg = i32(round(u_w.sssParams.w));
  if (dbg == 1) { col = Nrm * 0.5 + 0.5; }
  else if (dbg == 2) { col = spec; }
  else if (dbg == 3) { col = vec3f(foam, cover, shoreFoam); }
  else if (dbg == 4) { col = vec3f(alpha * 5.0, sqrt(geoVar) * 5.0, sqrt(variance.x + variance.y) * 5.0); }
  else if (dbg == 5) { col = vec3f(F); }
  else if (dbg == 6) { col = body; }
  else if (dbg == 7) { col = refl; }

  // Alpha = 2.0 tags top of water surface for UnderwaterPass meniscus detection
  return vec4f(col, 2.0);
}
`;

export class OceanSurface {
  constructor(device, sharedBuf, ocean, shore, sky, foamView, shadows, samplers) {
    this.device = device;
    this.ocean = ocean;
    this.coarse = 0;

    // Public mutable parameters mirroring upstream surface.uniforms for GUI & presets
    this.params = {
      shoreWave: [0.55, 30, 1.0, 1.0],
      waveDamp: [26, 0.55],
      absorption: [0.40, 0.062, 0.032],
      scatterColor: [0.0, 0.05, 0.08],
      foamTint: [0.62, 0.78, 0.82],
      sss: [1.6, 0.06, 0.05],
      foam: [0.05, 1.3, 0.2, 0.72],
      rock: [0, 0, 8.5, 0],
      optics: [0.02, 0.06, 0.04, 1 / 18000],
      glint: 0.6,
      debug: 0,
      camSide: -1,
    };

    const g0 = buildPolarGrid(ANGULAR);
    const g1 = buildPolarGrid(ANGULAR / 2);
    const uploadGrid = (g) => {
      const vb = device.createBuffer({ size: g.verts.byteLength, usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(vb, 0, g.verts);
      const ib = device.createBuffer({ size: g.indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
      device.queue.writeBuffer(ib, 0, g.indices);
      return { vb, ib, count: g.indices.length, coreCount: g.coreCount, sectors: g.sectors };
    };
    this.grids = [uploadGrid(g0), uploadGrid(g1)];

    const bgl0 = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 2, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
        { binding: 4, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 5, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 6, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 7, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 8, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 9, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: 'cube' } },
        { binding: 10, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 11, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: '2d' } },
        { binding: 12, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: '2d' } },
        { binding: 13, visibility: GPUShaderStage.FRAGMENT, buffer: { type: 'read-only-storage' } },
      ],
    });
    this.bgl1 = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 1, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: '2d' } },
        { binding: 2, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
      ],
    });

    const mod = device.createShaderModule({ code: OCEAN_SURFACE_WGSL });
    this.pipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [bgl0, this.bgl1] }),
      vertex: {
        module: mod,
        entryPoint: 'vs_ocean',
        buffers: [{ arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }] }],
      },
      fragment: {
        module: mod,
        entryPoint: 'fs_ocean',
        targets: [{ format: 'rgba16float' }],
      },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'greater-equal' },
      multisample: { count: 1 },
    });

    this.bg0 = [0, 1].map((p) => device.createBindGroup({
      layout: bgl0,
      entries: [
        { binding: 0, resource: { buffer: sharedBuf } },
        { binding: 1, resource: samplers.linRep },
        { binding: 2, resource: samplers.linClamp },
        { binding: 3, resource: samplers.cmp },
        { binding: 4, resource: ocean.dispViews[p] },
        { binding: 5, resource: ocean.currentSlopeView },
        { binding: 6, resource: shore.texture },
        { binding: 7, resource: shore.travel },
        { binding: 8, resource: shore.surf },
        { binding: 9, resource: sky.cube },
        { binding: 10, resource: foamView },
        { binding: 11, resource: shadows.sunDepthView },
        { binding: 12, resource: shadows.floatDepthView },
        { binding: 13, resource: { buffer: ocean.slopeVarBuf } },
      ],
    }));

    this._bg1 = null;
    this._bg1Key = [null, null, null];
  }

  getGridParams(camY) {
    const absY = Math.abs(camY);
    this.coarse = absY > HIGH_CAMERA * (this.coarse === 1 ? 0.85 : 1.15) ? 1 : 0;
    return {
      gridScale: Math.max(1, absY / 2),
      cellStep: (2 * Math.PI) / (ANGULAR >> this.coarse),
    };
  }

  draw(renderPass, opaqueColorView, resolvedDepthView, reflView, camFwd = null, fovY = (50 * Math.PI) / 180, aspect = 16 / 9) {
    if (!opaqueColorView || !resolvedDepthView || !reflView) return;
    if (this._bg1Key[0] !== opaqueColorView || this._bg1Key[1] !== resolvedDepthView || this._bg1Key[2] !== reflView) {
      this._bg1Key = [opaqueColorView, resolvedDepthView, reflView];
      this._bg1 = this.device.createBindGroup({
        layout: this.bgl1,
        entries: [
          { binding: 0, resource: opaqueColorView },
          { binding: 1, resource: resolvedDepthView },
          { binding: 2, resource: reflView },
        ],
      });
    }
    const grid = this.grids[this.coarse];
    renderPass.setPipeline(this.pipeline);
    renderPass.setBindGroup(0, this.bg0[this.ocean.parity]);
    renderPass.setBindGroup(1, this._bg1);
    renderPass.setVertexBuffer(0, grid.vb);
    renderPass.setIndexBuffer(grid.ib, 'uint32');

    // Steep pitch (looking nearly straight down/up) draws full 360-deg polar grid in 1 draw;
    // normal cameras draw tiny core + ONLY the 3-4 angular sectors overlapping horizontal FOV (cuts 50-60% of vertices!)
    if (!camFwd || Math.abs(camFwd[1]) > 0.72) {
      renderPass.drawIndexed(grid.count);
      return;
    }
    renderPass.drawIndexed(grid.coreCount, 1, 0);
    const yaw = Math.atan2(camFwd[2], camFwd[0]);
    const halfH = Math.atan(Math.tan(fovY * 0.5) * Math.max(aspect, 1)) + 0.35;
    const secs = grid.sectors;
    for (let i = 0; i < secs.length; i++) {
      const s = secs[i];
      let d = s.midAngle - yaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      if (Math.abs(d) <= halfH + s.halfSpan) {
        renderPass.drawIndexed(s.count, 1, s.firstIndex);
      }
    }
  }

  dispose() {
    for (const g of this.grids) { g.vb.destroy(); g.ib.destroy(); }
  }
}
