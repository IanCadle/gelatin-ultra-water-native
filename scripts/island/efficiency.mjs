// Each outer sector already visits 8-ring strips in order. Only exclude
// whole strips that vs_ocean flattens to y=0 AND clips on the same plane.
// The vertex shader deliberately retains the unscaled skirt. Never trim it.
function polarBands(packed,angular) {
  for (const sector of packed.sectors) {
    const stride=16*(angular/packed.sectors.length)*6;
    const end=sector.firstIndex+sector.count;
    const bands=sector.bands=[];
    for(let first=sector.firstIndex+sector.guardCount;first+stride<end;first+=stride){
      let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity,r2=0;
      for(let i=first;i<first+stride;i++) {
        const k=(sector.baseVertex+packed.indices[i])*2;
        const x=packed.verts[k],z=packed.verts[k+1];
        x0=Math.min(x0,x);x1=Math.max(x1,x);
        z0=Math.min(z0,z);z1=Math.max(z1,z);
        r2=Math.max(r2,x*x+z*z);
      }
      const radius=Math.sqrt(r2);
      // vs_ocean bypasses the frustum shortcut at .85 * OUTER.
      if(radius>=OUTER*.85-1)break;
      bands.push({first,end:first+stride,x:(x0+x1)*.5,z:(z0+z1)*.5,
        rx:(x1-x0)*.5,rz:(z1-z0)*.5,radius});
    }
  }
}

function drawSector(pass,s,count,f) {
  let start=s.firstIndex;
  if(f && count===s.count) {
    // Use the exact packed view, projection and grid uniforms. Bound
    // every coordinate independently, including the most distant cell.
    const scale=f[178], px=f[48], py=f[53];
    const mx=Math.sqrt(1+px*px),my=Math.sqrt(1+py*py);
    for(const b of s.bands) {
      const x=f[144]+b.x*scale,z=f[146]+b.z*scale;
      const dx=b.rx*scale,dz=b.rz*scale;
      const nearestZ=f[34]*x+f[42]*z+f[46]-Math.abs(f[34])*dx-Math.abs(f[42])*dz;
      const margin=Math.max(32,b.radius*f[179]*scale*4.5)+1+.001*b.radius*scale;
      const depth=Math.max(-nearestZ,0);
      const left=Math.abs(f[32]*x+f[40]*z+f[44])-Math.abs(f[32])*dx-Math.abs(f[40])*dz;
      const top=Math.abs(f[33]*x+f[41]*z+f[45])-Math.abs(f[33])*dx-Math.abs(f[41])*dz;
      if(nearestZ>margin || left*px>depth+margin*mx || top*py>depth+margin*my) {
        if(start<b.first)pass.drawIndexed(b.first-start,1,start,s.baseVertex);
        start=b.end;
      }
    }
  }
  pass.drawIndexed(s.firstIndex+count-start,1,start,s.baseVertex);
}

// Bind a 16-bit index stream without changing a vertex, winding, instance
// or triangle order. The shingle spans more than 65,536 vertices. Group its
// existing tiles into consecutive vertex windows and set their baseVertex
// at draw time. Keep the unmodified 32-bit array for any future mesh that
// does not fit these bounds. Pad to a full word for queue.writeBuffer.
function packSceneryIndices(indices,range) {
  const end=range.firstIndex+range.count;
  for(let i=0;i<range.firstIndex;i++)if(indices[i]>65535)return indices;
  for(let i=end;i<indices.length;i++)if(indices[i]>65535)return indices;
  const packed=new Uint16Array(indices.length+(indices.length&1));
  packed.set(indices);
  const bases=[];
  let cursor=0,base=0;
  for(const tile of range.tiles) {
    if(tile.firstIndex!==cursor) return indices;
    const start=range.firstIndex+cursor;
    const stop=start+tile.indexCount;
    let lo=Infinity,hi=-Infinity;
    for(let j=start;j<stop;j++){
      lo=Math.min(lo,indices[j]);hi=Math.max(hi,indices[j]);
    }
    if(hi-lo>65535) return indices;
    if(lo<base || hi-base>65535)base=lo;
    bases.push(range.baseVertex+base);
    for(let j=start;j<stop;j++)packed[j]=indices[j]-base;
    cursor+=tile.indexCount;
  }
  if(cursor!==range.count)return indices;
  for(let i=0;i<bases.length;i++)range.tiles[i].baseVertex=bases[i];
  return packed;
}

