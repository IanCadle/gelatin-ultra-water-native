import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {shoreCamera} from '../scripts/island-web.mjs';
import {inspectionShots,poses,islandAngles,islandShots,marineAngles,marineShots,flightAngles,flightShots} from '../scripts/island/inspect.mjs';
import {releaseScenes} from '../src/scene/showcaseTour.js';

test('all browser close-ups are reachable without adding a tour stop',()=>{
  const source=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  const web=shoreCamera(source,'main.js');
  assert.equal(shoreCamera(source,'scene/routes.js'),source);
  assert.match(web,/tracking \|\| touring \? \.8 : \.15/);
  for(const [name,pose] of Object.entries({...poses,...islandAngles})){
    assert.ok(web.includes('inspect('+JSON.stringify(name)+', "Beach walk", ...'+JSON.stringify(pose)));
    assert.ok(!releaseScenes.includes(name));
    const [eye,target]=pose;
    assert.ok(Math.hypot(...target.map((x,i)=>x-eye[i]))>.12);
  }
});

test('wildlife comparisons use the camera and environment of each live inspection',()=>{
  const web=shoreCamera(readFileSync(new URL('../src/main.js',import.meta.url),'utf8'),'main.js');
  const files=new Set([...inspectionShots(releaseScenes,false),...islandShots()].map(s=>s[2]));
  for(const [angles,shots,scene] of [[marineAngles,marineShots(),'Underwater'],[flightAngles,flightShots(),'Beach walk']]){
    assert.deepEqual(new Set(shots.map(s=>s[0])),new Set(Object.keys(angles)));
    for(const [name,n,file,pose] of shots){
      assert.equal(pose,angles[name]);
      assert.ok(web.includes('inspect('+JSON.stringify(name)+', '+JSON.stringify(scene)+', ...'+JSON.stringify(pose)));
      assert.ok(!releaseScenes.includes(name));
      assert.ok(!files.has(file));
      assert.ok(file.startsWith('Details/')&&file.endsWith('-'+String(n).padStart(4,'0')+'.png'));
      files.add(file);
      for(const point of pose)assert.equal(point[1]<0,scene==='Underwater');
    }
  }
});

test('offshore comparisons use the same camera pose across both sides of the cave lighting boundary',()=>{
  const shots=islandShots();
  const names=new Set(inspectionShots(releaseScenes,false).map(s=>s[2]));
  assert.equal(shots.length,6);
  for(const [name,n,file,pose] of shots){
    assert.equal(n,60);
    assert.deepEqual(pose,islandAngles[name]);
    assert.match(file,/^Details\/[a-z-]+-0060\.png$/);
    assert.ok(!names.has(file));
    names.add(file);
  }
  const distance=([eye])=>Math.hypot(eye[0]+104,eye[2]-186);
  assert.ok(distance(islandAngles['West approach'])>170);
  assert.ok(distance(islandAngles.Headland)<90);
  assert.ok(distance(islandAngles['Headland flank'])<80);
});

test('each browser inspection advances through increasing frames of one camera at a time',()=>{
  for(const quick of [true,false]){
    const shots=inspectionShots(releaseScenes,quick);
    const previous=new Map(),files=new Set();
    let last;
    for(const [view,frame,file,pose] of shots){
      assert.ok(!files.has(file)&&/^(Macro\/|Details\/)?[a-z0-9-]+\.png$/.test(file));
      if(previous.has(view))assert.ok(last===view&&frame>previous.get(view));
      assert.equal(pose,poses[view]??null);
      previous.set(view,frame);
      last=view;
      files.add(file);
    }
    for(const view of Object.keys(poses))assert.ok(previous.has(view));
    for(const frame of ['headwaters-0100','surf-run-0095','pier-dive-0030','Macro/bubble-front-0095'])assert.ok(files.has(frame+'.png'));
    if(!quick)for(const name of releaseScenes)assert.ok(previous.has(name));
  }
});
