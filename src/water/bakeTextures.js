// One-off startup WebGPU compute baker for tileable mipmapped Voronoi foam texture (512^2 RGBA8):
// R = lace pattern (coverage by erosion), G = whitewater billow height, BA = gradient per tile (0.5 + d/duv / 64).

export const FOAM_BAKE_WGSL = /* wgsl */`
@group(0) @binding(0) var dstTex: texture_storage_2d<rgba8unorm, write>;

fn hash22(p: vec2f) -> vec2f {
  var p3 = fract(vec3f(p.x, p.y, p.x) * vec3f(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

fn mod2(a: vec2f, b: f32) -> vec2f {
  return a - b * floor(a / b);
}

fn voronoi(p: vec2f, period: f32) -> vec2f {
  let i = floor(p);
  let f = fract(p);
  var f1 = 8.0;
  var f2 = 8.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let g = vec2f(f32(x), f32(y));
      let o = hash22(mod2(i + g, period));
      let d = length(g + o - f);
      if (d < f1) { f2 = f1; f1 = d; }
      else if (d < f2) { f2 = d; }
    }
  }
  return vec2f(f1, f2);
}

fn billow(uv: vec2f) -> f32 {
  let a = voronoi(uv * 7.0 + 0.3, 7.0);
  let b = voronoi(uv * 17.0 + 0.7, 17.0);
  let c = voronoi(uv * 41.0 + 0.1, 41.0);
  return 0.5 * sqrt(clamp((a.y - a.x) * 2.2, 0.0, 1.0))
       + 0.32 * sqrt(clamp((b.y - b.x) * 2.2, 0.0, 1.0))
       + 0.18 * sqrt(clamp((c.y - c.x) * 2.2, 0.0, 1.0));
}

@compute @workgroup_size(8, 8, 1)
fn cs_bake_foam(@builtin(global_invocation_id) gid: vec3u) {
  let dim = textureDimensions(dstTex);
  if (gid.x >= dim.x || gid.y >= dim.y) { return; }
  let uv = (vec2f(gid.xy) + 0.5) / vec2f(dim);
  let a = voronoi(uv * 9.0, 9.0);
  let b = voronoi(uv * 23.0 + 0.5, 23.0);
  let c = voronoi(uv * 61.0, 61.0);
  let lace = 1.0 - smoothstep(0.0, 0.22, a.y - a.x);
  let fine = 1.0 - smoothstep(0.0, 0.16, b.y - b.x);
  let bubbles = smoothstep(0.55, 0.15, c.x);
  let v = lace * 0.55 + fine * 0.3 + bubbles * 0.25 + (1.0 - a.x) * 0.25;
  let e = 1.0 / 1024.0;
  let g = vec2f(
    billow(uv + vec2f(e, 0.0)) - billow(uv - vec2f(e, 0.0)),
    billow(uv + vec2f(0.0, e)) - billow(uv - vec2f(0.0, e))
  ) / (2.0 * e);
  textureStore(dstTex, vec2i(gid.xy), vec4f(clamp(v * 0.85, 0.0, 1.0), billow(uv), clamp(0.5 + g / 64.0, vec2f(0.0), vec2f(1.0))));
}
`;

export function bakeWaterTextures(device, mipgen, size = 512) {
  const mipLevelCount = Math.floor(Math.log2(size)) + 1;
  const texture = device.createTexture({
    size: [size, size, 1],
    mipLevelCount,
    format: 'rgba8unorm',
    usage: GPUTextureUsage.TEXTURE_BINDING | GPUTextureUsage.STORAGE_BINDING,
    label: 'uw-foam-tex',
  });
  const bgl = device.createBindGroupLayout({
    entries: [{ binding: 0, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba8unorm', viewDimension: '2d' } }],
  });
  const pipe = device.createComputePipeline({
    layout: device.createPipelineLayout({ bindGroupLayouts: [bgl] }),
    compute: { module: device.createShaderModule({ code: FOAM_BAKE_WGSL }), entryPoint: 'cs_bake_foam' },
  });
  const bg = device.createBindGroup({
    layout: bgl,
    entries: [{ binding: 0, resource: texture.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount: 1 }) }],
  });
  const mipSteps = mipgen.preparePow2(texture, size, size, mipLevelCount, 1, 'rgba8unorm');
  const enc = device.createCommandEncoder();
  const pass = enc.beginComputePass();
  pass.setPipeline(pipe);
  pass.setBindGroup(0, bg);
  pass.dispatchWorkgroups(Math.ceil(size / 8), Math.ceil(size / 8), 1);
  mipgen.encode(pass, mipSteps);
  pass.end();
  device.queue.submit([enc.finish()]);
  const view = texture.createView({ dimension: '2d', baseMipLevel: 0, mipLevelCount });
  return {
    foamTex: texture,
    foam: view,
    dispose() { texture.destroy(); },
  };
}
