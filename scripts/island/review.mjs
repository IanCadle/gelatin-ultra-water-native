// Build a local, no-server inspection page from same-build WebGPU captures.
import {readFileSync,writeFileSync,existsSync} from 'node:fs';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {releaseScenes} from '../../src/scene/showcaseTour.js';

const folder=process.argv[2]??'preview/WaterReview';
const read=name=>JSON.parse(readFileSync(join(folder,name),'utf8'));
const optional=name=>existsSync(join(folder,name))?read(name):null;
const digest=createHash('sha256').update(readFileSync('preview/Ultra-Water.html')).digest('hex');
const capture=read('captures.json'),movie=read('Water.json'),bench=read('browser-live.json');
const macroBench=optional('browser-macro.json'),caveBench=optional('browser-cave.json');
const reports=[bench,macroBench,caveBench].filter(Boolean);
assert.ok(existsSync(join(folder,'Water.mp4')));
const details=read('Details/captures.json'),macro=read('Macro/captures.json'),mobile=read('mobile.json');
const cave=optional('Cave/captures.json');
const captures=[capture,details,macro,cave].filter(Boolean);
for(const set of captures)assert.equal(set.host,'Browser WebGPU');
for(const c of [...captures,movie,mobile])assert.equal(c.htmlSha256,digest);
assert.equal(bench.digest,digest);
assert.ok(details.inspect);
assert.ok(!movie.shots.some(s=>s.missed||s.mapFailures));
assert.equal(releaseScenes.length,15);
assert.deepEqual(new Set(capture.shots.map(s=>s.view)),new Set(releaseScenes));
assert.deepEqual(new Set(movie.shots.map(s=>s.view)),new Set([...releaseScenes,'Sea cave']));
for(const {shots} of [...captures,movie]){
  for(const {quality,width,height} of shots){
    assert.deepEqual([width,height],[1920,1080]);
    assert.deepEqual(quality,{resolution:1,msaa:4,reflections:true,reflectionScale:.5,autoResolution:false});
  }
}
const sets=['Macro/','Details/',''];
function frames(prefix){
  const series=sets.map(sub=>read(prefix+sub+'captures.json'));
  assert.ok(series.every(c=>c.htmlSha256===series[0].htmlSha256));
  return series.flatMap((c,i)=>c.shots.map(s=>({...s,file:sets[i]+s.file})));
}
assert.notEqual(read('Before/captures.json').htmlSha256,digest);
const original=new Map(frames('Before/').map(s=>[s.file,s]));
const photos=frames('').map(s=>{
  assert.equal(s.width,1920);assert.equal(s.height,1080);
  assert.ok(!s.mapFailures&&!s.missed&&existsSync(join(folder,s.file)));
  const old=original.get(s.file);
  // The rider camera bobs with the hull. Allow a vertical difference only
  // for those routes, and disclose it in the comparison.
  const bob=old?Math.abs(s.eye[1]-old.eye[1]):0;
  const follows=['Surf run','Jet ski chase'].includes(s.view)&&bob>=.015;
  const match=old&&old.view===s.view&&old.frame===s.frame&&old.elapsed===s.elapsed&&existsSync(join(folder,'Before',s.file))&&
    s.eye.every((x,i)=>Math.abs(x-old.eye[i])<(follows&&i===1 ? .6 : .015))&&
    s.forward.every((x,i)=>Math.abs(x-old.forward[i])<.001);
  return {name:s.view,src:s.file,t:s.elapsed.toFixed(2),before:!!match,bob:follows?Math.round(bob*100):0};
});
assert.ok(photos.every(s=>s.before),'Unmatched camera or time in the previous build');
// The headland can have its own checkpoint, including the version of
// the entrance reviewed during the water pass. Compare exact poses only.
const cavePhotos=[];
if(cave){
  const prior=optional('Before/Cave/captures.json');
  if(prior){
    assert.equal(prior.host,'Browser WebGPU');
    assert.notEqual(prior.htmlSha256,digest);
  }
  assert.deepEqual(cave.shots.slice(0,2).map(s=>[s.view,s.frame]),[['Sea cave',60],['Sea cave',145]]);
  assert.deepEqual(new Set(cave.shots.map(s=>s.view)),new Set(['Sea cave','Cave mouth','Cave pool','Cave vault']));
  for(const s of cave.shots){
    assert.match(s.file,/^[\w-]+\.png$/i);
    assert.ok(!s.missed&&!s.mapFailures&&existsSync(join(folder,'Cave',s.file)));
    // The pool and vault were reframed for the new skylight. Only the
    // seaward camera retains the original lens and pose.
    const old=s.view==='Cave mouth'&&prior?.shots.find(o=>o.file===s.file);
    if(old){
      for(const prop of ['eye','forward','elapsed','frame','width','height','quality','view'])assert.deepEqual(old[prop],s[prop]);
      assert.ok(!old.mapFailures&&!old.missed&&existsSync(join(folder,'Before/Cave',s.file)));
    }
    cavePhotos.push({name:s.view,src:'Cave/'+s.file,t:s.elapsed.toFixed(2),before:!!old,
      prior:old?prior.htmlSha256.slice(0,12):null});
  }
}
const chapters=[];
for(const shot of movie.shots)if(chapters.at(-1)?.name!==shot.view)chapters.push({name:shot.view,t:shot.index/30});
const priorGpu=new Map();
const previous=read('Before/captures.json').htmlSha256;
for(const group of ['live','macro','cave']){
  const prior=optional('Before/browser-'+group+'.json');
  if(!prior)continue;
  verify(prior,previous);
  for(const t of prior.results)priorGpu.set(t.view,t.gpuMs.mean);
}
const playback=optional('browser-playback.json');
const normalByView=new Map(playback?.results.map(t=>[t.view,t.fps]));
function table(report){return report.summary.map(r=>{
  const results=report.results.filter(t=>t.view===r.view);
  const mean=results.reduce((sum,t)=>sum+t.gpuMs.mean,0)/results.length;
  const before=priorGpu.size?'<td>'+ (priorGpu.get(r.view)?.toFixed(2)??'–') +'</td>':'';
  const fps=normalByView.get(r.view)??r.minFps;
  return '<tr><td>'+r.view+'</td><td>'+fps.toFixed(1)+'</td>'+before+'<td>'+mean.toFixed(2)+'</td><td>'+r.worstGpuP99Ms.toFixed(2)+'</td><td class="'+(r.gpuOver5Ms?'over':'met')+'">'+r.gpuOver5Ms.toLocaleString('en-GB')+'</td></tr>';
}).join('');}
const rows=reports.map(table).join('');
const n=bench.config.frames*bench.config.runs;
function verify(report,expectedDigest){
  assert.equal(report.digest,expectedDigest);
  assert.ok(report.native1080pSettings&&report.browserRun.timestamps);
  assert.equal(report.browserRun.initialVisibility,'visible');
  assert.equal(report.browserRun.visibilityChanges,0);
  assert.deepEqual(report.browserRun.errors,[]);
  for(const key of ['frames','warmup','runs','displayFrames'])assert.equal(report.config[key],bench.config[key]);
  assert.deepEqual(report.results.map(t=>t.view),report.config.views);
  assert.ok(report.results.every(t=>t.gpuMs.count===report.config.frames&&!t.missingGpuFrames&&!t.readback.missed&&!t.readback.mapFailures));
  for(const t of report.results){
    assert.equal(t.displayIntervalMs.count,report.config.displayFrames);
    assert.equal(t.arrivalMs.count,report.config.displayFrames);
    for(const count of [t.displayLateFrames,t.lateArrivals])assert.ok(Number.isSafeInteger(count)&&count>=0&&count<=report.config.displayFrames);
  }
}
for(const report of reports)verify(report,digest);
const links=[];
if(priorGpu.size)for(const group of ['live','macro','cave']){
  const file='Before/browser-'+group+'.json';
  if(existsSync(join(folder,file)))links.push('<a href="'+file+'">Previous '+group+'</a>');
}
let startup='',throughput='';
if(playback){
  assert.equal(playback.digest,digest);
  assert.ok(playback.native1080pSettings&&playback.browserRun.playback&&playback.browserRun.focused);
  assert.equal(playback.browserRun.blurs+playback.browserRun.visibilityChanges,0);
  assert.deepEqual(playback.browserRun.errors,[]);
  const profile=reports.flatMap(b=>b.results);
  assert.deepEqual(new Set(playback.results.map(t=>t.view)),new Set(profile.map(t=>t.view)));
  const count=(ts,key)=>ts.reduce((n,t)=>n+t[key],0);
  // ms is the mean time per frame on a route. Combining elapsed
  // time keeps a short sky view from skewing the overall rate.
  function rate(rows){
    const elapsed=rows.reduce((sum,t)=>sum+t.frames*t.ms,0);
    assert.ok(rows.every(t=>t.ms>0&&Math.abs(t.fps-1000/t.ms)<.01));
    return (1000*count(rows,'frames')/elapsed).toFixed(1);
  }
  assert.equal(normalByView.size,playback.results.length);
  throughput='<p><strong>'+rate(playback.results)+' FPS uncapped</strong> across '+
    count(playback.results,'frames').toLocaleString('en-GB')+' frames in '+normalByView.size+
    ' views with profiling off. The separate GPU timing run averaged '+rate(profile)+
    ' FPS. The table pairs unprofiled throughput with those GPU timings.</p>';
  const total=playback.results.reduce((sum,t)=>{
    assert.equal(t.profile,false);
    assert.equal(t.arrivalMs.count,bench.config.displayFrames);
    assert.equal(t.frames,n);
    assert.equal(t.readback.missed+t.readback.mapFailures+t.displayReadback.missed+t.displayReadback.mapFailures,0);
    return sum+t.arrivalMs.count;
  },0);
  const worst=playback.results.reduce((a,b)=>a.arrivalMs.max>b.arrivalMs.max?a:b);
  const longestProfile=profile.reduce((a,b)=>a.arrivalMs.max>b.arrivalMs.max?a:b);
  const stall=profile.reduce((a,b)=>a.submitIntervalMs.max>b.submitIntervalMs.max?a:b);
  const largest=playback.results.reduce((a,b)=>a.submitIntervalMs.max>b.submitIntervalMs.max?a:b);
  startup='<p><strong>Normal playback</strong> · The first frame finished in '+(playback.bootMs/1000).toFixed(1)+' seconds. One unprofiled run across '+playback.results.length+' views recorded '+
    count(playback.results,'displayLateFrames')+' late timestamp'+(count(playback.results,'displayLateFrames')===1?'':'s')+' and '+count(playback.results,'lateArrivals')+
    ' late callback'+(count(playback.results,'lateArrivals')===1?'':'s')+' out of '+total.toLocaleString('en-GB')+
    '. The longest gap was '+worst.arrivalMs.max.toFixed(1)+' ms in '+worst.view+'.</p>'+
    '<p>In the separate uncapped test, the longest gap between submissions was '+
    largest.submitIntervalMs.max.toFixed(1)+' ms in '+largest.view+'.</p>'+
    '<p><strong>With GPU profiling</strong> · The browser recorded '+count(profile,'displayLateFrames')+' late timestamps and '+
    count(profile,'lateArrivals')+' late callbacks. The longest callback gap was '+
    longestProfile.arrivalMs.max.toFixed(1)+' ms in '+longestProfile.view+'. The longest gap between uncapped submissions was '+
    stall.submitIntervalMs.max.toFixed(1)+' ms in '+stall.view+'.</p>';
  links.push('<a href="browser-playback.json">Playback data</a>');
  const recheck=optional('browser-recheck.json');
  if(recheck){
    assert.equal(recheck.digest,digest);
    assert.ok(recheck.native1080pSettings&&recheck.browserRun.playback&&recheck.browserRun.focused);
    assert.equal(recheck.browserRun.blurs+recheck.browserRun.visibilityChanges,0);
    assert.deepEqual(recheck.browserRun.errors,[]);
    const check=recheck.results;
    assert.ok(check.every(t=>!t.profile&&t.arrivalMs.count===bench.config.displayFrames&&
      t.frames===n&&t.readback.missed+t.readback.mapFailures+t.displayReadback.missed+t.displayReadback.mapFailures===0));
    startup+='<p><strong>Focused retest</strong> · '+check.map(t=>t.view).join(', ')+
      ' recorded '+count(check,'displayLateFrames')+' late timestamps and '+count(check,'lateArrivals')+
      ' late callbacks in '+check.reduce((n,t)=>n+t.arrivalMs.count,0).toLocaleString('en-GB')+' intervals with callback tracing enabled.</p>';
    links.push('<a href="browser-recheck.json">Focused retest</a>');
  }
}
// The ordinary animation loop is a separate test. Its timestamp,
// callback and queue submission deltas describe the same intervals.
let continuousSummary='';
const trials=[];
for(const file of ['browser-paced.json','browser-paced-reverse.json']){
  const data=optional(file);
  if(!data)continue;
  assert.equal(data.digest,digest);
  assert.ok(data.focused&&!data.changes&&!data.blurs);
  assert.deepEqual(data.errors,[]);
  const idle=data.segments.at(-1),active=data.segments.slice(0,-1);
  assert.equal(idle.view,'Idle');
  assert.equal(idle.rows.length,active.reduce((n,s)=>n+s.rows.length,0));
  assert.ok(active.every(s=>s.submissions===s.rows.length&&!s.missed&&!s.mapFailures));
  const label=active[0].view+' first';
  const rows=data.segments.map(s=>{
    const max=s.submission?.max??s.arrival.max;
    return '<tr><td>'+s.view+'</td><td>'+s.timestamp.late+'</td><td>'+s.arrival.late+
      '</td><td>'+(s.submission?.late??'–')+'</td><td>'+max.toFixed(1)+'</td></tr>';
  });
  trials.push('<tbody><tr><th colspan="5" scope="rowgroup">'+label+' · '+
    idle.rows.length.toLocaleString('en-GB')+' live intervals</th></tr>'+rows.join('')+'</tbody>');
  links.push('<a href="'+file+'">'+label+'</a>');
}
if(trials.length)continuousSummary='<article id="live-checks"><div><h2>Live animation</h2>'+
  '<p>The standard desktop animation loop runs through four views, including camera changes. Each run ends with an equal number of intervals in an empty frame.</p>'+
  '<p>Counts show late browser timestamps, callback arrivals and GPU submissions. One delay can affect all three. The last column shows the longest submission gap, or the longest callback gap during idle.</p></div>'+
  '<div class="scroll"><table><thead><tr><th>Route</th><th>Stamps</th><th>Arrivals</th><th>Submits</th><th>Max gap ms</th></tr></thead>'+
  trials.join('')+'</table></div></article>';
