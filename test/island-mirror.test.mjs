import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { transform } from '../scripts/island/mirror.mjs';
import { loadStages } from '../scripts/photo-scene.mjs';

// Exercise the browser module without installing global loader hooks or
// requiring WebGPU on the test host.
const name='engine/PlanarReflection.js';
const file=new URL('../src/'+name,import.meta.url);
const modified=transform(readFileSync(file,'utf8'),name)
  .replaceAll("from '@gelatin/engine/core'",'from '+JSON.stringify(import.meta.resolve('@gelatin/engine/core')))
  .replaceAll("from './frustum.js'",'from '+JSON.stringify(new URL('./frustum.js',file).href));
const flags=`const GPUTextureUsage={COPY_DST:2,TEXTURE_BINDING:4,STORAGE_BINDING:8,RENDER_ATTACHMENT:16};
const GPUBufferUsage={COPY_DST:8,UNIFORM:64};`;
const { PlanarReflection }=await import('data:text/javascript;base64,'+Buffer.from(flags+modified).toString('base64'));

function fixture(){
  const textures=[],passes=[];
  const device={
    queue:{writeTexture(){},writeBuffer(){}},
    createBuffer(){return {destroy(){}};},
    createTexture(desc){
      const tex={desc,createView(){return {tex}},destroy(){this.destroyed=true;}};
      textures.push(tex);
      return tex;
    }
  };
  const mirror=new PlanarReflection(device,{prepareNpot2D(){return [];}});
  const render=(cam,on=true)=>mirror.encodeRender({
    beginRenderPass(desc){passes.push(desc);return {end(){}};}
  },cam,on,()=>{});
  mirror.setSize(1920,1080);
  return {mirror,textures,passes,render};
}

test('Island reflections use the original depth target and retire its view on resize',()=>{
  const {mirror,textures,passes,render}=fixture();
  const eye=[-.3,1.7,5],target=[0,.08,-3];
  assert.equal(render({eye,target}),true);
  const previous=mirror.depthTex;
  assert.equal(textures.length,3,'one fallback, one HDR target, one depth target');
  assert.equal(passes.length,1);
  assert.equal(previous.desc.format,'depth32float');
  assert.equal(previous.desc.usage&20,20);
  const depth=passes[0].depthStencilAttachment;
  assert.equal(depth.view.tex,previous);
  assert.equal(depth.depthStoreOp,'store');
  mirror.setSize(1920,1080);
  assert.equal(mirror.depthTex,previous);
  mirror.setSize(975,713);
  assert.equal(previous.destroyed,true);
  assert.notEqual(mirror.depthView.tex,previous);
  assert.equal(render({eye,target},false),false);
  assert.equal(render({eye:[0,-.02,1],target}),false);
  assert.equal(mirror.active,false);
  assert.equal(passes.length,1);
  assert.equal(render({eye,target}),true);
  assert.equal(passes[1].depthStencilAttachment.view.tex,mirror.depthTex);
  mirror.dispose();
  assert.ok(textures.every(t=>t.destroyed));
});

function mul(m,[x,y,z,w]) {
  return [0,1,2,3].map(i=>m[i]*x+m[i+4]*y+m[i+8]*z+m[i+12]*w);
}
test('Island oblique depth reconstructs near hulls and distant reflectors without shifting the flat-water mirror',()=>{
  const {mirror,render}=fixture();
  let hits=0;
  for(const h of [.1,.6,2.15,7.1,23]){
    const eye=[13,h,169],target=[15,.04,158];
    assert.ok(render({eye,target,near:.12}));
    const m=mirror.textureMatrix;
    for(const dx of [-3,-.7,0,.7,3])for(const y of [.16,.6,1.2,5])for(const dz of [-2,-7,-11,-31]){
      const world=[13+dx,y,169+dz];
      const ndc=mul(mirror.reflViewProj,[...world,1]);
      const depth=ndc[2]/ndc[3];
      if(depth<0||depth>1||Math.max(Math.abs(ndc[0]),Math.abs(ndc[1]))>ndc[3])continue;
      const d=[dx,y+h,dz];
      for(const k of [.31,1.4,2.8]){
        const projected=mul(m,[...d.map(v=>v*k),0]);
        const ratio=m[14]/(depth*projected[3]-projected[2]);
        assert.ok(Math.abs(ratio*k-1)<.0004,'depth reconstruction error');
        assert.ok(Math.abs(projected[0]/projected[3]-(.5+.5*ndc[0]/ndc[3]))<.00003);
        assert.ok(Math.abs(projected[1]/projected[3]-(.5-.5*ndc[1]/ndc[3]))<.00003);
        hits++;
      }
    }
  }
  assert.ok(hits>150);
  mirror.dispose();
});

