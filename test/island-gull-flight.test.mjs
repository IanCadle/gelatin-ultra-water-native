import test from 'node:test';
import assert from 'node:assert/strict';
import {mat4} from '@gelatin/engine/core';
import {buildTerrain} from '../src/scene/terrainGeometry.js';
import {coveRocks,covePiles} from '../src/scene/cove.js';
import {placeRocks} from '../src/scene/terrain.js';
import {trackPose} from '../src/scene/routes.js';
import {flightAngles} from '../scripts/island/inspect.mjs';
import {gullCount,writeGulls} from '../scripts/island/gull-flight.mjs';

const records=()=>new Float64Array(16*gullCount);
test('individual gulls alternate glide and flap while tracking a continuous banked frame',()=>{
  const data=records(),before=records(),after=records(),dt=.0001;
  const dot=(i,j)=>data[i]*data[j]+data[i+1]*data[j+1]+data[i+2]*data[j+2];
  const effort=new Uint8Array(gullCount),turns=new Uint8Array(gullCount);
  assert.ok(gullCount>=5 && gullCount<=10);
  for(let frame=0;frame<960;frame++){
    const t=frame/16;
    assert.equal(writeGulls(t,data),data);
    writeGulls(t-dt,before);
    writeGulls(t+dt,after);
    for(let i=0;i<gullCount;i++){
      const k=i*16;
      for(const a of [k+4,k+8,k+12]){
        assert.ok(Math.abs(dot(a,a)-1)<1e-8);
        for(let b=k+4;b<a;b+=4)assert.ok(Math.abs(dot(a,b))<1e-8);
      }
      const vx=after[k]-before[k],vy=after[k+1]-before[k+1],vz=after[k+2]-before[k+2];
      const d=Math.hypot(vx,vy,vz);
      assert.ok(d>0&&d<2*dt*18);
      assert.ok((data[k+4]*vx+data[k+5]*vy+data[k+6]*vz)/d>.99999);
      const bank=data[k+15];
      assert.ok(Math.abs(bank)<.8);
      assert.ok(Math.abs(Math.atan2(-data[k+13],data[k+9])-bank)<1e-8);
      const hz=(after[k+7]-before[k+7])/(4*Math.PI*dt);
      assert.ok(hz>2.3&&hz<3.2);
      assert.ok(data[k+11]>=0&&data[k+11]<=1);
      if(data[k+11]===0)effort[i]|=1;
      if(data[k+11]>.97)effort[i]|=2;
      if(Math.abs(bank)>.23)turns[i]=1;
    }
  }
  assert.ok(effort.every(x=>x===3)&&turns.every(Boolean));
  assert.deepEqual(writeGulls(1,records()),writeGulls(1,data));
});

test('gull wing envelopes stay clear of the strand, pier, rider lanes, and neighbouring birds',()=>{
  const {heightAt}=buildTerrain();
  let seed=7;
  const rocks=placeRocks(90,()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296));
  const data=records();
  const lanes=[[197,27],[440,49]];
  for(let frame=0;frame<24*120;frame++){
    writeGulls(frame/24,data);
    for(let k=0;k<data.length;k+=16){
      const x=data[k],y=data[k+1],z=data[k+2],radius=.79*data[k+3];
      assert.ok(y-radius>4.3,'breaking crests');
      assert.ok(y-radius>heightAt.upperBound(x,z,radius)+.3);
      for(const p of covePiles)if(Math.abs(z-p.z)<5&&Math.abs(x-p.x)<5)assert.ok(y-radius>4.75);
      for(const p of coveRocks)if(Math.abs(x-p.x)<6&&Math.abs(z-p.z)<6)
        assert.ok(y-radius>heightAt(p.x,p.z)+p.r*1.6);
      for(const p of rocks)if(Math.abs(x-p.x)<26&&Math.abs(z-p.z)<26)
        assert.ok(Math.hypot(x-p.x,y-p.y,z-p.z)>p.s*2.24+radius);
      for(const [centre,r] of lanes){
        const radial=Math.hypot(x,z-centre);
        assert.ok(Math.hypot(radial-r,Math.max(0,y-7))>radius+2);
      }
      for(let j=0;j<k;j+=16){
        const d=Math.hypot(x-data[j],y-data[j+1],z-data[j+2]);
        assert.ok(d>radius+.79*data[j+3]);
      }
    }
  }
});

test('the glide and downstroke are framed against sky, with birds visible from the coastal routes',()=>{
  const data=records(),view=new Float32Array(16),vp=view.slice(),projection=view.slice();
  mat4.perspectiveReversedZ(50*Math.PI/180,16/9,.12,80000,projection);
  function camera(eye,target){
    mat4.lookAt(eye,target,[0,1,0],view);
    mat4.multiply(projection,view,vp);
  }
  function visible(k,limit){
    const row=j=>vp[j]*data[k]+vp[4+j]*data[k+1]+vp[8+j]*data[k+2]+vp[12+j];
    const d=row(3);
    return d>.75&&d<110&&Math.max(Math.abs(row(0)),Math.abs(row(1)))<limit*d;
  }
  camera(...flightAngles['Gull flight']);
  for(const n of [60,145]){
    writeGulls(n/60,data);
    assert.ok(visible(0,.26));
    assert.ok(n===60?data[11]===0:data[11]>.87);
  }
  for(const name of ['Pier dive','Beach walk','Surf run','Jet ski chase']){
    const surf=name==='Surf run',r=surf?27:49;
    const angle=(surf?-1.1:-.13)+(surf?8.5:14.8)/r;
    const pos=[r*Math.sin(angle),0,(surf?197:440)-r*Math.cos(angle)];
    const pose=trackPose(name,1,{body:{pos},heave:0,yaw:Math.PI/2-angle,time:1,surf});
    camera(pose.eye,pose.target);
    writeGulls(1,data);
    let seen=0;
    for(let k=0;k<data.length;k+=16)if(visible(k,.91))seen++;
    assert.ok(seen>0,name);
  }
});
