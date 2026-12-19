// Benchmark one immutable standalone HTML. Captures use a separate page.
// node scripts/verify-photo.mjs <html> <output directory> [mode] [--serve]
import {openChrome,acquireGpuLock} from '@gelatin/engine/testing';
import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash,randomUUID} from 'node:crypto';
import {createServer} from 'node:http';
import {assertWaterVram} from '../src/engine/waterVram.js';
import {releaseScenes} from '../src/scene/showcaseTour.js';
import {validationErrors} from './verify-water.mjs';
import assert from 'node:assert/strict';
import {inspectionShots,islandShots,marineShots,flightShots} from './island/inspect.mjs';
import {prepareDepthReadback} from './island/probe.mjs';
import {caveViews} from './island/cave-scene.mjs';
import {world} from './island/cave-site.mjs';
import {continuous} from './island/continuous.mjs';
import {islandRoute} from './island/itinerary.mjs';
import {watershedAngles} from './island/watershed.mjs';

const [file,directory,...flags]=process.argv.slice(2);
const modes=['--full','--live','--stills','--close','--trace','--reverse','--depth','--macro','--macro-trace','--cave','--cave-live','--switches','--playback','--scan','--quality','--recheck'];
const drainageScan=flags.includes('--basin-scan'),drainageRun=flags.includes('--basin-run');
const repeat=flags.includes('--basin-repeat');
modes.push('--basin-scan','--basin-run','--basin-repeat');
const recheck=flags.includes('--recheck')||drainageRun;
const reversePace=flags.includes('--paced-reverse');
const paced=flags.includes('--paced')||reversePace;
const paceFile=reversePace?'browser-paced-reverse.json':'browser-paced.json';
const pacedViews=['Sea cave','Cave pool','Surf run','Pier dive'];
if(reversePace)pacedViews.reverse();
const pacedFrames=1200;
modes.push('--paced','--paced-reverse');
const spring=flags.includes('--spring'),basin=flags.includes('--watershed')||spring;
const coast=flags.includes('--coast')||basin,faces=flags.includes('--faces');
const marine=flags.includes('--marine'),reef=flags.includes('--reef'),lens=flags.includes('--lens');
const flight=flags.includes('--gulls');
modes.push('--coast','--faces','--marine','--reef','--lens','--gulls','--watershed','--spring');
const quality=flags.includes('--quality');
const scan=flags.includes('--scan')||drainageScan;
const playback=flags.includes('--playback')||recheck||repeat;
const switches=flags.includes('--switches');
if(!file||!directory||flags.some(f=>!['--serve',...modes].includes(f))||flags.filter(v=>modes.includes(v)).length>1)
  throw Error('Usage: node scripts/verify-photo.mjs <html> <directory> ['+modes.join(' | ')+'] [--serve]');
