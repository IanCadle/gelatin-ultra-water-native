import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transform } from '../scripts/island/pacing.mjs';
import { transform as mirror } from '../scripts/island/mirror.mjs';

const file=id=>new URL('../src/'+id,import.meta.url);
const read=id=>readFileSync(file(id),'utf8').replaceAll('\r\n','\n');
const noop=()=>{};
// The WebGPU conversion snapshots the dictionary at begin*Pass. Keep
// separate references to check reuse, and a fresh query index per write.
function capture(){
  let index=0;
  const refs=[],snapshots=[];
  const begin=desc=>{
    refs.push(desc);
    snapshots.push(structuredClone(desc));
    return {end:noop,setPipeline:noop,setBindGroup:noop,dispatchWorkgroups:noop};
  };
  return {refs,snapshots,encoder:{beginRenderPass:begin,beginComputePass:begin},
    timer:{stage:noop,resolve:noop,writes:label=>({label,index:index++})}};
}

test('Web frame graph reuses dictionaries without holding the swap view or reusing timestamps',()=>{
  const id='main.js';
  function frames(code){
    const passes={},add=pass=>passes[pass.id]=pass;
    const {encoder,timer,refs,snapshots}=capture();
    let swap=0;
    const register=code.match(/function registerFrameGraphPasses\([\s\S]*?^\}/m)[0];
    runInNewContext(register+'\nregisterFrameGraphPasses(4);',{
      viewer:{addRenderPass:add,addComputePass:add},timer,
      renderer:{context:{getCurrentTexture:()=>({createView:()=>++swap})}},
      terrain:{inland:true,getPipeline:noop},sky:{getBgPipeline:noop},surface:{},
      post:{drawComposite:noop},syncTargetSizes:noop,frameDt:0.016,ocean:{encode:noop},
      sunDirty:false,touring:false,shadows:{encodeFloaterShadow:noop},floaters:{bodies:[]},
      _activeCam:{},_mainPlanes:[],extractFrustumPlanesRZ:noop,waterVisibility:{sync:noop},
      caustics:{encodeRender:noop,_needsMipgen:true,encodeMips:noop},BOTH:3,
      reflection:{encodeRender:noop,encodeMips:noop},quality:{},packSharedUniforms:noop
    });
    for(let i=0;i<4;i++){
      for(const name of ['uw_pre_shadow','uw_pre_opaque','uw_post_comp'])passes[name].execute(encoder,{});
    }
    return {refs,snapshots};
  }
  const before=frames(read(id)),after=frames(transform(read(id),id));
  assert.deepEqual(after.snapshots,before.snapshots);
  assert.equal(new Set(after.refs).size,3);
  assert.equal(after.refs[2].colorAttachments[0].view,null);
  assert.deepEqual(after.snapshots.filter(s=>s.colorAttachments).map(s=>s.colorAttachments[0].view),[1,2,3,4]);
});

test('Near and deep caustics preserve the sunset clear, mask and optional timer',()=>{
  const id='water/Caustics.js';
  function sequence(code){
    const method=code.match(/^  encodeRender\([\s\S]*?^  \}/m)[0];
    const c=runInNewContext('({'+method+'})',{BOTH:3,ETA:1/1.33});
    c.targets=[{msaaView:1,mip0View:2},{msaaView:3,mip0View:4}];
    c.slices=[];
    const {refs,snapshots,encoder,timer}=capture();
    for(const [dir,mask,clock] of [[1,3,timer],[1,1,null],[-1,1,timer],[-1,1,null],[1,2,timer],[1,3,timer]]){
      c.encodeRender(encoder,[0,dir,0],mask,clock);
    }
    return {refs,snapshots};
  }
  const after=sequence(transform(read(id),id));
  assert.deepEqual(after.snapshots,sequence(read(id)).snapshots);
  assert.equal(new Set(after.refs).size,4);
});

