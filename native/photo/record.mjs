// Render directly from the same native JS bundle as the standalone build.
// Change only the frame schedule and readback sink in the review harness.
// Run from the project root after bundling, with ffmpeg on PATH.
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {resolve} from 'node:path';
import assert from 'node:assert/strict';
const folder=resolve('native/dist/PhotoReview');
const local=resolve('.vite/native-build');
const file=local+'/photo-record.cjs';
mkdirSync(folder,{recursive:true});
let js=readFileSync(local+'/photo.cjs','utf8');
const edit=(from,to)=>{assert.equal(js.split(from).length,2,from); js=js.replace(from,()=>to)};
edit('const shots = [];',`const shots = [];
    const {once} = require('node:events');
    const encoder = require('node:child_process').spawn('ffmpeg',
      ['-loglevel','error','-y','-f','rawvideo','-pix_fmt','rgba','-s','1920x1080','-framerate','30',
       '-i','pipe:0','-an','-c:v','libx264','-preset','veryfast','-crf','15','-pix_fmt','yuv420p',
       '-movflags','+faststart',path.join(folder,'Shoreline.mp4')],{stdio:['pipe','inherit','inherit'],windowsHide:true});
    const closed=once(encoder,'close');`);
const seconds={'Beach walk':3,'Jet ski chase':6,'Surf run':7,'Pier dive':9,'Surf rock':2,'Golden hour':3};
edit('for (const view of Object.keys(app.views)) {', `const seconds=${JSON.stringify(seconds)};
  for (const view of Object.keys(seconds)) {`);
edit('for (const frame of targets[view] ?? [60]) {',
  "for (const frame of Array.from({length:seconds[view]*30},(_,i)=>2*i+1)) {");
edit('fs.writeFileSync(path.join(folder, file), png(result.width, result.height, addon.snapshot()));',
  `const pixels=addon.snapshot();
    if (frame===1 && view==='Beach walk') fs.writeFileSync(path.join(folder,'Opening.png'),png(result.width,result.height,pixels));
    if (!encoder.stdin.write(pixels)) await once(encoder.stdin,'drain');`);
edit("fs.writeFileSync(path.join(folder, 'captures.json'), JSON.stringify({backend, adapter, shots},null,2));",`
    encoder.stdin.end();
    const [status] = await closed;
    if (status!==0) throw Error('Video encoding error '+status);
    fs.writeFileSync(path.join(folder,'Shoreline.json'),JSON.stringify({backend,adapter,shots},null,2));`);
writeFileSync(file,js);
const result=spawnSync(local+'/node.exe',[file,'--backend',process.argv[2]||'dx12','--review','--out',folder],
  {stdio:'inherit',windowsHide:true});
if(result.error) throw result.error;
process.exitCode=result.status??1;
