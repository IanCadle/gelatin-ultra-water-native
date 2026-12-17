// Native WebGPU drifting underwater marine snow particulate (6000 camera-wrapping particles):
// Rendered as 1..4 px discs inside screen-space triangles.
// Encodes distance in alpha (0.0001..0.5) so UnderwaterPass fogs each speck at its exact distance.
import { WATER_UNIFORMS_WGSL } from './waterWgsl.js';

const BOX = 24;

export const MARINE_SNOW_WGSL = /* wgsl */`
${WATER_UNIFORMS_WGSL}

@group(0) @binding(0) var<uniform> u_w: WaterShared;
@group(0) @binding(1) var<storage, read> seeds: array<vec4f>;

struct SnowOut {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) col: vec3f,
  @location(2) dist: f32,
};

fn quadCorner(vi: u32) -> vec2f {
  var c = array<vec2f, 3>(
    vec2f(-1.7320508, -1.0),
    vec2f(1.7320508, -1.0),
    vec2f(0.0, 2.0)
  );
  return c[vi];
}

fn mod3(a: vec3f, b: f32) -> vec3f {
  return a - b * floor(a / b);
}

@vertex
fn vs_snow(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> SnowOut {
  let aSeed = seeds[ii].xyz;
  let t = u_w.camPosTime.w;
  let camPos = u_w.camPosTime.xyz;
  var p = aSeed * ${BOX.toFixed(1)} + vec3f(0.11, -0.03, 0.07) * t
        + 0.3 * sin(t * (0.3 + aSeed.yzx) + aSeed.zxy * 40.0);
  p = camPos + mod3(p - camPos + ${(BOX / 2).toFixed(1)}, ${BOX.toFixed(1)}) - ${(BOX / 2).toFixed(1)};

  let viewP = u_w.viewMat * vec4f(p, 1.0);
  if (-viewP.z < 0.4 || p.y > 0.0) {
    return SnowOut(vec4f(2.0, 2.0, 2.0, 1.0), vec2f(0.0), vec3f(0.0), 1.0);
  }
  let clip0 = u_w.projMat * viewP;
  let pxSize = clamp((0.004 + 0.01 * fract(aSeed.x * 91.7)) * u_w.sprayParams.w / -viewP.z, 1.0, 4.0);
  let corner = quadCorner(vi);
  let ndcOffset = corner * (pxSize / max(u_w.resolutionNearFar.xy, vec2f(1.0)));
  let clip = vec4f(clip0.xy + ndcOffset * clip0.w, clip0.z, clip0.w);
  // Suspended grains reflect a broader spectrum than the water itself.
  // Filter the incident light by depth. The pass after this one handles
  // the separate path from the grain to the camera.
  let tint = mix(u_w.scatterGlint.xyz, vec3f(u_w.scatterGlint.y), .78);
  let light = u_w.sunColorFloatBias.xyz * max(u_w.sunDirBias.y, 0.0) + vec3f(1.0);
  let col = tint * light * exp(u_w.absorptionSkyLod.xyz * p.y) * 4.0 * (0.4 + fract(aSeed.y * 37.1));
  return SnowOut(clip, corner, col, length(viewP.xyz));
}

@fragment
fn fs_snow(i: SnowOut) -> @location(0) vec4f {
  let r2 = dot(i.uv, i.uv);
  if (r2 > 1.0) { discard; }
  // Slightly brighter centre with unit mean energy over the disc.
  // Alpha in (0.0001..0.5) signals underwater marine snow with exact distance encoded as a * 100.0
  return vec4f(i.col * (1.28 - .56 * r2), clamp(i.dist * 0.01, 0.0001, 0.5));
}
`;

export class MarineSnow {
  constructor(device, sharedBuf, count = 6000) {
    this.device = device;
    this.count = count;
    this.visible = false;

    const data = new Float32Array(count * 4);
    let s = 3;
    const next = () => (s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296;
    for (let i = 0; i < count; i++) {
      data[i * 4] = next();
      data[i * 4 + 1] = next();
      data[i * 4 + 2] = next();
      data[i * 4 + 3] = 0;
    }
    this.seedBuf = device.createBuffer({ size: data.byteLength, usage: GPUBufferUsage.STORAGE | GPUBufferUsage.COPY_DST });
    device.queue.writeBuffer(this.seedBuf, 0, data);

    const bgl = device.createBindGroupLayout({
      entries: [
        { binding: 0, visibility: GPUShaderStage.VERTEX, buffer: { type: 'uniform' } },
        { binding: 1, visibility: GPUShaderStage.VERTEX, buffer: { type: 'read-only-storage' } },
      ],
    });
    const mod = device.createShaderModule({ code: MARINE_SNOW_WGSL });
    this.pipeline = device.createRenderPipeline({
      layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
      vertex: { module: mod, entryPoint: 'vs_snow' },
      fragment: { module: mod, entryPoint: 'fs_snow', targets: [{ format: 'rgba16float' }] },
      primitive: { topology: 'triangle-list', cullMode: 'none' },
      depthStencil: { format: 'depth32float', depthWriteEnabled: true, depthCompare: 'greater-equal' },
      multisample: { count: 1 },
    });
    this.bg = device.createBindGroup({
      layout: bgl,
      entries: [
        { binding: 0, resource: { buffer: sharedBuf } },
        { binding: 1, resource: { buffer: this.seedBuf } },
      ],
    });
  }

  draw(renderPass) {
    if (!this.visible) return;
    renderPass.setPipeline(this.pipeline);
    renderPass.setBindGroup(0, this.bg);
    renderPass.draw(3, this.count);
  }

  dispose() {
    this.seedBuf.destroy();
  }
}
