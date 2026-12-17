// Native WebGPU breaker spray, impact splash crowns, jet trails and rock splashes.
// Premultiplied RGB blending preserves the water-facing tag in alpha.
import { WATER_UNIFORMS_WGSL, SHORE_FUNCS_WGSL, SWASH_FUNCS_WGSL, WATER_FUNCS_WGSL } from './waterWgsl.js';
import { extractFrustumPlanesRZ, aabbInFrustum, distSqPointToAabbXZ } from '../engine/frustum.js';
import { SPRAY_HZ } from './JetWake.js';
import { coastalSampleWGSL } from './CoastalMemory.js';

const SPLASH_PER_IMPACT = 160;
const ROCK_SPLASH_PER_ROCK = 128;
const HERO_SPLASH_PARTICLES = 2048;
const ROCK_SECTOR_RADIUS = 32;
const BREAKER_GRID = 32;
const JET_PARTICLES = 3072;

const SPRAY_COMMON_WGSL = /* wgsl */`
${WATER_UNIFORMS_WGSL}

@group(0) @binding(0) var<uniform> u_w: WaterShared;
@group(0) @binding(1) var linRepSmp: sampler;
@group(0) @binding(2) var linClampSmp: sampler;
@group(0) @binding(3) var dispArray: texture_2d_array<f32>;
@group(0) @binding(4) var shoreTex: texture_2d<f32>;
@group(0) @binding(5) var travelTex: texture_2d<f32>;
@group(0) @binding(6) var surfTex: texture_2d<f32>;
@group(0) @binding(7) var skyCube: texture_cube<f32>;
@group(0) @binding(8) var rockField: texture_2d_array<f32>;
@group(0) @binding(9) var<storage, read> emitBuf: array<vec4f>;
@group(0) @binding(10) var<storage, read> rockBuf: array<vec4f>;

@group(1) @binding(0) var sceneDepthTex: texture_depth_2d;

${SHORE_FUNCS_WGSL}
${coastalSampleWGSL(11)}
${SWASH_FUNCS_WGSL}
${WATER_FUNCS_WGSL}

struct SprayOut {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) cov: f32,
  @location(2) alpha: f32,
  @location(3) light: vec3f,
  @location(4) seed: f32,
  @location(5) viewZ: f32,
};

fn deadSpray() -> SprayOut {
  return SprayOut(vec4f(2.0, 2.0, 2.0, 1.0), vec2f(0.0), 0.0, 0.0, vec3f(0.0), 0.0, 1.0);
}

// Drag-limited trajectory with wind entrainment. Work in camera space so
// each streak follows the projected velocity, including perspective motion.
// Particle classes share a single draw per source and an analytic coverage shader.
const DROP = 0u;
const FILAMENT = 1u;
const MIST = 2u;
const SPINDRIFT = 3u;
const GRAVITY = 9.81;
const MAX_ROCK_LIFT = 6.2;

fn sprayFlight(
  origin: vec3f, velocity: vec3f, wind: vec2f, age: f32, life: f32,
  radius: f32, opacity: f32, kind: u32, seed: f32, vi: u32, jet: bool, carried: bool
) -> SprayOut {
  if (age <= 0.0 || age >= life || opacity <= 0.001) { return deadSpray(); }
  let mist = kind >= MIST;
  let drop = kind == DROP;
  let drag = select(select(1.6, 0.95, drop), select(3.9, 2.6, kind == SPINDRIFT), mist);
  let decay = exp(-drag * age);
  let flight = (1.0 - decay) / drag;
  let terminal = vec3f(wind.x, -GRAVITY / drag, wind.y);
  let p = origin + velocity * flight + terminal * (age - flight);
  let center = (u_w.viewMat * vec4f(p, 1.0)).xyz;
  let depth = -center.z;
  let fall = select(0.25, 1.60, carried);
  if (depth <= 0.55 || p.y < origin.y - fall) { return deadSpray(); }

  let v = mix(terminal, velocity, decay);
  let vv = (u_w.viewMat * vec4f(v, 0.0)).xyz;
  let vScreen = vv.xy + center.xy * (vv.z / depth) + vec2f(0.0001, 0.0);
  let speed = max(length(vScreen), 1e-5);
  let along = vScreen / speed;
  let across = vec2f(-along.y, along.x);
  let scale = u_w.sprayParams.w / depth;
  let r = radius * u_w.sprayParams.y * scale;
  // A short exposure for bright droplets, a longer one for torn filaments.
  // Cap near-lens billboards before rasterization, then conserve subpixel area.
  // Close chase cameras resolve individual drops. Limit the shutter and
  // projected length together so fast glints cannot turn into white dashes.
  let shutter = select(select(0.014, 0.0032, drop),
                       select(0.0036, 0.00065 + 0.00085 * seed, drop), jet);
  let cap = select(select(9.0, 36.0, mist), 2.1, drop);
  let width = min(r, select(cap, select(19.0, 1.35, drop), jet));
  let tail = select(3.4, 0.35 + 0.56 * seed, jet);
  let extent = width * select(1.0, 1.6, kind == FILAMENT) + min(width * tail, shutter * speed * scale);
  let size = max(vec2f(0.85), vec2f(extent, width));
  let cov = (width * extent) / (size.x * size.y);
  let fade = smoothstep(0.0, 0.024, age) * (1.0 - smoothstep(0.44 * life, life, age))
           * smoothstep(0.55, 1.8, depth) * smoothstep(origin.y - fall, origin.y, p.y);
  let alpha = min(0.96, opacity * fade * u_w.sprayParams.x);
  if (alpha * cov < 0.002) { return deadSpray(); }
  let corner = quadCorner(vi);
  let offset = (along * (corner.x * size.x) + across * (corner.y * size.y)) / scale;
  let clip = u_w.projMat * vec4f(center.xy + offset, center.z, 1.0);

  let mu = dot(normalize(p - u_w.camPosTime.xyz), u_w.sunDirBias.xyz);
  let forward = inverseSqrt(max(1.36 - 1.20 * mu, 0.16));
  let phase = 0.095 * forward * forward * forward;
  let zenith = textureSampleLevel(skyCube, linClampSmp, vec3f(0.0, 1.0, 0.0), u_w.absorptionSkyLod.w).rgb;
  let sunlight = u_w.sunColorFloatBias.xyz * (0.61 + phase);
  let ambient = zenith * vec3f(0.88, 0.97, 1.0);
  let glint = select(0.0, 0.68 * smoothstep(0.82, 0.99, seed), drop);
  let light = ambient + sunlight * (0.82 + 0.34 * seed + glint);
  return SprayOut(clip, corner, cov, alpha, light, f32(kind) + seed * 0.99, depth);
}

fn ballistic(
  origin: vec3f, velocity: vec3f, wind: vec2f, age: f32, life: f32,
  radius: f32, opacity: f32, kind: u32, seed: f32, vi: u32
) -> SprayOut {
  return sprayFlight(origin, velocity, wind, age, life, radius, opacity, kind, seed, vi, false, false);
}

fn gust() -> vec2f {
  // Swell direction gives the dominant local fetch. Only the fine spray
  // couples strongly to this flow during its short flight.
  return u_w.shoreParams.zw * (min(u_w.shoreParams.y, 25.0) * 0.08);
}

// Circumscribed triangle covering the unit disc.
fn quadCorner(vi: u32) -> vec2f {
  var c = array<vec2f, 3>(
    vec2f(-1.7320508, -1.0),
    vec2f(1.7320508, -1.0),
    vec2f(0.0, 2.0)
  );
  return c[vi];
}

@fragment
fn fs_spray(i: SprayOut) -> @location(0) vec4f {
  let rr = dot(i.uv, i.uv);
  if (rr >= 1.0) { discard; }
  // Individual glints have a dense core. Broader spray dissolves into
  // translucent, tapered wisps. Never stamp sea-foam cells into the air.
  var mask = 1.0 - smoothstep(0.02, 0.92, rr);
  if (i.seed >= 1.0) {
    let edge = 1.0 - rr;
    if (i.seed >= 3.0) {
      // Thin, torn spray at the impact wall. Noise in particle space
      // stays attached during flight instead of shimmering on camera pans.
      let turbulence = vnoise(i.uv * vec2f(2.7, 4.5) + fract(i.seed) * 63.7);
      mask = edge * edge * smoothstep(0.12, 0.82, turbulence);
    } else if (i.seed >= 2.0) {
      mask = edge * edge * edge;
    } else {
      let fork = fract(i.seed) - 0.5;
      let bend = fork * (i.uv.x * i.uv.x - 0.20);
      let crossSection = i.uv.y + bend;
      let branch = crossSection - fork * (0.81 + 0.72 * i.uv.x);
      let wisp = 0.72 * max(0.0, edge - 9.0 * crossSection * crossSection)
               + 0.39 * max(0.0, edge - 27.0 * branch * branch);
      mask = min(wisp, 1.0) * edge;
    }
    let d = textureLoad(sceneDepthTex, vec2i(i.clip.xy), 0);
    let sceneZ = linearDepthRZ(d, u_w.resolutionNearFar.z, u_w.resolutionNearFar.w);
    mask *= clamp((sceneZ - i.viewZ) * 7.5, 0.0, 1.0);
  }
  let alpha = i.alpha * i.cov * mask;
  return vec4f(i.light * alpha, alpha);
}
`;