test('Web mirror keeps its depth store and retires both views on resize',async()=>{
  const id='engine/PlanarReflection.js';
  const source=transform(mirror(read(id),id),id)
    .replaceAll("from '@gelatin/engine/core'",'from '+JSON.stringify(import.meta.resolve('@gelatin/engine/core')))
    .replaceAll("from './frustum.js'",'from '+JSON.stringify(file('engine/frustum.js').href));
  const flags='const GPUTextureUsage={COPY_DST:2,TEXTURE_BINDING:4,STORAGE_BINDING:8,RENDER_ATTACHMENT:16},GPUBufferUsage={COPY_DST:8,UNIFORM:64};';
  const {PlanarReflection}=await import('data:text/javascript;base64,'+Buffer.from(flags+source).toString('base64'));
  let view=0;
  const r=new PlanarReflection({queue:{writeTexture:noop,writeBuffer:noop},createBuffer:()=>({destroy:noop}),
    createTexture:()=>({destroy:noop,createView:()=>++view})},{prepareNpot2D:()=>[]});
  const {encoder,timer,refs,snapshots}=capture();
  for(const w of [1920,1920,960]){
    r.setSize(w,1080);
    r.encodeRender(encoder,{eye:[0,1,5],target:[0,0,-2]},true,noop,null,timer);
    assert.equal(refs.at(-1).colorAttachments[0].view,r.mip0View);
    assert.equal(refs.at(-1).depthStencilAttachment.view,r.depthView);
    assert.equal(refs.at(-1).depthStencilAttachment.depthStoreOp,'store');
  }
  assert.equal(refs[0],refs[1]);
  assert.notEqual(refs[1],refs[2]);
  assert.deepEqual(snapshots.map(s=>s.timestampWrites.index),[0,1,2]);
  r.dispose();
  assert.equal(r._reflectionDesc,null);
});

test('Shadow clear and draws share only the floater descriptor and refresh optional timestamps',()=>{
  const id='scene/floaterShadow.js';
  function sequence(code){
    const source=code.slice(code.indexOf('export class ShadowMaps')).replace('export ','');
    let view=0;
    const device={createTexture:()=>({createView:()=>++view}),createBuffer:noop,queue:{writeBuffer:noop}};
    const shadows=runInNewContext(source+'\nnew ShadowMaps(device)',{
      device,GPUTextureUsage:{},GPUBufferUsage:{},mat4:{lookAt:noop,ortho01:noop,multiply:noop}
    });
    const {encoder,timer,refs,snapshots}=capture();
    const sun=[0,1,0],bodies=[{pos:[0,0,0],radius:2}];
    shadows.encodeFloaterShadow(encoder,[],sun,noop,null);
    shadows.encodeSunShadow(encoder,sun,noop,timer);
    shadows.encodeFloaterShadow(encoder,bodies,sun,noop,timer);
    shadows.encodeFloaterShadow(encoder,bodies,sun,noop,null);
    return {refs,snapshots};
  }
  const after=sequence(transform(read(id),id));
  assert.deepEqual(after.snapshots,sequence(read(id)).snapshots);
  assert.equal(new Set(after.refs).size,2);
});

test('Post-processing retains no stale query when timestamps are off',()=>{
  const id='engine/PostFX.js';
  const method=transform(read(id),id).match(/^  encodeCompute\(encoder,[\s\S]*?^  \}/m)[0];
  const p=runInNewContext('({'+method+'})');
  Object.assign(p,{device:{queue:{writeBuffer:noop}},params:{autoExposure:true},
    _getSrcGroup:()=>({}),_expF32:new Float32Array(8),_compF32:new Float32Array(16)});
  const {encoder,timer,refs,snapshots}=capture();
  for(const t of [timer,null,timer])p.encodeCompute(encoder,1,2,.016,false,false,t);
  assert.equal(new Set(refs).size,1);
  assert.deepEqual(snapshots.map(s=>s.timestampWrites?.index),[0,undefined,1]);
});
