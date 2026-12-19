import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';
import {forestContact} from '../scripts/island/rainforest.mjs';

const photo=await loadStages(),root=new URL('../src/',import.meta.url).href;
const hooks=registerHooks({
  load(url,context,next){
    const file=next(url,context);
    if(!url.startsWith(root)||!url.endsWith('.js'))return file;
    const id=url.slice(root.length);
    return {...file,source:islandWeb(photo(Buffer.from(file.source).toString(),id),id)};
  }
});
const [{buildGroves},{buildTerrain},{TERRAIN_WGSL},{riverCenter,riverHalfWidth,buildValley,mountGorge},{channel}]=await Promise.all([
  import('../src/scene/groves.js'),import('../src/scene/terrainGeometry.js'),
  import('../src/scene/terrain.js'),import('../src/scene/valley.js'),import('../src/scene/headwaters.js'),
]).finally(()=>hooks.deregister());
const terrain=buildTerrain();
mountGorge(terrain,buildValley());
const {heightAt}=terrain;
const groves=buildGroves(heightAt,[]),trees=groves.scrub.filter(t=>t.forest);

test('all three canopy templates fit the culling bounds and memory budget',()=>{
  const {forest,lowForest}=groves;
  let bytes=64*trees.length;
  for(const mesh of [forest,forest.closeLeaves,lowForest]){
    const {positions:p,normals:n,indices,colors}=mesh;
    bytes+=3*p.byteLength+indices.byteLength;
    assert.ok(p.every(Number.isFinite)&&colors.every(Number.isFinite));
    assert.ok(indices.every(i=>i>=0&&i<p.length/3));
    for(let i=0;i<p.length;i+=3){
      assert.ok(Math.abs(p[i])<3&&Math.abs(p[i+2])<3&&p[i+1]>=-1&&p[i+1]<=4);
      assert.ok(Math.abs(Math.hypot(n[i],n[i+1],n[i+2])-1)<1e-5);
    }
    assert.ok(colors.some((v,i)=>i%3===1&&v<0));
  }
  assert.ok(forest.indices.length>lowForest.indices.length&&lowForest.indices.length<=3*200);
  assert.ok(forest.indices.length<=3*400&&forest.closeLeaves.positions.length<3*16000);
  assert.ok(bytes<1024*1024);
  assert.ok(TERRAIN_WGSL.includes('if(crownLeaf)'));
});

test('the three levels share spray endpoints with signed midrib coordinates for cutout leaves',()=>{
  function crowns({positions,normals,colors}){
    const leaves=[];
    for(let i=0;i<positions.length;i+=3)if(colors[i+1]<0){
      assert.ok(colors[i]>=0&&colors[i]<=1);
      assert.ok(colors[i+1]>=-3&&colors[i+1]<=-1);
      if(colors[i]!==0&&colors[i]!==1)continue;
      leaves.push([positions,normals,colors].map(a=>a.subarray(i,i+3).join(',')).join('/'));
    }
    return leaves;
  }
  const near=new Set(crowns(groves.forest.closeLeaves)),mid=new Set(crowns(groves.forest)),far=crowns(groves.lowForest);
  assert.ok(far.length>0&&far.every(sample=>mid.has(sample)));
  assert.ok([...mid].every(sample=>near.has(sample)));
});

test('close hardwoods have folded leaf blades, tapered limbs and bark coordinates',()=>{
  const {colors,leafUV}=groves.forest.closeLeaves;
  let wood=0;
  for(let i=0;i<colors.length;i+=3)if(colors[i+2]<0){
    wood++;
    assert.ok(colors[i]<=-1&&colors[i]>=-2,'hardwood shader marker');
  }
  assert.ok(wood>=300);
  assert.ok(leafUV.length>1000*4*7);
  for(let i=0;i<leafUV.length;i+=4){
    assert.ok(leafUV[i+1]>=0&&leafUV[i+1]<=1);
    assert.ok(Math.abs(leafUV[i+2])<=1);
    assert.ok(leafUV[i+3]>=0&&leafUV[i+3]<=1);
  }
});

test('close petioles touch the actual triangulated vein of their spray',()=>{
  const {positions,colors,leafUV}=groves.forest.closeLeaves;
  let cursor=0,vein=[];
  for(let i=0;i<leafUV.length;i+=4){
    if(leafUV[i+1]!==0)continue;
    const k=3*leafUV[i];
    while(cursor<k){
      if(colors[cursor+1]>=0){cursor+=3;continue;}
      vein=[];
      while(colors[cursor+1]<0){
        vein.push([0,1,2].map(d=>(positions[cursor+d]+positions[cursor+d+3])*.5));
        cursor+=6;
      }
    }
    assert.ok(vein.some((b,j)=>{
      if(!j)return false;
      const a=vein[j-1],v=b.map((x,d)=>x-a[d]),u=a.map((x,d)=>positions[k+d]-x);
      const dot=(p,q)=>p.reduce((s,x,d)=>s+x*q[d],0),t=dot(u,v)/dot(v,v);
      return t>=0&&t<=1&&Math.hypot(...u.map((x,d)=>x-t*v[d]))<1e-5;
    }));
  }
});

test('forest roots follow the rendered slope while preserving the cave and river cameras',()=>{
  assert.ok(trees.length>1500);
  assert.ok(trees.filter(p=>p.y>40).length>300);
  assert.ok(trees.filter(p=>p.z>42&&p.z<96&&Math.abs(p.x)<120).length>135);
  const banks=trees.filter(p=>p.z> -140&&p.z<110&&Math.abs(p.x-riverCenter(p.z))<43);
  assert.ok(banks.filter(p=>p.z<0).length>50&&banks.filter(p=>p.z>0).length>50);
  assert.ok(banks.some(p=>Math.hypot(p.x-11.08,p.z+122)<.4),'Crown detail inspection tree');
  for(const t of trees){
    const ground=heightAt(t.x,t.z);
    const r=.195*t.size;
    const fall=Math.hypot(heightAt(t.x+r,t.z)-heightAt(t.x-r,t.z),heightAt(t.x,t.z+r)-heightAt(t.x,t.z-r));
    assert.ok(fall<=3.3*r);
    assert.ok(ground>6&&t.y<ground&&t.y+1.32*t.height>ground);
    assert.ok(t.x<=-174||t.x>=-70||t.z<=111||t.z>=259);
    if(t.z>=0&&t.z<=20)assert.ok(Math.abs(t.x)>21);
  }
});

test('canopy shade varies across roots without staining the water or altering runoff',()=>{
  const points=[6,9,-2, 7,9,-2, 13,9,-2, 6,4,-2];
  const packed=new Float32Array(points.length*3).fill(.75);
  forestContact(points,packed,[{x:6,y:9,z:-2,size:1,forest:true},{x:13,y:9,z:-2,size:3}]);
  assert.ok(packed[6]<packed[15]&&packed[15]<.75);
  for(let i=0;i<packed.length;i++)if(i!==6&&i!==15)assert.equal(packed[i],.75);
});

test('main-island planting avoids the headwater turns, plunge pool and outlet',()=>{
  const {palms,grass,scrub}=groves;
  for(const p of [...palms,...grass,...scrub]){
    const {x,z}=p;
    if(z< -151||z>140)continue;
    const upper=z<0?channel(-z):null;
    const center=upper?upper.center:riverCenter(z);
    const width=upper?upper.width:riverHalfWidth(z);
    assert.ok(Math.abs(x-center)>width+1);
  }
});