export const SPRAY_WGSL = /* wgsl */`
${SPRAY_COMMON_WGSL}

// Reconstruct the wet chines from the attitude at launch. A yawing nozzle
// moves sideways relative to the hull, so its velocity alone is insufficient.
@vertex
fn vs_spray_jet(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> SprayOut {
  let toJet = u_w.jetNozzle[0].xy - u_w.camPosTime.xz;
  if (dot(toJet, toJet) > 14400.0 || dot(toJet, u_w.camFwdSide.xz) < -24.0) { return deadSpray(); }
  let id = f32(ii);
  // Reuse the same particle budget for four parts of the wake. Short-lived
  // bow spray recycles faster to form a dense rolling lip at the waterline.
  let band = ii % 4u;
  let central = band == 0u;
  let bow = band == 1u;
  let carried = band == 2u;
  let period = select(select(0.55, 0.96, carried || central), 0.26, bow);
  let clock = u_w.camPosTime.w / period + hash12(vec2f(id, 4.67));
  let age = fract(clock) * period;
  let p = age * ${SPRAY_HZ}.0;
  let j = min(u32(p), ${SPRAY_HZ - 1}u);
  let a = u_w.jetNozzle[j];
  let b = u_w.jetNozzle[j + 1u];
  let launch = mix(a, b, fract(p));
  if (launch.w < 0.03) { return deadSpray(); }

  let seed = vec2f(id, floor(clock));
  let r1 = hash12(seed + 0.19);
  let r2 = hash12(seed + 9.62);
  let r3 = hash12(seed + 17.38);
  let r4 = hash12(seed + 28.73);
  let life = period * (0.68 + 0.32 * r3);
  if (age >= life) { return deadSpray(); }
  let axis = a.xy - b.xy;
  let speed = min(17.0, ${SPRAY_HZ}.0 * length(axis));
  let attitude = mix(u_w.jetAttitude[j], u_w.jetAttitude[j + 1u], fract(p));
  let forward = normalize(select(u_w.jet.zw, attitude.xy, dot(attitude.xy, attitude.xy) > 1e-6));
  let right = vec2f(forward.y, -forward.x);
  let side = select(-1.0, 1.0, r1 > 0.5);
  let textureSeed = hash12(seed + vec2f(47.12, 6.43));
  let kind = select(select(DROP, MIST, textureSeed < 0.32), SPINDRIFT, textureSeed < 0.095);

  // The hull flares from the nozzle to the saddle and narrows again
  // under the bow. Throw a stronger fan on the low side of a bank.
  let station = select(select(0.36 + 1.37 * r2, 1.40 + 1.08 * r2, bow), 0.0, central);
  let beam = 0.565 - 0.085 * abs(station - 1.62);
  let offset = select(side * (beam + 0.065 * r4), (r4 - 0.5) * 0.12, central);
  let pitchCos = sqrt(max(1.0 - attitude.z * attitude.z, 0.01));
  let rollSin = clamp(attitude.w / pitchCos, -1.0, 1.0);
  let starboard = right * sqrt(1.0 - rollSin * rollSin) - forward * (rollSin * attitude.z);
  let origin = launch.xy + forward * (station * pitchCos) + starboard * offset;
  let bankRise = offset * attitude.w;
  let wet = 1.0 - 0.78 * smoothstep(0.05, 0.29, bankRise);
  let power = launch.w * wet;
  let y0 = launch.z + station * attitude.z + max(-0.065, bankRise) + select(0.05, 0.105, central);
  let flare = (r2 - 0.5) * (2.7 + 3.8 * (1.0 - r3));
  let fan = select(select(3.4 + 4.0 * r4, 2.1 + 2.8 * r4, bow), 0.42 + 1.35 * r4, carried);
  let spread = select(side * fan, flare, central);
  let slip = select(0.36 + 0.42 * r3, 0.84 + 0.16 * r3, carried);
  let longitudinal = select(speed * slip, speed * 0.18 - 3.8 - 4.9 * r4, central);
  let vel = right * (spread * power) + forward * longitudinal;
  let lift = select(select(1.6 + 3.2 * r3 * r3, 0.56 + 2.1 * r3, carried), 0.55 + 1.6 * r3, bow);
  let up = select(lift, 3.85 + 3.45 * r3, central) * power;
  // Dense droplets, torn billows and fine mist share the same trajectory
  // model. Noise stays in the billow's own frame throughout its flight.
  let radius = select(0.0025 + 0.0045 * r4, 0.054 + 0.092 * age, kind >= MIST);
  let scale = select(1.0, 0.74, carried);
  let opacity = select(select(0.73, 0.205, kind == MIST), 0.43, kind == SPINDRIFT)
              * power * (1.0 - smoothstep(6400.0, 14400.0, dot(toJet, toJet)));
  // A crest can stand well above the following trough. Let the moving
  // water depth buffer occlude falling spray there instead of clipping
  // every trajectory against the elevation of the old crest.
  return sprayFlight(vec3f(origin.x, y0, origin.y), vec3f(vel.x, up, vel.y), gust(), age, life,
                     radius * scale * (0.78 + 0.46 * r2), opacity, kind, r4, vi, true, carried);
}

// Gate both coastal effects on the same primary phase as shoreWavesCore.
// Most particles can skip the full two-wave model between crests.
fn crestAge(e: vec2f, noisePhase: f32) -> f32 {
  let w = sqrt(GRAVITY * TWO_PI / u_w.shoreWave.y) * u_w.shoreWave.z;
  let phase = w * (travelSample(e).x + u_w.camPosTime.w) + noisePhase;
  return (modPos(phase + PI, TWO_PI) - PI) / max(w, 1e-4);
}

// Stay within the undiluted part of the cove distance field. The outer
// four metres blend to the no-obstacle sentinel in sampleRockField().
fn inCoveRockTile(p: vec2f) -> bool {
  let d = abs(p - vec2f(0.0, 144.0));
  return max(d.x, d.y) < 28.0;
}

// Low, wind-blown spindrift at the forward lip.
@vertex
fn vs_spray_breaker(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> SprayOut {
  let em = emitBuf[ii];
  let e = em.xy;
  let r1 = em.z;
  let r2 = em.w;
  let toE = e - u_w.camPosTime.xz;
  let maxDist = u_w.sprayParams.z;
  if (u_w.shoreWave.x <= 0.0 || dot(toE, toE) > maxDist * maxDist || dot(toE, u_w.camFwdSide.xz) < -10.0) { return deadSpray(); }

  let relative = e - u_w.rockParams.xy;
  let cove = inCoveRockTile(e);
  let nearRock = cove || dot(relative, relative) < 24.0 * 24.0;
  var noisePhase = shoreNoisePhase(e);
  if (nearRock) { noisePhase -= rockPhaseLag(e, shoreSample(e).x); }
  let age = crestAge(e, noisePhase) - r1 * 0.17;
  let life = 0.42 + 0.38 * r2;
  if (age <= 0.0 || age >= life) { return deadSpray(); }
  let s = shoreWavesWithSurf(e, shoreSample(e), surfSample(e), noisePhase, shoreGroup(e), 0.0);
  let a = s.wave0.x;
  var strength = s.breaking0 * smoothstep(0.12, 0.46, a);
  if (strength <= 0.01) { return deadSpray(); }
  if (nearRock) {
    // The colliding lip gives way to the directed rock jet. Keep generic
    // spindrift from following an unobstructed path through the silhouette.
    let rock = sampleRockField(e);
    let band = select(vec2f(1.0, 3.6), vec2f(0.35, 1.65), cove);
    strength *= smoothstep(band.x, band.y, rock.z) * (1.0 - smoothstep(0.0, 0.8, rock.w));
    if (strength <= 0.01) { return deadSpray(); }
  }

  let r3 = fract(r1 * 7.9);
  let kind = select(select(MIST, FILAMENT, r1 > 0.30), DROP, r1 > 0.76);
  let c = min(6.0, s.wave0.z / max(s.wave0.y, 1e-4));
  let side = vec2f(-s.dir.y, s.dir.x) * (fract(r1 * 31.7) - 0.5);
  let origin = e + side * 0.65;
  let vel = s.dir * c * (0.45 + 0.34 * fract(r2 * 17.3)) + side;
  let up = (1.4 + 2.4 * r3) * sqrt(min(a, 1.7));
  let radius = select(select(0.007, 0.052 + 0.067 * age, kind == FILAMENT),
                      0.115 + 0.19 * age, kind == MIST);
  let opacity = select(0.68, 0.22, kind == MIST) * strength
              * (1.0 - smoothstep(0.49, 1.0, dot(toE, toE) / (maxDist * maxDist)));
  return ballistic(vec3f(origin.x, 1.18 * a, origin.y), vec3f(vel.x, up, vel.y), gust(),
                   age, life, radius * (0.72 + 0.48 * r2), opacity, kind, r3, vi);
}

@vertex
fn vs_spray_splash(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> SprayOut {
  let slot = ii % 8u;
  let e = u_w.impacts[slot];
  let age = e.z;
  if (e.w <= 0.0 || age >= 0.87) { return deadSpray(); }
  let r1 = hash12(vec2f(f32(ii), 1.7));
  let r2 = hash12(vec2f(f32(ii), 8.3));
  let r3 = hash12(vec2f(f32(ii), 4.1));
  let life = 0.41 + 0.46 * r2;
  let kind = select(select(DROP, FILAMENT, r2 < 0.36), MIST, r2 < 0.09);
  let ang = r1 * TWO_PI;
  let outDir = vec2f(cos(ang), sin(ang));
  let strength = sqrt(min(e.w / 0.2, 1.3));
  let vy = (1.5 + 3.6 * r3 * r3) * strength;
  let xz = e.xy + outDir * (getImpactSize(slot) * (0.6 + 0.5 * r2));
  let vel = outDir * (0.5 + 2.0 * r3) * strength;
  let radius = select(select(0.007, 0.032, kind == FILAMENT), 0.08 + 0.08 * age, kind == MIST);
  return ballistic(vec3f(xz.x, 0.0, xz.y), vec3f(vel.x, vy, vel.y), gust(),
                   age, life, radius, select(0.74, 0.21, kind == MIST), kind, r1, vi);
}

// Trace the incident half of the baked waterline. The crag is asymmetric,
// so a fixed-radius ring would leave a gap of several metres at the flanks.
fn rockImpact(c: vec2f, radius: f32, seed: f32, rangeFade: f32, vi: u32) -> SprayOut {
  let incident = u_w.shoreParams.zw;
  let angle = (seed - 0.5) * 3.54;
  let ray = -incident * cos(angle) + vec2f(-incident.y, incident.x) * sin(angle);
  let guess = c + ray * (0.76 * radius);
  let first = sampleRockField(guess);
  let radialStep = first.z / max(dot(first.xy, ray), 0.57);
  let q = guess - ray * clamp(radialStep, -0.28 * radius, 0.47 * radius);
  let face = sampleRockField(q);
  if (dot(face.xy, face.xy) < 0.25) { return deadSpray(); }
  let n = normalize(face.xy);
  let normalSpeed = -dot(n, incident);
  let exposure = smoothstep(-0.10, 0.48, normalSpeed)
               * smoothstep(-0.18, 0.32, -dot(ray, incident))
               * (1.0 - smoothstep(0.0, 0.8, face.w));
  if (exposure < 0.01) { return deadSpray(); }

  let tick = u_w.camPosTime.w / 0.86 + fract(seed * 731.7);
  let age = fract(tick) * 0.86;
  let id = vec2f(seed * 199.0, floor(tick));
  let r1 = hash12(id);
  let r2 = hash12(id + 13.18);
  let r3 = hash12(id + 45.22);
  let life = 0.41 + 0.45 * r3;
  if (age >= life) { return deadSpray(); }
  let gap = 0.08 + 0.31 * r1;
  let e = q + n * (gap - face.z);
  // Recover the same wall pressure as interact(), evaluated at launch.
  // The return wave travels twice the distance from the wall. A smaller
  // second crest can drive a low wash between primary impacts.
  let sh = shoreSample(e);
  let tr = travelSample(e);
  let noisePhase = shoreNoisePhase(e);
  let incidentPhase = noisePhase - rockPhaseLag(e, sh.x);
  let group = shoreGroup(e);
  let omega = sqrt(GRAVITY * TWO_PI / u_w.shoreWave.y) * u_w.shoreWave.z;
  let k = omega * inverseSqrt(GRAVITY * clamp(-sh.x, 0.42, 14.0));
  let launch = omega * (tr.x + u_w.camPosTime.w - age) + incidentPhase - 2.0 * k * gap;
  let secondary = (launch - incidentPhase) * inverseSqrt(0.61) + incidentPhase * 1.37 + 2.1;
  let pulse = max(smoothstep(-0.38, 0.92, cos(launch)),
                  0.46 * smoothstep(-0.38, 0.92, cos(secondary)));
  let head = u_w.shoreWave.x * group * shoreExposure(shoreDir(sh, tr)) * (0.19 + 1.81 * pulse);
  if (head < 0.035) { return deadSpray(); }

  // The incident normal component turns upward and rebounds off the wall.
  // Transverse momentum carries the two fans around opposite shoulders.
  let impulse = min(sqrt(2.0 * GRAVITY * head * (1.18 + 1.91 * normalSpeed)), 7.45);
  let up = impulse * (0.50 + 0.50 * r3);
  let tangent = incident + n * normalSpeed;
  let vel = n * impulse * (0.08 + 0.27 * r1) + tangent * impulse * (0.25 + 0.20 * r2);
  // Most of the ejected water stays in narrow strands before it breaks
  // into drops. Keep the broad, windborne veil sparse and translucent.
  let filament = r2 < 0.39;
  let mist = r2 < 0.075;
  let kind = select(select(DROP, FILAMENT, filament), SPINDRIFT, mist);
  let strand = (0.043 + 0.048 * r1) * (1.0 - 0.41 * age);
  let size = select(select(0.006 + 0.011 * r1, strand, filament), 0.075 + 0.05 * r1 + 0.12 * age, mist);
  let opacity = select(select(0.83, 0.40, filament), 0.048, mist) * exposure * rangeFade * smoothstep(0.05, 0.45, head);
  let water = waterDisplacementWithShore(e, sh, surfSample(e), noisePhase, group, vec3f(0.0));
  // Retain part of the launch height when the crest retreats during flight.
  let current = smoothstep(-0.38, 0.92, cos(launch + omega * age));
  let retreat = max(pulse - current, 0.0) * min(0.66, head);
  let origin = vec3f(e.x, 0.02 + retreat, e.y) + water.disp;
  return ballistic(origin, vec3f(vel.x, up, vel.y), gust(),
                   age, life, size, opacity, kind, r1, vi);
}

@vertex
fn vs_spray_rock(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> SprayOut {
  let rk = rockBuf[ii];
  let c = rk.xy;
  let rr = rk.z;
  let toE = c - u_w.camPosTime.xz;
  let maxDist = u_w.sprayParams.z;
  if (dot(toE, toE) > maxDist * maxDist || u_w.shoreWave.x <= 0.0) { return deadSpray(); }
  let rangeFade = 1.0 - smoothstep(0.49, 1.0, dot(toE, toE) / (maxDist * maxDist));
  if (rr < 0.0) { return rockImpact(c, -rr, rk.w, rangeFade, vi); }

  let r1 = rk.w;
  let r2 = fract(r1 * 57.31 + 0.13);
  let r3 = fract(r1 * 23.17 + 0.71);
  let dir = shoreDir(shoreSample(c), travelSample(c));
  if (dot(dir, dir) < 0.5) { return deadSpray(); }
  let ang = (r1 - 0.5) * 2.6;
  let ray = -vec2f(dir.x * cos(ang) - dir.y * sin(ang), dir.x * sin(ang) + dir.y * cos(ang));
  var n = ray;
  var e = c + ray * rr * 1.08;
  // The 20 cm piles are analytic. The other cove emitters share the
  // mesh cut used by the water solver, including overlapping boulders.
  let mapped = rr > 0.25 && inCoveRockTile(c);
  var exposure = 1.0;
  var gap = 0.0;
  if (mapped) {
    let field = sampleRockField(e);
    // Reject missing cuts and ambiguous gradients between adjacent rocks.
    if (abs(field.z) > rr * 0.85 + 0.12 || dot(field.xy, field.xy) < 0.25) { return deadSpray(); }
    n = normalize(field.xy);
    if (dot(n, ray) <= 0.0) { return deadSpray(); }
    exposure = smoothstep(-0.06, 0.42, -dot(n, dir)) * (1.0 - smoothstep(0.0, 0.8, field.w));
    if (exposure < 0.01) { return deadSpray(); }
    gap = 0.055 + 0.085 * r1;
    e += n * (gap - field.z);
  }
  // Sample the incoming wave at the wet face, not at a dry rock centre.
  let sh = shoreSample(e);
  let broad = smoothstep(0.16, 1.85, rr);
  let life = (0.32 + 0.36 * broad) * (0.75 + 0.62 * r3);
  let noisePhase = shoreNoisePhase(e);
  var incidentPhase = noisePhase;
  if (mapped) { incidentPhase -= rockPhaseLag(e, sh.x); }
  var age = 0.0;
  var energy = 0.0;
  var y0 = 0.0;
  if (sh.x > -0.3) {
    let swash = swashWithPhase(e, incidentPhase);
    let runup = swash.R * select(2.1, 1.0, mapped);
    let h = max(sh.x, 0.0);
    if (runup < 0.05 || h > runup * 0.9) { return deadSpray(); }
    let arrival = 0.3 * asin(h / runup) / 1.5708;
    age = (swash.s - arrival) * TWO_PI / max(swash.w, 1e-4) - r2 * 0.12;
    energy = max(runup - h, 0.0) * 0.55;
    y0 = h + 0.035;
  } else {
    age = crestAge(e, incidentPhase) - r2 * 0.16;
    // The pressure peak at this point lags the incoming crest by twice
    // the distance to the wall divided by shallow water wave speed.
    age -= 2.0 * gap * inverseSqrt(GRAVITY * clamp(-sh.x, 0.42, 14.0));
    if (age <= 0.0 || age >= life) { return deadSpray(); }
    let sw = shoreWavesWithSurf(e, sh, surfSample(e), incidentPhase, shoreGroup(e), 0.0);
    energy = sw.wave0.x * (0.55 + 0.45 * sw.breaking0);
    y0 = 1.16 * sw.wave0.x;
  }
  if (age <= 0.0 || age >= life || energy <= 0.003) { return deadSpray(); }
  if (mapped) {
    // Evaluate displacement only for live bursts. Keep XZ on the projected
    // contour and follow the reflected crest and retreating sheet in Y.
    let contact = sampleRockField(e);
    if (contact.z < 0.0 || contact.z > 0.30) { return deadSpray(); }
    exposure *= 1.0 - smoothstep(0.0, 0.86, contact.w);
    if (exposure < 0.01) { return deadSpray(); }
    let water = waterDisplacementWithShore(e, sh, surfSample(e), noisePhase, shoreGroup(e), vec3f(0.0));
    if (water.disp.y < sh.x) { return deadSpray(); }
    y0 = water.disp.y + 0.025;
    // Limit energy to the available head. The thin, sliding sheet lifts
    // short fingers along the rock. Only deep, direct strikes eject spray.
    let head = max(0.0, water.disp.y - sh.x);
    energy = min(energy, head * 0.82) * exposure;
  }

  // Narrow posts split the flow. A broad obstacle can convert much more
  // of the incoming wave head into vertical speed. Keep one coherent burst
  // per arrival rather than re-seeding mid-flight when contact history fades.
  let splash = max(coastalSample(e).w, 0.0);
  let face = max(-dot(n, dir), 0.0);
  let strength = smoothstep(0.02, 0.29, energy) * (0.42 + 0.58 * face);
  let scale = 0.39 + 0.61 * broad;
  let impulse = min(sqrt(2.0 * GRAVITY * energy), MAX_ROCK_LIFT) * scale;
  let up = impulse * (0.34 + 0.66 * r3 * r3);
  let along = select(dir * 0.32, (dir + n * face) * (0.30 * impulse), mapped);
  let vel = n * impulse * (0.13 + 0.36 * r2) + along;
  let analytic = select(select(DROP, FILAMENT, r2 < 0.39), MIST, r2 < 0.10);
  // Vary the type independently of launch time, so the front does not
  // turn from mist into drops all at once. Retain the pier emitters.
  let spraySeed = fract(r1 * 91.47 + 0.37);
  let tear = select(DROP, FILAMENT, spraySeed < 0.44);
  let kind = select(analytic, select(tear, SPINDRIFT, spraySeed < 0.065), mapped);
  let finger = select(0.036 + 0.023 * age, (0.016 + 0.026 * r3) * (1.0 - 0.51 * age), mapped);
  let radius = select(select(0.008, finger, kind == FILAMENT), 0.071 + 0.13 * age, kind >= MIST);
  let alpha = select(select(0.91, 0.23, kind == MIST), 0.12, kind == SPINDRIFT)
            * select(1.0, 0.53, mapped && kind == FILAMENT);
  let opacity = alpha * strength * exposure * (0.73 + 0.27 * broad + 0.32 * splash) * rangeFade;
  return ballistic(vec3f(e.x, y0, e.y), vec3f(vel.x, up, vel.y), gust(),
                   age, life, radius * (0.62 + 0.38 * broad), opacity, kind, r3, vi);
}
`;

