// Compare two --depth surveys without attributing a moving shoreline or
// newly exposed sand to a bubble. Measure grain relief normal to the beach.
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';

const [before,after]=process.argv.slice(2);
assert.ok(before&&after,'Expected earlier and current probe directories');
const meta=dir=>JSON.parse(readFileSync(join(dir,'Macro/captures.json'),'utf8'));
const old=meta(before),current=meta(after);
assert.notEqual(old.htmlSha256,current.htmlSha256);
function plane(dir,file,kind){
  const data=readFileSync(join(dir,'Macro',file+'.'+kind));
  assert.equal(data.byteLength,1920*1080*4);
  return new Float32Array(data.buffer,data.byteOffset,1920*1080);
}
// Infinite-looking far plane, finite perspective projection in the demo.
const near=.12,far=80000;
const mm=d=>1000*near*far/(near+d*(far-near));
const focal=540/Math.tan(25*Math.PI/180),bias=near/(far-near);
const measurements=[];
for(const [view,frame,water] of [
  ['Grain ridge',60,false],['Grain reverse',60,false],['Bubble front',95,true],
]){
  const a=old.shots.find(s=>s.view===view&&s.frame===frame);
  const b=current.shots.find(s=>s.view===view&&s.frame===frame);
  assert.ok(a&&b);
  for(const k of ['width','height','quality','eye','forward','elapsed'])assert.deepEqual(a[k],b[k]);
  const aBed=plane(before,a.file,'opaque'),bBed=plane(after,b.file,'opaque');
  const aTop=plane(before,a.file,'surface'),bTop=plane(after,b.file,'surface');
  if(!water){
    // A fixed 4x MSAA sample and a fragment-depth write can have a small
    // constant offset on a slope. Compare the spread in a common dry patch.
    // Reversed Z is affine across each triangle, so the screen-space
    // derivatives of the original plane yield its camera-space normal.
    const shifts=[];
    for(let y=550;y<930;y++)for(let x=550;x<1330;x++){
      const i=y*1920+x,d=aBed[i],e=bBed[i];
      if(d<=0||e<=0||aTop[i]!==d||bTop[i]!==e)continue;
      const dx=(aBed[i+2]-aBed[i-2])*.25,dy=(aBed[i+3840]-aBed[i-3840])*.25;
      const scale=Math.hypot(focal*dx,focal*dy,d+bias-(x-959.5)*dx-(y-539.5)*dy);
      shifts.push(1000*near*(1+bias)*(e-d)/(scale*(e+bias)));
    }
    shifts.sort((a,b)=>a-b);
    const q=p=>shifts[Math.floor(shifts.length*p)];
    const reliefMm=q(.95)-q(.10);
    assert.ok(shifts.length>250000&&reliefMm>.08&&reliefMm<1.5,'Unexpected grain relief on '+view);
    measurements.push({view,frame,samples:shifts.length,reliefMm});
    console.log(view,shifts.length,'dry pixels, p95 minus p10 relief',reliefMm.toFixed(3),'mm');
    continue;
  }
  const diff=new Float32Array(aBed.length);
  let samples=0,closer=0,farther=0;
  for(let i=0;i<diff.length;i++){
    if(aBed[i]<=0||bBed[i]<=0||aTop[i]<=0||bTop[i]<=0)continue;
    // Only count the same material in both frames. Keep at least 2 mm
    // of liquid above the bed for the clear-water comparison.
    if(mm(aBed[i])-mm(aTop[i])<2||mm(bBed[i])-mm(bTop[i])<2)continue;
    const delta=mm(aTop[i])-mm(bTop[i]);
    samples++;
    if(delta>.001)diff[closer++]=delta;
    if(delta<-.001)farther++;
  }
  const advances=diff.subarray(0,closer).sort();
  const median=advances[Math.floor(closer*.5)],p90=advances[Math.floor(closer*.9)];
  assert.ok(closer>10000&&Number.isFinite(median)&&median>.01&&p90<6,'Insufficient physical relief on '+view);
  const result={view,frame,samples,closer,farther,medianMm:median,p90Mm:p90};
  measurements.push(result);
  console.log(view,closer,'of',samples,'advanced, median',median.toFixed(3),'mm, p90',p90.toFixed(3),'mm, farther',farther);
}
writeFileSync(join(after,'depth.json'),JSON.stringify({previous:old.htmlSha256,htmlSha256:current.htmlSha256,
  description:'Sand relief is p95 minus p10 of the shift normal to a dry reference patch. Foam percentiles measure camera Z changes over one micrometre towards the camera on wet pixels.',measurements},null,2));
