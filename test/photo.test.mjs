import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {gzipSync} from 'node:zlib';
import {loadStages} from '../scripts/photo-scene.mjs';
import {decodePlates, photoWebPlugin} from '../scripts/photo-web.mjs';
import {compileMaterials} from '../native/photo/bake.mjs';
import {uploadPhoto} from '../native/photo/atlas.mjs';
import {covePiles,pierFrame} from '../src/scene/cove.js';

test('Web and Windows share the wave field, water, optics and scenery transforms', async () => {
  const [web, native] = await Promise.all([loadStages(), loadStages({native:true})]);
  for (const id of ['water/waterWgsl.js','water/OceanSurface.js','water/Spray.js',
    'water/OceanSim.js','water/JetWake.js','water/UnderwaterPass.js','water/MarineSnow.js',
    'scene/jetSkiFinish.js','scene/jetSkiMesh.js','scene/groves.js',
    'engine/PostFX.js','scene/shoal.js','scene/islandHeight.js','scene/terrain.js','scene/sky.js']) {
    const source = readFileSync(new URL('../src/'+id, import.meta.url),'utf8');
    const code = web(source,id);
    assert.ok(code !== source, 'Photo transform skipped '+id);
    assert.ok(code === native(source,id), 'Photo builds disagree on '+id);
  }
});

test('Photo palms close their UV seam once per ring and near leaves have no collapsed triangles', async () => {
  // Exercise the actual Photo mesh, not the original eight-sided stock palm.
  const tx=await loadStages();
  const id='scene/groves.js';
  const file=new URL('../src/'+id,import.meta.url);
  const code=tx(readFileSync(file,'utf8'),id).replace(/from '(\.\/[^']+)'/g,
    (_,dep)=>"from '"+new URL(dep,file).href+"'");
  const {buildGroves}=await import('data:text/javascript;base64,'+Buffer.from(code).toString('base64'));
  const {close,distant,bracken,thicket,marram}=buildGroves(()=>0,[]);
  for(const stem of [close,distant]){
    const {positions:p,normals:n,barkUV:uv,indices}=stem;
    const pattern=stem===close?[28,28,...Array(20).fill(14)]:Array(6).fill(5);
    let base=0;
    for(const segments of pattern){
      const end=base+segments;
      assert.deepEqual(p.slice(3*base,3*base+3),p.slice(3*end,3*end+3));
      assert.deepEqual(n.slice(3*base,3*base+3),n.slice(3*end,3*end+3));
      assert.ok(Math.abs(uv[2*end]-uv[2*base]-1)<1e-6);
      assert.equal(uv[2*end+1],uv[2*base+1]);
      for(let j=base;j<end;j++) assert.ok(uv[2*j]<uv[2*j+2]);
      base=end+1;
    }
    assert.equal(base*2,uv.length);
    for(let i=0;i<indices.length;i+=3){
      const face=indices.subarray(i,i+3);
      if(face[0]>=base)continue;
      const u=Array.from(face,j=>uv[2*j]);
      assert.ok(Math.max(...u)-Math.min(...u)<.23,'face crosses the bark seam');
    }
  }
  for(const {closeLeaves:leaf} of [bracken,thicket,marram]){
    const {positions:p,indices,leafUV}=leaf;
    assert.ok(leafUV.length && leafUV.every(Number.isFinite));
    for(let i=0;i<indices.length;i+=3){
      const [a,b,c]=Array.from(indices.subarray(i,i+3),v=>v*3);
      const edge=j=>[0,1,2].map(k=>p[j+k]-p[a+k]);
      const [x,y,z]=edge(b),[u,v,w]=edge(c);
      assert.ok(Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u)>1e-12);
    }
  }
});

test('Directional underwater scattering integrates to the ray-marched solution', async () => {
  const tx=await loadStages();
  const id='engine/PostFX.js';
  const code=tx(readFileSync(new URL('../src/'+id,import.meta.url),'utf8'),id);
  assert.ok(code.includes('var col = src.rgb;') && code.includes('let tagA = src.a;'));
  assert.ok(!code.includes('uvYUp * 37.0'));
  const factor=Number(code.match(/let kd = ([.\d]+) \* absorption;/)[1]);
  for (const d of [.1,1.2,6]) for(const slope of [-1,-.3,0,.4,.99]) {
    for (const absorption of [0,.051,.255,1.1]) {
      const range=slope>0 ? Math.min(8,d/slope) : 8;
      const kd=factor*absorption, extinction=absorption+.03;
      const T=Math.exp(-extinction*range);
      const start=Math.exp(-kd*d), end=Math.exp(-kd*Math.max(0,d-slope*range));
      const integrated=(start-T*end)*extinction/(extinction-kd*slope);
      const step=range/2048;
      let marched=0;
      for(let j=0;j<2048;j++) {
        const t=(j+.5)*step;
        marched+=Math.exp(-kd*(d-t*slope)-extinction*t)*extinction*step;
      }
      assert.ok(integrated>=0 && integrated<=1-T+1e-9);
      assert.ok(Math.abs(integrated-marched)<2e-6);
    }
  }
});