const probe=flags.includes('--depth');
const cave=flags.includes('--cave'),caveLive=flags.includes('--cave-live');
const survey=paced||flags.includes('--stills')||flags.includes('--close')||probe||cave||switches||coast||faces||marine||reef||lens||flight;
const trace=flags.includes('--trace')||flags.includes('--reverse')||flags.includes('--macro-trace')||recheck;
const macro=flags.includes('--macro')||flags.includes('--macro-trace')||caveLive||playback||scan||quality;
const full=flags.includes('--full'),live=flags.includes('--live')||trace||macro,external=survey||live||flags.includes('--serve');
const folder=resolve(directory), name=repeat?'browser-basin-repeat':drainageRun?'browser-basin-run':drainageScan?'browser-basin-scan':recheck?'browser-recheck':quality?'browser-live':scan?'browser-scan':playback?'browser-playback':trace?'browser-trace':caveLive?'browser-cave':macro?'browser-macro':live?'browser-live':full?'browser-full':'browser';
const html=await readFile(file);
const digest=createHash('sha256').update(html).digest('hex');
const options={displayFrames:live?600:0,samples:false,continuous:false,runs:full?3:1,warmup:full||live?300:30,frames:full||live?2000:180};
if(live)options.views=['Surf run','Pier dive','Jet ski chase','Beach walk'];
if(macro)options.views=['Grain ridge','Bubble front','Headwaters','Waterfall'];
if(caveLive)options.views=['Sea cave','Cave mouth','Cave pool'];
if(flags.includes('--reverse'))options.views.reverse();
const cavePhotos=Object.keys(caveViews).flatMap(view=>[60,145].map(n=>[view,n,'Cave/'+view.toLowerCase().replaceAll(' ','-')+'-'+String(n).padStart(4,'0')+'.png']));
const transitions=['Sea cave','Cave mouth','Cave pool','Grain ridge','Bubble front','Headwaters','Waterfall','Surf run','Pier dive','Jet ski chase','Beach walk'];
// A single profiled run in the exact same order as normal playback.
if(playback||quality)options.views=[...transitions,'Underwater','Reef squid','Staghorn garden','Gull flight'];
// Preserve normal playback data when investigating outliers. Retain
// individual submit intervals, callback entry times and any long tasks.
if(recheck)Object.assign(options,{samples:true,views:['Sea cave','Cave mouth','Cave pool','Bubble front','Surf run','Pier dive']});
// Short diagnostic for optimising expensive views. Keep separate from
// release reports, which also collect 600 display callbacks per view.
if(scan)Object.assign(options,{frames:500,warmup:100,displayFrames:0,
  views:['Surf run','Pier dive','Beach walk','Grain ridge','Bubble front','Sea cave','Cave pool','Cave mouth']});
if(drainageScan)options.views=['Waterfall','Headwaters','River',...Object.keys(watershedAngles),'Beach walk','Surf run','Pier dive','Sea cave','Aerial'];
if(drainageRun)Object.assign(options,{frames:1000,displayFrames:300,
  views:['Island spring','Crown detail','Waterfall','River','Gorge flight','River mouth','Forest slope','Beach walk','Surf run','Pier dive','Jet ski chase']});
// Repeat the two inland cameras without the diagnostic dispatch wrappers.
if(repeat)Object.assign(options,{views:['River','Waterfall'],displayFrames:1200});
const shots=switches||paced?[]:coast?islandShots():faces?[...islandShots(),...inspectionShots(releaseScenes,false).filter(([view])=>view==='Surf run'||view==='Pier dive'),...cavePhotos.filter(([,n])=>n===60)]:cave?cavePhotos:probe?inspectionShots(releaseScenes,false).filter(([view,n])=>
  (view==='Grain ridge'||view==='Grain reverse')&&n===60||
  (view==='Foam detail'||view==='Bubble front'||view==='Grain ridge'||view==='East wall')&&n===95||
  (view==='Headwaters'||view==='Waterfall')&&n===100):
  survey?inspectionShots(releaseScenes,flags.includes('--close')):full||live?[]:[['Beach walk',1,'Opening.png'],['Beach walk',70,'Beach.png'],['Surf rock',60,'Surf.png'],['Pier dive',310,'Pier.png']];
