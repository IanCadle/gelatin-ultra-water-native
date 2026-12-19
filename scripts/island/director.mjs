import {islandRoute} from './itinerary.mjs';
import {makeSpline} from './spline.mjs';

// Advance on the same simulation clock as the wake and ocean. No timer,
// animation-frame callback of our own, or view resets at chapter boundaries.
export function createDirector({begin,stage,pose,change}){
  const rows=islandRoute(),sample=makeSpline(rows);
  let time=0,active=false,playing=false,chapter=null;
  const duration=rows.at(-1)[0];
  function notify(){change();api.onChange?.();}
  function stop(){
    if(!active)return;
    active=playing=false;
    notify();
  }
  function start(seconds=0){
    if(!Number.isFinite(seconds)||seconds<0)throw RangeError('Invalid tour time');
    begin();
    active=playing=true;
    chapter=null;
    time=seconds%duration;
    step(0);
  }
  function toggle(){
    if(!active)return start();
    playing=!playing;
    notify();
  }
  function step(dt){
    if(!playing)return;
    time=(time+dt)%duration;
    const frame=sample(time);
    stage(time,frame.eye);
    pose(frame);
    if(frame.chapter!==chapter){chapter=frame.chapter;notify();}
  }
  const api={start,stop,toggle,step,duration,get active(){return active;},
    get playing(){return playing;},get time(){return time;},get chapter(){return chapter;}};
  return api;
}

