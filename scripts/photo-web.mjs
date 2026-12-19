import {fileURLToPath} from 'node:url';
import {gzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync,existsSync,mkdirSync} from 'node:fs';
import {compileMaterials} from '../native/photo/bake.mjs';
import {uploadPhoto} from '../native/photo/atlas.mjs';
import {loadStages} from './photo-scene.mjs';
import {islandWeb} from './island-web.mjs';
import {encodedCave} from './island/cave-bake.mjs';

// Separate channels and delta-code each before DEFLATE. Retain the original
// alpha and normal data exactly. HTML carries no external image URLs.
export function compressPlates(bytes){
  const plane=bytes.length/4,stream=Buffer.allocUnsafe(bytes.length);
  for(let c=0;c<4;c++){
    let last=0,k=c*plane;
    for(let i=c;i<bytes.length;i+=4){
      const value=bytes[i];
      stream[k++]=value-last;
      last=value;
    }
  }
  return gzipSync(stream,{level:5});
}
export async function decodePlates(compressed) {
  const gzip=new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
  const planes=new Uint8Array(await new Response(gzip).arrayBuffer());
  if(planes.length!==32504544)throw Error('Incomplete Ultra Water material data');
  const bytes=new Uint8Array(planes.length),size=planes.length/4;
  for(let c=0;c<4;c++){
    let last=0,k=c*size;
    for(let i=c;i<bytes.length;i+=4)bytes[i]=last=(last+planes[k++])&255;
  }
  return bytes;
}
async function webMaterials(){
  const block=document.getElementById('water-materials');
  if(!block)throw Error('Missing embedded Ultra Water materials');
  const encoded=block.textContent.trim();
  block.remove();
  let compressed;
  if(Uint8Array.fromBase64)compressed=Uint8Array.fromBase64(encoded);
  else {
    const raw=atob(encoded);
    compressed=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)compressed[i]=raw.charCodeAt(i);
  }
  return decodePlates(compressed);
}
const base=new URL('../native/photo/',import.meta.url);
function payload(){
  const digest=createHash('sha256');
  for(const name of ['bake.mjs','sources/Cove.visibility','sources/Sky.png','sources/Foam.png',
    'sources/Geology.png','sources/Organic.png','sources/Palm.png','sources/Shore.png'])digest.update(readFileSync(new URL(name,base)));
  const path='.vite/plates-'+digest.digest('hex')+'.gz';
  if(existsSync(path))return readFileSync(path,'base64');
  const data=compressPlates(compileMaterials());
  mkdirSync('.vite',{recursive:true});writeFileSync(path,data);
  return data.toString('base64');
}
export async function photoWebPlugin(){
  const apply=await loadStages();
  const src=fileURLToPath(new URL('../src/',import.meta.url)).replaceAll('\\','/');
  return {
    name:'ultra-water-photo',enforce:'pre',
    transformIndexHtml:{order:'post',handler(){
      return [{tag:'script',attrs:{type:'application/octet-stream',id:'water-materials'},children:payload(),injectTo:'body'}];
    }},
    transform(source,id){
      const file=id.replaceAll('\\','/');
      if(!file.startsWith(src)||!file.endsWith('.js'))return;
      const key=file.slice(src.length);
      let code=islandWeb(apply(source,key),key);
      if(key==='main.js'){
        code=code.replace('__CAVE_MESH__',()=>JSON.stringify(encodedCave()));
        const load='globalThis.__uploadPhoto(device,mipgen)';
        if(!code.includes(load))throw Error('Missing browser atlas hook');
        code=code.replace(load,'uploadPhoto(device,mipgen,await webMaterials())')+
          '\n'+[decodePlates,webMaterials,uploadPhoto].map(f=>f.toString()).join('\n');
      }
      if(code!==source)return {code,map:null};
    },
  };
}
