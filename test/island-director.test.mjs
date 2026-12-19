import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {islandRoute} from '../scripts/island/itinerary.mjs';
import {createDirector} from '../scripts/island/director.mjs';
import {groveBands,rootBounds} from '../scripts/island/grove-blend.mjs';

test('the live tour covers every camera once, without selecting new scenes between subjects',()=>{
  const live=readFileSync(new URL('../scripts/island/live.html',import.meta.url),'utf8');
  const options=live.match(/const groups=\{([\s\S]*?)\};/)[1];
  const names=Array.from(options.matchAll(/[\[,]'([^']+)'/g),m=>m[1]);
  const labels=islandRoute().map(r=>r[1]).filter(Boolean);
  assert.equal(names.length,71);
  assert.deepEqual(labels.slice().sort(),names.sort());
  let starts=0,at=0,poses=0;
  const visits=[];
  const d=createDirector({begin:()=>starts++,stage:t=>at=t,pose:()=>poses++,change(){}});
  d.onChange=()=>visits.push(d.chapter);
  d.start();
  for(let n=0;n<d.duration*60+1;n++)d.step(1/60);
  assert.deepEqual(visits,[...labels,labels[0]]);
  assert.equal(starts,1);
  const hold=[at,poses];
  d.toggle();d.step(.5);assert.deepEqual([at,poses],hold);
  d.toggle();d.step(.5);assert.ok(at>hold[0]);assert.equal(starts,1);
  d.stop();const final=poses;d.step(.5);assert.equal(final,poses);
  d.start(36);assert.equal(d.chapter,'Cave vault');assert.equal(starts,2);
  assert.throws(()=>d.start(-1),RangeError);
});

test('the pier-first movie is one continuous lap through the clock wrap',()=>{
  let starts=0,last,pose;
  const d=createDirector({begin(){starts++;},change(){},stage(){},pose(frame){pose=frame;}});
  d.start(192);
  const first=[...pose.eye];
  assert.equal(d.chapter,'Pier landing');
  for(let frame=1;frame<=396*60;frame++){
    last=[...pose.eye];
    d.step(1/60);
    if(frame===5*60+1)assert.ok(pose.eye[1]<-1);
    if(frame===25*60+1)assert.equal(d.chapter,'Beach walk');
    if(frame===237*60+1)assert.equal(d.chapter,'Sea cave');
    if(Math.abs(frame-204*60)<10){
      assert.ok(Math.hypot(...last.map((v,i)=>v-pose.eye[i]))<.4);
    }
  }
  assert.equal(starts,1);
  assert.ok(first.every((v,i)=>Math.abs(v-pose.eye[i])<1e-6));
});

test('tree patch rejection never removes a contributing level for any root or view direction',()=>{
  const roots=[{x:0,y:12,z:0},{x:1,y:16,z:12},{x:-4,y:6,z:3}];
  for(const leafRange of [14,22])for(const grass of [false,true]){
    const template={leafRange:leafRange===22?22:undefined,closeLeaves:{}};
    const patch=rootBounds({template,proxy:grass?null:{}},roots);
    for(let i=0;i<3000;i++){
      const d=i*.06,eye=[d*Math.sin(i),d*.07,d*Math.cos(i)];
      const mask=groveBands(eye,patch);
      for(const p of roots){
        const depth=Math.hypot(eye[0]-p.x,eye[1]-p.y,eye[2]-p.z);
        if(depth<leafRange+13)assert.ok(mask&1);
        if(depth>leafRange&&depth<(grass?91:150))assert.ok(mask&2);
        if(!grass&&depth>104)assert.ok(mask&4);
        if(grass&&depth>67&&depth<91)assert.ok(mask&8);
      }
    }
  }
});

test('the foreground crown blends to the same light before its geometry changes',()=>{
  const source=readFileSync(new URL('../scripts/island/canopy-pass.mjs',import.meta.url),'utf8');
  assert.match(source,/smoothstep\(7\.5,21\.5,distance\(u_w.camPosTime.xyz,i.wPos\)\)/);
  assert.match(source,/crownSurface\(i\),crownMix/);
  assert.match(source,/\.16-\.47\*nl/);
  const tree=rootBounds({template:{leafRange:22,closeLeaves:{}},proxy:{}},[{x:0,y:0,z:0}]);
  assert.deepEqual([15,28,45,121,156].map(z=>groveBands([0,0,z],tree)),[1,3,2,6,4]);
});
