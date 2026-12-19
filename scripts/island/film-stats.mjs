// node scripts/island/film-stats.mjs <flight folder>
// Match the uncapped completion trace to the fixed-step capture by frame index.
// Show the count submitted for the main view four times a second and use a
// one-second local window (60 matching simulation ticks) for readable FPS.
import {readFileSync,writeFileSync,mkdirSync,renameSync,existsSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';

const dir=resolve(process.argv[2]??'.vite/union/islandFilm');
const read=f=>JSON.parse(readFileSync(join(dir,f),'utf8'));
const film=read('Ultra-Water-Drone-Flight.json'),run=read('route-fps.json');
const {shots}=film,{intervals}=run,n=shots.length;
assert.ok(n===23760&&n===intervals.length);
assert.ok(shots.every((s,i)=>s.frame===i+1&&Number.isSafeInteger(s.triangles)&&s.triangles>0));
assert.ok(intervals.every(x=>Number.isFinite(x)&&x>=0));
assert.equal(film.adapter.device,run.adapter.device);
assert.match(film.adapter.device,/RTX 3060$/);
assert.equal(film.htmlSha256,run.htmlSha256);
assert.equal(film.startAt??0,run.startAt??0,'The FPS replay must start at the same point as the film');
const lines=[
  '[Script Info]','ScriptType: v4.00+','PlayResX: 1920','PlayResY: 1080','WrapStyle: 2',
  'ScaledBorderAndShadow: yes','YCbCr Matrix: TV.709','','[V4+ Styles]',
  'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
  'Style: Hud,Segoe UI,38,&H00FFFFFF,&H00FFFFFF,&H00221C0A,&H00221C0A,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1',
  '','[Events]','Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
];
function tc(i){
  return '0:'+String(Math.floor(i/3600)).padStart(2,'0')+':'+(i%3600/60).toFixed(2).padStart(5,'0');
}
function draw(z,t,u,x,y,tags,body){
  lines.push('Dialogue: '+z+','+tc(t)+','+tc(u)+',Hud,,0,0,0,,{\\pos('+x+','+y+')'+tags+'}'+body);
}
const mint='\\1c&HEAFF9B&',light='\\1c&HEFE4D7&';
draw(0,0,n,62,50,'\\p1\\1c&H201506&\\1a&H27&',
  'm 16 0 l 418 0 b 429 0 434 5 434 16 l 434 92 b 434 103 429 108 418 108 l 16 108 b 5 108 0 103 0 92 l 0 16 b 0 5 5 0 16 0');
draw(1,0,n,84,111,'\\b600\\fs24\\fsp1'+light,'RTX 3060');
draw(1,0,n,245,111,'\\b600\\fs24\\fsp1'+light,'TRIANGLES');
draw(1,0,n,221,70,'\\p1\\1a&HA0&','m 0 0 l 2 0 2 67 0 67');
draw(1,0,n,162,79,'\\fs25\\b700'+mint,'FPS');
const values=[];
for(let i=0;i<n;i+=15){
  const start=Math.min(n-60,Math.max(0,i-22));
  const samples=intervals.slice(start,start+60);
  const fps=1000*samples.length/samples.reduce((a,b)=>a+b,0);
  values.push(fps);
  draw(2,i,i+15,154,58,'\\an9\\b700\\fs49\\fsp-1'+mint,Math.round(fps));
  draw(2,i,i+15,244,58,'\\b600\\fs49\\fsp-1',shots[i].triangles.toLocaleString('en-US'));
}
const out=join(dir,'stats');
mkdirSync(out,{recursive:true});
const name='Ultra-Water-Drone-Flight.mp4';
writeFileSync(join(out,'Counters.ass'),lines.join('\n')+'\n');
console.log('FPS',run.fps,'Local window min/max',Math.min(...values),Math.max(...values));
if(!process.argv.includes('--titles-only')){
  assert.ok(!existsSync(join(out,name)),'Move previous stats export before encoding');
  const f=spawnSync('ffmpeg',['-nostdin','-hide_banner','-loglevel','error','-y','-threads','6',
    '-i',join(dir,name),'-vf','ass=Counters.ass','-map','0:v','-map','0:a','-c:a','copy',
    '-c:v','h264_nvenc','-preset','p6','-tune','hq','-rc','vbr','-cq','14','-b:v','0',
    '-maxrate','60M','-bufsize','120M','-profile:v','high','-g','120','-bf','3',
    '-spatial-aq','1','-temporal-aq','1','-rc-lookahead','20','-pix_fmt','yuv420p',
    '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
    '-metadata','comment=WebGPU render FPS from uncapped RTX 3060 offscreen replay at 1080p. Main-view triangles sampled every quarter second. Playback at 60 FPS.',
    '-movflags','+faststart','flight-check.mp4'],{cwd:out,stdio:'inherit',windowsHide:true});
  if(f.error)throw f.error;
  assert.equal(f.status,0);
  const probe=spawnSync('ffprobe',['-v','error','-show_streams','-of','json','flight-check.mp4'],{cwd:out,encoding:'utf8',windowsHide:true});
  const [v,a]=JSON.parse(probe.stdout).streams;
  assert.deepEqual([v.width,v.height,+v.nb_frames,v.avg_frame_rate,+v.duration,+a.sample_rate,a.channels],[1920,1080,n,'60/1',396,48000,2]);
  assert.ok(Math.abs(396-Number(a.duration))<1/60);
  renameSync(join(out,'flight-check.mp4'),join(out,name));
  console.log('Finished',name);
}
