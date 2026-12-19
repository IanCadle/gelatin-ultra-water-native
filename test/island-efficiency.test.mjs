import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {mat4} from '@gelatin/engine/core';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';

const photo=await loadStages(),root=new URL('../src/',import.meta.url).href;
const web=(source,id)=>islandWeb(photo(source,id),id);
const code=id=>web(readFileSync(new URL(root+id),'utf8'),id);
const hooks=registerHooks({
  load(url,ctx,next){
    const file=next(url,ctx);
    if(!url.startsWith(root)||!url.endsWith('.js'))return file;
    return {...file,source:web(Buffer.from(file.source).toString(),url.slice(root.length))};
  }
});
const [{TerrainSystem,drawPebbleTiles},{OceanSurface,CAP_OCEAN_WGSL,OCEAN_SURFACE_WGSL,buildPolarGrid,packPolarGrid},
  {UW_SHAFTS_WGSL}]=
  await Promise.all([import('../src/scene/terrain.js'),import('../src/water/OceanSurface.js'),
    import('../src/water/UnderwaterPass.js')])
    .finally(()=>hooks.deregister());

globalThis.GPUShaderStage??={VERTEX:1,FRAGMENT:2,COMPUTE:4};
globalThis.GPUBufferUsage??={VERTEX:1,INDEX:2,COPY_DST:4,STORAGE:8};
function host() {
  const keep=x=>x;
  return {queue:{writeBuffer(){}},createBuffer:keep,createBindGroupLayout:keep,createBindGroup:keep,
    createShaderModule:keep,createPipelineLayout:keep,createRenderPipeline:keep,createComputePipeline:keep};
}

// Exercise the actual boot code after all web transforms, with a mock GPU.
const mainBoot=code('main.js');
const prepareBoot=Function('TerrainSystem','OceanSurface',
  mainBoot.match(/^function prepareIslandPipelines\([\s\S]*?^\}/m)[0]+';return prepareIslandPipelines;'
)(TerrainSystem,OceanSurface);

test('terrain and ocean share one bounded startup queue with completion progress',async()=>{
  assert.ok(mainBoot.includes('prepareIslandPipelines(device,quality.msaa)'));
  for(const [cores,limit] of [[16,6],[8,4],[4,2],[1,1],[NaN,2]]) {
    const device=host(),updates=[];
    let started=0,active=0,peak=0;
    device.createRenderPipelineAsync=async function(desc){
      assert.equal(this,device);
      started++;
      peak=Math.max(peak,++active);
      await Promise.resolve();
      active--;
      return desc;
    };
    const {landPipelines:land,oceanPipelines:sea,pipelineProgress:p}=prepareBoot(device,4,cores);
    const total=land._pipes.size+12;
    assert.equal(started,limit);
    assert.deepEqual([p.done,p.total],[0,total]);
    p.onChange=(done,count)=>updates.push([done,count]);
    assert.deepEqual(await Promise.all([land.ready,sea.ready]),[null,null]);
    assert.deepEqual([started,active,peak,p.done],[total,0,limit,total]);
    assert.deepEqual(updates,Array.from({length:total},(_,i)=>[i+1,total]));
    assert.deepEqual(land._pipes,TerrainSystem.prepare(host(),4,false)._pipes);
    const baseline=OceanSurface.prepare(host(),false);
    for(const key of Object.keys(baseline))assert.deepEqual(sea[key],baseline[key]);
  }
});

test('synchronous devices skip the queue and return usable pipelines immediately',()=>{
  const {landPipelines:land,oceanPipelines:sea,pipelineProgress:p}=prepareBoot(host(),4,16);
  assert.deepEqual([p.done,p.total,land.ready,sea.ready],[0,0,undefined,undefined]);
  assert.equal(land.getPipeline(4).vertex.entryPoint,'vs_terrain');
  assert.equal(sea.pipeline.vertex.entryPoint,'vs_ocean');
});

test('compiler rejection and synchronous driver errors both release the slot and reach the boot barriers',async()=>{
  const device=host(),invalid=new Error('invalid descriptor'),rejected=new Error('compile failed');
  let started=0,firstOcean=true;
  device.createRenderPipelineAsync=desc=>{
    if(++started===2)throw invalid;
    if(firstOcean&&desc.vertex.entryPoint==='vs_ocean'){
      firstOcean=false;
      return Promise.reject(rejected);
    }
    return Promise.resolve(desc);
  };
  const {landPipelines:land,oceanPipelines:sea,pipelineProgress:p}=prepareBoot(device,4,2);
  assert.equal(started,1);
  assert.equal(await land.ready,invalid);
  assert.equal(await sea.ready,rejected);
  // Each barrier can fail before its remaining requests have settled.
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(started,p.total);
  assert.equal(p.done,p.total);
});

