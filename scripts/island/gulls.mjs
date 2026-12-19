// One shared, double-sided mesh in metres. A signed 16-bit coordinate
// resolves 31 microns across the +/- 1 m volume. Keep the normals equally
// precise for the eye glint and the overlapping edges of flight feathers.
import {aabbInFrustum} from '../../src/engine/frustum.js';

const stride=20, instanceFloats=16, header=20;
const budget=Math.floor(.60*1024*1024);
export function gullMesh(buildBody,buildWings){
  const raw=new ArrayBuffer(budget&~3);
  const pos=new Int16Array(raw),tags=new Uint16Array(raw);
  const corners=new Uint16Array(budget>>1);
  let count=0, indices=0;
  const quant=v=>Math.max(-32767,Math.min(32767,Math.round(v*32767)));
  const unit=v=>Math.max(0,Math.min(65535,Math.round(v*65535)));
  function vertex(x,y,z,nx,ny,nz,material,u,v,seed){
    if(!Number.isFinite(x+y+z+nx+ny+nz+material+u+v+seed)||
       Math.max(Math.abs(x),Math.abs(y),Math.abs(z))>1||
       !Number.isInteger(material)||material<0||material>255||
       (count+1)*stride>raw.byteLength)throw Error('Invalid gull vertex '+count);
    const p=count*(stride>>1);
    pos[p]=quant(x);pos[p+1]=quant(y);pos[p+2]=quant(z);pos[p+3]=material;
    pos[p+4]=quant(nx);pos[p+5]=quant(ny);pos[p+6]=quant(nz);pos[p+7]=quant(seed);
    tags[p+8]=unit(u);tags[p+9]=unit(v);
    return count++;
  }
  function triangle(i,j,k){
    if((i|j|k)<0||Math.max(i,j,k)>=count||indices+3>corners.length)
      throw Error('Invalid gull triangle '+indices/3);
    corners[indices++]=i;corners[indices++]=j;corners[indices++]=k;
  }
  buildBody(vertex,triangle);
  buildWings(vertex,triangle);
  if(!count||!indices)throw Error('Empty gull mesh');
  return {vertices:new Uint8Array(raw,0,stride*count),
          corners:corners.subarray(0,(indices+1)&~1),indices};
}

export function gullShader(water,wing,light,count){
  return /* wgsl */`
${water}
struct Bird {
  centre: vec4f,  // world position and span scale
  ahead: vec4f,   // orthogonal frame and phase, effort and bank
  up: vec4f,
  across: vec4f,
}
struct GullFrame {
  vp: mat4x4f,
  eyeTime: vec4f,
  birds: array<Bird,${count}>,
}
@group(0) @binding(0) var<uniform> f:GullFrame;
@group(0) @binding(1) var<uniform> u_w:WaterShared;
@group(0) @binding(2) var skyCube:texture_cube<f32>;
@group(0) @binding(3) var skyIrrCube:texture_cube<f32>;
@group(0) @binding(4) var linClampSmp:sampler;
struct GullVertex {
  @builtin(position) clip: vec4f,
  @location(0) p: vec3f,
  @location(1) n: vec3f,
  @location(2) local: vec3f,
  @location(3) @interpolate(flat) material: u32,
  @location(4) uv: vec2f,
  @location(5) seed: f32,
  @location(6) up: f32,
}
${wing}
@vertex fn vs_gull(@location(0) a:vec4i, @location(1) b:vec4f,
                   @location(2) uv:vec2f, @builtin(instance_index) j:u32)->GullVertex{
  let bird=f.birds[j];
  let basis=mat3x3f(bird.ahead.xyz,bird.up.xyz,bird.across.xyz);
  let rest=vec3f(a.xyz)*(1./32767.);
  var p=rest;
  var n=b.xyz;
  if(a.w>=16){
    let bend=bendGullWing(rest,n,bird.ahead.w,bird.up.w,bird.across.w);
    p=bend[0];
    n=bend[1];
  }
  let position=bird.centre.xyz+basis*(p*bird.centre.w);
  return GullVertex(f.vp*vec4f(position,1.),position,basis*n,rest,u32(a.w),uv,b.w,b.y);
}
${light}
`;
}

