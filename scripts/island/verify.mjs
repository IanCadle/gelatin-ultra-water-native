// node scripts/island/verify.mjs preview/Ultra-Water.html preview/WaterReview
//   [--quick | --bench | --full | --video | --mobile] [--backend=dx12] [--check]
//   [--inspect --views="Boulder wash,Pier landing"] [--frames=30,60]
//   --flight [--quick] [--frames=120,240,...] for sheets, or --flight --video.
//   --flight --video --film60 records every tick of the live route via NVENC.
//   --route-fps measures the same route uncapped, without encoding or snapshots.
//   --start-at=192 rotates a full lap to begin at the pier. Match both passes.
//   --flight --stills --frames=1,120,... exports full-resolution reference PNGs.
//   Frame numbers are at 60 Hz. Quick seeks only exercise the last two ticks.
//   For benchmarks use a single --frames=N and optionally --warmup=N --runs=N.
// Runs the exact standalone browser module and embedded material bytes. The
// test host supplies a simulated DOM and a headless Dawn device. GPU times
// exclude browser compositing, presentation, and input handling.
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,unlinkSync,mkdirSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {parseArgs} from 'node:util';
import {spawn} from 'node:child_process';
import {Script} from 'node:vm';
import {installScene} from '../../native/scene.mjs';
import {poses as grainViews} from './inspect.mjs';

const flag={type:'boolean'},value={type:'string'};
const {positionals,values:opts}=parseArgs({allowPositionals:true,options:{
  quick:flag,bench:flag,full:flag,video:flag,mobile:flag,check:flag,inspect:flag,backend:value,
  flight:flag,film60:flag,'route-fps':flag,'start-at':value,stills:flag,views:value,frames:value,warmup:value,runs:value,
}});
assert.ok(positionals.length<=2,'Expected the HTML and output directory');
const [input='preview/Ultra-Water.html',folder='preview/WaterReview']=positionals;
const modes=['quick','bench','full','video','mobile','route-fps'].filter(k=>opts[k]);
assert.ok(modes.length<=1,'Select a single test mode');
const mode=modes[0]??'capture',timed=!!(opts.bench||opts.full);
const film=!!opts.film60;
const routeFps=!!opts['route-fps'];
const startAt=Number(opts['start-at']??0);
assert.ok(Number.isSafeInteger(startAt)&&startAt>=0&&startAt<396&&(!startAt||opts.flight||routeFps),
  '--start-at expects a whole second within the flight');
if(opts.stills)assert.ok(opts.flight&&opts.frames&&!opts.video,'Use --stills with --flight and --frames');
if(routeFps){
  assert.ok(!opts.views&&!opts.frames&&!opts.runs&&!opts.warmup,'--route-fps covers the full drone flight once');
  opts.inspect=true;
}
if(film)assert.ok(opts.flight&&opts.video,'Use --film60 with --flight --video');
if(opts.flight){
  assert.ok(!timed&&!opts.mobile&&!opts.views&&!(opts.video&&opts.frames),'Use --flight with --quick, --frames or --video');
  opts.inspect=true;
}
const backend=opts.backend??(opts.mobile?'vulkan':'dx12');
assert.ok(['dx12','vulkan'].includes(backend));
const out=resolve(folder);
const build=resolve('.vite/native-build');
const html=readFileSync(input,'utf8');
const digest=createHash('sha256').update(html).digest('hex');
let module=html.match(/<script type="module">([\s\S]+?)<\/script>/)?.[1];
const materials=html.match(/id="water-materials">([\w+/=]+)<\/script>/)?.[1];
assert.ok(module&&materials,'Expected one standalone web module and its materials');
const name='water-web-'+randomUUID();
const file=ext=>join(build,name+'.'+ext);
const read=path=>readFileSync(path,'utf8').replaceAll('\r\n','\n');
// Reuse the existing test-host DOM shim independently from its benchmark
// comparisons. Nothing here enters the Vite build or changes the runtime.
const controls=read('native/photo/compare-hosts.mjs').match(/function installControls\(scene, plates\) \{[\s\S]*?\n\}/)?.[0];
assert.ok(controls?.includes('water-materials'),'Update the test DOM adapter');
const gpu=read('native/webgpu.mjs').replace('export function installGpu','function installGpu');
let player=read('native/player.cjs');
function edit(from,to){
  assert.equal(player.split(from).length,2,from);
  player=player.replace(from,()=>to);
}
const host='Standalone WebGPU module on Dawn with simulated DOM';
const trial=['Surf run','Pier dive','Jet ski chase'];
// Keep the longer tracking shots intact and interleave shorter shore,
// open ocean and inland views. The same list drives the default stills.
const seconds={
  'Beach walk':9,Breakers:3,Lagoon:3,'Jet ski chase':10,'Surf run':9,
  'Surf rock':3,'Pier dive':10,Underwater:3,Flotsam:3,'Open ocean':3,
  Headwaters:3,Waterfall:3,River:3,Aerial:3,...(opts.video?{'Sea cave':6}:{}),'Golden hour':4,
};
const views=Object.keys(seconds);
const selected=opts.views?.split(',').map(v=>v.trim()).filter(Boolean);
if(selected) assert.ok(selected.length>0&&new Set(selected).size===selected.length&&
  selected.every(v=>/^[a-z0-9 -]+$/i.test(v)),'Expected distinct view names');
