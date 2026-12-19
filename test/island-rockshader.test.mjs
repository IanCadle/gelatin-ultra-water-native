import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {loadStages} from '../scripts/photo-scene.mjs';
import {transform} from '../scripts/island/rockshader.mjs';
import {islandWeb} from '../scripts/island-web.mjs';

const id='scene/terrain.js';
const source=readFileSync(new URL('../src/'+id,import.meta.url),'utf8');
const photo=(await loadStages())(source,id);
const rock=transform(photo,id);
const gorge=text=>text.slice(text.indexOf('fn valleyLight('),text.indexOf('\n}',text.indexOf('fn valleyLight(')));

test('only the gorge material changes, including in the complete web build',()=>{
  assert.equal(rock.replace(gorge(rock),''),photo.replace(gorge(photo),''));
  assert.equal(transform(source,'water/OceanSurface.js'),source);
  assert.match(gorge(islandWeb(photo,id)),/let poreSlope/);
  assert.throws(()=>transform(photo.replace('let valleyUV','let unknown'),id),/Check gorge/);
});

test('all three projections share their albedo and pore gradients, including the undersides',()=>{
  const shader=gorge(rock);
  assert.doesNotMatch(shader,/valleyUV|materialNormal\(/);
  assert.match(shader,/shotStone\(stonePos,axes,6,stoneDx,stoneDy\)/);
  assert.match(shader,/surfaceSlope\(stonePos,axes,7,stoneDx,stoneDy\)/);
  assert.match(shader,/area = cross\(stoneDx,stoneDy\)/);
  assert.match(shader,/weights \/ dot\(weights,vec3f\(1\.\)\)/);
  assert.match(shader,/pores.offset - Ng \* dot\(Ng,pores.offset\)/);
  // Even a smooth normal that turns a full 90 degrees too early must not
  // select a degenerate projection. Keep finite weights at zero footprint.
  function project(normal,area){
    const total=Math.max(1e-20,area.reduce((s,x)=>s+x*x,0));
    const weights=normal.map((x,i)=>{
      const g=area[i]**2/total, u=Math.min(1,Math.max(0,(g-.0025)/(.125-.0025)));
      return x**4*(u*u*(3-2*u)+.001)+.036*g*g;
    });
    return weights.map(w=>w/weights.reduce((a,b)=>a+b,0));
  }
  assert.ok(project([1,0,0],[0,0,1])[2]>.97);
  assert.deepEqual(project([1,0,0],[0,0,0]),[1,0,0]);
  for(let i=0;i<1600;i++){
    const y=i/800-1, r=Math.sqrt(1-y*y), angle=i*2.39996;
    const n=[r*Math.cos(angle),y,r*Math.sin(angle)];
    const axes=project(n,n);
    assert.ok(Math.abs(axes.reduce((v,x)=>v+x,0)-1)<1e-12);
    assert.ok(axes.every((w,k)=>Math.abs(n[k])>=.5||w<.5));
  }
});

test('biological cover responds to a separate organic pattern and damp crevices',()=>{
  const shader=gorge(rock);
  assert.match(shader,/shotStone\(stonePos\*([\d.]+),axes,8,stoneDx\*\1,stoneDy\*\1\)/);
  assert.match(shader,/let ledges = [^;]+cracks/);
  assert.match(shader,/let growth = [^;]+ledges[^;]+damp[^;]+spores[^;]+pores.occlusion/);
  assert.match(shader,/let polish = [^;]+face.a[^;]+wet/);
  assert.match(shader,/specular = [^;]+polish[^;]+growth[^;]+cavity/);
  assert.match(shader,/let shelter = select\(1\.-saturate\(ambient\),0\.,leaf \|\| below > \.03\)/);
});
