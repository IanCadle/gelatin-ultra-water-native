import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {loadStages} from '../scripts/photo-scene.mjs';
import {webStages} from '../scripts/island-web.mjs';
import {transform} from '../scripts/island/leaf-light.mjs';

const photo=await loadStages(),root=new URL('../src/',import.meta.url).href;
let before,after;
const hook=registerHooks({
  load(url,context,next){
    const file=next(url,context);
    if(!url.startsWith(root)||!url.endsWith('.js'))return file;
    const id=url.slice(root.length);
    let source=photo(Buffer.from(file.source).toString(),id);
    for(const stage of webStages){
      const original=source;
      source=stage(source,id);
      if(stage===transform && id==='scene/terrain.js'){
        before=original;
        after=source;
      }
    }
    return {...file,source};
  }
});
const {TerrainSystem,TERRAIN_WGSL:shader}=await import('../src/scene/terrain.js').finally(()=>hook.deregister());

test('only grove transitions and single-sampled foliage use cutouts, only multisampled crowns enable coverage',()=>{
  const ground=Object.create(TerrainSystem.prototype);
  ground._pipes=new Map();
  ground.device={createRenderPipeline:p=>p};
  for(const samples of [1,4]){
    for(const [main,mirror] of [[false,false],[true,false],[false,true]]){
      for(const mode of [0,1,3,4,5,6,7,8,9,10,11,255]){
        const tree=mode===9||mode===10;
        const pipe=ground.getPipeline(samples,mode===3||tree||mode===11,mode,main,mirror);
        assert.equal(pipe.multisample.alphaToCoverageEnabled,tree&&samples===4);
        assert.equal(pipe.vertex.constants.SURFACE,tree||mode===11?3:mode);
        assert.equal(pipe.fragment.entryPoint,tree?
          (mode===9?'fs_sprays':'fs_crown')+(samples===1?'_single':''):mode===11?'fs_grove_transition':'fs_terrain');
        if(mode===10)assert.deepEqual(pipe.fragment.constants,{COAST_MIRROR:Number(mirror)});
        assert.equal(pipe.depthStencil.depthWriteEnabled,true);
      }
    }
  }
  const discard=shader.split(/\bfn /).filter(f=>f.includes('discard;'));
  assert.deepEqual(discard.map(f=>f.split('(')[0]).sort(),
    ['fs_crown','fs_crown_single','fs_grove_transition','fs_sprays','fs_sprays_single']);
  for(const body of discard)assert.match(body,/!groveSample\(i\)/);
  for(const body of discard.filter(f=>!f.includes('_single(')))
    assert.match(body,/if\(!groveSample\(i\)\)\{discard;\}/);
});

test('the canopy material reuses existing leaf, palm and straight-grain wood layers',()=>{
  assert.ok(before&&after);
  const calls=s=>s.match(/@binding\(\d+\)|\btextureSample\w*\(/g).sort();
  assert.deepEqual(calls(before),calls(after));
  assert.equal(transform(before,'scene/groves.js'),before);
  assert.match(shader,/materialPoint = vec3f\(v.col.r,v.col.g\+2.,41.\)/);
  assert.match(shader,/sprayCoverage\(i.jetLocal.xy,footprint\)/);
  assert.match(shader,/select\(select\(18,16,bark\),14,hardwood\)/);
  assert.match(shader,/select\(17,15,p.z < -28.\)/);
  assert.throws(()=>transform(before.replace('fn plantTissue(',''),'scene/terrain.js'),/leaf-light/);
});