await mkdir(folder,{recursive:true});
if(flags.includes('--stills'))shots.push(...islandShots(),...marineShots(),...flightShots(),...cavePhotos);
if(flight)shots.splice(0,shots.length,...flightShots());
if(faces)shots.push(...flightShots());
if(basin){
  for(const [view,pose] of Object.entries(watershedAngles))
    shots.push([view,60,'Details/'+view.toLowerCase().replaceAll(' ','-')+'-0060.png',pose]);
  for(const view of ['Waterfall','River','Headwaters','Aerial','Beach walk','Surf run','Pier dive','Sea cave'])
    shots.push([view,60,view.toLowerCase().replaceAll(' ','-')+'-0060.png']);
  if(spring)shots.splice(0,shots.length,...shots.filter(([v])=>['Island spring','Spring overlook','Spring ledge','Crown detail','Mountain face','Forest slope','Gorge flight','Ridge line','Waterfall'].includes(v)));
}
if(marine||reef||lens){
  shots.length=0;
  shots.push(...marineShots());
  if(lens){
    const angles=[
      [[-1.2,.95,6.1],[.8,5.35,21.4],79],
      [[.92,.61,.62],[.4,6.56,20],78],
      [[3.11,1.36,4.67],[-1.03,6.25,21],81],
      [[-2.19,1.02,2.45],[.41,7.29,21],76],
      [[-.94,.65,-1.3],[.64,5.99,21],73],
      [[-2.2,.52,1.1],[.5,8.18,21],87],
    ];
    for(const [i,[eye,target,fov]] of angles.entries())
      shots.push(['Lens '+i,60,'Cave/lens'+i+'-0060.png',[world(eye),world(target)],fov]);
    shots.push(...cavePhotos.filter(([,n])=>n===60),['Underwater',100,'underwater-0100.png']);
  }
  if(reef)shots.push(...inspectionShots(releaseScenes,false).filter(([view])=>['Underwater','Coral shelf','Reef flank'].includes(view)),...islandShots(),...cavePhotos);
}
const folders=new Set(shots.map(s=>s[2].slice(0,s[2].lastIndexOf('/')+1)));
if(survey)for(const sub of folders)await mkdir(join(folder,sub),{recursive:true});

