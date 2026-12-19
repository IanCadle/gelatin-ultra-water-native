import {makeSeep} from './cave-spray.mjs';
import {makeGrottoFalls} from './grotto-falls.mjs';
import {extractFrustumPlanesRZ,aabbInFrustum} from '../../src/engine/frustum.js';
import {west,north,expandAxis,cavePositionWGSL} from './cave-site.mjs';
import {crustWGSL} from './cave-outcrop.mjs';
import {shaftWGSL} from './cave-shafts.mjs';
import {LIT_WATER_WGSL,SHADOW_SAMPLING_WGSL} from '../../src/water/waterWgsl.js';

// Keep the derivatives outside divergent flow. A projection that has no
// weight skips the entire material, including its paired normal sample.
// Accumulating in XYZ order keeps triplanar blending deterministic.
function strata(){
  const plates=[['slabPlate','base',6],['shalePlate','bed',21],['gritPlate','pores',12],
    ['mineralPlate','wash',8]];
  const names=[...new Set(plates.map(p=>p[1]))];
  let body=names.map(q=>`  let dx_${q}=dpdx(${q}); let dy_${q}=dpdy(${q});`).join('\n');
  // Layers 6 and 12 carry roughness in alpha. Layers 7 and 13 carry
  // relative relief in alpha. Reuse the filtered values at both scales.
  for(const [tex] of plates)body+='\n  var '+tex+'=vec4f(0.);';
  body+='\n  var facet=vec3f(0.);\n  var cavities=0.;\n  var relief=0.;';
  for(const [axis,uv,gradient] of [['x','zy','0.,s.y,s.x'],['y','xz','s.x,0.,s.y'],['z','xy','s.x,s.y,0.']]){
    const sample=(q,layer)=>`textureSampleGrad(tiles,repeatS,${q}.${uv},${layer},dx_${q}.${uv},dy_${q}.${uv})`;
    body+=`\n  if(W.${axis}>0.&&i.kind<4u){\n`;
    for(const [dest,q,layer] of plates)body+=`    ${dest}+=${sample(q,layer)}*W.${axis};\n`;
    // Each projection has its own tangent directions. Combining the
    // encoded normals first put a false ridge along every UV change.
    body+=`    let coarse=${sample('base',7)};
    let fine=${sample('pores',13)};
    let s=(coarse.rg-.5)*bodyRelief+(fine.rg-.5)*poreRelief;
    facet+=vec3f(${gradient})*W.${axis};
    relief+=mix(coarse.a,fine.a,.59)*W.${axis};
    cavities+=coarse.b*(.67+.33*fine.b)*W.${axis};
  }`;
  }
  return body;
}

