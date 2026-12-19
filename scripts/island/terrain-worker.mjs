// The worker uses the same Vite scene transforms as the renderer. Transfer
// buffers once, before any GPU uploads or modifications at the gorge seam.
import {buildTerrain} from '../../src/scene/terrainGeometry.js';
import {buildValley} from '../../src/scene/valley.js';
import {buildCrags} from '../../src/scene/crags.js';

self.onmessage=()=>{
  const land=buildTerrain(undefined,true);
  const drainage=buildValley();
  const bankPlates=buildCrags(drainage.heightAt);
  delete drainage.heightAt;
  const buffers=new Set();
  for(const mesh of [land,land.grid,drainage,drainage.headwaters,bankPlates]){
    for(const value of Object.values(mesh)){
      if(ArrayBuffer.isView(value))buffers.add(value.buffer);
    }
  }
  self.postMessage({land,drainage,bankPlates},[...buffers]);
};
