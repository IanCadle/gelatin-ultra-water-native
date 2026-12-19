import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';

const photo=await loadStages();
const root=new URL('../src/',import.meta.url).href;
const hook=registerHooks({
  resolve(specifier,context,next){
    const result=next(specifier,context);
    return result.url.startsWith(root)&&result.url.endsWith('.js')
      ?{...result,url:result.url+'?strand'}:result;
  },
  load(url,context,next){
    const file=next(url,context);
    if(!url.startsWith(root)||!url.endsWith('.js?strand'))return file;
    const id=url.slice(root.length,url.indexOf('?'));
    const baseline=photo(Buffer.from(file.source).toString(),id);
    return {...file,source:islandWeb(baseline,id)};
  }
});
const [{TERRAIN_WGSL},{FOAM_BAKE_WGSL,bakeWaterTextures}]=await Promise.all([
  import('../src/scene/terrain.js'),import('../src/water/bakeTextures.js')
]).finally(()=>hook.deregister());

test('the bed shares the bake with 21 uploaded plates and the new foam slice',()=>{
  globalThis.GPUTextureUsage ??= {TEXTURE_BINDING:4,STORAGE_BINDING:8,COPY_DST:2};
  globalThis.GPUShaderStage ??= {COMPUTE:4};
  let dispatches=0,uploads=0;
  const same=x=>x;
  const pass={
    setPipeline(){},end(){},
    dispatchWorkgroups(){dispatches++;},
    setBindGroup(slot,group){
      assert.equal(group.entries.length,4);
      for(const {binding,resource} of group.entries){
        assert.equal(resource.dimension,group.layout.entries[binding].storageTexture.viewDimension);
        assert.equal(resource.arrayLayerCount,binding===1?24:1);
        assert.equal(resource.mipLevelCount,1);
      }
    }
  };
  const device={
    createTexture(info){return {...info,createView(desc){return {...desc,texture:this}}};},
    createBindGroupLayout:same,createPipelineLayout:same,createComputePipeline:same,
    createShaderModule:same,createBindGroup:same,
    createCommandEncoder:()=>({beginComputePass:()=>pass,finish(){}}),
    queue:{submit(){},writeTexture({origin},data,layout,size){
      uploads++;
      assert.deepEqual(origin,[0,0,1]);
      assert.deepEqual(size,[512,512,21]);
    }}
  };
  const mips={preparePow2(texture,w,h,levels,layers){
    assert.deepEqual(texture.size,[w,h,layers]);
    assert.equal(levels,10);
  },encode(){}};
  const {sand}=bakeWaterTextures(device,mips);
  assert.equal(dispatches,1);
  assert.equal(uploads,1);
  assert.deepEqual(sand.texture.size,[512,512,24]);
  assert.match(FOAM_BAKE_WGSL,/textureStore\(sandTex, vec2i\(gid.xy\), 22, mineralBed/);
});

test('individual sand, grit and cluster fields share physical gradients and wash out with the film',()=>{
  const count=Number(FOAM_BAKE_WGSL.match(/let count=([\d.]+);/)[1]);
  const samples=[...TERRAIN_WGSL.matchAll(/textureSampleGrad\(sandTex,linRepSmp,(\w+)\*p\*([\d.]+),22,\s*\1\*filmDx\*\2,\1\*filmDy\*\2\)/g)];
  assert.equal(samples.length,3);
  const scales=samples.map(m=>1000/(count*Number(m[2])));
  assert.ok(scales[0]>9&&scales[0]<16);
  assert.ok(scales[1]>3&&scales[1]<7);
  assert.ok(scales[2]>.8&&scales[2]<2);
  const fine=TERRAIN_WGSL.match(/quartz=textureSampleGrad\(sandTex,linRepSmp,p\*([\d.]+)\+vec2f\(.29,.63\),22,\s*filmDx\*\1,filmDy\*\1\)/);
  const mm=1000/(count*Number(fine[1]));
  assert.ok(mm>.6&&mm<.9);
  assert.match(TERRAIN_WGSL,/if\(!COAST_BED && hgt>-.21/);
  assert.ok(TERRAIN_WGSL.indexOf('let facing=tilt')<TERRAIN_WGSL.indexOf('mix(N, Ng, glaze'));
});

test('view and sun rays intersect the same filtered, submillimetre material',()=>{
  const shader=TERRAIN_WGSL;
  const field=shader.slice(shader.indexOf('fn grainSurface('),shader.indexOf('fn grainHit('));
  const taps=[...field.matchAll(/textureSampleLevel\(sandTex,linRepSmp,([^,]+(?:,\.63\))?),22,lod\.[xy]\)/g)];
  assert.deepEqual(taps.map(m=>m[1]),['p*18.1+vec2f(.29,.63)','axes*p*8.47']);
  assert.match(shader,/let resolve=detail\*\(1\.-smoothstep\(\.00026,\.00084,radius\)\);/);
  assert.ok(shader.indexOf('if(resolve>0.)')<shader.indexOf('let hit=grainHit('));
  assert.match(shader,/if\(gritResolvePx>0\. && resolve<1\.\)/);
  assert.match(shader,/let hit=p\+rise\*eyeSpan;\s*let face=gritSurface\(hit,lod\)/);
  assert.match(shader,/depth=\.00063\*\(1\.-\.17\*wash\)/);
  assert.match(shader,/let eyeSpan=eye\.xz\*\(depth\/max\(\.22,dot\(Ng,eye\)\)\)/);
  assert.match(shader,/let hit=grainHit\(p,eyeSpan,lod\);\s*let face=grainSurface\(hit,lod\)/);
  assert.match(shader,/let gap=z-grainSurface\(point,lod\).a;/);
  assert.match(shader,/grainSurface\(hit\+z\*span,lod\).a-\(h\+z\)/);
  assert.match(shader,/directSun \*= shadow\*grainSun/);
  assert.match(shader,/skyVisibility = i.vCol.r \* grainSky \* coveLight/);
});

test('WebGPU validates the bake and opaque fragments together',{skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  for(const shader of [FOAM_BAKE_WGSL,TERRAIN_WGSL]){
    const result=await validateWgsl(shader);
    assert.ok(result.ok,result.error);
  }
});
