import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';
import {compactGorge,watershedAngles} from '../scripts/island/watershed.mjs';
import {ridgeScreen} from '../scripts/island/ridge-cull.mjs';

const photo=await loadStages(),root=new URL('../src/',import.meta.url).href;
const hooks=registerHooks({load(url,ctx,next){
  const file=next(url,ctx);
  if(!url.startsWith(root)||!url.endsWith('.js'))return file;
  const id=url.slice(root.length);
  return {...file,source:islandWeb(photo(Buffer.from(file.source).toString(),id),id)};
}});
const [{buildValley,mountGorge},{buildTerrain}]=await Promise.all([
  import('../src/scene/valley.js'),import('../src/scene/terrainGeometry.js')
]).finally(()=>hooks.deregister());

test('the visible gorge perimeter is buried under one continuous island',()=>{
  const land=buildTerrain(),coast=land.heightAt,away=coast(-98,73);
  const g=mountGorge(land,buildValley());
  assert.equal(g.heightAt,land.heightAt);
  assert.equal(g.heightAt(-98,73),away);
  const {positions:p,indices:ix}=g;
  const edges=new Set(),sz=p.length/3;
  let read=0;
  for(const t of g.tiles){
    assert.equal(t.firstIndex,read);
    for(let n=0;n<t.indexCount;n++){
      const k=read+n,i=ix[k],j=ix[k+(n%3===2?-2:1)];
      const edge=sz*Math.min(i,j)+Math.max(i,j);
      if(!edges.delete(edge))edges.add(edge);
      for(let a=0;a<3;a++)assert.ok(p[i*3+a]>=t.bounds[a]&&p[i*3+a]<=t.bounds[a+3]);
    }
    read+=t.indexCount;
  }
  assert.equal(read,ix.length);
  assert.ok(edges.size>100);
  let breach=-Infinity;
  for(const e of edges){
    const a=3*Math.floor(e/sz),b=3*(e%sz);
    for(let t=0;t<=1;t+=.25){
      const x=p[a]*(1-t)+t*p[b],y=p[a+1]*(1-t)+t*p[b+1],z=p[a+2]*(1-t)+t*p[b+2];
      breach=Math.max(breach,y-coast(x,z));
    }
  }
  assert.ok(breach<0,'exposed cut edge by '+breach+' m');
  for(const x of [39,47,57])for(let z=125;z<140;z+=.25)
    assert.ok(Math.abs(g.heightAt(x,z)-g.heightAt(x,z+.25))<.45,'outlet trench at '+x+','+z);
});

test('compact terrain preserves triangle winding, vertex attributes and WebGPU word alignment',()=>{
  const grid=new Float32Array(9*7).map((_,i)=>i*.25);
  const t={positions:new Float32Array(3*7),indices:new Uint32Array([5,0,3,3,0,6,6,5,3])};
  const packed=compactGorge(t,grid);
  assert.equal(packed.indices.byteLength%4,0);
  assert.equal(packed.vertices.length,4*9);
  for(let k=0;k<t.indices.length;k++)for(let a=0;a<9;a++)
    assert.equal(packed.vertices[packed.indices[k]*9+a],grid[t.indices[k]*9+a]);
});

test('hidden groups require a solid intervening ridge across their full width',()=>{
  const p=[-20,18,-24,20,18,-24,-20,18,24,20,18,24];
  const hidden=ridgeScreen({positions:p,indices:[0,1,2,1,2,3]});
  const eye=[0,4,65],box=[-4,0,-65,4,9,-60];
  assert.equal(hidden(eye,box),true);
  assert.equal(hidden(eye,[-4,0,-65,4,51,-60]),false);
  assert.equal(hidden(eye,[-4,0,-65,92,9,-60]),false);
  assert.equal(hidden(null,box),false);
  assert.equal(hidden([0,-4,65],box),false);
});

test('the live viewer exposes the entire route and stages the tour texture after first render',()=>{
  const live=readFileSync(new URL('../scripts/island/live.html',import.meta.url),'utf8');
  const main=islandWeb(photo(readFileSync(new URL('../src/main.js',import.meta.url),'utf8'),'main.js'),'main.js');
  for(const view of Object.keys(watershedAngles)){
    assert.ok(live.includes("'"+view+"'"));
    assert.ok(main.includes('inspect("'+view+'"'));
  }
  assert.match(main,/const firstReadback = renderFrame\(0\);\nsky.stageTourImage\?\.\(\);/);
  assert.match(main,/river\.draw\(pass,ctx\.opaqueColorView/);
});