function sampleEmitters(shore, count) {
  const { data, size, extent } = shore;
  // An angular slice can span a sheltered bay, the headland and the open
  // sea beyond. A 56 m cell on the default map keeps those draws separate.
  const buckets = new Array(BREAKER_GRID * BREAKER_GRID);
  let seed = 11, n = 0;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let tries = 0; n < count && tries < count * 400; tries++) {
    const i = Math.floor(rand() * size), j = Math.floor(rand() * size), k = (j * size + i) * 4;
    const depth = -data[k], sdf = data[k + 1];
    if (depth < 0.3 || depth > 3.2 || sdf > 150) continue;
    const u = (i + rand()) / size, v = (j + rand()) / size;
    const cell = Math.floor(v * BREAKER_GRID) * BREAKER_GRID + Math.floor(u * BREAKER_GRID);
    const bucket = buckets[cell] ??= [];
    bucket.push((u - 0.5) * extent, (v - 0.5) * extent, rand(), rand());
    n++;
  }
  const out = new Float32Array(Math.max(4, n * 4));
  const sectors = [];
  let first = 0;
  for (let s = 0; s < buckets.length; s++) {
    const b = buckets[s];
    if (!b) continue;
    const cnt = b.length >> 2;
    out.set(b, first * 4);
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let k = 0; k < b.length; k += 4) {
      const x = b[k], z = b[k + 1];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
    // 0.33 m of launch jitter, <4.3 m of motion over 0.8 s and room
    // for the largest mist radius (3x) at the frustum edge.
    sectors.push({
      firstInstance: first,
      count: cnt,
      aabb: [minX - 6.5, -2, minZ - 6.5, maxX + 6.5, 7, maxZ + 6.5],
    });
    first += cnt;
  }
  return { data: out, count: n, sectors };
}

