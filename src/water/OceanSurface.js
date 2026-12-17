// Native WebGPU OceanSurface:
// Exact camera-centred polar grid (ANGULAR 384 / 192 with height hysteresis) +
// Native WGSL water shading:
//   - 4-cascade LEAN slope variance + Kaplanyan geometric AA + Cox-Munk unresolved roughness + wind slicks
//   - Eikonal shore breakers + plunging lip + Cauchy-Poisson impact rings + curved jet wake
//   - Projected Snell refraction + Beer-Lambert absorption + surf-zone turbidity
//   - Atlas SSS + breaking lip glow + dielectric Fresnel with roughness
//   - Half-res mipmapped linear-HDR planar reflection over Hillaire sky cubemap
//   - GGX sun specular + Poisson micro-facet glitter
//   - 2-phase flowing eroded foam + surf-rock pulsing skirt + waterline vanishing film
//   - Snell's window + TIR underside writing negative distance in alpha for UnderwaterPass
// Total sampled textures: 13 (WebGPU baseline limit is 16).
import { LIT_WATER_WGSL, SHORE_FUNCS_WGSL, WATER_FUNCS_WGSL, SHADOW_SAMPLING_WGSL } from './waterWgsl.js';
import { coastalSampleWGSL } from './CoastalMemory.js';

export const ANGULAR = 384;
export const HIGH_CAMERA = 60;
const INNER = 1;
const OUTER = 3000;
const SKIRT = 60000;

const SECTORS = 8;
const NEAR_GUARD = 6; // metres in the unscaled grid

export function buildPolarGrid(angular) {
  const q = 1 + (2 * Math.PI) / angular;
  const radii = [];
  for (let r = INNER / 16; r < INNER * 0.99; r *= 1.12) radii.push(r);
  const innerRingEnd = radii.length;
  // Exact uniform geometric progression matching upstream Ultra-Water (1:1 vertex positions & displacement LODs!)
  for (let r = INNER; r < OUTER; r *= q) radii.push(r);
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

  // Keep adjacent rings close in the index stream so the GPU can reuse
  // displaced vertices. Visit radial bands near to far within each draw.
  const tile = 8;
  const indices = new Uint32Array(angular * (3 + 6 * (radii.length - 1)));
  let next = 0;
  function writeTiles(firstRing, endRing, firstAngle, endAngle) {
    for (let r = firstRing; r < endRing; r += tile) {
      const rEnd = Math.min(r + tile, endRing);
      for (let col = firstAngle; col < endAngle; col += tile) {
        const colEnd = Math.min(col + tile, endAngle);
        for (let ring = r; ring < rEnd; ring++) {
          const i0 = 1 + ring * angular, i1 = i0 + angular;
          for (let a = col; a < colEnd; a++) {
            const b = (a + 1) % angular;
            indices[next++] = i0 + a;
            indices[next++] = i0 + b;
            indices[next++] = i1 + a;
            indices[next++] = i0 + b;
            indices[next++] = i1 + b;
            indices[next++] = i1 + a;
          }
        }
      }
    }
  }

  // The fan and core always draw. Each outer sector remains one contiguous range.
  const coreRings = Math.min(radii.length - 1, innerRingEnd + 24);
  for (let a = 0; a < angular; a++) {
    indices[next++] = 0;
    indices[next++] = 1 + ((a + 1) % angular);
    indices[next++] = 1 + a;
  }
  writeTiles(0, coreRings, 0, angular);
  const coreCount = next;

  // Horizontal wave motion can carry vertices from behind the eye
  // through the near plane. A whole number of radial tiles is a contiguous
  // prefix of every sector, so guard that region without drawing it twice.
  let guardEnd = coreRings;
  while (guardEnd < radii.length - 1 && radii[guardEnd] < NEAR_GUARD) {
    guardEnd = Math.min(guardEnd + tile, radii.length - 1);
  }
  const secWidth = angular / SECTORS;
  const sectors = [];
  for (let s = 0; s < SECTORS; s++) {
    const firstIndex = next;
    const a0 = Math.floor(s * secWidth);
    const a1 = Math.floor((s + 1) * secWidth);
    writeTiles(coreRings, radii.length - 1, a0, a1);
    const midAngle = ((s + 0.5) / SECTORS) * Math.PI * 2;
    const halfSpan = Math.PI / SECTORS;
    const guardCount = (guardEnd - coreRings) * (a1 - a0) * 6;
    sectors.push({ firstIndex, count: next - firstIndex, guardCount, midAngle, halfSpan });
  }
  return { verts, indices, coreCount, sectors };
}

