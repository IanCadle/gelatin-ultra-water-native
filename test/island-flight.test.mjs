import {test} from 'node:test';
import assert from 'node:assert/strict';
import {OrbitCameraController} from '@gelatin/engine/viewer';
import {JetPilot,trackBounds} from '../src/scene/routes.js';
import {mountFlight,chasePose} from '../scripts/island/flight.mjs';

function scene(t){
  const controls=new OrbitCameraController({damping:12});
  controls.lookAt([2,9,15],[2,9,5]);
  const win=new EventTarget(),doc=new EventTarget(),canvas={ownerDocument:doc};
  doc.defaultView=win;
  let released=0;
  const pilot=new JetPilot({heightAt:()=>-5,add:(type,pos)=>({pos})});
  const bounds=[];
  const flight=mountFlight({controls,canvas,disabled:()=>false,freeCamera:()=>released++,
    navigation:{reset(){}},takeHelm:()=>pilot,
    refreshTracking(){bounds.push(trackBounds('Jet ski chase',pilot));}});
  t.after(()=>flight.dispose());
  const press=(code,options={})=>flight.key({code,type:'keydown',preventDefault(){},stopImmediatePropagation(){},...options});
  const up=code=>press(code,{type:'keyup'});
  const eye=()=>controls.getCameraState(1.6,true).eye.slice();
  const run=hz=>{for(let i=0;i<hz;i++){controls.update(1/hz);flight.step(1/hz);}return eye();};
  return {controls,pilot,flight,win,canvas,eye,run,press,up,bounds,releases:()=>released};
}
const near=(a,b)=>assert.ok(Math.abs(a-b)<.00001,a+' vs '+b);

test('manual takeover releases scripted visibility bounds before the first chase frame',t=>{
  const s=scene(t);
  assert.ok(trackBounds('Jet ski chase',s.pilot));
  s.flight.onMode=riding=>{if(riding)assert.equal(s.bounds.at(-1),null);};
  s.press('KeyJ');
  assert.deepEqual(s.bounds,[null]);
});

test('the helm keeps the camera high and dead astern for every heading',()=>{
  const pilot={body:{pos:[2,1,3]},heave:.6};
  for(const aspect of [16/9,1,.57])for(let k=0;k<64;k++){
    pilot.yaw=k*Math.PI/32;
    const {eye,target}=chasePose(pilot,aspect,{eye:[],target:[]});
    const x=Math.sin(pilot.yaw),z=Math.cos(pilot.yaw);
    const distance=(2-eye[0])*x+(3-eye[2])*z;
    assert.ok(distance>=7.59&&distance<11.3);
    near((eye[0]-2)*z-(eye[2]-3)*x,0);
    near((target[0]-2)*x+(target[2]-3)*z,2.05);
    assert.ok(eye[1]>target[1]+3);
  }
});

test('free flight has frame-independent cruise, inspection, boost and vertical speeds',t=>{
  for(const hz of [30,60,240])for(const [kd,speed] of [['KeyW',18],['KeyE',18],['Space',18],['KeyQ',-18],['KeyC',3],['ShiftLeft',58]]){
    const s=scene(t),height=['Space','KeyE','KeyQ'].includes(kd);
    if(kd==='KeyC')s.press('KeyC');
    const move=height?kd:'KeyW';
    s.press(move,{shiftKey:kd==='ShiftLeft'});
    const p=s.run(hz);
    near(height?p[1]-9:15-p[2],speed*(1-(1-Math.exp(-19))/19));
    s.up(move);
  }
});
test('J transfers WASD exclusively, ignoring repeats, focus loss and stale keys',t=>{
  const s=scene(t);
  s.press('KeyW');s.run(60);
  s.press('KeyJ');s.press('KeyJ',{repeat:true});
  assert.ok(s.flight.riding&&s.pilot.manual);
  const eye=s.eye();
  s.press('KeyW',{repeat:true});
  assert.equal(s.pilot.keys.size,0);
  s.up('KeyW');s.press('KeyA');s.press('KeyW');
  assert.deepEqual([...s.pilot.keys],['KeyA','KeyW']);
  assert.deepEqual(s.run(60),eye);
  s.win.dispatchEvent(new Event('blur'));
  assert.equal(s.pilot.keys.size,0);assert.ok(s.flight.riding);
  s.press('KeyD');s.press('KeyJ');
  assert.equal(s.pilot.keys.size,0);assert.equal(s.flight.riding,false);
  s.press('KeyW');assert.ok(s.run(60)[2]<eye[2]-15);
  s.press('KeyJ');s.flight.reset();assert.equal(s.flight.riding,false);
});
test('drag pivots at the eye and forward travel follows the new orientation',t=>{
  const s=scene(t),start=s.eye();
  function send(type,x,y){
    const e=Object.assign(new Event(type),{clientX:x,clientY:y,pointerId:4,button:0,pointerType:'mouse'});
    Object.defineProperty(e,'target',{value:s.canvas});
    s.win.dispatchEvent(e);
  }
  send('pointerdown',11,14);send('pointermove',185,-80);send('pointerup',185,-80);
  const eye=s.eye();
  for(let k=0;k<3;k++)near(eye[k],start[k]);
  s.press('KeyW');const moved=s.run(60);
  assert.ok(moved[0]>eye[0]&&moved[1]>eye[1]&&moved[2]<eye[2]);
});
test('dragging and zooming change the chase view without dropping steering or moving the hull',t=>{
  const s=scene(t);
  s.press('KeyJ');s.press('KeyD');
  const before=s.pilot.body.pos.slice(),initial={...s.flight.orbit};
  for(const [type,clientX,clientY] of [['pointerdown',11,14],['pointermove',245,75],['pointerup',245,75],['wheel',245,75]]){
    const e=Object.assign(new Event(type),{clientX,clientY,pointerId:4,button:0,pointerType:'mouse',deltaY:130,deltaMode:0});
    Object.defineProperty(e,'target',{value:s.canvas});
    s.win.dispatchEvent(e);
  }
  assert.ok(s.flight.riding&&s.pilot.keys.has('KeyD'));
  assert.ok(s.flight.orbit.zoom>1&&s.flight.orbit.yaw<0&&s.flight.orbit.pitch>initial.pitch);
  assert.deepEqual(s.pilot.body.pos,before);
  s.press('KeyR');assert.deepEqual(s.flight.orbit,initial);
  assert.ok(s.flight.riding&&s.pilot.keys.has('KeyD'));
});
test('typing in the view picker and browser shortcuts leave flight inactive',t=>{
  const s=scene(t),start=s.eye();
  s.press('KeyJ',{target:{closest:()=>true}});s.press('KeyW',{ctrlKey:true});
  assert.deepEqual(s.run(60),start);
  assert.equal(s.releases(),0);assert.equal(s.flight.riding,false);
});
