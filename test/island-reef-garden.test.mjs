import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';
import {applyReefVisibility} from '../src/scene/reefVisibility.js';

const photo=await loadStages(),root=new URL('../src/',import.meta.url).href;
const hook=registerHooks({
  load(url,context,next){
    const file=next(url,context);
    if(!url.startsWith(root))return file;
    const [id,base]=url.slice(root.length).split('?');
    if(!id.endsWith('.js'))return file;
    const source=photo(Buffer.from(file.source).toString(),id);
    return {...file,source:base?source:islandWeb(source,id)};
  }
});
const [{buildTerrain},before,after]=await Promise.all([
  import('../src/scene/terrainGeometry.js'),import('../src/scene/reef.js?base'),import('../src/scene/reef.js')
]).finally(()=>hook.deregister());
const {heightAt}=buildTerrain();
const reef=after.buildReef(heightAt);
test('the original reef and its visibility bake remain byte-identical',()=>{
  const old=before.buildReef(heightAt);
  applyReefVisibility(old);
  applyReefVisibility(reef);
  for(const field of ['positions','colors','normals','indices']){
    assert.ok(Buffer.from(old[field].buffer).equals(Buffer.from(reef[field].buffer)),field);
  }
});

test('reef extensions share culling bounds, avoid the shoal and fit a local 16-bit draw range',()=>{
  const {positions:p,normals:n,indices:ix,colors:c}=reef.garden;
  assert.ok(p.length===n.length&&p.length===c.length);
  assert.ok(p.length>30000 && p.length<=3*65536 && ix.every(i=>3*i<p.length));
  assert.ok(c.every(Number.isFinite));
  for(let j=0;j<p.length;j+=3){
    const x=p[j],y=p[j+1],z=p[j+2];
    assert.ok(x>=-25&&x<=25&&y>=-10&&y<=-.25&&z>=214&&z<=265);
    assert.ok(Math.abs(Math.hypot(n[j],n[j+1],n[j+2])-1)<.0001);
    if(Math.abs(x)<5&&z>243.4&&z<248.15)assert.ok(y< -4.96||y> -2.47);
  }
  for(let j=0;j<ix.length;j+=3){
    const a=3*ix[j],b=3*ix[j+1],d=3*ix[j+2];
    assert.ok(c[a+1]*c[b+1]>0&&c[a+1]*c[d+1]>0);
    let facing=0;
    for(let k=0;k<3;k++){
      const u=(k+1)%3,v=(k+2)%3;
      const area=(p[b+u]-p[a+u])*(p[d+v]-p[a+v])-(p[b+v]-p[a+v])*(p[d+u]-p[a+u]);
      facing+=area*(n[a+k]+n[b+k]+n[d+k]);
    }
    assert.ok(facing>0,'invalid normal on triangle '+j/3);
  }
});
