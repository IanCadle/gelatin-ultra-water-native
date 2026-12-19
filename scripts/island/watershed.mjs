// Both cameras use the same metre coordinates. Keep the dense plunge
// pool mesh at the origin and steer only the downstream reach east so
// the distributary clears the beach path and the pier.
export const watershedAngles={
  'Island spring':[[-3.5,62.3,-110.4],[-2.1,61.7,-122]],
  'Spring overlook':[[3.8,75.5,-99],[-3.1,61.4,-121]],
  'Spring ledge':[[-5.6,60.75,-116.2],[-1.4,60.65,-121.8]],
  'Crown detail':[[6.4,81.1,-116.4],[11.1,80.7,-121.9]],
  'Island basin':[[158,381,567],[0,8,4]],
  'Gorge flight':[[31,103,134],[0,15,-6]],
  'River mouth':[[65,14,176],[42,3,104]],
  'From the falls':[[0,45,-10],[12,2,125]],
  'Forest slope':[[-41,6,164],[-76,34,26]],
};
function delta(z) {
  return 54*smooth(65,125,z);
}

// Build the obstruction field from the same embedded stones the camera
// sees. Sink each foot through the bed without lifting the exposed crown.
export function springStones(heightAt,seated,spots){
  for(const [x,z,r,crest,yaw] of [
    [-2.8,-121.05,.71,60.98,1.04],[-4.05,-121.1,.46,60.68,4.3],
    [-1.2,-118.4,.62,59.63,2.81],[-1.53,-118.21,.26,59.36,.31],
    [-5.85,-119.4,.79,59.94,3.4],[-5.32,-119.22,.42,59.62,1.96],
    [-6.17,-118.7,.35,59.43,2.3],[.42,-120.33,.54,60.07,1.24],
    [.98,-119.76,.86,60.22,2.18],[1.2,-118.75,.47,59.6,3.72],
  ]){
    const bed=heightAt(x,z);
    if(bed>=crest)continue;
    const sy=Math.max(r*.81,(crest-bed)*.86);
    const b={x,y:crest-sy,z,r,sy,rotation:[.11+.089*yaw,yaw,.09+.074*yaw]};
    seated.push(b);spots.push(b);
  }
}

// Pockets of ferns on the wettest shelves follow the bank rather than a
// line of constant elevation. Keep roots below the actual rendered faces.
export function springPlants(heightAt,groves){
  let state=3719;
  const rng=()=>(state=Math.imul(state,1664525)+1013904223>>>0)/4294967296;
  for(const side of [-1,1])for(let i=0;i<15;i++){
    const s=112+rng()*14,group=.51+.57*rng();
    for(let j=0;j<6;j++){
      const z=-s+(rng()-.5)*2.7,x=-2.8+side*(5.1+4.9*rng());
      const y=heightAt(x,z);
      if(y<59.75||y>69||z< -121.5&&Math.abs(x+2.1)<5.7)continue;
      const dx=heightAt(x-.23,z)-heightAt(x+.23,z),dz=heightAt(x,z-.23)-heightAt(x,z+.23);
      const slope=Math.hypot(dx,dz);
      if(slope>1.58)continue;
      const size=group*(.53+.84*rng())/(1+.36*slope);
      groves.scrub.push({x,y:y-.05,z,yaw:Math.atan2(dx,dz)+rng()-.5,size,
        height:size*(.85+.68*rng()),bracken:rng()<.67});
    }
  }
}