// The same opaque shell is shaded in both cameras. Local coordinates keep
// the 1 mm position quantisation independent of the world-space origin.
export const caveWGSL=/* wgsl */`
${LIT_WATER_WGSL}
${crustWGSL}
${cavePositionWGSL}
struct Frame {
  vp:mat4x4f,
  eyeTime:vec4f,
  sun:vec4f,
  lux:vec4f,
}
@group(0) @binding(0) var<uniform> f:Frame;
@group(0) @binding(1) var tiles:texture_2d_array<f32>;
@group(0) @binding(2) var repeatS:sampler;
@group(0) @binding(3) var<uniform> u_w:WaterShared;
@group(0) @binding(4) var skyCube:texture_cube<f32>;
@group(0) @binding(5) var skyIrrCube:texture_cube<f32>;
@group(0) @binding(6) var linClampSmp:sampler;
@group(0) @binding(7) var cmpSmp:sampler_comparison;
@group(0) @binding(8) var sunShadowTex:texture_depth_2d;
@group(0) @binding(9) var floatShadowTex:texture_depth_2d;
${SHADOW_SAMPLING_WGSL}
struct Cliff {
  @builtin(position) clip:vec4f,
  @location(0) p:vec3f,
  @location(1) n:vec3f,
  @location(2) illumination:vec3f,
  @location(3) @interpolate(flat) kind:u32,
}
@vertex fn cliffVS(@location(0) p:vec4u,@location(1) n:vec4f)->Cliff{
  var o:Cliff;
  o.p=rockPosition(p.xyz);
  o.clip=f.vp*vec4f(o.p,1.);
  o.n=n.xyz;
  o.kind=p.w&7u;
  let sky=f32((p.w>>3u)&63u)/63.;
  o.illumination=vec3f(sky*sky,f32(p.w>>9u)/127.,n.w);
  return o;
}
${shaftWGSL}
fn ripples(p:vec3f,t:f32)->f32{
  let phase=p*vec3f(5.1,4.7,5.5);
  let s=phase+1.42*sin(phase.yzx*1.29+t*vec3f(.86,.44,-.76));
  let w=sin(s+vec3f(.61,-1.,.37)*t)+sin(.78*s.zxy+vec3f(-.4,.66,-.39)*t);
  let d=abs(dot(w,vec3f(.4,.36,.43)));
  return .24+1.12*exp(-d*8.);
}
@fragment fn basalt(i:Cliff)->@location(0) vec4f{
  let p=i.p;
  let G=normalize(i.n);
  let V=normalize(f.eyeTime.xyz-p);
  let W=cliffWeights(G);
  let t=f.eyeTime.w;
  // Follow the same inclined bedding through vertical returns. Separate
  // the charcoal veins, fractured base rock and pore fields by scale.
  // The vault cuts off the overhead sky several metres before the
  // corridor opens into the pool. Carry the exterior light past the
  // portal only on the facets that actually face the lagoon.
  let screen=smoothstep(.35,5.8,p.z)*(1.-smoothstep(6.5,11.6,p.z))*
    (1.-smoothstep(6.7,10.4,abs(p.x)))*(1.-smoothstep(9.,13.,p.y));
  let lee=screen*(1.-smoothstep(.05,.85,-G.z));
  let outside=(1.-.92*lee)*max(1.-smoothstep(3.4,9.3,p.z),
    max(smoothstep(7.6,10.,p.y),smoothstep(8.,13.,abs(p.x)))*(1.-smoothstep(12.,18.,p.z)));
  let bend=cliffFlow(p);
  let base=CLIFF_BASE*p+vec3f(2.3,-.7,1.1)+bend;
  let bed=CLIFF_BED*p;
  let pores=p*CLIFF_PORE;
  let wash=p*CLIFF_WASH;
  let footprint=length(fwidth(p));
  let bodyRelief=mix(2.16,1.7,outside)*(1.-.28*smoothstep(.04,.22,footprint));
  let resolved=1.-smoothstep(.012,.09,footprint);
  let poreRelief=mix(.95,.54,outside)*resolved;
${strata()}
  let slab=slabPlate.rgb;
  let detail=gritPlate.rgb;
  let shale=shalePlate.rgb;
  let mineral=mineralPlate.rgb;
  let n=normalize(G+facet-G*dot(facet,G));
  let fracture=smoothstep(.095,.256,min(shale.g*1.17,slab.g));
  let deposit=smoothstep(.43,.66,mineral.r+.12*slab.r-.08*shale.b);
  let above=p.y+.16*shale.g-.14*detail.g+.22*(mineral.b-.37);
  let mist=1.-smoothstep(3.1,9.7,length(p.xz-vec2f(4.4,26.5))+.81*(mineral.r-.5));
  let wet=max(cliffWater(p.y,slab,shale,mineral),.88*mist);
  let contact=pow(clamp(i.illumination.y,.04,1.),1.61)*(.37+.63*cavities);
  let sky=i.illumination.x;
  let light=f.sun.xyz;
  let alignment=smoothstep(.91,.998,dot(light,vec3f(-.16637,.96593,-.19827)));
  let direct=mix(smoothstep(.12,.67,sky),i.illumination.z,alignment);
  let D=length(f.eyeTime.xyz-p);
  let slope=light.xz/max(.06,light.y);
  let spec=max(0.,dot(n,normalize(V+light)));
  let highlight=pow(spec,mix(23.,116.,wet))*mix(.003,.26,wet)*direct*f.lux.rgb;
  var col=vec3f(0.);
  var albedo=vec3f(0.);
  if(i.kind<4u){
    albedo=seaCliff(p,G,bend,slab,shale,mineral,detail.g,wet,deposit,fracture,sky);
  }
  // Only the transition uses both materials. Skip all pool and vent
  // lighting on fully exposed stone, including distant reflection rays.
  if(i.kind>=4u){
    // The blade tips see more sky. Light through the far side stays
    // warmer than the cool skylight returning through the canopy.
    let leaf=select(vec3f(.018,.081,.022),vec3f(.053,.153,.031),i.kind==5u);
    let front=dot(G,light);
    let veil=max(-front,0.)*(.38+.31*max(0.,dot(V,-light)));
    let key=direct*(.14+max(front,0.)*.78+vec3f(1.14,1.,.52)*veil);
    let fill=vec3f(.52,.69,.82)*(.12+sky)+vec3f(.12,.16,.088);
    col=leaf*(fill+key*f.lux.rgb)*(.17+.94*i.illumination.y);
  }else if(outside<1.||i.kind>=2u){
    let seaLife=(1.-smoothstep(.03,.45,abs(above-.3)))*smoothstep(.22,.51,slab.g);
    let niche=smoothstep(.028,.159,mineral.g-mineral.r)*smoothstep(.073,.42,sky)
             *smoothstep(.11,.64,G.y+.29*wet);
    let caveStone=albedo*vec3f(.68,.83,.91)*(.81+.34*detail.g);
    albedo=mix(albedo,caveStone,1.-outside);
    // Moss follows the recessed pores. Leave the fractured high spots
    // visible through the green patches even on a saturated shelf.
    let textureWeight=resolved*(1.-outside);
    let crest=clamp((relief-.5)*3.4,-1.,1.)*textureWeight;
    let cover=clamp(niche*(.84-.37*crest),0.,.94);
    albedo=mix(albedo,vec3f(.019,.079,.029)*(.37+1.4*mineral.g),cover);
    albedo=mix(albedo,vec3f(.044,.068,.056)*(.51+detail.g),seaLife*.67);
    albedo*=1.+.31*crest+.29*(detail.g-.49)*textureWeight;
    if(i.kind==1u){albedo*=vec3f(1.08,1.11,1.09);}
    if(i.kind==2u){albedo=vec3f(.321,.337,.317)*(.48+.8*detail.r);}
    if(i.kind==3u){albedo=vec3f(.166,.082,.094)*(.46+slab.g);}
    let pool=cenoteTop-vec3f(slope.x,1.,slope.y)*cenoteTop.y;
    let bounce=vec3f(pool.x,0.,pool.z)-p;
    let poolLight=smoothstep(.06,.43,light.y)/(1.+.009*dot(bounce,bounce));
    let toPool=max(.08,dot(n,normalize(bounce)));
    let fromMouth=max(0.,dot(n,normalize(vec3f(0.,3.,-3.)-p)));
    let door=1./(1.+.019*(p.z+3.)*(p.z+3.)+.018*p.x*p.x);
    let wetBands=ripples(p,t);
    let reflected=vec3f(.034,.231,.208)*poolLight*(.087+toPool*1.39)*
        (1.+wetBands*4.38*exp(-.39*abs(p.y)));
    let cool=vec3f(.27,.407,.437)*door*(.25+fromMouth);
    let daylight=1.-smoothstep(-.5,6.,p.z);
    // The secondary vent reflects daylight through a narrow fringe of
    // vegetation. Keep it dim and directional behind the overhang.
    let pocket=vec3f(-11.75,2.68,32.6)-p;
    let key=smoothstep(20.9,30.1,p.z)*(1.-smoothstep(-10.,-4.6,p.x))*
      (1.-smoothstep(4.3,8.42,p.y));
    let returnLight=key/(1.+.17*dot(pocket,pocket));
    let side=vec3f(.24,.46,.42)*returnLight*(.58+2.34*max(0.,dot(n,normalize(pocket))))*max(.12,light.y);
    let damp=(1.-smoothstep(11.,17.,p.y))*smoothstep(1.6,13.2,p.z);
    let ambient=vec3f(.027,.042,.046)+sky*vec3f(.96,1.31,1.54)+reflected+cool+side+
        vec3f(.069,.118,.113)*damp*(.39+.61*max(0.,-n.y))+
        daylight*vec3f(.39,.49,.52)*(.51+.49*max(0.,-n.z));
    let canopy=vec3f(.135,.31,.138)*(.041+sky)*max(0.,-n.y);
    let indirect=(ambient+canopy)*mix(vec3f(1.),vec3f(.29,.4,.34),lee);
    let diffuse=albedo*(indirect*contact+f.lux.rgb*direct*max(dot(n,light),0.)*cavities);
    let R=reflect(-V,n);
    let edge=pow(1.-clamp(dot(n,V),0.,1.),4.);
    // Wet recesses hold a smoother film. Rough, exposed grains break up
    // both the reflected skylight and the broad green pool reflection.
    let rough=mix(slabPlate.a,gritPlate.a,.63);
    let polish=clamp(.62+2.9*(.76-rough)-.22*crest-.26*cover,.11,.96);
    let film=wet*(.019+.19*edge)*(.36+.68*polish)*(.46+.54*cavities);
    let glint=pow(max(0.,dot(R,normalize(bounce))),14.)*poolLight*vec3f(.31,1.18,1.24);
    let sideGlint=pow(max(0.,dot(R,normalize(pocket))),10.)*returnLight*vec3f(.41,1.06,.92);
    let portal=pow(max(0.,dot(R,normalize(vec3f(0.,3.,-2.)-p))),17.)*door*vec3f(1.8,2.4,2.7);
    // Intersect the reflected cone with the same roof opening used by
    // the pool. Keep the skylight out of the entrance passage and roof.
    let rise=cenoteTop.y-p.y;
    let hit=p.xz-cenoteTop.xz+R.xz*max(0.,rise)/max(.065,R.y);
    let spread=.17+.39*(1.-polish);
    let opening=1.-smoothstep(.88-spread,.88+spread,length(hit/cenoteRadius));
    let vent=opening*smoothstep(.06,.38,R.y)*smoothstep(.2,2.,rise)*
      smoothstep(5.5,13.,p.z)*smoothstep(.06,.43,light.y);
    let skyFilm=vec3f(.36,.49,.57)*vent;
    let filmLight=film*(glint+portal+sideGlint+skyFilm+.32*ambient);
    let litFace=smoothstep(.0,.22,dot(n,light));
    col=diffuse+highlight*litFace*(.42+.68*polish)+(filmLight+.002)*contact;
  }
  // The soffit remains in skylight and bounce light. Across the exposed
  // lip, sample the same live sky irradiance and solar occluders as the
  // neighbouring hillside. Shadows now cross the joint in both directions.
  if(outside>0.&&i.kind<4u){
    let worldN=vec3f(-n.z,n.y,n.x);
    let worldP=vec3f(${west}.-p.z,p.y,${north}.+p.x);
    let visibility=cliffShadow(worldP,vec3f(-G.z,G.y,G.x));
    let day=textureSampleLevel(skyIrrCube,linClampSmp,worldN,0.).rgb*.9;
    let directLight=u_w.sunColorFloatBias.rgb*visibility*max(0.,dot(n,light));
    let pigment=albedo;
    // Warm return from sun-facing benches, cool lagoon light along
    // inward lips. Take the blend from the real geometry and sky bake
    // rather than the pore normals, which cannot block a whole ledge.
    let height=max(.0,p.y);
    let ocean=(1.-smoothstep(.06,.93,G.y))/(1.+.085*height*height);
    let back=mix(vec3f(.044,.03,.017),vec3f(.018,.077,.088),ocean);
    let bounce=u_w.sunColorFloatBias.rgb*back*max(0.,light.y)*(.34+.66*sky);
    let indirect=day*(.19+.81*sky)+bounce;
    let surface=pigment*(indirect*contact+directLight*(.41+.59*cavities))+
      .006*day*contact+visibility*highlight;
    col=mix(col,surface,outside);
  }
  // Integrate shafts only between the opening and pool. The sea haze
  // between eye and mouth follows terrain extinction, including mirrors.
  let ray=(f.eyeTime.xyz-p)/D;
  col+=shaftLight(p,f.eyeTime.xyz,light,f.lux.rgb);
  let path=smoothstep(-1.,18.,-f.eyeTime.z);
  let exposed=max(path,max(smoothstep(8.,25.,f.eyeTime.y),smoothstep(10.,25.,abs(f.eyeTime.x))));
  if(exposed>0.){
    let density=u_w.opticsParams.w/(1.+.007*max(p.y,0.));
    let mouth=D*clamp((2.-f.eyeTime.z)/max(.01,p.z-f.eyeTime.z),0.,1.);
    let air=mix(D,mouth,path*(1.-outside));
    let haze=marineMist(air,density);
    let skyLight=textureSampleLevel(skyCube,linClampSmp,vec3f(0.,1.,0.),u_w.absorptionSkyLod.w).rgb;
    let mistColor=marineLight(-ray,light,u_w.sunColorFloatBias.xyz,skyLight);
    let seaDay=smoothstep(.08,.42,light.y);
    let lowHaze=seaDay*smoothstep(61.,190.,air)*(1.-smoothstep(18.,85.,p.y));
    let mistLight=mistColor*mix(vec3f(1.),vec3f(.86,1.08,1.28),lowHaze);
    col=mix(col,mistLight,exposed*min(1.,haze*(1.-.13*seaDay+.46*lowHaze)));
  }
  return vec4f(max(col,vec3f(0.)),1.);
}`;

