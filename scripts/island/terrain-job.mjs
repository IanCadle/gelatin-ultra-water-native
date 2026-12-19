import TerrainWorker from './terrain-worker.mjs?worker&inline';
import {restoreIslandGround} from '../../src/scene/terrainGeometry.js';
import {valleyGround} from '../../src/scene/valley.js';

// A missing worker, an old browser or a blocked blob URL must leave the
// cooperative main-thread generator available. No worker survives startup.
export async function startIslandGround(){
  if(typeof Worker!=='function'||navigator.hardwareConcurrency<=2)return null;
  let worker;
  try{
    worker=new TerrainWorker();
    const meshes=await new Promise((resolve,reject)=>{
      worker.onmessage=e=>resolve(e.data);
      worker.onerror=worker.onmessageerror=e=>{
        e.preventDefault();
        reject(new Error(e.message||'Could not build the island in a worker'));
      };
      worker.postMessage(null);
    });
    restoreIslandGround(meshes.land);
    meshes.drainage.heightAt=valleyGround(meshes.drainage);
    return meshes;
  }catch(error){
    console.warn('Using paced island generation on the main thread.',error);
    return null;
  }finally{
    worker?.terminate();
  }
}
