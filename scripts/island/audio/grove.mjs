// Field beds and individual calls are rendered once in the sound worker.
// Keep all helpers local so this can be embedded in the standalone page.
export function groveBank(put,rate){
  const tau=2*Math.PI;
  let seed=0x91fc63b5;
  function rand(){
    seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
    return (seed>>>0)/4294967296;
  }
  const noise=()=>2*rand()-1;
  const ramp=x=>x<0?0:x>1?1:x*x*(3-2*x);
  const samples=t=>Math.round(rate*t);
  function stereo(seconds){
    return [new Float32Array(samples(seconds)),new Float32Array(samples(seconds))];
  }
  // A direct path with interaural delay plus scattered returns. Each tap
  // loses some high end as it travels through the trees or along the cliff.
  function place(pair,mono,time,pan,gain,open=false){
    const p=rand();
    for(let j=0;j<(open?6:11);j++){
      const delay=j?(open ? .036 : .014)*(j-.45+.8*rand()):0;
      const az=j?noise()*.87:pan;
      const decay=j?(open ? .24 : .245)*Math.exp(-delay*(open?10:16)):1;
      const volume=gain*decay*(j&&rand()>.5?-1:1);
      const cutoff=1-Math.exp(-tau*(j?3300/(1+11*delay):4200+1300*p)/rate);
      for(let side=0;side<2;side++){
        const dst=pair[side],a=side?az:-az;
        const start=samples(time+delay+.00032*(1-a));
        const amp=volume*Math.sqrt(.5+.37*a);
        let lp=0;
        for(let i=0;i<mono.length;i++){
          lp+=cutoff*(mono[i]-lp);
          dst[(start+i)%dst.length]+=lp*amp;
        }
      }
    }
  }
  // Smooth, continuously pitched calls. The two sides of a bird's syrinx
  // can track slightly different frequencies, especially on loud cries.
  function call(pair,time,pan,gain,duration,pitches,gull=false){
    const mono=new Float32Array(samples(duration));
    const rateWobble=17+10*rand(),drift=rand()*tau;
    let phase=0,other=0,air=0,jitter=0,turbulence=0;
    for(let i=0;i<mono.length;i++){
      const t=i/rate,u=i/mono.length,x=u*(pitches.length-1),k=x|0;
      const f=pitches[k]+(pitches[k+1]-pitches[k])*ramp(x-k);
      const w=Math.sin(t*rateWobble*tau+drift);
      const n=noise();
      air+=.61*(n-air);
      jitter+=.043*(n-jitter);
      turbulence+=.23*(air-turbulence);
      const step=tau/rate*f*(1+(gull ? .018 : .005)*w+(gull ? .21 : .072)*jitter);
      phase+=step;
      other+=step*(gull?1.075+.066*Math.sin(19.8*t+drift):1.023+.045*Math.sin(16.3*t+drift));
      const env=ramp(t/Math.min(.034,duration*.17))*ramp((duration-t)/Math.min(.16,duration*.34));
      const s=Math.sin(phase),c=Math.cos(phase);
      let voice;
      if(gull){
        // The second harmonic carries the thin, high part of the cry.
        // It breaks into pulse pairs as the throat relaxes at the tail.
        const rasp=.42+.5*ramp((u-.38)*2);
        const beat=Math.sin(.5*phase);
        const harsh=1+.14*w+rasp*(.43*beat+.67*air);
        const h2=2*s*c,h3=(3-4*s*s)*s,h4=2*h2*(2*c*c-1);
        voice=(s*.68+.66*h2+.36*h3+.21*h4+.28*Math.sin(other))*harsh+
          rasp*(.18*beat+.5*air+.69*turbulence);
      }else{
        voice=s*(1+.24*c+.18*w)+.32*Math.sin(other)+.29*air;
      }
      mono[i]=voice*env*(1-.26*u);
    }
    place(pair,mono,time,pan,gain,gull);
  }
  const grove=stereo(32);
  // Unpitched moving canopy air. Crossfade the extra second into the
  // start, keeping both the filter history and level continuous at wrap.
  const overlap=samples(1);
  for(let side=0;side<2;side++){
    const out=grove[side];
    let high=0,low=0,mid=0,level=.064,next=0;
    for(let i=0;i<out.length+overlap;i++){
      if(i%8192===0)next=.054+.046*rand();
      level+=(next-level)*.00028;
      high+=.53*(noise()-high);
      mid+=.42*(high-mid);
      low+=.075*(mid-low);
      const v=level*(mid-low);
      if(i<out.length)out[i]=v;
      else{
        const k=i-out.length,a=k/overlap*Math.PI*.5;
        out[k]=Math.sin(a)*out[k]+Math.cos(a)*v;
      }
    }
  }
  // Short independently located insect phrases. Exciting a damped
  // resonator with noise avoids a continuous high-frequency sine tone.
  for(let j=0;j<148;j++){
    const f=2940+2550*rand(),r=Math.exp(-Math.PI*(65+290*rand())/rate);
    const a=2*r*Math.cos(tau*f/rate),b=r*r;
    const burst=18+rand()*32,pan=noise(),amount=.02+.10*rand();
    const start=samples(rand()*32),len=samples(.28+rand()*1.34);
    let x=0,y=0,p=0;
    for(let i=0;i<len;i++){
      const z=a*x-b*y+noise()*(1-r);
      y=x;x=z;
      p+=burst/rate*(1+.1*noise());if(p>=1)p--;
      const env=ramp(i/3000)*ramp((len-i)/3000);
      const v=amount*env*z*(.06+16*p*p*(1-p)*(1-p));
      const at=(start+i)%grove[0].length;
      grove[0][at]+=v*(1-pan*.62);
      grove[1][at]+=v*(1+pan*.62);
    }
  }
  // Separate territories answer across the canopy. Keep irregular gaps
  // and a few isolated contact calls between the longer phrases.
  for(const [time,pan,level,scale] of [
    [1.28,-.65,.13,.98],[10.23,-.42,.087,1.04],[25.69,-.72,.108,1.016],
  ]){
    for(const [offset,duration,amp,pitches] of [
      [0,.118,.52,[1840,2610,2740,2530]],
      [.194,.236,1,[2230,1820,1620,1750,2210]],
      [.492,.088,.62,[3180,2360,2030]],
      [.643,.15,.72,[2000,2260,2910,2670]],
    ])call(grove,time+offset*scale,pan,level*amp,duration*scale,pitches.map(f=>f/scale));
  }
  for(const [time,pan,level] of [[5.3,.63,.12],[15.6,.43,.074],[19.2,.59,.15],[29.07,.32,.085]]){
    const f=1100+195*rand();
    call(grove,time,pan,level,.26,[f,1.34*f,1.26*f,1.29*f,.95*f]);
    if(time!==15.6)call(grove,time+.31+rand()*.05,pan,.72*level,.172,[1.46*f,1.3*f,.95*f]);
  }
  for(const time of [3.8,8.3,12.64,17.96,23.11,30.78]){
    const pan=.9*noise(),n=2+Math.floor(rand()*4),gap=.075+rand()*.042;
    const f=2800+rand()*600;
    for(let i=0;i<n;i++)call(grove,time+gap*i,pan,.066-.009*i,.058,[f,1.1*f,.8*f,.69*f]);
  }
  for(const ear of grove)ear[0]=ear.at(-1);
  put('grove',...grove);

  // The main call at 11.4 s coincides with the close pass at 186.4 s
  // on the tour. A more distant bird answers from the opposite shore.
  const gull=stereo(35);
  seed=0x7a42f1b3;
  for(const [time,pan,gain,duration,pitch] of [
    [11.4,-.52,.33,.21,1.06],[11.72,-.24,.71,.685,1.01],
    [12.55,.13,.41,.405,.96],[13.1,.37,.29,.32,.93],
    [27.95,.70,.17,.35,1.1],[28.49,.58,.33,.66,1.05],[29.32,.45,.2,.49,.99],
  ]){
    const contour=duration>.5?[660,929,1020,1008,979,941,855,583,517]:[713,992,906,690,517];
    call(gull,time,pan,gain*.55,duration,contour.map(f=>f*pitch),true);
  }
  put('gull',...gull);
}
