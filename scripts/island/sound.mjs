export function transform(source,id){
  if(id!=='main.js')return source;
  function edit(from,to){
    if(source.split(from).length!==2)throw Error('Check island sound hook near '+from);
    source=source.replace(from,()=>to);
  }
  edit('const flight=mountFlight({',`
import {mountSound} from '../scripts/island/audio/live.mjs';
const sound=args.has('capture')||args.has('memoryCheck')||args.has('suite')||args.has('profile')
  ?null:mountSound(viewer.canvas,!args.has('clean'));
const flight=mountFlight({`);
  edit('  director, flight, playback,','  sound, director, flight, playback,');
  edit('  timer.endFrame();\n  return readback;',`  timer.endFrame();
  if(sound&&!benchmarking)sound.frame(dt,director.active?director.time:elapsed,cam,frameSubmerged,camWater,
    pilot,!director.active||director.playing);
  return readback;`);
  return source;
}