// Shorter wetted arcs (especially narrow pier posts) need fewer droplets.
const rockParticleCount = ({ r, hero }) => hero ? HERO_SPLASH_PARTICLES
  : Math.min(ROCK_SPLASH_PER_ROCK, Math.max(48, Math.ceil(r * ROCK_SPLASH_PER_ROCK)));

function packRockEmitters(rocks) {
  // Terrain emits neighbouring rocks in runs. Keep that order to preserve
  // both the PRNG sequence and the blend order of overlapping billboards.
  const count = rocks.reduce((n, rock) => n + rockParticleCount(rock), 0);
  const data = new Float32Array(Math.max(1, count) * 4);
  const sectors = [];
  let seed = 5, cursor = 0, originX = 0, originZ = 0, sector;
  for (let i = 0; i < rocks.length; i++) {
    const { x, z, r, hero } = rocks[i];
    const dx = x - originX, dz = z - originZ;
    if (!sector || hero || dx * dx + dz * dz > ROCK_SECTOR_RADIUS * ROCK_SECTOR_RADIUS) {
      originX = x;
      originZ = z;
      sector = {
        firstInstance: cursor >> 2,
        count: 0,
        aabb: [Infinity, hero ? -5 : -2, Infinity, -Infinity, hero ? 10 : 7, -Infinity],
      };
      sectors.push(sector);
    }
    // Launch at 1.08 radii with at most 3.2 m of drift. A 6.2 m/s
    // burst rises <2 m above the 3.11 m crest even without drag.
    const pad = 1.08 * r + (hero ? 6 : 4.5);
    const a = sector.aabb;
    a[0] = Math.min(a[0], x - pad); a[3] = Math.max(a[3], x + pad);
    a[2] = Math.min(a[2], z - pad); a[5] = Math.max(a[5], z + pad);
    const particles = rockParticleCount(rocks[i]);
    sector.count += particles;
    if (hero) {
      // Stratify the waterline arc independently of the scattered-rock RNG.
      // The sign selects the baked contour without another vertex attribute.
      for (let k = 0; k < particles; k++) {
        data[cursor++] = x;
        data[cursor++] = z;
        data[cursor++] = -r;
        data[cursor++] = (k + 0.5) / particles;
      }
      sector = null;
      continue;
    }
    for (let k = 0; k < ROCK_SPLASH_PER_ROCK; k++) {
      seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
      if (k >= particles) continue; // Preserve seeds for the next obstacle.
      data[cursor++] = x;
      data[cursor++] = z;
      data[cursor++] = r;
      data[cursor++] = seed / 4294967296;
    }
  }
  return { data, count, sectors };
}

