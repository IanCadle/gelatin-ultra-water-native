// The waterfall retains the original near-cataract grid. Downstream of
// the bends the channel shears east, reaching the same beach as the sea.
// Keep the current atlas in its original coordinates and transform both
// the bed and its tangent vectors. No new texture or render pass is needed.
export function outletShift(z){
  const u=Math.max(0,Math.min(1,(z-65)/60));
  return 54*u*u*(3-2*u);
}

export function currentAtlas(valley,riverCenter,riverHalfWidth,bakeRiverField){
  const localHeight=(x,z)=>valley.heightAt(x+outletShift(z),z);
  const localCenter=z=>riverCenter(z)-outletShift(z);
  const stones=valley.rocks.map(({x,z,r})=>({x:x-outletShift(z),z,r}));
  const field=bakeRiverField(localHeight,localCenter,riverHalfWidth,stones);
  // Apply the Jacobian once when baking, preserving the speed on bends.
  for(let j=0;j<512;j++){
    const z=(j+.5)*.25-8;
    if(z<=65)continue;
    const t=(z-65)/60,shear=5.4*t*(1-t);
    for(let k=j*1024;k<(j+1)*1024;k+=4){
      const x=field[k],zSpeed=field[k+1];
      if(zSpeed===0)continue;
      const deflected=x+shear*zSpeed;
      const scale=Math.hypot(x,zSpeed)/Math.hypot(deflected,zSpeed);
      field[k]=deflected*scale;
      field[k+1]=zSpeed*scale;
    }
  }
  return field;
}

// One compact index pattern addresses each reach by baseVertex. Even
// at the closest setting (25 cm) the maximum local index fits in u16.
// Use the same interval across shared rows so the banks never split.
export function riverGrid(cols){
  const rows=232;
  const count=cols*rows*6;
  const out=new Uint16Array(count*(1+.25+.0625));
  let n=0;
  for(const step of [1,2,4]){
    for(let j=0;j<rows;j+=step)for(let i=0;i<cols;i+=step){
      const a=j*(cols+1)+i,b=a+step*(cols+1);
      out[n++]=a;out[n++]=b;out[n++]=a+step;
      out[n++]=b;out[n++]=b+step;out[n++]=a+step;
    }
  }
  return out;
}

const mouthShader=`
// The ocean owns the depth and underwater tag at the mouth. Put the
// standing riffles onto it gradually, with the line of the shear front
// advecting at the river's speed. Both shaders see the same bed.
@fragment fn fs_mouth(i:RiverVertex)->@location(0) vec4f {
  let color=shadeRiver(i,false);
  let p=i.wp.xz;
  let tide=u_w.camPosTime.w;
  let strand=sin(.93*p.x+.57*p.y-.79*tide)+.48*sin(.39*p.x-.63*tide);
  // At the seaward edge the banks descend into the bay. Feather the
  // sides while they are still under dry sand to hide the mesh outline.
  let side=smoothstep(117.,123.,p.y)*smoothstep(.67,1.,abs(i.travel.x));
  let fresh=(1.-side)*(1.-smoothstep(117.6,131.2,p.y+strand));
  return vec4f(color.rgb,fresh);
}`;

const oceanMask=`
  // Near the outlet the ocean ceases to heave, then runs under the
  // channel bed. The wide shoulders of this volume lie inside dry land.
  // Keep the original sea everywhere beyond this small corner of the bay.
  var sheltered=0.;
  var floorY=0.;
  if(xz.y<136. && xz.y> -40. && abs(xz.x-18.)<63.) {
    let bend=smoothstep(64.,120.,xz.y);
    let lateral=abs(xz.x-47.*bend);
    let extent=25.-9.*bend;
    sheltered=(1.-smoothstep(extent,extent+8.,lateral))*
      (1.-smoothstep(120.,136.,xz.y))*smoothstep(-40.,-18.,xz.y);
    floorY=-8.*(1.-smoothstep(93.,112.,xz.y));
    if(sheltered>=1. && xz.y<=93.) {
      let bed=vec3f(xz.x,floorY,xz.y);
      return OceanVsOut(u_w.viewProj*vec4f(bed,1.),bed,xz,
         vec4f(6.,0.,.5,.5),vec4f(0.),vec4f(0.),vec3f(cell,.5,0.),vec4f(0.));
    }
  }
`;

