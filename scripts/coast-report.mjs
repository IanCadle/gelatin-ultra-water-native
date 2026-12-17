// node scripts/coast-report.mjs <water-review-id> [--output path.html]
// Keep the matched captures in the page so later review runs cannot change it.
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';

const { positionals, values: { output } } = parseArgs({
  allowPositionals: true, options: { output: { type: 'string', default: 'preview/Scale.html' } },
});
const [id] = positionals;
if (positionals.length !== 1 || !/^\d{13}-[0-9a-f]{10}$/.test(id)) throw new Error('Supply one inspection run ID');
const report = JSON.parse(await readFile(join('.vite/water-review', id, 'benchmark.json'), 'utf8'));
if (!report.valid || !report.native1080pSettings || !report.digest?.startsWith(id.slice(14)) || !report.coastStress) {
  throw new Error('Expected a valid native 1080p review with --coastStress');
}
const { base, templateTriangles, trials, config, graded = false, hiZTest = false, matched = false } = report.coastStress;
const baseline = trials[0];
const views = baseline.summary.map(s => s.view);
const matches = (a, b) => a.view === b.view && a.frame === b.frame;
if (baseline.factor !== 1 || !views.length || !(hiZTest ? [20] : [20, 50]).every(n => trials.some(t => t.factor === n))
    || trials.at(-1).factor !== 1) {
  throw new Error('Incomplete coastal comparison');
}
for (const trial of trials) {
  const distribution = trial.distribution ?? [{ count: trial.count, triangles: templateTriangles }];
  const added = distribution.reduce((n, group) => n + group.count * group.triangles, 0);
  if (!trial.valid || !trial.native1080pSettings ||
      (trial.label !== '1x repeat' && views.some(v => !trial.shots?.some(s => s.view === v && s.image))) ||
      trial.sourceTriangles !== base.total + added ||
      trial.count !== distribution.reduce((n, group) => n + group.count, 0) ||
      (trial.count && (!trial.shots?.length || !trial.shots.some(s => s.stats?.visibleTriangles > 0))) ||
      views.some(view => !trial.summary.some(s => s.view === view && Number.isFinite(s.minFps) &&
        s.runs === config.runs && !s.missingGpuFrames))) {
    throw new Error('Incomplete coast trial ' + trial.label);
  }
  for (const shot of trial.shots ?? []) {
    const stats = shot.stats;
    if (shot.image && (!views.includes(shot.view) || !/^data:image\/(webp|png|jpeg);base64,/.test(shot.image) ||
        !baseline.shots.some(s => s.image && matches(s, shot)))) throw new Error('Unmatched image ' + shot.view);
    if ((trial.count && !stats) || stats?.droppedWork || stats?.traversalOverflowCount || stats?.overflow || stats?.droppedTiles ||
        (stats && stats.virtualTriangles !== added)) {
      throw new Error('Invalid meshlet selection for ' + trial.label + ' ' + shot.view);
    }
  }
}
if (!trials.some(t => t.factor > 1 && t.shots?.some(s => s.image))) throw new Error('Missing comparison images');
const data = JSON.stringify({
  id, adapter: report.results[0].adapter, templateTriangles, timedFrames: config.frames, graded, hiZTest, matched,
  trials: trials.map(({ label, factor, count, sourceTriangles, liveMB, summary, shots, distribution }) =>
    ({ label, factor, count, sourceTriangles, liveMB, summary, distribution, shots: shots?.filter(s => s.image) ?? [] })),
}).replaceAll('<', '\\u003c');

