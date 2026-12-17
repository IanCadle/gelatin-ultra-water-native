// Opt-in capture check. No canvas, camera changes or application render loop.
import { mat4 } from '@gelatin/engine/core';
import { attachMeshletRuntime, buildMeshletHierarchy, MESHLET_VIEW_UNPACK_WGSL } from '@gelatin/engine/meshlet';
import { buildForegroundRock } from '../src/scene/terrain.js';

const size = 128, bytes = size * size * 4;
const shader = /* wgsl */`
${MESHLET_VIEW_UNPACK_WGSL}
struct WetStone { vp: mat4x4f, eye: vec4f, stone: vec4f }
@group(0) @binding(0) var<uniform> water: WetStone;
struct Vertex {
  @builtin(position) clip: vec4f,
  @location(0) pos: vec3f,
  @location(1) normal: vec3f,
}
@vertex fn rock(@builtin(vertex_index) vi: u32, @builtin(instance_index) ii: u32) -> Vertex {
  let v = g4UnpackMeshletVertex(vi, ii);
  if (!v.valid) { return Vertex(vec4f(0., 0., -1., 1.), vec3f(0.), vec3f(0.)); }
  return Vertex(water.vp * vec4f(v.worldPos, 1.), v.worldPos, v.worldNorm);
}
@fragment fn wet(i: Vertex) -> @location(0) vec4f {
  let n = normalize(i.normal);
  let light = normalize(vec3f(-.6, 1., .4));
  let view = normalize(water.eye.xyz - i.pos);
  let film = 1. - smoothstep(water.stone.w - .15, water.stone.w + .15, i.pos.y);
  let diffuse = water.stone.rgb * (.33 + .67 * max(dot(n, light), 0.)) * (1. - .47 * film);
  let glint = pow(max(dot(n, normalize(light + view)), 0.), 48.);
  return vec4f(diffuse + vec3f(glint * (.08 + .8 * film)), 1.);
}`;

