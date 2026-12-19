import {seaBank} from './sea.mjs';
import {diveBank} from './dive.mjs';
import {fallsBank} from './falls.mjs';
import {jetBank} from './jet.mjs';
import {groveBank} from './grove.mjs';
import {voices} from './mixer.mjs';

// This bank is generated once per listening session, off the drawing thread.
// Scale pairs together so placement and the differences between ears survive.
export function buildBank(){
  const sources=new Array(voices.length), rate=24000;
  function put(id,left,right){
    const i=voices.indexOf(id),n=left.length;
    if(i<0||sources[i]||!n||right.length!==n)throw Error('Invalid source '+id);
    let power=0,peak=0;
    for(let j=0;j<n;j++){
      const l=left[j],r=right[j];
      power+=l*l+r*r;
      peak=Math.max(peak,Math.abs(l),Math.abs(r));
    }
    if(!(power>0&&isFinite(peak)))throw Error('Silent or invalid source '+id);
    const gain=i>=13?.84/peak:Math.min(.93/peak,.089125/Math.sqrt(power/(2*n)));
    for(let j=0;j<n;j++){left[j]*=gain;right[j]*=gain;}
    sources[i]={left,right};
  }
  for(const create of [seaBank,diveBank,fallsBank,groveBank,jetBank])create(put,rate);
  for(let i=0;i<voices.length;i++)if(!sources[i])throw Error('Missing '+voices[i]);
  return {rate,sources};
}
