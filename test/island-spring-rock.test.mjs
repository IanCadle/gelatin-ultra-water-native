import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';
import {springRock} from '../scripts/island/spring-rock.mjs';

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
const {heightAt}=mountGorge(buildTerrain(),buildValley());
const crags={
  positions:new Float32Array(9),normals:new Float32Array(9),colors:new Float32Array(9),
  indices:new Uint32Array([0,1,2]),tiles:[{firstIndex:0,indexCount:3}]
};
springRock(crags,heightAt);
const {positions:p,normals:q,indices:ix,colors:col}=crags;

test('the spring fits one bounded cliff tile and all exposed seams return into the gorge',()=>{
  assert.ok(p.byteLength+q.byteLength+ix.byteLength+col.byteLength<1024*1024);
  assert.deepEqual([...ix.slice(0,3)],[0,1,2]);
  const {firstIndex,indexCount,bounds}=crags.tiles[1];
  assert.equal(firstIndex,3);
  assert.equal(indexCount,ix.length-3);
  const edges=new Set(),n=p.length/3;
  for(let i=9;i<p.length;i+=3){
    assert.ok(Math.abs(Math.hypot(q[i],q[i+1],q[i+2])-1)<1e-6);
    for(let j=0;j<3;j++)assert.ok(p[i+j]>=bounds[j]&&p[i+j]<=bounds[j+3]);
  }
  for(let k=firstIndex;k<ix.length;k++){
    const a=ix[k],b=ix[k+(k%3===2?-2:1)];
    assert.ok(a>=3&&a<n);
    if(col[a*3+2]!==0)continue; // Roots and leaves are open by design.
    const edge=n*Math.min(a,b)+Math.max(a,b);
    if(!edges.delete(edge))edges.add(edge);
  }
  assert.ok(edges.size>0);
  for(const edge of edges){
    const a=3*Math.floor(edge/n),b=3*(edge%n);
    for(let u=0;u<=1;u+=.1){
      const x=p[a]*(1-u)+p[b]*u,y=p[a+1]*(1-u)+p[b+1]*u,z=p[a+2]*(1-u)+p[b+2]*u;
      assert.ok(y<heightAt(x,z),'open spring seam near '+[x,y,z]);
    }
  }
});

// Cast a horizontal ray from the brink towards the spring and locate the
// first rock face. Ignore leaves and the occasional root draping over it.
function firstRock(x,y){
  let closest=-Infinity;
  for(let i=3;i<ix.length;i+=3){
    const a=3*ix[i],b=3*ix[i+1],c=3*ix[i+2];
    if(col[a+2])continue;
    const x1=p[b]-p[a],x2=p[c]-p[a],y1=p[b+1]-p[a+1],y2=p[c+1]-p[a+1];
    const det=x1*y2-y1*x2;
    if(Math.abs(det)<1e-10)continue;
    const u=((x-p[a])*y2-(y-p[a+1])*x2)/det;
    const v=((y-p[a+1])*x1-(x-p[a])*y1)/det;
    if(u<0||v<0||u+v>1)continue;
    const z=(1-u-v)*p[a+2]+u*p[b+2]+v*p[c+2];
    if(z<-121.5)closest=Math.max(z,closest);
  }
  return closest;
}

test('water emerges from a recessed channel with a solid brow at the drop',()=>{
  for(const x of [-3.95,-3,-2.1,-1,-.3]){
    const channel=firstRock(x,60.85),brow=firstRock(x,63.6);
    assert.ok(channel>-127.5&&channel<-125);
    assert.ok(brow>-124&&brow<-121.5);
  }
});