// Terrain and water start together. Give them one queue so the browser,
// the shore worker and the rest of the desktop have CPU time during boot.
function prepareIslandPipelines(device,msaa,cores=globalThis.navigator?.hardwareConcurrency) {
  const limit=Math.min(6,Math.max(1,Math.floor((Number.isFinite(cores)?cores:4)/2)));
  const waiting=[];
  const pipelineProgress={done:0,total:0,onChange:null};
  let active=0;
  async function compile(descriptor) {
    pipelineProgress.total++;
    if(active<limit)active++;
    else await new Promise(resolve=>waiting.push(resolve));
    try {
      return await device.createRenderPipelineAsync(descriptor);
    } finally {
      // Hand the slot directly to the next caller, even on shader errors.
      const next=waiting.shift();
      if(next)next();
      else active--;
      pipelineProgress.done++;
      pipelineProgress.onChange?.(pipelineProgress.done,pipelineProgress.total);
    }
  }
  return {
    landPipelines:TerrainSystem.prepare(device,msaa,true,compile),
    oceanPipelines:OceanSurface.prepare(device,true,compile),
    pipelineProgress,
  };
}

// All variants finish before frame graph registration. Direct callers
// retain the immediate async path and the synchronous device fallback.
export function transform(source, id) {
  if (!['main.js','scene/terrain.js','water/OceanSurface.js','water/waterWgsl.js',
        'water/UnderwaterPass.js'].includes(id)) return source;
  let code = source.replaceAll('\r\n','\n');
  function edit(from, to) {
    if (code.split(from).length !== 2) throw Error('Check web pipeline in '+id+' near '+from.slice(0,64));
    code = code.replace(from, () => to);
  }
  function extract(start, end, replacement='') {
    const a = code.indexOf(start), b = code.indexOf(end,a);
    if (a<0 || b<a) throw Error('Missing preparation block in '+id+' near '+start);
    const section = code.slice(a,b);
    edit(section,replacement);
    return section;
  }
  if(id==='water/UnderwaterPass.js'){
    // At exactly 2:1 each half-resolution shaft contributes to a 4x4
    // footprint of full-size bilateral gathers. A front surface in all
    // sixteen pixels takes the dry branch, regardless of lens depth.
    // Keep the full kernel at the image edges and on odd-sized canvases.
    const alpha='  let alpha = textureLoad(hdrColorTex, px, 0).a;';
    edit(alpha,alpha+`
  if (alpha>=1.5 && all(vec2i(outDim)*2==fullDim) &&
      all(gid.xy>vec2u(0u)) && all(gid.xy+1u<outDim)) {
    let t=1./vec2f(fullDim);
    let a=textureGather(3,hdrColorTex,linRepSmp,uv-t);
    let b=textureGather(3,hdrColorTex,linRepSmp,uv+vec2f(t.x,-t.y));
    let c=textureGather(3,hdrColorTex,linRepSmp,uv+vec2f(-t.x,t.y));
    let d=textureGather(3,hdrColorTex,linRepSmp,uv+t);
    if(all(min(min(a,b),min(c,d))>=vec4f(1.5))) { return; }
  }`);
  }
  if (id === 'water/waterWgsl.js' && code.includes('let ceiling = min(.272*d,.30/max(.001,k));')) {
    // The crossed wave is capped at .34 * .272 * depth. Its relative
    // height never reaches breakerAt's .12 threshold (also at depth 0).
    // Keep both trains for slopes and displacement. When the cap is zero
    // only phase, direction and frequency still drive the swash film.
    if ((code.match(/let a1 = \.34\*a0;/g)??[]).length!==2 || !code.includes('if (rel <= 0.12 || limit <= 0.0)'))
      throw Error('Recheck crossed-wave breaking bound');
    edit(`  if (rel1 > 0.12 && gate > 0.0) {
    let energy1 = spillEnergy(a1, group, exposure);
    o.foam += breakerAt(xz, ph1, 1.0, a1, rel1, gate * energy1, 0.0).foam;
  }`,'');
    edit('  let rel1 = a1 * invDepth;', '');
    edit('  o.wave0 = vec4f(a0, k0, w0, ph0);','');
    const ph='  let ph0 = w0 * tTr + noisePhase;';
    edit(ph+'\n  let cos0 = cos(ph0);',ph+`
  o.wave0 = vec4f(a0, k0, w0, ph0);
  if (a0 == 0.) { return o; }
  let cos0 = cos(ph0);`);
    edit(ph+'\n  let c0 = 0.5 + 0.5 * cos(ph0);',`  if (a0 == 0.) { return vec3f(0.); }
`+ph+'\n  let c0 = 0.5 + 0.5 * cos(ph0);');
  }
  if (id === 'scene/terrain.js') {
    // Avoid feeding large, invisible holes between visible palm clumps
    // into the geometry pipeline. Shadow views keep their original draw.
    const trim='    while (first < end && !plantVisible(planes, b, end - 1)) end--;';
    edit(trim,trim+`
    if ((end-first)*range.count>6000) {
      let gap=0;
      for (let i=first+1;i<end;i++) {
        if (!plantVisible(planes,b,i)) {gap++; continue;}
        if (gap*range.count>=6000) {
          pass.drawIndexed(range.count,i-gap-first,range.firstIndex,range.baseVertex,first);
          first=i;
        }
        gap=0;
      }
    }`);
    // Keep original indices, material and plant animation. Test the bounds
    // of contiguous reef runs against the same frustum as the parent.
    const reef='  if (reef) applyReefVisibility(reef);';
    edit(reef,reef+`
  function reefRuns(mesh) {
    const tiles=[], {indices,positions}=mesh;
    for (let firstIndex=0;firstIndex<indices.length;firstIndex+=2304) {
      const end=Math.min(firstIndex+2304,indices.length);
      const bounds=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
      for(let i=firstIndex;i<end;i++) {
        const offset=indices[i]*3;
        for(let k=0;k<3;k++){
          // Maximum seagrass motion is .056 on X and .022 on Z.
          bounds[k]=Math.min(bounds[k],positions[offset+k]-.10);
          bounds[k+3]=Math.max(bounds[k+3],positions[offset+k]+.10);
        }
      }
      tiles.push({firstIndex,indexCount:end-firstIndex,bounds});
    }
    return tiles;
  }`);
    edit('reef: reef && pack(reef)', 'reef: reef && {...pack(reef),tiles:reefRuns(reef)}');
    edit(`      const r = scene.reef;
      pass.drawIndexed(r.count, 1, r.firstIndex, r.baseVertex);`,`      drawPebbleTiles(pass,planes,scene.reef,false);`);
    const draw='export function drawPebbleTiles(pass, planes, range, surfaceOnly) {';
    const body=code.slice(code.indexOf(draw),code.indexOf('\n}',code.indexOf(draw)));
    const next=body.replaceAll('range.baseVertex','base')
      .replace('let first = 0, count = 0;','let first = 0, count = 0, base = range.baseVertex;')
      .replace('if (first + count !== tile.firstIndex) {',`const nextBase = tile.baseVertex ?? range.baseVertex;
    if (first + count !== tile.firstIndex || base !== nextBase) {`)
      .replace('first = tile.firstIndex;', 'first = tile.firstIndex;\n      base = nextBase;');
    if(!next.includes('base = nextBase;') || !next.includes('base !== nextBase'))
      throw Error('Recheck scenery vertex windows');
    edit(body,next);
    edit(`    ib: device.createBuffer({ label: inland ? 'uw-valley-indices' : 'uw-coast-indices',
      size: indices.byteLength, usage: GPUBufferUsage.INDEX | GPUBufferUsage.COPY_DST }),
  };`,`  };
  const packedIndices=packSceneryIndices(indices,scene.pebbles);
  scene.indexFormat=packedIndices===indices?'uint32':'uint16';
  scene.ib=device.createBuffer({ label: inland ? 'uw-valley-indices' : 'uw-coast-indices',
    size:packedIndices.byteLength,usage:GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST });`);
    edit('device.queue.writeBuffer(scene.ib, 0, indices);','device.queue.writeBuffer(scene.ib, 0, packedIndices);');
    edit("pass.setIndexBuffer(scene.ib, 'uint32');","pass.setIndexBuffer(scene.ib, scene.indexFormat);");
    edit('function uploadScenery(',packSceneryIndices.toString()+'\n\nfunction uploadScenery(');
    const layout = extract('    const bgl0 = device.createBindGroupLayout(', '    this.mainCamBuf = device.createBuffer(');
    const variants = extract('    this._pipes = new Map();','    // Shadow depth-only pipeline');
    const name = 'export class TerrainSystem {';
    edit(name, name+`
  static prepare(device,msaa,parallel=true,compile) {
    const state=Object.create(TerrainSystem.prototype);
    state.device=device;
    state._compileAsync=parallel && typeof device.createRenderPipelineAsync==='function'
      ? compile ?? device.createRenderPipelineAsync.bind(device) : null;
    state._prepare(device,msaa);
    if(state._compileAsync) {
      // Settle errors immediately even if the page is waiting for the shore
      // worker. The main startup barrier rethrows the original GPU error.
      state.ready=Promise.all(Array.from(state._pipes,async ([key,job])=>{
        state._pipes.set(key,await job);
      })).then(()=>null,error=>error);
      state._compileAsync=null;
    }
    return state;
  }
  _prepare(device,msaa) {
${layout}${variants}  }
`);
    edit('samplers, msaa, sand, strata, shingle) {','samplers, msaa, sand, strata, shingle, prepared = null) {');
    edit('    this.mainCamBuf = device.createBuffer(',`    Object.assign(this,prepared ?? TerrainSystem.prepare(device,msaa,false));
    const {bgl0,bgl1}=this;
    this.mainCamBuf = device.createBuffer(`);
    edit('      p = this.device.createRenderPipeline({', '      const descriptor = {');
    edit('      });\n      this._pipes.set(key, p);',`      };
      p = this._compileAsync ? this._compileAsync(descriptor)
        : this.device.createRenderPipeline(descriptor);
      this._pipes.set(key, p);`);
  }
  if (id === 'water/OceanSurface.js') {
    // The packed guard is a multiple of the original 8-ring index tiles.
    if (!code.includes('const tile = 8;') || !code.includes('const NEAR_GUARD = 6;')
        || !code.includes('let margin = max(32.0, cell * 4.5);'))
      throw Error('Recheck polar strip bounds');
    edit('export function packPolarGrid(',polarBands.toString()+'\n'+drawSector.toString()+'\n\nexport function packPolarGrid(');
    edit('      const g = packPolarGrid(grid);','      const g = packPolarGrid(grid);\n      polarBands(g,grid.angular);');
    edit('for (const s of grid.sectors) renderPass.drawIndexed(s.count, 1, s.firstIndex, s.baseVertex);',
         'for (const s of grid.sectors) drawSector(renderPass,s,s.count,this.sharedFrame);');
    edit('if (count) renderPass.drawIndexed(count, 1, s.firstIndex, s.baseVertex);',
         'if (count) drawSector(renderPass,s,count,this.sharedFrame);');
    edit(`    return {
      gridScale: Math.max(1, absY / 2),
      cellStep: (2 * Math.PI) / (ANGULAR >> this.coarse),
    };`,`    const grid=this._gridParams??={};
    grid.gridScale=Math.max(1,absY/2);
    grid.cellStep=(2*Math.PI)/(ANGULAR>>this.coarse);
    return grid;`);
    // Wind cannot beat an existing wake with more than sqrt(foam)
    // coverage. Strict comparison preserves the original material on ties.
    edit('  if (foam > 0.0) {','  if (foam > 0.0 && wakeCover <= sqrt(foam)) {');
    // The station buffers, index upload and curl shader keep their original
    // initialization order. Only move code independent of simulation state.
    const layout = extract('    const bgl0 = device.createBindGroupLayout(', '    const write = device.createBindGroupLayout(');
    const variants = extract('    const makeSurface = (cullMode,', '    this.bg0 = [0, 1].map(');
    const name = 'export class OceanSurface {';
    edit(name, name+`
  static prepare(device,parallel=true,compile) {
    const state=Object.create(OceanSurface.prototype);
    const asyncBuild=parallel && typeof device.createRenderPipelineAsync==='function';
    state._prepare(device,asyncBuild ? compile ?? device.createRenderPipelineAsync.bind(device)
                                    : device.createRenderPipeline.bind(device));
    if(asyncBuild){
      const jobs=[];
      for(const group of [state,state.debugPipelines,state.noWakePipelines]){
        for(const key of Object.keys(group)){
          const job=group[key];
          if(job && typeof job.then==='function') jobs.push(job.then(pipeline=>{group[key]=pipeline;}));
        }
      }
      state.ready=Promise.all(jobs).then(()=>null,error=>error);
    }
    return state;
  }
  _prepare(device,create){
${layout}
    this.bgl0=bgl0;
    this.mod=mod;
${variants.replace('=> device.createRenderPipeline({','=> create({')}  }
`);
    edit('constructor(device, sharedBuf, ocean, shore, sky, foamView, shadows, samplers) {',
         'constructor(device, sharedBuf, ocean, shore, sky, foamView, shadows, samplers, prepared = null) {');
    const curl='    const write = device.createBindGroupLayout(';
    edit(curl,`    Object.assign(this,prepared ?? OceanSurface.prepare(device,false));
    const {bgl0,mod}=this;
`+curl);
    // The explicit bubble depth output prevents the early hardware depth
    // test. Reject buried fragments after the last derivative, preserving
    // a centimetre for spherical caps (max .516 * .00383 / .36 m). Leave
    // normal water and the curl pipeline on hardware early Z.
    const deriv = '  let dndy = dpdy(Nrm);';
    const reject = `
  let opaqueZ = textureLoad(sceneDepthTex,vec2i(i.clip.xy),0);
  if (opaqueZ>i.clip.z &&
      linearDepthRZ(opaqueZ,nearP,farP)+.01<linearDepthRZ(i.clip.z,nearP,farP)) {
    discard;
  }
`;
    edit(deriv,deriv+'\n${withCaps?'+JSON.stringify(reject)+':""}');
  }
  if (id === 'main.js') {
    // Keep callbacks stable over the frame graph's lifetime. Read the
    // current eye, sky and elapsed time when invoked, never at registration.
    const frame='function registerFrameGraphPasses(msaaCount) {';
    const mirror=extract('(pass, reflCamBuf, reflVP, seaClip) => {',
                         ', terrain.inland ? null : waterVisibility.reflects, timer);','drawReflection');
    const casters='(pass) => terrain.drawFloatersShadow(pass)';
    edit(casters,'drawFloatersShadow');
    edit(frame,frame+'\n  const drawFloatersShadow='+casters+';\n  const drawReflection='+mirror+';');
    edit('  const grid = surface.getGridParams(eye[1]);','  const grid = surface.getGridParams(eye[1]);\n  surface.sharedFrame=f;');
    // The first real wake also primes the rider buffers, floater shadow and
    // hardware-specific pipeline state that a descriptor alone cannot warm.
    // Keep the normal desktop warm-up policy. Cold measurements, mobile
    // allocation and the deterministic initial-view reset stay unchanged.
    const cover="  await setBootProgress(78, 'Warming sea cave and shoreline.', true);";
    if(code.includes(cover))edit(cover,cover+`
  selectView('Surf run');
  const sprayReadback=renderFrame(0);
  await retireFrame(timer.submitted(),sprayReadback);`);
    const start='const meshletReady = loadMeshletWasm().catch(() => null);';
    edit(start,start+`
${prepareIslandPipelines.toString()}
const {landPipelines,oceanPipelines,pipelineProgress}=prepareIslandPipelines(device,quality.msaa);`);
    edit('samplers, quality.msaa, tex.sand, tex.strata, tex.shingle);',
         'samplers, quality.msaa, tex.sand, tex.strata, tex.shingle, landPipelines);');
    const surface='const surface = new OceanSurface(device, sharedBuf, ocean, shore, sky, tex.foam, shadows, samplers);';
    edit(surface,`const waterCompileError=await oceanPipelines.ready;
if(waterCompileError)throw waterCompileError;
const surface = new OceanSurface(device, sharedBuf, ocean, shore, sky, tex.foam, shadows, samplers, oceanPipelines);`);
    const register='\nregisterFrameGraphPasses(quality.msaa);';
    edit(register,`
const landCompileError=await landPipelines.ready;
if(landCompileError)throw landCompileError;
`+register);
  }
  return code;
}
