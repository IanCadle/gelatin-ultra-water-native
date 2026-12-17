import { LIT_WATER_WGSL, SHADOW_SAMPLING_WGSL } from './waterWgsl.js';
import { f32ToF16Array } from '../engine/mipgen.js';
import { riverCenter, riverHalfWidth } from '../scene/valley.js';
import { LIP_BED } from '../scene/headwaters.js';
import { bakeRiverField } from './riverField.js';
import { FALL_LIP_WGSL, POOL_COLUMNS, POOL_WAVE_WGSL } from './Falls.js';
import { aabbInFrustum } from '../engine/frustum.js';

// Keep the crest mesh inside the river corridor. 25 cm near the cataract,
// gradually stretching cells beyond the two viewpoints. No vertex buffer.
const COLS = POOL_COLUMNS, ROWS = 512;
function gridIndices() {
  const out = new Uint32Array(COLS * ROWS * 6);
  let n = 0;
  for (let j = 0; j < ROWS; j++) for (let i = 0; i < COLS; i++) {
    const a = j * (COLS + 1) + i, b = a + COLS + 1;
    out[n++] = a; out[n++] = b; out[n++] = a + 1;
    out[n++] = b; out[n++] = b + 1; out[n++] = a + 1;
  }
  return out;
}

export const RIVER_WGSL = /* wgsl */`
${LIT_WATER_WGSL}
@group(0) @binding(0) var<uniform> u_w: WaterShared;
@group(0) @binding(1) var repeatSmp: sampler;
@group(0) @binding(2) var clampSmp: sampler;
@group(0) @binding(3) var cmpSmp: sampler_comparison;
@group(0) @binding(4) var flowField: texture_2d<f32>;
@group(0) @binding(5) var slopes: texture_2d_array<f32>;
@group(0) @binding(6) var foamTex: texture_2d<f32>;
@group(0) @binding(7) var skyCube: texture_cube<f32>;
@group(0) @binding(8) var sunShadowTex: texture_depth_2d;
@group(0) @binding(9) var floatShadowTex: texture_depth_2d;
@group(1) @binding(0) var sceneTex: texture_2d<f32>;
@group(1) @binding(1) var depthTex: texture_depth_2d;
@group(1) @binding(2) var reflTex: texture_2d<f32>;
${SHADOW_SAMPLING_WGSL}
${FALL_LIP_WGSL}
${POOL_WAVE_WGSL}

struct RiverVertex {
  @builtin(position) clip: vec4f,
  @location(0) wp: vec3f,
  @location(1) tilt: vec2f,
  @location(2) current: vec4f,
  @location(3) travel: vec2f,
};
fn field(p: vec2f) -> vec4f {
  let f = textureSampleLevel(flowField, clampSmp, riverUV(p), 0.0);
  return mix(f, vec4f(0.0, 1.3, 6.0, 0.1), smoothstep(115.0, 121.0, p.y));
}

@vertex fn vs(@builtin(vertex_index) index: u32) -> RiverVertex {
  let row = f32(index / ${COLS + 1}u);
  let z = row * POOL_STEP + max(row - 416.0, 0.0);
  let along = max(z - 20.0, 0.0);
  let centre = 6.0 * sin(along * 0.105) + 4.0 * sin(along * 0.053);
  let width = mix(POOL_RADIUS, 12.0, smoothstep(20.0, 34.0, z));
  let x = centre + width * (f32(index % ${COLS + 1}u) / POOL_MID - 1.0);
  let p = vec2f(x,z);
  let wave = poolWave(p, field(p), u_w.camPosTime.w);
  var o: RiverVertex;
  o.wp = vec3f(x, wave.x, z);
  o.tilt = wave.yz;
  o.clip = u_w.viewProj * vec4f(o.wp,1.0);
  return o;
}

fn depth(uv: vec2f) -> f32 {
  let res = u_w.resolutionNearFar;
  let px = clamp(vec2i(uv * res.xy), vec2i(0), vec2i(res.xy) - 1);
  return linearDepthRZ(textureLoad(depthTex, px, 0), res.z, res.w);
}

// The elevated channel shares the pool's refracted scene, shadow and wave
// maps. Longitudinal texture coordinates are elapsed travel time, so white
// streaks lengthen down a chute and gather at its foot.
@vertex fn vs_upper(@location(0) base: vec3f, @location(1) crossTime: vec2f,
                    @location(2) flow: vec3f) -> RiverVertex {
  let time = u_w.camPosTime.w;
  let x = base.x;
  let z = base.z;
  let across = crossTime.x;
  let grade = flow.x;
  let speed = 2.0 + 4.6 * smoothstep(0.06, 1.55, grade);
  let launch = time - crossTime.y;
  let height = fallLip(x, launch);
  let lip = 1.0 - smoothstep(0.0, 0.96, -z);
  let thread = sin(across * 21.0 + 1.2 * sin(z * 2.2 + 4.2 * across));
  let phase = (crossTime.y - time) * 7.1 + 3.2 * across;
  let wave = 0.043 * sin(phase) + 0.024 * cos(2.5 * phase + 2.3 * x);
  let roller = (0.038 * thread + 0.09 * sin(3.1 * z + 2.5 * across - time)) * flow.z;
  var o: RiverVertex;
  o.wp = vec3f(x, mix(base.y + wave + roller, height, lip), z);
  o.clip = u_w.viewProj * vec4f(o.wp, 1.0);
  o.tilt = vec2f(flow.y + 0.044 * cos(phase) + 0.057 * thread, -grade + 0.13 * cos(phase));
  if (lip > 0.0) {
    // Follow the ridges of the same water leaving the sill. A flat normal
    // here produced an unbroken strip of sky when looking downstream.
    o.tilt = mix(o.tilt, lipSlope(x, launch), lip);
  }
  // The UV clock already contains lateral advection on the upper mesh.
  // The fragment uses speed for froth and surface contact.
  o.current = vec4f(0.0, speed, 1.0,
    clamp(flow.z * (1.0 + 0.22 * thread) + (0.39 + 0.23 * thread) *
          (1.0 - smoothstep(0.0, 2.12, -z)), 0.0, 1.0));
  o.travel = crossTime;
  return o;
}

fn shadeRiver(i: RiverVertex, upper: bool) -> vec4f {
  let p = i.wp.xz;
  var f = i.current;
  if (!upper) { f = field(p); }
  let t = u_w.camPosTime.w;
  let eye = u_w.camPosTime.xyz - i.wp;
  let dist = length(eye);
  let V = eye / dist;
  var dx = dpdx(p); var dy = dpdy(p);
  // Overlapping phases hide the reset of each advected patch. Keep the
  // sample footprint continuous at the wrap and through narrow eddies.
  let a = fract(t / 2.8 + 0.052 * p.x + 0.031 * p.y);
  let b = fract(a + 0.5);
  let w = smoothstep(0.0, 1.0, abs(a * 2.0 - 1.0));
  var p0 = p - f.xy * (a - 0.5) * 2.8;
  var p1 = p - f.xy * (b - 0.5) * 2.8 + vec2f(2.73, 3.62);
  var dx1 = dx; var dy1 = dy;
  if (upper) {
    let s = i.travel;
    let shear = s.x * s.x * 0.64 + 0.075 * sin(6.1 * s.x + p.y);
    p0 = vec2f(s.x * 5.1, (s.y - t) * 2.8 + shear);
    p1 = vec2f(s.x * 3.4 + 0.37, (s.y - t) * 1.83 + 1.8 * shear);
    dx = dpdx(p0);
    dy = dpdy(p0);
    dx1 = dpdx(p1);
    dy1 = dpdy(p1);
  }
  let large = mix(textureSampleGrad(slopes, repeatSmp, p0 / 12.0, 2, dx / 12.0, dy / 12.0).xy,
                  textureSampleGrad(slopes, repeatSmp, p1 / 12.0, 2, dx1 / 12.0, dy1 / 12.0).xy, w);
  let small = mix(textureSampleGrad(slopes, repeatSmp, p0 / 2.1, 3, dx / 2.1, dy / 2.1).xy,
                  textureSampleGrad(slopes, repeatSmp, p1 / 2.1, 3, dx1 / 2.1, dy1 / 2.1).xy, w);
  let froth = mix(textureSampleGrad(foamTex, repeatSmp, p0 * 0.14, dx * 0.14, dy * 0.14),
                  textureSampleGrad(foamTex, repeatSmp, p1 * 0.14, dx1 * 0.14, dy1 * 0.14), w);
  let Q = vec2f(max(abs(p.x) - 3.1, 0.0), p.y - 3.65);
  let plume = select(1.0 - smoothstep(0.15, 5.3, length(Q) + 1.25 * (froth.g - 0.5)), f.w, upper);
  let mixing = max(f.w, plume);
  var slope = i.tilt + (large + small * 0.82) * (0.27 + 0.64 * mixing) + (froth.ba - 0.5) * mixing * 0.72;
  var lace = froth.r * 0.69 + froth.g * 0.31;
  var openness = 0.0;
  var entrainment = 1.0;
  let rapid = smoothstep(2.35, 4.85, f.y);
  if (upper) {
    // Use one advected streak map for the narrow ridges in the clear
    // water as well as the foam carried through them over the brink.
    let stretch = vec2f(.91, .19);
    // Bend and bunch the streaks on steep drops. Warp a bounded offset,
    // never the running clock, so a change of grade cannot shear the UVs
    // further apart over time. Include that distortion in the mip footprint.
    let drift = rapid * (.16 * large + .055 * small + .064 * (froth.gr - .5));
    let streaks = textureSampleGrad(foamTex, repeatSmp, p0 * stretch + .037 * froth.ba + drift,
                                   dx * stretch + dpdx(drift), dy * stretch + dpdy(drift));
    slope += (streaks.ba - 0.5) * vec2f(.31, .11) * (.45 + .55 * mixing);
    let strands = .68 * streaks.r + .32 * streaks.g;
    openness = smoothstep(.31, .69, mix(strands, froth.g, .32 * rapid));
    lace = mix(lace, strands, .38 - .14 * rapid);
    // A several-metre plume must still have small, clear holes in it.
    // Use the same travel clock at a shorter wavelength on steep drops.
    if (rapid > 0.0) {
      let scale = vec2f(1.67, 1.34);
      let cells = textureSampleGrad(foamTex, repeatSmp, p0 * scale + .6 * drift, dx * scale, dy * scale);
      let pores = smoothstep(.18, .68, .72 * cells.r + .28 * cells.g);
      entrainment = mix(1.0, .38 + .62 * pores, rapid);
      lace = mix(lace, cells.r, .32 * rapid);
    }
  }
  let N = normalize(vec3f(-slope.x, 1.0, -slope.y));
  let uv = i.clip.xy / u_w.resolutionNearFar.xy;
  let ns = (u_w.viewMat * vec4f(N.x,0.0,N.z,0.0)).xy * vec2f(1.0,-1.0);
  let wd = linearDepthRZ(i.clip.z, u_w.resolutionNearFar.z, u_w.resolutionNearFar.w);
  let sd = depth(uv);
  let cosV = max(dot(-V, u_w.camFwdSide.xyz), 0.05);
  let path = max(sd - wd, 0.0) / cosV;
  let ruv = uv + ns * u_w.opticsParams.y * min(path * 0.48, 0.69);
  let rd = depth(ruv);
  let keep = smoothstep(wd, wd + 0.28, rd) * (1.0 - smoothstep(0.35 + path * 0.3, 0.86 + path, abs(rd - sd)));
  let bed = textureSampleLevel(sceneTex, clampSmp, mix(uv, ruv, keep), 0.0).rgb;
  let thick = mix(path, max(rd - wd, 0.0) / cosV, keep);
  let L = u_w.sunDirBias.xyz;
  let sun = u_w.sunColorFloatBias.xyz;
  let direct = sun * sampleCombinedShadow(i.wp);
  let sky = textureSampleLevel(skyCube, clampSmp, vec3f(0,1,0), u_w.absorptionSkyLod.w).rgb;
  let light = sky + direct * max(L.y,0.0);
  let tr = exp(-u_w.absorptionSkyLod.xyz * thick);
  let tint = u_w.scatterGlint.xyz * vec3f(1.6,1.42,1.13) * (light + 0.12 * sun);
  var body = bed * tr + tint * (1.0 - tr);
  if (upper && p.y > -3.2) {
    // Behind the sill the depth texture suddenly sees the plunge pool
    // sixteen metres below. Transition from the submerged bed to the
    // transmitted colour of the falling sheet before that depth break.
    // -V.z is the downstream component of the incident ray.
    let lip = 1.0 - smoothstep(0.0, 3.2, -p.y);
    // Project this wave vertex onto the bed plane. The transmitted bed
    // must be fully faded before the ray clears its downstream edge.
    // Vary the start of the fade, keeping the far side of it opaque.
    let toBed = max(0.0, i.wp.y - ${LIP_BED}) * max(0.0, -V.z) / max(.12, V.y);
    let exitDist = -p.y - toBed;
    let crest = (1.0 - smoothstep(.06, .82 + .48 * froth.g, exitDist))
              * (1.0 - smoothstep(2.42, 3.2, -p.y));
    let blend = mix(lip * lip, 1.0, crest) * smoothstep(0.03,0.55,path);
    let sheet = tint * (0.41 + 0.49 * froth.g + 0.29 * froth.r + 0.34 * (openness - 0.5));
    body = mix(body, sheet, blend);
  }
  let aerated = mixing * (0.38 + 0.62 * froth.g) * smoothstep(0.0,0.28,path);
  body = mix(body, vec3f(0.12,0.36,0.34) * light, aerated * 0.74);

  let R = reflect(-V,N);
  var refl = textureSampleLevel(skyCube, clampSmp, vec3f(R.x,max(0.0,R.y),R.z), 1.0 + mixing * 2.0).rgb;
  // The planar camera is mirrored in the pool at y=0. It cannot describe
  // the upper channel, which instead reflects the sky and shaded gorge.
  if (upper) {
    let visibleSky = smoothstep(0.18, 0.63, R.y - 0.31 * abs(R.x));
    refl = mix(sky * vec3f(0.088,0.135,0.113), refl, visibleSky);
  } else if (u_w.underFlags.w > 0.5) {
    let pc = u_w.reflMatrix * vec4f(p.x,0.0,p.y,1.0);
    let puv = pc.xy / max(abs(pc.w),1e-5) + ns * u_w.opticsParams.z * 1.52;
    let planar = textureSampleLevel(reflTex, clampSmp, puv, 0.45 + mixing * 2.1) * planarFade(u_w.camPosTime.y);
    refl = planar.rgb + refl * (1.0 - planar.a);
  }
  let ndv = clamp(dot(N,V),0.0,1.0);
  // The broad sky reflection and the sun have different incident angles.
  // Use the same Gelatin dielectric response as the sea. Filter unresolved
  // broken surfaces to keep subpixel glints stable as the current moves.
  let waterF0 = vec3f(0.0204);
  let F = fSch(ndv, waterF0).x;
  let nx = dpdx(N); let ny = dpdy(N);
  let rough = max(0.017, u_w.opticsParams.x) + 0.06 * mixing;
  let alpha = sqrt(rough * rough + min(.07, .2 * (dot(nx,nx) + dot(ny,ny))));
  let H = safeNormalize(L + V, N);
  let nl = max(dot(N,L), 0.0);
  let spec = dGgx(clamp(dot(H,N), 0.0, 1.0), alpha) * vGgx(ndv, nl, alpha) * nl;
  let sparkle = min(1.25, fSch(dot(V,H), waterF0).x * spec);
  var col = mix(body,refl,F) + direct * sparkle * u_w.scatterGlint.w;

  let speed = length(f.xy);
  let contact = (1.0 - smoothstep(0.04,0.52,path)) * smoothstep(0.06,0.5,speed);
  let wake = smoothstep(0.23,0.8,f.w);
  var air: f32;
  if (upper) {
    // Separate strands of glassy water survive between the foamy ones.
    // Carry the pattern downstream with the same clock as the rollers.
    let strand = sin(12.4 * p0.x + 1.3 * sin(3.7 * p0.x + .84 * p0.y));
    // The froth stretches along the flow over each steep step. Narrow,
    // irregular windows of clear water interrupt the sunlit white sheets.
    let ribbons = 1.0 - mix(.26, .43, rapid) * (1.0 - openness);
    let churn = mix(.16 * strand, .24 * (openness - .5), rapid);
    air = clamp(mixing * (.53 + .61 * froth.g + churn) * ribbons + contact * (.21 + .31 * openness), 0.0,1.0);
  } else {
    // The fastest current wraps the rock shoulders. Let clear channels
    // reach the stone in the slower eddies, without losing the plume.
    let drive = smoothstep(.4, 2.1, speed);
    let surge = smoothstep(.31, .71, lace + .12 * drive);
    // The flow field contains both obstacle proximity and downstream
    // turbulence in f.w. Avoid counting the same contact twice at the edge.
    let shelter = (1.0 - drive) * (1.0 - smoothstep(.0, .65, f.z));
    air = clamp(.86 * plume + (.59 - .26 * shelter) * wake + contact * (.06 + .29 * surge), 0.0, 1.0);
  }
  let filaments = smoothstep(0.74,0.95,lace + 0.14 * mixing) * smoothstep(0.34,1.7,speed);
  let cover = max(smoothstep(0.88 - 0.72 * air, 1.12 - 0.67 * air, lace) * air, 0.32 * filaments);
  let white = u_w.foamTintCaustic.xyz * (sky + direct * (0.32 + 0.68 * max(dot(N,L),0.0)))
    * (0.62 + 0.48 * froth.g) * select(1.0, .56, upper);
  col = mix(col,white,cover * entrainment * smoothstep(0.0,0.065,path));
  if (upper) {
    let q = vec2f(p.x, i.travel.y - t);
    let qx = dpdx(q);
    let qy = dpdy(q);
    if (p.y > -1.15) {
      let normal = normalize(vec3f(-i.tilt.x, 1.0, -i.tilt.y));
      let crestColor = brinkColor(q, qx, qy, i.clip, normal, V, sky, direct, repeatSmp, clampSmp);
      col = mix(col, crestColor, 1.0 - smoothstep(.0, 1.15, -p.y));
    }
  }
  let haze = marineLight(-V,L,sun,sky);
  return vec4f(mix(col,haze,marineMist(dist,u_w.opticsParams.w)),2.0);
}
@fragment fn fs(i: RiverVertex) -> @location(0) vec4f { return shadeRiver(i, false); }
@fragment fn fs_upper(i: RiverVertex) -> @location(0) vec4f { return shadeRiver(i, true); }
`;

