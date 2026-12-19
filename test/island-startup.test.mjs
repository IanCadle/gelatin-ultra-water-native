import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';
import {watchIslandPipelines,yieldIslandBoot} from '../scripts/island/startup.mjs';

test('startup reports real completion counts after terrain, without stepping backwards',()=>{
  const display=[];
  const show=(...args)=>display.push(args);
  const progress={done:17,total:52};
  watchIslandPipelines({total:0},show);
  assert.equal(display.length,0);
  watchIslandPipelines(progress,show);
  for(let i=18;i<=52;i++)progress.onChange(i,52);
  assert.deepEqual(display[0],[65,'Preparing graphics · 17 / 52']);
  assert.deepEqual(display.at(-1),[76,'Preparing graphics · 52 / 52']);
  assert.ok(display.every(([p],i)=>!i||p>=display[i-1][0]));
});

test('a loading yield gives pending work a full task turn',async()=>{
  let ran=false;
  setTimeout(()=>{ran=true;},0);
  await yieldIslandBoot();
  assert.ok(ran);
});

test('transferred terrain and river restore the exact triangulated height queries',async()=>{
  const photo=await loadStages(),root=new URL('../src/',import.meta.url).href;
  const hooks=registerHooks({
    load(url,context,next){
      const file=next(url,context);
      if(!url.startsWith(root)||!url.endsWith('.js'))return file;
      const id=url.slice(root.length);
      return {...file,source:islandWeb(photo(Buffer.from(file.source).toString(),id),id)};
    }
  });
  try{
    const {buildTerrain,restoreIslandGround}=await import('../src/scene/terrainGeometry.js');
    const {buildValley,valleyGround,mountGorge}=await import('../src/scene/valley.js');
    const original=buildTerrain(),river=buildValley();
    const saved=globalThis.self;
    let data;
    try{
      globalThis.self={postMessage(value,buffers){
        data=structuredClone(value,{transfer:buffers});
        assert.equal(value.land.positions.byteLength,0);
        assert.equal(value.bankPlates.indices.byteLength,0);
        assert.equal(value.drainage.headwaters.vertices.byteLength,0);
      }};
      await import('../scripts/island/terrain-worker.mjs');
      self.onmessage();
    }finally{
      if(saved===undefined)delete globalThis.self;
      else globalThis.self=saved;
    }
    const {land,drainage}=data;
    restoreIslandGround(land);
    drainage.heightAt=valleyGround(drainage);
    assert.deepEqual(land.positions,original.positions);
    assert.deepEqual(land.indices,original.indices);
    assert.deepEqual(drainage.positions,river.positions);
    for(const merged of [false,true]){
      if(merged){mountGorge(land,drainage);mountGorge(original,river);}
      for(const [x,z] of [[0,134],[-8.2,132.5],[146,179],[-104,186],[-3,-63],[0,0],[910,3]]){
        assert.equal(land.heightAt(x,z),original.heightAt(x,z));
        assert.equal(land.heightAt.upperBound(x,z,5),original.heightAt.upperBound(x,z,5));
        assert.equal(drainage.heightAt(x,z),river.heightAt(x,z));
      }
    }
  }finally{hooks.deregister();}
});
