// Native WebGPU stateless breaker spray, impact splash crowns & rock splashes:
// 100% faithful WGSL port of Ultra-Water Spray.js with Reversed-Z soft depth fade
// and premultiplied RGB over blending leaving alpha untouched (preserves water-facing tag).
import { WATER_UNIFORMS_WGSL, SHORE_FUNCS_WGSL, SWASH_FUNCS_WGSL, WATER_FUNCS_WGSL } from './waterWgsl.js';
import { extractFrustumPlanesRZ, aabbInFrustum, distSqPointToAabbXZ } from '../engine/frustum.js';

const SPLASH_PER_IMPACT = 160;
const ROCK_SPLASH_PER_ROCK = 128;
const BREAKER_SECTORS = 16;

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
@group(0) @binding(8) var foamTex: texture_2d<f32>;
@group(0) @binding(9) var<storage, read> emitBuf: array<vec4f>;
@group(0) @binding(10) var<storage, read> rockBuf: array<vec4f>;

@group(1) @binding(0) var sceneDepthTex: texture_depth_2d;

${SHORE_FUNCS_WGSL}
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

fn makeBillboard(p: vec3f, sizeIn: f32, corner: vec2f, seed: f32, alpha: f32) -> SprayOut {
  let vpCenter = (u_w.viewMat * vec4f(p, 1.0)).xyz;
  let px = sizeIn * u_w.projMat[1][1] * u_w.resolutionNearFar.y * 0.5 / max(-vpCenter.z, 1e-3);
  let cov = min(px * px / 2.25, 1.0);
  let sz = sizeIn * max(1.5 / max(px, 1e-4), 1.0);
  let right = vec3f(u_w.viewMat[0][0], u_w.viewMat[1][0], u_w.viewMat[2][0]);
  let up = vec3f(u_w.viewMat[0][1], u_w.viewMat[1][1], u_w.viewMat[2][1]);
  let viewP = u_w.viewMat * vec4f(p + (right * corner.x + up * corner.y) * sz, 1.0);
  let clip = u_w.projMat * viewP;
  let viewZ = -viewP.z;

  let mu = dot(normalize(p - u_w.camPosTime.xyz), u_w.sunDirBias.xyz);
  let g = 0.6;
  let phase = (1.0 - g * g) / (4.0 * PI * pow(max(1.0 + g * g - 2.0 * g * mu, 0.01), 1.5));
  let sky = textureSampleLevel(skyCube, linClampSmp, vec3f(0.0, 1.0, 0.0), u_w.absorptionSkyLod.w).rgb;
  let light = 0.9 * (u_w.sunColorFloatBias.xyz * (0.25 + 1.6 * phase) + sky * 1.1);
  return SprayOut(clip, corner, cov, alpha, light, seed, viewZ);
}

// Circumscribed 3-vertex triangle covering unit circle r <= 1 (50% fewer vertex invocations than 6-vertex quad!)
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
  let n = textureSample(foamTex, linRepSmp, i.uv * 0.08 + i.seed * 17.0).r;
  let drops = smoothstep(0.35, 0.7, textureSample(foamTex, linRepSmp, i.uv * 0.3 + i.seed * 7.0).r);
  let r = length(i.uv);
  if (i.alpha <= 0.0 || r > 1.0) { discard; }
  var a = i.alpha * i.cov * exp(-3.5 * r * r) * (0.5 + n) * drops * 1.6;
  let dim = vec2i(textureDimensions(sceneDepthTex, 0));
  let px = clamp(vec2i(i.clip.xy), vec2i(0), dim - vec2i(1));
  let d = textureLoad(sceneDepthTex, px, 0);
  let sceneZ = select(u_w.resolutionNearFar.w, linearDepthRZ(d, u_w.resolutionNearFar.z, u_w.resolutionNearFar.w), d > 1e-6);
  a *= clamp((sceneZ - i.viewZ) / 0.8, 0.0, 1.0);
  return vec4f(i.light * a, a);
}
`;

export const SPRAY_WGSL = /* wgsl */`
${SPRAY_COMMON_WGSL}

