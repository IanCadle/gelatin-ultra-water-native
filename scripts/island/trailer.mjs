// Usage: node scripts/island/trailer.mjs <finished flight directory> [--start-at=192] [--titles-only]
// The presentation master contains the original unsplit simulation and stereo mix.
// Each trim is a half-open interval at exactly 60 Hz, with no retiming.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,renameSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {resolve,join} from 'node:path';

// Edit points are positions on the live camera rail. Keep each shot
// and its audio handles together when using the pier-first master.
const startAt=Number(process.argv.find(a=>a.startsWith('--start-at='))?.split('=')[1]??0);
assert.ok(startAt===0||startAt===192,'Expected an aerial or pier-first master');
const edits=[
  ['Pier approach',0,3.75],
  ['Wake',265.35,271.10],
  ['Island',385.4,390.4],
  ['Into the headland',26.30,34.80],
  ['Grotto',43.35,46.85],
  ['Crest',131.45,135.45],
  ['Plunge pool',142,146],
  ['River mouth',164,168],
  ['Starfish',218.75,222.5],
  startAt?['Dive',192.5,197.5]:['Dive',190.75,195.75],
  ['Reef',285.5,289],
  ['Squid',310.5,313],
  ['Golden hour',333.25,340]
];
const dir=resolve(process.argv[2]??'.vite/union/islandFilm');
mkdirSync(dir,{recursive:true});
const titleFile='Island-type.ass',input='Ultra-Water-Drone-Flight.mp4',out='Ultra-Water-Trailer.mp4';
const lines=[
  '[Script Info]','ScriptType: v4.00+','PlayResX: 1920','PlayResY: 1080','WrapStyle: 2',
  'ScaledBorderAndShadow: yes','YCbCr Matrix: TV.709','','[V4+ Styles]',
  'Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding',
  'Style: Film,Segoe UI,46,&H00FFFFFF,&H00FFFFFF,&H00221C0A,&H00221C0A,0,0,0,0,100,100,0,0,1,0,0,7,0,0,0,1',
  '','[Events]','Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text'
];
// Reuse the crest from the Gelatin demo in its original mint.
const crest='m 0 24 b 16 24 17 0 37 0 b 47 0 51 6 52 13 b 44 7 33 11 34 18 b 35 24 43 25 50 24 b 38 31 26 24 29 14 b 30 9 36 6 40 6 b 25 3 22 28 0 28 l 0 24 m 0 34 b 15 34 22 28 25 20 b 29 29 35 35 52 33 l 52 37 b 37 39 29 34 25 28 b 19 35 11 38 0 38';
const mint='\\1c&HEAFF9B&',soft='\\3c&H23180A&\\3a&H80&\\bord1.9\\blur5';
function draw(z,t,u,x,y,tags,body){
  const clock=s=>'0:00:'+s.toFixed(2).padStart(5,'0');
  lines.push('Dialogue: '+z+','+clock(t)+','+clock(u)+',Film,,0,0,0,,{\\pos('+x+','+y+')'+tags+'}'+body);
}
const fade='\\fad(480,500)';
draw(0,9.5,14.5,-300,560,'\\p1\\blur110\\1c&H221407&\\1a&H51&'+fade,
  'm 0 50 b 520 0 1140 170 1370 801 l 0 840');
draw(2,9.72,14.37,115,765,'\\p1\\fscx113\\fscy113'+mint+soft+fade,crest);
draw(2,9.72,14.37,191,757,'\\b700\\fs55\\fsp-1'+soft+fade,'Gelatin');
draw(2,9.93,14.37,106,803,'\\b700\\fs146\\fsp-4'+soft+fade,'Ultra Water');
draw(2,10.22,14.37,116,964,'\\fs33\\fsp5\\b600'+soft+fade,'WEBGPU SHOWCASE');
const end='\\fad(750,550)';
draw(2,56.20,59.94,742,461,'\\p1\\fscx205\\fscy205'+mint+soft+end,crest);
draw(2,56.20,59.94,878,436,'\\b700\\fs112\\fsp-3'+soft+end,'Gelatin');
draw(2,56.6,59.94,960,585,'\\an8\\fs35\\fsp1'+soft+end,'A procedural island in your browser');
writeFileSync(join(dir,titleFile),lines.join('\n')+'\n');

const args=['-nostdin','-y','-v','warning','-filter_complex_threads','4'];
const filters=[],video=[];
let total=0,prior='';
for(const [i,[name,start,endAt]] of edits.entries()){
  const n=Math.round((endAt-start)*60),pre=i?6:0,post=i===edits.length-1?0:6;
  assert.ok(start>=0&&endAt<=396&&n>0&&Math.abs(n/60+start-endAt)<1e-7);
  const source=(start+396-startAt)%396-pre/60;
  assert.ok(source>=0&&source+(n+pre+post)/60<=396,'Shot crosses the master boundary');
  args.push('-threads','2','-ss',source.toFixed(5),'-t',((n+pre+post)/60).toFixed(5),'-i',input);
  filters.push('['+i+':v]trim=start_frame='+pre+':end_frame='+(pre+n)+',settb=1/60,setpts=N[v'+i+']');
  video.push('[v'+i+']');
  // Real sound from either side of a cut overlaps for 200 ms. The dive and
  // engine transients stay on their exact visual frames.
  filters.push('['+i+':a]atrim=end_sample='+((n+pre+post)*800)+',asetpts=N/SR/TB[a'+i+']');
  if(i)filters.push(prior+'[a'+i+']acrossfade=ns=9600:c1=qsin:c2=qsin[m'+i+']');
  prior=i?'[m'+i+']':'[a0]';
  console.log((total/60).toFixed(2),name,n);
  total+=n;
}
assert.equal(total,3600);
filters.push(video.join('')+'concat=n='+edits.length+':v=1:a=0,settb=1/60,setpts=N,'+
  'fade=out:start_frame=3330:nb_frames=156:color=0x03161c,ass='+titleFile+',fade=out:start_frame=3560:nb_frames=39[v]');
filters.push(prior+'afade=t=out:st=57.65:d=2.35,alimiter=limit=0.90:level=0:latency=1,atrim=end_sample=2880000[a]');
args.push('-filter_complex',filters.join(';'),'-map','[v]','-map','[a]',
  '-c:v','libx264','-preset','fast','-threads','8','-crf','15','-maxrate','42M','-bufsize','84M',
  '-r','60','-g','120','-pix_fmt','yuv420p','-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','bt709',
  '-c:a','aac','-b:a','256k','-ar','48000','-movflags','+faststart',
  '-metadata','title=Gelatin | Ultra Water','-metadata','comment=Procedural island showcase in WebGPU','Trailer-check.mp4');
if(!process.argv.includes('--titles-only')){
  const ff=spawnSync('ffmpeg',args,{cwd:dir,stdio:'inherit',windowsHide:true});
  if(ff.error)throw ff.error;
  assert.equal(ff.status,0);
  const summary=spawnSync('ffprobe',['-v','error','-show_streams','-of','json','Trailer-check.mp4'],{cwd:dir,encoding:'utf8',windowsHide:true});
  const [v,a]=JSON.parse(summary.stdout).streams;
  assert.deepEqual([+v.nb_frames,v.avg_frame_rate,+v.duration,+a.sample_rate,a.channels],[3600,'60/1',60,48000,2]);
  assert.ok(Math.abs(60-Number(a.duration))<1/60);
  renameSync(join(dir,'Trailer-check.mp4'),join(dir,out));
  console.log('Finished',out);
}
