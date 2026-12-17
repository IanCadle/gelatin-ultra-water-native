// Rebuild the density A/B from local, matching WebGPU captures.
// node scripts/compare-geometry.mjs <before-run-id> <after-run-id>
import { copyFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { matchedBaseline } from './review-page.mjs';

const root = '.vite/water-review';
const ids = process.argv.slice(2);
if (ids.length !== 2 || ids[0] === ids[1] || !ids.every(id => /^\d{13}-[0-9a-f]{10}$/.test(id))) {
  throw new Error('Supply the original and dense inspection run IDs');
}
const runs = await Promise.all(ids.map(async id => {
  const read = name => readFile(join(root, id, name + '.json'), 'utf8').then(JSON.parse);
  const [status, pictures, report] = await Promise.all(['status','captures','benchmark'].map(read));
  if (status.stage !== 'complete' || !report.valid || !report.native1080pSettings ||
      report.digest !== pictures.digest || report.digest !== status.digest ||
      !report.digest.startsWith(id.slice(14)) || !status.images || status.images !== pictures.shots.length ||
      !report.results.every(r => r.frames === r.gpuMs?.count && !r.missingGpuFrames && !r.readback.missed)) {
    throw new Error('Incomplete capture or benchmark ' + id);
  }
  return { id, sha: id.slice(14), pictures, report };
}));
const [a,b] = runs;
const matched = await matchedBaseline(root, a.id, b.pictures.shots);
const files = ['boulder-wash-0060','beach-walk-1020','wave-impact-0060','surf-rock-0123','shoreline-0060',
  'lagoon-0060','beach-walk-0340','surf-rock-0192','aerial-0060','surf-run-0095'];
const frames = [];
for (const name of files) {
  const file = name + '.png';
  const shot = b.pictures.shots.find(s => s.file === file);
  if (!shot || !matched.has(file)) throw new Error('Unmatched frame ' + file);
  const values = runs.map(({report}) => {
    const s = report.summary.find(row => row.view === shot.view);
    return [s.minFps,s.worstGpuP99Ms];
  });
  for (const { id, sha, report } of runs) {
    if (report.config.frames !== 180 || report.config.runs !== 1 ||
        report.results.some(r => r.engineSha !== shot.engineSha || r.adapter !== shot.adapter)) {
      throw new Error('Expected matching 180-frame inspection runs');
    }
    const dest = join('preview','stills',sha);
    await mkdir(dest,{recursive:true});
    await copyFile(join(root,id,file),join(dest,file));
  }
  frames.push({file, name:shot.view+' · '+shot.elapsed.toFixed(1)+' s',values});
}
const data = JSON.stringify({ frames, hashes:runs.map(r=>r.sha),adapter:b.pictures.shots[0].adapter }).replaceAll('<','\\u003c');
const html = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gelatin · Coastal geometry comparison</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0c1417;color:#edf2ef;font:15px/1.42 system-ui,sans-serif}
main{max-width:1700px;width:95%;margin:2vh auto}header,nav,footer,section{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
h1{font-size:clamp(20px,2.1vw,32px);letter-spacing:-.035em;font-weight:560;margin:2px 0}
small{font-size:11px;letter-spacing:.14em;color:#8fe6c6;font-weight:650}nav{justify-content:flex-start;margin:16px 0}
button,select{border:1px solid #496162;background:#162529;color:inherit;border-radius:7px;font:inherit;padding:7px 13px;cursor:pointer}
button[aria-pressed=true]{color:#021e17;background:#8fe6c6;border-color:transparent}
button:hover,select:hover{border-color:#8fe6c6}
#stage{position:relative;overflow:hidden;display:flex;aspect-ratio:2/1;max-height:max(340px,calc(100dvh - 206px));border-radius:10px;background:#101719}
figure{margin:0;width:50%;height:100%;overflow:hidden;position:relative}figure+figure{border-left:1px solid #e4ede9}
img{width:100%;height:100%;object-fit:cover;object-position:var(--center,50% 50%);display:block}
figcaption{position:absolute;bottom:12px;left:12px;background:#071214df;color:white;border-radius:6px;padding:7px 12px;font-size:clamp(12px,1.3vw,16px)}
figure+figure figcaption{right:12px;left:auto;color:#a6fdd8}
#stage.split{aspect-ratio:16/9;width:min(100%,max(605px,calc((100dvh - 206px) * 16 / 9)));margin:auto}
.split figure{width:100%;position:absolute;inset:0;border:0}
.split figure+figure{clip-path:inset(0 0 0 var(--line,50%))}
#slider{display:none;position:absolute;inset:0;width:100%;height:100%;margin:0;opacity:0;cursor:ew-resize}
.split #slider{display:block}.split #bar{pointer-events:none;position:absolute;left:var(--line,50%);height:100%;width:2px;background:white;box-shadow:0 0 4px #000}
.split #bar:after{position:absolute;top:47%;transform:translate(-48%);content:'↔';background:white;color:black;border-radius:30px;padding:4px 9px;font-size:20px}
.split:focus-within{outline:2px solid #8fe6c6}footer{color:#a8bcbd;font-size:13px;margin:12px 0}a{color:#a6fdd8}
section{margin-top:12px;font-variant-numeric:tabular-nums}#note{color:#a6fdd8}
@media(max-width:740px){#stage:not(.split){flex-direction:column;aspect-ratio:8/9;max-height:none}figure{width:100%;height:50%}.split figure{height:100%}figure+figure{border:0}figcaption{bottom:6px;left:6px;padding:4px 8px}button,select{padding:6px 9px}}
</style>
<main><header><div><small>GELATIN &nbsp; / &nbsp; ULTRA WATER</small><h1>Coastal geometry</h1></div><span id="adapter"></span></header>
<nav><select id="frames" aria-label="Comparison frame"></select>
<button id="pair" aria-pressed="true">Side by side</button><button id="wipe" aria-pressed="false">Drag to compare</button>
<button id="prev" aria-label="Previous frame">←</button><button id="next" aria-label="Next frame">→</button></nav>
<div id="stage">
<figure><img alt="Original geometry"><figcaption>Before · 8,000 triangles per featured rock</figcaption></figure>
<figure><img alt="Denser geometry"><figcaption>After · 40,500 triangles per featured rock</figcaption></figure>
<input id="slider" type="range" min="0" max="100" value="50" aria-label="Comparison divider"><div id="bar"></div></div>
<section><b id="fps"></b><span id="note"></span><span id="time"></span></section>
<footer><span>Matched 1080p captures · 4× MSAA · Half-resolution reflections · 180 timed frames per view</span><a href="Review.html?view=Beach+walk">Latest frame review</a></footer>
<footer><span>Selected ridges also gained detail. Total ground triangles went from 166,254 to 205,432. FPS is the average for each view.</span><span id="builds"></span></footer>
</main>
<script>
const {frames:shots,hashes,adapter} = $DATA;
const el=id=>document.getElementById(id), menu=el('frames'), stage=el('stage');
el('adapter').textContent=adapter;
el('builds').textContent=hashes.join(' → ');
shots.forEach((s,i)=>menu.add(new Option(s.name,i)));
function show(i) {
  menu.selectedIndex=(i+shots.length)%shots.length;
  const s=shots[menu.selectedIndex], [[a,x],[b,y]]=s.values;
  document.querySelectorAll('img').forEach((img,k)=>img.src='stills/'+hashes[k]+'/'+s.file);
  stage.style.setProperty('--center',s.file==='beach-walk-1020.png'?'68% 50%':'50% 50%');
  el('fps').textContent=a.toFixed(1)+' → '+b.toFixed(1)+' FPS';
  el('time').textContent='GPU p99  '+x.toFixed(2)+' → '+y.toFixed(2)+' ms';
  el('note').textContent=(+b>+a?'+':'')+((b/a-1)*100).toFixed(1)+'% throughput';
}
function mode(split) {
  stage.classList.toggle('split',split);
  el('pair').setAttribute('aria-pressed',String(!split));
  el('wipe').setAttribute('aria-pressed',String(split));
  if(split)el('slider').focus({preventScroll:true});
}
el('pair').onclick=()=>mode(false);el('wipe').onclick=()=>mode(true);
el('prev').onclick=()=>show(menu.selectedIndex-1);el('next').onclick=()=>show(menu.selectedIndex+1);
el('slider').oninput=e=>stage.style.setProperty('--line',e.target.value+'%');
menu.onchange=()=>show(menu.selectedIndex);
show(Math.max(0,shots.findIndex(s=>s.file===location.hash.slice(1)+'.png')));
</script></html>`;
await writeFile('preview/Geometry.html',html.replace('$DATA',()=>data));
console.log('Wrote',frames.length,'matching pairs to preview/Geometry.html');
