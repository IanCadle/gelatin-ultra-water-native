// Render exactly the same DSP in an AudioWorklet and on the fixed-step clock.
// Keep this file self-contained. Its source is bundled into the worklet.
export const voices=['wind','surf','swash','spray','falls','river','cave','grove','gull','motor','wake','deep','bubbles','plunge','emerge'];
// Control messages contain 15 gains, 15 pans, 15 playback rates, water mix,
// two event counters, scene time, master gain, and a transport generation.
export function createMixer({rate,sources},hz){
  const pos=new Float64Array(15),pitch=new Float64Array(15).fill(1);
  const left=new Float64Array(15),right=new Float64Array(15);
  const attacks=[.24,.19,.13,.058,.14,.17,.21,.26,.25,.095,.19,.055,.09,.006,.006];
  const scale=rate/hz;
  let state,prevStart,prevEnd,epoch,level=0,filterL=0,filterR=0,wet=0;
  function control(p){
    if(epoch!==p[50]){
      if(epoch===undefined||level<.01){
        for(let i=0;i<13;i++)pos[i]=(p[48]*rate)%sources[i].left.length;
      }
      pos[13]=sources[13].left.length;
      pos[14]=sources[14].left.length;
      prevStart=p[46];prevEnd=p[47];epoch=p[50];
    }
    if(p[46]!==prevStart){pos[13]=0;prevStart=p[46];}
    if(p[47]!==prevEnd){pos[14]=0;prevEnd=p[47];}
    state=p;
  }
  function render(l,r){
    const count=l.length,dt=count/hz,p=state;
    l.fill(0);r.fill(0);
    if(!p||(!p[49]&&level<.0001))return;
    const depthDelta=(p[45]-wet)*(-Math.expm1(-dt/.058));
    wet+=depthDelta;
    for(let i=0;i<15;i++){
      // Sound above the surface loses treble underwater. The underwater
      // textures and the entry/exit transients bypass this low pass.
      if(i===11){
        const cut=1-Math.exp(-6.2831853*(350+17650*(1-wet)**4)/hz);
        for(let j=0;j<count;j++){
          filterL+=cut*(l[j]-filterL);filterR+=cut*(r[j]-filterR);
          l[j]+=wet*(filterL-l[j]);r[j]+=wet*(filterR-r[j]);
        }
      }
      const {left:a,right:b}=sources[i],n=a.length;
      const vol=p[i],pan=p[15+i],shot=i>=13;
      let x=pos[i],gl=left[i],gr=right[i],speed=pitch[i];
      if(shot&&x>=n){left[i]=right[i]=0;continue;}
      if(!shot&&!vol&&gl+gr<.00002){
        pos[i]=(x+count*scale*p[30+i])%n;
        left[i]=right[i]=0;pitch[i]=p[30+i];continue;
      }
      const change=-Math.expm1(-dt/attacks[i])/count;
      const dl=change*(vol*Math.sqrt(1-pan)-gl),dr=change*(vol*Math.sqrt(1+pan)-gr);
      const ds=(p[30+i]-speed)*(-Math.expm1(-dt/.112))/count;
      for(let j=0;j<count;j++){
        const k=x|0,h=k+1<n?k+1:0,t=x-k;
        gl+=dl;gr+=dr;
        l[j]+=gl*(a[k]+t*(a[h]-a[k]));
        r[j]+=gr*(b[k]+t*(b[h]-b[k]));
        speed+=ds;x+=speed*scale;
        if(x>=n){if(shot)break;x-=n;}
      }
      pos[i]=x;left[i]=gl;right[i]=gr;pitch[i]=speed;
    }
    const step=(p[49]-level)*(-Math.expm1(-dt/(p[49]>.01?.14:.031)))/count;
    for(let j=0;j<count;j++){
      level+=step;
      const a=l[j]*level,b=r[j]*level;
      l[j]=a/Math.sqrt(1+1.2*a*a);
      r[j]=b/Math.sqrt(1+1.2*b*b);
    }
  }
  return {control,render};
}