const frames=opts.frames?.split(',').map(Number);
if(frames)assert.ok(frames.length&&frames.every((n,i)=>Number.isSafeInteger(n)&&n>0&&(i===0||n>frames[i-1])),'Use increasing positive frame numbers');
if(timed&&frames)assert.equal(frames.length,1);
const waterFrames=[72,95,195,335,405];
const targets={
  'Beach walk':[1,70,340,1020],
  'Jet ski chase':waterFrames,'Surf run':waterFrames,'Pier dive':[30,85,180,310,534],
  'Surf rock':[60,123,192,257],
};
const schedule=opts.flight?{'Beach walk':frames??[]}:Object.fromEntries((selected??(opts.quick?trial:views)).map(view=>[
  view,opts.video?Array.from({length:30*(seconds[view]??4)},(_,i)=>2*i+1):frames??(opts.quick?[1]:targets[view]??[1,100])
]));
const meta={host,htmlSha256:digest,mode,inspect:!!opts.inspect,flight:opts.flight,startAt};
// QA only. Reuse the dry strand lighting and camera controls at a
// shorter distance. Neither the public view list nor the bundle changes.
const poses=opts.inspect&&!opts.video&&!timed?grainViews:{};
if(opts.inspect||opts.mobile) edit('const host = { width',`
  ${opts.inspect?"query.set('inspect','1');":''}
  ${opts.mobile?"query.delete('desktop');query.set('mobile','1');query.set('memoryCheck','1');":''}
  const host = { width`);
edit('await bootWater();',`
  installControls(scene,fs.readFileSync(path.join(__dirname,'${name}.base64'),'utf8'));
  await import('./${name}.mjs');
  ${opts.mobile?'running=false;return;':''}`);
edit('main().catch(', 'main().then(()=>process.stdout.write("",()=>process.exit(0))).catch(');
const measured=selected??(opts.full?null:trial);
edit('if (args.view) options.views = [args.view];',
     'options.views = '+(measured?JSON.stringify(measured):'Object.keys(app.views)')+';');
edit("report.host = {name:'Ultra Water Windows x64', backend, adapter, node:process.version};",
     `report.host = {name:${JSON.stringify(host)},backend,adapter,node:process.version};
    report.htmlSha256='${digest}';
    report.availableViews=Object.keys(app.views);`);
edit('for (const view of Object.keys(app.views)) {',`const schedule=${JSON.stringify(schedule)};
    const poses=${JSON.stringify(poses)};
    for (const view of Object.keys(schedule)) {
      const pose=Object.hasOwn(poses,view)?poses[view]:null;
      const legacyPose=pose&&!Object.hasOwn(app.views,view);
      const actual=legacyPose?'Dry strand':view;
      if(!Object.hasOwn(app.views,actual))throw Error('Missing '+view+'. Available '+Object.keys(app.views).join(', '));`);
