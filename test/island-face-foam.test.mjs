import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {registerHooks} from 'node:module';
import {loadStages} from '../scripts/photo-scene.mjs';
import {webStages} from '../scripts/island-web.mjs';
import {transform} from '../scripts/island/face-foam.mjs';

const root=new URL('../src/',import.meta.url);
const ocean='water/OceanSurface.js';
const photo=await loadStages();
const slot=webStages.indexOf(transform);
assert.ok(slot>=0,'Face foam must participate in the web pipeline');
const before=webStages.slice(0,slot)
  .reduce((s,f)=>f(s,ocean),photo(readFileSync(new URL(ocean,root),'utf8'),ocean));
const after=transform(before,ocean);

test('Surface film is independent of submerged and jet propulsion foam, with no new texture reads or resource bindings',()=>{
  assert.equal(transform('source','water/CoastalMemory.js'),'source');
  const prefix=s=>s.slice(0,s.indexOf('  // --- Foam erosion & billow shading')).trimEnd();
  assert.ok(prefix(after).startsWith(prefix(before)));
  for(const pattern of [/@group\([^\n]+/g,/\btexture\w+\s*\(\s*\w+/g,/\b(?:dpdx|dpdy|fwidth)\([^)]*\)/g]){
    assert.deepEqual(before.match(pattern),after.match(pattern));
  }
  assert.match(after,/let surfaceAir=max\(bubbles,max\(capSupply,spentFilm\)\)/);
  assert.match(after,/if \(remnants > 0\.0 && remnants >= cover\)/);
  assert.match(after,/let spentFilm=min\(remnants,history\.y\*carry\)/);
  assert.match(after,/let slip=exposedFace\*\(headWind-descent\)/);
  assert.match(after,/if \(wakeCover > cover\)/);
});

const smooth=(a,b,p)=>{
  const t=Math.min(1,Math.max(0,(p-a)/(b-a)));
  return t*t*(3-2*t);
};
function phaseWindow(name){
  const pattern=new RegExp('let '+name+'=smoothstep\\(([-.0-9]+),([-.0-9]+),phaseFace\\)\\*\\(1\\.-smoothstep\\(([-.0-9]+),([-.0-9]+),phaseFace\\)\\);');
  const [a,b,c,d]=after.match(pattern).slice(1).map(Number);
  return phi=>{
    const phase=phi-2*Math.PI*Math.floor((phi+Math.PI)/(2*Math.PI));
    return smooth(a,b,phase)*(1-smooth(c,d,phase));
  };
}

test('Active pressure follows the curling crest. Remnants linger behind it and wrap without a seam',()=>{
  const fresh=phaseWindow('crestFall'),spent=phaseWindow('spentSide');
  assert.equal(fresh(0),1);
  assert.ok(fresh(-.5)>0&&fresh(-.5)<.45);
  assert.equal(fresh(.64),0);
  assert.equal(spent(0),0);
  assert.equal(spent(-1),0);
  assert.equal(spent(1),1);
  for(let k=-16;k<=16;k++){
    const turn=Math.PI+2*k*Math.PI;
    for(const film of [fresh,spent]){
      assert.equal(film(turn-1e-6),0);
      assert.equal(film(turn+1e-6),0);
    }
  }
});

test('The shallow swash is untouched and the pressure tongue is upstream of a pile',()=>{
  const [a,b]=after.match(/surfBand=smoothstep\(([.0-9]+),([.0-9]+),shore.wave0.x\)/).slice(1).map(Number);
  // An existing depth-limited breaking wave on the entire swash strip
  // cannot exceed 0.272 times the bed depth.
  assert.equal(smooth(a,b,.272*.54),0);
  assert.equal(smooth(a,b,.61),1);
  assert.match(after,/nose=-dot\(shore.dir,radial\)\*inverseSqrt\(r2\)/);
  assert.match(after,/pileFilm=i.flow.z\*turnRate/);
  assert.match(after,/let contactSkin=max\(i.flow.z,max\(history.w,0.\)\)/);
  assert.match(after,/let around=stream-radial\*\(dot\(stream,radial\)\/r2\)/);
});

test('Production wave face passes Naga with both the regular and macro surface',{skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  const hook=registerHooks({load(url,ctx,next){
    const entry=next(url,ctx);
    if(!url.startsWith(root.href)||!url.endsWith('.js'))return entry;
    const id=url.slice(root.href.length);
    const source=webStages.reduce((s,f)=>f(s,id),photo(Buffer.from(entry.source).toString(),id));
    return {...entry,source};
  }});
  const {OCEAN_SURFACE_WGSL,CAP_OCEAN_WGSL}=await import('../src/water/OceanSurface.js').finally(()=>hook.deregister());
  for(const code of [OCEAN_SURFACE_WGSL,CAP_OCEAN_WGSL]){
    assert.ok(code.includes('phaseFace'));
    const result=await validateWgsl(code);
    assert.ok(result.ok,result.error);
  }
});