// Combine two nonuniform triangulations. The overlap is solid terrain:
// the apron of the inset dips below the mountain before its last row,
// and the original ground dips below the new bed before the first rapid.
// Sample the upper of the two actual triangle planes for objects and eyes.
export function mountGorge(land, gorge) {
  const {east,north,positions:p,indices:ix}=gorge;
  const cols=east.length, rows=north.length;
  const drift=Float32Array.from(north,delta);
  const original=land.heightAt, bed=gorge.heightAt;
  const q=land.positions;
  const shaped=new Float32Array(p.length/3);
  function inset(x,z){
    if(z< -149||z>146||Math.abs(x)>48)return 0;
    const cliff=1-smooth(10,39,Math.abs(z));
    const taper=smooth(61,120,z);
    const rib=1.55*Math.sin(x*.16+z*.24)+1.2*Math.cos(x*.09-z*.14);
    const rim=22+8*cliff-8*taper;
    const side=1-smooth(rim,rim+16,Math.abs(x)+rib);
    const outlet=smooth(88,123,z)*smooth(7,16,Math.abs(x-localCenter(z)));
    return side*(1-outlet)*smooth(-146,-116,z)*(1-smooth(121,145,z));
  }
  function local(x,z){
    const j=lower(north,z), t=(z-north[j])/(north[j+1]-north[j]);
    return x-mix(drift[j],drift[j+1],t);
  }
  // Keep a rock cap over the spring so the ribbon emerges within the
  // catchment rather than ending on a horizontal row in open air.
  function join(x,z,coast,river,f) {
    const y=mix(coast,river,f);
    if(z>=-109||z< -166||Math.abs(x)>36)return y;
    const cap=71+3*Math.sin(x*.31+z*.17)+2*Math.sin(.36*z-.13*x);
    const support=(1-smooth(17,36,Math.abs(x)))*smooth(-166,-148,z)*(1-smooth(-135,-119,z));
    const mountain=y+support*Math.max(0,cap-y);
    if(z<=-131)return mountain;
    const lip=smooth(119.3,121.95,-z);
    const outlet=smooth(109,117,-z)*(1-smooth(126.5,130.5,-z));
    const offset=x+2.1+2.35*smooth(-120,-115,z);
    const edge=Math.abs(offset)+.19*Math.sin(1.27*x+.86*z)+.13*Math.cos(1.17*z-.4*x);
    // A deep, irregularly scoured pool and a stony apron. The recess
    // extends behind the visible arch and closes under intact rock.
    const radius=3.9-1.10*lip;
    const pool=57.69+2.14*lip+.096*Math.cos(2.3*x+z)+.056*Math.sin(2.3*z-.19*x);
    return mix(mountain,pool,outlet*(1-smooth(radius,radius+1.95,edge)));
  }
  // Compute both sides before mutating either of the source samplers.
  for(let j=0;j<rows;j++)for(let i=0;i<cols;i++){
    const k=j*cols+i,x=east[i],z=north[j],wx=x+drift[j],f=inset(x,z);
    const base=original(wx,z);
    // The outermost ring must be buried. Inland the relief can exceed
    // 20 m per cell. On the tidal flats that much overlap cuts a trench
    // through the sand between grids, so use a shallow shared shoal.
    const margin=mix(24,.18,smooth(95,117,z));
    shaped[k]=join(x,z,base,p[k*3+1],f)-margin*(1-smooth(0,.48,f));
  }
  for(let k=0;k<q.length;k+=3){
    const wx=q[k],z=q[k+2];
    if(z< -166||z>146||wx< -50||wx>104)continue;
    const x=local(wx,z),f=inset(x,z);
    if(!f&&z>=-116)continue;
    const base=q[k+1], y=join(x,z,base,bed(x,z),f);
    // A coarse triangle must clear the vertical 16 m fall as well as
    // the elevated meanders. Never let the ocean floor pierce the river.
    q[k+1]=mix(y,mix(-9,y-.16,smooth(95,117,z)),smooth(.45,.85,f));
  }
  for(let k=0;k<shaped.length;k++){
    p[3*k]+=drift[Math.floor(k/cols)];
    p[3*k+1]=shaped[k];
  }
  land.normals=computeVertexNormals(q,land.indices,true);
  gorge.normals=computeVertexNormals(p,ix);
  // Culling ranges must include the new channel and the spring cap.
  for(const t of land.tiles){
    const b=t.aabb;
    if(b[3]<-50||b[0]>104||b[5]<-166||b[2]>146)continue;
    for(let n=t.firstIndex;n<t.firstIndex+t.indexCount;n++){
      const y=q[3*land.indices[n]+1];
      b[1]=Math.min(b[1],y);b[4]=Math.max(b[4],y);
    }
    land.aabb[4]=Math.max(land.aabb[4],b[4]);
    land.aboveAabb[4]=Math.max(land.aboveAabb[4],b[4]);
  }
  const keep=[],tiles=[];
  for(const tile of gorge.tiles){
    const firstIndex=keep.length;
    const b=[Infinity,Infinity,Infinity,-Infinity,-Infinity,-Infinity];
    for(let n=tile.firstIndex;n<tile.firstIndex+tile.indexCount;n+=3){
      const a=ix[n],c=ix[n+1],d=ix[n+2];
      if(!inset(east[a%cols],p[a*3+2])&&!inset(east[c%cols],p[c*3+2])&&!inset(east[d%cols],p[d*3+2]))continue;
      keep.push(a,c,d);
      for(let l=n;l<n+3;l++)for(let axis=0;axis<3;axis++){
        const v=p[3*ix[l]+axis];
        b[axis]=Math.min(b[axis],v);
        b[axis+3]=Math.max(b[axis+3],v);
      }
    }
    if(keep.length>firstIndex)tiles.push({bounds:b,firstIndex,indexCount:keep.length-firstIndex});
  }
  gorge.tiles=tiles;
  gorge.indices=new Uint32Array(keep);
  function heightAt(x,z){
    const base=original(x,z);
    if(z< -149||z>146||x< -50||x>104)return base;
    const u=local(x,z);
    return Math.abs(u)>48?base:Math.max(base,bed(u,z));
  }
  heightAt.upperBound=(x,z,r)=>x+r< -50||x-r>104||z+r< -166||z-r>146?
    original.upperBound(x,z,r):Math.max(land.aabb[4],100);
  land.heightAt=gorge.heightAt=heightAt;
  return gorge;
}