export function transform(source,id){
  if(id!=='main.js'&&id!=='engine/PostFX.js')return source;
  let code=source;
  function edit(a,b){
    if(code.split(a).length!==2)throw Error('Check drone flight hook near '+a);
    code=code.replace(a,()=>b);
  }
  // The two deep-water passages cross suspended sediment. As the direct
  // light is extinguished the return tends toward diffuse blue skylight.
  // The normal scattering control ends at 0.5, below this dense regime.
  if(id==='engine/PostFX.js'){
    // Keep the user's bloom setting intact when the camera leaves the vault.
    edit('cf[3] = p.bloomStrength;', 'cf[3] = p.bloomStrength * (this.portalBloom ?? 1);');
    edit('col = col * T + returning * diffuse * integral * bounce;',`
  let suspension=smoothstep(.5,1.65,u_w.underParams.x);
  let radiance=mix(diffuse*bounce,vec3f(1.1,1.61,1.83)*(.86+.24*dir.y),suspension);
  col = col * T + returning * radiance * integral;`);
    return code;
  }
  edit('  f[212] = up.scattering; f[213] = up.shafts;',`  const silt=director.active&&frameFullSubmerged?
    flightRamp(1.75,.04,Math.min(Math.abs(director.time-327),Math.abs(director.time-348))):0;
  f[212] = up.scattering+1.75*silt;
  f[213] = up.shafts*(1-silt)*up.scattering/Math.max(1e-6,f[212]);`);
  edit('function clampCamera() {',`
import {createDirector} from '../scripts/island/director.mjs';
const flightDay=sceneSun['Beach walk'],flightDusk=[3.5,335,.22,0];
let stagedLight=null;
let birdOffset=0,fishOffset=0;
function flightRamp(a,b,t){
  const v=Math.min(1,Math.max(0,(t-a)/(b-a)));
  return v*v*(3-2*v);
}
const director=createDirector({
  begin(){
    // One initialization even when starting from the jet ski or the reef.
    selectView('Beach walk');
    freeCamera();
  },
  stage(time,eye){
    // Align the bird pass and the squid's turn with the lens on each
    // lap. Preserve the offsets when the operator takes the controls.
    birdOffset=time-elapsed-185.35;
    fishOffset=time-elapsed-310.35;
    // Bake the next sky in strips well ahead of the two open-water dives.
    // Change environments only while completely below the ocean surface.
    const dusk=time>=327&&time<348;
    stagedLight=time>313&&time<327?flightDusk:time>332&&time<348?flightDay:null;
    setSun(...(dusk?flightDusk:flightDay));
    const shelter=flightRamp(-62,-103,eye[0])*flightRamp(45,19,eye[1])*flightRamp(46,18,Math.abs(eye[2]-186));
    sp.waveDamp[1]=.55-.34*shelter;
    sp.shoreWave[0]=.88-.735*shelter;
    // Launch out of frame, behind the boulder shot. One circuit of the
    // throttle program precedes the rendezvous. The real pilot integrates
    // heave and drives its wake as usual, independent of the camera.
    if(time>=246&&time<286){
      if(!pilot){
        pilot=new JetPilot(floaters,true);
        const cycle=8.5*(17-4.2)+.5*8.5*8.5*(1/5.2-1/5.8);
        pilot.angle-=cycle/pilot.radius;
        pilot.yaw=Math.PI/2-pilot.angle;
        if(time>246.1){
          // A direct rehearsal start can land partway along the arc.
          for(let i=0,n=Math.round((time-246)*60);i<n;i++)pilot.advance(pilot.body,1/60);
        }
      }
    }else if(pilot){
      const index=floaters.bodies.indexOf(pilot.body);
      if(index>=0)floaters.bodies.splice(index,1);
      floaters.layout++;pilot=null;wake.clear();
    }
  },
  pose(frame){
    controls.fovY=frame.fov;
    followOrbit(controls,frame.eye,frame.target);
  },
  change(){updateControls();},
});
function clampCamera() {`);
  edit("  flight, playback,", "  director, flight, playback,");
  edit('  elapsed = camWater = 0;', '  elapsed = camWater = birdOffset = fishOffset = 0;');
  edit('gulls.sample(elapsed);','gulls.sample(elapsed+birdOffset);');
  edit('shoal.draw(pass, _activeCam.viewProjReversedZ, _activeCam.eye, ctx.msaa, elapsed);',
       'shoal.draw(pass, _activeCam.viewProjReversedZ, _activeCam.eye, ctx.msaa, elapsed+fishOffset);');
  edit('  navigation.reset();flight.reset();\n  composed = isInland(name)', '  director.stop();\n  navigation.reset();flight.reset();\n  composed = isInland(name)');
  edit('function freeCamera() {','function freeCamera() {\n  director.stop();');
  edit('  takeHelm(){','  takeHelm(){\n    director.stop();\n    if(pilot?.surf)ui.view="Surf run";');
  edit('function toggleTracking() {','function toggleTracking() {\n  director.stop();');
  edit('function toggleTour() {\n  if (benchmarking) return;',`function toggleTour() {
  if (benchmarking) return;
  if (!args.has('capture') && !args.has('memoryCheck')) {
    if (director.active) director.stop(); else director.start();
    return;
  }`);
  edit('showcase?.sync(ui.view, touring, tracking,',`showcase?.sync(director.active&&webCameras.includes(director.chapter)?director.chapter:ui.view, touring||director.active, tracking,`);
  edit('function renderFrame(dt) {','function renderFrame(dt) {\n  if(director.active&&!director.playing)dt=0;');
  edit('  flight.step(dt);','  flight.step(dt);\n  director.step(dt);');
  edit('      } else if (touring && !mobile) {',`      } else if (director.active && stagedLight && !mobile) {
        sky.prepareTour(encoder, stagedLight, timer);
      } else if (touring && !mobile) {`);
  edit('  inGorge = terrain.inland &&','  inGorge = (terrain.inland || director.active) &&');
  // Use the physical portal position. Exposure must follow the view
  // direction when flying out of the skylight or taking manual control.
  edit('  post.params.exposure = ui.exposure * uwComp *',`  const portal=flightRamp(-92,-106,cam.eye[0])*flightRamp(33,13,cam.eye[1])*
    flightRamp(20,9,Math.abs(cam.eye[2]-186));
  // Keep the bright skylight from veiling the basalt and the falling
  // water. Meter the opening gradually, including the upward exit.
  post.portalBloom=1-.79*portal;
  const flightEV=1.23+portal*(.30+.17*Math.max(0,-cam.forward[0])-1.23);
  post.params.exposure = ui.exposure * uwComp * (director.active?flightEV:`);
  edit("((inspection[ui.view] ?? ui.view) === 'Beach walk' ? 1.23 : 1);",
       "((inspection[ui.view] ?? ui.view) === 'Beach walk' ? 1.23 : 1));");
  edit("selectView(initialView);\nif (args.has('tour') && !suite) toggleTour();",`if(!suite && !args.has('capture') && !args.has('memoryCheck') &&
   (args.has('flythrough') || args.has('tour') || !location.search)){
  director.start();
}else{
  selectView(initialView);
  if (args.has('tour') && !suite) toggleTour();
}`);
  return code;
}
