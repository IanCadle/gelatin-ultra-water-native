import test from 'node:test';
import assert from 'node:assert/strict';
import {JetPilot} from '../src/scene/routes.js';
import {islandRoute} from '../scripts/island/itinerary.mjs';
import {makeSpline} from '../scripts/island/spline.mjs';
import {landscape} from '../scripts/island/audio/landscape.mjs';
import {soundField} from '../scripts/island/audio/control.mjs';
import {buildBank} from '../scripts/island/audio/bank.mjs';
import {createMixer,voices} from '../scripts/island/audio/mixer.mjs';

const forward=[0,0,-1];
const place=(x,y,z,dir=forward)=>landscape({},x,y,z,...dir);
const near=(a,b,tolerance=1e-6)=>assert.ok(Math.abs(a-b)<tolerance,a+' vs '+b);

test('distance, shelter and orientation follow actual island landmarks',()=>{
  const pier=place(18,4,161),strand=place(-32,.5,135),reef=place(365,2,-98);
  const grotto=place(-125,2,186),ocean=place(0,2,490);
  assert.ok(pier.gull>.85&&strand.swash>.9&&pier.swash<.05);
  assert.ok(reef.surf>ocean.surf*2&&reef.spray>ocean.spray*3);
  assert.ok(grotto.cave>.9&&grotto.falls>.4&&grotto.wind<ocean.wind*.2);
  assert.ok(place(-125,60,186).cave===0&&place(0,300,490).wind>ocean.wind);
  assert.ok(place(-4,61,-119).river>.8&&place(43,2,115).river>.8);
  assert.ok(place(1,2,2).falls>place(1,2,32).falls&&place(1,2,92).falls===0);
  assert.ok(place(-20,20,-100).grove>ocean.grove);
  for(const [key,x,z] of [['fallsPan',-10,2],['riverPan',-8,44],['surfPan',335,-98]]){
    const right=place(x,2,z)[key];
    assert.ok(right>.15,key);
    near(place(x,2,z,[0,0,1])[key],-right);
    near(place(x,2,z,[0,-1,0])[key],0);
  }
});

test('spatial controls remain continuous along every flight tick and across the loop',()=>{
  const route=islandRoute(),at=makeSpline(route),end=route.at(-1)[0]*60;
  const previous={},current={},keys=Object.keys(place(0,0,0));
  for(let tick=0;tick<=end;tick++){
    const {eye:[x,y,z],target:t}=at(tick/60);
    assert.equal(landscape(current,x,y,z,t[0]-x,t[1]-y,t[2]-z),current);
    for(const k of keys){
      const v=current[k];
      assert.ok(v<=(1+1e-6)&&v>=(k.endsWith('Pan')?-1:0),k);
      if(tick&&Math.abs(v-previous[k])>.04)assert.fail(k+' jumps at '+tick/60+'s');
      previous[k]=v;
    }
  }
});

test('waterline hysteresis suppresses splash chatter and camera cuts never trigger a plunge',()=>{
  const {sample}=soundField();
  const pose=(t,wet,z=160)=>sample(t,[12,wet?-.25:.25,z],forward,wet,0).slice();
  const air=pose(0,false),wet=pose(.05,true);
  assert.ok(wet[1]<air[1]*.1&&wet[8]===0&&wet[11]>.5&&wet[12]>0);
  assert.deepEqual([...wet.slice(45,48)],[1,1,0]);
  pose(.1,false);pose(.2,true);
  assert.deepEqual([...pose(.55,false).slice(45,48)],[0,1,1]);
  const cut=pose(.6,true,245);
  assert.deepEqual([...cut.slice(45,48)],[1,1,1]);
  assert.ok(cut[50]>wet[50]);
  const restart=pose(0,false,245);
  assert.ok(restart[50]>cut[50]&&restart[47]===1);
});

test('steering the real pilot moves motor and wake across the stereo field, braking drops RPM',()=>{
  const samples=[[-1,0,-1],[1,0,-1],[-1,0,1],[1,0,1]];
  const pilot=new JetPilot({heightAt:()=>-8,add:()=>({
    pos:[0,0,420],quat:[],vel:[],world:samples,desc:{samples},water:new Float32Array(16)
  })});
  const {sample}=soundField();
  const step=()=>{
    pilot.advance(pilot.body,1/60);
    return sample(pilot.time,[0,3,430],forward,false,0,pilot);
  };
  pilot.yaw=Math.PI;
  pilot.steer('KeyD',true);
  let p;
  for(let i=0;i<60;i++)p=step();
  const rpm=p[39],wake=p[10];
  assert.ok(p[24]>.02&&p[25]>0&&p[9]>0&&rpm>1&&wake>0);
  pilot.steer('KeyD',false);pilot.steer('KeyA',true);
  for(let i=0;i<190;i++)p=step();
  assert.ok(p[24]<0&&p[25]<0);
  pilot.steer('KeyS',true);
  for(let i=0;i<200;i++)p=step();
  assert.ok(p[39]<rpm*.5&&p[10]<wake*.01);
  const cleared=sample(pilot.time+.01,[0,3,430],forward,false,0,null);
  assert.ok(cleared[9]===0&&cleared[10]===0&&cleared[39]===1);
});

