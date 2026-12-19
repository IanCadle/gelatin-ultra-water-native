import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {mat4} from '@gelatin/engine/core';
import {buildTerrain} from '../src/scene/terrainGeometry.js';
import {schools} from '../src/scene/shoal.js';
import {buildSquid,squidPose,transform} from '../scripts/island/reef-squid.mjs';
import {marineAngles} from '../scripts/island/inspect.mjs';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';

test('reef squid has paired fins and eyes, eight arms and two clubs',()=>{
  const {vertices:v,indices:ix}=buildSquid();
  assert.deepEqual(buildSquid(),{vertices:v,indices:ix});
  assert.ok(v.byteLength+ix.byteLength<512*1024);
  assert.ok(v.every(Number.isFinite));
  const parent=Array.from({length:v.length/10},(_,i)=>i);
  const find=i=>{while(parent[i]!==i)i=parent[i];return i;};
  for(let k=0;k<ix.length;k+=3){
    const a=ix[k],b=ix[k+1],c=ix[k+2];
    assert.ok(Math.max(a,b,c)<parent.length);
    assert.ok(a!==b&&b!==c&&c!==a);
    assert.equal(v[10*a+3],v[10*b+3]);
    assert.equal(v[10*a+3],v[10*c+3]);
    parent[find(b)]=find(a);
    parent[find(c)]=find(a);
  }
  const parts=Array.from({length:7},()=>new Set());
  for(let i=0;i<v.length;i+=10){
    parts[v[i+3]].add(find(i/10));
    assert.ok(Math.abs(Math.hypot(v[i+4],v[i+5],v[i+6])-1)<1e-5);
    assert.ok(Math.hypot(v[i],v[i+1],v[i+2])<.21);
  }
  assert.deepEqual(parts.map(p=>p.size),[1,1,2,8,2,1,2]);
});

function camera([eye,target]){
  const projection=new Float32Array(16),view=projection.slice(),vp=view.slice();
  mat4.perspectiveReversedZ(50*Math.PI/180,16/9,.12,80000,projection);
  mat4.lookAt(eye,target,[0,1,0],view);
  mat4.multiply(projection,view,vp);
  return vp;
}
const wide=[[0,-4,250],[0,-4.8,242]];
const close=marineAngles['Reef squid'];

test('squid clears the fish and seabed over repeated orbits and stays in frame at both cuts',()=>{
  const {heightAt}=buildTerrain();
  const reef=schools.find(s=>s.reef);
  const p=new Float32Array(8);
  const vp=camera(wide),shot=camera(close);
  const project=(m,k)=>m[k]*p[0]+m[k+4]*p[1]+m[k+8]*p[2]+m[k+12];
  let last=null,slow=Infinity,fast=0;
  for(let i=0;i<60*120;i++){
    assert.equal(squidPose(i/60,p),p);
    assert.ok(p.every(Number.isFinite));
    assert.ok(p[1]-.11>Math.max(heightAt(p[0],p[2])+.4,reef.bounds[4]));
    assert.ok(p[1]<-1.85);
    assert.ok(Math.hypot(p[4],p[5],p[6])>.3);
    if(last){
      const speed=60*Math.hypot(p[0]-last[0],p[1]-last[1],p[2]-last[2]);
      slow=Math.min(slow,speed);
      fast=Math.max(fast,speed);
    }
    last=p.slice();
    assert.ok(Math.abs(project(vp,1))<.96*project(vp,3));
    if(i===60||i===145){
      assert.ok(project(shot,3)>.26);
      assert.ok(Math.abs(project(shot,0))<.25*project(shot,3));
      assert.ok(Math.abs(project(shot,1))<.32*project(shot,3));
    }
  }
  assert.ok(slow<.075&&fast>.15&&fast<.32);
});

test('web shoal shares caustics, skips distant uploads, and releases all squid resources',async()=>{
  const id='scene/shoal.js',file=new URL('../src/'+id,import.meta.url);
  const input=readFileSync(file,'utf8');
  const base=(await loadStages())(input,id);
  assert.equal(transform(base,'main.js'),base);
  assert.ok(!base.includes('SQUID_WGSL'));
  let web=islandWeb(base,id);
  assert.ok(web.includes('SQUID_WGSL'));
  web=web.replace(/from '([.][.][^']+)'/g,(_,path)=>"from '"+new URL(path,file).href+"'");
  const {SQUID_WGSL,createShoal}=await import('data:text/javascript;base64,'+Buffer.from(web).toString('base64'));
  assert.match(SQUID_WGSL,/waveCaustic\(entry,/);
  assert.match(SQUID_WGSL,/sampleCombinedShadow\(vec3f\(entry/);
  if(process.env.WATER_WGSL_VALIDATOR){
    const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR));
    const validation=await validateWgsl(SQUID_WGSL);
    assert.ok(validation.ok,validation.error);
  }
  const originalUsage=globalThis.GPUBufferUsage,originalStage=globalThis.GPUShaderStage;
  globalThis.GPUBufferUsage??={VERTEX:32,INDEX:16,COPY_DST:8};
  globalThis.GPUShaderStage??={VERTEX:1,FRAGMENT:2};
  const live=new Set(),draws=[],uploads=[];
  const identity=x=>x;
  const device={
    createBuffer({label,size}){
      const buf={label,size,destroy(){assert.ok(live.delete(buf));}};
      live.add(buf);
      return buf;
    },
    queue:{writeBuffer(buf,offset,src){if(buf.label==='uw-squid-motion')uploads.push(src.slice());}},
    createBindGroupLayout:identity,createBindGroup:identity,createShaderModule:identity,
    createRenderPipeline:identity,createPipelineLayout:identity,
  };
  let pipeline;
  const pass={
    setPipeline(p){pipeline=p;},setBindGroup(){},setVertexBuffer(){},setIndexBuffer(){},
    drawIndexed(count){if(pipeline.label==='uw-squid')draws.push([count,pipeline.multisample.count]);},
  };
  try{
    const shoal=createShoal(device,{},4,{nearView:{},deepView:{}},{linRep:{},cmp:{}},
      {sunDepthView:{},floatDepthView:{}});
    for(const pose of [[[0,83,250],[0,-2,243]],[[0,-4,250],[0,-4,260]]]){
      shoal.draw(pass,camera(pose),pose[0],4,1);
    }
    assert.equal(uploads.length,0);
    shoal.draw(pass,camera(wide),wide[0],4,1);
    shoal.draw(pass,camera(close),close[0],1,2.4);
    const n=buildSquid().indices.length;
    assert.deepEqual(draws,[[n,4],[n,1]]);
    assert.deepEqual(uploads[1],squidPose(2.4,new Float32Array(8)));
    shoal.dispose();
    assert.equal(live.size,0);
  }finally{
    if(originalUsage===undefined)delete globalThis.GPUBufferUsage;
    if(originalStage===undefined)delete globalThis.GPUShaderStage;
  }
});