export class RiverSurface {
  constructor(device, shared, ocean, sky, foam, shadows, samplers, valley) {
    this.device = device;
    const currents = bakeRiverField(valley.heightAt, riverCenter, riverHalfWidth, valley.rocks);
    this.field = device.createTexture({ label: 'River currents', size: [256, 512], format: 'rgba16float',
      usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.COPY_DST });
    device.queue.writeTexture({ texture: this.field }, f32ToF16Array(currents), { bytesPerRow: 256 * 8 }, [256, 512]);
    const grid = gridIndices();
    this.count = grid.length;
    this.index = device.createBuffer({ size: grid.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.index, 0, grid);
    const module = device.createShaderModule({ label: 'Current and pool optics', code: RIVER_WGSL });
    const F = GPUShaderStage.FRAGMENT, VF = GPUShaderStage.VERTEX | F;
    const tex = (binding, viewDimension = '2d', sampleType = 'float', visibility = F) =>
      ({ binding, visibility, texture: { viewDimension, sampleType } });
    this.layouts = [
      device.createBindGroupLayout({ entries: [
        { binding: 0, visibility: VF, buffer: { type: 'uniform' } },
        { binding: 1, visibility: F, sampler: { type: 'filtering' } },
        { binding: 2, visibility: VF, sampler: { type: 'filtering' } },
        { binding: 3, visibility: F, sampler: { type: 'comparison' } },
        tex(4, '2d', 'float', VF), tex(5, '2d-array'), tex(6), tex(7, 'cube'),
        tex(8, '2d', 'depth'), tex(9, '2d', 'depth'),
      ] }),
      device.createBindGroupLayout({ entries: [tex(0), tex(1, '2d', 'depth'), tex(2)] }),
    ];
    const descriptor = {
      label: 'River', layout: device.createPipelineLayout({ bindGroupLayouts: this.layouts }),
      vertex: { module, entryPoint: 'vs' },
      fragment: { module, entryPoint: 'fs', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list', cullMode: 'back' },
      depthStencil: { format: 'depth32float', depthCompare: 'greater-equal', depthWriteEnabled: true },
      multisample: { count: 1 },
    };
    this.pipe = device.createRenderPipeline(descriptor);
    const { vertices, indices } = valley.headwaters;
    this.upperCount = indices.length;
    this.upperVB = device.createBuffer({ label: 'Headwater bed profile', size: vertices.byteLength,
      usage: GPUBufferUsage.VERTEX | GPUBufferUsage.COPY_DST });
    this.upperIB = device.createBuffer({ label: 'Headwater indices', size: indices.byteLength,
      usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.upperVB, 0, vertices);
    device.queue.writeBuffer(this.upperIB, 0, indices);
    this.upperPipe = device.createRenderPipeline({ ...descriptor, label: 'Headwaters',
      vertex: { module, entryPoint: 'vs_upper', buffers: [{ arrayStride: 32, attributes: [
        { shaderLocation: 0, offset: 0, format: 'float32x3' },
        { shaderLocation: 1, offset: 12, format: 'float32x2' },
        { shaderLocation: 2, offset: 20, format: 'float32x3' },
      ] }] },
      fragment: { ...descriptor.fragment, entryPoint: 'fs_upper' },
    });
    this.fieldView = this.field.createView();
    this.fixed = this.group(0, [{ buffer: shared }, samplers.linRep, samplers.linClamp, samplers.cmp,
      this.fieldView, ocean.currentSlopeView, foam, sky.cube, shadows.sunDepthView, shadows.floatDepthView]);
  }

  group(slot, resources) {
    return this.device.createBindGroup({ layout: this.layouts[slot],
      entries: resources.map((resource, binding) => ({ resource, binding })) });
  }

  draw(pass, color, depth, reflection, planes) {
    if (color !== this.color || depth !== this.depth || reflection !== this.reflection) {
      this.frame = this.group(1, [color, depth, reflection]);
      this.color = color;
      this.depth = depth;
      this.reflection = reflection;
    }
    pass.setPipeline(this.pipe);
    pass.setBindGroup(0, this.fixed);
    pass.setBindGroup(1, this.frame);
    pass.setIndexBuffer(this.index, 'uint32');
    pass.drawIndexed(this.count);
    if (!planes || aabbInFrustum(planes, -25, 16, -224, 25, 80, 0)) {
      pass.setPipeline(this.upperPipe);
      pass.setVertexBuffer(0, this.upperVB);
      pass.setIndexBuffer(this.upperIB, 'uint16');
      pass.drawIndexed(this.upperCount);
    }
  }

  dispose() {
    this.field.destroy();
    this.fieldView = null;
    this.index.destroy();
    this.upperVB.destroy();
    this.upperIB.destroy();
    this.fixed = this.frame = this.color = this.depth = this.reflection = null;
  }
}
