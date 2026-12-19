// node scripts/island/watershed-review.mjs <directory used for
// --watershed, --basin-scan and --basin-run> [preview directory]
import {readFileSync,writeFileSync,copyFileSync,mkdirSync,existsSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {watershedAngles} from './watershed.mjs';

const [src,preview='preview']=process.argv.slice(2);
const out=join(preview,'WaterReview'),folder='Watershed';
const digest=createHash('sha256').update(readFileSync(join(preview,'Ultra-Water.html'))).digest('hex');
function read(path){
  const data=JSON.parse(readFileSync(join(src,path),'utf8'));
  assert.equal(data.htmlSha256??data.digest,digest,path+' is from a different build');
  return data;
}
const scan=read('browser-basin-scan.json'),run=read('browser-basin-run.json');
const extra='browser-basin-repeat.json';
const repeat=existsSync(join(src,extra))?read(extra):null;
assert.ok(scan.browserRun.timestamps&&!run.browserRun.timestamps);
const photos=[...read('captures.json').shots,...read('Details/captures.json').shots.map(s=>({...s,source:'Details/'+s.file}))];
const order=['Island spring','Spring overlook','Spring ledge','Crown detail','Mountain face','Island basin','Gorge flight','Headwaters','Waterfall','River',
  'From the falls','River mouth','Forest slope','Ridge line','Eastern rim','Aerial',
  'West approach','Headland','Headland flank','Sea cave','Beach walk','Pier dive','Surf run'];
const views=order.map(name=>{
  const shot=photos.find(s=>s.view===name);
  assert.ok(shot&&shot.width===1920&&shot.height===1080&&shot.missed===0&&shot.mapFailures===0,name);
  assert.match(shot.file,/^[a-z0-9-]+\.png$/);
  return {name,src:folder+'/'+shot.file,source:shot.source??shot.file};
});
for(const name in watershedAngles)assert.ok(order.includes(name));
const count=(r,key)=>r.results.reduce((n,s)=>n+s[key],0);
// ms is a per-frame mean. Weight it by each view's actual sample count.
const rate=r=>(count(r,'frames')*1000/r.results.reduce((n,s)=>n+s.frames*s.ms,0)).toFixed(1);
const gaps=(n,unit)=>n+' late '+unit+(n===1?'':'s');
const summary=r=>gaps(count(r,'displayLateFrames'),'animation timestamp')+' and '+gaps(count(r,'lateArrivals'),'callback arrival');
const callbacks=r=>r.results.reduce((n,s)=>n+s.arrivalMs.count,0).toLocaleString('en-GB');
const rows=[...scan.results,...run.results.filter(t=>!scan.results.some(s=>s.view===t.view)).map(({view})=>({view}))].map(s=>{
  const r=run.results.find(t=>t.view===s.view);
  return '<tr><td><a href="Live.html?view='+encodeURIComponent(s.view)+'">'+s.view+'</a></td>'+
    (s.gpuMs?'<td>'+s.fps.toFixed(1)+'</td><td>'+s.gpuMs.mean.toFixed(2)+'</td><td>'+s.gpuMs.p99.toFixed(2)+'</td>':'<td>—</td>'.repeat(3))+
    (r?'<td>'+r.fps.toFixed(1)+'</td><td>'+r.displayLateFrames+'</td><td>'+r.lateArrivals+'</td>':'<td>—</td>'.repeat(3))+'</tr>';
}).join('');
const live=readFileSync('scripts/island/live.html','utf8').replace('href="Review.html"','href="Island.html"');
const page=readFileSync('scripts/island/watershed-review.html','utf8')
  .replace('{VIEWS}',JSON.stringify(views.map(({name,src})=>({name,src}))))
  .replace('{ROWS}',rows).replace('{BUILD}',digest.slice(0,12))
  .replace('{PROFILE}',rate(scan)).replace('{NORMAL}',rate(run))
  .replace('{COUNT}',scan.results.length).replace('{ROUTES}',run.results.length)
  .replace('{SHORT}',scan.config.frames.toLocaleString('en-GB')).replace('{LONG}',run.config.frames.toLocaleString('en-GB'))
  .replace('{VRAM}',Math.max(scan.vram.peakMB,run.vram.peakMB).toFixed(1))
  .replace('{PACING}',summary(run)).replace('{CALLBACKS}',callbacks(run))
  .replace('{REPEAT}',repeat?'<p>We repeated River and Waterfall with timing instrumentation removed from the callback. Across another '+callbacks(repeat)+' callbacks, we recorded '+summary(repeat)+'.</p>':'');
mkdirSync(join(out,folder),{recursive:true});
for(const v of views)copyFileSync(join(src,v.source),join(out,v.src));
if(repeat)copyFileSync(join(src,extra),join(out,folder,extra));
for(const name of ['browser-basin-scan.json','browser-basin-run.json'])
  copyFileSync(join(src,name),join(out,folder,name));
writeFileSync(join(out,folder,'captures.json'),JSON.stringify({digest,photos:photos.map(({source,...shot})=>shot)},null,2));
writeFileSync(join(out,'Island.html'),page);
writeFileSync(join(out,'Live.html'),live);
const archive=join(out,'Review.html');
if(existsSync(archive)){
  const old=readFileSync(archive,'utf8');
  if(!old.includes('Island.html'))writeFileSync(archive,old.replace('<h1>Water & coast</h1>',
    '<h1>Water & coast · Previous build</h1>').replace('</header>',
    '<a class="go" href="Island.html">Latest island &amp; timings</a></header>'));
}
console.log(views.length+' browser frames • '+digest.slice(0,12));
