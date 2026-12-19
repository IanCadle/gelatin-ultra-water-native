import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {curlSteps,curlColumns,curlCycles,foldIndices,transform,curlTiles,curlRange} from '../scripts/island/curl.mjs';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';
import {PIER_LIFT} from '../src/scene/pier.js';

const ocean='water/OceanSurface.js';
const read=id=>readFileSync(new URL('../src/'+id,import.meta.url),'utf8');
async function islandSource(id) {
  const photo=await loadStages();
  const src=photo(read(id),id);
  return src.includes('updateCurl(')?src:transform(src,id);
}

test('Plunging lip uses one connected strip on each face and a shared edge at the nose',()=>{
  const ix=foldIndices(curlColumns,curlSteps);
  const n=curlSteps+1;
  assert.equal(ix.length,12*curlSteps*(curlColumns-1));
  let top=0,underside=0;
  for(let k=0;k<ix.length;k+=3){
    const [a,b,c]=ix.subarray(k,k+3);
    const face=Math.floor(a/n)%2;
    assert.ok(a!==b && b!==c && a!==c);
    assert.ok(a<curlColumns*n*2 && b<curlColumns*n*2 && c<curlColumns*n*2);
    assert.equal(Math.floor(b/n)%2,face);
    assert.equal(Math.floor(c/n)%2,face);
    assert.ok(Math.max(a,b,c)-Math.min(a,b,c)<=n*2+1);
    const col=t=>Math.floor(t/(2*n));
    const row=t=>t%n;
    const orientation=(col(b)-col(a))*(row(c)-row(a))-(row(b)-row(a))*(col(c)-col(a));
    assert.equal(orientation,face?-1:1);
    if(face)underside++;else top++;
  }
  assert.equal(top,underside);
  assert.equal(curlColumns%64,0);
  assert.ok(ix.byteLength+48*curlColumns*curlCycles < 256*1024);
});

test('Depth-writing translucent folds cannot blend a distant strip before its neighbour at the root',()=>{
  const strips=foldIndices(curlColumns,curlSteps);
  const n=curlSteps+1;
  // Every band of triangles must reach the end of the crest before
  // stepping forward, including the underside of the translucent nose.
  for(let i=0;i<strips.length;i+=6){
    const cell=i/6;
    const base=strips[i];
    assert.equal(base%n,Math.floor(cell/(2*(curlColumns-1))));
    assert.equal(Math.floor(base/(2*n)),cell%(curlColumns-1));
  }
});

test('Travel-time rejection never drops a possible station, even across a wave-index wrap',()=>{
  const size=128,extent=640;
  const data=new Float32Array(size*size*4),travelData=new Float32Array(data.length);
  for(let i=0;i<size*size;i++){
    const z=(Math.floor(i/size)+.5)*extent/size-extent*.5;
    data[4*i]=(136-z)*.07;
    travelData[4*i]=(z-132)*.213;
  }
  const tiles=curlTiles({size,extent,data,travelData});
  const sheet={},tau=Math.PI*2;
  let kept=0,rejected=0;
  for(const speed of [.3,1,2])for(const wavelength of [8,30,60]){
    const omega=Math.sqrt(9.81*tau/wavelength)*speed;
    const wrap=(80*tau-5)/omega-10;
    for(const t of [0,2,9,wrap-.0004,wrap,wrap+.0004,3599.9]){
      const eye=[12,2,169],fwd=[0,0,-1];
      curlRange(sheet,tiles,eye,fwd,t,[.81,wavelength,speed],curlCycles);
      const frame=(omega*(t+10)+5)/tau;
      for(let slot=0;slot<curlCycles;slot++){
        const drawn=slot>=sheet.first && slot<sheet.end;
        if(drawn)kept++;else rejected++;
        for(const e of [-.001,0,.001]){
          const q=(Math.floor(frame+e)+slot-3)*tau-omega*t;
          // A vertical ray through this fixture may meet qualifying
          // water from depth .45 up to the 7 m margin behind the eye.
          for(let z=143;z<=176;z++){
            const tr=(z-132)*.213;
            if(q>=omega*(tr-2.38)-1.64 && q<=omega*tr+12.32)assert.ok(drawn);
          }
        }
      }
    }
  }
  assert.ok(kept>0 && rejected>0);
  curlRange(sheet,tiles,[0,0,290],[0,0,-1],0,[.81,30,1],curlCycles);
  assert.equal(sheet.end,0);
});

