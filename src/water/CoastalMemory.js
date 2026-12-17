import { uploadTexture } from '@gelatin/engine/compute';
import { f32ToF16Array } from '../engine/mipgen.js';
import { aabbInFrustum, extractFrustumPlanesRZ } from '../engine/frustum.js';
import { WATER_UNIFORMS_WGSL, SHORE_FUNCS_WGSL, SWASH_FUNCS_WGSL, SHORE_WAVES_WGSL } from './waterWgsl.js';

// A fixed world-space tile surrounds the jetty. Global beach distance and
// eikonal travel time remain continuous through this finer obstacle field.
const SIZE = 256, EXTENT = 64, HZ = 60;
const CX = 0, CZ = 144, HALF = EXTENT / 2;
const METRES_PER_CELL = EXTENT / SIZE;
const PILE_RADIUS = 0.2;
const MAX_TICKS = 6, FAR = 250;
const LIFETIMES = [0.44, 3.25, 8, 0.19];

// E-folding times in seconds for whitewater, remnants, wet sand and spray.
export function coastalDecay(dt) {
  return LIFETIMES.map(seconds => Math.exp(-dt / seconds));
}

// Bilinear read of the same global eikonal direction used in shoreDir().
function directionAt(shore, x, z, dir) {
  const { size, extent, travelData } = shore;
  const gx = (x / extent + 0.5) * size - 0.5;
  const gz = (z / extent + 0.5) * size - 0.5;
  const i = Math.floor(gx), j = Math.floor(gz);
  const t = gx - i, s = gz - j;
  for (let c = 0; c < 2; c++) {
    const a = 4 * (i + size * j) + 1 + c, b = a + 4 * size;
    dir[c] = (1 - s) * ((1 - t) * travelData[a] + t * travelData[a + 4])
           + s * ((1 - t) * travelData[b] + t * travelData[b + 4]);
  }
  const len = Math.sqrt(dir[0] ** 2 + dir[1] ** 2);
  if (len > 0.5) { dir[0] /= len; dir[1] /= len; }
  else { dir[0] = 0; dir[1] = -1; }
}

function packCircles(footprints) {
  const near = footprints.filter(({ x, z, r }) =>
    Math.max(Math.abs(x - CX), Math.abs(z - CZ)) < HALF + r + 18);
  const obstacles = new Float32Array(Math.max(1, near.length) * 4);
  near.forEach(({ x, z, r }, i) => obstacles.set([x, z, r, 0], i * 4));
  return { near, obstacles };
}

// A separate obstruction distance is essential. Cutting pilings out of the
// beach SDF would start a new run-up cycle at each one. Store the nearest
// pile index as well, to clip backtraces against sub-texel silhouettes.
// The generic circle SDF in Y is retained for CPU callers. Only pilings
// contribute to Z/W in the cove, since rocks have a mesh-derived GPU field.
export function bakeContactTile(heightFn, footprints, shore) {
  const { near, obstacles } = packCircles(footprints);
  // The worker can start before the renderer builds terrain. Check that the
  // same obstacles were actually instantiated, including their index order.
  const baked = shore.contact;
  if (baked && baked.obstacles.length === obstacles.length &&
      obstacles.every((value, i) => value === baked.obstacles[i])) return baked;
  const data = new Float32Array(SIZE * SIZE * 4);
  const dir = [0, -1];
  const hasPiles = near.some(a => Math.abs(a.r - PILE_RADIUS) < 0.0001);
  for (let j = 0; j < SIZE; j++) for (let i = 0; i < SIZE; i++) {
    const x = CX - HALF + (i + 0.5) * METRES_PER_CELL;
    const z = CZ - HALF + (j + 0.5) * METRES_PER_CELL;
    directionAt(shore, x, z, dir);
    let nearest = 0, sdf = EXTENT, pileDistance = EXTENT, lee = 0;
    for (let n = 0; n < near.length; n++) {
      const a = near[n], dx = x - a.x, dz = z - a.z;
      const d = Math.sqrt(dx * dx + dz * dz) - a.r;
      sdf = Math.min(sdf, d);
      if (hasPiles && Math.abs(a.r - PILE_RADIUS) >= 0.0001) continue;
      if (d < pileDistance) { pileDistance = d; nearest = n; }
      const along = dx * dir[0] + dz * dir[1];
      if (along <= 0 || along >= 18) continue;
      const across = Math.abs(dx * dir[1] - dz * dir[0]);
      const width = a.r + 0.17 * along;
      if (across >= width) continue;
      // The shadow closes quickly behind narrow posts.
      const reach = Math.min(18, 6 * a.r + 1.5);
      const strength = (1 - (across / width) ** 2) * Math.min(along / a.r, 1)
        * Math.max(0, 1 - along / reach) * Math.min(1, a.r + 0.34);
      lee = Math.max(lee, strength);
    }
    const k = (j * SIZE + i) * 4;
    data[k] = heightFn(x, z);
    data[k + 1] = sdf;
    data[k + 2] = lee;
    data[k + 3] = nearest;
  }
  return { data, obstacles };
}

