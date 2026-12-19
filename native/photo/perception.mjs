// Compare the colour changes in unedited 1080p sRGB readbacks. The earlier
// player is a baseline, not a path-traced target or an oracle for realism.
import {readFileSync,writeFileSync} from 'node:fs';
import {inflateSync} from 'node:zlib';
import assert from 'node:assert/strict';
import {compareImagesCiede2000} from '../../../Gelatin/scripts/verify-pathtrace-oracle.mjs';
const folder='native/dist/PhotoReview/';
const w=1920,h=1080;
function load(file) {
  const bytes=readFileSync(folder+file);
  assert.deepEqual([bytes.readUInt32BE(16),bytes.readUInt32BE(20),bytes[24],bytes[25],bytes[28]],[w,h,8,6,0]);
  const data=[];
  for(let i=8;i<bytes.length;){
    const n=bytes.readUInt32BE(i);
    if(bytes.toString('ascii',i+4,i+8)==='IDAT')data.push(bytes.subarray(i+8,i+8+n));
    i+=12+n;
  }
  const raw=inflateSync(Buffer.concat(data)),rgba=new Uint8Array(w*h*4);
  assert.equal(raw.length,h*(4*w+1));
  for(let i=0;i<h;i++){
    const line=i*(w*4+1);
    assert.equal(raw[line],0,'Use the zero-filter native PNG encoder');
    rgba.set(raw.subarray(line+1,line+1+w*4),i*w*4);
  }
  return rgba;
}
const before=load('Before/beach-walk-0001.png'),after=load('Opening.png');
const {deltas}=compareImagesCiede2000(before,after,w,h,{isLinearHdr:false,prefilter:true});
const regions=[['Full frame',0,0,1920,1080],['Sky',1190,10,1900,350],['Breakers',1120,450,1920,601],['Beach foreground',0,690,890,1080]];
const lines=['# Opening frame colour comparison','','Previous Realism and Photo players · DirectX 12 · Beach walk · frame 1 · 1920 × 1080','',
  'This measures how much the image changed. It cannot establish which version is more realistic. Different waves, shadows and foliage positions contribute to the measured change.','',
  '| Area | Pixel bounds (left, top, right, bottom) | Median ΔE₀₀ | 95th percentile | Pixels above 3.5 |','| --- | --- | ---: | ---: | ---: |'];
for(const [tag,x0,y0,x1,y1] of regions){
  const values=new Float32Array((x1-x0)*(y1-y0));
  let k=0,high=0;
  for(let j=y0;j<y1;j++)for(let i=x0;i<x1;i++){
    const d=deltas[j*w+i];
    assert.ok(Number.isFinite(d));
    values[k++]=d;
    if(d>3.5)high++;
  }
  values.sort();
  const quantile=q=>values[Math.floor(q*(k-1))].toFixed(2);
  lines.push('| '+tag+' | '+[x0,y0,x1,y1].join(', ')+' | '+quantile(.5)+' | '+quantile(.95)+' | '+(100*high/k).toFixed(1)+'% |');
}
lines.push('','The Gelatin c69a3c8 comparison helper applies its 3 × 3 spatial filter in linear light, converts the result to D65 Lab and evaluates CIEDE2000. The 3.5 cutoff is a descriptive reference. The regions are fixed rectangles with exclusive right and bottom edges.','');
console.log(lines.slice(8,12).join('\n'));
writeFileSync(folder+'VisualChanges.md',lines.join('\n'));