@vertex
fn vs_spray_breaker(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> SprayOut {
  let em = emitBuf[ii];
  let e = em.xy;
  let r1 = em.z;
  let r2 = em.w;
  let toE = e - u_w.camPosTime.xz;
  let maxDist = u_w.sprayParams.z;
  if (dot(toE, toE) > maxDist * maxDist || dot(toE, u_w.camFwdSide.xz) < -20.0) { return deadSpray(); }

  let s = shoreWaves(e, shoreSample(e), 0.0);
  let a = s.wave0.x;
  let k = s.wave0.y;
  let w = s.wave0.z;
  let strength = s.breaking0 * smoothstep(0.25, 0.55, a);
  if (strength <= 0.01) { return deadSpray(); }

  let psi = modPos(s.wave0.w + PI, TWO_PI) - PI;
  let age = psi / max(w, 1e-4) - r1 * 0.3;
  let life = 0.9 + 1.5 * r2;
  if (age < 0.0 || age > life) { return deadSpray(); }

  let KD = 1.7;
  let G = 9.81;
  let ex = (1.0 - exp(-KD * age)) / KD;
  let c = w / max(k, 1e-4);
  let side = vec2f(-s.dir.y, s.dir.x) * (fract(r1 * 31.7) - 0.5) * 1.6;
  let xz = e + side + s.dir * c * (0.25 + 0.45 * fract(r2 * 17.3)) * ex;
  let vy = (1.2 + 3.2 * fract(r1 * 7.9)) * sqrt(a);
  let y = 1.1 * a + (vy + G / KD) * ex - G * age / KD;
  if (y < -0.3) { return deadSpray(); }

  let size = (0.05 + 0.35 * age) * (0.6 + 0.8 * fract(r2 * 5.3)) * u_w.sprayParams.y * sqrt(a / 0.5);
  var out = makeBillboard(vec3f(xz.x, y, xz.y), size, quadCorner(vi), r1, 1.0);
  out.alpha = strength * u_w.sprayParams.x * smoothstep(0.0, 0.12, age) * pow(1.0 - age / life, 1.5)
            * smoothstep(-0.3, 0.2, y) * smoothstep(maxDist, maxDist * 0.7, sqrt(dot(toE, toE)))
            * smoothstep(2.5, 10.0, out.viewZ);
  return out;
}

@vertex
fn vs_spray_splash(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> SprayOut {
  let slot = ii % 8u;
  let e = u_w.impacts[slot];
  let L = getImpactSize(u_w, slot);
  let r1 = hash12(vec2f(f32(ii), 1.7));
  let r2 = hash12(vec2f(f32(ii), 8.3));
  let r3 = hash12(vec2f(f32(ii), 4.1));
  let life = 0.5 + 1.1 * r2;
  let age = e.z;
  if (e.w <= 0.0 || age > life) { return deadSpray(); }

  let KD = 1.2;
  let G = 9.81;
  let ex = (1.0 - exp(-KD * age)) / KD;
  let ang = r1 * TWO_PI;
  let outDir = vec2f(cos(ang), sin(ang));
  let strength = sqrt(e.w / 0.2);
  let vy = (1.5 + 4.0 * r3 * r3) * strength;
  let xz = e.xy + outDir * (L * (0.6 + 0.5 * r2) + (0.5 + 2.0 * r3) * strength * ex);
  let y = (vy + G / KD) * ex - G * age / KD;
  if (y < -0.2) { return deadSpray(); }

  let size = (0.05 + 0.25 * age) * (0.5 + r2) * u_w.sprayParams.y;
  var out = makeBillboard(vec3f(xz.x, y, xz.y), size, quadCorner(vi), r1, 1.0);
  out.alpha = u_w.sprayParams.x * 0.6 * smoothstep(0.0, 0.05, age) * pow(1.0 - age / life, 1.5)
            * smoothstep(-0.2, 0.1, y) * smoothstep(1.0, 4.0, out.viewZ);
  return out;
}

@vertex
fn vs_spray_rock(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> SprayOut {
  let rk = rockBuf[ii];
  let c = rk.xy;
  let rr = rk.z;
  let toE = c - u_w.camPosTime.xz;
  let maxDist = u_w.sprayParams.z;
  if (dot(toE, toE) > maxDist * maxDist) { return deadSpray(); }

  let r1 = rk.w;
  let r2 = fract(r1 * 57.31 + 0.13);
  let r3 = fract(r1 * 23.17 + 0.71);
  let sh = shoreSample(c);
  let dir = shoreDir(sh, travelSample(c));
  if (dot(dir, dir) < 0.5) { return deadSpray(); }

  let ang = (r1 - 0.5) * 2.6;
  let n = -vec2f(dir.x * cos(ang) - dir.y * sin(ang), dir.x * sin(ang) + dir.y * cos(ang));
  let e = c + n * rr * 1.08;
  let hb = shoreSample(e).x;

  var age = 0.0;
  var strength = 0.0;
  var y0 = 0.0;
  var reach = 0.6;
  if (hb > -0.3) {
    let S = swashAt(e);
    let Rf = S.R * 2.1;
    let h = max(hb, 0.0);
    if (Rf < 0.05 || h > Rf * 0.9) { return deadSpray(); }
    let sArr = 0.3 * asin(clamp(h / Rf, 0.0, 1.0)) / 1.5708;
    age = (S.s - sArr) * TWO_PI / max(S.w, 1e-4) - r2 * 0.25;
    strength = smoothstep(0.05, 0.3, S.R) * sqrt(max(1.0 - h / Rf, 0.0));
    y0 = h + 0.05;
    reach = 0.6;
  } else {
    let sw = shoreWaves(e, sh, 0.0);
    let a = sw.wave0.x;
    age = (modPos(sw.wave0.w + PI, TWO_PI) - PI) / max(sw.wave0.z, 1e-4) - r2 * 0.25;
    strength = smoothstep(0.04, 0.3, a) * (0.6 + 0.4 * sw.breaking0);
    y0 = 1.2 * a;
    reach = 1.5 + 4.0 * sqrt(a);
  }
  let life = 0.5 + 0.9 * r3;
  if (strength <= 0.01 || age < 0.0 || age > life) { return deadSpray(); }

  let KD = 1.6;
  let G = 9.81;
  let ex = (1.0 - exp(-KD * age)) / KD;
  let vy = (2.0 + 4.0 * r3 * r3) * reach * strength;
  let vh = n * (0.15 + 0.5 * r2) * reach + dir * 0.3;
  let xz = e + vh * ex;
  let y = y0 + (vy + G / KD) * ex - G * age / KD;
  if (y < y0 - 0.3) { return deadSpray(); }

  let size = (0.04 + 0.3 * age) * (0.5 + r2) * u_w.sprayParams.y * mix(0.6, 1.0, reach / 3.0);
  var out = makeBillboard(vec3f(xz.x, y, xz.y), size, quadCorner(vi), r1, 1.0);
  out.alpha = u_w.sprayParams.x * 2.0 * strength * smoothstep(0.0, 0.06, age) * pow(1.0 - age / life, 1.5)
            * smoothstep(maxDist, maxDist * 0.7, sqrt(dot(toE, toE))) * smoothstep(1.0, 4.0, out.viewZ);
  return out;
}
`;

function sampleEmitters(shore, count) {
  const { data, size, extent } = shore;
  const buckets = Array.from({ length: BREAKER_SECTORS }, () => []);
  let seed = 11, n = 0;
  const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let tries = 0; n < count && tries < count * 400; tries++) {
    const i = Math.floor(rand() * size), j = Math.floor(rand() * size), k = (j * size + i) * 4;
    const depth = -data[k], sdf = data[k + 1];
    if (depth < 0.3 || depth > 3.2 || sdf > 150) continue;
    const x = ((i + rand()) / size - 0.5) * extent;
    const z = ((j + rand()) / size - 0.5) * extent;
    const ang = Math.atan2(z, x) + Math.PI;
    const sec = Math.min(BREAKER_SECTORS - 1, Math.floor((ang / (Math.PI * 2)) * BREAKER_SECTORS));
    buckets[sec].push(x, z, rand(), rand());
    n++;
  }
  const out = new Float32Array(Math.max(4, n * 4));
  const sectors = [];
  let first = 0;
  for (let s = 0; s < BREAKER_SECTORS; s++) {
    const b = buckets[s];
    const cnt = b.length >> 2;
    if (!cnt) continue;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (let k = 0; k < b.length; k += 4) {
      const x = b[k], z = b[k + 1];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
      out[(first * 4) + k] = x;
      out[(first * 4) + k + 1] = z;
      out[(first * 4) + k + 2] = b[k + 2];
      out[(first * 4) + k + 3] = b[k + 3];
    }
    // Pad sector AABB vertically [-2, 16] and horizontally by 12 m for spray ballistic drift
    sectors.push({
      firstInstance: first,
      count: cnt,
      aabb: [minX - 12, -2, minZ - 12, maxX + 12, 16, maxZ + 12],
    });
    first += cnt;
  }
  return { data: out, count: n, sectors };
}

export class Spray {
  constructor(device, sharedBuf, ocean, shore, sky, foamView, samplers, rocks = [], count = 150000) {
    this.device = device;
    this.ocean = ocean;
    this.params = { amount: 1, size: 1, distance: 350 };
    this._planes = new Float32Array(24);

    const em = sampleEmitters(shore, count);
    this.breakerCount = em.count;
    this.breakerSectors = em.sectors;
    this.splashCount = 8 * SPLASH_PER_IMPACT;
    this.rockCount = rocks.length * ROCK_SPLASH_PER_ROCK;

    this.emitBuf = device.createBuffer({ size: em.data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.emitBuf, 0, em.data);

    const aRock = new Float32Array(Math.max(4, this.rockCount * 4));
    const ra = [Infinity, -2, Infinity, -Infinity, 18, -Infinity];
    let seed = 5;
    const rand = () => ((seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296);
    rocks.forEach((r, i) => {
      const pad = r.r + 14;
      if (r.x - pad < ra[0]) ra[0] = r.x - pad;
      if (r.z - pad < ra[2]) ra[2] = r.z - pad;
      if (r.x + pad > ra[3]) ra[3] = r.x + pad;
      if (r.z + pad > ra[5]) ra[5] = r.z + pad;
      for (let k = 0; k < ROCK_SPLASH_PER_ROCK; k++) aRock.set([r.x, r.z, r.r, rand()], (i * ROCK_SPLASH_PER_ROCK + k) * 4);
    });
    this.rockAabb = rocks.length ? ra : null;
    this.rockBuf = device.createBuffer({ size: aRock.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.rockBuf, 0, aRock);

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
        { binding: 8, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 9, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
        { binding: 10, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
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
    const mkPipe = (vs) => device.createRenderPipeline({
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
        { binding: 8, resource: foamView },
        { binding: 9, resource: { buffer: this.emitBuf } },
        { binding: 10, resource: { buffer: this.rockBuf } },
      ],
    }));

    this._bg1 = null;
    this._bg1Depth = null;
  }

  draw(renderPass, resolvedDepthView, camPos = null, viewProj = null, hasImpacts = true) {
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
      let bound = false;
      for (let i = 0; i < this.breakerSectors.length; i++) {
        const s = this.breakerSectors[i], a = s.aabb;
        if (camPos && distSqPointToAabbXZ(camPos[0], camPos[2], a[0], a[2], a[3], a[5]) > maxDistSq) continue;
        if (planes && !aabbInFrustum(planes, a[0], a[1], a[2], a[3], a[4], a[5])) continue;
        if (!bound) {
          renderPass.setPipeline(this.breakerPipe);
          renderPass.setBindGroup(0, bg0);
          renderPass.setBindGroup(1, this._bg1);
          bound = true;
        }
        renderPass.draw(3, s.count, 0, s.firstInstance);
      }
    }
    if (this.splashCount > 0 && hasImpacts) {
      renderPass.setPipeline(this.splashPipe);
      renderPass.setBindGroup(0, bg0);
      renderPass.setBindGroup(1, this._bg1);
      renderPass.draw(3, this.splashCount);
    }
    if (this.rockCount > 0 && this.rockAabb) {
      const ra = this.rockAabb;
      const inDist = !camPos || distSqPointToAabbXZ(camPos[0], camPos[2], ra[0], ra[2], ra[3], ra[5]) <= maxDistSq;
      const inFrust = !planes || aabbInFrustum(planes, ra[0], ra[1], ra[2], ra[3], ra[4], ra[5]);
      if (inDist && inFrust) {
        renderPass.setPipeline(this.rockPipe);
        renderPass.setBindGroup(0, bg0);
        renderPass.setBindGroup(1, this._bg1);
        renderPass.draw(3, this.rockCount);
      }
    }
  }

  dispose() {
    this.emitBuf.destroy();
    this.rockBuf.destroy();
  }
}
