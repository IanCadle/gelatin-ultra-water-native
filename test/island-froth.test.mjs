import test from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';
import {curlColumns,curlCycles,curlStationWGSL} from '../scripts/island/curl.mjs';

// Use the assembled web WGSL, including the wave field and the wake history.
// Exercise the real Spray constructor with a descriptor-only test device.
const compose=await loadStages();
const root=new URL('../src/',import.meta.url).href;
const hook=registerHooks({
  // The island stage imports the unprocessed common WGSL for the props.
  // Load the transformed copies in a separate module cache namespace.
  resolve(specifier,context,next){
    const result=next(specifier,context);
    return result.url.startsWith(root)&&result.url.endsWith('.js')
      ? {...result,url:result.url+'?froth'} : result;
  },
  load(url,context,next){
    const file=next(url,context);
    if (!url.startsWith(root)||!url.endsWith('.js?froth')) return file;
    const id=url.slice(root.length,url.indexOf('?'));
    const source=compose(Buffer.from(file.source).toString(),id);
    return {...file,source:islandWeb(source,id)};
  }
});
const [{Spray,SPRAY_WGSL},{OCEAN_SURFACE_WGSL}]=await Promise.all([
  import('../src/water/Spray.js'), import('../src/water/OceanSurface.js')
]).finally(()=>hook.deregister());

test('Island spray preserves all cove emitters and shares the shadow and foam textures',()=>{
  globalThis.GPUBufferUsage ??= {COPY_DST:8,STORAGE:128};
  globalThis.GPUShaderStage ??= {VERTEX:1,FRAGMENT:2};
  const identity=x=>x;
  const buffers=[];
  const device={
    queue:{writeBuffer(b,_,data){b.data=data;}},
    createBuffer(d){buffers.push(d);return d;},
    createBindGroupLayout:identity, createBindGroup:identity, createPipelineLayout:identity,
    createRenderPipeline:identity, createShaderModule:identity
  };
  const size=256;
  const data=new Float32Array(size**2*4);
  for (let i=0;i<data.length;i+=4) data[i]=-1.6;
  const sheet={group:{},read:{},enabled:true,first:2,end:curlCycles-1};
  const shore={data,size,extent:1800,foamPhoto:{},spraySun:{},breakerSheet:sheet};
  const samplers={cmp:{}};
  const s=new Spray(device,{}, {parity:0,dispViews:[{},{}]},shore,{}, {}, samplers,[],150000);
  assert.equal(buffers.length,2);
  assert.equal(s.breakerCount,150000);
  assert.equal(s.emitBuf.data.byteLength,150000*16);
  assert.match(SPRAY_WGSL,/let projected = sqrt\(1\.\+stretch2\*sinA\*sinA\)/);
  assert.match(SPRAY_WGSL,/let chord = b\*axial\/projected/);
  assert.match(SPRAY_WGSL,/1\.5\*edge-\.5\*\(exitZ\*exitZ-exitZ\*dz\+dz\*dz\)/);
  for(const group of s.bg0){
    assert.deepEqual(group.entries.map(e=>e.binding),group.layout.entries.map(e=>e.binding));
    assert.equal(group.entries[12].resource,shore.foamPhoto);
    assert.equal(group.entries[13].resource,shore.spraySun);
    assert.equal(group.entries[14].resource,samplers.cmp);
  }
  const {blend}=s.breakerPipe.fragment.targets[0];
  assert.equal(blend.alpha.srcFactor,'zero'); // retain water-facing depth tag
  assert.equal(blend.alpha.dstFactor,'one');
  // Both renderers consume the same solved fold in GPU memory. No
  // private copy and no frame of latency between the edge and spray.
  assert.equal(s.sheetPipe.layout.bindGroupLayouts[2],sheet.read);
  assert.equal(s.sheetPipe.vertex.entryPoint,'vs_spray_sheet');
  assert.ok(SPRAY_WGSL.includes(curlStationWGSL));
  assert.ok(OCEAN_SURFACE_WGSL.includes(curlStationWGSL));
  assert.ok(SPRAY_WGSL.includes('curlSidePoint(station,u,1.,0.)'));
  let active,group2,count=0;
  const pass={
    setPipeline(pipe){active=pipe;},
    setBindGroup(index,bg){if(index===2)group2=bg;},
    draw(vertices,instances,firstVertex,firstInstance){
      if(active!==s.sheetPipe)return;
      assert.equal(group2,sheet.group);
      assert.equal(vertices,3);
      assert.equal(instances,curlColumns*(sheet.end-sheet.first)*8);
      assert.equal(firstVertex,0);
      assert.equal(firstInstance,curlColumns*sheet.first*8);
      count++;
    },
  };
  const depth={};
  s.draw(pass,depth);
  sheet.enabled=false;
  s.draw(pass,depth);
  assert.equal(count,1);
  let next=0,fine=0;
  for(const cell of s.breakerSectors){
    assert.equal(cell.firstInstance,next);
    const [x0,y0,z0,x1,y1,z1]=cell.aabb;
    if(x1-x0<=31.001&&z1-z0<=31.001)fine+=cell.count;
    assert.ok(Math.hypot(9.5,9.5,(y1-y0)/2)<16);
    next+=cell.count;
    for(let j=cell.firstInstance;j<next;j++){
      const x=s.emitBuf.data[j*4],z=s.emitBuf.data[j*4+1];
      assert.ok(x-x0>=9.499 && x1-x>=9.499 && z-z0>=9.499 && z1-z>=9.499);
    }
  }
  assert.equal(next,150000);
  assert.ok(fine>=24000,'the dense cove uses 12 m bins');
});

