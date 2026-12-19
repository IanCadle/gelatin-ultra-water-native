import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runInNewContext} from 'node:vm';
import {pathToFileURL} from 'node:url';
import {gullLightWGSL} from '../scripts/island/gull-light.mjs';
import {gullWingWGSL,buildGullWings} from '../scripts/island/gull-wing.mjs';
import {gullShader} from '../scripts/island/gulls.mjs';
import {gullCount} from '../scripts/island/gull-flight.mjs';
import {LIT_WATER_WGSL} from '../src/water/waterWgsl.js';

const primary=gullLightWGSL.match(/fn gullInk\([^{}]+\{([^}]+)\}/)?.[1];
assert.ok(primary);
const ink=runInNewContext(`(rank,x,t,aa=.008)=>{${primary}}`,{
  min:Math.min,sqrt:Math.sqrt,
  smoothstep:(a,b,x)=>{const s=Math.max(0,Math.min(1,(x-a)/(b-a)));return s*s*(3-2*s);},
});

test('the black field extends from P5 outwards on all four wing surfaces',()=>{
  const ranks=Array.from({length:4},()=>new Set());
  let next=0;
  buildGullWings((_x,_y,z,_nx,ny,_nz,mat,u,v,seed)=>{
    if(mat===19&&u===.5&&v===1)ranks[Number(z>0)*2+Number(ny>0)].add(Math.round(seed*32767)/32767);
    return next++;
  },()=>{});
  for(const set of ranks){
    assert.equal(set.size,10);
    const feathers=Array.from(set).sort((a,b)=>a-b);
    let last=1.;
    for(const [j,rank] of feathers.entries()){
      assert.equal(ink(rank,0,.97),0,'terminal white margin');
      let first=1;
      for(let v=0;v<=100;v++)if(ink(rank,0,v/100)>.1){first=v/100;break;}
      assert.equal(first<1,j>=4);
      assert.ok(first<=last);
      last=first;
    }
  }
});

test('only P9 and P10 have pale mirrors within the outer black field',()=>{
  assert.equal(ink(7/9,0,.749),1);
  assert.equal(ink(8/9,0,.749),0);
  assert.equal(ink(9/9,0,.78),0);
  assert.equal(ink(9/9,0,.63),1);
  assert.equal(ink(8/9,0,.63),1);
  for(const width of [.008,.056,.36,1.2]){
    for(let p=0;p<10;p++)for(let u=-3;u<=3;u++)for(let v=0;v<=20;v++){
      const amount=ink(p/9,u/3,v/20,width);
      assert.ok(amount>=0&&amount<=1);
    }
  }
});

test('the gull reuses scene irradiance and sky without adding a texture or buffer',()=>{
  assert.doesNotMatch(gullLightWGSL,/@(?:group|binding)\(/);
  assert.deepEqual([...gullLightWGSL.matchAll(/textureSampleLevel\((\w+),/g)].map(m=>m[1]),
    ['skyIrrCube','skyCube']);
});

test('the animated wing and feather shader validate together',
    {skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR));
  const wgsl=gullShader(LIT_WATER_WGSL,gullWingWGSL,gullLightWGSL,gullCount);
  const result=await validateWgsl(wgsl);
  assert.ok(result.ok,result.error);
});
