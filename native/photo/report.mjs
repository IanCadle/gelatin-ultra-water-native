// Compare equivalent trials. Never average per-scene FPS arithmetically.
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import {inflateSync} from 'node:zlib';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const archive=process.argv[2]??'native/dist/Benchmarks/20261218-135244-496';
const output=process.argv[3]??'native/dist/PhotoReview';
const load=(dir,file)=>JSON.parse(readFileSync(join(dir,file),'utf8').replace(/^\uFEFF/,''));
const hash=file=>createHash('sha256').update(readFileSync(file)).digest('hex');
const web=load(archive,'browser-full.json');
const base=load(archive,'dx12-full.json');
const prev=load('native/dist/RealismReview','dx12-full.json');
const previousFolder='native/dist/Review-1621';
const last=existsSync(join(previousFolder,'dx12-full.json'))?load(previousFolder,'dx12-full.json'):null;
const photo=load(output,'dx12-full.json');
const full=[['Earlier Chrome',web],['Original DX12',base],['Realism DX12',prev]];
if(existsSync(join(output,'FirstPass','dx12-full.json')))full.push(['First Photo DX12',load(join(output,'FirstPass'),'dx12-full.json')]);
if(last) full.push(['Previous Photo DX12',last]);
full.push(['Current Photo DX12',photo]);
if(existsSync(join(output,'vulkan-full.json'))) full.push(['Photo Vulkan',load(output,'vulkan-full.json')]);
const views=web.config.views;
assert.equal(views.length,15);
assert.equal(hash(join(archive,'Ultra-Water.html')),web.digest);
const preview=hash('preview/Ultra-Water.html');
const tested=join(output,'Tested.cjs');
const player='native/dist/UltraWaterPhoto/player.cjs';
function validate(r,config){
  for(const k of ['runs','frames','views','warmup','continuous','displayFrames'])assert.deepEqual(r.config[k],config[k]);
  assert.equal(r.native1080pSettings,true);
  assert.equal(r.results.length,15*config.runs);
  assert.equal(r.summary.length,15);
  for(const v of views)assert.equal(r.results.filter(t=>t.view===v).length,config.runs);
  for(const t of r.results){
    assert.deepEqual([t.width,t.height,t.msaa,t.resolution,t.reflections,t.reflectionScale,t.frames,t.simulationStepSeconds],
      [1920,1080,4,1,true,.5,config.frames,1/120]);
  }
}
for(const [,r] of full)validate(r,{views,runs:3,frames:2000,warmup:300,continuous:false,displayFrames:0});
const sum=(a,f)=>a.reduce((n,t)=>n+f(t),0);
const max=(a,f)=>Math.max(...a.map(f));
const fps=(r,v)=>{
  const a=r.results.filter(x=>!v||x.view===v);
  return sum(a,t=>t.frames)/sum(a,t=>t.frames/t.fps);
};
const pct=(a,b)=>(a>b?'+':'')+((a/b-1)*100).toFixed(1)+'%';
const f=(n,d=1)=>n.toFixed(d);
const lines=['# Ultra Water Photo performance','','RTX 3060 · Windows x64 · 18 December 2026 · 1920 × 1080 · full render scale · 4× MSAA · half-resolution planar reflections',''];
function row(...items){ lines.push('| '+items.join(' | ')+' |'); }
// The local player writes one RGBA8 IDAT with unfiltered scanlines.
function pixels(path,expected){
  assert.equal(hash(path),expected);
  const png=readFileSync(path);
  assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20),png[24],png[25],png[28]],[1920,1080,8,6,0]);
  assert.equal(png.toString('ascii',37,41),'IDAT');
  const data=inflateSync(png.subarray(41,41+png.readUInt32BE(33)));
  assert.equal(data.length,7681*1080);
  for(let y=0;y<1080;y++)assert.equal(data[y*7681],0);
  return data;
}
const wins=(r,w)=>views.filter(v=>fps(r,v)>fps(w,v)).length;
lines.push('The Photo player averaged **'+f(fps(photo))+' FPS** on DirectX 12. It ran faster than the shipped web version in **'+wins(photo,web)+' of 15 scenes**. The overall change was '+pct(fps(photo),fps(web))+' against web and '+pct(fps(photo),fps(prev))+' against the previous Realism player.','',
  'All web timings below are from the earlier Chrome release. The local Photo web preview has a different build and has no measured browser FPS in this report.','',
  '## Sustained throughput','');
