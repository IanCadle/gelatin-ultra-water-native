// Reuse the island mixer without recording the desktop, microphone, tab or OS.
// Each 60 Hz GPU readback supplies exactly 800 stereo samples at 48 kHz.
import {openSync,writeSync,closeSync,unlinkSync,renameSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {soundField} from './control.mjs';
import {buildBank} from './bank.mjs';
import {createMixer} from './mixer.mjs';

export function mixFlight(shots,pcm){
  const field=soundField(),mixer=createMixer(buildBank(),48000);
  const a=new Float32Array(128),b=new Float32Array(128),tailA=a.subarray(0,32),tailB=b.subarray(0,32);
  const buf=new Float32Array(1600);
  const fd=openSync(pcm,'w');
  let power=0,peak=0,enters=0,exits=0,boatFrames=0;
  try{
    for(let i=0;i<shots.length;i++){
      const s=shots[i];
      assert.ok(Number.isFinite(s.waterHeight)&&s.eye.length===3&&s.forward.length===3);
      // The lap may begin at the pier. Keep the audio clock running
      // across the route's 396 -> 0 wrap without resetting the sources.
      const p=field.sample(s.elapsed??s.time,s.eye,s.forward,s.submerged,s.waterHeight,s.boat);
      mixer.control(p);
      enters=p[46];exits=p[47];
      if(s.boat)boatFrames++;
      for(let j=0;j<800;j+=128){
        const n=Math.min(128,800-j);
        if(n===128)mixer.render(a,b);else mixer.render(tailA,tailB);
        for(let k=0;k<n;k++){
          const ix=i*800+j+k;
          const gain=Math.min(1,(shots.length*800-ix)/9600);
          const l=a[k]*gain,r=b[k]*gain;
          power+=l*l+r*r;
          peak=Math.max(peak,Math.abs(l),Math.abs(r));
          buf[2*(j+k)]=l;buf[2*(j+k)+1]=r;
        }
      }
      assert.equal(writeSync(fd,buf),buf.byteLength);
    }
  }finally{closeSync(fd);}
  assert.ok(power>0&&peak>0&&peak<1);
  const rms=Math.sqrt(power/(1600*shots.length));
  return {samples:shots.length*800,enters,exits,boatFrames,rms,peak};
}

export function finishFlight(shots,out,movie){
  const raw=join(out,'Island-mix.f32le'),picture=join(out,'Flight-picture.mp4');
  const muxed=join(out,'Flight-mixed.mp4'),dest=join(out,movie);
  console.log('Mixing stereo island sound');
  const stats=mixFlight(shots,raw);
  console.log('Island mix',JSON.stringify(stats));
  assert.ok(stats.boatFrames>0&&stats.enters>0&&stats.exits>0,'Missing sound cues');
  // One static trim retains all differences in distance and underwater dynamics.
  const gain=Math.min(.84/stats.peak,.094/stats.rms);
  const ff=spawnSync('ffmpeg',['-nostdin','-hide_banner','-v','error','-y','-i',picture,
    '-f','f32le','-ar','48000','-ac','2','-i',raw,'-map','0:v:0','-map','1:a:0','-c:v','copy',
    '-af','volume='+gain,'-c:a','aac','-b:a','256k','-metadata:s:a:0','title=Island sound',
    '-movflags','+faststart',muxed],{stdio:'inherit',windowsHide:true});
  if(ff.error)throw ff.error;
  assert.equal(ff.status,0,'Flight mux failed');
  const info=spawnSync('ffprobe',['-v','error','-show_streams','-of','json',muxed],{encoding:'utf8',windowsHide:true});
  const [video,audio]=JSON.parse(info.stdout).streams;
  assert.deepEqual([video.width,video.height,video.avg_frame_rate,+video.nb_frames,audio.channels,+audio.sample_rate],
    [1920,1080,'60/1',shots.length,2,48000]);
  assert.ok(Math.abs(+video.duration-Number(audio.duration))<1/60);
  renameSync(muxed,dest);
  unlinkSync(picture);unlinkSync(raw);
  console.log('Finished',dest);
}