const switches=optional('browser-switches.json');
if(switches){
  assert.equal(switches.digest,digest);
  assert.deepEqual(switches.errors,[]);
  assert.equal(switches.changes,0);
  const {cuts}=switches;
  assert.ok(cuts.length>0&&cuts.every(c=>Number.isFinite(c.totalMs)&&c.totalMs>0));
  links.push('<a href="browser-switches.json">Camera switches</a>');
  const caveTime=cuts.find(c=>c.view==='Sea cave');
  const max=Math.max(...cuts.map(c=>c.totalMs));
  startup+='<p>With regular desktop startup enabled, the first cave switch took '+caveTime.totalMs.toFixed(1)+
    ' ms. The slowest of '+cuts.length+' switches took '+max.toFixed(1)+' ms, including the wait for GPU completion. Profiling skips that startup warm-up.</p>';
}
if(macroBench)links.push('<a href="browser-macro.json">Close-up data</a>');
if(caveBench)links.push('<a href="browser-cave.json">Cave performance</a>');
if(cave)links.push('<a href="Cave/captures.json">Cave cameras</a>');
if(existsSync(join(folder,'depth.json'))){
  const depth=read('depth.json');
  assert.equal(depth.htmlSha256,digest);
  assert.equal(depth.previous,read('Before/captures.json').htmlSha256);
  links.push('<a href="depth.json">Depth measurements</a>');
}
const pacing=(playback?.results??reports.flatMap(report=>report.results)).map(t=>{
  return '<tr><td>'+t.view+'</td><td>'+(1000/t.displayIntervalMs.mean).toFixed(1)+'</td><td>'+
    t.displayLateFrames+'</td><td>'+t.lateArrivals+'</td><td>'+t.arrivalMs.max.toFixed(1)+'</td></tr>';
}).join('');
function earlierPacing(){
  if(!existsSync(join(folder,'Earlier')))return '';
  const files={live:'Routes',macro:'Close-ups',trace:'Timing trace',repeat:'Repeat run'};
  const refs=[];
  let earlierDigest,callbacks=0,late=0,arrivals=0;
  for(const [key,label] of Object.entries(files)){
    const file='Earlier/browser-'+key+'.json';
    const report=read(file);
    earlierDigest??=report.digest;
    assert.match(earlierDigest,/^[0-9a-f]{64}$/);
    assert.notEqual(earlierDigest,digest);
    verify(report,earlierDigest);
    assert.equal(report.results.length,4);
    for(const t of report.results){
      callbacks+=t.arrivalMs.count;
      late+=t.displayLateFrames;
      arrivals+=t.lateArrivals;
    }
    refs.push('<a href="'+file+'">'+label+'</a>');
  }
  let previous='';
  if(existsSync(join(folder,'BeforeWarmup'))){
    const pre=read('BeforeWarmup/browser-switches.json');
    assert.notEqual(pre.digest,digest);
    let intervals=0,arrived=0,stamps=0;
    for(const key of ['live','macro','cave']){
      const report=read('BeforeWarmup/browser-'+key+'.json');
      verify(report,pre.digest);
      for(const t of report.results){
        intervals+=t.arrivalMs.count;arrived+=t.lateArrivals;stamps+=t.displayLateFrames;
      }
      refs.push('<a href="BeforeWarmup/browser-'+key+'.json">Prior '+key+'</a>');
    }
    previous='<p>Before adding desktop warm-up, the first cave switch took '+pre.cuts.find(t=>t.view==='Sea cave').totalMs.toFixed(1)+
      ' ms. Across '+intervals.toLocaleString('en-GB')+' timed intervals, this build recorded '+stamps+' late timestamps and '+arrived+' late arrivals.</p>';
    refs.push('<a href="BeforeWarmup/browser-switches.json">Prior switches</a>');
  }
  return '<aside id="earlier"><strong>Earlier session</strong> · Build '+earlierDigest.slice(0,12)+
    '<p>Across '+callbacks.toLocaleString('en-GB')+' callbacks, '+late+' timestamp'+(late===1?' was':'s were')+
    ' late and '+arrivals+' callback'+(arrivals===1?' arrived':'s arrived')+' late. The table covers the current build only.</p>'+
    previous+'<div>'+refs.join('')+'</div></aside>';
}
const page=readFileSync('scripts/island/review.html','utf8')
  .replace('<!--THROUGHPUT-->',throughput)
  .replace('<!--BASELINE-->',priorGpu.size?'<th>Prior ms</th>':'')
  .replace('<!--BASIS-->',priorGpu.size?'<p>Prior ms is the previous build’s mean GPU time at the same settings. Both builds use the same camera routes. New geometry and shading affect how much each frame costs.</p>':'')
  .replace('<!--PACINGSOURCE-->',playback?'The table shows normal playback. ':'The table shows playback with GPU profiling. ')
  .replace('<!--DATA-->',links.join(''))
  .replace('<!--SWITCHES-->',startup)
  .replace('<!--CONTINUOUS-->',continuousSummary)
  .replace('<!--EARLIER-->',earlierPacing())
  .replace('<!--FOCUS-->',reports.some(r=>!r.browserRun.focused||r.browserRun.blurs)?' The tab was visible but did not hold input focus throughout.':'')
  .replace('/*PHOTOS*/[]',JSON.stringify(photos))
  .replace('/*CAVE*/[]',JSON.stringify(cavePhotos))
  .replace('/*CHAPTERS*/[]',JSON.stringify(chapters))
  .replace('<!--PACING-->',pacing).replace('{CALLBACKS}',bench.config.displayFrames)
  .replace('<!--RESULTS-->',rows).replace('{DURATION}',(movie.shots.length/30).toFixed(0))
  .replace('{SHOTS}',photos.length).replace('{RUNS}',bench.config.runs)
  .replace('{FRAMES}',n.toLocaleString('en-GB')).replace('{DIGEST}',digest.slice(0,12));
const livePage=readFileSync('scripts/island/live.html','utf8');
const menuNames=[...livePage.matchAll(/^  '[^']+':\[([^\n]+)\]/gm)]
  .flatMap(m=>m[1].split(',').map(v=>v.slice(1,-1)));
if(bench.inspectionViews)assert.deepEqual([...menuNames].sort(),[...bench.inspectionViews].sort(),'Live camera list changed');
writeFileSync(join(folder,'Live.html'),livePage);
writeFileSync(join(folder,'Review.html'),page);
console.log(photos.length,'stills,',photos.filter(s=>s.before).length,'matched,',cavePhotos.length,'cave stills,',chapters.length,'chapters');
