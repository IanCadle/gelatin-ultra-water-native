import test from 'node:test';
import assert from 'node:assert/strict';
import {cliffTrails} from '../scripts/island/cave-plants.mjs';

test('trailing colonies put their first stem on exposed rock and keep leaves out of the water',()=>{
  const rock=[];
  for(const z of [-2,3])for(let x=-22;x<22;x+=2){
    for(const [u,y] of [[x,11],[x+2,11],[x,4],[x,4],[x+2,11],[x+2,4]]){
      rock.push(u,y,z,0,.6,-.8,1,0);
    }
  }
  const grow=()=>{
    const p=[];
    cliffTrails(rock,(...v)=>p.push(v));
    return p;
  };
  const p=grow();
  assert.deepEqual(p,grow());
  assert.ok(p.length>0&&p.length<=16*4*8*18);
  assert.equal(p.length%(8*18),0);
  for(let k=0;k<p.length;k+=18*8){
    const [x,y,z]=p[k];
    assert.ok(rock.some((v,i)=>i%8===0&&Math.abs(v-x-.014)<1e-6&&rock[i+1]===y&&rock[i+2]===z));
    assert.equal(z,-2);
    assert.ok(p[k+7*18+2][1]<y);
  }
  for(const v of p){
    const [,y,,a,b,c,ao,kind]=v;
    assert.ok(v.every(Number.isFinite)&&y>0);
    assert.ok(Math.abs(Math.hypot(a,b,c)-1)<1.e-5);
    assert.ok(ao>0&&ao<=1&&(kind===4||kind===5));
  }
});

test('no vines are emitted on submerged ledges or in the dark inner chamber',()=>{
  const rock=[];
  for(const [y,z] of [[1,0],[11,26]]){
    for(const [dx,dy] of [[0,0],[1,0],[1,-1]])rock.push(dx,y+dy,z,0,.6,-.8,1,0);
  }
  cliffTrails(rock,()=>assert.fail('unlit or submerged root'));
});
