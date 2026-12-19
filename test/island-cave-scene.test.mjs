import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';
import {caveViews} from '../scripts/island/cave-scene.mjs';
import {caveWGSL,caveShadow} from '../scripts/island/cave-render.mjs';
import {crustWGSL} from '../scripts/island/cave-outcrop.mjs';
import {seepWGSL} from '../scripts/island/cave-spray.mjs';
import {releaseScenes} from '../src/scene/showcaseTour.js';

test('grotto remains selectable on the web and shares both coastal cameras',async()=>{
  const raw=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  const source=(await loadStages())(raw,'main.js');
  const web=islandWeb(source,'main.js');
  assert.equal(releaseScenes.includes('Sea cave'),false);
  assert.ok(!source.includes('createGrotto'));
  assert.ok(web.includes("const webCameras=[...releaseScenes,'Sea cave']"));
  assert.equal(web.split('__CAVE_MESH__').length,2);
  for(const name of Object.keys(caveViews))assert.ok(web.includes("'"+name+"'"));
  assert.ok(web.includes('grotto.mirror(pass,reflection.reflViewProj,reflection.reflEye'));
  assert.ok(web.includes('grotto.draw(pass,_activeCam.viewProjReversedZ,_activeCam.eye'));
  // Free flight from the gorge can reach the cave without a camera cut.
  assert.ok(web.includes('grottoVisible=aabbInFrustum(_mainPlanes,'));
  assert.ok(web.includes('const reflectCave=aabbInFrustum(_mainPlanes,'));
  assert.ok(web.includes('if (desktopBoot) {\n  await setBootProgress(78,'));
  assert.ok(web.indexOf('await retireFrame(timer.submitted(),strandReadback)')<web.indexOf('selectView(initialView)'));
  assert.ok(web.indexOf('surface.draw(pass')<web.indexOf('grotto.drips(pass)'));
  assert.ok(web.indexOf('grotto.draw(pass')<web.indexOf('terrain.drawMain(pass'));
  assert.ok(web.indexOf('grotto.mirror(pass')<web.indexOf('terrain.drawReflection(pass'));
  assert.ok(web.indexOf('surface.draw(pass')<web.indexOf('grotto.falls.draw(pass)'));
  assert.ok(web.indexOf('terrain.drawReflection(pass')<web.indexOf('grotto.falls.mirror(pass)'));
  assert.ok(web.includes('grotto.shadow(pass)'));
  // Parse and exercise the actual shipped gate. A minus immediately
  // before the west coordinate must never become a decrement operator.
  const gate=web.match(/function seesCascade\(eye\) \{[^}]+\}/)?.[0];
  assert.ok(gate);
  const seesCascade=Function('surface',gate+';return seesCascade;')({inCave:false});
  assert.ok(seesCascade([92,7,186]),'cascade visible from west approach');
  assert.ok(seesCascade([-27,6.1,187]),'cascade visible from headland');
  assert.equal(seesCascade([-51,18.8,237]),false,'basalt blocks oblique rays from the flank');
  assert.equal(seesCascade([-202,6,187]),false,'inland');
});

test('both rock meshes receive the same marine atmosphere and weathering',async()=>{
  const id='scene/terrain.js';
  const raw=readFileSync(new URL('../src/'+id,import.meta.url),'utf8');
  const terrain=islandWeb((await loadStages())(raw,id),id);
  for(const source of [terrain,caveWGSL]){
    assert.ok(source.includes(crustWGSL));
    assert.ok(source.includes('let W=cliffWeights(G);'),'material projection must follow shared vertex normals');
    assert.doesNotMatch(source,/cliffShadow\([^;]+plane\./,'avoid discontinuous shadow bias at triangle edges');
    assert.equal(source.split('seaCliff(').length,3);
    for(const helper of ['marineLight','marineMist','sampleCombinedShadow']){
      assert.ok(source.includes(helper+'('));
    }
    assert.ok(source.includes('u_w.opticsParams.w'));
    assert.ok(source.includes('u_w.absorptionSkyLod.w'));
  }
});

test('basalt and seepage use the local reversed-depth cameras',async t=>{
  assert.ok(caveWGSL.includes('o.clip=f.vp*vec4f(o.p,1.)'));
  assert.ok(seepWGSL.includes('f.vp*vec4f('));
  if(!process.env.WATER_WGSL_VALIDATOR)return t.diagnostic('Set WATER_WGSL_VALIDATOR to validate WGSL');
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR));
  for(const source of [caveWGSL,seepWGSL,caveShadow]){
    const result=validateWgsl(source);
    assert.ok(result.ok,result.error);
  }
});
