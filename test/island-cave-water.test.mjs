import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {loadStages} from '../scripts/photo-scene.mjs';
import {webStages} from '../scripts/island-web.mjs';
import {transform} from '../scripts/island/cave-water.mjs';

const photo=await loadStages();
const root=new URL('../src/',import.meta.url).href;
const baseStages=webStages.filter(fn=>fn!==transform);
const hooks=registerHooks({
  load(url,ctx,next){
    const file=next(url,ctx);
    const [id,variant]=url.slice(root.length).split('?');
    if(!url.startsWith(root)||!id.endsWith('.js'))return file;
    const stages=variant==='open'?baseStages:webStages;
    const source=stages.reduce((s,fn)=>fn(s,id),photo(Buffer.from(file.source).toString(),id));
    return {...file,source};
  }
});
const [ocean,open]=await Promise.all([
  import('../src/water/OceanSurface.js'),import('../src/water/OceanSurface.js?open')
]).finally(()=>hooks.deregister());
const {OCEAN_SURFACE_WGSL:normal,CAP_OCEAN_WGSL:macro,CAVE_OCEAN_WGSL:cave,
  CAVE_CAP_OCEAN_WGSL:capCave,OceanSurface}=ocean;

test('the cave filters direct light and missing reflection rays without changing the ocean bindings',()=>{
  assert.ok(webStages.includes(transform));
  assert.ok(normal===open.OCEAN_SURFACE_WGSL);
  assert.ok(macro===open.CAP_OCEAN_WGSL);
  for(const [outside,inside] of [[normal,cave],[macro,capCave]]){
    assert.ok(!outside.includes('cavern'));
    assert.ok(!outside.includes('let shoal='));
    assert.ok(inside.includes('u_w.sunColorFloatBias.xyz*cavern.direct'));
    assert.ok(inside.includes('caveReturn(cavern,R,cone,skyLod(R,lod))*(1.-planar.a)'));
    assert.ok(inside.includes('caveBeam(cavern,sunDir,bent,opticalPath)'));
    assert.ok(inside.includes('max(shoal,max(.77*nearWave'));
    assert.ok(inside.includes('max(shoal,crossWave)'));
    assert.deepEqual(outside.match(/@group\(.*$/gm),inside.match(/@group\(.*$/gm));
    assert.deepEqual(outside.match(/@builtin\(frag_depth\).*/g),inside.match(/@builtin\(frag_depth\).*/g));
  }
  assert.ok(capCave.includes('let skyCap=caveReturn(cavern,reflection,'));
});

test('the cave and macro pipelines are prebuilt and active only on the cave route',()=>{
  globalThis.GPUBufferUsage??={VERTEX:1,INDEX:2,COPY_DST:4,STORAGE:8};
  globalThis.GPUShaderStage??={VERTEX:1,FRAGMENT:2,COMPUTE:4};
  const keep=x=>x;
  const device={queue:{writeBuffer(){}},createBuffer:keep,createBindGroupLayout:keep,createPipelineLayout:keep,
    createBindGroup:keep,createShaderModule:keep,createComputePipeline:keep,createRenderPipeline:keep};
  const ocean=new OceanSurface(device,{},{dispViews:[{},{}],parity:0},{},{},{},{},{});
  for(const [pipeline,shader] of [[ocean.caveSurface,cave],[ocean.caveCaps,capCave]]){
    assert.equal(pipeline.layout,ocean.pipeline.layout);
    assert.equal(pipeline.fragment.module.code,shader);
    assert.deepEqual(pipeline.depthStencil,ocean.pipeline.depthStencil);
  }
  device.createRenderPipeline=()=>assert.fail('compiled on draw');
  let active;
  const pass={setPipeline(p){active=p;},setBindGroup(){},setVertexBuffer(){},setIndexBuffer(){},drawIndexed(){}};
  const draw=()=>{ocean.draw(pass,{},{},{});return active;};
  ocean.noWake=true;
  ocean.params.camSide=0;
  assert.equal(draw(),ocean.noWakePipelines.crossing);
  ocean.inCave=true;
  assert.equal(draw(),ocean.caveSurface);
  ocean.closeFoam=true;
  assert.equal(draw(),ocean.caveCaps);
  ocean.inCave=false;
  assert.equal(draw(),ocean.capSurface);
  ocean.caveApproach=true;
  assert.equal(draw(),ocean.caveCaps);
  ocean.closeFoam=false;
  assert.equal(draw(),ocean.caveSurface);
});

test('both cave variants fade every local water contribution before switching pipelines',()=>{
  for(const source of [cave,capCave]){
    assert.match(source,/let approach=smoothstep\(-181\.,-157\.,eye\.x\)/);
    assert.ok(source.includes('1.-smoothstep(-55.,-5.,eye.x)'));
    assert.ok(source.includes('1.-smoothstep(30.,54.,abs(eye.y-186.))'));
    for(const effect of ['let roof=approach*','let shoal=cavern.approach*',
        'slope+=cavern.approach*','foam=max(foam,cavern.approach*']){
      assert.ok(source.includes(effect),effect);
    }
  }
});

test('shoal refraction approaches each viewport edge continuously without crossing it',()=>{
  const guard=Number(cave.match(/let ratioToEdge=shift\/\((\.\d+)\*room\);/)[1]);
  assert.ok(guard>0&&guard<1);
  for(const u of [.001,.19,.86,.993])for(const v of [.005,.22,.93,.999]){
    for(const [dx,dy] of [[-.08,.16],[.11,-.02],[-.04,-.07],[.1,.19],[0,.23]]){
      const roomX=dx<0?u:1-u, roomY=dy<0?v:1-v;
      let previous=[0,0];
      for(const s of [0,.01,.1,.5,1,2,5]){
        for(const [axis,value,room] of [[0,dx,roomX],[1,dy,roomY]]){
          const step=s/Math.hypot(1,s*Math.hypot(dx,dy)/.333,s*value/(guard*room));
          assert.ok(step>=previous[axis]);
          assert.ok(step*Math.abs(value)<guard*room);
          previous[axis]=step;
        }
      }
    }
  }
});

test('both complete cave shader variants pass Naga',{skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  for(const shader of [cave,capCave]){
    const result=await validateWgsl(shader);
    assert.ok(result.ok,result.error);
  }
});
