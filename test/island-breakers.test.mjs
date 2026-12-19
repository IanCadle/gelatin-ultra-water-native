import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {loadStages} from '../scripts/photo-scene.mjs';
import {webStages} from '../scripts/island-web.mjs';
import {transform} from '../scripts/island/breakers.mjs';

const photo=await loadStages();
function read(id,stages=webStages){
  const src=readFileSync(new URL('../src/'+id,import.meta.url),'utf8');
  return stages.reduce((s,fn)=>fn(s,id),photo(src,id));
}
const water='water/waterWgsl.js';
const wave=read(water);
const terrain=read('scene/terrain.js');

// Evaluate the same scalar expressions used in the browser shader, so the
// bounds below keep checking the actual waves as the profile evolves.
function scalar(name){
  const [,params,body]=wave.match(new RegExp('fn '+name+'\\(([^)]*)\\)\\s*->\\s*f32\\s*\\{([^}]+)\\}'));
  return runInNewContext('('+params.replaceAll(/:\s*f32/g,'')+')=>{'+body+'}',{
    min:Math.min,max:Math.max,smoothstep(a,b,x){
      const u=Math.max(0,Math.min(1,(x-a)/(b-a)));
      return u*u*(3-2*u);
    }
  });
}
const head=scalar('breakHead'),height=scalar('waveHeight'),rise=scalar('faceRise');
const tau=2*Math.PI;
function surface(phi,p){
  const c=.5+.5*Math.cos(phi);
  return height(c,c**6,Math.sin(phi),p);
}
test('Surf keeps a zero phase mean and analytical slopes through the hooked crest',()=>{
  for(const p of [0,.03,.12,.17,.195]){
    let sum=0;
    for(let i=0;i<512;i++){
      const phi=tau*i/512, h=.00001, value=surface(phi,p);
      sum+=value;
      assert.ok(value>=surface(Math.PI,p)&&value<=surface(0,p));
      const normal=rise(.5+.5*Math.cos(phi),Math.sin(phi),p);
      assert.ok(Math.abs(normal-(surface(phi-h,p)-surface(phi+h,p))/(2*h))<1e-7);
    }
    assert.ok(Math.abs(sum/512)<1e-7);
  }
});
test('A pitching wave empties the forward face and carries that volume on its shoulder',()=>{
  const pitch=Number(wave.match(/pitch = min\(pitch, ([.\d]+) \/ k0/)[1]);
  for(let i=1;i<60;i++){
    const phase=i*Math.PI/60;
    const front=surface(-phase,pitch),rear=surface(phase,pitch);
    const c=.5+.5*Math.cos(phase);
    const symmetric=surface(phase,0)+2.42*pitch*(c**6-c*c+.1494140625);
    assert.ok(front<symmetric && rear>symmetric);
    assert.ok(Math.abs(front+rear-2*symmetric)<1e-7);
  }
  // Near breaking, the highest tenth of the swell narrows on both sides
  // while the leading drop deepens much faster than the trailing slope.
  const drop=(x,p)=>surface(0,p)-surface(x,p);
  assert.ok(drop(.4,pitch)>drop(.4,0));
  assert.ok(drop(-.4,pitch)>1.4*drop(-.4,0));
  assert.ok(Math.abs(drop(Math.PI,pitch)-drop(Math.PI,0))<1e-7);
});
test('Both trains together respect depth and steepness even at a coincident peak',()=>{
  const range=surface(0,.17)-surface(Math.PI,.17)+2*.34;
  for(const d of [0,.05,.3,1,2,3.5,8,14,24])for(const s of [0,.2,3.5,12])
    for(const k of [.02,.12,.35,.6,1.2,2.5]){
      const low=head(d,s,.35,k),high=head(d,s,1.34,k);
      assert.ok(low>=0 && low<=high);
      if(high>0)assert.ok(low>.80*high && low<.85*high);
      assert.ok(range*high<=.762*Math.min(d,s));
      assert.ok(range*high<=.134*tau/k);
    }
});
test('The two horizontal orbits leave spacing for the hull probe inverse',()=>{
  // Include the maximum short-wave projection onto the swell axis at
  // 14 m (the celerity limit). A coincident short crest is worst case.
  const [,q0,discount]=wave.match(/orbitCompression\(a0, k0, depth, ([.\d]+) - ([.\d]+) \* pitch \* k0\)/);
  const q1=Number(wave.match(/orbitCompression\(a1, k1, depth, ([.\d]+)\)/)[1]);
  const maxPitch=Number(wave.match(/pitch = min\(pitch, ([.\d]+) \/ k0/)[1]);
  const transverse=.08*Math.sqrt(9.81*14)/1.2803688;
  for(let i=0;i<512;i++)for(const pitch of [0,maxPitch]){
    const phi=tau*i/512,c=.5+.5*Math.cos(phi);
    const orbit=(q0-discount*pitch)*Math.cos(phi)-3*pitch*c**5*Math.sin(phi);
    assert.ok(1-orbit-q1*(1+transverse)>.37);
  }
});
test('Displacement, normals, hull queries, spray and memory use the same breaker budget',()=>{
  const before=read(water,webStages.filter(stage=>stage!==transform));
  assert.equal(wave.match(/breakHead\(depth,S,group,/g)?.length,3);
  assert.equal(wave.match(/let a1 = \.34\*a0;/g)?.length,2);
  assert.match(wave,/amax\) \* select\(\.34,1\.,i == 0\)/);
  assert.equal(wave.match(/waveHeight\(/g)?.length,3);
  assert.equal(wave.match(/faceRise\(/g)?.length,3);
  assert.match(wave,/\.272 \* min\(max\(-bed/);
  assert.match(terrain,/\.272 \* min\(max\(-sh\.x/);
  const ops=/\b(?:texture\w+|cos|sin)\(/g;
  assert.deepEqual(wave.match(ops),before.match(ops));
});
