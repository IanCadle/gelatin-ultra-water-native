import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {loadMeshletWasm} from '@gelatin/engine/wasm';
import {loadStages} from '../scripts/photo-scene.mjs';
import {webStages} from '../scripts/island-web.mjs';
import {transform} from '../scripts/island/startup-terrain.mjs';

// Compile separate copies of every local dependency so the baseline really
// runs the old synchronous recipe, including the original low-level builders.
const photo=await loadStages(),root=new URL('../src/',import.meta.url).href;
const stage=webStages.indexOf(transform);
assert.ok(stage>0);
const assemble=(source,id,original)=>(original?webStages.slice(0,stage):webStages)
  .reduce((s,step)=>step(s,id),photo(source,id));
const hooks=registerHooks({
  resolve(specifier,context,next){
    const file=next(specifier,context);
    if(!file.url.startsWith(root)||!file.url.endsWith('.js'))return file;
    return {...file,url:file.url+(context.parentURL?.endsWith('?before')?'?before':'?paced')};
  },
  load(url,context,next){
    const file=next(url,context);
    if(!url.startsWith(root))return file;
    const [id,variant]=url.slice(root.length).split('?');
    return {...file,source:assemble(Buffer.from(file.source).toString(),id,variant==='before')};
  }
});
const [before,after]=await Promise.all([
  import('../src/scene/terrain.js?before'),import('../src/scene/terrain.js?paced')
]).finally(()=>hooks.deregister());

test('only the interactive web boot uses cooperative terrain creation',()=>{
  const main=assemble(readFileSync(new URL('main.js',root),'utf8'),'main.js',false);
  assert.match(main,/const terrain = showBootPaint\s*\? await TerrainSystem\.createPaced\(yieldIslandBoot,/);
  assert.match(main,/tex\.shingle, landPipelines, await groundJob\)/);
  assert.match(main,/: new TerrainSystem\(device,/);
  assert.ok(main.indexOf('if(showBootPaint)await terrain.prepareValley(yieldIslandBoot);')>0);
  assert.equal(transform('untouched','engine/PostFX.js'),'untouched');
});

globalThis.GPUShaderStage??={VERTEX:1,FRAGMENT:2,COMPUTE:4};
globalThis.GPUBufferUsage??={VERTEX:1,INDEX:2,COPY_DST:4,STORAGE:8,UNIFORM:16};
globalThis.GPUTextureUsage??={COPY_DST:1,TEXTURE_BINDING:2};
function host(writes){
  function record(resource,data){
    const bytes=data instanceof ArrayBuffer?new Uint8Array(data):data;
    const hash=createHash('sha256').update(bytes).digest('hex');
    writes.push([resource?.label,data.byteLength,hash]);
  }
  const keep=desc=>desc;
  return {
    queue:{
      writeBuffer(buffer,offset,data){record(buffer,data)},
      writeTexture({texture},data){record(texture,data)}
    },
    createTexture:desc=>({...desc,createView:keep}),
    createBuffer:keep,createBindGroupLayout:keep,createBindGroup:keep,createShaderModule:keep,
    createPipelineLayout:keep,createRenderPipeline:keep,createComputePipeline:keep
  };
}

test('cooperative generation submits the same coast and valley upload bytes in the same order',async()=>{
  await loadMeshletWasm();
  const original=[],paced=[];
  const args=writes=>[host(writes),{},{extent:1800},{},{},{},{},4,{},{},{}];
  const a=new before.TerrainSystem(...args(original));
  a.setInland(false);
  let pauses=0;
  const pause=()=>new Promise(resolve=>setImmediate(()=>{pauses++;resolve()}));
  const b=await after.TerrainSystem.createPaced(pause,...args(paced));
  assert.ok(pauses>4);
  assert.ok(b instanceof after.TerrainSystem);
  await b.prepareValley(pause);
  assert.equal(b.setInland(false),b.valley);
  assert.equal(b.setInland(true),b.valley);
  assert.ok(original.length>20);
  assert.deepEqual(paced,original);
  for(const [x,z] of [[0,134],[-104,186],[14,50],[-3,-63]]){
    assert.equal(b.heightAt(x,z),a.heightAt(x,z));
    assert.equal(b.valley.heightAt(x,z),a.valley.heightAt(x,z));
  }
});