row('Build','FPS','vs web','Lowest trial FPS','Worst GPU p99 (ms)','Checks passed','Peak tracked MiB');
row('---','---:','---:','---','---','---:','---:');
for(const [label,r] of full){
  const low=r.results.reduce((a,b)=>a.fps<b.fps?a:b);
  const slow=r.results.reduce((a,b)=>a.gpuMs.p99>b.gpuMs.p99?a:b);
  row(label,f(fps(r)),r===web?'—':pct(fps(r),fps(web)),f(low.fps)+' · '+low.view,f(slow.gpuMs.p99,3)+' · '+slow.view,r.summary.filter(s=>s.floor200==='pass').length+'/15',f(r.vram.peakBytes/1048576,2));
}
lines.push('','Each build rendered 90,000 measured frames. Each camera path was reset three times, with 300 warm-up frames and 2,000 timed frames per trial. FPS divides total frames by total measured time. Each scene check requires at least 200 FPS, GPU p99 at or below 5 ms and valid samples across its trials. The memory figures cover resources tracked by the renderer.','',
  '## Scene timings','');
row('Scene','Web FPS','Realism FPS','Photo FPS','Photo vs web','Photo GPU p99 (ms)','GPU frames > 5 ms','Check');
row('---','---:','---:','---:','---:','---:','---:','---');
for(const v of views){
  const s=photo.summary.find(s=>s.view===v);
  row(v,...[web,prev,photo].map(r=>f(fps(r,v))),pct(fps(photo,v),fps(web,v)),f(s.worstGpuP99Ms,3),s.gpuOver5Ms,s.floor200);
}
if (last) {
  lines.push('','## Changes since the previous local preview','',
    'The current build changed throughput by '+pct(fps(photo),fps(last))+' across all 15 routes. Both players ran the same uncapped DirectX 12 test on this machine.','');
  row('Scene','Previous FPS','Current FPS','Change','Previous GPU p99 (ms)','Current GPU p99 (ms)','Worst GPU frame (ms)');
  row('---','---:','---:','---:','---:','---:','---:');
  for(const v of views){
    row(v,f(fps(last,v)),f(fps(photo,v)),pct(fps(photo,v),fps(last,v)),
      ...[last,photo].map(r=>f(r.summary.find(s=>s.view===v).worstGpuP99Ms,3)),
      f(max(photo.results.filter(t=>t.view===v),t=>t.gpuMs.max),3));
  }
}
const misses = photo.summary.filter(s=>s.gpuOver5Ms>0);
if (misses.length && photo.results.every(t=>t.gpuWindows?.length)) {
  lines.push('','## Where frames run long','',
    'For each scene with a GPU sample over 5 ms, the table shows the 60-frame window with the most such samples across the three trials. Frame numbers start at zero after warm-up. Pass times are window means and exclude some GPU work.','');
  row('Scene','Trial','Timed frames','Over 5 ms','Median GPU ms','Opaque ms','Transparent ms','Custom ms');
  row('---','---:','---:','---:','---:','---:','---:','---:');
  for(const {view} of misses) {
    const windows=photo.results.filter(t=>t.view===view).flatMap((t,i)=>t.gpuWindows.map(w=>({...w,trial:i+1})));
    const worst=windows.sort((a,b)=>b.over5Ms-a.over5Ms||b.gpuMaxMs-a.gpuMaxMs)[0];
    const {firstFrame,frames,over5Ms,meanPassMs,trial,gpuP50Ms}=worst;
    row(view,trial,firstFrame+'–'+(firstFrame+frames-1),over5Ms,f(gpuP50Ms,3),
      ...['opaque','transparent','custom'].map(k=>f(meanPassMs[k],3)));
  }
}
lines.push('','## Timing outliers','');
row('Build','GPU > 5 ms','Max GPU (ms)','Completion gaps > 5 ms','Max gap (ms)','Missing or dropped timings','Readback faults');
row('---','---:','---:','---:','---:','---:','---:');
for(const [label,{results:a}] of full){
  row(label,sum(a,t=>t.gpuOver5Ms),f(max(a,t=>t.gpuMs.max),3),sum(a,t=>t.completionGapsOver5Ms),f(max(a,t=>t.completionIntervalMs.max),3),
    sum(a,t=>t.gpuDroppedSamples+t.missingGpuFrames),sum(a,t=>t.readback.missed+t.readback.mapFailures));
}
lines.push('','The earlier Chrome run used a browser canvas and recorded '+web.browserRun.visibilityChanges+' visibility change. Native tests ran offscreen. Completion intervals include scheduling effects. The benchmark cannot certify uninterrupted on-screen playback.','',
 'Photo uses procedural geometry, a generated texture pack and an offline hardware visibility bake. It changes repeat filtering from 16× to 4×, uses 512² auxiliary procedural maps and packs the pending tour sky. There is no dynamic resolution, frame generation or temporal upscaling in the measurements.');
