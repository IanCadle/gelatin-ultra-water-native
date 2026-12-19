import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {webStages} from '../scripts/island-web.mjs';
import {loadStages} from '../scripts/photo-scene.mjs';
import {transform} from '../scripts/island/ridge-light.mjs';

const photo=await loadStages();
const root=new URL('../src/',import.meta.url);
const id='scene/terrain.js';
const raw=readFileSync(new URL(id,root),'utf8');
assert.ok(webStages.includes(transform),'Ridge light is missing from the web pipeline');
const assemble=(source,file,list=webStages)=>list.reduce((s,f)=>f(s,file),photo(source,file));
const before=assemble(raw,id,webStages.slice(0,webStages.indexOf(transform)));
const after=transform(before,id);

test('the ridge and gorge share a weathering model using only existing atlas samples',()=>{
  assert.equal(transform(raw,'scene/groves.js'),raw);
  assert.equal(transform(raw,id),raw);
  const calls=s=>s.match(/@binding\(\d+\)|\b(?:textureSample\w*|shotStone|surfaceSlope|stoneDetail)\(/g)?.sort();
  assert.deepEqual(calls(after),calls(before));
  assert.equal(after.match(/= ridgeSkin\(/g).length,2);
  assert.ok(after.includes('let stream = clamp(1.-i.vCol.b,0.,1.);'));
  assert.ok(after.includes('let bank = abs(p.x-east);'));
  assert.ok(after.includes('let east = 54.*smoothstep(65.,125.,p.z);'));
  assert.ok(after.includes('let outer = flank>.21;'));
  assert.ok(after.includes('smoothstep(.21,.74,flank)'));
  assert.ok(after.includes('1.-smoothstep(0.,.21,flank)'));
  assert.throws(()=>transform(before.replace('let bed = vec3f(jointRock.g','let bed = vec3f(0.'),id),/Missing highland surface/);
});

test('island terrain including the ridge and gorge validates as one shader',
  {skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const hook=registerHooks({load(url,context,next){
    const file=next(url,context);
    if(!url.startsWith(root.href)||!url.endsWith('.js'))return file;
    return {...file,source:assemble(Buffer.from(file.source).toString(),url.slice(root.href.length))};
  }});
  const {TERRAIN_WGSL}=await import('../src/scene/terrain.js').finally(()=>hook.deregister());
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  const result=await validateWgsl(TERRAIN_WGSL);
  assert.ok(result.ok,result.error);
});