edit('app.setView(view);\n      let previous = 0;',`app.setView(actual);
      if(legacyPose)app.controls.lookAt(...pose);
      let previous = 0;`);
edit('for (const frame of targets[view] ?? [60]) {','for (const frame of schedule[view]) {');
edit('if (result.view !== view || result.mapFailures)', 'if(pose&&result.view===actual)result.view=view;\n        if (result.view !== view || result.missed || result.mapFailures)');
const sheets=opts.flight&&!opts.video&&!routeFps&&!opts.stills,encode=sheets||opts.video;
const step=film?1:opts.video?2:120;
if(routeFps){
  // Use the application's rolling completion fences. Only the benchmark
  // warm-up and simulation step differ from the normal runBenchmark call.
  // Run warm-up separately so sample zero always matches movie frame one.
  const hook=',30,.005)';
  assert.equal(module.split(hook).length,2,'Check runBenchmark warmup and step');
  module=module.replace(hook,',0,1/60)');
  edit('await app.advance(0);',`await app.advance(0);
    const d=app.director;
    if(!(d?.duration>0))throw Error('Flight director unavailable');
    const n=Math.round(d.duration*60);
    d.start(${startAt});
    await window.runBenchmark(120);
    d.start(${startAt});
    const report=await window.runBenchmark(n);
    const error=Math.abs(d.time-${startAt});
    if(!d.playing||Math.min(error,d.duration-error)>.001||report.simulationStepSeconds!==1/60||
       report.frames!==n||report.samples.length!==n||report.readError)throw Error('Incomplete drone replay');
    const {ms,fps,readback,width,height,resolution,msaa,reflections,reflectionScale}=report;
    if(width!==1920||height!==1080||resolution!==1||msaa!==4||!reflections||
       reflectionScale!==.5||app.quality.autoResolution)throw Error('Drone replay quality changed');
    const intervals=report.samples.map(s=>s.completionIntervalMs);
    // The first observation has no predecessor. Recover start-to-first
    // from the same timer's total span, including initial pipeline fill.
    if(intervals[0]!==null)throw Error('Unexpected completion interval format');
    intervals[0]=ms*n-intervals.slice(1).reduce((a,b)=>a+b,0);
    fs.writeFileSync(path.join(folder,'route-fps.json'),JSON.stringify({
      ...${JSON.stringify(meta)},adapter,backend,frames:n,elapsed:n/60,duration:d.duration,endTime:d.time,
      width,height,resolution,msaa,reflections,reflectionScale,ms,fps,readback,intervals
    }));
    running=false;
    return;`);
}else if(opts.flight){
  edit('app.setView(actual);',`const d=app.director;
      if(!(d?.duration>0))throw Error('Flight director unavailable');
      if(!schedule[view].length)schedule[view]=Array.from({length:Math.ceil(d.duration*60/${step})},(_,i)=>${film?1:2}+i*${step});
      ${opts.quick?'':'d.start('+startAt+');'}`);
  edit('const result = await app.advance(frame - previous);',`
        ${opts.quick?'d.start('+startAt+'+Math.max(0,frame-2)/60);':''}
        const result=await app.advance(${opts.quick?'Math.min(2,frame)':'frame-previous'});
        Object.assign(result,{frame,chapter:d.chapter,time:d.time});
        ${film?`result.waterHeight=app.camWater();
        if(app.pilot){
          const {speed,throttle,waterSpeed,contact,body}=app.pilot;
          result.boat={speed,throttle,waterSpeed,contact,body:{pos:Array.from(body.pos)}};
        }`:''}
        const delta=Math.abs(d.time-(${startAt}+frame/60)%d.duration);
        if(!d.chapter||!(Math.min(delta,Math.abs(delta-d.duration))<.001))throw Error('Flight clock mismatch at '+frame+' got '+d.time);`);
}
const movie=film?'Ultra-Water-Drone-Flight.mp4':opts.flight?'Flight.mp4':'Water.mp4';
const json=sheets?(opts.quick?'flight-quick.json':'flight.json'):opts.video?movie.replace('.mp4','.json'):opts.quick?'quick.json':'captures.json';
if(encode){
  // Feed the original sample times to drawtext, then restore consecutive
  // timestamps so the last partial sheet flushes without duplicated tiles.
  const pts=sheets&&frames?frames.map((f,i)=>i?(f-frames[i-1])+'*gte(N,'+i+')':f).join('+'):'2+120*N';
  const filter="scale=300:169:flags=lanczos,format=rgb24,setsar=1,settb=1/60,setpts='"+pts+"',"+
    String.raw`drawtext=fontfile='C\:/Windows/Fonts/arial.ttf':text='%{pts\:flt}s':fontsize=13:fontcolor=white:box=1:boxcolor=black@0.7:boxborderw=3:x=6:y=6,`+
    'settb=1/30,setpts=N,tile=4x5';
  const codec=sheets?['-vf',filter,'-q:v','2','-pix_fmt','yuvj444p']:
    film?['-vf','scale=out_range=tv:out_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=yuv420p,setsar=1',
      '-c:v','h264_nvenc','-preset','p6','-tune','hq','-rc','vbr','-cq','13','-b:v','0',
      '-maxrate','68M','-bufsize','136M','-profile:v','high','-g','120','-bf','3',
      '-spatial-aq','1','-temporal-aq','1','-rc-lookahead','30',
      '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
      '-metadata','title=Gelatin | Ultra Water | Island Flight','-movflags','+faststart']:
    ['-c:v','libx264','-preset','veryfast','-crf','15','-pix_fmt','yuv420p','-movflags','+faststart'];
  edit('const shots = [];',`const shots = [];
    const {once}=require('node:events');
    const enc=require('node:child_process').spawn('ffmpeg',[
      '-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgba','-s','1920x1080','-framerate','${film?60:30}',
      '-i','pipe:0','-an',...${JSON.stringify(codec)},path.join(folder,'${sheets?'Flight-%02d.jpg':film?'Flight-picture.mp4':movie}')],{stdio:['pipe','inherit','inherit'],windowsHide:true});
    const closed=once(enc,'close');`);
  edit('fs.writeFileSync(path.join(folder, file), png(result.width, result.height, addon.snapshot()));',
       `if(result.width!==1920||result.height!==1080) throw Error('Unexpected video resolution');
        if(!enc.stdin.write(addon.snapshot()))await once(enc.stdin,'drain');`);
  edit('console.log(file, result.triangles);',opts.flight?"if(shots.length%"+(sheets?20:300)+"===1)console.log(frame,d.chapter);":"if(frame%60===1) console.log(view,frame);");
  edit('shots.push({file, frames: frame - previous, ...result});','shots.push({index:shots.length, frames: frame - previous, ...result});');
}
edit("fs.writeFileSync(path.join(folder, 'captures.json'), JSON.stringify({backend, adapter, shots},null,2));",
     `${encode?"enc.stdin.end();const [status]=await closed;if(status!==0)throw Error('FFmpeg failed '+status);":''}
     fs.writeFileSync(path.join(folder,'${json}'),JSON.stringify({...${JSON.stringify(meta)},${opts.flight?'duration:app.director.duration,':''}backend,adapter,shots},null,2));`);
