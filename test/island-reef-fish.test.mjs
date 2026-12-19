import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';
import {covePiles} from '../src/scene/cove.js';
import {islandHeight} from '../src/scene/islandHeight.js';

const compose=await loadStages();
const id='scene/shoal.js';
const file=new URL('../src/'+id,import.meta.url).href+'?reef';
const hook=registerHooks({load(url,ctx,next){
  const src=next(url,ctx);
  if(url!==file)return src;
  const code=islandWeb(compose(Buffer.from(src.source).toString(),id),id);
  return {...src,source:code};
}});
const {sampleShoal,schools,buildFish,SHOAL_WGSL}=await import(file).finally(()=>hook.deregister());

test('one indexed body includes bowed membranes and embedded paired corneas',()=>{
  const {vertices:v,indices:ix}=buildFish();
  assert.ok(ix.length/3<1000);
  const eyes=[[],[]];
  for(let i=0;i<v.length;i+=7){
    assert.ok(Math.abs(Math.hypot(v[i+4],v[i+5],v[i+6])-1)<1e-6);
    if(v[i+3]===-1)eyes[Number(v[i+2]>0)].push(Math.abs(v[i+2]));
  }
  assert.deepEqual(eyes[0],eyes[1]);
  assert.ok(eyes[0].length>=30);
  assert.ok(Math.max(...eyes[0])>.067 && Math.min(...eyes[0])<.05);
  const winding=new Map();
  for(let i=0;i<ix.length;i+=3){
    const [a,b,c]=[ix[i]*7,ix[i+1]*7,ix[i+2]*7];
    assert.ok(v[a+3]===v[b+3] && v[a+3]===v[c+3]);
    const x=v[b]-v[a],y=v[b+1]-v[a+1],z=v[b+2]-v[a+2];
    const u=v[c]-v[a],w=v[c+1]-v[a+1],q=v[c+2]-v[a+2];
    assert.ok(Math.hypot(y*q-z*w,z*u-x*q,x*w-y*u)>1e-8);
    const fin=v[a+3];
    if(fin>0){
      const membrane=fin===1?Math.sign(v[a+1]+v[b+1]+v[c+1]):fin;
      const sign=Math.sign(x*w-y*u);
      assert.notEqual(sign,0);
      if(!winding.has(membrane))winding.set(membrane,sign);
      assert.equal(winding.get(membrane),sign,'crossed fin rays');
    }
  }
});

test('school acceleration, lane drift and dive maintain exact path tangents',()=>{
  const p=new Float64Array(120),a=p.slice(),b=p.slice(),dt=.0001;
  for(const s of schools)for(let i=0;i<480;i++){
    const t=i/16;
    sampleShoal(s,t-dt,a);sampleShoal(s,t,p);sampleShoal(s,t+dt,b);
    for(let k=0;k<120;k+=8){
      for(let j=0;j<3;j++)assert.ok(Math.abs((b[k+j]-a[k+j])/(2*dt)-p[k+4+j])<1e-6);
      const cadence=(b[k+7]-a[k+7])/(2*dt);
      assert.ok(cadence>6&&cadence<23);
    }
  }
});

test('fish clear each other, the piles, the seabed and the school culling limits',()=>{
  const p=new Float64Array(120);
  for(const s of schools)for(let i=0;i<120*24;i++){
    const n=sampleShoal(s,i/24,p);
    assert.equal(n,15);
    for(let k=0;k<n*8;k+=8){
      const x=p[k],y=p[k+1],z=p[k+2],r=p[k+3]*.60;
      assert.ok(y>islandHeight(x,z)+r);
      for(let j=0;j<3;j++)assert.ok(p[k+j]-r>s.bounds[j]&&p[k+j]+r<s.bounds[j+3]);
      if(!s.reef)for(const pile of covePiles)assert.ok(Math.hypot(x-pile.x,z-pile.z)>.77);
      for(let h=0;h<k;h+=8)assert.ok(Math.hypot(x-p[h],y-p[h+1],z-p[h+2])>r+.60*p[h+3]);
    }
  }
});

test('mixed reef species pass a stable marking identifier to the web fragment shader',
    {skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  assert.match(SHOAL_WGSL,/let livery=species\+variation;/);
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  const result=await validateWgsl(SHOAL_WGSL);
  assert.ok(result.ok,result.error);
});