// Keep the surface coordinates in metres: the width and travel clock
// change too quickly over the short drop to filter individual cells there.
// A pair of overlapping moving patches follows the fast chute between
// stones and curls back around the slower edges of the impact pool.
const springRipples=`
  var springAir=0.;
  var microLight=1.;
  var intake=0.;
  if(upper && p.y < -109. && dist<72.){
    let detail=smoothstep(109.,114.,-p.y)*(1.-smoothstep(48.,72.,dist));
    let s=i.travel.x;
    let run=vec2f(p.x,p.y-.49*(i.wp.y-59.3));
    let stone=p-vec2f(-2.8,-121.05);
    let flanks=exp(-1.63*stone.x*stone.x-.62*stone.y*stone.y);
    let lee=p-vec2f(-1.2,-118.4);
    let spiral=vec2f(lee.y,-lee.x)*exp(-.82*dot(lee,lee));
    let drift=vec2f(-.41+flanks*stone.x*3.,1.5+2.8*rapid-.64*min(1.,abs(s)))+spiral*2.;
    let phase=fract(1.46*t+.075*p.x+.032*p.y);
    let turn=fract(phase+.5);
    let fade=smoothstep(0.,1.,abs(2.*phase-1.));
    let a0=run-drift*((phase-.5)*.685);
    let a1=run-drift*((turn-.5)*.685)+vec2f(1.36,3.71);
    let filmScale=vec2f(.49,.318);
    let tuft=mix(textureSampleGrad(springFilm,repeatSmp,a0*filmScale,springDx*filmScale,springDy*filmScale),
                 textureSampleGrad(springFilm,repeatSmp,a1*filmScale,springDx*filmScale,springDy*filmScale),fade);
    let folds=mix(textureSampleGrad(foamTex,repeatSmp,a0*.178,springDx*.178,springDy*.178),
                  textureSampleGrad(foamTex,repeatSmp,a1*.178,springDx*.178,springDy*.178),fade);
    let front=p.y+119.45+.48*sin(2.31*p.x)-.23*cos(4.21*p.x)+.63*(folds.r-.5);
    let plumeCore=exp(-.53*front*front-1.47*s*s);
    let trailing=smoothstep(-120.,-118.,p.y)*(1.-smoothstep(-118.,-111.,p.y));
    let returnFlow=trailing*(1.-smoothstep(.1,.5,abs(abs(s)-.51+.145*(folds.g-.5))));
    let flap=smoothstep(.23,.86,folds.r+.28*folds.g+.20*tuft.r);
    let tongues=clamp(.64*plumeCore+.33*flanks+.24*rapid+.28*returnFlow+
                       .37*length(spiral)+.11*mixing,0.,1.);
    let film=clamp(tuft.r+.82*(tuft.r-tuft.g),0.,1.);
    let raft=smoothstep(.74-.61*tongues,1.18-.61*tongues,film+.35*(flap-.4));
    let capScale=1.63;
    let cells=mix(textureSampleGrad(springCells,repeatSmp,a0*capScale,springDx*capScale,springDy*capScale),
                  textureSampleGrad(springCells,repeatSmp,a1*capScale,springDx*capScale,springDy*capScale),fade);
    let rim=cells.g-.41*cells.r;
    springAir=detail*clamp((.14+.86*raft)*tongues*(.99+.46*rim)+.13*flap*plumeCore,0.,1.);
    microLight=clamp(.8+.37*rim+.52*dot(tuft.ba-.5,u_w.sunDirBias.xz)+.32*folds.g,.42,1.48);
    intake=detail*clamp(.54*rapid+.63*plumeCore+.43*returnFlow,0.,1.);
    let wrinkle=sin(9.*a0.x+3.*a0.y+1.7*folds.g)*(1.-fade)+
                sin(9.*a1.x+3.*a1.y+1.7*folds.g)*fade;
    slope+=detail*((.24+.33*tongues)*(folds.ba-.5)+(.57+.87*tongues)*(tuft.ba-.5)+
            .21*springAir*(cells.ba-.5)+vec2f(.14*wrinkle,.13*(flap-.45)));
  }`;

