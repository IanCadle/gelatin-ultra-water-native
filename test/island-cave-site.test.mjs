import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';
import {north,west,world,headlandGroves,inletHeight} from '../scripts/island/cave-site.mjs';
import {caveViews} from '../scripts/island/cave-scene.mjs';

// Exercise the mesh used for placement and the source shared with the
// shore worker, including interpolation at the boundary of refined cells.
const photo=await loadStages();
const sourceRoot=new URL('../src/',import.meta.url).href;
const hooks=registerHooks({
  load(url,ctx,next){
    const file=next(url,ctx);
    if(!url.startsWith(sourceRoot)||!url.endsWith('.js'))return file;
    const id=url.slice(sourceRoot.length);
    return {...file,source:islandWeb(photo(Buffer.from(file.source).toString(),id),id)};
  }
});
const [{buildTerrain},{islandHeight}]=await Promise.all([
  import('../src/scene/terrainGeometry.js'),import('../src/scene/islandHeight.js')
]).finally(()=>hooks.deregister());
const {heightAt}=buildTerrain();

test('the inlet passes under all cameras and into the side gallery',()=>{
  for(const [name,[eye]] of Object.entries(caveViews)){
    const [x,y,z]=world(eye);
    assert.ok(heightAt(x,z)<y-2,name);
  }
  for(const height of [heightAt,islandHeight]){
    for(let across=-5;across<=5;across+=.5)for(let depth=-14;depth<=36;depth+=.5){
      const [x,,z]=world([across,0,depth]);
      assert.ok(height(x,z)<-1.5,'obstructed pool at '+[x,z]);
    }
    // A corner of the amber vent used to have a triangle of sunlit sand.
    const [x,,z]=world([-16.71,1.41,38.19]);
    assert.ok(height(x,z)<-1);
  }
});

test('both sea cliffs join higher ground behind the cave, leaving the rest of the coast alone',()=>{
  for(const height of [heightAt,islandHeight]){
    for(const across of [-27,27])for(let depth=8;depth<=52;depth++){
      const [x,,z]=world([across,0,depth]);
      assert.ok(height(x,z)>10,'disconnected shoulder at '+[x,z]);
    }
    for(let across=-27;across<=27;across++){
      const [x,,z]=world([across,0,52]);
      assert.ok(height(x,z)>10,'disconnected back wall at '+[x,z]);
    }
  }
  for(const [u,v] of [[-64,27],[64,17],[14,78],[14,-76]]){
    for(const h of [-2.12,0,4.6,16.3])assert.equal(inletHeight(u,v,h),h);
  }
});

test('the submerged approach has no sharp sill across the camera path',()=>{
  for(const height of [heightAt,islandHeight]){
    for(let across=-12;across<=12;across+=2){
      const bed=d=>height(west-d,north+across);
      for(let d=-50;d<=-20;d++){
        assert.ok(Math.abs(bed(d)-bed(d-1))<.14,'steep inlet at '+[across,d]);
      }
      for(let d=-74;d<=-30;d++)assert.equal(inletHeight(across,d,.2),.2);
    }
  }
});

test('the sea-facing shelf descends from the high headland in asymmetric benches',()=>{
  const sample=(u,v)=>{
    const [x,,z]=world([u,0,v]);
    return heightAt(x,z);
  };
  let fall=0;
  for(let d=0;d<=12;d++)fall+=sample(28,d)-sample(-28,d);
  assert.ok(fall/13>11,'forested north spur above tidal shelf');
  assert.ok(sample(-28,16)>sample(-28,1)+6,'lower spur rises inland');
  for(let x=-37;x<=37;x++)assert.ok(sample(x,-15)<-.8,'exposed sand at the toe');
  for(let x=14;x<=18;x+=.5)assert.ok(sample(x,-11)<-1.6,'sand through the overhang');
  assert.ok(sample(50,0)<2,'sand climbing the north wall');
  for(let x=-10;x<=10;x++)for(let z=7;z<=30;z++){
    assert.ok(sample(x,z)<-1.85,'ridge blocking the aperture at '+[x,z]);
  }
  // Both points on the fault used to rise to isolated pinnacles above
  // the arch when viewed from the oblique entrance camera.
  for(const depth of [10.98,19.1]){
    assert.ok(sample(-21.66,depth)<24,'detached peak on the gallery rim');
  }
});

test('headland groves have repeatable roots supported by actual rock triangles',()=>{
  const grow=()=>{
    const groves={palms:[],scrub:[]};
    headlandGroves(groves,heightAt,west,north);
    return groves;
  };
  const a=grow();
  assert.deepEqual(a,grow());
  assert.ok(a.palms.length>0&&a.scrub.length>0);
  for(const p of [...a.palms,...a.scrub]){
    assert.ok(p.y>.3&&p.y<heightAt(p.x,p.z));
    assert.ok(Math.abs(p.z-north)>17);
  }
});
