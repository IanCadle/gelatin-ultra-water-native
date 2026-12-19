import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {loadStages} from '../scripts/photo-scene.mjs';
import {webStages} from '../scripts/island-web.mjs';
import {transform} from '../scripts/island/wave-light.mjs';

const id='water/OceanSurface.js';
const file=new URL('../src/'+id,import.meta.url);
const index=webStages.indexOf(transform);
assert.ok(index>=0,'wave lighting must be enabled in the browser');
const photo=await loadStages();
const original=webStages.slice(0,index).reduce((s,stage)=>stage(s,id),photo(readFileSync(file,'utf8'),id));
const shader=transform(original,id);
function block(from,end) {
  const a=shader.indexOf(from),b=shader.indexOf(end,a);
  assert.ok(a>=0&&b>a,from);
  return shader.slice(a,b);
}

test('swell lighting reuses the measured slope moments and existing texture reads',()=>{
  const accesses=/texture(?:Load|Sample\w*|Gather\w*)\([^,]+,|@binding\(\d+\)/g;
  assert.deepEqual(shader.match(accesses),original.match(accesses));
  assert.ok(block('let swellSlope =','let shore = shoreWavesFrag').includes('let variance ='));
  assert.equal(shader.match(/\bshoreWavesFrag\(/g).length,1);
  assert.ok(!shader.includes('turb *= 0.6 + 0.4 * vnoise'));
});

test('the transmitted sun traverses a shorter chord toward the crest and a longer one at sunset',()=>{
  const chord=runInNewContext(`(h,thin,compression,sunElevation,amplitude=.8)=>{
    const shore={wave0:{x:amplitude}}, sunDir={y:sunElevation}, irradianceCos=.5;
    ${block('let headRoom =','let beam = sunColor')}
    return chord;
  }`,{abs:Math.abs,min:Math.min,max:Math.max});
  for(const day of [0,.1,.35,.7,1]) {
    let previous=Infinity;
    for(let i=0;i<=128;i++) {
      const t=i/128;
      const length=chord(1.2*t,t,.8*t,day);
      assert.ok(length>=.14&&length<=3.74&&length<=previous);
      previous=length;
    }
  }
  assert.ok(chord(.64,.55,.3,.9)<chord(.64,.55,.3,.02));
  assert.ok(chord(.64,.55,.3,.9,.8)<chord(.64,.55,.3,.9,1.4));
});

test('aerated extinction vanishes at a dry contact and stays bounded on long grazing rays',()=>{
  const opticalDepth=runInNewContext(`(opticalPath,turn,lip,shoreFoam)=>{
    const shore={lip};
    ${block('let cloud = turn','let aeration =')}
    return foamPath;
  }`,{min:Math.min});
  assert.equal(opticalDepth(0,1,1,1),0);
  assert.equal(opticalDepth(99,0,1,1),0);
  assert.ok(opticalDepth(.7,.8,1,.5)>opticalDepth(.7,.8,0,.5));
  assert.equal(opticalDepth(2,1,1,1),opticalDepth(5000,1,1,1));
});

test('a steep face hides the dry pier at elevated viewing angles and preserves waterline contact',()=>{
  const bent=runInNewContext(`(run,dist,bed,thick,viewSlope,amount=1,hullDistance=10)=>{
    let faceReach=run,dp=hullDistance;
    ${shader.match(/faceReach \*= smoothstep[^;]*;/)[0]}
    ${block('let nearWave =','let bedPath =')}
    return crossWave;
  }`,{
    min:Math.min,dot:(a,b)=>a*b,
    smoothstep(a,b,x){const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t);},
  });
  assert.equal(bent(1,14,4,2,.255),1);
  assert.equal(bent(0,14,4,2,.255),0);
  assert.equal(bent(1,14,4,.1,.22),0);
  assert.equal(bent(1,4,.13,.6,.14),0);
  assert.equal(bent(1,4,3,2,.55),0);
  assert.equal(bent(1,9,4,2,.18,0),0);
  assert.equal(bent(1,12,4,8,.29,1,2.6),0);
  assert.equal(bent(1,12,4,8,.29,1,6)<bent(1,12,4,8,.29,1,9),true);
});
