import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {loadStages} from '../scripts/photo-scene.mjs';
import {webStages} from '../scripts/island-web.mjs';
import {transform as highlands} from '../scripts/island/highlands.mjs';
import {rimAnchors} from '../scripts/island/canopy.mjs';

const photo=await loadStages(),root=new URL('../src/',import.meta.url).href;
const hook=registerHooks({
  load(url,context,next) {
    const file=next(url,context);
    if(!url.startsWith(root)) return file;
    const [id,base]=url.slice(root.length).split('?');
    if(!id.endsWith('.js')) return file;
    const stages=base?webStages.filter(fn=>fn!==highlands):webStages;
    return {...file,source:stages.reduce((s,fn)=>fn(s,id),photo(Buffer.from(file.source).toString(),id))};
  }
});
const [ridge,base,shade,groves,coast]=await Promise.all([
  import('../src/scene/terrainGeometry.js'),import('../src/scene/terrainGeometry.js?base'),
  import('../src/scene/terrain.js'),import('../src/scene/groves.js'),import('../src/scene/groves.js?base')
]).finally(()=>hook.deregister());
const land=ridge.buildTerrain(),original=base.buildTerrain();

test('upland drainage respects dry limits, cave, tile bounds and all beach triangles',()=>{
  const {positions:p,indices,runoff,tiles}=land;
  assert.deepEqual(indices,original.indices);
  assert.equal(p.length,original.positions.length);
  assert.equal(runoff.length,p.length/3);
  let channels=0,ledges=0;
  for(let j=0;j<runoff.length;j++) {
    const x=p[j*3],z=p[j*3+2],y=p[j*3+1],prev=original.positions[j*3+1];
    assert.ok(runoff[j]>=0 && runoff[j]<=1);
    assert.ok(y<=prev);
    if(prev<=6 || (x>=-165&&x<=-79&&z>=122&&z<=250)) {
      assert.equal(y,prev);
      assert.equal(runoff[j],0);
    } else {
      assert.ok(y>=6);
      if(runoff[j]>.52)channels++;
      if(y<prev-1)ledges++;
    }
  }
  assert.ok(channels>150 && ledges>1800);
  for(const tile of tiles) {
    for(let k=tile.firstIndex;k<tile.firstIndex+tile.indexCount;k++) {
      const y=p[indices[k]*3+1];
      assert.ok(y>=tile.aabb[1] && y<=tile.aabb[4]);
    }
  }
});

test('upland planting reuses instanced shrub templates within the GPU budget',()=>{
  const a=groves.buildGroves(land.heightAt,[]),b=coast.buildGroves(original.heightAt,[]);
  const instances=g=>g.palms.length+g.scrub.length+g.grass.length;
  const delta=instances(a)-instances(b);
  // Allow four-byte indices even if the compact path is unavailable,
  // including one 4x4 matrix per additional bush.
  let bytes=delta*64;
  for(const m of [a.brush,a.lowBrush,a.canopy,a.lowCanopy]){
    bytes+=3*m.positions.byteLength+m.indices.byteLength;
    assert.ok(m.positions.every(Number.isFinite)&&m.normals.every(Number.isFinite));
    assert.ok(m.positions.length===m.normals.length&&m.positions.length===m.colors.length);
    assert.ok(m.indices.every(i=>3*i<m.positions.length));
  }
  assert.ok(a.brush.indices.length>a.lowBrush.indices.length);
  const brush=a.scrub.filter(s=>s.upland);
  assert.ok(brush.length>150);
  assert.ok(brush.every(s=>s.x<=-173 || s.x>=-71 || s.z<=114 || s.z>=258));
  assert.ok(delta>0 && bytes<1024*1024,'additional GPU bytes: '+bytes);
});

test('rock anchors form a planted outer crest and frame an open skylight',()=>{
  const coords=rimAnchors();
  assert.deepEqual(coords,rimAnchors());
  let palms=0,cliff=0,back=0;
  assert.equal(coords.length%5,0);
  for(let k=0;k<coords.length;k+=5){
    const x=coords[k]*.01,y=coords[k+1]*.01,z=coords[k+2]*.01;
    assert.ok(Math.hypot(x-.806,z-19.74)>6.1);
    if(coords[k+3]===2)palms++;
    if(x>10&&z<0&&y>18)cliff++;
    if(x<7&&x>-6&&z>29)back++;
  }
  assert.ok(palms>0&&palms<=3&&cliff>80&&back>20);
});

test('the western shoulder descends across the two exposed ridge remnants',()=>{
  const northern=land.heightAt(-196,187);
  const southern=land.heightAt(-194,210);
  assert.ok(original.heightAt(-194,210)>35);
  assert.ok(southern>17&&southern<31);
  assert.ok(northern>southern+6&&northern<46);
  // Leave the adjacent gully open rather than filling it up to the lip.
  assert.ok(land.heightAt(-204,214)<=original.heightAt(-204,214));
});

test('weathering and relief share the same triplanar footprint on steep walls',()=>{
  const shader=shade.TERRAIN_WGSL;
  assert.ok(shader.includes('let area = faceNormal*faceNormal;'));
  assert.ok(shader.includes('shotStone(weather,w,6,terrainDX*.213,terrainDY*.213)'));
  assert.ok(shader.includes('surfaceSlope(weather,w,7,terrainDX*.213,terrainDY*.213)'));
  assert.ok(shader.includes('let stream = clamp(1.-i.vCol.b,0.,1.)'));
});
