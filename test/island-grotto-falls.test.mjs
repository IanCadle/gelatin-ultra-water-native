import test from 'node:test';
import assert from 'node:assert/strict';
import {pathToFileURL} from 'node:url';
import {fallsWGSL,makeGrottoFalls,turbulence} from '../scripts/island/grotto-falls.mjs';

test('plunge pool turbulence is deterministic and mipmapped to 1 × 1',()=>{
  const a=turbulence();
  assert.deepEqual(a,turbulence());
  assert.equal(a.byteLength,256*256*2);
  const writes=[],calls=[],pipelines=[];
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
  const pass={setPipeline(){},setBindGroup(i,g){calls.push(g.entries[0].resource.buffer);},draw(){}};
  const previous=globalThis.GPUTextureUsage;
  globalThis.GPUTextureUsage={TEXTURE_BINDING:4,COPY_DST:2};
  try{
    const effect=makeGrottoFalls(device,'main','reflected');
    effect.draw(pass);effect.mirror(pass);
    assert.deepEqual(calls,['main','reflected']);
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
test('falling sheet and the droplet plume compile as WGSL',async t=>{
  if(!process.env.WATER_WGSL_VALIDATOR)return t.diagnostic('Set WATER_WGSL_VALIDATOR to validate WGSL');
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR));
  const result=validateWgsl(fallsWGSL);
  assert.ok(result.ok,result.error);
});