function drawSectors(pass, pipe, bg0, bg1, sectors, camPos, planes, maxDistSq) {
  let first = 0, count = 0;
  for (let i = 0; i < sectors.length; i++) {
    const s = sectors[i], a = s.aabb;
    if (camPos && distSqPointToAabbXZ(camPos[0], camPos[2], a[0], a[2], a[3], a[5]) > maxDistSq) continue;
    if (planes && !aabbInFrustum(planes, a[0], a[1], a[2], a[3], a[4], a[5])) continue;
    if (!count) {
      pass.setPipeline(pipe);
      pass.setBindGroup(0, bg0);
      pass.setBindGroup(1, bg1);
      first = s.firstInstance;
    } else if (first + count !== s.firstInstance) {
      // Submit one draw per contiguous run of visible instances.
      pass.draw(3, count, 0, first);
      first = s.firstInstance;
      count = 0;
    }
    count += s.count;
  }
  if (count) pass.draw(3, count, 0, first);
}

export class Spray {
  constructor(device, sharedBuf, ocean, shore, sky, _foamView, samplers, rocks = [], count = 150000) {
    this.device = device;
    this.ocean = ocean;
    this.params = { amount: 1, size: 1, distance: 350 };
    this._planes = new Float32Array(24);

    const em = sampleEmitters(shore, count);
    this.breakerCount = em.count;
    this.breakerSectors = em.sectors;
    this.splashCount = 8 * SPLASH_PER_IMPACT;
    const rock = packRockEmitters(rocks);
    this.rockCount = rock.count;
    this.rockSectors = rock.sectors;

    this.emitBuf = device.createBuffer({ size: em.data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.emitBuf, 0, em.data);

    this.rockBuf = device.createBuffer({ size: rock.data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.rockBuf, 0, rock.data);

    const bgl0 = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 2, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, sampler: { type: 'filtering' } },
        { binding: 3, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 4, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 5, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 6, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 7, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'float', viewDimension: 'cube' } },
        { binding: 8, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'float', viewDimension: '2d-array' } },
        { binding: 9, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 10, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 11, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'float', viewDimension: '2d-array' } },
      ],
    });
    this.bgl1 = device.createBindGroupLayout({
      entries: [{ binding: 0, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth', viewDimension: '2d' } }],
    });

    const layout = device.createPipelineLayout({ bindGroupLayouts: [bgl0, this.bgl1] });
    const mod = device.createShaderModule({ code: SPRAY_WGSL });
    const blend = {
      color: { srcFactor: 'one', dstFactor: 'one-minus-src-alpha', operation: 'add' },
      alpha: { srcFactor: 'zero', dstFactor: 'one', operation: 'add' }, // preserve water-facing alpha tag!
    };
    const mkPipe = vs => device.createRenderPipeline({
      layout,
      vertex: { module: mod, entryPoint: vs },
      fragment: { module: mod, entryPoint: 'fs_spray', targets: [{ format: 'rgba16float', blend }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: false, depthCompare: 'greater-equal' },
      multisample: { count: 1 },
    });

    this.breakerPipe = mkPipe('vs_spray_breaker');
    this.splashPipe = mkPipe('vs_spray_splash');
    this.rockPipe = mkPipe('vs_spray_rock');
    this.jetPipe = mkPipe('vs_spray_jet');

    this.bg0 = [0, 1].map((p) => device.createBindGroup({
      layout: bgl0,
      entries: [
        { binding: 0, resource: { buffer: sharedBuf } },
        { binding: 1, resource: samplers.linRep },
        { binding: 2, resource: samplers.linClamp },
        { binding: 3, resource: ocean.dispViews[p] },
        { binding: 4, resource: shore.texture },
        { binding: 5, resource: shore.travel },
        { binding: 6, resource: shore.surf },
        { binding: 7, resource: sky.cube },
        { binding: 8, resource: shore.rockField },
        { binding: 9, resource: { buffer: this.emitBuf } },
        { binding: 10, resource: { buffer: this.rockBuf } },
        { binding: 11, resource: shore.history },
      ],
    }));

    this._bg1 = null;
    this._bg1Depth = null;
  }

  draw(renderPass, resolvedDepthView, camPos = null, viewProj = null, hasImpacts = true, hasJet = false) {
    if (this.params.amount <= 0 || !resolvedDepthView) return;
    if (this._bg1Depth !== resolvedDepthView) {
      this._bg1Depth = resolvedDepthView;
      this._bg1 = this.device.createBindGroup({
        layout: this.bgl1,
        entries: [{ binding: 0, resource: resolvedDepthView }],
      });
    }
    const bg0 = this.bg0[this.ocean.parity];
    const planes = viewProj ? extractFrustumPlanesRZ(viewProj, this._planes) : null;
    const maxDistSq = this.params.distance * this.params.distance;

    if (this.breakerCount > 0) {
      drawSectors(renderPass, this.breakerPipe, bg0, this._bg1, this.breakerSectors, camPos, planes, maxDistSq);
    }
    if (this.splashCount > 0 && hasImpacts) {
      renderPass.setPipeline(this.splashPipe);
      renderPass.setBindGroup(0, bg0);
      renderPass.setBindGroup(1, this._bg1);
      renderPass.draw(3, this.splashCount);
    }
    if (hasJet) {
      renderPass.setPipeline(this.jetPipe);
      renderPass.setBindGroup(0, bg0);
      renderPass.setBindGroup(1, this._bg1);
      renderPass.draw(3, JET_PARTICLES);
    }
    if (this.rockCount > 0) {
      drawSectors(renderPass, this.rockPipe, bg0, this._bg1, this.rockSectors, camPos, planes, maxDistSq);
    }
  }

  dispose() {
    this.emitBuf.destroy();
    this.rockBuf.destroy();
  }
}