let bank;
test('generated stereo sources have bounded energy, seam steps and transient endpoints',()=>{
  bank=buildBank();
  assert.equal(bank.rate,24000);
  assert.equal(bank.sources.length,voices.length);
  for(const [i,{left:l,right:r}] of bank.sources.entries()){
    const id=voices[i],n=l.length,shot=i>=13;
    assert.ok(n>=bank.rate*(shot?1:8)&&r.length===n,id);
    let power=0,peak=0,delta=0,width=0;
    for(let j=0;j<n;j++){
      const a=l[j],b=r[j];
      power+=a*a+b*b;peak=Math.max(peak,Math.abs(a),Math.abs(b));
      if(j)delta+=(a-l[j-1])**2+(b-r[j-1])**2;
      width+=(a-b)**2;
    }
    const rms=Math.sqrt(power/(2*n));
    assert.ok(rms>.008&&rms<.2&&peak<=.931&&width>power*.001,id);
    // At a continuous boundary, the sample step should be comparable to
    // ordinary motion within this sound, even for a bright, noisy crest.
    for(const a of [l,r]){
      if(shot)assert.ok(Math.max(Math.abs(a[0]),Math.abs(a[n-1]))<.001,id);
      else assert.ok(Math.abs(a[0]-a[n-1])<4*Math.sqrt(delta/(2*n)),id);
    }
  }
});

test('a loop stays on pitch through block boundaries at both playback rates',()=>{
  // A synthetic 100 Hz reference makes phase slips observable over many wraps.
  const wave=Float32Array.from({length:240},(_,i)=>.3*Math.sin(2*Math.PI*i/240));
  const sources=voices.map(()=>({left:wave,right:wave}));
  for(const hz of [44100,48000]){
    const mix=createMixer({rate:24000,sources},hz);
    const p=new Float32Array(51);p.fill(1,30,45);p[0]=p[49]=1;p[15]=1;
    mix.control(p);
    const l=new Float32Array(128),r=new Float32Array(128);
    let last=0,crossings=0;
    for(let i=0;i<Math.ceil(hz/128);i++){
      mix.render(l,r);
      for(let j=0;j<128;j++){
        if(last<=0&&r[j]>0)crossings++;
        assert.ok(l[j]===0&&Math.abs(r[j]-last)<.01);
        last=r[j];
      }
    }
    assert.ok(crossings===100||crossings===101);
  }
});

test('entering water filters airborne treble without dulling hydrophone sounds',()=>{
  const wave=Float32Array.from({length:240},(_,i)=>.2*Math.sin(Math.PI*i/2));
  const sources=voices.map(()=>({left:wave,right:wave}));
  function level(id,wet){
    const mix=createMixer({rate:24000,sources},48000);
    const p=new Float32Array(51);p.fill(1,30,45);
    p[voices.indexOf(id)]=p[49]=1;p[45]=wet;
    mix.control(p);
    const l=new Float32Array(128),r=l.slice();
    for(let i=0;i<375;i++)mix.render(l,r);
    return Math.sqrt(l.reduce((sum,x)=>sum+x*x,0)/l.length);
  }
  const air=level('surf',0),under=level('surf',1);
  assert.ok(air>.08&&under>0&&under<air*.12);
  near(level('bubbles',0),level('bubbles',1));
});

test('rendered stereo is repeatable, reacts to single events once and fades to silence',()=>{
  bank??=buildBank();
  const mix=createMixer(bank,48000),twin=createMixer(bank,48000);
  const l=new Float32Array(800),r=l.slice(),a=l.slice(),b=l.slice();
  const p=new Float32Array(51);p.fill(1,30,45);p[13]=p[14]=.6;p[49]=1;
  function render(){
    mix.control(p);twin.control(p.slice());
    mix.render(l,r);twin.render(a,b);
    assert.deepEqual(l,a);assert.deepEqual(r,b);
    return l.some(v=>v!==0)||r.some(v=>v!==0);
  }
  assert.equal(render(),false);
  for(const index of [46,47]){
    p[index]++;
    let playing=0;
    for(let i=0;i<180;i++)if(render())playing++;
    assert.ok(playing>60&&playing<170);
    assert.equal(render(),false);
  }
  p[1]=1;
  for(let i=0;i<30;i++)assert.ok(render());
  p[49]=0;
  assert.ok(render());
  for(let i=0;i<30;i++)render();
  assert.equal(render(),false);
});