// Both snapshots remain bound to static terrain bundles. Interpolating the
// last two completed ticks adds a single tick of lag, without predicting crests.
// Channels are fast foam, residual foam, stationary moisture, and a signed
// obstacle response (positive splash at the face, negative shelter in the lee).
export function coastalSampleWGSL(binding) {
  return /* wgsl */`
@group(0) @binding(${binding}) var coveHistory: texture_2d_array<f32>;

fn coastalSample(xz: vec2f) -> vec4f {
  let delta = xz - vec2f(${CX}.0, ${CZ}.0);
  let radius = max(abs(delta.x), abs(delta.y));
  if (radius >= ${HALF}.0) { return vec4f(0.0); }
  let uv = delta * (1.0 / ${EXTENT}.0) + 0.5;
  let tick = u_w.camPosTime.w * ${HZ}.0;
  // At an even tick the preceding snapshot is odd. Over this interval
  // move from the odd layer to the newly completed even layer, then reverse.
  let oddWeight = abs(fract(tick * 0.5) * 2.0 - 1.0);
  let seam = 1.0 - smoothstep(${HALF - 4}.0, ${HALF}.0, radius);
  let toEye = u_w.camPosTime.xyz - vec3f(${CX}.0, 0.0, ${CZ}.0);
  let fade = 1.0 - smoothstep(${(FAR - 40) ** 2}.0, ${FAR ** 2}.0, dot(toEye, toEye));
  if (fade == 0.0) { return vec4f(0.0); }
  // Exact tick endpoints have just one contributor. Never snap a
  // fractional interval, including one very close to a tick boundary.
  if (oddWeight == 0.0 || oddWeight == 1.0) {
    return textureSampleLevel(coveHistory, linClampSmp, uv, i32(oddWeight), 0.0) * (seam * fade);
  }
  let even = textureSampleLevel(coveHistory, linClampSmp, uv, 0, 0.0);
  let odd = textureSampleLevel(coveHistory, linClampSmp, uv, 1, 0.0);
  return mix(even, odd, oddWeight) * (seam * fade);
}
`;
}

export function createCoastalHistory(device) {
  return device.createTexture({
    label: 'uw-cove-history',
    size: [SIZE, SIZE, 2], format: 'rgba16float',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
  });
}

// Only the time source changes for a fixed substep. Use the same delayed
// phase, breaking criteria, swash, and wave groups as the visible surface.
const fixedShore = (SHORE_FUNCS_WGSL + SWASH_FUNCS_WGSL + SHORE_WAVES_WGSL)
  .replaceAll('u_w.camPosTime.w', 'u_tick.x');

