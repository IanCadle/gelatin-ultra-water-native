// Orbit offsets are relative to the hull heading, above the wake. Use
// the filtered sea level to keep pitch and roll out of the horizon.
export function chasePose(pilot,aspect,out,orbit){
  const yaw=pilot.yaw+(orbit?.yaw??0),pitch=orbit?.pitch??Math.atan(.49);
  const [x,y,z]=pilot.body.pos,dx=Math.sin(yaw),dz=Math.cos(yaw);
  const distance=Math.hypot(7.6,7.6*.49)*Math.max(1,Math.min(1.48,.91/aspect))*(orbit?.zoom??1);
  const arm=distance*Math.cos(pitch),lead=2.05*Math.min(1,arm/6);
  const level=pilot.heave+.35*(y-pilot.heave);
  const {eye,target}=out;
  eye[0]=x-arm*dx;eye[1]=level+distance*Math.sin(pitch);eye[2]=z-arm*dz;
  target[0]=x+lead*dx;target[1]=level+.66;target[2]=z+lead*dz;
  return out;
}

// Keyboard focus may be in the game canvas or in the same-origin live
// viewer. Both feed this controller, never two independent sets of keys.
export function mountFlight({controls,canvas,freeCamera,navigation,disabled,takeHelm,refreshTracking}){
  const doc=canvas.ownerDocument,win=doc.defaultView;
  const events=new AbortController(),held=new Set();
  const listen=(target,name,fn)=>target.addEventListener(name,fn,{capture:true,signal:events.signal,passive:false});
  let pointer=null,x=0,y=0,vx=0,vy=0,vz=0,boost=false,rider=null;
  const orbit={};
  function centre(){
    orbit.yaw=0;orbit.pitch=Math.atan(.49);orbit.zoom=1;
  }
  function release(){
    const id=pointer;pointer=null;
    if(id!==null&&canvas.hasPointerCapture?.(id))canvas.releasePointerCapture(id);
  }
  function clear(){
    held.clear();boost=false;
    vx=vy=vz=0;
    rider?.keys.clear();
    release();
  }
  function reset(){
    clear();
    if(rider){rider=null;api.onMode?.(false);}
  }
  function toggleJet(){
    if(disabled())return;
    clear();navigation.reset();
    if(rider){
      rider=null;
      freeCamera();
    }else{
      centre();
      rider=takeHelm();
      if(!rider.manual){rider.manualSince=rider.time;rider.manual=true;}
      // Retire the scripted route's terrain bounds before the first manual frame.
      refreshTracking?.();
    }
    api.onMode?.(!!rider);
  }
  function key(e){
    if(disabled())return;
    const code=e.code,down=e.type==='keydown';
    if(!down){
      boost=e.shiftKey;
      if(held.delete(code)){
        rider?.steer(code,false);
        e.stopImmediatePropagation();
      }
      return;
    }
    if(e.defaultPrevented||e.ctrlKey||e.altKey||e.metaKey||e.isComposing||e.target?.isContentEditable||
        e.target?.closest?.('input,select,textarea,[role="textbox"],[role="slider"],#tuning'))return;
    if(code==='KeyJ'){
      e.preventDefault();e.stopImmediatePropagation();
      if(!e.repeat)toggleJet();
      return;
    }
    if(rider){
      if(code==='KeyR'){
        e.preventDefault();e.stopImmediatePropagation();centre();return;
      }
      if(!/^Key[WASD]$/.test(code))return;
      e.preventDefault();e.stopImmediatePropagation();
      if(!e.repeat){held.add(code);rider.steer(code,true);}
      return;
    }
    boost=e.shiftKey;
    if(code==='Space'&&e.target?.closest?.('button,a,[role="button"]'))return;
    if(code!=='Space'&&!/^Key[WASDQEC]$/.test(code))return;
    e.preventDefault();e.stopImmediatePropagation();
    if(e.repeat)return;
    if(!held.size){navigation.reset();freeCamera();api.onMove?.();}
    held.add(code);
  }
  function start(e){
    if(disabled()||e.target!==canvas||e.pointerType==='touch')return;
    if(rider)e.stopImmediatePropagation();
    if(e.button!==0||pointer!==null)return;
    e.stopImmediatePropagation();
    canvas.focus?.({preventScroll:true});
    if(!rider){navigation.reset();freeCamera();api.onMove?.();}
    pointer=e.pointerId;x=e.clientX;y=e.clientY;
    try{canvas.setPointerCapture(pointer);}catch{ /* pointerup also listens on window */ }
  }
  function look(e){
    if(pointer!==e.pointerId||disabled())return;
    e.stopImmediatePropagation();
    const dx=e.clientX-x,dy=e.clientY-y;
    x=e.clientX;y=e.clientY;
    if(rider){
      orbit.yaw-=dx*.005;
      orbit.pitch=Math.min(1.32,Math.max(.24,orbit.pitch+dy*.004));
      return;
    }
    // Move the aim point around the eye. Updating orbit angles alone
    // would swing the camera around a far-away landmark instead.
    const {yaw,pitch,distance:r,target,desiredTarget}=controls;
    const a=yaw-dx*.0031,b=Math.max(-1.552,Math.min(1.552,pitch+dy*.0031));
    const old=r*Math.cos(pitch),next=r*Math.cos(b);
    target[0]+=old*Math.sin(yaw)-next*Math.sin(a);
    target[1]+=r*(Math.sin(pitch)-Math.sin(b));
    target[2]+=old*Math.cos(yaw)-next*Math.cos(a);
    for(let i=0;i<3;i++)desiredTarget[i]=target[i];
    controls.desiredDistance=r;
    controls.yaw=controls.desiredYaw=a;
    controls.pitch=controls.desiredPitch=b;
  }
  function step(dt){
    if(rider||!(held.size||vx||vy||vz))return;
    if(disabled())return reset();
    if(!(dt>0))return;
    dt=Math.min(dt,.08);
    const ahead=Number(held.has('KeyW'))-Number(held.has('KeyS'));
    const side=Number(held.has('KeyD'))-Number(held.has('KeyA'));
    const rise=Number(held.has('Space')||held.has('KeyE'))-Number(held.has('KeyQ'));
    const {target,desiredTarget,yaw,pitch}=controls;
    const sin=Math.sin(yaw),cos=Math.cos(yaw),h=ahead*Math.cos(pitch);
    const dx=side*cos-h*sin,dy=rise-ahead*Math.sin(pitch),dz=-side*sin-h*cos;
    const speed=(held.has('KeyC')?3:boost?58:18)/Math.max(1,Math.hypot(dx,dy,dz));
    const u=dx*speed,v=dy*speed,w=dz*speed;
    const rate=held.size?19:32;
    const gain=controls.reducedMotion?1:-Math.expm1(-rate*dt);
    const lag=controls.reducedMotion?0:gain/rate;
    const mx=dt*u+(vx-u)*lag,my=dt*v+(vy-v)*lag,mz=dt*w+(vz-w)*lag;
    vx+=(u-vx)*gain;vy+=(v-vy)*gain;vz+=(w-vz)*gain;
    if(!held.size&&Math.abs(vx)+Math.abs(vy)+Math.abs(vz)<.00001)vx=vy=vz=0;
    target[0]+=mx;target[1]+=my;target[2]+=mz;
    desiredTarget[0]+=mx;desiredTarget[1]+=my;desiredTarget[2]+=mz;
  }
  const api={step,key,toggleJet,reset,clear,orbit,centre,get riding(){return !!rider;},dispose(){reset();events.abort();}};
  listen(win,'keydown',key);listen(win,'keyup',key);
  listen(win,'pointerdown',start);listen(win,'pointermove',look);
  listen(win,'wheel',e=>{
    if(!rider||e.target!==canvas||e.ctrlKey||e.metaKey)return;
    e.preventDefault();e.stopImmediatePropagation();
    const pixels=e.deltaY*(e.deltaMode===1?16:e.deltaMode===2?400:1);
    orbit.zoom=Math.min(2.6,Math.max(.61,orbit.zoom*Math.exp(.0011*pixels)));
  });
  for(const name of ['pointerup','pointercancel','lostpointercapture'])
    listen(win,name,e=>{if(pointer===e.pointerId)release();});
  listen(win,'blur',clear);listen(doc,'visibilitychange',clear);
  listen(doc,'focusin',e=>{if(e.target?.closest?.('input,select,textarea,#tuning'))clear();});
  return api;
}