// In-page driver. Measurements are completed before any frame readback.
async function run(options,shots,survey,trace,probe,macro,transitions,playback,pace){
  const status=document.getElementById('status'),holder=document.getElementById('preview');
  const post=async(route,data)=>{
    const res=await fetch(route,{method:'POST',body:data instanceof Blob?data:JSON.stringify(data)});
    if(!res.ok)throw Error(await res.text());
  };
  const note=message=>{status.textContent=message;return post('stage',{message})};
  const errors=[];
  let changes=0,blurs=0;
  window.addEventListener('blur',()=>blurs++);
  document.addEventListener('visibilitychange',()=>changes++);
  async function start(profile) {
    const ratio=Math.min(devicePixelRatio,2);
    const frame=document.createElement('iframe');
    frame.width=Math.round(1920/ratio);
    frame.height=Math.round(1080/ratio);
    frame.style.transform='scale('+Math.min(innerWidth*.92/frame.width,innerHeight*.72/frame.height)+')';
    frame.src=pace?'release.html?desktop=1&inspect=1&view='+encodeURIComponent(pace.views[0]):
      'release.html?desktop=1&capture=1&clean=1&fixed=1'+(profile?'&profile=1':'')+(survey||macro?'&inspect=1':'');
    holder.replaceChildren(frame);
    const w=frame.contentWindow,deadline=performance.now()+180000;
    while(pace?!w.app:!w.app?.advance){
      const error=w.document.getElementById('startDetail')?.textContent;
      if(error)throw Error(error.slice(0,2000));
      if(performance.now()>deadline)throw Error('Timed out loading the standalone WebGPU app');
      await new Promise(r=>setTimeout(r,150));
    }
    w.addEventListener('error',e=>errors.push(e.message));
    w.addEventListener('unhandledrejection',e=>errors.push(String(e.reason)));
    const device=w.app.renderer.device;
    device.addEventListener('uncapturederror',e=>errors.push(e.error.message));
    const canvas=w.app.viewer.canvas;
    if(canvas.width!==1920||canvas.height!==1080)throw Error('Unexpected canvas size '+canvas.width+'x'+canvas.height);
    return w;
  }
  try {
    await note(survey?'Loading the WebGPU camera checks':'Loading the WebGPU benchmark');
    if(!navigator.gpu)throw Error('WebGPU is unavailable in this browser tab');
    const w=await start(!survey&&!playback);
    const device=w.app.renderer.device,info=device.adapterInfo??{};
    const gpu=[info.vendor,info.architecture,info.device,info.description].filter(Boolean).join(' ');
    if(!gpu||info.isFallbackAdapter||/swiftshader|llvmpipe|warp|basic render/i.test(gpu))throw Error('Hardware adapter required, got '+gpu);
    let result;
    if(!survey){
      const timestamps=device.features.has('timestamp-query');
      if(!timestamps&&!options.displayFrames)throw Error('GPU timestamps unavailable');
      await note('Running '+(options.runs*options.frames*(options.views??Object.keys(w.app.views)).length)+' frames on '+gpu+
        (options.displayFrames?' · Keep this tab visible for frame pacing':''));
      const initialVisibility=document.visibilityState, before=changes,blurStart=blurs,focused=document.hasFocus();
      if(options.displayFrames&&initialVisibility!=='visible')throw Error('Open this page in a visible tab');
      // Diagnostics only. Timestamp dispatch, submit and next callback
      // registration against the same clock, without changing the suite.
      const raf=w.requestAnimationFrame,queue=device.queue,submit=queue.submit;
      const dispatch=[],tasks=[];
      let row,observer;
      if(trace){
        w.requestAnimationFrame=function(fn){
          const requested=w.performance.now();
          return raf.call(w,stamp=>{
            const enter=w.performance.now();
            row={view:w.app.view,requested,stamp,enter,heap:w.performance.memory?.usedJSHeapSize};
            dispatch.push(row);
            fn(stamp);
          });
        };
        queue.submit=function(...args){
          const timed=row&&!row.submit;
          if(timed)row.submit=w.performance.now();
          submit.apply(this,args);
          if(timed)row.returned=w.performance.now();
        };
        if(w.PerformanceObserver?.supportedEntryTypes.includes('longtask')){
          observer=new w.PerformanceObserver(list=>{
            for(const e of list.getEntries())tasks.push([e.startTime,e.duration]);
          });
          observer.observe({type:'longtask'});
        }
      }
      try{result=await w.runWaterSuite(options);}
      finally{if(trace){observer?.disconnect();w.requestAnimationFrame=raf;queue.submit=submit;}}
      if(trace)result.dispatchTrace={dispatch,tasks};
      // An inspection-enabled build also registers its cameras in capture
      // mode, even with no explicit inspect flag on the benchmark URL.
      result.inspectionViews=Object.keys(w.app.views);
      if(!options.displayFrames)result.displaySource='Browser canvas, no display samples';
      result.browserRun={gpu,timestamps,playback,userAgent:navigator.userAgent,initialVisibility,visibilityChanges:changes-before,
        focused,blurs:blurs-blurStart,dpr:devicePixelRatio,errors,isolated:crossOriginIsolated};
      await post('report',result);
      holder.replaceChildren();
    }
    const frames=[];
    if(pace){
      const sample=await continuous(w,holder,note,pace.views,pace.count);
      await post('paced',{...sample,gpu,changes,blurs,errors});
    }
    if(transitions){
      // Use the regular desktop startup path. Include a GPU fence and
      // readback retirement on each cut, without any PNG capture cost.
      const cuts=[];
      await w.app.advance(0);
      for(let cycle=0;cycle<3;cycle++)for(const view of transitions){
        await new Promise(resolve=>w.requestAnimationFrame(resolve));
        const start=performance.now();
        w.app.setView(view);
        const selected=performance.now(),state=await w.app.advance(1);
        const ready=performance.now();
        if(state.view!==view||state.missed||state.mapFailures)throw Error('Failed switch to '+view);
        cuts.push({cycle,view,selectionMs:selected-start,firstFrameMs:ready-selected,totalMs:ready-start});
      }
      await post('cuts',{cuts,errors,changes,blurs,gpu});
    }
    if(shots.length) {
      await note('Checking '+shots.length+' frames on '+gpu);
      const page=survey?w:await start(false),app=page.app;
      await app.advance(0);
      const buffer=new OffscreenCanvas(1920,1080),ctx=buffer.getContext('2d',{willReadFrequently:true});
      const queue=app.renderer.device.queue,submit=queue.submit;
      let last=null,previous=0;
      for(const [view,count,file,pose,fov] of shots) {
        const legacyPose=pose&&!Object.hasOwn(app.views,view);
        const actual=fov?'Sea cave':legacyPose?(['Reef squid','Reef fish','Staghorn garden','Fan garden','Reef arch','Blue tang','Butterflyfish'].includes(view)?'Underwater':'Dry strand'):view;
        if(last!==view){
          app.setView(actual);
          if(fov)app.controls.fovY=fov*Math.PI/180;
          if(legacyPose)app.controls.lookAt(...pose);
          last=view;previous=0;
        }
        status.textContent='Checking '+view+' · '+(frames.length+1)+' / '+shots.length;
        if(count>previous+1)await app.advance(count-previous-1);
        previous=count;
        // Preserve the swapchain texture in the submission task before
        // WebGPU clears it on presentation. No capture hooks run in timings.
        let submissions=0,state;
        const readDepth=probe&&pose?prepareDepthReadback(app):null;
        queue.submit=function(...args){
          submit.apply(this,args);
          ctx.drawImage(app.viewer.canvas,0,0);
          submissions++;
        };
        try { state=await app.advance(1); } finally { queue.submit=submit; }
        if(submissions!==1||state.view!==actual||state.missed||state.mapFailures)
          throw Error('Invalid frame '+file);
        if(pose&&state.eye.some((v,i)=>Math.abs(v-pose[0][i])>.005))
          throw Error('Camera moved away from requested position for '+file);
        if(readDepth)await readDepth(post,file);
        const data=ctx.getImageData(0,0,1920,1080).data;
        let lo=255,hi=0;
        for(let j=0;j<data.length;j+=4*251){
          const y=.2126*data[j]+.7152*data[j+1]+.0722*data[j+2];lo=Math.min(lo,y);hi=Math.max(hi,y);
        }
        if(hi-lo<2)throw Error('Blank capture '+file);
        await post(file,await buffer.convertToBlob({type:'image/png'}));
        frames.push({file,frame:count,...state,view,lumaRange:hi-lo});
      }
    }
    if(errors.length)throw Error(errors.join(' | '));
    status.textContent='Complete. Reports saved locally.';
    if(options.displayFrames){
      holder.textContent='Per '+options.displayFrames+' callbacks in each scene\n\n'+result.results.map(x=>x.view+'   '+x.fps.toFixed(1)+' FPS uncapped   '+
        (1000/x.displayIntervalMs.mean).toFixed(1)+' Hz   '+x.displayLateFrames+' late timestamps   '+x.lateArrivals+' late arrivals').join('\n');
      if(!result.browserRun.focused||result.browserRun.blurs)holder.textContent+='\n\nFocus changed. Repeat with the tab in focus.';
      holder.style.whiteSpace='pre-wrap';
    }
    await post('complete',{frames});
  } catch(error) {
    status.textContent='Stopped. '+error.message;
    await post('failed',{message:String(error.stack||error),errors}).catch(()=>{});
  }
}