export const COASTAL_MEMORY_WGSL = /* wgsl */`
${WATER_UNIFORMS_WGSL}
@group(0) @binding(0) var<uniform> u_w: WaterShared;
@group(0) @binding(1) var<uniform> u_tick: vec4f;
@group(0) @binding(2) var linClampSmp: sampler;
@group(0) @binding(3) var shoreTex: texture_2d<f32>;
@group(0) @binding(4) var travelTex: texture_2d<f32>;
@group(0) @binding(5) var surfTex: texture_2d<f32>;
@group(0) @binding(6) var detailTex: texture_2d<f32>;
@group(0) @binding(7) var<storage, read> circles: array<vec4f>;
@group(0) @binding(8) var prevTex: texture_2d<f32>;
@group(0) @binding(9) var nextTex: texture_storage_2d<rgba16float, write>;
@group(0) @binding(10) var rockField: texture_2d_array<f32>;
${fixedShore}

@compute @workgroup_size(8, 8)
fn cs_coastal_memory(@builtin(global_invocation_id) gid: vec3u) {
  let pixel = vec2i(gid.xy);
  let detail = textureLoad(detailTex, pixel, 0);
  let bed = detail.x;
  let uv = (vec2f(gid.xy) + 0.5) / ${SIZE}.0;
  let xz = (uv - 0.5) * ${EXTENT}.0 + vec2f(${CX}.0, ${CZ}.0);
  let rock = textureLoad(rockField, pixel, 1, 0);
  let obstacle = circles[u32(detail.w)];
  let radial = xz - obstacle.xy;
  let radius = obstacle.z;
  let pile = abs(radius - ${PILE_RADIUS}) < 0.0001;
  let pileGap = select(${EXTENT}.0, length(radial) - radius, pile);
  let sdf = min(rock.z, pileGap);
  let lee = max(rock.w, select(0.0, detail.z, pile));
  if (u_tick.z == 0.0 || sdf < 0.0 || bed > 1.75) {
    textureStore(nextTex, pixel, vec4f(0.0));
    return;
  }
  let sh = shoreSample(xz);
  let edgeDist = ${HALF}.0 * max(abs(2.0 * uv.x - 1.0), abs(2.0 * uv.y - 1.0));
  let extraDistance = textureLoad(rockField, pixel, 3, 0).x * (1.0 - smoothstep(${HALF - 4}.0, ${HALF}.0, edgeDist));
  let omega = sqrt(9.81 * TWO_PI / u_w.shoreWave.y) * u_w.shoreWave.z;
  // The speed of the wave uses the shared coarse bed. Resolve the actual
  // wet edge against the fine bed sampled at this cell's centre.
  let noisePhase = shoreNoisePhase(xz) - omega * extraDistance * inverseSqrt(9.81 * clamp(-sh.x, 0.65, 14.0));
  let wave = shoreWavesWithSurf(xz, sh, surfSample(xz), noisePhase, shoreGroup(xz), 0.0);
  let sw = swashWithPhase(xz, noisePhase);
  let phase = wave.wave0.w;
  let compression = smoothstep(0.35, 0.98, cos(phase));
  let shallow = 1.0 - smoothstep(1.4, 3.8, -bed);
  let power = smoothstep(0.025, 0.25, wave.wave0.x);
  let wall = 1.0 - smoothstep(0.0, 1.05, sdf);
  // Keep the filtered magnitude. Where two rock normals cancel there
  // is no single wall to redirect the flow or produce a spray impulse.
  let normal = select(rock.xy, radial / max(length(radial), 0.0001), pileGap < rock.z);
  let face = max(0.0, -dot(normal, sw.dir)) * wall;
  let level = sw.R * (1.0 - 0.87 * lee) * swashLevel(sw.s);
  let wet = smoothstep(-0.035, 0.025, level - bed);
  let film = wet * smoothstep(0.01, 0.08, sw.R);
  let edge = film * (1.0 - smoothstep(0.02, 0.18, level - bed));
  let collision = face * max(power * compression, edge) * (1.0 - lee);
  let white = clamp(max(wave.foam * (0.75 + 0.35 * compression), wave.lip)
      * shallow * (1.0 - lee) + collision * 0.9 + edge * 0.45, 0.0, 1.0);
  // A shared incoming direction keeps the patch length stationary over
  // long sessions. The actual transport below still follows local currents.
  let patches = vnoise(xz * 0.84 - u_w.shoreParams.zw * (u_tick.x * 0.42));
  let remnant = white * (0.24 + 0.76 * smoothstep(0.13, 0.86, patches));

  // Semi-Lagrangian backtrace. The front splits around impermeable walls.
  // Where the backtrace intersects even a thin pile, retain the local cell
  // rather than importing foam from the far side. Wetness never advects.
  let shoreSpeed = 0.22 + 1.55 * compression * power;
  // Time derivative of the rendered swash excursion. At the crest
  // both branches reach zero, then the remnants flow back downhill.
  let speedScale = omega * min(1.3, 2.6 * u_w.shoreWave.x) * 0.25;
  let runRate = select(-sin((sw.s - 0.3) / 0.7 * 1.5708) / 0.7,
                        cos(sw.s / 0.3 * 1.5708) / 0.3, sw.s < 0.3);
  let runSpeed = clamp(speedScale * runRate, -1.77, 1.77) * film;
  let speed = mix(shoreSpeed, runSpeed, smoothstep(-0.42, -0.12, bed));
  let flow = sw.dir * (speed * (1.0 - 0.8 * lee));
  var stepBack = (flow - normal * dot(flow, normal) * wall) / ${HZ}.0;
  // At 60 Hz the longest step is under 3 cm. Conservatively stop if
  // the signed distance cannot guarantee a clear path to the source.
  if (rock.z * rock.z < dot(stepBack, stepBack)) { stepBack = vec2f(0.0); }
  if (pileGap < 1.05) {
    let along = clamp(dot(radial, stepBack) / max(dot(stepBack, stepBack), 1e-10), 0.0, 1.0);
    let d = radial - stepBack * along;
    if (dot(d, d) < radius * radius) { stepBack = vec2f(0.0); }
  }
  let old = textureSampleLevel(prevTex, linClampSmp, uv - stepBack / ${EXTENT}.0, 0.0);
  let stationary = textureLoad(prevTex, pixel, 0);
  let decay = vec4f(${coastalDecay(1 / HZ).join(', ')});
  let history = vec4f(old.xy, stationary.z, max(stationary.w, 0.0)) * decay * u_tick.y;
  let result = max(history, vec4f(white, remnant, film, collision));
  // Receding water leaves stationary moisture, never airborne splash
  // or floating foam stranded on the exposed beach.
  textureStore(nextTex, pixel, vec4f(result.xy * wet, result.z, result.w * wet - 0.8 * lee));
}
`;

