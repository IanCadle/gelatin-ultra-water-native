// node native/photo/angles.mjs [output-directory] [dx12|vulkan] [--check] [--jet-only]
// Optionally add --bundle=path/to/previous.cjs and --materials=path/to/previous.bin.
// Capture a deterministic set of off-tour viewpoints from the existing
// Photo bundle. Changes only the inspection poses and review schedule.
import assert from 'node:assert/strict';
import {readFileSync, writeFileSync, unlinkSync} from 'node:fs';
import {resolve, join, dirname} from 'node:path';
import {spawnSync} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {Script} from 'node:vm';

const beach='Beach walk', pier='Pier dive';
// Coordinates in metres. Trunk targets are the bent centreline of settled
// palms at (-16.7,125.2) and (-31.795,122.148).
// Keep poses identical across revisions, even if individual leaves move.
const fixed=[
  ['Bark front',beach,[-16.08,3.06,126.65],[-16.631,2.806,126.053],30],
  ['Bark reverse',beach,[-17.31,3.46,125.53],[-16.631,2.806,126.053],30],
  ['Palm collar',beach,[-16.88,2.73,126.54],[-16.68,1.88,125.45],30],
  ['Trunk side',beach,[-31.57,3.44,122.93],[-32.404,3.356,122.598],30],
  ['Crown tips',beach,[-30.55,8.19,126.27],[-33.25,8.35,123.23],30],
  ['Shrub canopy',beach,[-30.37,2.62,124.94],[-31.108,1.92,124.226],30],
  ['Leaf underside',beach,[-15.04,2.5,125.63],[-15.47,2.13,124.78],30],
  ['Grass roots',beach,[-10.1,1.84,127.90],[-10.431,1.34,127.05],30],
  ['Wet grains',beach,[-32.11,1.15,131.59],[-32.42,.35,131.15],95],
  ['Pier waterline',pier,[22.86,1.17,164.26],[21.21,.53,162.56],78],
  ['Under deck',pier,[18.72,1.05,159.13],[15.81,.86,151.5],132],
  ['Pile immersion',pier,[19.1,-1.72,165.5],[18.84,-1.09,163.46],171],
  ['Crossing swell',pier,[-10.89,1.53,147.83],[-1.9,.75,154.71],68],
  ['Shore break',beach,[-20.41,.99,135.94],[-11.82,.39,141.02],115],
];
// Time-matched rider cameras in the horizontal yaw frame. Local xyz =
// distance to the right of the keel, above the waterline, ahead of saddle.
// Keep the whole wake in view behind the ski without looking into the jet.
const rigs=[
  ['Bow approach','Jet ski chase',[1.56,.92,3.14],[.02,.43,.55],72],
  ['Chine contact','Jet ski chase',[-2.85,.73,.18],[0,.08,-.28],195],
  ['Wake astern','Surf run',[1.73,2.29,-7.7],[0,.06,-1.76],95],
];
const args=process.argv.slice(2), check=args.includes('--check');
const views=args.includes('--jet-only')?rigs:[...fixed,...rigs];
const [out='native/dist/PhotoReview/Angles', backend='dx12']=args.filter(a=>!a.startsWith('--'));
assert.ok(['dx12','vulkan'].includes(backend));
const local=resolve('.vite/native-build');
const arg=k=>args.find(a=>a.startsWith('--'+k+'='))?.slice(k.length+3);
const bundle=resolve(arg('bundle')??join(local,'photo.cjs'));
const materials=resolve(arg('materials')??join(dirname(bundle),'materials.bin'));
let js=readFileSync(bundle,'utf8');
const edit=(a,b)=>{assert.equal(js.split(a).length,2,'Review adapter requires '+a);js=js.replace(a,()=>b)};
if(materials!==join(local,'materials.bin')){
  edit("require('node:path').join(__dirname,'materials.bin')",JSON.stringify(materials));
}
const names=views.map(([name])=>name);
assert.equal(new Set(names).size,names.length);
const anchor='if (!args.has("capture") || args.has("realismDetail")) {';
edit(anchor,`const inspectionRigs = Object.create(null);
for (const [name,parent,eye,target] of ${JSON.stringify(views)}) {
  inspection[name] = parent;
  if(parent==="Jet ski chase" || parent==="Surf run") {
    inspectionRigs[name] = [eye,target];
    views[name] = () => { views[parent](); positionInspectionCamera(inspectionRigs[name]); };
  } else views[name] = () => { views[parent](); setCameraPose(eye,target); };
}
function positionInspectionCamera(rig) {
  const [x,y,z]=pilot.body.pos;
  const s=Math.sin(pilot.yaw),c=Math.cos(pilot.yaw);
  const world=([lx,ly,lz])=>[x+c*lx+s*lz,y+ly,z-s*lx+c*lz];
  setCameraPose(world(rig[0]),world(rig[1]));
}
${anchor}`);
edit('function clampCamera() {',`function clampCamera() {
  if (inspectionRigs[ui.view]) positionInspectionCamera(inspectionRigs[ui.view]);`);
edit('for (const view of Object.keys(app.views)) {',`for (const view of ${JSON.stringify(names)}) {`);
const targets=Object.fromEntries(views.map(([n,,,,frame])=>[n,[frame]]));
edit('for (const frame of targets[view] ?? [60]) {',`for (const frame of (${JSON.stringify(targets)})[view]) {`);
new Script(js);
if(check){
  console.log('Verified capture hooks for',names.length,'viewpoints. No rendering requested.');
}else{
  const file=join(local,'angles-'+randomUUID()+'.cjs');
  writeFileSync(file,js,{flag:'wx'});
  try {
    const run=spawnSync(join(local,'node.exe'),[file,'--review','--backend',backend,'--out',resolve(out)],
      {stdio:'inherit',windowsHide:true});
    if(run.error) throw run.error;
    assert.equal(run.status,0,'Angle capture failed');
    const {shots}=JSON.parse(readFileSync(join(out,'captures.json'),'utf8'));
    assert.deepEqual(shots.map(s=>s.view),names);
    for(const [i,shot] of shots.entries()){
      assert.equal(shot.width,1920);assert.equal(shot.height,1080);
      assert.equal(shot.missed+shot.mapFailures,0,shot.file);
      if(rigs.includes(views[i]))continue;
      const eye=views[i][2];
      const shift=Math.hypot(...shot.eye.map((x,j)=>x-eye[j]));
      if(shift>.001) console.log(shot.file,'camera clamped by',shift.toFixed(3),'m');
    }
  }finally{unlinkSync(file)}
}