const src=[gpu,installScene.toString(),controls,player].join('\n');
new Script(src);
const executable=join(build,'node.exe');
for(const file of [executable,join(build,'ultra.node')]) assert.ok(existsSync(file),'Missing Dawn test dependency '+file);
const reportName=opts.full?'full.json':'bench.json';
const args=timed?['--benchmark','--warmup',opts.warmup??'300','--frames',opts.frames??'2000',
  '--runs',opts.runs??(opts.full?'3':'1'),'--out',join(out,reportName)]:
  opts.mobile?['--capture','--width','1280','--height','720','--frames','1']:['--review','--out',out];
console.log(host,'·',mode,'·',backend,'·',digest);
if(opts.check){
  console.log('Verified standalone HTML and capture hooks. No GPU work requested.');
}else{
  mkdirSync(out,{recursive:true});
  const saved=[];
  try{
    for(const [ext,data] of [['base64',materials],['mjs',module],['cjs',src]]){
      writeFileSync(file(ext),data,{flag:'wx'});
      saved.push(file(ext));
    }
    const child=spawn(executable,[file('cjs'),'--backend',backend,...args],{windowsHide:true,stdio:['ignore','pipe','pipe']});
    let log='',err='';
    child.stdout.on('data',b=>{log+=b;process.stdout.write(b);});
    child.stderr.on('data',b=>{err+=b;process.stderr.write(b);});
    const status=await new Promise((ok,fail)=>{child.on('error',fail);child.on('close',ok)});
    assert.equal(status,0,'Failed '+mode+' run');
    assert.doesNotMatch(err,/webgpu validation|validation error|device lost/i);
    if(opts.mobile){
      const start=log.indexOf('VRAM check passed');
      assert.ok(start>=0&&log.slice(start).includes('mobile'),'Missing mobile validation result');
      writeFileSync(join(out,'mobile.json'),JSON.stringify({...meta,backend,result:log.slice(start).trim()},null,2));
    }else{
      const result=JSON.parse(read(join(out,routeFps?'route-fps.json':timed?reportName:json)));
      assert.equal(result.htmlSha256,digest,'Stale results');
      if(routeFps){
        assert.equal(result.intervals.length,result.duration*60);
        assert.ok(result.intervals.every(n=>Number.isFinite(n)&&n>=0),'Invalid completion intervals');
        assert.ok(Math.abs(result.fps-1000*result.frames/result.intervals.reduce((a,b)=>a+b,0))<.001);
        assert.equal(result.readback.missed+result.readback.mapFailures,0);
        console.log('Uncapped flight replay',result.frames,'frames',result.fps.toFixed(2),'FPS');
      }else if(timed){
        assert.equal(result.native1080pSettings,true,'Quality differs from full 1080p, 4x MSAA, 0.5x reflections');
        assert.deepEqual(result.config.views,measured??result.availableViews);
        const {runs,frames,warmup}=result.config;
        assert.equal(runs,Number(opts.runs??(opts.full?3:1)));
        assert.equal(frames,Number(opts.frames??2000));
        assert.equal(warmup,Number(opts.warmup??300));
        assert.equal(result.results.length,result.config.views.length*runs);
        for(const [index,t] of result.results.entries()){
          assert.equal(t.view,result.config.views[Math.floor(index/runs)]);
          assert.equal(t.run,index%runs+1);
          assert.equal(t.frames,frames);
          assert.equal(t.gpuMs?.count,frames,'Incomplete GPU timing data for '+t.view);
          assert.ok(!t.readError,'GPU readback failed for '+t.view);
          assert.equal(t.readback.mapFailures+t.readback.missed+t.gpuDroppedSamples+t.missingGpuFrames,0);
        }
      }else{
        assert.equal(result.shots.length,opts.flight&&!frames?Math.ceil(result.duration*60/step):Object.values(schedule).reduce((n,s)=>n+s.length,0));
        if(film)assert.ok(result.shots.every((s,i)=>s.frame===i+1&&s.frames===1&&s.quality.msaa===4&&
          s.quality.resolution===1&&s.quality.reflections&&s.quality.reflectionScale===.5&&!s.quality.autoResolution),
          'Incomplete flight or render quality changed');
        if(film){
          const {finishFlight}=await import('./audio/mixdown.mjs');
          finishFlight(result.shots,out,movie);
        }
        if(opts.video)assert.ok(existsSync(join(out,movie)));
        if(sheets)for(let i=1;i<=Math.ceil(result.shots.length/20);i++)
          assert.ok(existsSync(join(out,'Flight-'+String(i).padStart(2,'0')+'.jpg')),'Missing sheet '+i);
      }
    }
  }finally{
    for(const f of saved)unlinkSync(f);
  }
}
