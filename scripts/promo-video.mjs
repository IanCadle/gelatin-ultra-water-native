// The production page never imports this file. Build the --promo standalone,
// wait for a successful capture, then run node scripts/promo-video.mjs RUN_ID.
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync, appendFileSync, existsSync, copyFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
import { releaseScenes } from '../src/scene/showcaseTour.js';
import { shotFrames, rate } from './promo-capture.mjs';
import { titles } from './promo-titles.mjs';
import assert from 'node:assert/strict';

const id = process.argv[2];
if (!/^\d{13}-[0-9a-f]{10}$/.test(id)) throw Error('Expected the promo review ID');
const folder = resolve('.vite/water-review', id);
const cache = resolve('.vite/promo', id);
mkdirSync(cache, { recursive: true });
const load = file => JSON.parse(readFileSync(file, 'utf8'));
const status = load(folder+'/status.json');
assert.equal(status.id, id);
assert.ok(['captured', 'quick check', 'complete'].includes(status.stage));
const input = cache+'/motion.h264', data = cache+'/take.json';
if (!existsSync(input) || !existsSync(data)) {
  const result = load(folder+'/captures.json');
  assert.equal(result.digest, status.digest);
  const clips = result.shots.filter(s => s.promo);
  assert.deepEqual(clips.map(s => s.view), releaseScenes);
  const summary = [];
  writeFileSync(input, '');
  for (const shot of clips) {
    const {video,...clip} = shot.promo;
    const {name,quality,triangles} = clip;
    assert.equal(shot.view,name);
    assert.deepEqual([shot.width,shot.height,shot.missed,shot.mapFailures], [1920,1080,0,0]);
    assert.deepEqual([quality.resolution,quality.msaa,quality.reflections,quality.reflectionScale], [1,4,true,.5]);
    assert.equal(shotFrames,clip.frames);
    assert.equal(rate,clip.rate);
    assert.equal(triangles.length,shotFrames);
    assert.ok(triangles.every(n=>Number.isSafeInteger(n)&&n>0));
    assert.ok(clip.fps>0 && Math.abs(clip.fps*clip.ms-1000)<1e-6);
    assert.equal(clip.adapterName,shot.adapter);
    const bytes = Buffer.from(video,'base64');
    assert.ok(bytes.length>1000 && (bytes.readUint32BE(0)===1 || bytes.readUIntBE(0,3)===1));
    appendFileSync(input,bytes);
    summary.push({...clip,sha256:createHash('sha256').update(bytes).digest('hex')});
  }
  writeFileSync(data,JSON.stringify({id,digest:status.digest,clips:summary},null,2));
}
const {clips,digest}=load(data);
assert.equal(digest,status.digest);
assert.deepEqual(clips.map(c=>c.name),releaseScenes);
console.table(clips.map(c=>({name:c.name,fps:+c.fps.toFixed(1),min:Math.min(...c.triangles),max:Math.max(...c.triangles)})));
writeFileSync(cache+'/titles.ass',titles(clips));
function ffmpeg(args) {
  const proc=spawnSync('ffmpeg',['-v','warning','-nostdin','-y',...args],{stdio:'inherit',cwd:cache,windowsHide:true});
  if(proc.error)throw proc.error;
  if(proc.status!==0)throw Error('Video export failed');
}
const source=['-r',String(rate),'-i','motion.h264'];
const filters='setpts=N/(60*TB),scale=out_range=tv:out_color_matrix=bt709,format=yuv420p,ass=titles.ass';
if (process.argv.includes('--still')) {
  ffmpeg([...source,'-vf',filters+',select=eq(n\\,60)','-frames:v','1','-update','1','frame.png']);
} else if(!process.argv.includes('--extract')) {
  const web=process.argv.includes('--web');
  const base='Gelatin-Ultra-Water'+(web?'-Web':'');
  const output=cache+'/'+base+'.mp4';
  mkdirSync(resolve('promo'),{recursive:true});
  ffmpeg([...source,'-map','0:v:0','-an','-vf',filters+',fade=in:s=0:n=13,fade=out:s=3570:n=30',
    '-c:v','libx264','-preset','fast','-crf',web?'19':'17',...(web?['-maxrate','10500k','-bufsize','16M']:[]),
    '-threads','8','-pix_fmt','yuv420p','-r','60','-g','120',
    '-color_range','tv','-colorspace','bt709','-color_primaries','bt709','-color_trc','iec61966-2-1',
    '-force_key_frames','expr:gte(t,n_forced*4)','-t','60',
    '-metadata','title=Gelatin | Ultra Water','-metadata','comment=Main-view triangles. Average completed FPS per camera move, measured before encoding.',
    '-movflags','+faststart',output]);
  // An open Windows player can hold the previous movie. Keep a complete
  // local export even if the in-place copy cannot yet be refreshed.
  let published=resolve('promo/'+base+'.mp4');
  try { copyFileSync(output,published); }
  catch (err) {
    if (!['EBUSY','EPERM'].includes(err.code)) throw err;
    published=resolve('promo/'+base+'-Silent.mp4');
    copyFileSync(output,published);
  }
  console.log(published);
}
