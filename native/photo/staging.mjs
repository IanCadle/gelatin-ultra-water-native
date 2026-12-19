// Only the queued tour sky uses a compact format. Cloud visibility must be
// preserved along with HDR radiance because it gates the analytic solar disc.
// Layout from least to most significant bit: RGB 7:7:7, exponent 5, visibility 6.
const store = `
fn storeTourSky(p: vec2i, face: i32, c: vec4f) {
  let rgb = clamp(c.rgb, vec3f(0.), vec3f(65504.));
  let peak = max(max(rgb.r, rgb.g), rgb.b);
  let e = max(-15., ceil(log2(max(peak, 0.000030517578125))));
  // Interleaved gradient noise avoids contours on clear days. The pattern
  // is fixed in the cube and identical every time this sky is prepared.
  let rounding = fract(52.9829189 * fract(dot(vec2f(p), vec2f(.06711056, .00583715))));
  let m = vec3u(min(vec3f(127.), floor(rgb * (127. * exp2(-e)) + rounding)));
  let visibility = u32(round(63. * sqrt(clamp(c.a, 0., 1.))));
  let bits = m.r | (m.g << 7u) | (m.b << 14u) | (u32(e + 15.) << 21u) | (visibility << 26u);
  textureStore(dstCube, p, face, unpack4x8unorm(bits));
}
`;
const expand = `
@group(0) @binding(0) var staged: texture_2d_array<f32>;
@group(0) @binding(1) var liveCube: texture_storage_2d_array<rgba16float, write>;
@compute @workgroup_size(8, 8, 1)
fn cs_expand_tour_sky(@builtin(global_invocation_id) gid: vec3u) {
  let p = vec2i(gid.xy);
  let face = i32(gid.z);
  let bits = pack4x8unorm(textureLoad(staged, p, face, 0));
  let m = vec3u(bits, bits >> 7u, bits >> 14u) & vec3u(127u);
  let scale = exp2(f32((bits >> 21u) & 31u) - 15.) * (1. / 127.);
  let visibility = f32(bits >> 26u) * (1. / 63.);
  textureStore(liveCube, p, face, vec4f(min(vec3f(m) * scale, vec3f(65504.)), visibility * visibility));
}
`;

export function transform(code, id) {
  if (id !== 'scene/sky.js') return code;
  function edit(old, replacement) {
    if (code.split(old).length !== 2) throw new Error('Check photo sky staging near ' + old);
    code = code.replace(old, () => replacement);
  }
  if (code.split('textureStore(dstCube,').length !== 3) throw new Error('Check sky output writes');
  // Derive both layouts from the same entries, including the sky reference
  // sampler when the photo sky stage is enabled.
  edit('const bakeBgl = device.createBindGroupLayout({', 'const bakeLayout = format => device.createBindGroupLayout({');
  const entry = "{ binding: 4, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d-array' } }";
  edit(entry, entry.replace("format: 'rgba16float'", 'format'));
  edit('this.bakePipe = device.createComputePipeline({',
    "const bakeBgl = bakeLayout('rgba16float');\n    this.bakePipe = device.createComputePipeline({");
  edit('const bakeGroup = output => device.createBindGroup({', 'const bakeGroup = (output, layout = bakeBgl) => device.createBindGroup({');
  edit('layout: bakeBgl,', 'layout,');
  edit('A single desktop mip (48 MiB).', 'A single packed desktop mip (24 MiB).');
  edit("size: [CUBE_SIZE, CUBE_SIZE, 6], format: 'rgba16float',",
    "size: [CUBE_SIZE, CUBE_SIZE, 6], format: 'rgba8unorm',");
  edit("GPUTextureUsage.COPY_SRC, label: 'uw-tour-sky'", "GPUTextureUsage.TEXTURE_BINDING, label: 'uw-tour-sky'");
  edit("this._tourBg = bakeGroup(this._tourTex.createView({ dimension: '2d-array' }));", `
      const tourView = this._tourTex.createView({ dimension: '2d-array' });
      const tourBgl = bakeLayout('rgba8unorm');
      const tourCode = SKY_CUBE_BAKE_WGSL
        .replace('dstCube: texture_storage_2d_array<rgba16float, write>', 'dstCube: texture_storage_2d_array<rgba8unorm, write>')
        .replaceAll('textureStore(dstCube,', 'storeTourSky(') + ${JSON.stringify(store)};
      this._tourPipe = device.createComputePipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [tourBgl] }),
        compute: { module: device.createShaderModule({ code: tourCode }), entryPoint: 'cs_bake_sky_cube' },
      });
      this._tourBg = bakeGroup(tourView, tourBgl);
      const expandLayout = device.createBindGroupLayout({
        entries: [
          { binding: 0, visibility: GPUShaderStage.COMPUTE, texture: { sampleType: 'float', viewDimension: '2d-array' } },
          { binding: 1, visibility: GPUShaderStage.COMPUTE, storageTexture: { access: 'write-only', format: 'rgba16float', viewDimension: '2d-array' } },
        ],
      });
      this._expandPipe = device.createComputePipeline({
        layout: device.createPipelineLayout({ bindGroupLayouts: [expandLayout] }),
        compute: { module: device.createShaderModule({ code: ${JSON.stringify(expand)} }), entryPoint: 'cs_expand_tour_sky' },
      });
      this._expandBg = device.createBindGroup({
        layout: expandLayout,
        entries: [{ binding: 0, resource: tourView }, { binding: 1, resource: this._cubeMip0 }],
      });`);
  edit('pass.setPipeline(this.bakePipe);\n    pass.setBindGroup(0, this._tourBg);',
    'pass.setPipeline(this._tourPipe);\n    pass.setBindGroup(0, this._tourBg);');
  // Expand inside the timed compute pass, immediately before the unchanged
  // mip and lighting dispatches. No allocation, command submit or CPU wait.
  edit(`    if (ready) {
      enc.copyTextureToTexture({ texture: this._tourTex }, { texture: this.cubeTex }, [CUBE_SIZE, CUBE_SIZE, 6]);
      this.tourCopies++;
    }
    const pass = enc.beginComputePass({ timestampWrites: timer?.writes('sky') });
    if (!ready) {`, `    const pass = enc.beginComputePass({ timestampWrites: timer?.writes('sky') });
    if (ready) {
      pass.setPipeline(this._expandPipe);
      pass.setBindGroup(0, this._expandBg);
      pass.dispatchWorkgroups(CUBE_SIZE / 8, CUBE_SIZE / 8, 6);
      this.tourCopies++;
    } else {`);
  return code;
}