export function transform(code,id){
  if(id!=='main.js')return code;
  function edit(a,b){
    if(code.split(a).length!==2)throw Error('Check flight hook near '+a);
    code=code.replace(a,()=>b);
  }
  edit('function followTrack() {',chasePose.toString()+`
function followTrack() {
  if(flight.riding && pilot){
    const {eye,target}=chasePose(pilot,curW/Math.max(curH,1),trackingPose,flight.orbit);
    followOrbit(controls,eye,target);
    return;
  }`);
  edit('function clampCamera() {',mountFlight.toString()+`
const flight=mountFlight({
  controls,canvas:viewer.canvas,freeCamera,navigation,
  disabled:()=>benchmarking||args.has('capture')||args.has('memoryCheck'),
  takeHelm(){
    if(!pilot)selectView('Jet ski chase');
    tracking=true;touring=false;composed=false;
    controls.fovY=50*Math.PI/180;
    return pilot;
  },
  refreshTracking(){updateControls();followTrack();},
});
function clampCamera() {`);
  edit('  navigation.step(dt);','  navigation.step(dt);\n  flight.step(dt);');
  edit('window.app = {\n  playback,','window.app = {\n  flight, playback,');
  edit('  showcase?.sync(ui.view, touring, tracking, !!pilot);',
    '  showcase?.sync(ui.view, touring, tracking, mobile ? !!pilot : flight.riding);');
  edit('function clampCamera() {',`if(!mobile&&!args.has('clean')&&!args.has('capture')&&!args.has('memoryCheck')){
  const move=document.querySelector('#moveHint .keys');
  const drive=document.querySelector('#driveHint .keys');
  const look=document.querySelector('.guidance > .keys');
  if(move)move.textContent='WASD fly drone · Space/E up · Q down · Shift boost · C slow · J drive jet ski';
  if(drive)drive.parentElement.textContent='W/S speed · A/D steer · Drag orbit · Scroll zoom · R centre · J fly drone';
  if(look)look.textContent='Drag to look · Scroll to zoom · H to hide';
}
function clampCamera() {`);
  // The native navigation object owns scene switches, benchmark entry
  // and pilot tracking resets. Apply the same lifecycle to held keys.
  code=code.replaceAll('\n  navigation.reset();','\n  navigation.reset();flight.reset();');
  return code;
}
