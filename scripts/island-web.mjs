import {transform as speed} from './island/speed.mjs';
import {transform as froth} from './island/froth.mjs';
import {transform as mirror} from './island/mirror.mjs';
import {transform as curl} from './island/curl.mjs';
import {transform as submerged} from './island/submerged.mjs';
import {specializeWake} from './island/ocean-speed.mjs';
import {transform as sand} from './island/sand.mjs';
import {transform as foamDetail} from './island/foam-detail.mjs';
import {transform as breakers} from './island/breakers.mjs';
import {transform as rockshader} from './island/rockshader.mjs';
import {transform as outcrop} from './island/outcrop.mjs';
import {poses,islandAngles,marineAngles,flightAngles} from './island/inspect.mjs';
import {transform as shingle} from './island/shingle.mjs';
import {transform as grains} from './island/grains.mjs';
import {transform as bubblemesh} from './island/bubblemesh.mjs';
import {transform as pacing} from './island/pacing.mjs';
import {transform as grotto} from './island/cave-scene.mjs';
import {transform as tidalLight} from './island/cave-water.mjs';
import {transform as finish} from './island/finish.mjs';
import {transform as efficiency} from './island/efficiency.mjs';
import {transform as highlands} from './island/highlands.mjs';
import {transform as waveLight} from './island/wave-light.mjs';
import {transform as faceFoam} from './island/face-foam.mjs';
import {transform as reefGarden} from './island/reef-garden.mjs';
import {transform as reefRock} from './island/reef-rock.mjs';
import {transform as reefFish} from './island/reef-fish.mjs';
import {transform as fishLight} from './island/fish-light.mjs';
import {transform as reefSquid} from './island/reef-squid.mjs';
import {transform as gulls} from './island/gulls.mjs';
import {transform as highCloud} from './island/high-cloud.mjs';
import {transform as rainforest} from './island/rainforest.mjs';
import {transform as ridgeLight} from './island/ridge-light.mjs';
import {transform as watershed} from './island/watershed.mjs';
import {transform as estuary} from './island/estuary.mjs';
import {transform as ridgeCull} from './island/ridge-cull.mjs';
import {transform as springRock} from './island/spring-rock.mjs';
import {transform as leafLight} from './island/leaf-light.mjs';
import {transform as canopyPass} from './island/canopy-pass.mjs';
import {transform as flight} from './island/flight.mjs';
import {transform as director} from './island/director.mjs';
import {transform as groveBlend} from './island/grove-blend.mjs';
import {transform as sound} from './island/sound.mjs';
import {transform as startup} from './island/startup.mjs';
import {transform as startupTerrain} from './island/startup-terrain.mjs';
import {transform as terrainTransfer} from './island/terrain-transfer.mjs';

// Allow a free coastal camera to get close to individual grains. Keep a
// margin above the 12 cm near plane, and the normal height on tour routes.
export function shoreCamera(code,id){
  if(id!=='main.js')return code;
  const floor=': terrain.heightAt(cam.eye[0], cam.eye[2]) + 0.8;';
  if(code.split(floor).length!==2)throw Error('Check coastal camera floor');
  const anchor="  inspect('Dry strand',";
  if(code.split(anchor).length!==2)throw Error('Missing strand viewpoint');
  const closeups=Object.entries({...poses,...islandAngles,...flightAngles}).map(([name,pose])=>
    '  inspect('+JSON.stringify(name)+', "Beach walk", ...'+JSON.stringify(pose)+');'
  ).join('\n');
  const dive=Object.entries(marineAngles).map(([name,pose])=>
    '  inspect('+JSON.stringify(name)+', "Underwater", ...'+JSON.stringify(pose)+');'
  ).join('\n');
  return code.replace(floor,': terrain.heightAt(cam.eye[0], cam.eye[2]) + (tracking || touring ? .8 : .15);')
    .replace(anchor,closeups+'\n'+dive+'\n'+anchor);
}
export const webStages=[speed,submerged,froth,mirror,curl,specializeWake,sand,foamDetail,breakers,
  rockshader,outcrop,shingle,shoreCamera,grains,bubblemesh,pacing,grotto,tidalLight,finish,efficiency,
  highlands,waveLight,faceFoam,reefGarden,reefRock,reefFish,fishLight,reefSquid,gulls,highCloud,
  rainforest,ridgeLight,watershed,estuary,ridgeCull,springRock,leafLight,canopyPass,groveBlend,flight,director,sound,
  startup,startupTerrain,terrainTransfer];
export function islandWeb(code,id){
  return webStages.reduce((s,fn)=>fn(s,id),code);
}