if(existsSync(join(output,'vulkan-quick.json'))){
  const vk=load(output,'vulkan-quick.json'),w=load(archive,'browser.json');
  for(const r of [vk,w])validate(r,{views,runs:1,frames:180,warmup:30,continuous:false,displayFrames:0});
  lines.push('','## Separate Vulkan spot check','',
    'One trial of 180 measured frames after 30 warm-up frames per view gave '+f(fps(vk))+' FPS on Vulkan and '+f(fps(w))+' FPS in Chrome. This shorter test covers different portions of the camera paths.');
}
lines.push('','## Reproducibility','',
 'Both local builds bundle @gelatin/engine '+JSON.parse(readFileSync('node_modules/@gelatin/engine/package.json','utf8')).version+' from npm. The embedded engineSha repeats the parent project commit because the installed package has no separate Git checkout. Use the package version and file digests below to identify these builds. The sibling Gelatin projects supply the offline visibility bake and colour comparison tools.','',
 'Earlier Chrome HTML SHA-256 `'+web.digest+'`','',
 'Local Photo preview SHA-256 `'+preview+'`','',
 'Measured Photo player.cjs SHA-256 `'+hash(existsSync(tested)?tested:player)+'`','',
 'Current Photo player.cjs SHA-256 `'+hash(player)+'`','',
 'Photo materials.bin SHA-256 `'+hash('native/dist/UltraWaterPhoto/materials.bin')+'`','');
if(existsSync(tested))assert.equal(hash(tested),hash(player),'The report must match the measured player');
if(existsSync(join(output,'Web','Parity.json'))){
  const p=load(join(output,'Web'),'Parity.json');
  assert.equal(p.player,hash(player));
  assert.equal(p.html,preview);
  assert.equal(p.results.length,25);
  const exact=p.results.filter(r=>r.identical&&r.sameCamera).length;
  const diffs=[];
  for(const r of p.results){
    assert.ok(r.sameCamera && /^[a-z0-9-]+\.png$/.test(r.file));
    const a=join(output,'DirectX',r.file),b=join(output,'Web','Dawn',r.file);
    if(r.identical){assert.equal(hash(a),r.native);assert.equal(hash(b),r.native);continue;}
    const u=pixels(a,r.native),v=pixels(b,r.web);
    let changed=0,peak=0,channels=0;
    for(let y=0;y<1080;y++) for(let i=y*7681+1;i<(y+1)*7681;i+=4){
      if(u[i+3]!==v[i+3])throw Error('Alpha mismatch at '+r.file);
      const dr=Math.abs(u[i]-v[i]),dg=Math.abs(u[i+1]-v[i+1]),db=Math.abs(u[i+2]-v[i+2]);
      if(dr||dg||db){changed++;peak=Math.max(peak,dr,dg,db);channels+=(dr>0)+(dg>0)+(db>0);}
    }
    diffs.push({file:r.file,changed,peak,channels});
  }
  lines.push('## Cross-platform rendering check','',
    'The web module extracted from the standalone HTML and the native player produced byte-identical PNGs at matching camera poses in **'+exact+' of 25 captures** on the same Dawn / '+p.backend.toUpperCase()+' backend. Both used the RTX 3060 at 1920 × 1080. The HTML module ran with a simulated DOM, a synchronous shoreline bake and real GPU readback. Browser presentation, controls and performance remain unverified.','',
    'Across all 51,840,000 pixels, '+sum(diffs,t=>t.changed)+' differed. The maximum absolute channel difference was '+Math.max(0,...diffs.map(t=>t.peak))+' on a 0–255 scale. The strict check flags any byte difference.','');
  if(diffs.length){
    row('Frame','Changed pixels','Changed channels','Peak difference');
    row('---','---:','---:','---:');
    for(const r of diffs)row(r.file,r.changed,r.channels,r.peak);
  }
  lines.push('',
    'The mobile preset ran on the desktop GPU. It checks the memory budget, without measuring a phone or tablet.','',
    ...p.mobile.split(/\r?\n/).map(line=>'- '+line),'');
}
writeFileSync(join(output,'Performance.md'),lines.join('\n'));
console.log(lines.slice(0,14).join('\n'));
