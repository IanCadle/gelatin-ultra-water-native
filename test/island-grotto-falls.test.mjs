import test from 'node:test';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {fallsWGSL,makeGrottoFalls,turbulence} from '../scripts/island/grotto-falls.mjs';

test('plunge pool turbulence is deterministic and mipmapped to 1 × 1',()=>{
  const a=turbulence();
  assert.deepEqual(a,turbulence());
  assert.equal(a.byteLength,256*256*2);
  const writes=[],calls=[],draws=[],pipelines=[];
  let released=0;
  const equal=d=>d;
  const device={
    createShaderModule:equal,createSampler:equal,createBindGroupLayout:equal,
    createPipelineLayout:equal,createBindGroup:equal,
    createRenderPipeline(d){pipelines.push(d);return d;},
    createTexture(d){
      assert.equal(d.mipLevelCount,9);
      return {createView:()=>({}),destroy:()=>released++};
    },
    queue:{writeTexture(dst,data,layout,[n,h]){
      assert.equal(h,n);
      assert.equal(layout.bytesPerRow,2*n);
      assert.equal(n,256>>dst.mipLevel);
      writes.push(data.slice(0,2*n*n));
    }}
  };
  const pass={setPipeline(){},setBindGroup(i,g){calls.push(g.entries[0].resource.buffer);},
    draw(vertices,instances){draws.push([vertices,instances]);}};
  const previous=globalThis.GPUTextureUsage;
  globalThis.GPUTextureUsage={TEXTURE_BINDING:4,COPY_DST:2};
  try{
    const effect=makeGrottoFalls(device,'main','reflected');
    effect.draw(pass);effect.mirror(pass);
    assert.deepEqual(calls,['main','reflected']);
    assert.deepEqual(draws,[[106,48],[4,1600],[106,48],[4,1600]]);
    assert.ok(draws.slice(0,2).reduce((n,[v,i])=>n+v*i,0)<12000);
    assert.equal(pipelines.length,2);
    assert.equal(writes.length,9);
    assert.deepEqual(writes[0],a);
    for(const value of writes.at(-1))assert.ok(value>=124&&value<=132);
    for(const p of pipelines){
      assert.equal(p.depthStencil.depthWriteEnabled,false);
      assert.equal(p.depthStencil.depthCompare,'greater-equal');
      const target=p.fragment.targets[0];
      assert.equal(target.format,'rgba16float');
      assert.equal(target.blend.alpha.dstFactor,'one');
      assert.equal(target.blend.alpha.srcFactor,'zero');
    }
    effect.destroy();
    assert.equal(released,1);
  }finally{
    if(previous===undefined)delete globalThis.GPUTextureUsage;
    else globalThis.GPUTextureUsage=previous;
  }
});
test('outer sheets feed over the measured bench from the spring down to the pool',()=>{
  // Cross sections in the finished basalt mesh. A disconnected second
  // emitter, a hanging last row or a launch in front of the lip fails.
  const groups=expr=>fallsWGSL.match(expr).slice(1).map(Number);
  const [start,length,n]=groups(/,(-[.\d]+)\+row\*\(([.\d]+)\/([.\d]+)\.\),outer/);
  const [hit]=groups(/let contact=max\(0\.,age-([.\d]+)\)/);
  const [run]=groups(/let flight2=max\(0\.,contact-([.\d]+)\)/);
  const [x0,span,z]=groups(/let impact=vec2f\(([.\d]+)\+([.\d]+)\*s,([.\d]+)\+/);
  const [lipX,fan,lipZ,slant]=groups(/let lip=vec2f\(([.\d]+)\+([.\d]+)\*s,([.\d]+)-([.\d]+)\*s/);
  const [y0,rise,edge,drift]=groups(/let bench=mix\(([.\d]+)\+([.\d]+)\*s,([.\d]+)\+([.\d]+)\*s,turn/);
  assert.ok(start<0&&Math.abs(start+length-hit)<1e-5);
  const tau=start+52*length/n-hit-run;
  for(const [x,rock] of [[6,5.89],[6.3,5.97],[6.5,6.05]]){
    const u=(x-x0)/span;
    assert.ok(0<=u&&u<=1&&Math.abs(z-27.2)<.1);
    assert.ok(Math.abs(y0+rise*u-rock)<.15);
    assert.ok(lipX+fan*u>x&&lipZ-slant*u<z-.44);
    assert.ok(edge+drift*u-.88*tau-4.905*tau*tau<0);
  }
});
test('falling sheet and the droplet plume compile as WGSL',async t=>{
  if(!process.env.WATER_WGSL_VALIDATOR)return t.diagnostic('Set WATER_WGSL_VALIDATOR to validate WGSL');
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR));
  const result=validateWgsl(fallsWGSL);
  assert.ok(result.ok,result.error);
});