test('parallel preparation warms the same render states as direct creation, including macro and mirror views',async()=>{
  const device=host(),requests=[];
  device.createRenderPipelineAsync=async desc=>{requests.push(desc);return desc;};
  const land=TerrainSystem.prepare(device,4),sea=OceanSurface.prepare(device);
  assert.ok(requests.length>=land._pipes.size+12);
  assert.equal(await land.ready,null);
  assert.equal(await sea.ready,null);
  assert.deepEqual(land._pipes,TerrainSystem.prepare(host(),4)._pipes);
  const baseline=OceanSurface.prepare(host());
  for(const key of Object.keys(baseline))assert.deepEqual(sea[key],baseline[key]);
  device.createRenderPipeline=desc=>{
    assert.notEqual(desc.vertex.entryPoint,'vs_ocean');
    assert.notEqual(desc.vertex.entryPoint,'vs_terrain');
    return desc;
  };
  const surface=new OceanSurface(device,{},{dispViews:[{},{}],parity:0},{},{},{},{},{},sea);
  assert.equal(surface.capSurface,sea.capSurface);
  assert.equal(land.getPipeline(4,false,0,true,false,false,true).fragment.entryPoint,'fs_grains');
  assert.equal(land.getPipeline(1,true,3,false,true).vertex.constants.COAST_MIRROR,1);
});

test('compilation failures are observed while assets load and raised before registration',async()=>{
  const device=host(),failure=new Error('failed shader');
  device.createRenderPipelineAsync=async()=>{throw failure;};
  const land=TerrainSystem.prepare(device,4),sea=OceanSurface.prepare(device);
  assert.equal(await land.ready,failure);
  assert.equal(await sea.ready,failure);
  const main=code('main.js');
  for(const pass of ['land','water']){
    const pos=main.indexOf('throw '+pass+'CompileError');
    assert.ok(pos>0 && pos<main.indexOf('registerFrameGraphPasses(quality.msaa);'));
  }
});

test('depth rejection clears the maximum physical bubble excursion, after derivatives and only on macro water',()=>{
  assert.doesNotMatch(OCEAN_SURFACE_WGSL,/let opaqueZ/);
  const index=CAP_OCEAN_WGSL.indexOf('let opaqueZ');
  assert.ok(index>CAP_OCEAN_WGSL.lastIndexOf('dpdy('));
  const pitch=Number(CAP_OCEAN_WGSL.match(/let pitch=(\.\d+);\s+let samples=raftSphere/)[1]);
  const clearance=Number(CAP_OCEAN_WGSL.match(/linearDepthRZ\(opaqueZ,nearP,farP\)\+(\.\d+)/)[1]);
  assert.ok(clearance>(.149+.367)*pitch/.36);
});

test('compact scenery windows address exactly the original vertices in main, mirror and fallback draws',()=>{
  const src=code('scene/terrain.js');
  const pack=Function(src.match(/function packSceneryIndices\([\s\S]+?^\}/m)[0]+';return packSceneryIndices;')();
  const indices=Uint32Array.from([12,21,39,0,1,2,42,9,65535,65536,89999,109999,145678,145679,160000]);
  const range={firstIndex:3,count:12,baseVertex:917,
    tiles:Array.from({length:4},(_,i)=>({firstIndex:i*3,indexCount:3,bounds:[0,-1,0,1,i===1?-1:1,1]}))};
  const packed=pack(indices,range);
  assert.ok(packed instanceof Uint16Array);
  assert.equal(packed.byteLength%4,0);
  assert.deepEqual([...packed.slice(0,3)],[12,21,39]);
  for(const above of [false,true]) {
    const original=[],compacted=[];
    const pass={drawIndexed(count,instances,first,base) {
      for(let i=first;i<first+count;i++)compacted.push(packed[i]+base);
    }};
    for(let i=3;i<indices.length;i++)if(!above || i<6 || i>=9)original.push(indices[i]+917);
    drawPebbleTiles(pass,null,range,above);
    assert.deepEqual(compacted,original);
  }
  const wide=new Uint32Array([0,10000,80000]);
  assert.equal(pack(wide,{firstIndex:0,count:3,tiles:[{firstIndex:0,indexCount:3}]}),wide);
});

