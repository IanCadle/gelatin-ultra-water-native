import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {runInNewContext} from 'node:vm';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';
import {transform} from '../scripts/island/finish.mjs';
import {readFileSync} from 'node:fs';

const src=new URL('../src/',import.meta.url).href;
const photo=await loadStages();
const hooks=registerHooks({
  resolve(spec,context,next) {
    const res=next(spec,context);
    return res.url.startsWith(src)&&res.url.endsWith('.js')
      ? {...res,url:res.url+'?finish'}:res;
  },
  load(url,context,next) {
    const res=next(url,context);
    if (!url.startsWith(src)||!url.endsWith('.js?finish')) return res;
    const id=url.slice(src.length,url.indexOf('?'));
    return {...res,source:islandWeb(photo(Buffer.from(res.source).toString(),id),id)};
  },
});
const [{TERRAIN_WGSL:land},{OCEAN_SURFACE_WGSL:sea},{SHOAL_WGSL:school},
       {POST_UW_APPLY_WGSL:column}]=await Promise.all([
  import('../src/scene/terrain.js'), import('../src/water/OceanSurface.js'),
  import('../src/scene/shoal.js'), import('../src/engine/PostFX.js'),
]).finally(()=>hooks.deregister());

test('the independent web finish adds no texture reads or bindings to its four source shaders',()=>{
  for (const file of ['scene/jetSkiFinish.js','scene/terrain.js','scene/shoal.js','engine/PostFX.js']) {
    const before=photo(readFileSync(new URL(file,src),'utf8'),file);
    const after=transform(before,file);
    assert.notEqual(before,after);
    for(const token of [/texture(?:Sample\w*|Load)\(/g,/@binding\(\d+\)/g]) {
      assert.deepEqual(after.match(token),before.match(token));
    }
  }
  assert.ok(land.includes('let fabric = i.paint.r < 0.0;'));
  assert.ok(land.includes('let orangePeel'));
  assert.ok(land.includes('let lightCone'));
  assert.ok(school.includes('let cheek'));
  assert.ok(column.includes('let intoSun'));
});

test('water remains dielectric, bounded and continuous when the normal turns past the viewer',()=>{
  const statements=sea.match(/let F90 = [^;]*;[\s\S]*?let F = F0[^;]*;/)?.[0];
  assert.ok(statements);
  const response=runInNewContext(`(NoV,cone,unresolvedWind)=>{
    const eta=.75,F0=.02;
    ${statements}
    return F;
  }`,{
    max:Math.max,min:Math.min,sqrt:Math.sqrt,
    smoothstep(a,b,x){const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t);},
  });
  for(const cone of [.005,.02,.06,.24,.6,1])for(const wind of [0,.33,1]){
    assert.ok(Math.abs(response(1,cone,wind)-.0204)<.0003);
    let prev=response(.0001,cone,wind);
    for(let i=1;i<=2000;i++){
      const value=response(i/2000,cone,wind);
      assert.ok(value>=.01999 && value<=1);
      assert.ok(Math.abs(value-prev)<.16);
      prev=value;
    }
  }
  assert.ok(response(.12,.03,0)>response(.12,.03,1));
});

test('the hull continues to occlude skylight through takeoff, fading to zero at two metres',()=>{
  const shader=sea.match(/let dist2 = r2 \+[^;]+;\s*let solidAngle = [^;]*;\s*hullShade = [^;]*;/)?.[0];
  assert.ok(shader);
  const occlusion=runInNewContext(`(gap,r2=0)=>{
    let hullShade;
    ${shader}
    return hullShade;
  }`,{
    max:Math.max,
    smoothstep(a,b,x){const t=Math.min(1,Math.max(0,(x-a)/(b-a)));return t*t*(3-2*t);},
  });
  assert.equal(occlusion(0),1);
  assert.equal(occlusion(-1),0);
  assert.equal(occlusion(2),0);
  assert.ok(occlusion(.65)>.37 && occlusion(.65)<.51);
  assert.ok(occlusion(.65)>occlusion(0,.65*.65));
  for(const r2 of [0,.09,.36,1,4])for(let i=0;i<200;i++){
    const value=occlusion(i*.01,r2);
    assert.ok(value>=0 && value<=1);
    assert.ok(value>=occlusion((i+1)*.01,r2));
  }
});

test('the moving solar core integrates to unit projected energy at every filtered width',()=>{
  const core=sea.match(/let cos2 = max\(NoH\*NoH[^;]+;\s*let sunWidth2 = [^;]*;\s*let peakD = [^;]*;/)?.[0];
  assert.ok(core);
  const lobe=runInNewContext(`(NoH,aS,daylight)=>{${core} return peakD;}`,
    {exp:Math.exp,PI:Math.PI,max:Math.max});
  for(const width of [.02,.13,.49])for(const daylight of [0,.4,1]){
    const step=Math.PI/2/2048;
    let sum=0;
    for(let i=0;i<2048;i++){
      const theta=(i+.5)*step;
      const cosine=Math.cos(theta);
      sum+=lobe(cosine,width,daylight)*Math.sin(theta)*cosine;
    }
    assert.ok(Math.abs(2*Math.PI*step*sum-1)<.0003);
  }
});

test('all four assembled island lighting shaders validate',{skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR));
  for(const source of [land,sea,school,column]){
    const result=await validateWgsl(source);
    assert.ok(result.ok,result.error);
  }
});
