// Report equal-length suites only. Run with the earlier benchmark folder
// and the Realism review folder as arguments.
import {readFileSync, writeFileSync, existsSync} from 'node:fs';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const [, , baseline, output] = process.argv;
if (!baseline || !output) throw Error('Expected the baseline and Realism result directories');
const read = path => JSON.parse(readFileSync(path,'utf8').replace(/^\uFEFF/,''));
const hash = file => createHash('sha256').update(readFileSync(file)).digest('hex');
const web=read(join(baseline,'browser-full.json')), original=read(join(baseline,'dx12-full.json'));
const dx=read(join(output,'dx12-full.json'));
const runs=[['Web · Chrome',web],['Original native · DX12',original],['Realism · DX12',dx]];
let vk,originalVK;
if(existsSync(join(output,'vulkan-full.json'))) {
  vk=read(join(output,'vulkan-full.json'));
  originalVK=read(join(baseline,'vulkan-full.json'));
  runs.push(['Original native · Vulkan',originalVK],['Realism · Vulkan',vk]);
}
assert.equal(hash(join(baseline,'Ultra-Water.html')),web.digest);
const views=web.config.views;
assert.equal(views.length,15);
for (const [,r] of runs) {
  assert.equal(r.native1080pSettings,true);
  assert.equal(r.config.warmup,300);
  assert.equal(r.config.displayFrames,0);
  assert.equal(r.config.runs,3);
  assert.equal(r.config.continuous,false);
  assert.deepEqual(r.config.views,views);
  assert.equal(r.results.length,45);
  assert.equal(r.summary.length,15);
  for(const name of views) assert.equal(r.results.filter(x=>x.view===name).length,3);
  for(const t of r.results) {
    assert.deepEqual([t.width,t.height,t.msaa,t.resolution,t.reflections,t.reflectionScale,t.frames],
      [1920,1080,4,1,true,.5,2000]);
    assert.equal(t.simulationStepSeconds,1/120);
  }
}
const total=(rows,f)=>rows.reduce((s,x)=>s+f(x),0);
const rate=rows=>total(rows,x=>x.frames)/total(rows,x=>x.frames/x.fps);
const pct=(a,b)=>(a>b?'+':'')+((a/b-1)*100).toFixed(1)+'%';
const fixed=(x,d=1)=>x.toFixed(d);
const row=values=>'| '+values.join(' | ')+' |';
const lines=[
  '# Gelatin Ultra Water · Native Realism',
  '',
  'Windows x64 · RTX 3060 · 1920 × 1080 · 4× MSAA · 100% render scale · half-resolution reflections',
  '',
  'The Realism build averaged **'+fixed(rate(dx.results))+' FPS** on DirectX 12. The change was **'+pct(rate(dx.results),rate(web.results))+
    '** against the shipped web version and **'+pct(rate(dx.results),rate(original.results))+'** against original native DX12.',
  '',
  '| Build | FPS | Slowest trial | Worst GPU p99 (ms) | 200 FPS checks | Peak tracked MiB |',
  '| --- | ---: | --- | --- | ---: | ---: |'
];
for(const [name,r] of runs) {
  const slow=r.results.reduce((a,b)=>a.fps<b.fps?a:b);
  const worst=r.results.reduce((a,b)=>a.gpuMs.p99>b.gpuMs.p99?a:b);
  lines.push(row([name,fixed(rate(r.results)),fixed(slow.fps)+' · '+slow.view,
    fixed(worst.gpuMs.p99,3)+' · '+worst.view,r.summary.filter(x=>x.floor200==='pass').length+'/15',fixed(r.vram.peakBytes/1048576,2)]));
}
const wins=views.filter(v=>rate(dx.results.filter(t=>t.view===v))>rate(web.results.filter(t=>t.view===v))).length;
lines.push('', 'Realism DX12 was faster than web in **'+wins+' of 15 views**. Each view ran three times with 300 warm-up and 2,000 timed frames per run. Each build contributed 90,000 timed frames. Overall FPS divides all timed frames by total timed duration. GPU p99 is the worst 99th percentile from any individual trial. The 200 FPS check also requires GPU p99 at or below 5 ms and valid timing and readback data.',
  '', '## Throughput by scene','',
  '| View | Web FPS | Original DX12 FPS | Realism DX12 FPS | Change vs web | GPU p99 (ms) | GPU frames over 5 ms | Check |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |');