test('Airborne spray projection and occluded volume integral match direct 3D sampling',()=>{
  // A ray crosses an ellipsoid tilted by theta to the camera. Compare
  // the analytical clip interval to a sum of actual 3D volume densities.
  for (const axial of [1,1.7,2.71]) for(let k=-9;k<=9;k++){
    const theta=k*Math.PI/9,s=Math.sin(theta),c=Math.cos(theta);
    const projected=Math.sqrt(1+(axial*axial-1)*s*s);
    const chord=axial/projected;
    const gradient=(axial*axial-1)*s*c/projected;
    for(const u of [-.81,-.31,0,.52,.99]){
      const v=.07,edge=1-u*u-v*v,x=projected*u;
      const mid=u*gradient,dz=chord*Math.sqrt(edge);
      const density=z=>1.5*(1-v*v-(x*c-z*s)**2-((x*s+z*c)/axial)**2);
      assert.ok(Math.abs(density(mid-dz))<1e-12);
      assert.ok(Math.abs(density(mid+dz))<1e-12);
      let last=0;
      for(const fraction of [0,.05,.33,.5,.71,1]){
        const exit=dz*(fraction*2-1), length=exit+dz;
        const taper=1.5*edge-.5*(exit*exit-exit*dz+dz*dz)/(chord*chord);
        const tau=length*taper/2;
        let total=0;
        for(let j=0;j<512;j++) total+=density(mid-dz+length*(j+.5)/512)*length/1024;
        assert.ok(Math.abs(total-tau)<6e-6);
        const alpha=1-Math.exp(-tau);
        assert.ok(alpha>=last&&alpha<1);
        last=alpha;
      }
    }
  }
});

test('Dispersing crest mist stays diffuse when its trajectory drops below the launch height',()=>{
  assert.match(SPRAY_WGSL,/velocity\.y\*flight,kind==LIP_SPRAY/);
  assert.match(SPRAY_WGSL,/\.38\*radiusRatio\*radiusRatio,kind==LIP_SPRAY/);
  const radius=SPRAY_WGSL.match(/(\.\d+)\+(\.\d+)\*age,mist\);/);
  const initial=Number(radius[1]),rate=Number(radius[2]);
  const dispersed=Number(SPRAY_WGSL.match(/let radiusRatio = min\(1\.,(\.\d+)\/radius\)/)[1]);
  assert.ok(rate>0 && dispersed>initial);
  for(const speed of [.83,1.7,2.6,3.9]){
    let previous=Infinity,landed=false,airborne=false;
    for(let ms=0;ms<=800;ms++){
      const t=ms/1000,flight=(1-Math.exp(-3.9*t))/3.9;
      const lift=speed*flight;
      const y=lift-9.81*(t-flight)/3.9;
      if(y>0)airborne=true;
      if(airborne&&y<0)landed=true;
      if(t<(dispersed-initial)/rate)continue;
      const r=initial+rate*t,ratio=Math.min(1,dispersed/r);
      const opticalMass=r*r*ratio*ratio/(1+2.9*lift*lift);
      assert.ok(opticalMass<=previous+1e-12);
      previous=opticalMass;
    }
    assert.ok(landed);
  }
});

test('Assembled airborne spray and surface foam validate for WebGPU',{skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  assert.match(OCEAN_SURFACE_WGSL,/let cloudTransmission = exp\(-pathFog\)/);
  for (const source of [SPRAY_WGSL,OCEAN_SURFACE_WGSL]){
    const result=await validateWgsl(source);
    assert.ok(result.ok,result.error);
  }
});
