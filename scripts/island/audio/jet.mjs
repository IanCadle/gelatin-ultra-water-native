// Four-stroke triple at 4,800 rpm. Vary the playback rate of the whole
// motor with engine load. The sheet of water behind the nozzle has its
// own clock, so that the last wash can outlive the throttle cut.
export function jetBank(put,rate=24000){
  const tau=2*Math.PI;
  let seed=0x8cba7213;
  function noise(){
    seed^=seed<<13;seed^=seed>>>17;seed^=seed<<5;
    return seed/2147483648;
  }
  // Band-pass resonator with unit peak gain. A few broad, overlapping
  // bands colour each source independently before the stereo reflection.
  function band(hz,q){
    const w=tau*hz/rate,k=Math.sin(w)/(2*q);
    const a=2*Math.cos(w)/(1+k),b=(k-1)/(1+k),c=k/(1+k);
    let i=0,j=0,u=0,v=0;
    return x=>{
      const y=c*(x-j)+a*u+b*v;
      j=i;i=x;v=u;u=y;
      return y;
    };
  }
  function smooth(seconds){
    const k=-Math.expm1(-1/(rate*seconds));
    let state=0;
    return x=>state+=k*(x-state);
  }
  function loop(id,seconds,sample){
    const n=Math.round(rate*seconds),over=Math.round(.44*rate);
    const l=new Float32Array(n+over),r=new Float32Array(n+over);
    for(let i=0;i<l.length;i++) sample(l,r,i);
    // Crossfade after pre-roll so filter transients are inaudible. The
    // first output sample follows the final one in the original signal.
    for(let i=0;i<over;i++){
      const a=.25*tau*(i/(over-1)),u=Math.cos(a),v=Math.sin(a);
      l[i]=u*l[i+n]+v*l[i];
      r[i]=u*r[i+n]+v*r[i];
    }
    put(id,l.slice(0,n),r.slice(0,n));
  }

  const casing=band(153,1.1),drum=band(313,1.04),intake=band(658,1.22);
  const exhaust=band(236,.86),breath=band(1050,.84),clatter=band(2320,.96);
  const flow=smooth(.085),rpm=smooth(.048),load=smooth(.057),shaft=smooth(.00012);
  const pitchJitter=smooth(.006);
  const firing=[1,.83,1.115];
  const wetPipe=band(177,1.42),vent=smooth(.13),dc=smooth(.005);
  let phase=0,cylinder=0,power=1,fuel=1,trim=0,pressure=0;
  function reflection(ms,mix){
    const line=new Float32Array(Math.round(rate*ms*.001));
    const hull=band(280,.85),reflectionBand=band(1140,1.1),hiss=band(1300,.86);
    let i=0;
    return x=>{
      const echo=line[i];
      line[i]=x+.21*echo;
      if(++i===line.length)i=0;
      return x+mix*hull(echo)+.22*reflectionBand(echo)+.054*hiss(noise());
    };
  }
  const ml=reflection(6.2,.29),mr=reflection(10.4,.32);
  loop('motor',11.65,(l,r,i)=>{
    // Three working strokes every two crank revolutions. Small changes
    // in jets of exhaust, intake hiss and firing time break up harmonics.
    const swirl=flow(noise());
    const speed=rpm(2.3*swirl+trim);
    phase+=120/rate*(1+speed+.09*pitchJitter(noise()));
    if(phase>=1){
      phase-=1;
      cylinder=(cylinder+1)%3;
      fuel=.88+.34*noise();
      trim=.07*noise();
      pressure=.79*pressure+.21*noise();
      power=firing[cylinder]*fuel;
    }
    const pulse=Math.exp(-5.9*phase)*(1-Math.exp(-94*phase));
    const shot=power*pulse;
    const air=noise(),gas=noise();
    const body=.49*casing(shot)+.63*drum(shot)+.36*intake(shot);
    const growl=exhaust((.59+1.2*shot)*gas)+.63*breath((.23+shot)*air);
    const splash=wetPipe(noise())*(1.05+1.2*pressure+.7*vent(pressure));
    const tappet=clatter(air*(.047+.32*pulse));
    const level=load(fuel);
    const x=shaft((body+growl+splash+.87*tappet)*(.42+.66*level+2.5*swirl));
    const drive=x/(1+1.4*Math.abs(x));
    const out=drive-dc(drive);
    l[i]=ml(out);
    r[i]=mr(out);
  });

  // The pump sends a dense, shared pressure front astern. Once that
  // front breaks, the two edges throw independent short fans of spray.
  const impact=band(112,.87),churn=band(360,.75);
  const spread=smooth(.15),spray=smooth(.032),bite=smooth(.007);
  function fan(){
    const spume=band(805,.84),mist=band(3100,.74),wash=band(229,.86);
    let fanTime=0,target=0,shell=0,ring=0,hz=0,fall=0;
    const rise=smooth(.0038);
    const decay=Math.exp(-13/rate);
    return (base,swell,foam)=>{
      if(--fanTime<=0){
        target=.48+.46*noise();
        fanTime=rate*(.125+.103*noise());
      }
      target*=decay;
      const burst=rise(target);
      // Trapped air pockets ringing briefly as the water leaves the hull.
      if(noise()>.9981-.004*burst){
        ring=.11+.085*noise();
        hz=tau*(1570+1080*noise())/rate;
        fall=Math.exp(-1/(rate*(.0035+.0018*noise())));
        shell=0;
      }
      shell+=hz;
      hz*=1+32/rate;
      ring*=fall;
      const n=noise(),w=wash(n);
      const lace=spume(n)*(.29+burst*.57)+mist(noise())*(.087+.171*burst);
      return .51*(base+w*(.6+burst)*swell+(lace+ring*Math.sin(shell))*foam);
    };
  }
  const wl=fan(),wr=fan();
  loop('wake',14.3,(l,r,i)=>{
    const swell=Math.max(.33,1+27*spread(noise()));
    const foam=Math.max(.31,.63+.37*swell+9*spray(noise())+2.3*bite(noise()));
    const water=noise();
    const base=(1.36*impact(water)+.77*churn(water))*swell;
    l[i]=wl(base,swell,foam);
    r[i]=wr(base,swell,foam);
  });
}