export const OCEAN_SURFACE_WGSL = /* wgsl */`
${LIT_WATER_WGSL}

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
@group(0) @binding(15) var rockField: texture_2d_array<f32>;

// Group 1: Dynamic per-resize frame textures (3 sampled textures)
@group(1) @binding(0) var sceneColorTex: texture_2d<f32>;
@group(1) @binding(1) var sceneDepthTex: texture_depth_2d;
@group(1) @binding(2) var reflTex: texture_2d<f32>;

${SHORE_FUNCS_WGSL}
${coastalSampleWGSL(14)}
${WATER_FUNCS_WGSL}
${SHADOW_SAMPLING_WGSL}

// Specialize the three existing raster states. The crossing pipeline
// alone needs both the underside and above-water shading paths.
override FACE_MODE: i32 = 0;
override SKIP_DEBUG: bool = false;
struct OceanVsOut {
  @builtin(position) clip: vec4f,
  @location(0) worldPos: vec3f,
  @location(1) vXZ: vec2f,
  @location(2) coast: vec4f, // breaker limit, swell phase, wave group and wind slick
  @location(3) wake: vec4f,
  @location(4) contact: vec4f,
  @location(5) flow: vec4f, // xz flow correction, shed foam, horizontal orbit scale
};

@vertex
fn vs_ocean(@location(0) localXZ: vec2f) -> OceanVsOut {
  let r = length(localXZ);
  let scale = select(u_w.waveDampGrid.z, 1.0, r > ${(OUTER * 2).toFixed(1)});
  let camPos = u_w.camPosTime.xyz;
  let xz = camPos.xz + localXZ * scale;
  let cell = max(r, ${INNER.toFixed(1)}) * u_w.waveDampGrid.w * scale;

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
    return OceanVsOut(u_w.viewProj * vec4f(xz.x, 0.0, xz.y, 1.0), vec3f(xz.x, 0.0, xz.y), xz, vec4f(6.0, 0.0, 0.5, 0.5), vec4f(0.0), vec4f(0.0), vec4f(0.0));
  }

  let sh = shoreSample(xz);
  let surf = surfSample(xz);
  var noisePhase = 0.0;
  var group = 0.5;
  // Keep the low-frequency fields valid on both sides of the active surf
  // band. Interpolate the phase itself, never an angle wrapped at 2π.
  if (sh.y < 230.0 && sh.x < 12.0 && u_w.shoreWave.x > 0.0) {
    noisePhase = shoreNoisePhase(xz);
    group = shoreGroup(xz);
  }

  let lod = log2(max(vec3f(cell * N_TEX) / u_w.cascadeLengths.xyz, vec3f(1e-4))) + 1.0;
  let water = waterDisplacementWithShore(xz, sh, surf, noisePhase, group, lod);
  let d = water.disp;

  var wp = vec3f(xz.x + d.x, d.y, xz.y + d.z);
  let wake = wakeCoords(wp.xz);
  wp.y += wakeWave(wake, cell).x;
  if (wp.y < 0.0 && sh.x > -12.0) {
    let dc = distance(wp.xz, camPos.xz);
    wp.y = max(wp.y, min(shoreSample(wp.xz).x + 0.04 + 2e-7 * dc * dc, 0.0));
  }
  let slick = vnoise(xz * vec2f(0.054, 0.137) + u_w.camPosTime.w * vec2f(-0.041, 0.013));
  return OceanVsOut(u_w.viewProj * vec4f(wp, 1.0), wp, xz, vec4f(surf, water.phase, group, slick), wake, water.contact, vec4f(water.flow, water.rockWash, water.orbitScale));
}

// Both temporal glitter samples invert the same cumulative distribution.
// Preserve each sample's cutoff while advancing its probabilities once.
fn poissonPair(lam: f32, u: vec2f, initial: f32) -> vec2f {
  if (lam > 6.0) { return max(vec2f(0.0), lam + sqrt(lam) * log(u / (1.0 - u)) / 1.702); }
  var p = initial;
  var F = p;
  var n = vec2f(0.0);
  for (var k = 0; k < 14; k++) {
    let pending = u > vec2f(F);
    if (!any(pending)) { break; }
    n += select(vec2f(0.0), vec2f(1.0), pending);
    p *= lam / f32(k + 1);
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

  let slick = smoothstep(0.3, 0.7, i.coast.w);
  let sl2 = mix(0.72, 1.13, slick);
  let sl3 = mix(0.53, 1.38, slick);
  s2 = vec4f(s2.xy * sl2, s2.zw * (sl2 * sl2));
  s3 = vec4f(s3.xy * sl3, s3.zw * (sl3 * sl3));

  let shore = shoreWavesFrag(i.vXZ, sh, i.coast.xyz, max(fwXZ.x, fwXZ.y), i.flow.w);
  let imp = impactWaves(i.worldPos.xz, 2.0 / max(max(fwXZ.x, fwXZ.y), 1e-3));
  let wake = wakeWave(i.wake, max(fwXZ.x, fwXZ.y));
  let localSlope = shore.slope + i.flow.xy * dot(shore.slope, shore.dir);
  var slope = s0.xy + s1.xy + s2.xy + s3.xy + localSlope + imp.yz + wake.yz;
  slope = slope * (1.0 - 0.73 * i.contact.w) + i.contact.xy;
  let jac = mix(1.0, t0, damp.x) + mix(1.0, t1, damp.y) + mix(1.0, t2, damp.z) - 2.0;
  var crestLace = 0.0;
  // Centimetre ripples survive where shallow depth damps the gravity
  // spectrum. Advect them gently across the thinning film and filter by
  // its screen footprint so the reflection breaks up without shimmer.
  let footprint = max(fwXZ.x, fwXZ.y);
  if (footprint < 0.071) {
    let windUV = i.vXZ * vec2f(0.76, 0.45) + vec2f(-0.142, 0.068) * tTime;
    let wind = textureSampleGrad(foamTex, linRepSmp, windUV, dxXZ * vec2f(0.76, 0.45), dyXZ * vec2f(0.76, 0.45));
    let resolve = (1.0 - smoothstep(0.012, 0.071, footprint)) * (1.0 - 0.77 * i.contact.w);
    // In exposed water the wind breaks the long reflection into facets.
    // Keep the sheltered film intact. The wind map's other two channels
    // resolve small whitecaps on compressed, rising parts of the swell.
    let fetch = damp.x * smoothstep(2.5, 10.0, u_w.shoreParams.y);
    let capillary = mix(0.076, 0.153, slick) * (1.0 - 0.52 * smoothstep(0.0, 0.88, depthBelow) + 1.42 * fetch);
    slope += (wind.ba - 0.5) * (resolve * capillary);
    if (fetch > 0.0 && jac < u_w.foamParams.x + 0.52) {
      let crush = clamp((u_w.foamParams.x + 0.52 - jac) * u_w.foamParams.y, 0.0, 1.0);
      let rim = smoothstep(0.08, 0.48, i.worldPos.y) * crush;
      let flecks = smoothstep(0.60, 0.86, 0.78 * wind.r + 0.22 * wind.g + 0.33 * rim);
      crestLace = fetch * resolve * rim * flecks;
    }
  }
  // Short cross-ripples tear the long, smooth shoulder of the wake into
  // smaller glints. Filter by the pixel footprint before shading the slopes.
  if (wake.w > 0.005) {
    let tangent = i.wake.zw / max(length(i.wake.zw), 0.001);
    let side = vec2f(tangent.y, -tangent.x);
    let ripple = (1.0 - smoothstep(0.022, 0.095, max(fwXZ.x, fwXZ.y))) * wake.w;
    let p = i.worldPos.xz;
    let a = dot(p, vec2f(32.0, 19.0)) - 17.2 * tTime;
    let b = dot(p, vec2f(-23.0, 41.0)) + 20.8 * tTime;
    slope += ripple * (side * (0.084 * sin(a) + 0.046 * cos(b)) + tangent * (0.068 * sin(b - a)));
  }
  let variance = max(s0.zw - s0.xy * s0.xy, vec2f(0.0)) + max(s1.zw - s1.xy * s1.xy, vec2f(0.0))
               + max(s2.zw - s2.xy * s2.xy, vec2f(0.0)) + max(s3.zw - s3.xy * s3.xy, vec2f(0.0));
  let Nrm = normalize(vec3f(-slope.x, 1.0, -slope.y));
  let dndx = dpdx(Nrm);
  let dndy = dpdy(Nrm);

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

  let NoV = clamp(dot(Nrm, V), 1e-4, 1.0);
  let NoL = dot(Nrm, sunDir);

  let history = coastalSample(i.worldPos.xz);
  let exposure = min(1.0 + min(history.w, 0.0), 1.0 - 0.88 * i.contact.w);
  let wash = i.contact.z;
  let shoreFoam = clamp(max(max(shore.foam * exposure, history.x), wash), 0.0, 1.0);
  let residual = max(shore.residual * exposure, history.y);
  var foam = clamp((u_w.foamParams.x - jac) * u_w.foamParams.y, 0.0, 1.0);
  var bubbles = 0.0;
  if (wake.w > 0.005) {
    // Advect the fine billows outward from the track. The larger breakup
    // follows the FFT displacement rather than sliding with the craft.
    let side = vec2f(i.wake.w, -i.wake.z) * clamp(i.wake.x, -1.0, 1.0);
    let flow = i.worldPos.xz - side * min(max(i.wake.y, 0.0), 18.0) * 0.058;
    let churn = textureSampleGrad(foamTex, linRepSmp, flow * 0.23 + tTime * 0.043, dxW * 0.23, dyW * 0.23);
    let eddy = vnoise(i.vXZ * 1.25 + tTime * 0.21);
    // The bubble cloud persists under the surface. The skin of white
    // foam tears into intermittent lines as the diverging crests age.
    let decay = 1.0 - 0.36 * smoothstep(1.2, 18.0, i.wake.y);
    let torn = smoothstep(0.23, 0.72, 0.54 * eddy + 0.46 * churn.r);
    bubbles = clamp(wake.w * (0.34 + 0.55 * eddy + 0.34 * churn.g), 0.0, 1.0);
    foam = max(foam, clamp(bubbles * decay * (0.49 + 0.73 * torn + 0.16 * churn.g), 0.0, 1.0));
  }

  // --- Seen from below: Snell's window + Total Internal Reflection ---
  if (FACE_MODE == 1 || (FACE_MODE == 0 && !ff)) {
    let Nu = -Nrm;
    let cosI = dot(V, Nu);
    let Rd = reflect(-V, Nu);
    let ambientU = skyLod(vec3f(0.0, 1.0, 0.0), skyMaxLod);
    var deep = scatterCol * (ambientU + sunColor * max(sunDir.y, 0.0)) * mix(0.55, 1.35, Rd.y * 0.5 + 0.5);
    // Outside Snell's window the underside is a mirror. Intersect the
    // reflected ray with the local bed and reuse the opaque scene where
    // screen depth agrees. Fade to in-scattering across disocclusions.
    let path = max(0.0, depthBelow + i.worldPos.y) / max(.025, -Rd.y);
    if (Rd.y < -.025 && path < 24.0) {
      let hit = u_w.viewProj * vec4f(i.worldPos + Rd * path, 1.0);
      let coords = .5 + vec2f(.5,-.5) * hit.xy / max(hit.w,.01);
      let bound = max(abs(coords.x - .5), abs(coords.y - .5));
      if (bound < .5 && hit.w > .01) {
        let depth = linearDepthRZ(sampleSceneDepthRZ(coords,resI),nearP,farP);
        let trust = (1.0 - smoothstep(.42,.5,bound)) * (1.0 - smoothstep(12.0,24.0,path))
          * (1.0 - smoothstep(.22,1.55 + .14 * path,abs(depth - hit.w)));
        if (trust > 0.0) {
          let floorLight = textureSampleLevel(sceneColorTex, linClampSmp, coords, 0.0).rgb;
          deep = mix(deep, floorLight, exp(-absorption * path) * (.77 * trust));
        }
      }
    }
    var colU = deep;
    let COS_CRIT = 0.6614;
    let edge = max(alpha * 1.5, 0.02);
    let win = smoothstep(COS_CRIT - edge, COS_CRIT + edge, cosI);
    // In total internal reflection only aerated sunlit patches need
    // the two shadow maps. Both lookups use explicit level zero.
    let cover = max(foam, shoreFoam);
    var shade = 0.0;
    if (win > 0.0 || (cover > 0.0 && NoL > 0.0)) {
      shade = sampleCombinedShadow(i.worldPos);
    }
    if (win > 0.0) {
      var Tdir = refract(-V, Nu, 1.33);
      if (dot(Tdir, Tdir) < 1e-6) { Tdir = normalize(-V - Nu * dot(-V, Nu)); }
      let cosT = clamp(dot(Tdir, Nrm), 0.0, 1.0);
      let Fu = 0.02 + 0.98 * pow(1.0 - cosT, 5.0);
      let wuv = clamp(uv + nS * 0.04, vec2f(0.001), vec2f(0.999));
      let aboveD = sampleSceneDepthRZ(wuv, resI);
      var above: vec3f;
      if (aboveD <= 1e-6) {
        above = skyLod(Tdir, clamp(log2(max(alpha * 900.0, 1.0)), 0.0, skyMaxLod));
      } else {
        above = textureSampleLevel(sceneColorTex, linClampSmp, wuv, 0.0).rgb;
      }
      let aT = max(alpha * 1.4, 0.03);
      let mu = max(dot(Tdir, sunDir), 0.0);
      let dT = mu * mu * (aT * aT - 1.0) + 1.0;
      let sunLobe = aT * aT / (PI * dT * dT) * 0.25;
      colU = mix(deep, mix(above + sunColor * sunLobe * shade, deep, Fu), win);
    }
    let air = foamTint * (ambientU * .13 + sunColor * shade * max(NoL, 0.0) * .085);
    colU = mix(colU, air, cover * .68);
    // Encode underside tag (< 0) AND finite f16-safe distance to water surface in rgba16float alpha!
    return vec4f(colU, -clamp(dist, 0.01, 50000.0));
  }

  // --- Refraction + Beer-Lambert absorption (skip 2nd depth + sceneColor taps on deep open ocean where T == 0!) ---
  let shadow = sampleCombinedShadow(i.worldPos);
  let waterDepth = linearDepthRZ(i.clip.z, nearP, farP);
  let rawSceneD = sampleSceneDepthRZ(uv, resI);
  let viewCos = max(dot(-V, u_w.camFwdSide.xyz), 0.05);
  // Above the lens a crest still has optical depth. Preserve the contact
  // fade at geometry intersections without dissolving that crest into sky.
  let viewSlope = max(V.y, 0.02);
  let eta = 0.75;
  let cosT = sqrt(1.0 - eta * eta * (1.0 - NoV * NoV));
  var thick = farP;
  var opticalPath = farP;
  var refracted = vec3f(0.0);
  var T = vec3f(0.0);
  if (rawSceneD > 1e-6 || sh.y <= 220.0) {
    let sceneDepth = select(farP, linearDepthRZ(rawSceneD, nearP, farP), rawSceneD > 1e-6);
    thick = max(sceneDepth - waterDepth, 0.0) / viewCos;
    opticalPath = thick;
    // Keep the camera-ray distance for contact effects. Light through
    // the crest follows a different, generally shorter, path to the bed.
    // Project -eta*V - bend*N. The -V term alters depth but cancels from
    // the screen offset. Even flat water bends a grazing ray downwards.
    let bed = max(0.0, depthBelow + i.worldPos.y);
    var ruv = uv;
    var keep = 0.0;
    if (bed > 0.0 && bed < 32.0 && thick > 0.0 && rawSceneD > 1e-6 && u_w.opticsParams.y > 0.0) {
      let amount = u_w.opticsParams.y * (1.0 / 0.06);
      let ratio = mix(1.0, eta, min(1.0, amount));
      let bend = (cosT - eta * NoV) * amount;
      let down = ratio * V.y + bend * Nrm.y;
      let nv = dv + u_w.viewMat[1].xyz * Nrm.y;
      let forward = max(0.05, ratio * viewCos + bend * nv.z);
      let path = min(thick, bed / max(0.12, down));
      let expected = waterDepth + forward * path;
      // Beer absorption depends on the bed and the direction through the
      // water. A foreground rock obscuring the projected *colour* must not
      // switch the optical path back to a much longer grazing camera ray.
      let reach = (1.0 - smoothstep(20.0, 32.0, bed)) * smoothstep(0.12, 0.32, down);
      let gap = abs(thick * viewSlope - bed);
      let floorTrust = 1.0 - smoothstep(0.28 + 0.4 * bed, 0.83 + 1.2 * bed, gap);
      // At a grazing angle the refracted bed is often hidden behind land
      // in the colour buffer. Ease out the vertical parallax before it
      // duplicates dry silhouettes. The fallback sees much farther along
      // the bottom, so retain the corresponding extinction. The blend is
      // continuous and independent of the quantized depth at the new UV.
      let incidence = smoothstep(0.24, 0.73, viewSlope);
      let bentWeight = min(1.0, amount) * reach * floorTrust;
      opticalPath = mix(thick, path, bentWeight * mix(0.26, 1.0, incidence));
      let proj = vec2f(-u_w.projMat[0].x, u_w.projMat[1].y);
      let tilt = nv.xy - vp.xy / min(vp.z, -1e-4) * nv.z;
      let shift = proj * mix(nSgl, tilt, incidence) * (0.5 * bend * path / expected);
      let radius = 0.0017 + 0.11 * incidence * incidence;
      let limit = radius * inverseSqrt(radius * radius + dot(shift, shift));
      ruv += shift * limit;
      let hit = linearDepthRZ(sampleSceneDepthRZ(ruv, resI), nearP, farP);
      let edge = max(abs(ruv.x - 0.5), abs(ruv.y - 0.5));
      let projected = incidence * limit;
      let reference = mix(sceneDepth, expected, projected);
      let spread = mix(thick, path, projected);
      let error = abs(hit - reference);
      keep = (1.0 - smoothstep(0.08 + 0.16 * spread, 0.28 + 0.54 * spread, error))
           * smoothstep(0.015, 0.12, hit - waterDepth)
           * (1.0 - smoothstep(0.465, 0.5, edge)) * reach;
      if (keep > 0.0) {
        refracted = textureSampleLevel(sceneColorTex, linClampSmp, ruv, 0.0).rgb;
      }
    }
    T = exp(-absorption * opticalPath);
    if (keep < 1.0 && (max(T.x, max(T.y, T.z)) > 1e-4 || thick * viewSlope < 0.14 + dist * 5e-4)) {
      refracted = mix(textureSampleLevel(sceneColorTex, linClampSmp, uv, 0.0).rgb, refracted, keep);
    }
  }

  // Shoreline & obstacle contact foam (gate 2x vnoise strictly when contact > 0 -> skips 8 hashes/px on 95% of Lagoon!)
  let vth = thick * viewSlope;
  var leadingEdge = 0.0;
  // A rising ray can traverse metres of breaking water in front of
  // a piling. Separate the immersed column from the short foam collar.
  // Vertical thickness alone collapses towards zero on these rays.
  var column = vth;
  var immersion = 0.0;
  var collar = 0.0;
  if ((thick < 1.4 || (viewSlope < 0.25 && vth < 0.8)) && dist < 95.0 && rawSceneD > 1e-6) {
    let solid = smoothstep(0.38, 1.25, depthBelow + i.worldPos.y - vth) *
      (1.0 - smoothstep(60.0, 95.0, dist));
    immersion = solid * (1.0 - smoothstep(0.65, 1.4, thick));
    // Both depth proxies meet when the turbidity ramp saturates.
    column = mix(vth, min(thick, 0.8), solid * (1.0 - smoothstep(0.16, 0.25, viewSlope)));
    if (immersion > 0.0 && thick < 0.23) {
      let skin = textureSampleGrad(foamTex, linRepSmp, i.worldPos.xz * 0.66 - tTime * 0.041,
                                   dxW * 0.66, dyW * 0.66);
      let band = smoothstep(0.0, 0.027, thick) * (1.0 - smoothstep(0.045, 0.23, thick));
      collar = immersion * band * smoothstep(0.41, 0.73, skin.r * 0.69 + skin.g * 0.31);
    }
  }
  if (depthBelow < 6.0) {
    let obst = smoothstep(0.5, 1.5, depthBelow + i.worldPos.y - vth);
    let act = clamp(residual * 1.5 + shoreFoam + 0.6 * obst, 0.0, 1.0);
    var contact = smoothstep(mix(u_w.foamParams.z, 1.0, obst), 0.0, vth) * smoothstep(6.0, 2.0, depthBelow) * mix(0.0, 0.5, act);
    contact *= smoothstep(0.03, 0.2, vth) * (1.0 - smoothstep(300.0, 600.0, dist));
    if (contact > 0.0) {
      // A position-dependent direction times absolute time stretches the
      // contact noise across the entire cove as the session gets older.
      contact *= smoothstep(0.3, 0.6, vnoise(i.vXZ * 0.7 - u_w.shoreParams.zw * tTime * 0.4) * 0.65 + vnoise(i.vXZ * 2.3) * 0.35);
      foam = max(foam, contact);
    }
    // The front gathers bubbles, then leaves a thinner trail behind.
    // Fade against the sand only once, after the individual cells resolve.
    if (vth > 0.0 && vth < 0.122 && depthBelow < 0.55 && dist < 64.0 && u_w.shoreWave.x > 0.0) {
      let sheet = (1.0 - smoothstep(0.08, 0.55, depthBelow)) * (1.0 - smoothstep(34.0, 64.0, dist));
      let edge = 1.0 - smoothstep(0.014, 0.122, vth);
      let wetSand = smoothstep(0.01, 0.19, u_w.shoreWave.x) * (1.0 - smoothstep(0.06, 0.38, depthBelow));
      leadingEdge = sheet * edge * max(wetSand, smoothstep(0.025, 0.47, act + 0.18 * history.z));
    }
  }

  // --- Lighting & Atlas SSS ---
  let ambient = skyLod(vec3f(0.0, 1.0, 0.0), skyMaxLod);
  let sun = sunColor * shadow;
  // Resolve a sunlit turquoise shelf and the much darker blue offshore
  // volume independently. Preserve the artist's absorption and colour controls.
  let shelf = 1.0 - smoothstep(1.3, 15.0, depthBelow);
  let scatterLight = ambient + sunColor * (0.18 + 0.82 * shadow) * max(sunDir.y, 0.0);
  let waterTint = mix(vec3f(0.76, 0.63, 0.86), vec3f(1.10, 1.24, 1.0), shelf);
  var inscatter = scatterCol * scatterLight * waterTint;
  inscatter *= 1.0 + 1.5 * exp(-0.3 * max(depthBelow, 0.0));
  let h = max(i.worldPos.y, 0.0);
  let k1 = u_w.sssParams.x * h * pow(clamp(dot(sunDir, -V), 0.0, 1.0), 4.0) * pow(0.5 - 0.5 * NoL, 3.0);
  let k2 = u_w.sssParams.y * pow(NoV, 2.0);
  var sss = (k1 + k2) * scatterCol * sun + u_w.sssParams.z * max(NoL, 0.0) * scatterCol * sun;
  sss += shore.lip * sun * exp(-absorption * 2.0) * 0.06 * (0.3 + 2.5 * pow(clamp(dot(sunDir, -V), 0.0, 1.0), 3.0));
  // Sunlight through the thin back of a curling lip is anisotropic.
  // Compression limits the lobe to the narrow translucent crest.
  let compression = max(shore.lip, (1.0 - smoothstep(0.08, 0.72, jac)) * smoothstep(0.01, 0.32, h));
  if (compression > 0.0) {
    let wrap = pow(clamp(0.42 + 0.58 * dot(sunDir, -V), 0.0, 1.0), 3.0);
    sss += sun * scatterCol * compression * (0.42 + 2.25 * wrap) * vec3f(0.65, 1.3, 1.12);
  }
  var body = refracted * T + (inscatter + sss) * (1.0 - T);

  var turb = clamp(residual * 0.8 + shoreFoam * 0.6, 0.0, 1.0) * smoothstep(5.0, 1.0, depthBelow) * smoothstep(0.1, 0.8, column);
  if (turb > 0.0) {
    // Advect along the incident swell. Multiplying a spatially varying
    // refracted direction by elapsed time stretches the field every lap.
    turb *= 0.6 + 0.4 * vnoise(i.vXZ * 0.08 - u_w.shoreParams.zw * tTime * 0.3);
    let ext = 0.7 * turb;
    let Tt = T * exp(-ext * opticalPath);
    let wm = min(ext / (ext + dot(absorption, vec3f(0.333))), 0.4);
    body = refracted * Tt + mix(inscatter + sss, inscatter * vec3f(1.2, 1.1, 0.75), wm) * (1.0 - Tt);
  }

  // Light returned from submerged bubbles persists after the lace dissolves.
  if (bubbles > 0.0) {
    let aerated = vec3f(0.17, 0.42, 0.43) * (ambient + sun * max(sunDir.y, 0.0));
    body = mix(body, aerated, 0.73 * bubbles * smoothstep(0.0, 0.28, vth));
  }

  // Average reflections for both polarizations using the same transmitted
  // angle as the bed ray. Keep the rough-surface grazing attenuation.
  let F0 = 0.02;
  let F90 = max(1.0 - 0.7 * sqrt(alpha), F0);
  let rs = (eta * NoV - cosT) / (eta * NoV + cosT);
  let rp = (NoV - eta * cosT) / (NoV + eta * cosT);
  let F = F0 + (F90 - F0) * (0.5 * (rs * rs + rp * rp) - F0) / (1.0 - F0);

  // Planar reflection (linear HDR premultiplied) over Hillaire sky cubemap (skipped when reflection pass is culled!)
  let R = reflect(-V, Nrm);
  // A ray pointing back into a wave sees adjacent water, not a second
  // mirrored sky. Round the transition over the unresolved slope cone.
  let skyView = smoothstep(-0.18 - alpha, 0.04 + alpha, R.y);
  let lod = clamp(log2(max(alpha * 650.0, 1.0)), 0.0, skyMaxLod);
  var planar = vec4f(0.0);
  if (u_w.underFlags.w > 0.5) {
    let pc = u_w.reflMatrix * vec4f(i.worldPos.x, 0.0, i.worldPos.z, 1.0);
    let puv = pc.xy / max(abs(pc.w), 1e-5) + nS * u_w.opticsParams.z / max(1.0, waterDepth * 0.01);
    let edge = max(abs(puv.x - 0.5), abs(puv.y - 0.5));
    let inFrame = 1.0 - smoothstep(0.465, 0.5, edge);
    // Keep branches legible in sheltered water and broaden their image
    // as the unresolved slope variance grows in more exposed patches.
    // The mirror clips at mean sea level. A thin swash above that plane
    // otherwise reflects its own bed as a sharp dark stripe on the sand.
    let shelfFade = smoothstep(-0.26, 0.22, depthBelow);
    planar = textureSampleLevel(reflTex, linClampSmp, puv, clamp(log2(max(alpha * 93.0, 1.0)), 0.0, 6.0))
           * (inFrame * shelfFade * planarFade(u_w.camPosTime.y));
  }
  var refl = planar.rgb;
  if (planar.a != 1.0) {
    refl = skyLod(R, lod) * (1.0 - planar.a) + planar.rgb;
  }
  refl = mix(body, refl, skyView);

  // GGX sun specular + Poisson micro-facet glitter
  let aS = max(alpha, 0.015);
  let H = normalize(sunDir + V);
  let NoH = clamp(dot(Nrm, H), 0.0, 1.0);
  let nl = max(NoL, 0.0);
  let D = dGgx(NoH, aS);
  let vis = vGgx(NoV, nl, aS);
  let Fs = fSch(dot(V, H), vec3f(F0)).x;
  var spec = sun * (PI * D * vis * Fs * nl);

  if (glint > 0.0 && dist > 4.0 && vth > 0.05 && dot(spec, vec3f(1.0)) > 0.02) {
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
      let initial = exp(-lam);
      if (initial >= 0.9999) { continue; }
      let tt = tTime * 3.0 + hash12(cell + l * 17.17) * 64.0;
      let it = floor(tt);
      let draws = vec2f(hash12(cell * 1.31 + it * 3.7), hash12(cell * 1.31 + (it + 1.0) * 3.7));
      let n = poissonPair(lam, clamp(draws, vec2f(1e-4), vec2f(0.9999)), initial);
      m += select(lf - l0, 1.0 - (lf - l0), j == 0) * min(mix(n.x, n.y, smoothstep(0.0, 1.0, tt - it)) / max(lam, 1e-4), 30.0);
    }
    spec *= mix(1.0, m, glint * smoothstep(4.0, 30.0, dist) * smoothstep(0.05, 0.3, vth));
  }

  // Aeration interrupts the mirror at the hull and in the spent breaker.
  let air = max(bubbles, max(shoreFoam, history.y));
  let specKeep = 1.0 - 0.76 * smoothstep(0.18, 0.94, air);
  let interfaceDepth = max(column, mix(vth, thick, immersion));
  let reflected = F * mix(0.45, 1.0, max(immersion, smoothstep(0.08, 0.8, vth)));
  var col = mix(body, refl, reflected * specKeep) + spec * specKeep;
  col = mix(refracted, col, smoothstep(0.0, mix(0.12, 0.025, max(wash, immersion)) + dist * 5e-4, interfaceDepth));

  // --- Foam erosion & billow shading (gated textureSampleGrad skips ALL 7 taps on 90-99% of ocean pixels!) ---
  var cover = 0.0;
  var pat = 0.0;
  var fh = 0.5;
  var dens = 0.0;
  var fg = vec2f(0.0);
  var runTravel = vec2f(0.0);
  if (foam > 0.0) {
    let foamSampleA = textureSampleGrad(foamTex, linRepSmp, i.vXZ * 0.11, dxXZ * 0.11, dyXZ * 0.11);
    let foamSampleB = textureSampleGrad(foamTex, linRepSmp, i.vXZ * 0.031 + 0.37, dxXZ * 0.031, dyXZ * 0.031).r;
    pat = foamSampleA.r * 0.65 + foamSampleB * 0.35;
    cover = smoothstep(1.05 - foam, 1.3 - foam, pat) * sqrt(foam);
    fh = foamSampleA.g;
    fg = (foamSampleA.ba - 0.5) * 64.0 * 0.11;
    dens = foam;
  }
  let shallow = smoothstep(-0.54, 0.025, sh.x);
  let stream = (shore.dir + i.flow.xy) * (1.0 - 0.8 * i.contact.w);
  if (shallow > 0.0 && shore.wave0.z > 0.0) {
    // Follow the horizontal excursion of the sheet, whose front reaches
    // its apex at 30% of a cycle. Multiplying the instantaneous velocity
    // by the age of the foam used to fling it forward as the tide turned.
    let runPhase = fract((shore.wave0.z * tTime + i.coast.y) / TWO_PI);
    let excursion = min(1.3, 2.6 * u_w.shoreWave.x) * (swashLevel(runPhase) - 0.5);
    runTravel = stream * (shallow * excursion);
  }
  if (shoreFoam > 0.0 || leadingEdge > 0.0) {
    // The foam follows the water parcels, slower than the crest. Centre
    // both traces on zero age and hide the wrap with a smooth crossfade.
    let FLOW_T = 1.84;
    let transport = min(1.77, 0.49 * shore.wave0.z / max(shore.wave0.y, 1e-3));
    let drift = stream * (FLOW_T * mix(transport, 0.06, shallow));
    let f0 = fract(tTime / FLOW_T);
    let f1 = fract(f0 + 0.5);
    let wb = smoothstep(0.0, 1.0, abs(2.0 * f0 - 1.0));
    let trace = i.vXZ - runTravel;
    let b0 = textureSampleGrad(foamTex, linRepSmp, (trace - drift * (f0 - 0.5)) * 0.15, dxXZ * 0.15, dyXZ * 0.15);
    let b1 = textureSampleGrad(foamTex, linRepSmp, (trace - drift * (f1 - 0.5)) * 0.15 + 0.43, dxXZ * 0.15, dyXZ * 0.15);
    let bMacro = textureSampleGrad(foamTex, linRepSmp, trace * 0.037 + 0.5, dxXZ * 0.037, dyXZ * 0.037).r;
    let sh_ = mix(b0.g, b1.g, wb);
    let sPattern = mix(b0.r, b1.r, wb) * 0.64 + sh_ * 0.36 + (bMacro - 0.5) * 0.64;
    var sCover = smoothstep(0.97 - shoreFoam, 1.34 - shoreFoam, sPattern) * sqrt(shoreFoam);
    sCover = max(sCover, 0.3 * smoothstep(0.45, 0.9, shoreFoam) * smoothstep(0.35, 0.7, sPattern) * smoothstep(0.1, 0.5, vth));
    sCover *= mix(0.55, 1.0, max(wash, smoothstep(0.05, 0.4, vth)));
    // Break up the saturated curtain along the spill. Preserve opaque
    // islands in its boiling centre and openings around the edge. Fade
    // the erosion out once the eddies fall below the pixel footprint.
    let laceScale = 1.0 - smoothstep(0.045, 0.23, footprint);
    let laceEdge = mix(b0.r, b1.r, wb) + 0.22 * (sh_ - 0.5);
    let gaps = 1.0 - smoothstep(0.23, 0.48, laceEdge);
    sCover *= 1.0 - 0.80 * gaps * laceScale;
    let rim = leadingEdge * smoothstep(0.31, 0.62, 0.71 * sPattern + 0.29 * sh_ + 0.225 * leadingEdge)
            * (1.0 - 0.67 * gaps * laceScale);
    sCover = max(sCover, rim);
    let rockWash = i.flow.z;
    if (rockWash > 0.0 && dist < 115.0) {
      // Reuse the advected billows on both waterline tiles. Keep the
      // mesh-derived contact separate from the beach swash in wash.
      let local = smoothstep(0.0, 0.18, rockWash) * (1.0 - smoothstep(80.0, 115.0, dist));
      let lace = 0.73 * sPattern + 0.27 * sh_;
      let washCover = smoothstep(0.06, 0.66, rockWash) * smoothstep(0.28, 0.64, lace + 0.14 * rockWash);
      let pores = smoothstep(0.17, 0.48, lace);
      sCover = mix(sCover, max(sCover * (0.49 + 0.51 * pores), washCover), local);
    }
    if (sCover >= cover) {
      pat = sPattern; fh = sh_; dens = max(shoreFoam, rim);
      fg = mix(b0.ba, b1.ba, wb) * (64.0 * 0.15) - 32.0 * 0.15;
    }
    cover = max(cover, sCover);
  }
  // strand cannot exceed residual and patches cannot exceed 0.78 * history.y.
  // Keep ties because they replace the shading normal and density.
  if (residual > 0.0 && residual >= cover) {
    let fpRes = fract(tTime / 8.0);
    let drift = stream * 2.8;
    let r0 = textureSampleGrad(foamTex, linRepSmp, (i.worldPos.xz - drift * (fpRes - 0.5)) * 0.06, dxW * 0.06, dyW * 0.06).r;
    let r1 = textureSampleGrad(foamTex, linRepSmp, (i.worldPos.xz - drift * (fract(fpRes + 0.5) - 0.5)) * 0.06 + 0.5, dxW * 0.06, dyW * 0.06).r;
    let rp = mix(r0, r1, smoothstep(0.0, 1.0, abs(2.0 * fpRes - 1.0)));
    let strand = smoothstep(1.2 - residual, 1.35 - residual, rp) * residual;
    // Old bubbles are translucent and sparse. The fast whitecap threshold
    // would erase these patches long before the simulated field decays.
    let patches = 0.78 * history.y * smoothstep(0.52, 0.72, rp + 0.25 * history.y);
    let rCover = max(strand, patches);
    if (rCover >= cover) { pat = rp; fh = 0.5; fg = vec2f(0.0); dens = residual * 0.5; }
    cover = max(cover, rCover);
  }
  // Resolve centimetre-scale cells inside the larger animated billows.
  // Rotate the sample footprint to avoid repeating the base lace. One
  // additional filtered fetch only in close, aerated water.
  if (max(cover, air) > 0.025 && (cover > 0.0 || air > 0.14) && dist < 46.0 && footprint < 0.044) {
    let rot = mat2x2f(vec2f(0.8, -0.6), vec2f(0.6, 0.8));
    let fineUV = rot * ((i.vXZ - runTravel) * 0.83 + 0.10 * slope + vec2f(0.029, -0.055) * tTime);
    let micro = textureSampleGrad(foamTex, linRepSmp, fineUV, rot * dxXZ * 0.83, rot * dyXZ * 0.83);
    let resolveCells = (1.0 - smoothstep(0.009, 0.044, max(fwXZ.x, fwXZ.y))) *
                       (1.0 - smoothstep(24.0, 46.0, dist));
    let edge = 4.0 * cover * (1.0 - cover);
    let porous = clamp(cover + edge * (micro.r - 0.45) * 0.88, 0.0, 1.0);
    let froth = smoothstep(0.14, 0.82, air) * smoothstep(0.40, 0.72, micro.r + 0.25 * air);
    cover = mix(cover, max(porous, 0.69 * froth), resolveCells);
    // Even the densest sheet drains into small clear holes. Apply these
    // after the billow minimum so the saturated edge can still break up.
    let holes = 1.0 - smoothstep(0.33, 0.59, micro.r + 0.24 * (pat - 0.5));
    // Clear pockets open through a churned wake as well as a draining
    // beach. The bubble cloud below them still scatters light.
    let drainage = max(max(leadingEdge, i.flow.z), 0.69 * bubbles);
    cover *= 1.0 - 0.83 * holes * drainage * resolveCells;
    fg += (micro.ba - 0.5) * (4.2 * resolveCells * cover);
    fh = mix(fh, micro.g, 0.32 * resolveCells);
  }
  // Composite wind flecks here to avoid triggering the billow texture
  // lookups on otherwise clear offshore water.
  cover = max(cover, max(0.64 * collar, crestLace));
  if (cover > 0.0) {
    // Dense clusters reach the last few millimetres of water. Clear
    // channels open farther back along the same advected pattern.
    let toeDepth = mix(0.05, 0.022 - 0.018 * cover, leadingEdge);
    let fadeDepth = min(toeDepth, mix(0.05, 0.011, wash));
    cover *= smoothstep(0.0, fadeDepth + dist * 3e-4, interfaceDepth);
    let fN = normalize(Nrm - vec3f(fg.x, 0.0, fg.y) * (0.03 + 0.12 * dens));
    let fl = dot(fN, sunDir);
    let ao = mix(0.45, 1.0, smoothstep(0.15, 0.75, fh));
    let solid = smoothstep(0.2, 0.9, dens * (0.55 + 0.7 * fh));
    let foamAlbedo = mix(foamTint, vec3f(0.93, 0.92, 0.88), max(solid, smoothstep(0.3, 0.9, pat) * 0.6));
    var lit = sun * (0.15 + 0.85 * clamp(fl * 0.8 + 0.2, 0.0, 1.0)) * mix(ao, 1.0, 0.4) + ambient * 1.1 * ao;
    lit += sun * pow(clamp(dot(sunDir, -V), 0.0, 1.0), 4.0) * 0.4 * (1.0 - solid);
    var foamCol = u_w.foamParams.w * foamAlbedo * lit;
    // A shallow raft has little self-shadow and picks up light scattered
    // back through the film by the sunlit sand. Preserve the shadow term.
    let shallowFoam = leadingEdge * smoothstep(0.21, 0.82, cover);
    foamCol += u_w.foamParams.w * shallowFoam * vec3f(0.93,0.94,0.95) *
               (sun * max(sunDir.y, 0.0) * 0.61 + ambient * (1.06 - 0.63 * ao));
    foamCol += sun * pow(max(dot(fN, H), 0.0), 90.0) * 0.5 * smoothstep(0.55, 0.85, fh) * solid;
    col = mix(col, foamCol, cover * mix(0.8, 1.0, solid));
  }

  // Aerial perspective into horizon sky
  let fog = marineMist(dist, u_w.opticsParams.w);
  var haze = marineLight(-V, sunDir, sunColor, ambient);
  if (dist > 160.0) {
    haze = mix(haze, skyLod(-V, 3.0), smoothstep(160.0, 1800.0, dist));
  }
  col = mix(col, haze, fog);

  let dbg = select(i32(round(u_w.sssParams.w)), 0, SKIP_DEBUG);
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
      optics: [0.02, 0.06, 0.073, 0.00112],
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
        { binding: 14, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 15, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'float', viewDimension: '2d-array' } },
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
    const layout = device.createPipelineLayout({ bindGroupLayouts: [bgl0, this.bgl1] });
    const makeSurface = (cullMode, noWakeOrDebug = 0) => device.createRenderPipeline({
      layout,
      vertex: {
        module: mod,
        entryPoint: 'vs_ocean',
        constants: { SKIP_WAKE: noWakeOrDebug },
        buffers: [{ arrayStride: 8, attributes: [{ shaderLocation: 0, offset: 0, format: 'float32x2' }] }],
      },
      fragment: {
        module: mod,
        entryPoint: 'fs_ocean',
        constants: {
          FACE_MODE: cullMode === 'back' ? -1 : cullMode === 'front' ? 1 : 0,
          SKIP_WAKE: noWakeOrDebug, SKIP_DEBUG: noWakeOrDebug,
        },
        targets: [{ format: 'rgba16float' }],
      },
      primitive: { topology: 'triangle-list', cullMode },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'greater-equal' },
      multisample: { count: 1 },
    });

    // Remove hidden folds before executing the fragment shader. During
    // crossings both sides are visible and Snell's window needs the back.
    this.pipeline = makeSurface('back');
    this.underside = makeSurface('front');
    this.crossing = makeSurface('none');
    // Build all three variants at startup, never on a dive or a wake cut.
    this.noWake = false;
    this.noWakePipelines = {
      pipeline: makeSurface('back', 1),
      underside: makeSurface('front', 1),
      crossing: makeSurface('none', 1),
    };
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
        { binding: 14, resource: shore.history },
        { binding: 15, resource: shore.rockField },
      ],
    }));

    this._bg1 = null;
    this._bg1Key = [null, null, null];
  }

  getGridParams(camY) {
    const absY = Math.abs(camY);
    this.nearWater = absY < 1.8;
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
    const side = this.params.camSide;
    const p = this.noWake && this.params.debug === 0 ? this.noWakePipelines : this;
    renderPass.setPipeline(side < -0.5 ? p.pipeline : side > 0.5 ? p.underside : p.crossing);
    renderPass.setBindGroup(0, this.bg0[this.ocean.parity]);
    renderPass.setBindGroup(1, this._bg1);
    renderPass.setVertexBuffer(0, grid.vb);
    renderPass.setIndexBuffer(grid.ib, 'uint32');

    // A steep pitch needs every sector. Otherwise only sectors in view
    // extend to the horizon, even when the lens crosses a wave.
    if (!camFwd || Math.abs(camFwd[1]) > 0.72) {
      renderPass.drawIndexed(grid.count);
      return;
    }
    renderPass.drawIndexed(grid.coreCount, 1, 0);
    const yaw = Math.atan2(camFwd[2], camFwd[0]);
    const halfH = Math.atan(Math.tan(fovY * 0.5) * Math.max(aspect, 1)) + 0.45;
    const secs = grid.sectors;
    for (let i = 0; i < secs.length; i++) {
      const s = secs[i];
      let d = s.midAngle - yaw;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      const visible = Math.abs(d) <= halfH + s.halfSpan;
      const count = visible ? s.count : (this.nearWater || side === 0) ? s.guardCount : 0;
      if (count) renderPass.drawIndexed(count, 1, s.firstIndex);
    }
  }

  dispose() {
    for (const g of this.grids) { g.vb.destroy(); g.ib.destroy(); }
  }
}