test('An advancing lip rises, folds over an air pocket and plunges through its original height',async()=>{
  const code=await islandSource(ocean);
  const coefficient=k=>Number(code.match(new RegExp('let '+k+'=([.0-9]+)\\*'))[1]);
  const lift=coefficient('lift'),fall=coefficient('fall'),radius=coefficient('radius');
  // The shader uses flight time in terms of the local breaking head.
  // Compare both explicit faces at the same horizontal position.
  for(const flight of [.66,.74,.94,1.21,1.39,1.8]){
    for(const load of [0,.4,1]){
      const surface=(u,side)=>{
        const m=Math.min(1,3*u),seat=coefficient('seat')*(1-m*m*(3-2*m));
        return -.113+flight*u*lift-flight*flight*u*u*fall+
          side*radius*(1-u*u)*(.82+.31*load)-seat;
      };
      assert.ok(surface(0,1)<-.1);
      assert.equal(surface(1,1),surface(1,-1));
      for(let i=0;i<curlSteps;i++){
        const u=i/curlSteps;
        assert.ok(surface(u,1)>surface(u,-1));
      }
      const peak=lift/(2*fall*flight);
      assert.ok(peak>0&&peak<1);
      assert.ok(surface(peak,-1)>0);
      assert.ok(surface(1,1)<surface(peak,1));
      if(flight>lift/fall) assert.ok(surface(1,1)<0);
    }
  }
});

test('the sheet and spray share deck clearance above the most energetic fold',async()=>{
  const photo=await loadStages();
  const web=id=>islandWeb(photo(read(id),id),id);
  const code=web(ocean), spray=web('water/Spray.js');
  for(const [wgsl,size] of [[code,'head'],[spray,'lip']]){
    assert.ok(wgsl.includes('let joist=1.40+'+PIER_LIFT+'*min(1.,pierT/.9);'));
    assert.ok(wgsl.includes('min('+size+',clearance/.71),shelter)'));
    assert.ok(wgsl.includes(size+'*=smoothstep(1.98,3.85,offset);'));
  }
  // A tip under the deck or atop any pile must be fully interrupted.
  // Verify all post positions, including the curve at the far end.
  for(let j=0;j<=10;j++)for(const side of [-1,1]){
    const t=j/10, dx=2+12*t, norm=Math.hypot(39,dx);
    const x=12+(2+6*t)*t+side*1.29*39/norm;
    const z=124+39*t-side*1.29*dx/norm;
    const u=Math.max(0,Math.min(1,(z-124)/39));
    assert.ok(Math.hypot(x-(12+(2+6*u)*u),z-(124+39*u))<1.98);
  }
  // Upper bound of the parabola, adding the greatest possible radius
  // and shear. Seating always reduces the height, even between samples.
  const take=pattern=>Number(code.match(pattern)[1]);
  const up=take(/let lift=([\d.]+)\*period/),down=take(/let fall=([\d.]+)\*period/);
  const offset=take(/let centre=(-[\d.]+)/), radius=take(/let radius=([\d.]+)\*/);
  const shear=take(/y\+([\d.]+)\*shear\*u/);
  assert.ok(offset+up*up/(4*down)+radius*(.82+.31)+shear<=.71);
});

test('the landing solve descends through the displaced receiver across all wind shear',async()=>{
  const code=await islandSource(ocean);
  const up=Number(code.match(/let lift=([.0-9]+)\*period/)[1]);
  const down=Number(code.match(/let fall=([.0-9]+)\*period/)[1]);
  const params=code.match(/return \(([.\d]+)\+sqrt\(([.\d]+)\*([.\d]+)\+([.\d]+)\*clamp\(drop,0\.,([.\d]+)\)\)\)\/([.\d]+);/).slice(1).map(Number);
  const [v0,v1,v2,s,max,k]=params;
  for(let i=0;i<=100;i++){
    const drop=max*i/100;
    const impact=(v0+Math.sqrt(v1*v2+s*drop))/k;
    assert.ok(impact>up/(2*down));
    for(const wind of [-1,0,1]) {
      const y=up*impact-down*impact*impact-.113+.096*wind;
      assert.ok(y < -drop && y > -drop-.21);
    }
  }
  assert.match(code,/let d1=waterDisplacement\(nose-d0.xz,lod\)/);
  assert.match(code,/head\*=smoothstep\(.27,.85,gap\)/);
});

