import {test} from 'node:test';
import assert from 'node:assert/strict';
import {registerHooks} from 'node:module';
import {pathToFileURL} from 'node:url';
import {loadStages} from '../scripts/photo-scene.mjs';
import {islandWeb} from '../scripts/island-web.mjs';
import {outletShift,currentAtlas,riverGrid} from '../scripts/island/estuary.mjs';

const photo=await loadStages(),root=new URL('../src/',import.meta.url).href;
const hooks=registerHooks({load(url,ctx,next){
  const file=next(url,ctx);
  if(!url.startsWith(root)||!url.endsWith('.js'))return file;
  const id=url.slice(root.length);
  return {...file,source:islandWeb(photo(Buffer.from(file.source).toString(),id),id)};
}});
const [{RiverSurface,RIVER_WGSL},{OCEAN_SURFACE_WGSL,CAP_OCEAN_WGSL},
       {riverCenter,riverHalfWidth,buildValley,mountGorge},
       {bakeRiverField},{buildHeadwaters,channel},{buildTerrain}]=await Promise.all([
  import('../src/water/RiverSurface.js'),import('../src/water/OceanSurface.js'),
  import('../src/scene/valley.js'),import('../src/water/riverField.js'),import('../src/scene/headwaters.js'),
  import('../src/scene/terrainGeometry.js'),
]).finally(()=>hooks.deregister());

test('flow atlas follows the eastward bend without changing speed or stretching the plunging pool',()=>{
  const center=z=>outletShift(z),width=()=>7;
  const straight=x=>Math.abs(x)-7;
  const bed={heightAt:(x,z)=>straight(x-center(z)),rocks:[{x:center(95)+4,z:95,r:1.2}]};
  const atlas=currentAtlas(bed,center,width,bakeRiverField);
  const unshifted=bakeRiverField(straight,()=>0,width,[{x:4,z:95,r:1.2}]);
  for(let j=0;j<512;j++){
    const z=(j+.5)*.25-8;
    const k=4*(j*256+128);
    assert.ok(Math.abs(Math.hypot(atlas[k],atlas[k+1])-Math.hypot(unshifted[k],unshifted[k+1]))<1e-6);
    if(z<=65)assert.equal(atlas[k],unshifted[k]);
    if(z>68&&z<115){
      const slope=(center(z+.001)-center(z-.001))/.002;
      assert.ok(Math.abs(atlas[k]/atlas[k+1]-unshifted[k]/unshifted[k+1]-slope)<2e-6);
    }
    assert.equal(atlas[k+16+2],unshifted[k+16+2]);
  }
});

test('every river reach fits the wet channel and the conservative culling bounds',()=>{
  const clamp=x=>Math.min(1,Math.max(0,x));
  const smooth=t=>clamp(t)**2*(3-2*clamp(t));
  for(let i=0;i<=532;i++){
    const z=i*.25,x=riverCenter(z);
    const t=Math.max(0,z-20);
    assert.ok(Math.abs(x-(outletShift(z)+6*Math.sin(t*.105)+4*Math.sin(t*.053)))<1e-7);
    const width=19-7*smooth((z-20)/14),bend=smooth((z-64)/56);
    assert.ok(width>=riverHalfWidth(z));
    assert.ok(Math.abs(x-47*bend)+width<25-9*bend);
    const [lo,hi]=z<=58?[-20,23]:z<=116?[-17,57]:[30,63];
    assert.ok(x-width>=lo&&x+width<=hi);
  }
});

let mounted;
function mountedTerrain(){
  return mounted??=mountGorge(buildTerrain(),buildValley());
}

test('mounted river has a buried source and a continuous submerged path to sea',()=>{
  const terrain=mountedTerrain();
  // The near-vertical waterfall wall itself occupies z=0..0.4. Step from
  // inside the plunge pool past the last river row into the open bay.
  for(let i=8;i<=146*8;i++){
    const z=i/8,bed=terrain.heightAt(riverCenter(z),z);
    assert.ok(bed<0,`dry channel at z=${z} m, elevation=${bed} m`);
  }
  const {vertices,columns}=terrain.headwaters;
  const stride=8*(columns+1);
  let start=0;
  while(vertices[start+2]< -137)start+=stride;
  assert.ok(start<vertices.length);
  for(let i=start;i<start+stride;i+=8){
    const x=vertices[i],y=vertices[i+1],z=vertices[i+2];
    assert.ok(terrain.heightAt(x,z)>y+.3,`exposed spring cut at x=${x}, z=${z}`);
  }
});