for(const v of views) {
  const [w,b,n]=[web,original,dx].map(r=>rate(r.results.filter(t=>t.view===v)));
  const s=dx.summary.find(x=>x.view===v);
  lines.push(row([v,fixed(w),fixed(b),fixed(n),pct(n,w),fixed(s.worstGpuP99Ms,3),s.gpuOver5Ms,s.floor200]));
}
if (vk) {
  const fps=(r,v)=>rate(r.results.filter(t=>t.view===v));
  const ahead=views.filter(v=>fps(vk,v)>fps(web,v)).length;
  lines.push('', '## Vulkan','',
    'Realism Vulkan was faster than web in **'+ahead+' of 15 views**. The overall change was **'+pct(rate(vk.results),rate(web.results))+
    '** against Chrome and **'+pct(rate(vk.results),rate(originalVK.results))+'** against original native Vulkan.',
    '', '| View | Original Vulkan FPS | Realism Vulkan FPS | Change vs web | GPU p99 (ms) | GPU frames over 5 ms | Check |',
    '| --- | ---: | ---: | ---: | ---: | ---: | --- |');
  for (const v of views) {
    const s=vk.summary.find(x=>x.view===v);
    lines.push(row([v,fixed(fps(originalVK,v)),fixed(fps(vk,v)),pct(fps(vk,v),fps(web,v)),fixed(s.worstGpuP99Ms,3),s.gpuOver5Ms,s.floor200]));
  }
}
lines.push('', '## Frame timing','',
  '| Build | GPU frames over 5 ms | Max GPU (ms) | Completion gaps over 5 ms | Max gap (ms) | Missing GPU samples | Dropped samples | Missed or failed readbacks |',
  '| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
for(const [label,{results:r}] of runs) {
  lines.push(row([label,total(r,t=>t.gpuOver5Ms),fixed(Math.max(...r.map(x=>x.gpuMs.max)),3),
    total(r,t=>t.completionGapsOver5Ms),fixed(Math.max(...r.map(x=>x.completionIntervalMs.max)),3),
    total(r,t=>t.missingGpuFrames),total(r,t=>t.gpuDroppedSamples),total(r,t=>t.readback.missed+t.readback.mapFailures)]));
}
lines.push('', 'An offscreen completion gap includes host scheduling effects. It is distinct from GPU time and from the interval between frames presented to a monitor. The measurements cannot establish zero visible hitches.',
  '', '## Where the added GPU time went', '',
  'These are differences in average DX12 time per frame against the original native player. Each pass covers several features. A change in one column cannot identify a single shader as the cause.',
  '', '| Scene | Opaque (ms) | Transparent (ms) | Custom passes (ms) |', '| --- | ---: | ---: | ---: |');
for (const v of ['Beach walk','Pier dive','Surf run','Underwater','Waterfall']) {
  const avg = (r,pass) => total(r.results.filter(t=>t.view===v),t=>t.gpuPasses[pass].mean)/3;
  lines.push(row([v,...['opaque','transparent','custom'].map(pass=>fixed(avg(dx,pass)-avg(original,pass),3))]));
}
lines.push('', 'Pier dive is the first place to profile the added material cost. DX12 logged '+dx.summary.find(s=>s.view==='Pier dive').gpuOver5Ms+' GPU frames over 5 ms in its 6,000 timed frames. The tracked peak rose by '+fixed((dx.vram.peakBytes-original.vram.peakBytes)/1048576,2)+' MiB. The memory counters cover resources the project tracks and exclude driver overhead.',
  '', '## Method and evidence','',
  'The previous web and original player measurements are from the same PC, earlier in the day. The Chrome benchmark rendered to a canvas and logged '+web.browserRun.visibilityChanges+' visibility change(s). The native player rendered offscreen. Background load and presentation paths can influence the comparison.',
  '', 'The player uses code-generated geometry and textures. Colour ramps and multi-scale contrast measurements come from eight AI-generated reference samples. No photographic maps, generated reference pixels or imported meshes are bundled. The visual target is subjective. Use [Compare.html](Compare.html) to inspect all 25 pairs, including Beach walk at frames 70 and 1020. Use [Starfish.png](Starfish.png) for the new close-up.',
  '', 'The browser result matches the archived release HTML. Its SHA-256 is `'+web.digest+'`.',
  '', '## Measurements', '');
for(const [label,r] of runs) lines.push('- '+label+' · '+r.createdAt+' · boot '+fixed(r.bootMs/1000,2)+' s');
if (existsSync(join(output,'vulkan-loader.log')) && readFileSync(join(output,'vulkan-loader.log'),'utf8').includes('EOSOverlayVkLayer')) {
  lines.push('', 'The Vulkan loader reported a missing Epic Online Services overlay manifest. The NVIDIA Vulkan device initialized and completed the runs. No system overlay settings were changed.');
}
if (existsSync(join(output,'presentation.log'))) {
  const test=readFileSync(join(output,'presentation.log'),'utf8').match(/Win32 swapchain frames (\d+) ([A-Za-z ]+) \d+/);
  if (test) lines.push('', 'The separate hidden Win32 DX12 test presented '+test[1]+' frames of '+test[2]+' through the swapchain. This checks that presentation works. It does not measure visible pacing.');
}
if (existsSync(join(output,'presentation-vulkan.log'))) {
  const test=readFileSync(join(output,'presentation-vulkan.log'),'utf8').match(/Win32 swapchain frames (\d+) ([A-Za-z ]+) \d+/);
  if (test) lines.push('', 'The Vulkan presentation test completed '+test[1]+' frames of '+test[2]+'.');
}
if (vk && existsSync(join(output,'vulkan-surf-rock.json'))) {
  const rerun=read(join(output,'vulkan-surf-rock.json'));
  const full=vk.results.filter(x=>x.view==='Surf rock'), solo=rerun.results;
  assert.equal(solo.length,3);
  assert.ok(solo.every(t=>t.frames===2000 && t.view==='Surf rock'));
  const worstGap=rows=>fixed(Math.max(...rows.map(t=>t.completionIntervalMs.max)),2);
  lines.push('', '## Surf rock repeat', '',
    'The longest Vulkan completion gap occurred on Surf rock. A separate [6,000-frame run](vulkan-surf-rock.json) is shown below. It is excluded from the main comparison.',
    '', '| Vulkan run | FPS | Worst GPU p99 (ms) | Max completion gap (ms) | Gaps over 5 ms |', '| --- | ---: | ---: | ---: | ---: |');
  for (const [name,rows] of [['During full test',full],['Isolated repeat',solo]]) {
    lines.push(row([name,fixed(rate(rows)),fixed(Math.max(...rows.map(t=>t.gpuMs.p99)),3),worstGap(rows),total(rows,t=>t.completionGapsOver5Ms)]));
  }
}
lines.push('', 'Original data folder `'+baseline.replaceAll('\\','/')+'`. New raw data is in [dx12-full.json](dx12-full.json)'+(vk?' and [vulkan-full.json](vulkan-full.json)':'')+'.',
  '', 'The material references are saved separately in [Geology.png](References/Geology.png) and [Organic.png](References/Organic.png). The in-engine frames in the viewer are direct PNG captures from the two players.', '');
writeFileSync(join(output,'Performance.md'),lines.join('\n'));
console.log(lines.slice(4,11).join('\n'));
console.log(lines.filter(l=>l.startsWith('| Realism')).slice(-2).join('\n'));
