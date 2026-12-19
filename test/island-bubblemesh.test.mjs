import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {loadStages} from '../scripts/photo-scene.mjs';
import {webStages} from '../scripts/island-web.mjs';
import {transform} from '../scripts/island/bubblemesh.mjs';

const photo=await loadStages();
const root=new URL('../src/',import.meta.url).href;
const finalCode=(source,id)=>webStages.reduce((s,fn)=>fn(s,id),photo(source,id));
const hooks=registerHooks({
  load(url,ctx,next){
    const file=next(url,ctx);
    if(!url.startsWith(root)||!url.endsWith('.js'))return file;
    return {...file,source:finalCode(Buffer.from(file.source).toString(),url.slice(root.length))};
  }
});
const {OCEAN_SURFACE_WGSL:normal,CAP_OCEAN_WGSL:macro,OceanSurface}=await import('../src/water/OceanSurface.js').finally(()=>hooks.deregister());
test('macro foam writes reversed depth without changing the regular ocean entry or resource layout',()=>{
  assert.ok(webStages.includes(transform));
  assert.doesNotMatch(normal,/frag_depth|raftSphere|hitDepth/);
  assert.match(macro,/@builtin\(frag_depth\) depth: f32/);
  assert.match(macro,/let samples=raftSphere\(turnCaps\*raftPos.xy\/pitch/);
  assert.match(macro,/let lee=samples.occlusion\*rise\*shadow/);
  assert.match(macro,/skyCap=skyLod\(/);
  assert.match(macro,/raftPos=vec3f\(parcel,1\.\)/);
  assert.match(macro,/hitDepth=min\(1\.,i.clip.z\+/);
  assert.match(macro,/BubblePixel\(vec4f\(colU,-clamp\(dist/);
  assert.match(macro,/BubblePixel\(vec4f\(col,2\.\),hitDepth\)/);
  assert.deepEqual(normal.match(/@group\(.*$/gm),macro.match(/@group\(.*$/gm));
  assert.match(finalCode(readFileSync(new URL(root+'main.js'),'utf8'),'main.js'),/surface.closeFoam = !tracking && !touring && !inGorge/);
});

test('close water selects a prebuilt depth-writing pipeline and shares the simulation bindings',()=>{
  globalThis.GPUBufferUsage??={VERTEX:1,INDEX:2,COPY_DST:4,STORAGE:8};
  globalThis.GPUShaderStage??={VERTEX:1,FRAGMENT:2,COMPUTE:4};
  const keep=x=>x;
  const device={queue:{writeBuffer(){}},createBuffer:keep,createBindGroupLayout:keep,createPipelineLayout:keep,
    createBindGroup:keep,createShaderModule:keep,createComputePipeline:keep,createRenderPipeline:keep};
  const ocean=new OceanSurface(device,{},{dispViews:[{},{}],parity:0},{},{},{},{},{});
  assert.equal(ocean.capSurface.layout,ocean.pipeline.layout);
  assert.equal(ocean.capSurface.fragment.entryPoint,'fs_ocean_caps');
  assert.equal(ocean.capSurface.fragment.module.code,macro);
  assert.deepEqual(ocean.capSurface.depthStencil,{format:'depth32float',depthWriteEnabled:true,depthCompare:'greater-equal'});
  device.createRenderPipeline=()=>assert.fail('pipeline compiled during a draw');
  let active;
  const pass={setPipeline(p){active=p;},setBindGroup(){},setVertexBuffer(){},setIndexBuffer(){},drawIndexed(){}};
  const draw=()=>{ocean.draw(pass,{},{},{});return active;};
  ocean.params.camSide=0;
  ocean.noWake=true;
  assert.equal(draw(),ocean.noWakePipelines.crossing);
  ocean.closeFoam=true;
  assert.equal(draw(),ocean.capSurface);
  ocean.noWake=false;
  assert.equal(draw(),ocean.crossing);
  ocean.noWake=true;
  ocean.params.camSide=1;
  assert.equal(draw(),ocean.noWakePipelines.underside);
  ocean.params.debug=2;
  ocean.params.camSide=-1;
  assert.equal(draw(),ocean.debugPipelines.pipeline);
});

test('a 3 by 3 neighbourhood contains every visible cap even at the most oblique supported angle',()=>{
  // Sphere centres are on or below the tangent plane. A centre ahead
  // of the ray can project at most r/ny along the surface. A centre
  // behind the ray must be within r of its origin to meet the cap.
  const radius=.149+.367;
  for(let i=0;i<=100;i++){
    const ny=.36+.64*i/100;
    const shift=.22*Math.sqrt(1-ny*ny)/ny;
    assert.ok(radius+shift<1.14&&radius/ny-shift<1.14);
  }
});

test('front root projects in front of the water and exactly matches perspective reversed Z',()=>{
  const near=.12,far=80000,project=z=>near*(far/z-1)/(far-near);
  const pitch=Number(macro.match(/let pitch=(\.\d+);\n\s+let samples=raftSphere/)[1]);
  for(const viewZ of [.16,.32,.53,.91])for(const dy of [.36,.5,.8,1]){
    const dir=[Math.sqrt(1-dy*dy),dy],r=.42,centre=[.13,-.09];
    const b=dir[0]*centre[0]+dy*centre[1];
    const t=b+Math.sqrt(b*b+r*r-centre[0]**2-centre[1]**2);
    assert.ok(t>0);
    assert.ok(Math.abs(Math.hypot(dir[0]*t-centre[0],dy*t-centre[1])-r)<1e-12);
    const depth=project(viewZ),advance=t*pitch*.91;
    const result=depth+(depth+near/(far-near))*advance/(viewZ-advance);
    assert.ok(result>depth);
    assert.ok(Math.abs(result-project(viewZ-advance))<1e-12);
  }
});

test('production macro ocean shader passes Naga',{skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  const result=await validateWgsl(macro);
  assert.ok(result.ok,result.error);
});