function validate(report) {
  assert.equal(report.native1080pSettings,true);
  const publicViews=[...releaseScenes,'Sea cave'];
  const registered=report.inspectionViews;
  assert.deepEqual(registered.slice(0,publicViews.length),publicViews);
  if(macro||registered.length!==publicViews.length){
    const expected=islandRoute().map(row=>row[1]).filter(Boolean);
    assert.deepEqual([...registered].sort(),expected.sort(),'Unexpected inspection camera set');
  }
  const views=options.views??registered;
  assert.deepEqual(report.config.views,views);
  for(const [k,v] of Object.entries(options))assert.deepEqual(report.config[k],v,k);
  assert.equal(report.summary.length,views.length);
  assert.equal(report.results.length,views.length*options.runs);
  assert.deepEqual(report.browserRun.errors,[]);
  if(live){
    assert.equal(report.browserRun.initialVisibility,'visible');
    assert.equal(report.browserRun.visibilityChanges,0,'Tab visibility changed during the run');
  }
  for(const v of views)assert.equal(report.results.filter(x=>x.view===v).length,options.runs);
  for(const x of report.results){
    assert.deepEqual([x.width,x.height,x.msaa,x.resolution,x.reflections,x.reflectionScale,x.frames,x.simulationStepSeconds],
      [1920,1080,4,1,true,.5,options.frames,1/120]);
    assert.ok(Number.isFinite(x.fps)&&x.fps>0);
    if(!live||report.browserRun.timestamps){
      assert.ok(Number.isFinite(x.gpuMs.p99));
      assert.equal(x.missingGpuFrames+x.gpuDroppedSamples,0);
    }
    assert.equal(x.readback.missed+x.readback.mapFailures,0);
    if(live&&options.displayFrames){
      assert.equal(x.displayIntervalMs.count,options.displayFrames);
      assert.equal(x.arrivalMs.count,options.displayFrames);
      assert.equal(x.displayReadback.missed+x.displayReadback.mapFailures,0);
    }
  }
  assert.ok(views.every(view=>registered.includes(view)));
  assertWaterVram(report.vram,registered);
}
const page=`<!doctype html><meta charset="utf-8"><title>Ultra Water Photo</title>
<style>body{background:#081c27;color:#cdfafa;font:18px system-ui;margin:4vw;overflow:hidden}iframe{transform-origin:top left;border:0;pointer-events:none}</style>
<h1>Ultra Water Photo</h1><p id="status">Checking the browser</p><div id="preview"></div>
<script type="module">${probe?prepareDepthReadback.toString():''}
${paced?continuous.toString():''}
(${run})(${JSON.stringify(options)},${JSON.stringify(shots)},${survey},${trace},${probe},${macro},${JSON.stringify(switches?transitions:null)},${playback},${JSON.stringify(paced?{views:pacedViews,count:pacedFrames}:null)})</script>`;
const prefix='/'+randomUUID()+'/';
let origin,browser,lock,timer,report;
const images=new Set(shots.map(s=>s[2]));
const depths=new Set(probe?shots.filter(s=>s[3]).flatMap(s=>[s[2]+'.opaque',s[2]+'.surface']):[]);
const finish=Promise.withResolvers();
const server=createServer(async(req,res)=>{
  const reply=(status,body='',type='text/plain')=>{
    res.writeHead(status,{'Content-Type':type+'; charset=utf-8','Cache-Control':'no-store'});res.end(body);
  };
  if(req.headers.host!==origin?.slice(7))return reply(403);
  if(req.url==='/favicon.ico')return reply(204);
  if(req.url==='/__empty.html')return reply(200,'<!doctype html>','text/html');
  if(!req.url.startsWith(prefix))return reply(404);
  const route=req.url.slice(prefix.length).split('?')[0];
  if(req.method==='GET'&&['','release.html'].includes(route))return reply(200,route?html:page,'text/html');
  if(req.method!=='POST'||req.headers.origin!==origin)return reply(403);
  try {
    const chunks=[];let n=0;
    for await(const c of req){if((n+=c.length)>12*1024*1024)throw Error('Report too large');chunks.push(c)}
    const body=Buffer.concat(chunks);
    if(depths.has(route)){
      assert.equal(body.byteLength,1920*1080*4);
      await writeFile(join(folder,route),body);
      depths.delete(route);return reply(200);
    }
    if(images.has(route)){
      assert.deepEqual([body.readUInt32BE(0),body.readUInt32BE(16),body.readUInt32BE(20)],[0x89504e47,1920,1080]);
      await writeFile(join(folder,route),body);
      images.delete(route);console.log(route,n,'bytes');return reply(200);
    }
    const data=JSON.parse(body.toString());
    if(route==='failed')throw Error(String(data.message).slice(0,4000));
    if(route==='stage'){console.log(data.message);return reply(200)}
    if(route==='report'){
      report={...data,digest};
      validate(report);
      await writeFile(join(folder,name+'.json'),JSON.stringify(report,null,2));
      const frames=report.results.reduce((s,t)=>s+t.frames,0);
      console.log((frames/report.results.reduce((s,t)=>s+t.frames/t.fps,0)).toFixed(2),'FPS',report.vram.peakMB,'MiB');
      return reply(200);
    }
    if(route==='paced'&&paced){
      assert.equal(data.changes+data.blurs,0);
      assert.ok(data.focused);
      assert.deepEqual(data.errors,[]);
      assert.deepEqual(data.segments.map(s=>s.view),[...pacedViews,'Idle']);
      for(const s of data.segments){
        const idle=s.view==='Idle';
        assert.equal(s.rows.length,pacedFrames*(idle?pacedViews.length:1));
        if(!idle){
          const {resolution,msaa,reflections,reflectionScale,autoResolution}=s.quality;
          assert.deepEqual([s.width,s.height,resolution,msaa,reflections,reflectionScale,autoResolution],[1920,1080,1,4,true,.5,false]);
          assert.equal(s.missed+s.mapFailures,0);
          assert.equal(s.submissions,s.rows.length);
        }
        const ms=s.rows.map(r=>r[0]).sort((a,b)=>a-b);
        const limit=1.5*Math.min(1000/60,ms[Math.floor(ms.length/2)]);
        s.limitMs=limit;
        for(const [i,key] of ['timestamp','arrival','submission'].entries()){
          if(idle&&i===2)continue;
          const values=s.rows.map(r=>r[i]).sort((a,b)=>a-b);
          assert.ok(values.every(x=>Number.isFinite(x)&&x>=0));
          s[key]={late:values.filter(t=>t>limit).length,max:values.at(-1),p99:values[Math.floor(.99*values.length)]};
        }
        console.log(s.view,s.timestamp.late,s.arrival.late,s.submission?.late);
      }
      await writeFile(join(folder,paceFile),JSON.stringify({digest,...data}));
      return reply(200);
    }
    if(route==='cuts'&&switches){
      assert.equal(data.changes,0);
      assert.deepEqual(data.errors,[]);
      assert.deepEqual(data.cuts.map(t=>t.view),[...transitions,...transitions,...transitions]);
      await writeFile(join(folder,'browser-switches.json'),JSON.stringify({digest,...data},null,2));
      return reply(200);
    }
    if(route!=='complete')return reply(404);
    assert.ok(report||survey);
    assert.equal(images.size,0);
    assert.equal(depths.size,0);
    assert.equal(data.frames.length,shots.length);
    if(survey){
      for(const dir of folders){
        const subset=data.frames.filter(x=>dir?x.file.startsWith(dir):!x.file.includes('/'))
          .map(x=>({...x,file:x.file.slice(dir.length)}));
        await writeFile(join(folder,dir,'captures.json'),JSON.stringify({host:'Browser WebGPU',htmlSha256:digest,inspect:true,shots:subset},null,2));
      }
    }else if(shots.length)await writeFile(join(folder,'captures.json'),JSON.stringify({digest,shots:data.frames},null,2));
    reply(200);finish.resolve();
  }catch(e){reply(400,e.message.slice(0,800));finish.reject(e)}
});
try{
  const lockLabel='Ultra Water Photo WebGPU';
  if(external)lock=await acquireGpuLock({label:lockLabel});
  else browser=await openChrome({width:1920,height:1080,dpr:1,lockLabel,developerFeatures:true,
    extraArgs:['--noerrdialogs','--disable-crash-reporter','--disable-breakpad']});
  await new Promise((ok,bad)=>{server.once('error',bad);server.listen(0,'127.0.0.1',ok)});
  origin='http://127.0.0.1:'+server.address().port;
  console.log(origin+prefix);
  timer=setTimeout(()=>finish.reject(Error('Browser test timed out')),25*60*1000);
  if(browser)await browser.goto(origin+prefix);
  await finish.promise;
  if(browser&&validationErrors(browser.logs).length)throw Error('Browser validation errors. Check the load log.');
  console.log('Verified',join(folder,paced?paceFile:switches?'browser-switches.json':cave?'Cave/captures.json':survey?'captures.json':name+'.json'));
} catch(e){
  process.exitCode=1;
  console.error(e.message);
  await writeFile(join(folder,name+'-load.json'),JSON.stringify({digest,error:e.message,logs:browser?.logs??[]},null,2));
  if(report)await writeFile(join(folder,name+'-failed.json'),JSON.stringify({...report,error:e.message},null,2));
} finally{
  clearTimeout(timer);
  server.close();
  try{await browser?.close()}finally{lock?.release()}
}
