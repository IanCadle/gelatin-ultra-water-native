// Self-contained ESM function serialized into the headless native V8 host.
// The dispatch is independent of the interactive viewer and its device.
export async function traceSky(positions, indices, origins) {
  const native = globalThis.gelatinNative, rt = native?.rayQuery;
  if (!native?.nativeHost || !rt?.supported || !rt.enabled)
    throw Error('Skylight bake requires Gelatin Native with hardware ray queries');
  const adapter = await navigator.gpu.requestAdapter();
  const device = await adapter.requestDevice();
  const resources = [];
  function keep(obj) { resources.push(obj); return obj; }
  function upload(data, usage) {
    const buffer = keep(device.createBuffer({size:data.byteLength,usage:usage|GPUBufferUsage.COPY_DST}));
    device.queue.writeBuffer(buffer,0,data);
    return buffer;
  }
  const allocations = new Map();
  const vramLedger = {
    trackExternal(key,label,bytes) { allocations.set(key,bytes); },
    untrackExternal(key) { allocations.delete(key); },
  };
  const count = origins.length/3;
  try {
    const vertexBuffer = upload(positions,GPUBufferUsage.VERTEX);
    const indexBuffer = upload(indices,GPUBufferUsage.INDEX);
    const probes = upload(origins,GPUBufferUsage.STORAGE);
    const out = keep(device.createBuffer({size:count*4,usage:GPUBufferUsage.STORAGE|GPUBufferUsage.COPY_SRC}));
    const blas = keep(rt.createBlas({label:'shore', vertexCount:positions.length/3,vertexStride:12,
      indexCount:indices.length,indexFormat:'uint32',vramLedger}));
    const tlas = keep(rt.createTlas({label:'coast',maxInstances:1,vramLedger}));
    const build = device.createCommandEncoder();
    rt.buildBlas(build,blas,{vertexBuffer,indexBuffer});
    device.queue.submit([build.finish()]);
    const scene = device.createCommandEncoder();
    rt.buildTlas(scene,tlas,[{blas,transform:[1,0,0,0,0,1,0,0,0,0,1,0],mask:255}]);
    device.queue.submit([scene.finish()]);

    // Equal-area Fibonacci disk lifted onto a Y-up hemisphere, equivalent
    // to cosine sampling. Rotate per point to break up coherent banding.
    const module = device.createShaderModule({label:'sky visibility',code:`
enable wgpu_ray_query;
@group(0) @binding(0) var world: acceleration_structure;
@group(0) @binding(1) var<storage,read> xyz: array<f32>;
@group(0) @binding(2) var<storage,read_write> visibility: array<u32>;
@compute @workgroup_size(64)
fn trace(@builtin(global_invocation_id) id: vec3u) {
  let i = id.x;
  if (i >= arrayLength(&visibility)) { return; }
  let j = i*3u;
  let p = vec3f(xyz[j], xyz[j+1u] + 0.025, xyz[j+2u]);
  let seed = i*747796405u + 2891336453u;
  let spin = f32(((seed >> ((seed >> 28u) + 4u)) ^ seed) * 277803737u) * (6.28318530718/4294967296.0);
  var openSky = 0u;
  for (var k = 0u; k < 64u; k++) {
    let r2 = (f32(k)+0.5)/64.0;
    let a = spin + f32(k)*2.39996323;
    let dir = vec3f(cos(a)*sqrt(r2), sqrt(1.0-r2), sin(a)*sqrt(r2));
    var q: ray_query;
    rayQueryInitialize(&q,world,RayDesc(RAY_FLAG_FORCE_OPAQUE | RAY_FLAG_TERMINATE_ON_FIRST_HIT,
        255u,0.002,14.0,p,dir));
    rayQueryProceed(&q);
    if (rayQueryGetCommittedIntersection(&q).kind == RAY_QUERY_INTERSECTION_NONE) { openSky++; }
  }
  // Use a nonzero sentinel to catch uninitialized output on failed jobs.
  visibility[i] = 1u + openSky;
}`});
    const layout = device.createBindGroupLayout({entries:[
      {binding:0,visibility:GPUShaderStage.COMPUTE,accelerationStructure:{}},
      {binding:1,visibility:GPUShaderStage.COMPUTE,buffer:{type:'read-only-storage'}},
      {binding:2,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}},
    ]});
    const pipeline = device.createComputePipeline({layout:device.createPipelineLayout({bindGroupLayouts:[layout]}),
      compute:{module,entryPoint:'trace'}});
    const group = device.createBindGroup({layout,entries:[
      {binding:0,resource:tlas},{binding:1,resource:{buffer:probes}},{binding:2,resource:{buffer:out}},
    ]});
    const encoder = device.createCommandEncoder();
    const pass = encoder.beginComputePass();
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group);
    pass.dispatchWorkgroups(Math.ceil(count/64),1,1);
    pass.end();
    device.queue.submit([encoder.finish()]);
    const bytes = device.readbackBuffer(out);
    if (device.validationErrors || bytes.byteLength !== count*4) throw Error('Invalid ray query output or device validation error');
    const values = new Uint32Array(bytes.buffer,bytes.byteOffset,count);
    const result = new Uint8Array(count);
    for (let i=0;i<count;i++) {
      if (values[i]<1 || values[i]>65) throw Error('Invalid sky ray count at '+i);
      result[i] = Math.round((values[i]-1)*255/64);
    }
    return result.toHex();
  } finally {
    for (const resource of resources.reverse()) resource.destroy();
    if (allocations.size) throw Error('Leaked ray query acceleration structure');
  }
}
