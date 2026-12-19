import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {LIT_WATER_WGSL as water} from '../src/water/waterWgsl.js';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb,webStages} from '../scripts/island-web.mjs';
import {buildGullBody} from '../scripts/island/gull-body.mjs';
import {buildGullWings,gullWingWGSL} from '../scripts/island/gull-wing.mjs';
import {gullLightWGSL} from '../scripts/island/gull-light.mjs';
import {gullCount,writeGulls} from '../scripts/island/gull-flight.mjs';
import {transform,createGulls,gullMesh,gullShader} from '../scripts/island/gulls.mjs';

const parts={water,buildGullBody,buildGullWings,gullWingWGSL,gullLightWGSL,gullCount,writeGulls};
const mesh=gullMesh(buildGullBody,buildGullWings);

test('Packing the combined gull preserves seams, normals, individual feather triangles and the wing envelope',()=>{
  const verts=new Int16Array(mesh.vertices.buffer,0,mesh.vertices.byteLength/2);
  const idx=mesh.corners;
  assert.ok(mesh.indices>0&&mesh.indices%3===0&&idx.byteLength%4===0);
  let span=0;
  for(let p=0;p<verts.length;p+=10){
    const norm=Math.hypot(verts[p+4],verts[p+5],verts[p+6])/32767;
    assert.ok(Math.abs(norm-1)<.001);
    span=Math.max(span,Math.abs(verts[p+2])/32767);
    assert.ok(Math.hypot(verts[p],verts[p+1],verts[p+2])/32767<.98);
  }
  assert.ok(span>.7&&span<.74);
  for(let k=0;k<mesh.indices;k+=3){
    const a=10*idx[k],b=10*idx[k+1],c=10*idx[k+2];
    assert.ok(Math.max(a,b,c)<verts.length);
    assert.equal(verts[a+3],verts[b+3]);
    assert.equal(verts[b+3],verts[c+3]);
    const x=verts[b]-verts[a],y=verts[b+1]-verts[a+1],z=verts[b+2]-verts[a+2];
    const u=verts[c]-verts[a],v=verts[c+1]-verts[a+1],w=verts[c+2]-verts[a+2];
    assert.ok(Math.hypot(y*w-z*v,z*u-x*w,x*v-y*u)>0);
  }
});

test('Main and reflected cameras share a flight pose with independent uniforms and no allocation on draw',async()=>{
  globalThis.GPUBufferUsage??={VERTEX:32,INDEX:16,COPY_DST:8,UNIFORM:64};
  const buffers=[],writes=[],pipes=[],draws=[],keep=x=>x;
  const device={createShaderModule:keep,createBindGroupLayout:keep,createPipelineLayout:keep,createBindGroup:keep,
    createRenderPipelineAsync(spec){pipes.push(spec);return Promise.resolve(spec);},
    createBuffer(spec){
      const buffer={...spec,releases:0,destroy(){this.releases++;}};
      buffers.push(buffer);
      return buffer;
    },
    queue:{writeBuffer(buffer,offset,data,start=0,size=data.length){
      assert.ok(offset+size*data.BYTES_PER_ELEMENT<=buffer.size);
      writes.push({buffer,values:data.slice(start,start+size)});
    }}};
  const gulls=await createGulls(device,{}, {cube:{},irrCube:{}},{linClamp:{}},parts);
  assert.deepEqual(pipes.map(p=>p.multisample.count),[1,4]);
  assert.ok(pipes.every(p=>p.primitive.cullMode==='none'&&p.depthStencil.depthWriteEnabled));
  assert.equal(gulls.bytes,buffers.reduce((s,b)=>s+b.size,0));
  assert.ok(gulls.bytes<=.60*1024*1024);
  device.createBuffer=device.createRenderPipelineAsync=()=>assert.fail('allocation after startup');
  const pass={setPipeline(p){this.p=p;},setBindGroup(){},setVertexBuffer(){},setIndexBuffer(){},
    drawIndexed(n,count){draws.push([this.p.multisample.count,n,count]);}};
  const main=new Float32Array(16),mirror=new Float32Array(16),planes=new Float32Array(24);
  main[1]=.6;mirror[1]=-.6;
  const t=1.7;
  gulls.sample(t);
  assert.ok(gulls.main.select(planes));
  assert.ok(gulls.mirror.select(planes));
  gulls.mirror.draw(pass,mirror,[18,-4,132],t,1);
  gulls.main.draw(pass,main,[18,4,132],t,4);
  assert.deepEqual(draws,[[1,mesh.indices,gullCount],[4,mesh.indices,gullCount]]);
  const [a,b]=writes.slice(-2);
  assert.notEqual(a.buffer,b.buffer);
  assert.equal(a.values[17],-4);
  assert.equal(b.values[17],4);
  assert.deepEqual(a.values.slice(20),b.values.slice(20));
  planes[0]=1;planes[3]=-10000;
  assert.equal(gulls.main.select(planes),false);
  gulls.main.draw(pass,main,[18,4,132],t,1);
  assert.equal(draws.length,2);
  assert.equal(writes.length,4);
  gulls.destroy();
  gulls.destroy();
  assert.ok(buffers.every(b=>b.releases===1));
});

test('Only the web shoreline activates the gull pass and mirror visibility includes the flock',async()=>{
  assert.ok(webStages.includes(transform));
  assert.equal(transform('same','water/OceanSurface.js'),'same');
  const id='main.js',source=readFileSync(new URL('../src/main.js',import.meta.url),'utf8');
  const main=islandWeb((await loadStages())(source,id),id);
  assert.match(main,/inGorge = \(terrain\.inland \|\| director\.active\) && cam\.eye\[2\]<104/);
  assert.match(main,/if\(!inGorge\)gulls\.sample\(elapsed\+birdOffset\)/);
  assert.match(main,/elapsed = camWater = birdOffset = fishOffset = 0;/);
  assert.match(main,/gulls\.mirror\.select\(planes,warmGulls\)\|\|waterVisibility\.reflects/);
  assert.match(main,/gulls\.mirror\.draw\(pass,reflection\.reflViewProj,reflection\.reflEye/);
  assert.match(main,/gulls\.main\.draw\(pass,_activeCam\.viewProjReversedZ,_activeCam\.eye,elapsed,ctx\.msaa\)/);
  assert.match(main,/window\.addEventListener\('pagehide',releaseGulls\)/);
});

test('Naga validates the full gull shader',{skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  const shader=gullShader(water,gullWingWGSL,gullLightWGSL,gullCount);
  const result=await validateWgsl(shader);
  assert.ok(result.ok,result.error);
});
