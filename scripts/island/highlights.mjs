// node scripts/island/highlights.mjs <pier-first capture directory> [output directory] [clean master]
// Cut on the original 60 Hz clock. Quarter-second boundaries also line up
// with the measured HUD samples produced by film-stats.mjs.
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdirSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

export const shots=[
  ['Pier dive',0,12.5],
  ['Beach Walk and starfish wash',21.75,31.25],
  ['Surf run and reef dive',72.5,100.25],
  ['Sea fans and staghorns',103,110.5],
  ['Reef arch and squid',115.75,123.5],
  ['Island reveal',191,201.25],
  ['Sea cave, grotto and arch',225.5,252.75],
  ['Mountain ridge',265.25,278.75],
  ['Headwaters',289.25,295],
  ['Rapids',307,317.25],
  ['Over the falls',322,332.25],
  ['Mist and plunge pool',345.25,360],
  ['Downriver',365.25,372.25],
  ['River mouth and pier',383.5,390.25],
  ['Golden hour',140.25,149.5]
];

const rate=60,frames=rate*180,master=rate*396;
function clock(frame){
  return '0:'+String(Math.floor(frame/3600)).padStart(2,'0')+':'+(frame%3600/60).toFixed(2).padStart(5,'0');
}

// Keep the source replay readings, even when adjacent shots are minutes
// apart. Never average unrelated ends of two shots across a cut.
export function tourCounters(ass){
  const lines=ass.trimEnd().split(/\r?\n/);
  const fixed=[],samples=new Map();
  for(const line of lines){
    if(!line.startsWith('Dialogue: 2,')){
      fixed.push(line.replace('0:06:36.00,Hud',clock(frames)+',Hud'));
      continue;
    }
    const [,time,end]=line.split(',');
    const pair=samples.get(time)??[];
    pair.push(line.slice(('Dialogue: 2,'+time+','+end+',').length));
    samples.set(time,pair);
  }
  let frame=0;
  for(const [,start,end] of shots){
    for(let i=start*rate;i<end*rate;i+=15){
      const pair=samples.get(clock(i));
      assert.equal(pair?.length,2,'Missing counters at '+clock(i));
      for(const body of pair)fixed.push('Dialogue: 2,'+clock(frame)+','+clock(frame+15)+','+body);
      frame+=15;
    }
  }
  assert.equal(frame,frames);
  return fixed.join('\n')+'\n';
}

function render(dir,out,input){
  const capture=JSON.parse(readFileSync(join(dir,'Ultra-Water-Drone-Flight.json'),'utf8'));
  assert.equal(capture.startAt,192,'Use the pier-first capture (--start-at=192)');
  assert.equal(capture.shots.length,master);
  mkdirSync(out,{recursive:true});
  writeFileSync(join(dir,'Tour.ass'),tourCounters(readFileSync(join(dir,'stats','Counters.ass'),'utf8')));
  const args=['-nostdin','-y','-v','error','-stats','-filter_complex_threads','4'];
  const graph=[],video=[];
  let total=0,prior='';
  for(const [i,[name,start,end]] of shots.entries()){
    const n=(end-start)*rate,pre=i?9:0,post=i===shots.length-1?0:9;
    assert.ok(n>0&&start*rate>=pre&&end*rate+post<=master&&start*4%1===0&&end*4%1===0);
    args.push('-threads','2','-ss',String(start-pre/rate),'-t',String((n+pre+post)/rate),'-i',input);
    graph.push('['+i+':v]trim=start_frame='+pre+':end_frame='+(pre+n)+',settb=1/60,setpts=N[v'+i+']');
    video.push('[v'+i+']');
    // Crossfade 150 ms on either side. Trim video handles only, so every
    // visible motion retains its original sample position in the stereo mix.
    graph.push('['+i+':a]atrim=end_sample='+((n+pre+post)*800)+',asetpts=N/SR/TB[a'+i+']');
    if(i)graph.push(prior+'[a'+i+']acrossfade=ns=14400:c1=qsin:c2=qsin[m'+i+']');
    prior=i?'[m'+i+']':'[a0]';
    console.log(clock(total),name);
    total+=n;
  }
  assert.equal(total,frames);
  graph.push(video.join('')+'concat=n='+shots.length+':v=1:a=0,settb=1/60,setpts=N,split[clean][hud]');
  const fade='fade=out:start_frame=10740:nb_frames=59';
  graph.push('[clean]'+fade+'[v0out]','[hud]ass=Tour.ass,'+fade+'[v1out]');
  graph.push(prior+'afade=t=out:st=178.4:d=1.6,alimiter=limit=0.93:level=0:latency=1,atrim=end_sample=8640000,asplit[a0out][a1out]');
  args.push('-filter_complex',graph.join(';'));
  const names=['Ultra-Water-Island-Tour','Ultra-Water-Island-Tour-Stats'];
  for(const [i,name] of names.entries()){
    args.push('-map','[v'+i+'out]','-map','[a'+i+'out]',
      '-c:v','h264_nvenc','-preset','p6','-tune','hq','-rc','vbr','-cq','13','-b:v','0',
      '-maxrate','60M','-bufsize','120M','-profile:v','high','-g','120','-bf','3','-r','60',
      '-spatial-aq','1','-temporal-aq','1','-rc-lookahead','30','-pix_fmt','yuv420p',
      '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
      '-c:a','aac','-b:a','256k','-ar','48000','-movflags','+faststart',
      '-metadata','title=Ultra Water | Island tour'+(i?' with FPS and triangles':''),
      '-metadata','comment='+(i?'Uncapped RTX 3060 WebGPU replay at 1080p. Main-view triangles. Playback at 60 FPS.':'Gelatin WebGPU island flight'),
      join(out,name+'.partial.mp4'));
  }
  const ff=spawnSync('ffmpeg',args,{cwd:dir,stdio:'inherit',windowsHide:true});
  if(ff.error)throw ff.error;
  assert.equal(ff.status,0);
  for(const name of names){
    const p=spawnSync('ffprobe',['-v','error','-show_streams','-of','json',join(out,name+'.partial.mp4')],{encoding:'utf8',windowsHide:true});
    if(p.error)throw p.error;
    assert.equal(p.status,0);
    const [v,a]=JSON.parse(p.stdout).streams;
    assert.deepEqual([v.width,v.height,+v.nb_frames,v.avg_frame_rate,+v.duration,+a.sample_rate,a.channels],[1920,1080,frames,'60/1',180,48000,2]);
    assert.ok(Math.abs(180-Number(a.duration))<1/rate);
  }
  for(const name of names)renameSync(join(out,name+'.partial.mp4'),join(out,name+'.mp4'));
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  const dir=resolve(process.argv[2]??'.vite/film');
  render(dir,resolve(process.argv[3]??dir),resolve(process.argv[4]??join(dir,'Ultra-Water-Drone-Flight.mp4')));
}
