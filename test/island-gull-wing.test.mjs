import assert from 'node:assert/strict';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {buildGullWings,gullWingWGSL} from '../scripts/island/gull-wing.mjs';

function wings(){
  const v=[],t=[];
  buildGullWings((...p)=>v.push(p)-1,(...f)=>t.push(f));
  return {v,t};
}
const {v,t}=wings();

test('the wing pair is deterministic and all feather volumes survive position packing',()=>{
  assert.deepEqual(wings(),{v,t});
  assert.ok(v.length<6000 && t.length<12000);
  const packed=v.map(p=>{
    assert.equal(p.length,10);
    assert.ok(p.every(Number.isFinite));
    assert.ok(Math.abs(Math.hypot(...p.slice(3,6))-1)<1e-6);
    assert.ok(Number.isInteger(p[6]) && p[6]>=16 && p[6]<=20);
    assert.ok(p.slice(7).every(q=>q>=0&&q<=1));
    return p.slice(0,3).map(x=>Math.round(x*32767));
  });
  const edges=new Set();
  for(const [i,j,k] of t){
    assert.ok(v[i][6]===v[j][6]&&v[i][6]===v[k][6]);
    const a=packed[i],b=packed[j],c=packed[k];
    const x=b[0]-a[0],y=b[1]-a[1],z=b[2]-a[2];
    const u=c[0]-a[0],w=c[1]-a[1],q=c[2]-a[2];
    assert.ok(Math.hypot(y*q-z*w,z*u-x*q,x*w-y*u)>0);
    const s=Math.sign(v[i][4]);
    if(s===Math.sign(v[j][4])&&s===Math.sign(v[k][4])){
      assert.ok((z*u-x*q)*s>0,'upper and lower vanes face outward');
    }
    edges.add(i*v.length+j);edges.add(j*v.length+k);edges.add(k*v.length+i);
  }
  assert.equal(edges.size,t.length*3);
  for(const edge of edges){
    assert.ok(edges.has((edge%v.length)*v.length+Math.floor(edge/v.length)),'open feather edge');
  }
});

test('each arched half-wing overlaps the mantle and carries ten ranked primaries',()=>{
  for(const side of [-1,1]){
    const half=v.filter(p=>side*p[2]>0);
    assert.equal(half.length,v.length/2);
    assert.ok(half.some(([x,y,z])=>Math.abs(z)<.036&&Math.abs(x)<.05&&y>.005&&y<.054));
    assert.ok(half.some(([,y,z])=>y>.075&&Math.abs(z)>.28));
    const reach=Math.max(...half.map(p=>side*p[2]));
    assert.ok(reach>.70&&reach<.73);
    for(const [mat,count] of [[17,14],[18,36],[19,10],[20,3]]){
      const tips=half.filter(p=>p[6]===mat&&p[7]===.5&&p[8]===1&&p[4]>0);
      assert.equal(tips.length,count);
      if(mat===19){
        assert.deepEqual(tips.map(p=>p[9]),Array.from({length:10},(_,i)=>i/9));
        assert.ok(Math.abs(tips[8][2])>Math.abs(tips[9][2]));
      }
    }
  }
});

test('articulated wing shader is valid WGSL',{skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  const result=await validateWgsl(gullWingWGSL);
  assert.ok(result.ok,result.error);
});