export async function probeMeshletViews(renderer, { getSamples, setSamples }) {
  await renderer.getLastSubmissionPromise();
  const { device } = renderer, queue = device.queue;
  const { positions, normals, indices } = buildForegroundRock();
  const asset = buildMeshletHierarchy({ positions, normals, indices });
  const owned = [];
  function own(resource) { owned.push(resource); return resource; }
  let runtime;
  device.pushErrorScope('validation');
  try {
    runtime = attachMeshletRuntime(renderer, {
      assets: [asset], instances: [{}], materials: [{ color: [.24, .22, .19] }],
      selectionOnly: true, useSceneMaterials: false, visBuffer: false, castShadow: false, occlusionCulling: false,
      enableConeCull: false, enableFrustumCull: true, forcedLod: 0,
    });
    await runtime.whenTexturesReady();
    await renderer.whenReady();
    if (!runtime.attached || runtime.slabCount !== 1 || runtime.virtualTriangles !== indices.length / 3 ||
        runtime.getLoadErrors().length) throw new Error('Incomplete E-03 foreground rock');
    const state = runtime.getState();
    if (!state.selectionOnly || state.renderPath !== 'selection-only' || state.visBufferActive) {
      throw new Error('E-05 requires Gelatin selectionOnly meshlet support');
    }
    const material = device.createBindGroupLayout({ entries: [{
      binding: 0, visibility: GPUShaderStage.VERTEX | GPUShaderStage.FRAGMENT, buffer: { type: 'uniform' },
    }] });
    const module = device.createShaderModule({ label: 'E-03 wet rock', code: shader });
    const texture = format => own(device.createTexture({ format, size: [size, size],
      usage: GPUTextureUsage.RENDER_ATTACHMENT | GPUTextureUsage.COPY_SRC }));
    const color = texture('rgba8unorm'), depth = texture('depth32float');
    const readback = own(device.createBuffer({ size: 3 * (bytes + 4), usage: GPUBufferUsage.COPY_DST | GPUBufferUsage.MAP_READ }));
    const projection = mat4.perspectiveReversedZ(.9, 1, .05, 16);
    const mainEye = [0, 1.75, 3.4];
    const away = mat4.multiply(projection, mat4.lookAt(mainEye, mainEye.map(x => 2 * x), [0, 1, 0]));
    function view(name, eye, proj = projection) {
      const selection = runtime.createViewSelection({ id: name });
      const vp = mat4.multiply(proj, mat4.lookAt(eye, [0, 0, 0], [0, 1, 0]));
      const uniform = own(device.createBuffer({ size: 96, usage: GPUBufferUsage.UNIFORM | GPUBufferUsage.COPY_DST }));
      queue.writeBuffer(uniform, 0, new Float32Array([...vp, ...eye, 1, .24, .22, .19, .08]));
      const group = device.createBindGroup({ layout: material, entries: [{ binding: 0, resource: { buffer: uniform } }] });
      const shadow = name === 'shadow';
      const layout = device.createPipelineLayout({ bindGroupLayouts: [material, selection.getBindings().geometryBindGroupLayout] });
      const pipeline = device.createRenderPipeline({
        layout, vertex: { module, entryPoint: 'rock' },
        fragment: shadow ? undefined : { module, entryPoint: 'wet', targets: [{ format: color.format }] },
        depthStencil: { format: depth.format, depthWriteEnabled: true, depthCompare: 'greater' },
      });
      return { name, eye, vp, selection, group, pipeline, shadow };
    }
    // Swap near and far for the reversed-Z orthographic light camera.
    const views = [view('main', mainEye), view('reflection', [0, -mainEye[1], mainEye[2]]),
      view('shadow', [-3, 5, 2], mat4.ortho01(-1.8, 1.8, -1.8, 1.8, 16, .05))];
    async function capture(turned) {
      const enc = device.createCommandEncoder();
      // Cull main last. Sharing its list would erase the other two
      // draws. Keep the draw projection fixed to expose stale selections.
      for (const { name, eye, vp, selection } of [views[1], views[2], views[0]]) {
        const viewProjReversedZ = turned && name === 'main' ? away : vp;
        if (!selection.encodeSelect(enc, { eye, viewProjReversedZ },
          { width: size, height: size, forcedLod: 0, cullPass: name })) throw new Error('E-03 selection failed ' + name);
      }
      for (const [i, { selection, pipeline, group, shadow, name }] of views.entries()) {
        const pass = enc.beginRenderPass({
          colorAttachments: shadow ? [] : [{ view: color.createView(), loadOp: 'clear', storeOp: 'store', clearValue: [0, 0, 0, 0] }],
          depthStencilAttachment: { view: depth.createView(), depthLoadOp: 'clear', depthStoreOp: 'store', depthClearValue: 0 },
        });
        if (!selection.encodeDraw(pass, { pipeline, bindGroups: [group] })) throw new Error('E-03 draw failed ' + name);
        pass.end();
        enc.copyTextureToBuffer({ texture: shadow ? depth : color, aspect: shadow ? 'depth-only' : 'all' },
          { buffer: readback, offset: i * bytes, bytesPerRow: size * 4 }, [size, size]);
        enc.copyBufferToBuffer(selection.indirectBuf, 4, readback, 3 * bytes + i * 4, 4);
      }
      queue.submit([enc.finish()]);
      await readback.mapAsync(GPUMapMode.READ);
      const data = new Uint32Array(readback.getMappedRange()).slice();
      readback.unmap();
      const result = {};
      for (const [i, { name }] of views.entries()) {
        const pixels = data.subarray(i * size * size, (i + 1) * size * size);
        const covered = pixels.reduce((n, p) => n + (p !== 0), 0);
        const clusters = data[3 * size * size + i];
        result[name] = { covered, clusters };
        if (turned && name === 'main' ? covered || clusters : covered < 100 || !clusters) {
          throw new Error(`E-03 ${name} turned=${turned} rendered ${covered} pixels from ${clusters} clusters`);
        }
      }
      return { result, data };
    }
    const front = await capture(false), turned = await capture(true);
    for (let i = size * size; i < 3 * size * size; ++i) {
      if (front.data[i] !== turned.data[i]) throw new Error('E-03 turning main altered reflection or shadow');
    }
    // Retain all three selections and the custom pipelines across a change
    // of the main target. These private targets stay single-sampled.
    const original = getSamples();
    const sampleCounts = [original, original === 4 ? 1 : 4, original];
    const layouts = views.map(v => v.selection.getBindings().geometryBindGroupLayout);
    try {
      for (const count of sampleCounts.slice(1)) {
        setSamples(count);
        await renderer.whenReady();
        if (getSamples() !== count || views.some((v, i) =>
          v.selection.getBindings().geometryBindGroupLayout !== layouts[i])) {
          throw new Error('E-05 meshlet view layout changed after MSAA switch');
        }
        const repeat = await capture(false);
        if (repeat.data.some((word, i) => word !== front.data[i])) {
          throw new Error('E-05 meshlet view changed after MSAA switch');
        }
      }
    } finally {
      if (getSamples() !== original) setSamples(original);
    }
    return { triangles: indices.length / 3, forcedLod: 0, size, front: front.result, turned: turned.result,
      selectionOnly: true, sampleCounts };
  } finally {
    runtime?.dispose();
    for (const resource of owned) resource.destroy();
    const error = await device.popErrorScope();
    if (error) throw new Error('E-03 WebGPU validation failed. ' + error.message);
  }
}