export function transform(source,id){
  if(id!=='water/RiverSurface.js'&&id!=='water/OceanSurface.js'&&id!=='scene/headwaters.js')return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(before,after){
    if(!before||code.split(before).length!==2)throw Error('Check river outlet near '+before.slice(0,85));
    code=code.replace(before,()=>after);
  }
  if(id==='scene/headwaters.js'){
    // Include the actual spring spillway in channel(), so the bed,
    // navigation level, streamline travel times and normals all agree.
    edit('[92, 107, 10.9], [133, 147, 8.6]', '[92, 107, 10.9], [119.5, 121.5, 1.45], [133, 147, 8.6]');
    edit('const width = LIP_HALF_WIDTH','const reach = LIP_HALF_WIDTH');
    edit('return { center, level, width, grade, foam, speed:',`
  const throat=smooth(117.8,121.7,s)*(1-smooth(127,133,s));
  const width=reach+(1.98+.09*Math.sin(1.35*s)-reach)*throat;
  return { center, level, width, grade, foam, speed:`);
    edit('  if (s < .7 || s > 66',`
  // Water breaks earlier over the projecting seams. The small offset
  // rounds the side streams separately and leaves a clear pool at the toe.
  if(s>114 && s<124 && Math.abs(x-c.center)<8){
    const seam=.48*Math.sin(2.31*x)+.145*Math.sin(5.1*x-.7)-.23*Math.cos(4.21*x);
    const offset=seam*smooth(115,119,s)*(1-smooth(121.3,124,s));
    const q=channel(s+offset);
    // Water on the flanks has already descended one shelf while the
    // central tongue is still spilling over the projecting ledge. Move a
    // fraction of the drop upstream, retaining the full hydraulic head.
    const upstream=s+offset;
    const shoulder=smooth(.42,2.56,Math.abs(x+2.35));
    const shelf=.055+.38*shoulder+.16*(.5+.5*Math.sin(3.82*x-.52));
    q.level-=shelf*(smooth(119.5,121.5,upstream)-smooth(121.05,123.73,upstream));
    // Standing bow waves form in the narrow gaps around the lip stones.
    const swell=Math.exp(-1.64*(s-121.38)**2);
    const bow=.19*Math.exp(-6.5*(x+3.48)**2)+.14*Math.exp(-4.2*(x+1.57)**2);
    q.level+=swell*bow;
    const across=(x-c.center)/c.width;
    const core=1-smooth(.28,.79,Math.abs(across)+.06*Math.sin(3*x+1.7*s));
    const toe=smooth(114,119.5,s)*(1-smooth(119.6,120.5,s));
    q.foam=Math.min(1,q.foam*(1-.83*toe*(1-core))+.34*toe*core);
    return q;
  }
  if (s < .7 || s > 66`);
    return code;
  }
  if(id==='water/OceanSurface.js'){
    const shore='  let sh = shoreSample(xz);\n  let surf = surfSample(xz);';
    edit(shore,oceanMask+shore);
    const slick='  let slick = vnoise(xz * vec2f(0.054, 0.137)';
    edit(slick,'  wp=mix(wp,vec3f(xz.x,floorY,xz.y),sheltered);\n'+slick);
    // No detached plunging breaker where the sea grid has been flattened.
    const crest='  if (d2>45.*45. || depth<=.40 || depth>=5.95';
    edit(crest,'  if (p.y<136. && abs(p.x-47.)<15.) {return;}\n'+crest);
    return code;
  }
  edit('@group(0) @binding(9) var floatShadowTex: texture_depth_2d;',`@group(0) @binding(9) var floatShadowTex: texture_depth_2d;
@group(0) @binding(10) var springCells: texture_2d<f32>;
@group(0) @binding(11) var springFilm: texture_2d<f32>;`);
  edit('foam, shadows, samplers, valley) {','foam, shadows, samplers, valley, bubbles=foam, film=foam) {');
  edit("tex(9, '2d', 'depth'),","tex(9, '2d', 'depth'), tex(10), tex(11),");
  edit('sky.cube, shadows.sunDepthView, shadows.floatDepthView]);','sky.cube, shadows.sunDepthView, shadows.floatDepthView,bubbles,film]);');
  edit('  let N = normalize(vec3f(-slope.x, 1.0, -slope.y));',`
  let springDx=dpdx(vec2f(p.x,p.y-.49*i.wp.y));
  let springDy=dpdy(vec2f(p.x,p.y-.49*i.wp.y));
${springRipples}
  let N = normalize(vec3f(-slope.x, 1.0, -slope.y));`);
  const grid=code.slice(code.indexOf('const COLS = POOL_COLUMNS,'),code.indexOf('export const RIVER_WGSL'));
  edit(grid,`const COLS=POOL_COLUMNS, ROWS=232;
${outletShift}
${currentAtlas}
${riverGrid}
`);
  edit('let f = textureSampleLevel(flowField, clampSmp, riverUV(p), 0.0);',`
  let q=vec2f(p.x-54.*smoothstep(65.,125.,p.y),p.y);
  let f = textureSampleLevel(flowField, clampSmp, riverUV(q), 0.0);`);
  edit('vec4f(0.0, 1.3, 6.0, 0.1)','vec4f(.42,.95,6.,.06)');
  edit('let z = row * POOL_STEP + max(row - 416.0, 0.0);','let z = row * POOL_STEP;');
  edit('let centre = 6.0 * sin(along * 0.105)','let centre = 54.*smoothstep(65.,125.,z) + 6.0 * sin(along * 0.105)');
  edit('o.wp = vec3f(x, wave.x, z);',`o.wp = vec3f(x, mix(wave.x,.011,smoothstep(105.,116.,z)), z);
  o.travel.x=(x-centre)/width;`);
  edit('o.wp = vec3f(x, mix(base.y + wave + roller, height, lip), z);',`
  // The head of the spring runs into rock, never a vertical cut in air.
  let spring=3.6*smoothstep(128.,135.,-z);
  o.wp = vec3f(x,mix(base.y + wave + roller,height,lip)-spring,z);`);
  edit('    dx = dpdx(p0);',`
    // The plunge jet decelerates and sheds two small counter-rotating
    // eddies into the shallow margins. Advect the same foam and normals
    // through the return current without a screen-space particle pass.
    if(p.y < -113. && p.y > -120.5){
      let side=select(-1.,1.,s.x>0.);
      let eddy=vec2f((s.x-.51*side)*3.8,p.y+117.74+.42*side);
      let weight=1.-smoothstep(.24,1.64,length(eddy));
      let angle=side*(1.47+.92*sin(t*2.63+.7*side))*weight;
      let delta=(cos(angle)-1.)*eddy+sin(angle)*vec2f(-eddy.y,eddy.x);
      p0+=delta*vec2f(1.28,1.4);
      p1+=delta*vec2f(.85,.91);
    }
    dx = dpdx(p0);`);
  edit('  let haze = marineLight(-V,L,sun,sky);',`
  if(upper && p.y < -112.) {
    // Sun and sky are occluded within the cleft. At the landing the
    // broken sheet entrains a narrow plume with transparent edge holes.
    col=mix(col,col*vec3f(.43,.67,.76),intake);
    col=mix(col,white*1.33*microLight,springAir*smoothstep(.0,.14,path));
    let vault=smoothstep(121.18,125.7,-p.y+.22*sin(2.3*p.x)+.48*abs(i.travel.x));
    col*=mix(vec3f(1.),vec3f(.042,.085,.098),vault);
  }
  let haze = marineLight(-V,L,sun,sky);`);
  const upper='@fragment fn fs_upper(i: RiverVertex) -> @location(0) vec4f { return shadeRiver(i, true); }';
  edit(upper,upper+mouthShader);
  edit('bakeRiverField(valley.heightAt, riverCenter, riverHalfWidth, valley.rocks)',
       'currentAtlas(valley,riverCenter,riverHalfWidth,bakeRiverField)');
  edit('const grid = gridIndices();\n    this.count = grid.length;',`const grid=riverGrid(COLS);
    this.count=COLS*ROWS*6;`);
  edit('this.pipe = device.createRenderPipeline(descriptor);',`this.pipe = device.createRenderPipeline(descriptor);
    this.mouthPipe=device.createRenderPipeline({...descriptor,label:'River entering the bay',
      depthStencil:{...descriptor.depthStencil,depthWriteEnabled:false},
      fragment:{module,entryPoint:'fs_mouth',targets:[{format:'rgba16float',blend:{
        color:{srcFactor:'src-alpha',dstFactor:'one-minus-src-alpha'},
        alpha:{operation:'max',srcFactor:'one',dstFactor:'one'},
      }}]}});`);
  edit('this.upperCount = indices.length;',`let row=0;
    const cols=valley.headwaters.columns;
    while(vertices[row*(cols+1)*8+2]< -137)row++;
    this.upperFirst=row*cols*6;
    // Both regions share the z=-100 row and a single contiguous index
    // buffer. Skip the dense source or the lower falls without extra draws.
    while(vertices[(row+1)*(cols+1)*8+2]<= -100)row++;
    this.springCount=row*cols*6-this.upperFirst;
    this.upperCount=indices.length-this.upperFirst;`);
  edit('draw(pass, color, depth, reflection, planes) {',`draw(pass, color, depth, reflection, planes, eye) {
    const pool=!planes||aabbInFrustum(planes,-20,-1,0,23,1,58);
    const bends=!planes||aabbInFrustum(planes,-17,-1,58,57,1,116);
    const mouth=!planes||aabbInFrustum(planes,30,-1,116,63,1,133);
    const spring=!planes||aabbInFrustum(planes,-25,52,-138,25,64,-100);
    const cascades=!planes||aabbInFrustum(planes,-25,15,-100,25,55,0);
    const upper=spring||cascades;
    if(!pool&&!bends&&!mouth&&!upper)return;`);
  const draw=code.slice(code.indexOf('    pass.setPipeline(this.pipe);'),code.indexOf('      pass.setPipeline(this.upperPipe);'));
  edit(draw,`    if(pool||bends||mouth){
      let first=0,count=this.count;
      if(eye){
        const x=Math.max(-20-eye[0],eye[0]-63,0),z=Math.max(-eye[2],eye[2]-133,0);
        const d2=x*x+eye[1]*eye[1]+z*z;
        if(d2>40*40){first=count;count/=4;}
        if(d2>98*98){first+=count;count/=4;}
      }
      pass.setPipeline(pool||bends?this.pipe:this.mouthPipe);
      pass.setBindGroup(0,this.fixed);
      pass.setBindGroup(1,this.frame);
      pass.setIndexBuffer(this.index,'uint16');
      if(pool)pass.drawIndexed(count,1,first,0);
      if(bends)pass.drawIndexed(count,1,first,ROWS*(COLS+1));
      if(mouth){
        if(pool||bends)pass.setPipeline(this.mouthPipe);
        pass.drawIndexed(count*68/ROWS,1,first,2*ROWS*(COLS+1));
      }
    }
    if(upper){
      if(!pool&&!bends&&!mouth){
        pass.setBindGroup(0,this.fixed);
        pass.setBindGroup(1,this.frame);
      }
`);
  edit('pass.drawIndexed(this.upperCount);',`const skip=spring?0:this.springCount;
      pass.drawIndexed((cascades?this.upperCount:this.springCount)-skip,1,this.upperFirst+skip);`);
  return code;
}
