import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';

const photo=await loadStages();
const root=new URL('../src/',import.meta.url);
function source(id) {
  return islandWeb(photo(readFileSync(new URL(id,root),'utf8'),id),id);
}
const file='scene/shoal.js';
const web=source(file).replace(/from '([.][.][^']+)'/g,(_,path)=>
    "from '"+new URL(path,new URL(file,root)).href+"'");
const {createShoal,SHOAL_WGSL:shader}=await import('data:text/javascript;base64,'+Buffer.from(web).toString('base64'));

test('fish receive the existing comparison sampler and both scene depth maps at the refracted entry point',()=>{
  assert.match(source('main.js'),/createShoal\(device, sharedBuf, quality.msaa, caustics, samplers, shadows\)/);
  const stages=globalThis.GPUShaderStage,usage=globalThis.GPUBufferUsage;
  globalThis.GPUShaderStage??={VERTEX:1,FRAGMENT:2};
  globalThis.GPUBufferUsage??={VERTEX:32,INDEX:16,COPY_DST:8};
  const identity=x=>x;
  let bindings;
  const device={createBuffer(){return {destroy(){}};},queue:{writeBuffer(){}},
    createBindGroupLayout:identity,createBindGroup(group){bindings=group;return group;},
    createShaderModule:identity,createPipelineLayout:identity,createRenderPipeline:identity};
  const shadow={sunDepthView:{},floatDepthView:{}};
  const sampler={linRep:{},cmp:{}};
  try{
    const fish=createShoal(device,{},4,{nearView:{},deepView:{}},sampler,shadow);
    fish.dispose();
    const entry=i=>bindings.entries.find(e=>e.binding===i).resource;
    const layout=i=>bindings.layout.entries.find(e=>e.binding===i);
    assert.equal(layout(4).sampler.type,'comparison');
    assert.equal(layout(5).texture.sampleType,'depth');
    assert.equal(layout(6).texture.sampleType,'depth');
    assert.equal(entry(4),sampler.cmp);
    assert.equal(entry(5),shadow.sunDepthView);
    assert.equal(entry(6),shadow.floatDepthView);
  }finally{
    if(stages===undefined)delete globalThis.GPUShaderStage;
    if(usage===undefined)delete globalThis.GPUBufferUsage;
  }
  assert.match(shader,/sampleCombinedShadow\(vec3f\(entry.x,0.,entry.y\)\)/);
  assert.equal(shader.match(/waveCaustic\(entry,/g)?.length,1);
  assert.doesNotMatch(shader,/texture(?:Sample|Gather|Load)\((?:sun|float)ShadowTex/);
});

test('fish caustics preserve neutral illumination, darken troughs and cap focused sunlight',()=>{
  const use=shader.match(/let focused=[^;]+;\s*let focus=[^;]+;/)?.[0];
  assert.ok(use);
  const focus=runInNewContext(`(caustic,w)=>{
    const u_w={foamTintCaustic:{w}};
    ${use}
    return focus;
  }`,{mix:(a,b,t)=>a+(b-a)*t,clamp:(x,a,b)=>Math.min(b,Math.max(a,x))});
  for(const w of [0,.25,.8,1,3]){
    assert.equal(focus(1,w),1);
    let prev=0;
    for(let i=0;i<=128;i++){
      const value=focus(i/32,w);
      assert.ok(value>=prev&&value<=4.3);
      if(!w)assert.equal(value,1);
      prev=value;
    }
  }
  assert.ok(focus(.62,1)<.62);
  assert.ok(focus(2,1)>2);
});

test('thin gill and iris markings fade below pixel size without widening into dark borders',()=>{
  const use=shader.match(/fn fishLine\([^{}]+\{([^}]+)\}/)?.[1];
  assert.ok(use);
  const line=runInNewContext(`(d,r,aa)=>{${use}}`,{
    min:Math.min,max:Math.max,abs:Math.abs,
    smoothstep:(a,b,x)=>{const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t);},
  });
  for(const r of [.0034,.0045,.016,.027]){
    assert.equal(line(0,r,.0009),1);
    assert.equal(line(r+.001,r,.0009),0);
    assert.equal(line(r,r,.002),line(-r,r,.002));
    assert.ok(line(0,r,8*r)<=.125);
  }
});