export class CoastalMemory {
  constructor(device, sharedBuf, shore, samplers, heightFn, footprints) {
    this.device = device;
    this.enabled = true;
    this.hasData = false;
    this.planes = new Float32Array(24);
    this.reset();

    const { data, obstacles } = bakeContactTile(heightFn, footprints, shore);
    this.detail = uploadTexture(device, {
      dimension: '2d', format: 'rgba16float', width: SIZE, height: SIZE,
      data: f32ToF16Array(data), label: 'uw-cove-contact',
    });
    this.circles = device.createBuffer({
      size: obstacles.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST,
      label: 'uw-cove-circles',
    });
    device.queue.writeBuffer(this.circles, 0, obstacles);

    // Catch-up dispatches share a single upload. Each dispatch must see its
    // own tick time, even when multiple steps land in one command buffer.
    const stride = Math.max(16, device.limits?.minUniformBufferOffsetAlignment ?? 256);
    this.times = new Float32Array(MAX_TICKS * stride / 4);
    this.offsets = Uint32Array.from({ length: MAX_TICKS }, (_, i) => stride * i);
    this.clock = device.createBuffer({
      size: this.times.byteLength, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST,
      label: 'uw-cove-clock',
    });
    const visibility = GPUShaderStage.COMPUTE;
    const sampled = binding => ({ binding, visibility, texture: { sampleType: 'float' } });
    const layout = device.createBindGroupLayout({ entries: [
      { binding: 0, visibility, buffer: { type: 'uniform' } },
      { binding: 1, visibility, buffer: { type: 'uniform', hasDynamicOffset: true } },
      { binding: 2, visibility, sampler: { type: 'filtering' } },
      sampled(3), sampled(4), sampled(5), sampled(6),
      { binding: 7, visibility, buffer: { type: 'read-only-storage' } },
      sampled(8),
      { binding: 9, visibility, storageTexture: { access: 'write-only', format: 'rgba16float' } },
      { binding: 10, visibility, texture: { sampleType: 'float', viewDimension: '2d-array' } },
    ] });
    this.pipeline = device.createComputePipeline({
      label: 'uw-cove-memory',
      layout: device.createPipelineLayout({ bindGroupLayouts: [layout] }),
      compute: { module: device.createShaderModule({ code: COASTAL_MEMORY_WGSL }), entryPoint: 'cs_coastal_memory' },
    });
    const layers = [0, 1].map(baseArrayLayer => shore.historyTex.createView({
      dimension: '2d', baseArrayLayer, arrayLayerCount: 1,
    }));
    this.groups = layers.map((dst, i) => device.createBindGroup({ layout, entries: [
      { binding: 0, resource: { buffer: sharedBuf } },
      { binding: 1, resource: { buffer: this.clock, size: 16 } },
      { binding: 2, resource: samplers.linClamp },
      { binding: 3, resource: shore.texture },
      { binding: 4, resource: shore.travel },
      { binding: 5, resource: shore.surf },
      { binding: 6, resource: this.detail.view },
      { binding: 7, resource: { buffer: this.circles } },
      { binding: 8, resource: layers[1 - i] },
      { binding: 9, resource: dst },
      { binding: 10, resource: shore.rockField },
    ] }));
  }

