import assert from 'node:assert/strict';
import test from 'node:test';
import {registerHooks} from 'node:module';
import {createSpatialWorld} from '@gelatin/engine/sim';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';

const root=new URL('../src/',import.meta.url).href;
const photo=await loadStages();
const hook=registerHooks({
  load(url,context,next){
    const file=next(url,context);
    if(!url.startsWith(root)||!url.endsWith('.js'))return file;
    const id=url.slice(root.length);
    const source=photo(Buffer.from(file.source).toString(),id);
    return {...file,source:islandWeb(source,id)};
  }
});
const [{buildCrags},{buildValley,riverCenter,riverHalfWidth},{applyValleyVisibility},{buildRiverGroves}]=await Promise.all([
  import('../src/scene/crags.js'),import('../src/scene/valley.js'),import('../src/scene/valleyVisibility.js'),
  import('../src/scene/groves.js'),
]).finally(()=>hook.deregister());
const ground=buildValley(), rock=buildCrags(ground.heightAt);

test('web gorge has more detail close to the fall with bounded memory, valid faces and no exposed thin wedges',()=>{
  const {positions:p,indices:ix,normals:n,colors,tiles,anchors}=rock;
  assert.ok(ix.length>40000*3);
  assert.ok(p.byteLength+ix.byteLength+n.byteLength+colors.byteLength < 2*1024*1024);
  assert.ok(tiles.length<=14);
  for(const side of [-1,1])assert.ok(anchors.filter(a=>side*a.x>0).length>=16);
  for(const a of anchors)assert.ok(a.y>ground.heightAt(a.x,a.z)+.29);
  for(let j=0;j<p.length;j+=3)assert.ok(Math.abs(Math.hypot(n[j],n[j+1],n[j+2])-1)<1e-5);
  const exposed=i=>p[i+1]>ground.heightAt(p[i],p[i+2]);
  for(let i=0;i<ix.length;i+=3){
    const a=3*ix[i], b=3*ix[i+1], c=3*ix[i+2];
    const area=(p[b]-p[a])*(p[c+1]-p[a+1])-(p[c]-p[a])*(p[b+1]-p[a+1]);
    assert.ok(area>1e-7);
    const span=k=>Math.max(p[a+k],p[b+k],p[c+k])-Math.min(p[a+k],p[b+k],p[c+k]);
    const h=span(1);
    if(h<.4&&exposed(a)&&exposed(b)&&exposed(c))assert.ok(span(2)<(h<.1?1.4:2));
  }
});

test('web visibility is rebaked against the new cliff vertices with overhead silhouettes',()=>{
  const {positions:p,normals:n,colors:c}=rock;
  const original=c.slice();
  applyValleyVisibility(ground,rock);
  // The beds overlap. A sample above the terrain can still be buried in
  // another ledge. Trace toward the pool to isolate the visible surface.
  const world=createSpatialWorld();
  let hidden;
  try{
    world.addBody({type:'static',shape:'trimesh',positions:p,indices:rock.indices});
    const origins=p.slice(),rays=new Float32Array(p.length);
    for(let i=2;i<p.length;i+=3){
      origins[i]+=.025;
      rays[i]=1;
    }
    hidden=world.raycastBatch(origins,rays,26).hit.slice();
  }finally{
    world.dispose();
  }
  let up=0,down=0,tops=0,undersides=0;
  let oblique=0,aligned=0;
  const slope=Math.tan(Math.PI/16);
  for(let j=0;j<p.length;j+=3){
    assert.equal(c[j],original[j]);
    assert.equal(c[j+2],original[j+2]);
    if(hidden[j/3]||p[j+1]<=ground.heightAt(p[j],p[j+2]))continue;
    if(n[j+1]>.68){up+=c[j+1];tops++}
    if(n[j+1]<-.68){down+=c[j+1];undersides++}
    // Measure exposed cuts around the falls rather than buried rims or
    // the flat fronts of slabs. A normal projected onto the cliff plane
    // is perpendicular to the visible joint. Count angles close to either
    // axis within half of a 22.5 degree sector.
    const x=Math.abs(n[j]),y=Math.abs(n[j+1]);
    if(Math.abs(p[j])<=15&&p[j+1]>=2&&p[j+1]<=32&&x*x+y*y>=.12){
      if(Math.min(x,y)<slope*Math.max(x,y))aligned++;
      else oblique++;
    }
  }
  // Require a useful number of faces of each orientation independent of
  // how many normals are shared between the sides of a softened edge.
  assert.ok(tops+undersides>2000&&Math.min(tops,undersides)>.3*(tops+undersides));
  assert.ok(up/tops>down/undersides+.045);
  assert.ok(oblique+aligned>5000&&oblique>2*aligned,'too many axis-aligned joints in the near cliff');
});

test('both fern levels keep nine folded leaves attached to one buried crown',()=>{
  const {thicket,lowThicket}=buildRiverGroves(ground.heightAt,riverCenter,riverHalfWidth);
  for(const {positions:p,indices:ix,normals:n,colors,leafUV} of [thicket,lowThicket]){
    assert.ok(p[1]<-.15&&p[0]===0&&p[2]===0);
    assert.equal(ix.filter(i=>i===0).length,18);
    assert.equal(leafUV.length*3,p.length*4);
    assert.ok(colors.every(v=>v>0&&v<1));
    for(let j=0;j<n.length;j+=3)assert.ok(Math.abs(Math.hypot(n[j],n[j+1],n[j+2])-1)<1e-5);
    for(let j=0;j<ix.length;j+=3){
      const a=3*ix[j],b=3*ix[j+1],c=3*ix[j+2];
      const u=k=>p[b+k]-p[a+k],v=k=>p[c+k]-p[a+k];
      const area=Math.hypot(u(1)*v(2)-u(2)*v(1),u(2)*v(0)-u(0)*v(2),u(0)*v(1)-u(1)*v(0));
      assert.ok(area>1e-7);
    }
  }
});