test('foliage trimming never drops a visible instance or changes the shadow draw',()=>{
  const src=code('scene/terrain.js');
  const draw=Function('plantVisible',src.match(/function drawGroveRun\([\s\S]+?^\}/m)[0]+';return drawGroveRun;')(
    (planes,mask,slot)=>!!(mask&(1<<(slot-11))));
  for(const count of [93,2049,6078]){
    for(let mask=0;mask<256;mask++) {
      const seen=[];
      const pass={drawIndexed(n,instances,idx,base,slot) {
        assert.deepEqual([n,idx,base],[count,123,94]);
        assert.ok(instances>0 && slot>=11 && slot+instances<=19);
        for(let i=slot;i<slot+instances;i++)seen.push(i-11);
      }};
      const range={count,firstIndex:123,baseVertex:94};
      draw(pass,{},mask,range,11,8);
      const all=[0,1,2,3,4,5,6,7],visible=i=>mask&(1<<i);
      assert.deepEqual(seen.filter(visible),all.filter(visible));
      if(count>=6000)assert.deepEqual(seen,all.filter(visible));
      seen.length=0;
      draw(pass,null,mask,range,11,8);
      assert.deepEqual(seen,all);
    }
  }
});

test('shaft rejection covers every pixel that can sample this ray, including both bilateral neighbours',()=>{
  assert.match(UW_SHAFTS_WGSL,/vec2i\(outDim\)\*2==fullDim/);
  assert.equal(UW_SHAFTS_WGSL.match(/textureGather\(3,hdrColorTex/g).length,4);
  const half=256;
  for(let i=1;i<half-1;i++){
    const reads=[];
    for(let pixel=0;pixel<2*half;pixel++){
      const a=Math.floor((pixel+.5)/2-.5);
      if(a===i||a+1===i)reads.push(pixel);
    }
    const gathered=[-1,1].flatMap(delta=>{
      const tap=Math.floor(((i+.5)/half+delta/(2*half))*2*half-.5);
      return [tap,tap+1];
    });
    assert.deepEqual(gathered,reads);
  }
});

test('web shaft shader validates',{skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  for(const src of [UW_SHAFTS_WGSL]){
    const {ok,error}=await validateWgsl(src);
    assert.ok(ok,error);
  }
});

test('all trimmed polar vertices already take the flat out-of-frustum branch on both grids',()=>{
  const stage=code('water/OceanSurface.js');
  const [bands,draw]=Function('OUTER',stage.slice(stage.indexOf('function polarBands('),
    stage.indexOf('export function packPolarGrid('))+'return [polarBands,drawSector];')(3000);
  for(const angular of [192,384]){
    const grid=packPolarGrid(buildPolarGrid(angular));
    bands(grid,angular);
    let skipped=0;
    for(const [y,pitch,aspect] of [[1,-.71,16/9],[135,-1.24,.72],[-1.3,.2,1.35]]) {
      const f=new Float32Array(180),eye=[-111,y,175];
      mat4.lookAt(eye,[-111+.8*Math.cos(pitch),y+Math.sin(pitch),175+.6*Math.cos(pitch)],
        [0,1,0],f.subarray(32,48));
      f[53]=1/Math.tan(25*Math.PI/180);
      f[48]=f[53]/aspect;
      f.set(eye,144);
      f[178]=Math.max(1,Math.abs(y)*.5);
      f[179]=2*Math.PI/angular;
      for(const s of grid.sectors){
        const visible=new Uint8Array(s.count);
        const pass={drawIndexed(n,one,first,base) {
          assert.ok(n>0 && first>=s.firstIndex && first+n<=s.firstIndex+s.count);
          assert.equal(base,s.baseVertex);
          visible.fill(1,first-s.firstIndex,first-s.firstIndex+n);
        }};
        draw(pass,s,s.count,f);
        assert.ok(visible[0] && visible[s.count-1]);
        for(let j=0;j<s.count;j++){
          if(visible[j])continue;
          skipped++;
          const k=(s.baseVertex+grid.indices[s.firstIndex+j])*2;
          const a=grid.verts[k],b=grid.verts[k+1],r=Math.hypot(a,b);
          const x=eye[0]+a*f[178],z=eye[2]+b*f[178];
          const vx=f[32]*x+f[40]*z+f[44],vy=f[33]*x+f[41]*z+f[45],vz=f[34]*x+f[42]*z+f[46];
          const margin=Math.max(32,4.5*r*f[178]*f[179]),d=Math.max(-vz,0);
          assert.ok(r<2550 && (vz>margin || Math.abs(vx)*f[48]>d+margin*Math.hypot(f[48],1) ||
              Math.abs(vy)*f[53]>d+margin*Math.hypot(f[53],1)));
        }
      }
    }
    assert.ok(skipped>30000);
  }
});