test('Reflected depth joins the shared water bind group without exceeding browser texture limits',async()=>{
  const id='water/OceanSurface.js';
  const path=new URL('../src/'+id,import.meta.url);
  const stages=await loadStages();
  const base=stages(readFileSync(path,'utf8'),id);
  const src=(base.includes('var reflectedDepth:')?base:transform(base,id))
    .replace(/from '(\.\.?\/[^']+)'/g,(_,spec)=>'from '+JSON.stringify(new URL(spec,path).href));
  const module=flags+'const GPUShaderStage={VERTEX:1,FRAGMENT:2,COMPUTE:4};'+src;
  const {OceanSurface}=await import('data:text/javascript;base64,'+Buffer.from(module).toString('base64'));
  const identity=o=>o;
  const device={
    queue:{writeBuffer(){}},createBuffer:()=>({destroy(){}}),
    createBindGroupLayout:identity,createBindGroup:identity,createShaderModule:identity,
    createPipelineLayout:identity,createRenderPipeline:identity,createComputePipeline:identity,
  };
  const surface=new OceanSurface(device,{},{dispViews:[{},{}],parity:0},{},{},{},{},{});
  const entries=surface.pipeline.layout.bindGroupLayouts.flatMap(group=>group.entries);
  assert.ok(entries.filter(e=>e.texture&&(e.visibility&2)).length<=16);
  const pass={setPipeline(){},setBindGroup(){},setVertexBuffer(){},setIndexBuffer(){},drawIndexed(){}};
  const color={},depth={},reflected={},first={},next={};
  const draw=map=>surface.draw(pass,color,depth,reflected,null,.87,16/9,map);
  draw(first);
  const a=surface._bg1;
  assert.equal(a.entries.find(e=>e.binding===3).resource,first);
  draw(first);
  assert.equal(surface._bg1,a);
  draw(next);
  assert.notEqual(surface._bg1,a);
  assert.equal(surface._bg1.entries.find(e=>e.binding===3).resource,next);
  surface.dispose();
});

test('Grazing refraction does not stamp a straight piling silhouette onto a crest',async()=>{
  const id='water/OceanSurface.js';
  const stage=await loadStages();
  const base=stage(readFileSync(new URL('../src/'+id,import.meta.url),'utf8'),id);
  const shader=transform(base,id);
  // These scalar WGSL statements are also valid JS. Exercise the actual
  // coefficients across a pillar edge with an otherwise unchanged bent ray.
  const ray=shader.match(/let nearWave = [^;]*;\s*let crossWave = [^;]*;\s*let bedPath = [^;]*;\s*let path = [^;]*;/);
  const hit=shader.match(/transmission = mix\([^;]*;\s*keep = [^;]*;\s*submergedSolid = [^;]*;\s*thick = [^;]*;/);
  assert.ok(ray&&hit);
  const solve=runInNewContext(`(thick,keep,viewSlope=.08,dist=6,bed=3,amount=1)=>{
    let down=.6,raised=1,receiver=0,transmission=1,submergedSolid=0;
    ${ray[0]}
    ${hit[0]}
    return [path,transmission,keep,submergedSolid,thick*viewSlope];
  }`,{
    min:Math.min,max:Math.max,mix:(x,y,t)=>x*(1-t)+y*t,
    smoothstep:(a,b,x)=>{const t=Math.max(0,Math.min(1,(x-a)/(b-a)));return t*t*(3-2*t);},
  });
  for(const length of [1.12,3.5,7,18,120])for(const trust of [0,.46,1]){
    assert.deepEqual([...solve(length,trust)],[5,trust,1,0,3]);
  }
  for(const args of [[.1,0],[1,0,.75],[1,0,.05,50],[1,0,.05,4,.1],[1,0,.05,4,3,0]]){
    const [path,transmission,keep]=solve(...args);
    assert.equal(transmission,1);assert.equal(keep,0);
    assert.ok(path<=args[0]);
  }
  assert.match(shader,/T = transmission \* exp/);
  for(const tap of ['textureSampleLevel(sceneColorTex','sampleSceneDepthRZ(']){
    assert.equal(shader.split(tap).length,base.split(tap).length,'No extra scene taps');
  }
});
