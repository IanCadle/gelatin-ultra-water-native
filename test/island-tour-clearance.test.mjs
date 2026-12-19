import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';

// Sample the rendered triangles after the inlet, gorge and spring have been
// joined. The raw island height function alone would miss all three.
const photo=await loadStages(),root=new URL('../src/',import.meta.url).href;
const hooks=registerHooks({load(url,ctx,next){
  const file=next(url,ctx);
  if(!url.startsWith(root)||!url.endsWith('.js'))return file;
  const id=url.slice(root.length);
  return {...file,source:islandWeb(photo(Buffer.from(file.source).toString(),id),id)};
}});
const [{buildValley,mountGorge},{buildTerrain},{channel}]=await Promise.all([
  import('../src/scene/valley.js'),import('../src/scene/terrainGeometry.js'),
  import('../src/scene/headwaters.js'),
]).finally(()=>hooks.deregister());
const {islandRoute}=await import('../scripts/island/itinerary.mjs');
const {makeSpline}=await import('../scripts/island/spline.mjs');

test('drone path clears the joined terrain and stream floor at 10 Hz',()=>{
  const land=buildTerrain();
  mountGorge(land,buildValley());
  const rows=islandRoute(),duration=rows.at(-1)[0],sample=makeSpline(rows);
  const breaches=[],active=new Map();
  // Report the worst point of each contiguous excursion, including short
  // ones that would otherwise be obscured by a deeper clip elsewhere.
  function check(kind,t,depth,eye,chapter){
    if(depth<=1e-5){active.delete(kind);return;}
    let hit=active.get(kind);
    if(!hit){
      hit={kind,start:t,depth:0};
      active.set(kind,hit);
      breaches.push(hit);
    }
    hit.end=t;
    if(depth>hit.depth)Object.assign(hit,{t,depth,eye:[...eye],chapter});
  }
  for(let i=0;i<duration*10;i++){
    const t=i/10,{eye,chapter}=sample(t),[x,y,z]=eye;
    assert.ok(eye.every(Number.isFinite),'invalid eye at '+t+' s');
    const c=z<0&&z> -138?channel(-z):null;
    const stream=c&&Math.abs(x-c.center)<c.width+1?c:null;
    const ground=land.heightAt(x,z);
    assert.ok(Number.isFinite(ground),'invalid ground at '+t+' s');
    check('terrain',t,ground+(stream ? .8 : .15)-y,eye,chapter);
    check('channel',t,stream?stream.level+1.3-y:0,eye,chapter);
  }
  assert.equal(breaches.length,0,breaches.map(b=>
    b.kind+' '+b.start+'–'+b.end+' s, worst '+b.depth.toFixed(3)+' m at '+b.t+' s ('+
    b.chapter+') ['+b.eye.map(x=>x.toFixed(2)).join(', ')+']').join('\n'));
});

test('flight position, gaze and lens remain continuous across keys and the loop seam',()=>{
  const rows=islandRoute(),duration=rows.at(-1)[0],sample=makeSpline(rows);
  assert.equal(rows[0][0],0);
  // The sampler reuses its pose. Copy position and normalize the viewing
  // direction so changing the focus distance cannot mask a discontinuity.
  function pose(t){
    const {eye,target,fov}=sample(t);
    const forward=Array.from(eye,(v,i)=>target[i]-v);
    const length=Math.hypot(...forward);
    assert.ok(length>0&&Number.isFinite(length)&&fov>0&&fov<Math.PI,'invalid lens or aim at '+t+' s');
    return [[...eye],forward.map(v=>v/length),fov];
  }
  const delta=(a,b)=>Math.hypot(...a.map((v,i)=>v-b[i]));
  const eps=1e-5;
  for(let i=0;i<rows.length-1;i++){
    const t=rows[i][0];
    assert.ok(t<rows[i+1][0],'non-increasing key time at '+t+' s');
    const [eye,gaze,lens]=pose(t);
    for(const side of [i?t-eps:duration-eps,t+eps]){
      const [p,g,f]=pose(side);
      assert.ok(delta(eye,p)<.005,'position cut at '+t+' s');
      assert.ok(delta(gaze,g)<.0002,'gaze cut at '+t+' s');
      assert.ok(Math.abs(lens-f)<.0002,'lens cut at '+t+' s');
    }
  }
});
