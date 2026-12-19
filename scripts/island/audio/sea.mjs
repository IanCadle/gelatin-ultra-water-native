// Four independent acoustic beds. Everything lives inside the function so
// the same generator can run in a worker and in the offline movie mixer.
export function seaBank(put,rate=24000){
  function build(id,seconds,seed){
    const N=Math.round(rate*seconds),overlap=Math.round(rate*.86);
    const length=N+overlap,left=new Float32Array(length),right=new Float32Array(length);
    // Synthesis controls run at 240 Hz. Interpolate them before each
    // filter output is added, including during the short impact transients.
    const hop=Math.max(1,Math.round(rate/240)),hz=rate/hop;
    const count=Math.ceil(length/hop)+1,end=length/rate;
    const field=()=>new Float32Array(count);
    const low=[field(),field()],mid=[field(),field()],high=[field(),field()];
    function noise(){
      seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
      return seed*(1/2147483648);
    }
    function pick(a,b){return a+(b-a)*(.5+.5*noise());}
    function swell(pair,t,attack,release,level,pan){
      const l=level*Math.sqrt(1-pan),r=level*Math.sqrt(1+pan);
      const start=Math.max(0,Math.ceil((t-attack)*hz)),stop=Math.min(count,(t+release)*hz);
      for(let i=start;i<stop;i++){
        const d=i/hz-t;
        const w=.5+.5*Math.cos(Math.PI*d/(d<0?attack:release));
        pair[0][i]+=l*w;pair[1][i]+=r*w;
      }
    }
    // Each breaker arrives as a heavy rolling front, short, staggered
    // impacts across its width and a slower wash of entrained air.
    if(id==='surf'||id==='swash'){
      const near=id==='swash';
      for(let t=-6;t<end+3;t+=near?pick(3.45,5.6):pick(4.25,7.3)){
        const a=pick(.68,1.11),p=noise()*.33,dir=noise()>0?1:-1;
        swell(low,t,near?.54:2.08,near?1.04:2.7,a,p*.5);
        swell(mid,t+.32,near?.45:1.31,near?1.9:3.1,a*.74,p);
        swell(high,t+.63,near?.61:1.06,near?1.68:3.4,a*.79,p);
        for(let k=0;k<10;k++){
          const f=k/10,pan=(f-.45)*dir+.6*p;
          const at=t-.17+f*(near?.64:1.38)+noise()*.12;
          const size=a*pick(.16,.55)*(1-.62*f);
          swell(low,at,.075,pick(.19,.49),size,pan*.65);
          swell(mid,at+.03,pick(.04,.16),pick(.21,.64),size*1.17,pan);
          swell(high,at+.09,.092,pick(.25,.75),size,pan);
        }
        if(near){
          const back=t+pick(2.15,2.67);
          swell(low,back,.9,1.36,.19*a,-p);
          swell(mid,back,1.05,1.17,.27*a,-p);
          swell(high,back,.94,1.59,.5*a,-p);
          // A receding film breaks up against the beach in small rivulets.
          for(let k=0;k<16;k++){
            const at=back+pick(-.56,.92);
            swell(high,at,.054,pick(.13,.35),a*pick(.035,.15),noise()*.86);
          }
        }else{
          const spill=t+pick(1.8,3.4);
          swell(low,spill,1.68,2.22,.4*a,-p);
          swell(mid,spill+.21,.62,1.75,.43*a,-p);
          swell(high,spill+.5,.59,1.84,.31*a,-p);
        }
      }
    }else if(id==='spray'){
      for(let t=-2;t<end+1;t+=pick(.15,.69)){
        const a=pick(.18,.87),p=noise()*.63;
        swell(low,t,.066,.29,a,p*.5);
        swell(mid,t+.06,.089,.43,a,p);
        swell(high,t+.13,.162,.63,a*.74,p);
      }
    }else{
      for(let t=-7;t<end+5;t+=pick(1.6,4.94)){
        const a=pick(.27,.84),p=noise()*.44;
        swell(low,t,2.16,3.94,a,p*.56);
        swell(mid,t+.51,pick(.95,2.41),2.9,a*.93,p);
        swell(high,t+.77,1.65,pick(1.3,3.8),a*.88,p);
      }
    }
    // Different eddy sizes within the moving front. These break the
    // correlation between bass pressure, spray brightness and stereo width.
    const base=id==='surf'?[.38,.22,.16]:id==='swash'?[.08,.06,.078]:
      id==='spray'?[.38,.52,.54]:[.5,.52,.5];
    for(const [index,pair] of [low,mid,high].entries()){
      for(let t=-1;t<end+.6;t+=pick(.08,.44)){
        const span=pick(.065,.4)*(id==='wind'?2.3:1);
        swell(pair,t,span*.59,span,pick(-.26,.43)*(id==='swash'?.17:.46),noise()*.72);
      }
      for(const channel of pair)for(let i=0;i<count;i++)channel[i]=Math.max(base[index]*.48,channel[i]+base[index]);
    }

    // Parallel constant-energy bandpasses driven by independent mid and side
    // turbulence. Low pressure stays centred even when the top spreads out.
    function band(hz0,q,level,pair,coherence,rough){
      const w=Math.PI*2*Math.min(hz0/rate,.42),alpha=Math.sin(w)/(2*q);
      const k=1/(1+alpha),A=2*Math.cos(w)*k,B=(alpha-1)*k;
      const amp=Math.sqrt(3*alpha*k)*level,mono=amp*Math.sqrt(.5+.5*coherence);
      const side=amp*Math.sqrt(.5-.5*coherence);
      let l1=0,l2=0,r1=0,r2=0,lg=pair[0][0],rg=pair[1][0],i=0;
      let flutterL=0,flutterR=0;
      for(let j=1;j<count;j++){
        flutterL=.72*flutterL+rough*noise();
        flutterR=.72*flutterR+rough*noise();
        const dl=(pair[0][j]*(1+flutterL)-lg)/hop;
        const dr=(pair[1][j]*(1+flutterR)-rg)/hop;
        const until=Math.min(length,i+hop);
        for(;i<until;i++){
          const m=mono*noise(),s=side*noise(),x=m+s,y=m-s;
          const a=x+l1,b=y+r1;
          l1=A*a+l2;l2=B*a-x;
          r1=A*b+r2;r2=B*b-y;
          left[i]+=lg*a;right[i]+=rg*b;
          lg+=dl;rg+=dr;
        }
      }
    }
    if(id==='wind'){
      band(54,.82,.28,low,.92,.053);
      band(125,1.05,.54,low,.73,.074);
      band(285,.84,.48,mid,.48,.063);
      band(634,.87,.26,mid,.38,.041);
      band(1370,1.11,.122,high,.25,.053);
      band(3050,.67,.064,high,.14,.082);
      band(6340,.81,.028,high,.04,.065);
    }else{
      const shape=id==='surf'?[.33,.57,.52,.45,.36,.214,.105,.046]:
        id==='swash'?[.07,.19,.41,.54,.46,.42,.34,.18]:
        [.065,.19,.42,.51,.44,.43,.29,.169];
      band(59,.89,shape[0],low,.91,.064);
      band(127,1.17,shape[1],low,.75,.086);
      band(248,.87,shape[2],mid,.51,.089);
      band(497,1.02,shape[3],mid,.34,.121);
      band(1110,.94,shape[4],mid,.25,.111);
      band(2270,1.03,shape[5],high,.21,.14);
      band(4130,.85,shape[6],high,.19,.125);
      band(7360,.72,shape[7],high,.13,.14);
    }
    if(id==='swash'||id==='spray'){
      // Entrained bubbles ring briefly after impact. Many faint, short
      // resonances at varying depths read as fizz, with larger splashes
      // occasionally pushing up through the hiss.
      const density=id==='swash'?279:361;
      for(let t=0;t<end;t+=pick(.23,1.77)/density){
        const i=Math.round(t*rate),j=Math.floor(i/hop),p=noise()*.92;
        const fat=noise()>.844;
        const f=pick(.78,1.21)*(fat?pick(272,1160):pick(1160,6300));
        const power=fat?mid:high;
        const height=.5*(power[0][j]+power[1][j]);
        const amp=height*(fat?1.94:1.86)*Math.pow(pick(.1,1),2.1)*(noise()<0?-1:1);
        const l=amp*Math.sqrt(1-p),r=amp*Math.sqrt(1+p);
        const life=pick(2.8,7.5)/f;
        const n=Math.min(length-i,Math.ceil(5*life*rate)),v=2*Math.PI*f/rate;
        const drop=Math.exp(-1/(life*rate)),rise=pick(.03,.17)/n;
        let a=1,phase=0;
        for(let k=0;k<n;k++){
          phase+=v*(1+rise*k);
          const y=Math.sin(phase)*a;
          left[i+k]+=l*y;right[i+k]+=r*y;
          a*=drop;
        }
      }
    }
    // Keep filter history through the wrap. An equal-power splice on
    // unsynchronised turbulence avoids a notch at the buffer boundary.
    for(let i=0;i<overlap;i++){
      const theta=Math.PI*.5*i/overlap,a=Math.sin(theta),b=Math.cos(theta);
      left[i]=a*left[i]+b*left[i+N];
      right[i]=a*right[i]+b*right[i+N];
    }
    // A soft knee only catches exceptional spikes where several bubble
    // onsets coincide. Match gain between ears to preserve location.
    for(let i=0;i<N;i++){
      const peak=Math.max(Math.abs(left[i]),Math.abs(right[i]));
      if(peak>4.8){
        const gain=(4.8+1.6*Math.tanh((peak-4.8)/1.6))/peak;
        left[i]*=gain;right[i]*=gain;
      }
    }
    put(id,left.slice(0,N),right.slice(0,N));
  }
  build('wind',19.61,0x8311093);
  build('surf',24.37,0x273fc82);
  build('swash',22.71,0x21753bf);
  build('spray',16.97,0x3891dc7);
}