test('spring spillway stays wet, foams on impact and clears both banks at full wave height',()=>{
  const terrain=mountedTerrain();
  const {vertices:v,columns,rows}=terrain.headwaters;
  const stride=(columns+1)*8;
  const lip=channel(121.5),pool=channel(119.5);
  assert.ok(lip.level-pool.level>1.45&&lip.width<pool.width);
  assert.ok(channel(120.5).speed>2*pool.speed);
  let samples=0,crestSpread=0;
  for(let j=0;j<rows;j++){
    const row=stride*j,z=v[row+2];
    if(z>=-137){
      for(let k=row;k<row+stride;k+=8){
        assert.ok(Math.abs(v[k])<=25);
        assert.ok(v[k+1]-.20 >= (z<=-100?52:15));
        assert.ok(v[k+1]+.20 <= (z>=-100?55:64));
      }
    }
    if(z < -126 || z > -115)continue;
    const middle=row+columns*4;
    const depth=v[middle+1]-terrain.heightAt(v[middle],z);
    assert.ok(depth>.55,`spring obstructed at z=${z}`);
    if(z===-121.5){
      let high=-Infinity,low=Infinity;
      for(let k=row;k<row+stride;k+=8){
        const h=v[k+1];
        if(terrain.heightAt(v[k],z)>h-.2)continue;
        high=Math.max(h,high);low=Math.min(h,low);
      }
      crestSpread=high-low;
    }
    if(z===-119.5){
      assert.ok(depth>1,'pool too shallow');
      assert.ok(v[middle+7]>.8,'no aeration at impact');
      assert.ok(v[middle+7]>v[middle+7+8*23],'foam blankets sheltered water');
    }
    // Test both interpolated edges between rows. Waves can rise by up
    // to 6.7cm of ripple plus 12.8cm from the foaming roller.
    for(const k of [row,row+columns*8])for(let i=0;i<10;i++){
      const f=i/10;
      const sample=n=>v[k+n]*(1-f)+v[k+n+stride]*f;
      const cover=terrain.heightAt(sample(0),sample(2))-sample(1);
      assert.ok(cover>.20,`exposed edge at x=${sample(0)}, z=${sample(2)}`);
    }
    samples++;
  }
  assert.ok(samples>=22,'too few rows to resolve the spring');
  assert.ok(crestSpread>.4,'missing ledges across the crest');
});

test('one u16 allocation covers near, medium and far draws with coincident boundary rows',()=>{
  const grid=riverGrid(144);
  assert.equal(grid.byteLength,526176);
  let at=0;
  for(const step of [1,2,4]){
    for(let j=0;j<232;j+=step)for(let i=0;i<144;i+=step){
      const a=j*145+i,b=a+145*step;
      assert.ok(grid[at]===a&&grid[at+1]===b&&grid[at+2]===a+step);
      assert.ok(grid[at+3]===b&&grid[at+4]===b+step&&grid[at+5]===a+step);
      at+=6;
    }
  }
  assert.equal(at,grid.length);
});

test('the mouth reads existing ocean depth and never overwrites its water tag',()=>{
  globalThis.GPUBufferUsage??={VERTEX:32,INDEX:16,COPY_DST:8};
  globalThis.GPUTextureUsage??={TEXTURE_BINDING:4,COPY_DST:2};
  globalThis.GPUShaderStage??={VERTEX:1,FRAGMENT:2};
  const keep=s=>s;
  const device={createTexture:()=>({createView(){}}),createBuffer:keep,createShaderModule:keep,
    createRenderPipeline:keep,createBindGroupLayout:keep,createPipelineLayout:keep,createBindGroup:keep,
    queue:{writeTexture(){},writeBuffer(){}}};
  const headwaters=buildHeadwaters([-224,-180,-137,-110,-100,-10,-1,0]);
  const cells={},film={};
  const lake=new RiverSurface(device,{},{},{},{},{},{},{heightAt:()=>-1,rocks:[],headwaters},cells,film);
  assert.equal(lake.fixed.entries[10].resource,cells);
  assert.equal(lake.fixed.entries[11].resource,film);
  assert.equal(lake.mouthPipe.depthStencil.depthWriteEnabled,false);
  assert.equal(lake.mouthPipe.fragment.targets[0].blend.alpha.operation,'max');
  const calls=[];
  const pass={setPipeline(p){this.label=p.label},setBindGroup(){},setVertexBuffer(){},setIndexBuffer(){},
    drawIndexed(count,n,first,base){calls.push({label:this.label,count,first,base})}};
  for(const [height,step] of [[2,1],[61,2],[150,4]]){
    calls.length=0;
    lake.draw(pass,{},{},{},null,[0,height,0]);
    assert.equal(calls.length,4);
    assert.deepEqual(calls.slice(0,3).map(c=>c.base),[0,232*145,464*145]);
    assert.equal(calls.slice(0,3).reduce((n,c)=>n+c.count/3,0),153216/(step*step));
    assert.equal(calls[3].first,2*88*6);
  }
  const planes=new Float32Array(24);
  planes[0]=1;planes[3]=-70;
  lake.draw(pass,{},{},{},planes,[90,4,0]);
  assert.equal(calls.length,4,'all river draws rejected when looking away');
  for(const [direction,offset,start,rows] of [[1,95,4,3],[-1,-105,2,2]]){
    calls.length=0;
    planes[0]=0;planes[2]=direction;planes[3]=offset;
    lake.draw(pass,{},{},{},planes,[0,58,-100]);
    const upper=calls.filter(c=>c.label==='Headwaters');
    assert.equal(upper.length,1,'one continuous headwater draw');
    assert.equal(upper[0].first,start*88*6);
    assert.equal(upper[0].count,rows*88*6);
  }
});

test('web river and ocean shaders compile with matching estuary coverage',
    {skip:!process.env.WATER_WGSL_VALIDATOR},async()=>{
  const {validateWgsl}=await import(pathToFileURL(process.env.WATER_WGSL_VALIDATOR).href);
  for(const source of [RIVER_WGSL,OCEAN_SURFACE_WGSL,CAP_OCEAN_WGSL]){
    const result=await validateWgsl(source);
    assert.ok(result.ok,result.error);
  }
});
