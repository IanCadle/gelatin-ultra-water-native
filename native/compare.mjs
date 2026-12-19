// Compare identical quick runs. A full run has a different path duration and sample budget.
import { readFileSync, writeFileSync, existsSync, mkdirSync, copyFileSync } from 'node:fs';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
const project = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const cache = join(project, '.vite');
const archive = join(project, 'native/dist/Benchmarks/initial');
const output = process.argv[2] ? resolve(process.argv[2]) : archive;
const read = path => JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/, ''));
const quick = filename => {
  const r = read(filename);
  if (!r.native1080pSettings || r.results.length !== 15 || r.config.frames !== 180 ||
      r.config.warmup !== 30 || r.config.runs !== 1 || r.config.displayFrames !== 0 ||
      r.results.some(x => x.frames !== 180 || x.adapter !== 'NVIDIA GeForce RTX 3060'))
    throw Error('Review settings for ' + filename);
  return r;
};
mkdirSync(archive,{recursive:true});
for (const [source,name] of [
  ['water-review/1797550124221-ccbc547652/benchmark.json','web.json'],
  ['native-dx12.json','dx12.json'], ['native-vulkan.json','vulkan.json'],
  ['native-parity.json','pixels.json'], ['native-repeat.json','three-runs-dx12.json'],
]) {
  const dest=join(archive,name);
  if (!existsSync(dest)) copyFileSync(join(cache,source),dest);
}
const web = quick(join(archive,'web.json'));
const html = readFileSync(join(project,'docs/index.html'));
const digest = createHash('sha256').update(html).digest('hex');
const matches = web.digest === digest;
const series = [['Web · 17 Dec 2026',web], ['DX12 · initial',quick(join(archive,'dx12.json'))],
  ['Vulkan · initial',quick(join(archive,'vulkan.json'))]];
const notes = [];
if (output !== archive) {
  for (const backend of ['dx12','vulkan']) {
    const label = backend === 'dx12' ? 'DX12' : 'Vulkan';
    const json = join(output,backend+'.json');
    if (!existsSync(json)) { notes.push(label + ' did not return a report.'); continue; }
    const r = quick(json);
    series.push([label+' · rerun',r]);
    const load = read(join(output,backend+'-load.json'));
    notes.push(label+' started after a five-sample check. CPU was '+(load.cpuBusyPct ?? 'unknown')+
      '% busy and the GPU averaged '+(load.gpuBusyPct?.toFixed(1) ?? 'unknown')+'% busy. The run finished at '+r.createdAt+'.');
  }
}
const total = items => items.reduce((sum,x)=>sum+x,0);
const aggregate = r => total(r.results.map(v=>v.frames)) / total(r.results.map(v=>v.frames/v.fps));
const rows = [], names=web.results.map(x=>x.view);
for (const [label,r] of series) {
  if (r.results.some((v,i)=>v.view!==names[i])) throw Error('Unexpected scene order');
  const slow = r.results.reduce((a,b)=>a.fps<b.fps?a:b);
  const tail = r.results.reduce((a,b)=>a.gpuMs.p99>b.gpuMs.p99?a:b);
  const faults = total(r.results.map(x=>x.missingGpuFrames+x.readback.missed+x.readback.mapFailures+(x.gpuDroppedSamples??0)));
  const wins = r===web?'—':r.results.filter((v,i)=>v.fps>web.results[i].fps).length+'/15';
  rows.push('| '+[label,aggregate(r).toFixed(1),slow.fps.toFixed(1)+' · '+slow.view,tail.gpuMs.p99.toFixed(3)+' · '+tail.view,
    r.summary.filter(v=>v.floor200==='pass').length+'/15',wins,faults].join(' | ')+' |');
}
const checks=read(join(archive,'pixels.json'));
const pixels=total(checks.map(s=>s.pixels)), diff=total(checks.map(s=>s.differentPixels));
const text=[
  '# Ultra Water on the RTX 3060','',
  'Each quick run measures 180 frames after 30 warm-up frames in each of 15 scenes at 1920 × 1080 with 4× MSAA and half-resolution reflections. The web sample is historical. '+(matches?'The archived HTML hash matches the local release.':'The local HTML has changed since that test.'),
  '', 'Other CPU and GPU work was reported during initial native testing. Concurrent work can affect the comparison. The timings measure uncapped throughput without a display pacing test.','',
  '| Run | Overall FPS | Slowest average FPS | Worst GPU p99 in ms | 200 FPS passes | Faster than web | Missing or dropped samples |',
  '| --- | ---: | --- | --- | ---: | ---: | ---: |', ...rows, '',
  ...notes.map(n=>n+'\n'),
  'Overall FPS divides all timed frames by total elapsed measurement time. The project requires at least 200 FPS, GPU p99 at or below 5 ms and complete timing and readback data. A 200 FPS pass does not establish hitch-free display. The quick sample is shorter than the full qualification suite.','',
  '## Average FPS by camera','',
  '| Camera | '+series.map(([label])=>label).join(' | ')+' |',
  '| --- |'+' ---: |'.repeat(series.length),
  ...names.map((name,i)=>'| '+name+' | '+series.map(([,r])=>r.results[i].fps.toFixed(1)).join(' | ')+' |'),
  '', '## Visual check','',
  'The initial DirectX 12 run matched '+(100*(1-diff/pixels)).toFixed(4)+'% of RGB pixels across '+checks.length+
    ' paired images. '+diff.toLocaleString('en-GB')+' of '+pixels.toLocaleString('en-GB')+' pixels differed. The largest absolute channel difference was '+
    Math.max(...checks.map(s=>s.maxChannelError))+' out of 255. Triangle counts matched on '+checks.filter(s=>s.trianglesMatch).length+' captures.','',
  'The release HTML SHA-256 for the archived web measurement is `'+web.digest+'`.','',
].join('\n');
writeFileSync(join(output,'Comparison.md'),text);
console.log(rows.join('\n'));
console.log(join(output,'Comparison.md'));