  reset() { this.lastTick = null; }

  visible(cam) {
    const [x, y, z] = cam.eye;
    if ((x - CX) ** 2 + y * y + (z - CZ) ** 2 >= FAR ** 2) return false;
    extractFrustumPlanesRZ(cam.viewProjReversedZ, this.planes);
    return aabbInFrustum(this.planes, CX - HALF, -3, CZ - HALF, CX + HALF, 4, CZ + HALF);
  }

  encode(pass, time, cam) {
    if (!this.enabled && !this.hasData) return 0;
    if (this.enabled && !this.visible(cam)) { this.reset(); return 0; }
    const tick = Math.floor(time * HZ + 1e-7);
    const gap = tick - this.lastTick;
    // On a cut, a long stall or re-entry, seed both layers from the current
    // wave train. Don't replay the full history or sample an old scene.
    const init = !this.enabled || this.lastTick === null || gap < 0 || gap > MAX_TICKS;
    const steps = init ? 2 : gap;
    if (steps === 0) return 0;
    const start = tick - steps + 1;
    for (let i = 0; i < steps; i++) {
      const k = this.offsets[i] / 4;
      this.times[k] = (Math.max(start + i, 0) / HZ) % 3600;
      this.times[k + 1] = init && i === 0 ? 0 : 1;
      this.times[k + 2] = this.enabled ? 1 : 0;
    }
    this.device.queue.writeBuffer(this.clock, 0, this.times.buffer, 0, this.offsets[steps - 1] + 16);
    pass.setPipeline(this.pipeline);
    for (let i = 0; i < steps; i++) {
      pass.setBindGroup(0, this.groups[(start + i) & 1], this.offsets, i, 1);
      pass.dispatchWorkgroups(SIZE / 8, SIZE / 8);
    }
    this.hasData = this.enabled;
    this.lastTick = this.enabled ? tick : null;
    return steps;
  }

  dispose() {
    this.detail.dispose();
    this.circles.destroy();
    this.clock.destroy();
  }
}