test('the lip starts in the crest and never uses dry receivers as transmitted colour',async()=>{
  const code=await islandSource(ocean);
  assert.ok(code.includes('let x=reach*u*(1.+throwK*(1.-u));'));
  assert.ok(code.includes('let proj=s.crest.xz+dir*(a*x);'));
  const scalar=name=>Number(code.match(new RegExp('let '+name+'=(-?[.0-9]+)'))[1]);
  const upperRoot=scalar('centre')+scalar('radius')*(.82+.31)-scalar('seat');
  assert.ok(upperRoot<-.22);
  assert.ok(code.includes('let submerged=select(0.,1.-smoothstep(-.68,-.09,hitY),raw>1e-6);'));
  assert.ok(code.includes('let transverse=curlSidePoint(after,u,signY,seat)-curlSidePoint(before,u,signY,seat);'));
  assert.match(code,/let opacity=hide\*mix\(1\.,[^;]+,submerged\);/);
  assert.ok(!code.includes('smoothstep(.0,.19,u)'));
});

test('The overturning rim rolls back into the measured trough inside its collision envelope',async()=>{
  const code=await islandSource(ocean);
  const [initial,rise,wind,side]=code.match(/return ([.\d]+)\+s.material.w\*\(([.\d]+)\+([.\d]+)\*s.material.z\+([.\d]+)\*signY\)/).slice(1).map(Number);
  const limit=Number(code.match(/let arc=dir\*\(run\*([.\d]+)\*head\)/)[1]);
  for(const shear of [-1,0,1])for(const age of [0,.5,1]){
    const surge=sign=>initial+age*(rise+wind*shear+side*sign);
    const travel=(u,sign)=>u*(1+surge(sign)*(1-u));
    for(const face of [-1,1]){
      assert.equal(travel(0,face),0);
      assert.equal(travel(1,face),1);
      assert.ok(travel(.2,face)>.2);
      for(let j=0;j<=100;j++){
        const u=j/100;
        assert.ok(travel(u,face)*1.812<limit);
        assert.ok(travel(u,-1)<=travel(u,1));
      }
    }
    if(age===1&&shear>=0)assert.ok(travel(1-1/curlSteps,1)>1);
    if(age===0)assert.ok(surge(1)<1);
  }
  assert.match(code,/let baseN=normalize\(vec3f\(-dir.x\*dy,dx,-dir.y\*dy\)/);
});

test('a group runs across the crest even on a uniform sandbar',async()=>{
  const code=await islandSource(ocean);
  const speed=Number(code.match(/let drift=along-([.0-9]+)\*omega/)[1]);
  const k=Number(code.match(/let peel=([.0-9]+)\*drift/)[1]);
  const lambda=30, c=speed*Math.sqrt(9.81*lambda/(2*Math.PI));
  assert.ok(c>1 && c<4);
  assert.ok(2*Math.PI/k>4 && 2*Math.PI/k<14);
  // Hold shoaling, secondary phase and envelope fixed. A segment of
  // crest that is closed now opens as the moving group reaches it.
  const state=(x,t)=>.5+.5*Math.cos(k*(x-c*t));
  const x=Math.PI/k;
  assert.equal(state(x,0),0);
  assert.ok(state(x,x/c)>.99);
  assert.ok(state(0,x/c)<.01);
  assert.match(code,/let progress=smoothstep\([^;]+sin\(peel\)/);
  assert.ok(code.includes('let launch=surface.dir+.46*crossFlow;'));
});

test('Crest solver uses the parent travel field, both wave trains and the current FFT parity',async()=>{
  const code=await islandSource(ocean);
  const main=await islandSource('main.js');
  assert.match(code,/let w=waterDisplacementWithShore\(p,bed,S,noise,group,lod\);/);
  assert.match(code,/let short = shortPhase\(p,inc\);/);
  assert.match(code,/cp.setBindGroup\(0,this.bg0\[this.ocean.parity\]\);/);
  assert.match(code,/this.curlBuffer.destroy\(\); this.curlIndex.destroy\(\);/);
  assert.ok(main.indexOf('ocean.encode(cp, frameDt);')<main.indexOf('surface.updateCurl(cp,'));
  assert.ok(main.indexOf('surface.updateCurl(cp,')<main.indexOf('query.encodeDispatch(cp)'));
  assert.ok(!code.includes('this.curlBuffer.mapAsync'));
});

test('the final web stage draws a single exterior on both polar paths',async()=>{
  const photo=await loadStages();
  const code=islandWeb(photo(read(ocean),ocean),ocean);
  assert.equal(code.split('this.drawCurl(renderPass);').length-1,2);
  assert.ok(!code.includes('// afterPolarGrid'));
  const pipeline=code.slice(code.indexOf('this.curlScene='),code.indexOf('this.curlIndex='));
  assert.match(pipeline,/cullMode:'back'/);
  assert.match(pipeline,/alpha:\{srcFactor:'zero',dstFactor:'one'/);
  assert.match(pipeline,/depthCompare:'greater-equal'/);
});
