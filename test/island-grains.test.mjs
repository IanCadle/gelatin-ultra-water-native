import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';

const photo=await loadStages(),root=new URL('../src/',import.meta.url).href;
const hook=registerHooks({
  load(url,context,next){
    const file=next(url,context);
    if(!url.startsWith(root)||!url.endsWith('.js'))return file;
    const id=url.slice(root.length);
    return {...file,source:islandWeb(photo(Buffer.from(file.source).toString(),id),id)};
  }
});
const {TerrainSystem,TERRAIN_WGSL:shader}=await import('../src/scene/terrain.js').finally(()=>hook.deregister());

test('only the prewarmed near-sand variant uses explicit depth',()=>{
  const ground=Object.create(TerrainSystem.prototype);
  ground._pipes=new Map();
  ground.device={createRenderPipeline:p=>p};
  for(const msaa of [1,4]){
    const get=(bed,grains)=>ground.getPipeline(msaa,false,0,true,false,bed,grains);
    const macro=get(false,true),base=get(false,false),deep=get(true,false);
    assert.equal(macro,get(false,true));
    assert.notEqual(macro,base);
    assert.notEqual(macro,deep);
    assert.equal(macro.fragment.entryPoint,'fs_grains');
    assert.equal(base.fragment.entryPoint,'fs_terrain');
    assert.equal(deep.fragment.entryPoint,'fs_terrain');
    assert.deepEqual(macro.depthStencil,{format:'depth32float',depthWriteEnabled:true,depthCompare:'greater-equal'});
    assert.equal(macro.multisample.count,msaa);
  }
  assert.match(TerrainSystem.toString(),/this\.getPipeline\(msaa, false, 0, true, false, false, true\)/);
  assert.match(TerrainSystem.toString(),/this\.getPipeline\(1, false, 0, true, false, false, true\)/);
  assert.match(shader,/@builtin\(frag_depth\) depth: f32/);
  assert.match(shader,/depthOut=mineralZ\(i.clip,offset\)/);
  assert.match(shader,/return shadeTerrain\(i,false\).color/);
});

test('the projected analytic hit moves in front of sand and behind shallower occluders in reverse Z',()=>{
  assert.match(shader,/clip.z\+delta.z\*clip.w\)\/\(1.\+delta.w\*clip.w/);
  // W is forward distance. Use a finite far plane to exercise the
  // nonzero delta.z term too, including the camera's 12 cm near clip.
  for(const near of [.12,.02]){
    for(const far of [100,80000]){
      const a=-near/(far-near),b=far*near/(far-near);
      const z=w=>a+b/w;
      for(const w of [.15,.25,.49,.72]){
        for(const cosine of [.41,.78,1]){
          const shift=.00119*.4/cosine;
          const depth=(z(w)-a*shift/w)/(1-shift/w);
          assert.ok(depth>z(w)&&depth<z(w-2*shift));
          assert.ok(Math.abs(depth-z(w-shift))<1e-12);
          assert.ok(Math.fround(depth)>Math.fround(z(w)));
        }
      }
    }
  }
});

test('nine grain candidates cover both oblique camera and shadow rays',()=>{
  assert.match(shader,/intersectSand\(start,\s*slope,0\.\)/);
  assert.match(shader,/intersectSand\(start\+\(slope-light\)\*height,light,height\+\.027\)/);
  // A sphere clipped by a plane cannot have a wider projection or
  // stand higher than the original. Bound the longest principal axis.
  const [major,squash,lift]=['major','squash','lift'].map(name=>{
    const m=shader.match(new RegExp('let '+name+'=([.0-9]+)[+]([.0-9]+)[*]'));
    return Number(m[1])+Number(m[2]);
  });
  const inset=Number(shader.match(/delta=local-.*?\)\+([.0-9]+)/)[1]);
  const mid=Number(shader.match(/midpoint=base\+([.0-9]+)\*slope/)[1]);
  const rise=Number(shader.match(/centre=([.0-9]+)\*\(s.w-.5\)/)[1])*.5;
  const cosine=Number(shader.match(/detail\*smoothstep\(([.0-9]+),/)[1]);
  assert.ok(squash<=1);
  assert.ok(lift+rise<2*mid);
  assert.ok(major+mid/cosine<1+inset);
});

test('complete coastal shader validates with and without depth output',{skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  const result=await validateWgsl(shader);
  assert.ok(result.ok,result.error);
});