// Visibility is baked on the original grid. Compact only after applying
// that bake. The discarded mountain skirt has no exposed triangles.
export function compactGorge(t,vertices) {
  const ids=new Uint32Array(t.positions.length/3);
  const indices=new Uint32Array(t.indices.length);
  let count=0;
  for(let i=0;i<t.indices.length;i++){
    const n=t.indices[i];
    if(!ids[n])ids[n]=++count;
    indices[i]=ids[n]-1;
  }
  const out=new Float32Array(count*9);
  for(let i=0;i<ids.length;i++)if(ids[i])out.set(vertices.subarray(i*9,i*9+9),(ids[i]-1)*9);
  if(count>=65536)return {vertices:out,indices};
  const packed=new Uint16Array(indices.length+(indices.length&1));
  packed.set(indices);
  return {vertices:out,indices:packed};
}

export function transform(source,id){
  if(!['scene/valley.js','scene/valleyVisibility.js','scene/terrain.js','scene/sky.js','main.js'].includes(id))return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(a,b){
    if(code.split(a).length!==2)throw Error('Check watershed in '+id+' near '+a);
    code=code.replace(a,()=>b);
  }
  // With the river resident from frame zero the old tour scratch image
  // overlaps the renderer's temporary startup attachments. Stage the
  // same full-size scratch image after that first render, before play.
  if(id==='scene/sky.js'){
    edit('    if (stageTour) {','    if (stageTour) this.stageTourImage=()=>{\n      this.stageTourImage=null;');
    edit('    }\n\n    this.bgBgl =','    };\n\n    this.bgBgl =');
  }
  if(id==='scene/valley.js'){
    edit('[[-100, 26], [-56, 14]','[[-136, 18], [-100, 72], [-56, 14]');
    edit('export function riverCenter(z) {',delta.toString()+'\nexport function riverCenter(z) {return localCenter(z)+delta(z);}\nfunction localCenter(z) {');
    edit('center = riverCenter(z), width','center = localCenter(z), width');
    edit('return { positions, normals, colors, indices, heightAt, tiles, headwaters:', 'return { east, north, positions, normals, colors, indices, heightAt, tiles, headwaters:');
    code+='\nexport '+mountGorge.toString()+'\n';
  }
  if(id==='scene/valleyVisibility.js'){
    // Reuse the old light bake only on its original grid. Gather a local
    // sky horizon on new rows and darken the pocket under the overhang.
    edit('  unpack(valley.colors, ground, .44);',`  const {colors,north,east,positions:p,heightAt}=valley;
  const n=east.length,start=north.indexOf(-100);
  const coarse=new Float32Array(colors.length-3*n*(start-26));
  unpack(coarse,ground,.44);
  for(let k=start*n*3+1;k<colors.length;k+=3)colors[k]=coarse[k-3*n*(start-26)];
  for(let k=0;k<start*n*3;k+=3){
    const x=p[k],y=p[k+1],z=p[k+2];
    if(z< -149||Math.abs(x)>48){colors[k+1]=1;continue;}
    let shade=0;
    for(let i=0;i<8;i++){
      const a=i*.78539816,dx=Math.cos(a),dz=Math.sin(a);
      let slope=0;
      for(let r=1.25;r<=10;r*=2)slope=Math.max(slope,(heightAt(x+r*dx,z+r*dz)-y-.14)/r);
      shade+=slope/Math.sqrt(1+slope*slope);
    }
    const underRoof=Math.max(0,Math.min(1,(-z-120)*.26,(5.3-Math.abs(x+2.1))*.44,(67-y)*.3));
    colors[k+1]=(1-.066*shade)*(1-.73*underRoof);
  }`);
  }
  if(id==='scene/terrain.js'){
    edit('import { buildValley, riverCenter, riverHalfWidth }','import { buildValley, mountGorge, riverCenter, riverHalfWidth }');
    edit('const ter = buildTerrain();',`const ter = buildTerrain();
    const drainage = buildValley();
    this.bankPlates=buildCrags(drainage.heightAt);
    this.drainage=mountGorge(ter,drainage);`);
    edit('if (!active || this.valley) return this.valley;', 'if (this.valley) return this.valley;');
    edit('const t = buildValley();','const t = this.drainage; this.drainage=null;');
    edit('const crags = buildCrags(t.heightAt);','const crags = this.bankPlates; this.bankPlates=null;');
    edit('    if (surfaceMode() == 0u || surfaceMode() == 8u) { ambient *= i.vCol.g; }',
      `    if(surfaceMode()==1u && p.z< -112.) {
      let height=mix(60.84,59.33,smoothstep(-121.6,-119.5,p.z));
      let film=1.-smoothstep(.09,.61,p.y-height+.20*(face.g-.5));
      color*=mix(vec3f(.77,.78,.78),vec3f(.26,.33,.33),film);
      specular+=film*.13*pow(max(0.,dot(N,normalize(V+L))),50.);
    }
    if (surfaceMode() == 0u || surfaceMode() == 8u) { ambient *= i.vCol.g; }`);
    edit('    splitHeadwaters(t.headwaters, spots.filter',`    springStones(t.heightAt,seated,spots);
    springPlants(t.heightAt,groves);
    splitHeadwaters(t.headwaters, spots.filter`);
    code+='\n'+springStones.toString()+'\n'+springPlants.toString()+'\n';
    edit('this.valley = {',`const packedGorge=compactGorge(t,interleavePNCA(t.positions,t.normals,t.colors));
    this.valley = {
      format:packedGorge.indices.BYTES_PER_ELEMENT===2?'uint16':'uint32',`);
    edit('vb: upload(interleavePNCA(t.positions, t.normals, t.colors), GPUBufferUsage.VERTEX)','vb: upload(packedGorge.vertices, GPUBufferUsage.VERTEX)');
    edit('ib: upload(t.indices, GPUBufferUsage.INDEX)','ib: upload(packedGorge.indices, GPUBufferUsage.INDEX)');
    edit("pass.setIndexBuffer(v.ib, 'uint32');","pass.setIndexBuffer(v.ib, v.format);");
    code+='\n'+compactGorge.toString()+'\n';
    edit('_drawScenery(pass, vp, msaa, bg0, reflection = false, shadow = false)', '_drawScenery(pass, vp, msaa, bg0, reflection = false, shadow = false,valley=null)');
    edit('const valley = this.inland ? this.valley : null;', '');
    for(const mode of ['true','false'])edit('this._drawScenery(pass, vp, msaa, bg0, mirror, '+mode+');','this._drawScenery(pass, vp, msaa, bg0, mirror, '+mode+',v);');
    edit('const v = this.valley;\n    const planes = vp', 'const v = this.valley;\n    if(!v)return;\n    const planes = vp');
    edit('    // Dense foliage covers much', '    if(planes&&!aabbInFrustum(planes,-49,-30,-155,102,105,150))return;\n    // Dense foliage covers much');
    edit('if (this.inland) return this._drawValley(renderPass, msaa, this.mainBg0, viewProj, height, false, false);','if (this.inland) this._drawValley(renderPass, msaa, this.mainBg0, viewProj, height, false, false);');
    edit('viewProj, false, height, false, eye);','viewProj, false, height, false, eye);\n    if (!this.inland) this._drawValley(renderPass, msaa, this.mainBg0, viewProj, height, false, false);');
    edit('if (this.inland) return this._drawValley(renderPass, 1, bg0, reflViewProj, height, true, false);','this._drawValley(renderPass, 1, bg0, reflViewProj, height, true, false);');
    edit('if (this.inland) return this._drawValley(renderPass, 1, this.shSunBg0, null, 4096, false, true);','this._drawValley(renderPass, 1, this.shSunBg0, null, 4096, false, true);');
    // The existing pipeline specialises main and reflection coast draws.
    // Use that draw-local distinction rather than the last camera button.
    code=code.replaceAll('!COAST_MIRROR && !COAST_MAIN && u_w.rockParams.w < 0.0','!COAST_MIRROR && !COAST_MAIN');
    edit('if (surfaceMode() == 0u && (COAST_MAIN || u_w.rockParams.w >= 0.0) && !COAST_MIRROR','if (surfaceMode() == 0u && COAST_MAIN && !COAST_MIRROR');
  }
  if(id==='main.js'){
    edit('const firstReadback = renderFrame(0);','const firstReadback = renderFrame(0);\nsky.stageTourImage?.();');
    edit('let frameHasImpacts = false;', 'let frameHasImpacts = false, inGorge = false;');
    edit('  _activeCam = cam;',`  _activeCam = cam;
  // A free flight can leave the canyon without selecting another view.
  // Keep the lighting preset but restore ocean sampling at the coast.
  inGorge = terrain.inland && cam.eye[2]<104 && cam.eye[2]>-150 &&
    Math.abs(cam.eye[0]-riverCenter(Math.max(0,cam.eye[2])))<43;`);
    edit('if (terrain.inland) camWater = 0;', 'if (inGorge) camWater = 0;');
    code=code.replaceAll('!terrain.inland','!inGorge').replace('if (!!inGorge !== inland)','if (!!terrain.inland !== inland)');
    const marker="  inspect('Gorge overlook',";
    edit(marker,Object.entries(watershedAngles).map(([view,pose])=>
      '  inspect('+JSON.stringify(view)+', '+JSON.stringify(['Forest slope','River mouth','Island basin'].includes(view)?'Beach walk':'Waterfall')+', ...'+JSON.stringify(pose)+');').join('\n')+'\n'+marker);
    edit('if (inland) {\n    river ??=', 'if (!river) {\n    river ??=');
    edit('tex.foam, shadows, samplers, valley);','tex.foam, shadows, samplers, valley, tex.bubbles, photoFoam);');
    edit(`      if (terrain.inland) {
        river.draw(pass, ctx.opaqueColorView, ctx.resolvedDepthView, reflection.colorView, _mainPlanes);
        if (aabbInFrustum(_mainPlanes, -12, -1, -14, 12, 24, 14)) falls.draw(pass);
        return;
      }`,'');
    edit('      spray.draw(pass, ctx.resolvedDepthView,',`      if (river && aabbInFrustum(_mainPlanes,-25,-2,-139,74,65,135)) {
        river.draw(pass,ctx.opaqueColorView,ctx.resolvedDepthView,reflection.colorView,_mainPlanes,_activeCam.eye);
        if(aabbInFrustum(_mainPlanes,-12,-1,-14,12,24,14))falls.draw(pass);
      }
      if(inGorge)return;
      spray.draw(pass, ctx.resolvedDepthView,`);
    code=code.replaceAll('!inGorge && aabbInFrustum(_mainPlanes,-156','aabbInFrustum(_mainPlanes,-156')
      .replace('if(!inGorge)grotto.shadow(pass);','grotto.shadow(pass);')
      .replace('surface.inCave=!inGorge &&','surface.inCave=');
    edit('const water = terrain.inland && cam.eye[2] < 0 ? channel(-cam.eye[2]).level : 0;',`const stream=cam.eye[2]<0&&cam.eye[2]>-138?channel(-cam.eye[2]):null;
  const water=stream&&Math.abs(cam.eye[0]-stream.center)<stream.width+1?stream.level:0;`);
    edit('const floor = terrain.inland ? Math.max(water + 1.3, terrain.valley.heightAt(cam.eye[0], cam.eye[2]) + 0.8)', 'const floor = water>0 || (terrain.inland&&Math.abs(cam.eye[0])<28&&cam.eye[2]<90) ? Math.max(water + 1.3, terrain.heightAt(cam.eye[0], cam.eye[2]) + 0.8)');
  }
  return code;
}