export async function createGulls(device,sharedBuf,sky,samplers,parts){
  const {gullCount,writeGulls,gullWingWGSL,gullLightWGSL,water}=parts;
  const frameLength=header+instanceFloats*gullCount;
  const mesh=gullMesh(parts.buildGullBody,parts.buildGullWings);
  const bytes=mesh.vertices.byteLength+mesh.corners.byteLength+2*frameLength*4;
  if(bytes>budget)throw Error('Gull mesh exceeds its GPU budget at '+bytes+' bytes');
  const module=device.createShaderModule({label:'uw-gull-flight',
    code:gullShader(water,gullWingWGSL,gullLightWGSL,gullCount)});
  const layout=device.createBindGroupLayout({entries:[
    {binding:0,visibility:3,buffer:{}},
    {binding:1,visibility:2,buffer:{}},
    {binding:2,visibility:2,texture:{viewDimension:'cube'}},
    {binding:3,visibility:2,texture:{viewDimension:'cube'}},
    {binding:4,visibility:2,sampler:{}},
  ]});
  const common=device.createPipelineLayout({bindGroupLayouts:[layout]});
  const buffers=[{arrayStride:stride,attributes:[
    {shaderLocation:0,offset:0,format:'sint16x4'},
    {shaderLocation:1,offset:8,format:'snorm16x4'},
    {shaderLocation:2,offset:16,format:'unorm16x2'},
  ]}];
  function compile(count){
    const spec={label:'uw-gull-'+count,layout:common,
      vertex:{module,entryPoint:'vs_gull',buffers},
      fragment:{module,entryPoint:'fs_gull',targets:[{format:'rgba16float'}]},
      primitive:{topology:'triangle-list',cullMode:'none'},
      depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'greater-equal'},
      multisample:{count}};
    return device.createRenderPipelineAsync ? device.createRenderPipelineAsync(spec)
                                           : device.createRenderPipeline(spec);
  }
  const [one,four]=await Promise.all([compile(1),compile(4)]);
  function upload(label,data,usage){
    const buffer=device.createBuffer({label,size:data.byteLength,usage:usage|GPUBufferUsage.COPY_DST});
    device.queue.writeBuffer(buffer,0,data);
    return buffer;
  }
  const vertices=upload('uw-gull-form',mesh.vertices,GPUBufferUsage.VERTEX);
  const indices=upload('uw-gull-facets',mesh.corners,GPUBufferUsage.INDEX);
  const indexCount=mesh.indices;
  const flights=new Float32Array(instanceFloats*gullCount);
  let disposed=false;
  // Both views consume the same pose. Distinct uniform buffers prevent the
  // second write in the frame from overwriting the reflected camera.
  function camera(label){
    const frame=new Float32Array(frameLength);
    const buffer=device.createBuffer({label,size:frame.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    const group=device.createBindGroup({layout,entries:[
      {binding:0,resource:{buffer}},{binding:1,resource:{buffer:sharedBuf}},
      {binding:2,resource:sky.cube},{binding:3,resource:sky.irrCube},{binding:4,resource:samplers.linClamp},
    ]});
    let visible=0;
    function select(planes,prewarm=false){
      visible=0;
      if(disposed)return false;
      // One conservative box encloses every wingbeat, including a bank
      // with fully raised tips. Compact only the visible instance records.
      for(let i=0;i<flights.length;i+=instanceFloats){
        const x=flights[i],y=flights[i+1],z=flights[i+2],r=.98*flights[i+3];
        if(!prewarm&&!aabbInFrustum(planes,x-r,y-r,z-r,x+r,y+r,z+r))continue;
        const start=header+instanceFloats*visible++;
        for(let k=0;k<instanceFloats;k++)frame[start+k]=flights[i+k];
      }
      return visible>0;
    }
    function draw(pass,matrix,eye,time,msaa){
      if(!visible||disposed)return;
      frame.set(matrix,0);
      frame[16]=eye[0];frame[17]=eye[1];frame[18]=eye[2];frame[19]=time;
      device.queue.writeBuffer(buffer,0,frame,0,header+instanceFloats*visible);
      pass.setPipeline(msaa===4?four:one);
      pass.setBindGroup(0,group);
      pass.setVertexBuffer(0,vertices);
      pass.setIndexBuffer(indices,'uint16');
      pass.drawIndexed(indexCount,visible);
    }
    return {buffer,select,draw};
  }
  const main=camera('uw-gull-main'),mirror=camera('uw-gull-mirror');
  function destroy(){
    if(disposed)return;
    disposed=true;
    main.buffer.destroy();mirror.buffer.destroy();vertices.destroy();indices.destroy();
  }
  function sample(time){
    if(!disposed)writeGulls(time,flights);
  }
  return {main,mirror,sample,destroy,bytes};
}

export function transform(source,id){
  if(id!=='main.js')return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(a,b){
    if(code.split(a).length!==2)throw Error('Missing gull anchor near '+a.slice(0,60));
    code=code.replace(a,()=>b);
  }
  code=`import {createGulls} from '../scripts/island/gulls.mjs';
import {buildGullBody} from '../scripts/island/gull-body.mjs';
import {buildGullWings,gullWingWGSL} from '../scripts/island/gull-wing.mjs';
import {gullLightWGSL} from '../scripts/island/gull-light.mjs';
import {gullCount,writeGulls} from '../scripts/island/gull-flight.mjs';
import {LIT_WATER_WGSL as gullWater} from './water/waterWgsl.js';
`+code;
  const setup='const sky = new SkySystem(device, mipgen, sharedBuf, samplers, 4, !mobile);';
  edit(setup,setup+`
const gullsReady=createGulls(device,sharedBuf,sky,samplers,
  {buildGullBody,buildGullWings,gullCount,writeGulls,gullWingWGSL,gullLightWGSL,water:gullWater});`);
  const visibility='const waterVisibility = new WaterVisibility(terrain);';
  edit(visibility,visibility+`
const gulls=await gullsReady;
let warmGulls=false;
function reflectCoast(planes){
  return gulls.mirror.select(planes,warmGulls)||waterVisibility.reflects(planes);
}
function releaseGulls(event){
  if(event?.persisted)return;
  window.removeEventListener('pagehide',releaseGulls);
  gulls.destroy();
}
window.addEventListener('pagehide',releaseGulls);
if(import.meta.hot)import.meta.hot.dispose(releaseGulls);`);
  const sync='      waterVisibility.sync(floaters.bodies);';
  edit(sync,sync+'\n      if(!terrain.inland)gulls.sample(elapsed);');
  edit('terrain.inland ? null : waterVisibility.reflects','terrain.inland ? null : reflectCoast');
  const mirror='        terrain.drawReflection(pass, reflCamBuf, reflVP, reflection.height, seaClip, reflection.reflEye);';
  edit(mirror,mirror+'\n        if(!terrain.inland)gulls.mirror.draw(pass,reflection.reflViewProj,reflection.reflEye,elapsed,1);');
  const draw='      terrain.drawMain(pass, ctx.msaa, _activeCam.viewProjReversedZ, curH, _activeCam.eye, reflection.colorView);';
  edit(draw,draw+`
      if(!terrain.inland&&gulls.main.select(_mainPlanes,warmGulls))
        gulls.main.draw(pass,_activeCam.viewProjReversedZ,_activeCam.eye,elapsed,ctx.msaa);`);
  // Exercise both sample counts under the existing startup cover, without
  // another frame, a camera switch, or any change to cold benchmark runs.
  const warm='  const sprayReadback=renderFrame(0);';
  edit(warm,'  warmGulls=true;\n'+warm+'\n  warmGulls=false;');
  return code;
}
