import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb,webStages} from '../scripts/island-web.mjs';
import {transform} from '../scripts/island/foam-detail.mjs';

const root=new URL('../src/',import.meta.url).href;
const compose=await loadStages();
const raw=id=>readFileSync(new URL(root+id),'utf8');
function assembly(id){
  const photo=compose(raw(id),id);
  const slot=webStages.indexOf(transform);
  assert.ok(slot>=0);
  const before=webStages.slice(0,slot).reduce((s,f)=>f(s,id),photo);
  return {before,after:transform(before,id)};
}
const ocean=assembly('water/OceanSurface.js'),terrain=assembly('scene/terrain.js');
const bake=assembly('water/bakeTextures.js').after;

test('Foam keeps resolved water and multisampled terrain compatible within WebGPU limits',()=>{
  for(const {before,after} of [ocean,terrain]){
    for(const re of [/@group\([^\n]+/g,/\btexture\w+\s*\(\s*\w+/g,/multisample:\s*\{[^}]+\}/g,
      /\b(?:dpdx|dpdy|fwidth)\([^)]*\)/g]){
      assert.deepEqual(after.match(re)?.filter(line=>!line.includes('foamBubbles')),before.match(re));
    }
    assert.doesNotMatch(after,/@builtin\(sample_(index|mask)\)/);
  }
  assert.match(ocean.after,/@group\(0\) @binding\(17\) var foamBubbles: texture_2d<f32>/);
  assert.match(ocean.after,/binding: 17, resource: shore.foamBubbles/);
  assert.match(assembly('main.js').after,/shore.foamBubbles=tex.bubbles/);
  assert.match(ocean.after,/multisample:\s*\{ count: 1 \}/);
  assert.match(terrain.after,/multisample:\s*\{ count: msaa \}/);
  assert.match(terrain.after,/stranded=.*smoothstep\(\.001,\.027,sw.x\)/);
  assert.match(ocean.after,/let membrane=clamp\(micro.r/);
  const curl=code=>code.match(/fn fs_curl\([^]*?\n\}/)[0];
  assert.equal(curl(ocean.after),curl(ocean.before));
});

test('The periodic bubble layer has a filtered 2D view and three physical scales with screen footprint gates',()=>{
  assert.match(bake,/textureStore\(sandTex, vec2i\(gid.xy\), 23, bubblePack\(uv\)\)/);
  assert.match(bake,/bubbles:sand.createView\(\{dimension:'2d',baseArrayLayer:23,arrayLayerCount:1\}\)/);
  assert.match(bake,/preparePow2\(sand, size, size, mipLevelCount, 24,/);
  assert.match(bake,/let id=mod2\(tile\+g,n\)/);
  const n=Number(bake.match(/fn bubblePack[^]*?let n=([\d.]+);/)[1]);
  const taps=[...ocean.after.matchAll(/textureSampleGrad\(foamBubbles,linRepSmp,((?:rot|spin)\*)?parcel\*([\d.]+),\s*\1dxXZ\*\2,\1dyXZ\*\2\)/g)];
  assert.equal(taps.length,3);
  const [large,tiny,beads]=taps.map(t=>1/(n*Number(t[2])));
  assert.ok(large>.012&&large<.024);
  assert.ok(tiny>.002&&tiny<.006);
  assert.ok(beads>.001&&beads<.002);
  assert.match(ocean.after,/if\(cover>\.042 && footprint<\.009 && dist<11\.\)/);
  assert.match(ocean.after,/if\(footprint<\.0034\)/);
  assert.match(ocean.after,/if\(footprint<\.0009 && cover>\.20\)/);
  assert.match(ocean.after,/let resolved=1\.-smoothstep\(\.0004,\.0009,footprint\)/);
  assert.match(ocean.after,/let parcel=\(i.vXZ-runTravel\)/);
  assert.match(ocean.after,/transpose\(rot\)\*\(tiny.ba-\.5\)/);
});

test('The radial wake trace never samples the same strip twice as the wash widens',()=>{
  const [offset,scale]=ocean.after.match(/let radius=([\d.]+)\+([\d.]+)\*travel/).slice(1).map(Number);
  const travelRate=Number(ocean.after.match(/let travel=([\d.]+)\*s\*speed/)[1]);
  const decay=Number(ocean.after.match(/let speed=1\.\/\(1\.\+([\d.]+)\*s\)/)[1]);
  const extra=Number(ocean.after.match(/-outflow\*\(([\d.]+)\*sw.g\)/)[1]);
  for(let s=0;s<=56;s+=.25){
    const travel=travelRate*s/(1+decay*s);
    const radius=offset+scale*travel;
    // Even at maximum additional lateral flow (sw.g = 1), the centre
    // stays on axis and the order of cross-track material points holds.
    const trace=x=>x-(travel+extra)*x/Math.hypot(radius,x);
    assert.equal(trace(0),0);
    for(let i=-64;i<=64;i++)assert.ok(trace((i+1)/32)>trace(i/32));
  }
});

test('Wave flow changes stretch without changing the direction or amplitude of filtered motion at wraps',()=>{
  // A unit swell vector determines both the texture frame and its Jacobian.
  // Test the map against finite differences on both sides of a reversal.
  const [across,bias]=ocean.after.match(/stretch=mat2x2f\(vec2f\(([\d.]+),0\.\)-([\d.]+)\*axis.x/).slice(1).map(Number);
  for(const angle of [0,.62,1.51,2.14,Math.PI,4.55]){
    const x=Math.cos(angle),y=Math.sin(angle);
    const stretch=(a,b)=>[across*a-bias*x*(x*a+y*b),across*b-bias*y*(x*a+y*b)];
    const major=Math.hypot(...stretch(x,y)),minor=Math.hypot(...stretch(-y,x));
    assert.ok(major>.55&&major<1&&minor>1);
    const a=stretch(-6,178),b=stretch(-5.999,177.998),step=stretch(.001,-.002);
    for(let i=0;i<2;i++)assert.ok(Math.abs(b[i]-a[i]-step[i])<1e-12);
  }
  assert.match(ocean.after,/let flowDx=stretch\*traceDx/);
  assert.match(ocean.after,/let flowDy=stretch\*traceDy/);
  assert.match(ocean.after,/let wb = smoothstep\(0.0, 1.0, abs\(2.0 \* f0 - 1.0\)\)/);
  const smooth=t=>t*t*(3-2*t);
  const phase=t=>t-Math.floor(t);
  const parcel=t=>{
    const f=phase(t),g=phase(t+.5);
    const a=Math.sin(Math.floor(t)*3+f),b=Math.cos(Math.floor(t+.5)*7+g);
    return a+(b-a)*smooth(Math.abs(2*f-1));
  };
  for(let k=-4;k<=8;k++)assert.ok(Math.abs(parcel(k*.5-1e-6)-parcel(k*.5+1e-6))<.000003);
});

test('Thin cell walls transmit the wet surface while fresh dense foam stays white',()=>{
  const attenuation=Number(ocean.after.match(/let filmOpacity=1\.-([.\d]+)\*cloudTransmission/)[1]);
  for(const cosine of [.08,.47,.76,1]){
    let previous=0;
    for(let i=0;i<=100;i++){
      const dens=i/100;
      const tau=(.14+1.79*dens)*(.47+dens)*(.36+.64*dens)/Math.max(.43,cosine);
      const alpha=1-attenuation*Math.exp(-tau);
      assert.ok(alpha>previous&&alpha<1);
      if(!i)assert.ok(alpha<.35);
      if(i===100)assert.ok(alpha>.95);
      previous=alpha;
    }
  }
});

async function loadProductionModules(){
  const hook=registerHooks({
    resolve(spec,ctx,next){
      const m=next(spec,ctx);
      return m.url.startsWith(root)&&m.url.endsWith('.js')?{...m,url:m.url+'?detail'}:m;
    },
    load(url,ctx,next){
      const m=next(url,ctx);
      if(!url.startsWith(root)||!url.endsWith('.js?detail'))return m;
      const id=url.slice(root.length,url.indexOf('?'));
      return {...m,source:islandWeb(compose(Buffer.from(m.source).toString(),id),id)};
    }
  });
  return Promise.all([
    import('../src/water/OceanSurface.js'),import('../src/scene/terrain.js'),import('../src/water/bakeTextures.js')
  ]).finally(()=>hook.deregister());
}
const [{OCEAN_SURFACE_WGSL,OceanSurface},{TERRAIN_WGSL},{FOAM_BAKE_WGSL}]=await loadProductionModules();

test('The assembled normal, wake, debug and curl pipelines share the bubble view in both ocean parities',()=>{
  globalThis.GPUBufferUsage??={VERTEX:1,INDEX:2,COPY_DST:4,STORAGE:8};
  globalThis.GPUShaderStage??={VERTEX:1,FRAGMENT:2,COMPUTE:4};
  const layouts=[];
  const same=x=>x;
  const device={
    queue:{writeBuffer(){}},createBuffer:same,createBindGroupLayout:same,
    createPipelineLayout:same,createBindGroup:same,createShaderModule:same,
    createComputePipeline:same,createRenderPipeline(p){layouts.push(p.layout);return p;}
  };
  const foamBubbles={};
  const surface=new OceanSurface(device,{},{dispViews:[{},{}]},{foamBubbles},{},{},{},{});
  assert.ok(layouts.length>=4);
  for(const {bindGroupLayouts} of layouts){
    const reads=bindGroupLayouts.flatMap(g=>g.entries).filter(e=>e.texture&&(e.visibility&GPUShaderStage.FRAGMENT));
    assert.ok(reads.length<=16);
    assert.equal(bindGroupLayouts[0].entries.find(e=>e.binding===17).texture.viewDimension,'2d');
  }
  assert.equal(surface.bg0.length,2);
  for(const {entries} of surface.bg0)assert.equal(entries.find(e=>e.binding===17).resource,foamBubbles);
});

test('Production terrain and ocean shaders validate with the web foam layer',{skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  for(const wgsl of [OCEAN_SURFACE_WGSL,TERRAIN_WGSL,FOAM_BAKE_WGSL]){
    const result=await validateWgsl(wgsl);
    assert.ok(result.ok,result.error);
  }
});