test('Asymmetric breakers conserve mean height and follow their analytic slope', async () => {
  const tx=await loadStages();
  const id='water/waterWgsl.js';
  const code=tx(readFileSync(new URL('../src/'+id,import.meta.url),'utf8'),id);
  assert.ok(code.includes('fn faceRise(') && code.includes('fn shortPhase('));
  const offset=Number(code.match(/\.34 \* c0_6 - ([.\d]+)/)[1]);
  // Extract the height and negative phase derivative independently. A
  // change to one shader coefficient must not silently change the other.
  const [,base,peak]=code.match(/return pitchK \* c \* s \* s \* s \* \(([\d.]+) \+ ([\d.]+) \* c\*c\*c\*c\*c\)/).map(Number);
  const [,riseBase,risePeak,fall]=code.match(/\.5 \* s\*s\) \* \(([\d.]+) \+ ([\d.]+) \* c\*c\*c\*c\*c\)\s*- ([\d.]+) \* c\*c\*c\*c\*c \* s\*s/).map(Number);
  const height=(t,k)=>{
    const c=(1+Math.cos(t))*.5;
    return 1.8*c*c+.34*c**6-offset+k*c*Math.sin(t)**3*(base+peak*c**5);
  };
  for (const k of [0,.1,.27]) {
    let mean=0;
    for(let n=0;n<1024;n++) {
      const t=2*Math.PI*n/1024, c=(1+Math.cos(t))*.5, s=Math.sin(t);
      const slope=(1.8*c+1.02*c**5)*s-k*s*s*((3*c*(2*c-1)-.5*s*s)*(riseBase+risePeak*c**5)-fall*c**5*s*s);
      const finite=(height(t-1e-5,k)-height(t+1e-5,k))/2e-5;
      assert.ok(Math.abs(slope-finite)<1e-7);
      mean+=height(t,k)/1024;
    }
    assert.ok(Math.abs(mean)<1e-7);
  }
});

test('Post run-up follows both sides of the curved pier and foam splits around each pile', async () => {
  const tx=await loadStages();
  const shader=id=>tx(readFileSync(new URL('../src/'+id,import.meta.url),'utf8'),id);
  const field=shader('water/waterWgsl.js');
  const ocean=shader('water/OceanSurface.js');
  const memory=shader('water/CoastalMemory.js');
  const radius=Number(field.match(/let gap = max\(0\., radius - ([.\d]+)\);/)[1]);
  const reach=Number(field.match(/if \(radius < ([.\d]+)\)/)[1]);
  const side=Number(field.match(/return v - side \* select\(-([.\d]+)/)[1]);
  const area=Number(ocean.match(/stream \+= bend \* \(([.\d]+) \/ r2\)/)[1]);
  assert.match(field,/let p = xz \+ response\.disp\.xz;/);
  assert.match(memory,/let bend = flow - 2\. \* normal \* dot\(normal, flow\);/);
  assert.match(memory,/if \(dot\(d, d\) < radius \* radius\)/);
  for(const post of covePiles) {
    assert.equal(post.r,radius);
    for(let i=0;i<64;i++) {
      const a=i*Math.PI/32,nx=Math.cos(a),nz=Math.sin(a);
      // Compare the GPU tangent projection with the scene's real post centres
      // at the cut, on the pressure skirt and at the last influenced cell.
      for(const distance of [radius,(radius+reach)/2,reach]) {
        const x=post.x+distance*nx,z=post.z+distance*nz;
        const u=(z-124)/39,g=(2+12*u)/39,dx=x-(12+(2+6*u)*u);
        const t=Math.min(10,Math.max(0,Math.round(10*(u+dx*g/(39*(1+g*g))))))/10;
        const frame=pierFrame(t);
        const sign=(x-frame.x)*frame.nx+(z-frame.z)*frame.nz>0?1:-1;
        assert.ok(Math.hypot(frame.x+sign*side*frame.nx-post.x,frame.z+sign*side*frame.nz-post.z)<1e-5);
      }
      // A unit incident velocity (.6,-.8) loses its entire normal component
      // at the timber and doubles its tangent component on the shoulders.
      const radial=.6*nx-.8*nz,f=area/(post.r*post.r);
      const vx=.6+f*(.6-2*nx*radial),vz=-.8+f*(-.8-2*nz*radial);
      assert.ok(Math.abs(vx*nx+vz*nz)<1e-6);
      assert.ok(Math.abs(vz*nx-vx*nz-2*(-.8*nx-.6*nz))<1e-6);
    }
  }
});

test('Embedded material bytes match the native material compiler', async () => {
  const plugin = await photoWebPlugin();
  const blocks = plugin.transformIndexHtml.handler();
  const block = blocks.find(t => t.attrs.id === 'water-materials');
  const decoded = await decodePlates(Buffer.from(block.children, 'base64'));
  const expected = compileMaterials();
  assert.equal(Buffer.compare(decoded, expected), 0);
  assert.equal(expected.toString('ascii',0,8),'UWPHOTO1');
  assert.throws(() => uploadPhoto(null,null,decoded.subarray(0,-1)), /Mismatched/);
  decoded[0]=0;
  assert.throws(() => uploadPhoto(null,null,decoded), /Mismatched/);
});

test('Web decoder rejects incomplete material data before upload', async () => {
  await assert.rejects(decodePlates(gzipSync(new Uint8Array(32))), /Incomplete/);
});
