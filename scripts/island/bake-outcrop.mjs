// Build-only helper for the web valley. Match the original 128 direction
// visibility integral so overhangs shade both their neighbours and the bank.
import {registerHooks} from 'node:module';
import {createSpatialWorld} from '@gelatin/engine/sim';
import {surfaceVisibility} from '../surface-visibility.mjs';
import {buildValley} from '../../src/scene/valley.js';
import {transform as base} from '../../native/realism/rocks.mjs';
import {transform} from './outcrop.mjs';

const id='scene/crags.js', target=new URL('../../src/'+id,import.meta.url).href;
const hook=registerHooks({
  load(url,context,next){
    const file=next(url,context);
    if(url===target)file.source=transform(base(file.source.toString(),id),id);
    return file;
  }
});
const {buildCrags}=await import(target).finally(()=>hook.deregister());
const ground=buildValley(), walls=buildCrags(ground.heightAt);
const world=createSpatialWorld();
try{
  for(const {positions,indices} of [ground,walls]){
    world.addBody({type:'static',shape:'trimesh',positions,indices});
  }
  const light=surfaceVisibility(world,{reach:26,bias:.025});
  for(const [name,mesh] of Object.entries({ground,walls})){
    process.stdout.write('export const '+name+' = '+JSON.stringify(light.bake(mesh).replaceAll('\n',''))+';\n');
  }
}finally{
  world.dispose();
}