const html = `<!doctype html>
<html lang="en-GB"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Gelatin · Coastal meshlet comparison</title>
<style>
*{box-sizing:border-box}body{margin:0;background:#0a1215;color:#eef5f4;font:15px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums}
main{width:min(96%,1560px);margin:22px auto 40px}header,nav,footer,.line{display:flex;align-items:center;gap:10px;justify-content:space-between;flex-wrap:wrap}
h1,h2,p,figure{margin:0}h1{font-size:clamp(22px,2.3vw,36px);letter-spacing:-.04em}h2{font-size:19px;letter-spacing:-.02em}
small{letter-spacing:.14em;font-weight:700;font-size:11px}small,strong,#delta{color:#92efd0}
header p,footer,p{color:#adbfbe;font-size:14px}nav{margin:14px 0}nav div{display:flex;gap:6px;flex-wrap:wrap}
button,select{border:1px solid #42585a;background:#132328;color:inherit;border-radius:7px;font:inherit;padding:7px 12px;cursor:pointer}
button[aria-pressed=true]{background:#92efd0;border-color:transparent;color:#052015}button:hover,select:hover{border-color:#92efd0}
section{display:grid;grid-template-columns:minmax(0,1fr) minmax(310px,24%);gap:14px;align-items:center}
figure{position:relative;overflow:hidden;border-radius:10px;aspect-ratio:16/9;background:#142125;--x:50%}
img,#wipe{position:absolute;inset:0;width:100%;height:100%;margin:0}#after{clip-path:inset(0 0 0 var(--x))}
#bar{position:absolute;left:var(--x);height:100%;background:white;width:2px;box-shadow:0 0 5px #000}
#bar:after{content:'↔';position:absolute;top:50%;transform:translate(-48%,-50%);border-radius:25px;background:white;color:#091a20;font-size:21px;padding:2px 10px}
#wipe{opacity:0;cursor:ew-resize}figure:focus-within{outline:2px solid #92efd0}
figcaption{display:flex;justify-content:space-between;position:absolute;inset:12px 12px auto;pointer-events:none;font-size:13px}
figcaption b{border-radius:6px;background:#061617df;padding:5px 9px}
aside{padding:18px;background:#132125;border-radius:10px}#delta{font-size:clamp(24px,2.4vw,36px);font-weight:570;letter-spacing:-.04em}
aside p{margin:5px 0}hr{border:none;border-top:1px solid #385255;margin:14px 0}#modes{display:flex;gap:6px;justify-content:center;margin:10px 0 20px}
.scroll{overflow:auto;margin:10px 0}table{width:100%;border-collapse:collapse;text-align:right;white-space:nowrap}
td,th{padding:8px 12px;border-bottom:1px solid #28393c}th{color:#adbfbe;font-weight:550}th:first-child{text-align:left}
tr.selected{background:#173331}.active{color:#92efd0}.fail,#delta.fail{color:#ffb286}.unknown{color:#f7db8b}
footer{margin-top:16px;border-top:1px solid #304649;padding-top:14px}#method{max-width:110ch}
@media(max-width:980px){section{display:flex;flex-direction:column;align-items:stretch}main{width:94%}aside{order:2}button,select{padding:6px 10px}figcaption{inset:6px 6px auto}}
</style>
<main><header><div><small>GELATIN &nbsp; / &nbsp; ULTRA WATER</small><h1>Coastal meshlet comparison</h1></div>
<div><b id="adapter"></b><p>1920 × 1080 · 4× MSAA · Half-resolution reflections</p></div></header>
<nav><select id="camera" aria-label="Camera and frame"></select>
<label>Compare from <select id="reference" aria-label="Reference trial"></select></label><div id="density" aria-label="Added geometry"></div></nav>
<section><div><figure id="scene">
<img id="before" alt="Original coast"><img id="after" alt="Coast with additional outcrops">
<figcaption><b id="left">1× original</b><b id="right"></b></figcaption><div id="bar"></div>
<input id="wipe" aria-label="Drag to compare" type="range" min="0" max="100" value="50">
</figure><div id="modes"><button>Left only</button><button>Drag to compare</button><button>Right only</button></div></div>
<aside aria-live="polite"><small id="view"></small><div id="delta"></div><b id="rate"></b><p id="latency"></p>
<hr><small>FULL COAST · SOURCE TRIANGLES</small><h2 id="source"></h2><p id="rocks"></p>
<hr><small>ADDED TRIANGLES IN THIS FRAME</small><h2 id="selected"></h2><p id="clusters"></p>
<p id="scope"></p><p id="memory"></p></aside></section>
<div class="line"><h2>Results by camera</h2><select id="metric" aria-label="Measure">
<option value="minFps">Lowest run average · FPS</option><option value="worstGpuP99Ms">Worst GPU p99 · ms</option>
<option value="worstGpuMaxMs">Longest GPU frame · ms</option><option value="gpuOver5Ms">GPU frames over 5 ms</option>
<option value="visibleTriangles">Extra triangles selected · still frame</option>
</select></div>
<div class="scroll"><table><thead><tr id="head"><th>Camera</th></tr></thead><tbody id="rows"></tbody></table></div>
<p id="selection" hidden></p>
<p id="runs"></p><p><span class="fail">Orange</span> marks a run below 200 FPS or above 5 ms at GPU p99.
<span class="unknown">Yellow</span> indicates incomplete timing data.</p>
<footer><p id="method"></p><span id="build"></span></footer></main>
<script>
const {id,adapter,templateTriangles,timedFrames,trials,graded,hiZTest,matched} = $DATA;
const el = id => document.getElementById(id), camera = el('camera'), metric = el('metric');
const number = n => n.toLocaleString('en-GB'), label = t => t.label.replace(/(\\d)x/,'$1×');
const params = new URLSearchParams(location.search);
const options = trials.filter(t => t.factor > 1 && t.shots.length);
const reference = el('reference'), comparisons = [trials[0], ...options];
comparisons.forEach((t,i)=>reference.add(new Option(label(t),i)));
reference.selectedIndex=Math.max(0,comparisons.findIndex(t=>t.label===params.get('base')));
let base = comparisons[reference.selectedIndex];
let trial, shot;
el('adapter').textContent=adapter;
el('build').textContent='Run '+id;
el('method').textContent='Water settings stay fixed. The uniform trials reuse one '+number(templateTriangles)+
  '-triangle basalt mesh. '+(graded?'The graded trial keeps all 50× placements and gives larger rocks a denser mesh. All extra rocks in this test use the same material with distance haze. ':'')+
  'Gelatin selects clusters at a 1 px error threshold. The added rocks are excluded from the custom shadow and mirror passes.';
if(matched)el('method').textContent='The 20× trials share placements and a Gelatin hierarchy. The coastal pair uses GPU cluster selection at 1 px with the same outdoor lighting. The integrated trial draws whole detail levels with Ultra Water’s rock material, haze, shadows and reflections. It holds detail stable along each route. Only the coastal pair isolates Hi-Z.';
else if(hiZTest)el('method').textContent+=' Both coastal trials use the same outdoor sun and mist. The studio trial uses the original meshlet lighting. Only compare Hi-Z on and off within the coastal pair.';
el('selection').textContent='Counts cover the extra rocks in the main view. '+
  (trials.some(t=>t.shots.some(s=>s.stats?.statsScope==='pass1'))?'Some Hi-Z counts cover only the first pass. ':'')+
  (matched?'Integrated counts include indexed triangles before raster culling.':'');
const runs=base.summary[0].runs;
el('runs').textContent=runs+' runs per view · '+timedFrames+' timed frames per run. The percentage compares the lowest run average with the selected reference. The 1× repeat shows run-to-run variation.';
function cell(row,tag,text,cls=''){
  const item=document.createElement(tag);item.textContent=text;item.className=cls;row.append(item);
}
trials.forEach(t=>cell(el('head'),'th',label(t)));
function table(){
  const rows=el('rows'),key=metric.value;
  const counts=key==='visibleTriangles';
  el('selection').hidden=!counts;
  rows.replaceChildren();
  for(const {view} of base.summary){
    const row=rows.insertRow();
    if(view===shot.view)row.className='selected';
    cell(row,'th',view);
    for(const t of trials){
      const s=t.summary.find(s=>s.view===view);
      const v=counts?(t.count?t.shots.find(s=>s.view===view)?.stats.visibleTriangles:0):s[key];
      const value=!Number.isFinite(v)?'—':counts?number(v):v.toFixed(key==='minFps'?1:key==='gpuOver5Ms'?0:2);
      cell(row,'td',value,s.floor200==='pass'?(t===trial?'active':''):s.floor200==='fail'?'fail':'unknown');
    }
  }
}
function show(){
  shot=trial.shots[camera.selectedIndex];
  const original=base.shots.find(s=>s.view===shot.view && s.frame===shot.frame);
  el('before').src=original.image;el('after').src=shot.image;
  el('left').textContent=label(base);el('right').textContent=label(trial);
  el('view').textContent=shot.view.toUpperCase()+' · THROUGHPUT';
  const [a,b]=[base,trial].map(t=>t.summary.find(s=>s.view===shot.view));
  const change=(b.minFps/a.minFps-1)*100;
  el('delta').textContent=(change>0?'+':'')+change.toFixed(1)+'%';
  el('delta').className=b.floor200==='fail'?'fail':'';
  el('rate').textContent=a.minFps.toFixed(1)+' → '+b.minFps.toFixed(1)+' FPS';
  el('latency').textContent=b.worstGpuP99Ms && a.worstGpuP99Ms?'GPU p99 '+a.worstGpuP99Ms.toFixed(2)+' → '+b.worstGpuP99Ms.toFixed(2)+' ms':'';
  el('memory').textContent=Number.isFinite(trial.liveMB)?'Live VRAM '+base.liveMB.toFixed(1)+' → '+trial.liveMB.toFixed(1)+' MiB':'';
  el('source').textContent=number(base.sourceTriangles)+' → '+number(trial.sourceTriangles);
  el('rocks').textContent=number(trial.count)+' extra rocks'+(trial.distribution?.length>1?
    ' ('+trial.distribution.map(d=>number(d.count)+' × '+number(d.triangles)).join(' + ')+')':'');
  const s=shot.stats;
  el('selected').textContent=s?number(s.visibleTriangles)+' selected':'Unavailable';
  const indexed=s?.statsScope==='main-indexed';
  el('clusters').textContent=s?(indexed?number(s.drawCalls)+' draws':number(s.visibleClusters)+' clusters')+' from '+number(s.virtualTriangles)+' added source triangles.':'';
  el('scope').textContent=indexed?'Main view before backface and depth tests. The count excludes mirror and shadow draws.':
    s?.statsScope==='pass1'?'First Hi-Z pass only. The second pass can recover more clusters.':
    s?.twoPassHiZ?'Both Hi-Z passes in the untimed replay.':'Selection is measured outside timing, before pixel visibility tests.';
  table();
}
function choose(t){
  trial=t;camera.replaceChildren();
  trial.shots.forEach((s,i)=>camera.add(new Option(s.view+' · Frame '+s.frame,i)));
  const requested=shot?.view ?? params.get('view');
  const i=t.shots.findIndex(s=>s.view===requested && (!shot || s.frame===shot.frame));
  const most=t.shots.reduce((a,b)=>a.stats.visibleTriangles>=b.stats.visibleTriangles?a:b);
  camera.selectedIndex=i<0?t.shots.indexOf(most):i;
  Array.from(el('density').children).forEach((b,i)=>b.setAttribute('aria-pressed',options[i]===t));
  show();
}
function split(value){
  el('wipe').value=value;
  el('scene').style.setProperty('--x',value+'%');
  el('left').hidden=value<20;el('right').hidden=value>80;el('bar').hidden=value===0||value===100;
  el('right').style.marginLeft='auto';
  Array.from(el('modes').children).forEach((b,i)=>b.setAttribute('aria-pressed',i===(value===100?0:value===0?2:1)));
}
options.forEach(t=>{
  const b=document.createElement('button');b.textContent=label(t);b.onclick=()=>choose(t);el('density').append(b);
});
Array.from(el('modes').children).forEach((b,i)=>b.onclick=()=>split([100,50,0][i]));
el('wipe').oninput=e=>split(+e.target.value);
reference.onchange=()=>{base=comparisons[reference.selectedIndex];show();};
camera.onchange=show;metric.onchange=table;
choose(options.find(t=>t.label===params.get('trial'))??options.find(t=>t.label==='20x integrated')??options.find(t=>t.label==='20x coastal Hi-Z')??options.find(t=>t.distribution?.length>1)??options.find(t=>t.factor===50)??options[0]);split(50);
</script></html>`;
await mkdir(dirname(output), { recursive: true });
await writeFile(output, html.replace('$DATA', () => data));
console.log('Wrote', trials.length, 'trials across', views.length, 'views to', output);
