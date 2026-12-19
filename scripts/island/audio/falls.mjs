// Shared by the audio worker and the fixed-step flight export. Keep this
// function self-contained so it can also run inside the single-file build.
export function fallsBank(put,rate=24000){
  let seed=0x73b716aa;
  function random(){
    seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
    return (seed>>>0)/4294967296;
  }
  const between=(a,b)=>a+(b-a)*random();
  const samples=s=>Math.round(s*rate);
  const tau=2*Math.PI;
  const [hp,bass,low,mid,high]=[30,128,505,2280,8700].map(f=>1-Math.exp(-tau*f/rate));
  const sine=new Float32Array(4096);
  for(let i=0;i<sine.length;i++)sine[i]=Math.sin(i*tau/sine.length);
  let left,right,count;

  // Irregular, independent pulses of pressure, surface churn and aerosol.
  // Update the envelopes in blocks, interpolating their gains per sample.
  function drift(period){
    let a=random(),b=random(),t=random(),speed=96/(rate*period);
    return ()=>{
      t+=speed;
      if(t>1){t-=1;a=b;b=random();speed=96/(rate*period)*between(.7,1.6);}
      return a+(b-a)*t*t*(3-2*t);
    };
  }
  function current(pan,power,body,rush,mist){
    const swell=drift(1.8),gust=drift(.43),roll=drift(.136),foam=drift(.053);
    const l=Math.sqrt(1-pan),r=Math.sqrt(1+pan);
    const delay=samples(.00054*pan),dl=Math.max(0,delay),dr=Math.max(0,-delay);
    let a=0,b=0,c=0,d=0,e=0,A=0,B=0,C=0,D=0;
    const end=count-Math.abs(delay);
    for(let n=0;n<end;n+=96){
      const flow=.74+.52*swell(),wave=gust(),lip=roll(),hiss=foam();
      // Compensate for bandwidth. A single pressure fluctuation excites
      // all four bands, with progressively faster changes towards the top.
      const da=(19.42*power*flow*(.80+.40*wave)-A)/96;
      const db=(10.12*body*flow*(.69+.42*wave+.20*lip)-B)/96;
      const dc=(4.62*rush*flow*(.48+.38*wave+.66*lip)-C)/96;
      const dd=(3.47*mist*flow*(.31+.50*wave+.48*lip+.40*hiss)-D)/96;
      for(let i=n,m=Math.min(end,n+96);i<m;i++){
        const x=random()*2-1;
        a+=hp*(x-a);b+=bass*(x-b);c+=low*(x-c);d+=mid*(x-d);e+=high*(x-e);
        A+=da;B+=db;C+=dc;D+=dd;
        const s=(b-a)*A+(c-b)*B+(d-c)*C+(e-d)*D;
        left[i+dl]+=l*s;right[i+dr]+=r*s;
      }
    }
  }

  // A pinched-off air pocket rings at roughly 3260 / radius(mm) Hz.
  // The initial impact is broadband. Pressure rises as the pocket contracts,
  // then its brief resonance dies away. A packet shares a position and size
  // distribution, so the bubbles travel together instead of sounding like rain.
  function bubble(at,pan,hz,energy,life,bend){
    if(at>=count)return;
    const lag=samples(.00052*pan);
    const l=at+Math.max(0,lag),r=at+Math.max(0,-lag);
    const wl=Math.sqrt(1-pan),wr=Math.sqrt(1+pan);
    const n=Math.min(samples(life),count-Math.max(l,r));
    const decay=Math.exp(-6.91/n),click=Math.exp(-40/n);
    let a=energy,b=1,h=0,phase=0;
    const step=4096*hz/rate;
    for(let i=0;i<n;i++){
      phase+=step*(1+bend*(1-b));
      h+=.68*(random()*2-1-h);
      const v=a*((1-b)*sine[phase&4095]+h*(1.65*b+.24));
      left[l+i]+=v*wl;right[r+i]+=v*wr;
      a*=decay;b*=click;
    }
  }
  function eddies(perSecond,scale,base){
    for(let start=0;start<count;start+=samples(between(.25,1.75)/perSecond)){
      const size=10+Math.floor(22*random()),span=samples(between(.071,.39));
      const hz=base*Math.pow(2,between(-1.17,1.18)),power=scale*between(.18,1.25);
      const p=between(-.69,.69),motion=between(-.18,.18);
      for(let j=0;j<size;j++){
        const t=random(),f=Math.max(175,Math.min(6300,hz*Math.pow(2,between(-1.22,1.35))));
        const life=between(.007,.018)+between(3,10)/f;
        bubble(start+Math.floor(t*span),p+t*motion+between(-.08,.08),f,
          power*(.3+2.8*t*(1-t))*between(.35,1.65),life,between(.015,.16));
      }
    }
  }

  // Diffuse energy returns from the stone and the water on different paths.
  // Eight damped delay lines coupled by a lossless Householder reflection.
  // High frequencies decay much more rapidly than the body of the chamber.
  function vault(){
    const times=[.03217,.03857,.04363,.05041,.05537,.06467,.07213,.08303];
    const lines=times.map(t=>new Float32Array(samples(t)));
    const gain=times.map(t=>Math.pow(.001,t/2.24));
    const head=new Int32Array(8),y=new Float64Array(8);
    for(let i=0;i<count;i++){
      let sum=0;
      for(let k=0;k<8;k++){
        y[k]+=.52*(lines[k][head[k]]-y[k]);
        sum+=y[k];
      }
      const l=left[i],r=right[i];
      sum*=.25;
      for(let k=0;k<8;k++){
        const x=k&1?r:l;
        lines[k][head[k]++]=(k&2?-x:x)*.35+gain[k]*(y[k]-sum);
        if(head[k]===lines[k].length)head[k]=0;
      }
      left[i]=.49*l+.53*(y[0]+y[1]-y[5]-y[6]+y[4]);
      right[i]=.49*r+.53*(y[1]+y[4]-y[2]-y[3]+y[7]);
    }
  }

  function loop(id,seconds,render){
    const length=samples(seconds),pre=samples(.9),fade=samples(1.47);
    count=pre+length+fade;
    left=new Float32Array(count);right=new Float32Array(count);
    render();
    // Sample n-1 and sample 0 are neighbours in the original simulation.
    // Crossfade the independent tails well inside the loop at equal power.
    for(let i=0;i<fade;i++){
      const phase=i*(.5*Math.PI)/(fade-1),a=Math.cos(phase),b=Math.sin(phase);
      left[pre+i]=a*left[pre+length+i]+b*left[pre+i];
      right[pre+i]=a*right[pre+length+i]+b*right[pre+i];
    }
    // Remove pressure offsets and soften the very top of the spray. Prime
    // both filters from the end so the seam does not restart their state.
    const dc=1-Math.exp(-tau*22/rate),air=1-Math.exp(-tau*(id==='cave'?2800:4350)/rate);
    const gain=id==='falls'?.08:id==='river'?.12:.26;
    function finish(input){
      const out=new Float32Array(length);
      let floor=0,top=0;
      for(let i=-samples(.17);i<length;i++){
        const x=input[pre+(i<0?i+length:i)];
        floor+=dc*(x-floor);
        top+=air*(x-floor-top);
        if(i>=0)out[i]=gain*top;
      }
      return out;
    }
    put(id,finish(left),finish(right));
  }
  loop('falls',17.87,()=>{
    current(.025,.53,.42,.17,.028);
    for(const side of [-1,1]){
      current(.87*side,.13,.22,.29,.15);
      current(.42*side,.21,.26,.19,.063);
    }
    eddies(15,.98,675);
  });
  loop('river',19.13,()=>{
    current(-.12,.081,.195,.14,.046);
    for(const side of [-1,1])current(.83*side,.04,.14,.21,.095);
    eddies(16,1.03,1310);
    eddies(5,.85,510);
  });
  loop('cave',23.67,()=>{
    current(.06,.19,.129,.05,.012);
    for(const side of [-1,1])current(.82*side,.065,.089,.064,.018);
    eddies(4,.62,790);
    for(let i=samples(.51);i<count;i+=samples(between(.47,2.34))){
      const pan=between(-.84,.84),amp=between(1.1,2.85);
      bubble(i,pan,between(500,1350),amp,.062,.24);
      bubble(i+samples(between(.006,.021)),pan,between(1650,3370),amp*.49,.031,.19);
      if(random()<.6)bubble(i+samples(between(.066,.207)),pan,between(750,1620),amp*.64,.045,.28);
    }
    vault();
  });
}
