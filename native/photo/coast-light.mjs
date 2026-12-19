// Export the exact seeded rock placement from TerrainSystem before upload.
// The visibility field is built offline, avoiding any live RT requirement.
import {registerHooks} from 'node:module';
import {fileURLToPath} from 'node:url';
import {writeFileSync} from 'node:fs';
import assert from 'node:assert/strict';

const here=new URL('../../src/',import.meta.url).href;
const stages=await Promise.all(['../realism/rocks','../realism/foliage','./flora','./bark','./leaves'].map(n=>import(n+'.mjs')));
registerHooks({load(url,ctx,next){
  const m=next(url,ctx);
  if(!url.startsWith(here)||!url.endsWith('.js')) return m;
  const id=url.slice(here.length);
  let code=Buffer.from(m.source).toString().replaceAll('\r\n','\n');
  for(const stage of stages) code=stage.transform(code,id);
  if(id==='scene/terrain.js'){
    function part(a,b){
      const start=code.indexOf(a,code.indexOf('export class TerrainSystem'));
      const end=code.indexOf(b,start+1);
      assert.ok(start>0&&end>start, a);
      return code.slice(start,end);
    }
    code+='\nexport function photoCasters(){const ter=buildTerrain();\n'+
      part('let seed = 7;', 'const { pool: basePool')+
      part('const high = buildForegroundRock();','const highLods =')+
      part('this.rockCount = spots.length;', 'if (!s.local) s.r')+
      '});\n'+part('settleGroves(groves, ter.heightAt,','// The two wave-path')+
      'return {ter,groves,meshes,spots,models:this._modelData,pier:buildPier(ter.heightAt)};}';
  }
  return {...m,source:code};
}});
const {photoCasters,composeTRS}=await import('../../src/scene/terrain.js');
const {ter,groves,meshes,spots,models,pier}=photoCasters.call({});
const left=-44, top=103, w=74,h=64, n=512;
const outside=(x,z)=>x<left-17||x>left+w+17||z<top-17||z>top+h+17;
const parts=[];
function add(mesh,model){
  if(model&&outside(model[12],model[14]))return;
  parts.push({mesh,model});
}
add(pier);
for(let i=0;i<spots.length;i++)add(meshes[i],models.subarray(16*(i+1),16*(i+2)));
for(const [key,pick] of [['palms',()=>groves.close],['scrub',p=>(p.bracken?groves.bracken:groves.thicket).closeLeaves],['grass',()=>groves.marram.closeLeaves]]){
  for(const p of groves[key]){
    if(outside(p.x,p.z))continue;
    const m=new Float32Array(16);
    composeTRS([p.x,p.y,p.z],[0,p.yaw,0],[p.size,p.height,p.size],m,0);
    add(pick(p),m);
  }
}
const positions=new Float32Array(parts.reduce((n,p)=>n+p.mesh.positions.length,0));
const indices=new Uint32Array(parts.reduce((n,p)=>n+p.mesh.indices.length,0));
let v=0,k=0;
for(const {mesh,model:m} of parts){
  const p=mesh.positions;
  if(!m)positions.set(p,v);
  else for(let i=0;i<p.length;i+=3)for(let q=0;q<3;q++)positions[i+v+q]=
    p[i]*m[q]+p[i+1]*m[q+4]+p[i+2]*m[q+8]+m[q+12];
  for(const idx of mesh.indices)indices[k++]=idx+v/3;
  v+=p.length;
}
const origins=new Float32Array(n*n*3);
for(let j=0;j<n*n;j++){
  const x=left+(j%n+.5)*w/n,z=top+(Math.floor(j/n)+.5)*h/n;
  origins.set([x,ter.heightAt(x,z),z],3*j);
}
console.log(parts.length,'instances',indices.length/3,'triangles',n*n,'sample points');
assert.ok(positions.every(Number.isFinite)&&origins.every(Number.isFinite)&&indices.every(i=>i<positions.length/3));
if(!process.argv.includes('--check')){
  const {bakeVisibility}=await import('./raybake.mjs');
  const raw=await bakeVisibility({positions,indices,origins});
  assert.equal(raw.length,n*n);
  // A 3x3 tent suppresses finite-sample noise at the map's 13 cm footprint.
  const field=Buffer.alloc(n*n,255);
  for(let i=n+1;i<n*n-n-1;i++){
    if(i%n===0||i%n===n-1)continue;
    const cross=raw[i-1]+raw[i+1]+raw[i-n]+raw[i+n];
    const diag=raw[i-n-1]+raw[i+n-1]+raw[i+n+1]+raw[i-n+1];
    field[i]=Math.round((4*raw[i]+2*cross+diag)/16);
  }
  const mean=field.reduce((s,x)=>s+x,0)/field.length;
  console.log('Shore visibility',mean/255);
  assert.ok(mean>145&&mean<254&&field.some(x=>x<80));
  writeFileSync(new URL('sources/Cove.visibility',import.meta.url),field);
}
