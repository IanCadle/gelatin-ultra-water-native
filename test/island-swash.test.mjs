import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import test from 'node:test';
import {pathToFileURL} from 'node:url';
import {islandWeb} from '../scripts/island-web.mjs';
import {loadStages} from '../scripts/photo-scene.mjs';

const photo=await loadStages();
const root=new URL('../src/',import.meta.url).href;
const hook=registerHooks({load(url,ctx,next){
  const m=next(url,ctx);
  if(!url.startsWith(root)||!url.endsWith('.js'))return m;
  const id=url.slice(root.length);
  return {...m,source:islandWeb(photo(Buffer.from(m.source).toString(),id),id)};
}});
const [{OCEAN_SURFACE_WGSL:ocean,CAP_OCEAN_WGSL:macro},{COASTAL_MEMORY_WGSL:memory},
  {WATER_QUERY_WGSL:query},{SPRAY_WGSL:spray},{TERRAIN_WGSL:terrain}]=await Promise.all([
  import('../src/water/OceanSurface.js'),import('../src/water/CoastalMemory.js'),
  import('../src/water/WaterQuery.js'),import('../src/water/Spray.js'),import('../src/scene/terrain.js')
]).finally(()=>hook.deregister());
const fraction=Number(ocean.match(/const RUN_FRACTION = ([\d.]+);/)[1]);
const period=Math.sqrt(2*Math.PI*30/9.81);
const stroke=s=>{
  const speed=s<fraction?1/fraction:-1/(1-fraction);
  const x=1+(s-fraction)*speed;
  const toe=Math.max(.125-x,0),crest=Math.max(x-.625,0);
  return [(4/3)*(x-.0625+4*toe*toe-(4/3)*crest*crest),
          (4/3)*(1-8*toe-(8/3)*crest)*speed];
};
const crossing=d=>d>.75?1-.75*Math.sqrt(1-d):d<1/12?Math.sqrt(.1875*d):.0625+.75*d;

test('Beach swash has continuous velocity at reversal and a slower maximum normalised advance',()=>{
  assert.ok(fraction>.39&&fraction<.46);
  for(const s of [0,fraction,1]){
    const [level,rate]=stroke(s);
    assert.ok(Math.abs(level-(s===fraction?1:0))<1e-10);
    assert.ok(Math.abs(rate)<1e-10);
  }
  let peak=0;
  const eps=1e-7;
  for(let i=1;i<10000;i++){
    const s=i/10000;
    const [level,rate]=stroke(s);
    assert.ok(level>=0&&level<=1);
    assert.ok(Math.abs(rate-(stroke(s+eps)[0]-stroke(s-eps)[0])/(2*eps))<.00001);
    assert.ok((fraction-s)*rate>=0);
    peak=Math.max(peak,rate);
    // One default 60 Hz simulation tick stays within the 3 cm history
    // obstacle guard, even before the global fast-wave transport limiter.
    assert.ok(1.9*Math.abs(rate)/period/60<.03);
  }
  assert.ok(peak<.65*(Math.PI/2)/.3);
});

test('Forward spray arrival and ebb moisture times invert the same surface profile',()=>{
  for(let i=0;i<=6000;i++){
    const d=i/6000,x=crossing(d);
    assert.ok(Math.abs(stroke(x*fraction)[0]-d)<1e-10);
    assert.ok(Math.abs(stroke(1-x*(1-fraction))[0]-d)<1e-10);
  }
  const clock=wgsl=>wgsl.match(/const RUN_FRACTION[^]*?fn swashWeight/)[0];
  for(const wgsl of [macro,query,memory,spray,terrain])assert.equal(clock(wgsl),clock(ocean));
  assert.match(terrain,/sPass=1\.-\(1\.-RUN_FRACTION\)\*swashCrossing\(hgt\/R\)/);
  assert.match(spray,/arrival=RUN_FRACTION\*swashCrossing\(h\/runup\)/);
  assert.match(memory,/omega\*swashExcursion\(\)\*stroke.y\/TWO_PI/);
  assert.match(ocean,/vec3f\(cell,water.stroke\)/);
  assert.match(ocean,/excursion=swashExcursion\(\)\*\(i.spacing.y-\.5\)/);
  assert.doesNotMatch(ocean,/let runPhase/);
});

test('Bubbles lose support on the ebb while a short patch of lace drains into the stationary bed',()=>{
  assert.match(macro,/let support=clamp\(1\.\+2\.7\*seed.x-1\.82\*drain/);
  assert.match(macro,/light,rise,shallow\*ebb/);
  assert.match(terrain,/let trail=\(1\.-smoothstep\(\.04,\.68,dry\)\)/);
  assert.match(memory,/vec4f\(old.xy, stationary.z,/);
  assert.match(memory,/result.xy \* wet, result.z/);
});

test('Clipping the sphere search preserves both nearest cap and translucent shadow candidates',()=>{
  const [radius,inset]=macro.match(/local<=([.\d]+)\*sqrt\(1\.\+left\*left\)-([.\d]+)/).slice(1).map(Number);
  const [dx,dy]=macro.match(/row=baseCell\.x\*(\d+)u\+baseCell\.y\*(\d+)u/).slice(1).map(Number);
  let state=12567,candidates=0;
  const random=()=>((state=(Math.imul(1664525,state)+1013904223)>>>0)/4294967296);
  const seed=(x,y)=>(Math.imul(x,dx)+Math.imul(y,dy)+1176323)>>>0;
  const reach=slope=>radius*Math.hypot(1,slope)-inset;
  // Exercise image and world axes independently, including backward
  // light, very oblique views and the zero-crossings of signed cells.
  for(let n=0;n<30000;n++){
    const eye=(2*random()-1)*Math.tan(Math.acos(.36));
    const light=(2*random()-1)*Math.tan(Math.acos(.08));
    const local=random()-.22*eye;
    const lo=local<=reach(Math.max(0,-eye,-light))?-1:0;
    const hi=1-local<=reach(Math.max(0,eye,light))?1:0;
    const x=Math.floor(random()*1e6)-5e5,y=Math.floor(random()*1e6)-5e5;
    for(let k=-1;k<=1;k++){
      if(k>=lo&&k<=hi){
        assert.equal((seed(x+lo,y-1)+dy+(k-lo)*dx)>>>0,seed(x+k,y));
        candidates++;
      }else{
        for(const slope of [eye,light]){
          // The maximum projected radius of any contributing point in
          // the circular cross-section, even with its centre on the bed.
          const r=Math.sqrt(.516**2+(slope===light?.017:0));
          const left=local-r*Math.hypot(1,Math.min(slope,0));
          const right=local+r*Math.hypot(1,Math.max(slope,0));
          assert.ok(k+.86<left||k+.14>right);
        }
      }
    }
  }
  assert.ok(candidates<81000);
});

test('All swash consumers validate on the assembled web path',{skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  for(const [name,wgsl] of Object.entries({spray,memory,query,ocean,macro,terrain})){
    const result=await validateWgsl(wgsl);
    assert.ok(result.ok,name+' '+result.error);
  }
});