export async function createGrotto(device,tiles,samplers,encoded,shadows,sky,sharedBuf){
  const compressed=Uint8Array.fromBase64?Uint8Array.fromBase64(encoded):Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
  const stream=new Blob([compressed]).stream().pipeThrough(new DecompressionStream('gzip'));
  const data=await new Response(stream).arrayBuffer();
  const header=new Uint32Array(data);
  const [magic,count,indices,blocks]=header;
  const start=16+36*blocks,vertexBytes=12*count,indexBytes=(indices*2+3)&~3;
  if(magic!==0x31545747||!blocks||!count||!indices||indices%3||
    data.byteLength!==start+vertexBytes+indexBytes)throw Error('Bad grotto mesh');
  const cells=[];
  const offsets=[32,24,12];
  for(let i=0;i<blocks;i++){
    const k=4+9*i,box=[];
    for(let j=0;j<6;j++)box.push(expandAxis(header[k+3+j]/1024-offsets[j%3],j%3)+(j<3?-.02:.02));
    cells.push({first:header[k],count:header[k+1],base:header[k+2],box});
  }
  const vertices=device.createBuffer({label:'uw-volcanic-grotto',size:vertexBytes,
    usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.VERTEX});
  const corners=device.createBuffer({label:'uw-cave-facets',size:indexBytes,
    usage:GPUBufferUsage.COPY_DST|GPUBufferUsage.INDEX});
  device.queue.writeBuffer(vertices,0,new Uint8Array(data,start,vertexBytes));
  device.queue.writeBuffer(corners,0,new Uint8Array(data,start+vertexBytes,indexBytes));
  // Fixed arrays and an insertion sort exploit coherence across frames.
  // Near cells occlude the expensive wet stone material behind them.
  function geometry(pass,frame,order,planes) {
    pass.setVertexBuffer(0,vertices);
    pass.setIndexBuffer(corners,'uint16');
    let length=0;
    if(frame){
      extractFrustumPlanesRZ(frame,planes);
      for(let j=0;j<cells.length;j++){
        const c=cells[j],b=c.box;
        if(!aabbInFrustum(planes,b[0],b[1],b[2],b[3],b[4],b[5]))continue;
        const d=frame[3]*(b[0]+b[3])+frame[7]*(b[1]+b[4])+frame[11]*(b[2]+b[5]);
        let p=length++;
        while(p&&order[p-1].depth>d){order[p]=order[p-1];p--;}
        c.depth=d;
        order[p]=c;
      }
    }else{length=cells.length;order=cells;}
    for(let j=0;j<length;j++){
      const c=order[j];
      pass.drawIndexed(c.count,1,c.first,c.base);
    }
  }
  const shader=device.createShaderModule({code:caveWGSL,label:'uw-basalt'});
  const layout=device.createBindGroupLayout({entries:[
    {binding:0,visibility:3,buffer:{}},
    {binding:1,visibility:2,texture:{viewDimension:'2d-array'}},
    {binding:2,visibility:2,sampler:{}},
    {binding:3,visibility:2,buffer:{}},
    {binding:4,visibility:2,texture:{viewDimension:'cube'}},
    {binding:5,visibility:2,texture:{viewDimension:'cube'}},
    {binding:6,visibility:2,sampler:{}},
    {binding:7,visibility:2,sampler:{type:'comparison'}},
    {binding:8,visibility:2,texture:{sampleType:'depth'}},
    {binding:9,visibility:2,texture:{sampleType:'depth'}},
  ]});
  const pipelineLayout=device.createPipelineLayout({bindGroupLayouts:[layout]});
  const buffers=[{arrayStride:12,attributes:[
    {shaderLocation:0,offset:0,format:'uint16x4'},{shaderLocation:1,offset:8,format:'snorm8x4'}]}];
  const pipeline=count=>device.createRenderPipeline({layout:pipelineLayout,label:'uw-cave-'+count,
    vertex:{module:shader,entryPoint:'cliffVS',buffers},
    fragment:{module:shader,entryPoint:'basalt',targets:[{format:'rgba16float'}]},
    primitive:{topology:'triangle-list',cullMode:'none'},
    depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'greater-equal'},
    multisample:{count}});
  const one=pipeline(1),four=pipeline(4);
  const sun=device.createRenderPipeline({layout:'auto',label:'uw-cave-shadow',
    vertex:{module:device.createShaderModule({code:caveShadow}),entryPoint:'shadowVS',buffers},
    primitive:{topology:'triangle-list',cullMode:'none'},
    depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'less-equal'}});
  const shadowGroup=device.createBindGroup({layout:sun.getBindGroupLayout(0),
    entries:[{binding:0,resource:{buffer:shadows.sunCamBuf}}]});
  function shadow(pass){
    pass.setPipeline(sun);
    pass.setBindGroup(0,shadowGroup);
    geometry(pass);
  }
  function camera(label){
    const frame=new Float32Array(28);
    const order=new Array(blocks),planes=new Float32Array(24);
    const buffer=device.createBuffer({label,size:frame.byteLength,usage:GPUBufferUsage.UNIFORM|GPUBufferUsage.COPY_DST});
    const group=device.createBindGroup({layout,entries:[
      {binding:0,resource:{buffer}},{binding:1,resource:tiles},{binding:2,resource:samplers.linRep},
      {binding:3,resource:{buffer:sharedBuf}},{binding:4,resource:sky.cube},{binding:5,resource:sky.irrCube},
      {binding:6,resource:samplers.linClamp},{binding:7,resource:samplers.cmp},
      {binding:8,resource:shadows.sunDepthView},{binding:9,resource:shadows.floatDepthView}]});
    function draw(pass,m,eye,sky,time,msaa){
      // Same orthogonal basis as the terrain cut and water shader.
      for(let i=0;i<4;i++){
        frame[i]=m[8+i];frame[4+i]=m[4+i];frame[8+i]=-m[i];
        frame[12+i]=m[12+i]+west*m[i]+north*m[8+i];
      }
      frame[16]=eye[2]-north;frame[17]=eye[1];frame[18]=west-eye[0];frame[19]=time;
      frame[20]=sky.sunDir[2];frame[21]=sky.sunDir[1];frame[22]=-sky.sunDir[0];
      frame.set(sky.sunColor,24);
      device.queue.writeBuffer(buffer,0,frame);
      pass.setPipeline(msaa===4?four:one);
      pass.setBindGroup(0,group);
      geometry(pass,frame,order,planes);
    }
    return {buffer,draw};
  }
  const main=camera('uw-grotto-main'),reflection=camera('uw-grotto-reflected');
  const falls=makeGrottoFalls(device,main.buffer,reflection.buffer);
  function destroy(){
    falls.destroy();
    main.buffer.destroy(); reflection.buffer.destroy(); vertices.destroy(); corners.destroy();
  }
  return {draw:main.draw,mirror:reflection.draw,shadow,falls,destroy,
    drips:makeSeep(device,'rgba16float','depth32float',1,main.buffer)};
}

export const caveShadow=/* wgsl */`
${cavePositionWGSL}
@group(0) @binding(0) var<uniform> sunCamera:mat4x4f;
@vertex fn shadowVS(@location(0) p:vec4u)->@builtin(position) vec4f {
  let q=rockPosition(p.xyz);
  return sunCamera*vec4f(${west}.-q.z,q.y,${north}.+q.x,1.);
}`;
