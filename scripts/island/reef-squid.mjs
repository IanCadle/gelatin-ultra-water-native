// Sepioteuthis sepioidea. Metres along +X from the mantle collar, +Y is
// dorsal. Keep the twin fins separate so they can scull independently.
export function buildSquid(){
  const verts=[],ix=[],tau=Math.PI*2;
  function point(x,y,z,kind,nx,ny,nz,flex,u,v){
    const s=1/Math.hypot(nx,ny,nz);
    verts.push(x,y,z,kind,nx*s,ny*s,nz*s,flex,u,v);
    return verts.length/10-1;
  }
  function join(i,row){
    ix.push(i-row-1,i-row,i, i-row-1,i,i-1);
  }
  // Elliptical sections. Duplicate the seam under the animal for
  // continuous pigment coordinates, including across the dorsal ridge.
  function sweep(kind,stations,n,axis=0){
    const scale=[.031,.022,.015,.005,.002,.005][kind];
    for(let j=0;j<stations.length;j++){
      const [x,y,z,h,w,flex=0]=stations[j];
      const a=stations[Math.max(j-1,0)],b=stations[Math.min(j+1,stations.length-1)];
      for(let i=0;i<=n;i++){
        const angle=tau*(i/n-.5),c=Math.cos(angle+axis),s=Math.sin(angle+axis);
        const ny=c/h,nz=s/w;
        const nx=-(ny*(b[1]-a[1]+c*(b[3]-a[3]))+nz*(b[2]-a[2]+s*(b[4]-a[4])))/(b[0]-a[0]);
        const p=point(x,y+h*c,z+w*s,kind,nx,ny,nz,flex,x,angle*scale);
        if(i&&j)join(p,n+1);
      }
    }
    for(const end of [0,stations.length-1]){
      const k=verts.length/10-(stations.length-end)*(n+1);
      for(let i=1;i<n-1;i++)ix.push(k,k+i,k+i+1);
    }
  }
  // A blunt tail point, muscular taper and slightly raised free rim.
  const mantle=[];
  for(let i=0;i<=40;i++){
    const t=i/40;
    const x=-.196+.196*t*t;
    const r=.0328*Math.sqrt(.00008+1-(1-t*t)**1.57)*(1-.095*t**10);
    mantle.push([x,.003+.009*(1-t*t),0,r*.925,r]);
  }
  mantle.push([.001,.003,0,.0278,.0301],[.002,.002,0,.027,.0298],
    [.003,.001,0,.025,.028],[.0035,0,0,.018,.020]);
  sweep(0,mantle,44);
  sweep(1,[
    [-.016,0,0,.018,.021],[.005,0,0,.022,.025],[.015,0,0,.024,.029],
    [.026,.0006,0,.024,.030],[.037,0,0,.022,.028],[.047,-.001,0,.019,.022],
    [.055,-.002,0,.017,.017],[.067,-.002,0,.011,.012],[.076,-.002,0,.001,.001],
  ],32);
  // Ventral funnel opens behind the head. A small, dark inner ring
  // distinguishes the opening from the mobile, forward-pointing arms.
  sweep(5,[
    [-.006,-.019,0,.005,.008],[.008,-.021,0,.008,.009],[.021,-.024,0,.005,.0055],
    [.028,-.026,0,.004,.0042],[.029,-.026,0,.003,.0033],
  ],16);
  for(const side of [-1,1]){
    const eye=[];
    for(let i=0;i<=22;i++){
      const t=(i+.025)/22.05*Math.PI;
      eye.push([.028-.0157*Math.cos(t),.0023,side*.022,.0142*Math.sin(t),.0122*Math.sin(t)]);
    }
    sweep(2,eye,36);
  }
  // Eight muscular arms and two retracted, club-ended feeding tentacles.
  // Each arm changes curvature along its length and has its own flex lag.
  for(let j=0;j<10;j++){
    const club=j>=8;
    const theta=club?(j===8?2.1:-2.1):tau*(j+.5)/8;
    const c=Math.cos(theta),s=Math.sin(theta);
    const len=club?.124:.099+.018*Math.cos(2*theta+.6)+.012*Math.sin(7*j);
    const arm=[];
    for(let i=0;i<=24;i++){
      const t=i/24;
      const spread=(club?.009:.014)*(1-.85*t*t)+.0048*Math.sin(5.6*t+j*1.3)*t;
      const hook=t**4;
      const y=-.001+c*spread-.009*t*t+hook*(.006+.014*Math.sin(j*2.4));
      const z=s*spread+.005*t*Math.sin(4*t+j)+hook*.009*s;
      const r=club?.0021+.0027*Math.exp(-((t-.875)**2)/.004):.0068*(1-.81*t);
      const tip=1-.89*t**18;
      arm.push([.036+len*t,y,z,r*tip,.93*r*tip,t]);
    }
    sweep(club?4:3,arm,12,theta);
  }
  // The thin fin web starts just inside the mantle. Attach the root
  // along the same shell curve, and keep its tip slightly swept aft.
  for(const side of [-1,1]){
    for(let j=0;j<=54;j++){
      const t=j/54,q=.006+.932*t;
      const root=.0328*Math.sqrt(1-(1-q)**1.57)*(1-.095*q**5);
      const span=(.0006+.048*Math.sqrt(4*t*(1-t)))*(1.16-.54*t);
      for(let i=0;i<=10;i++){
        const a=i/10;
        const x=-.196+.196*q-.021*a*(1-t)*Math.sqrt(t);
        const y=.003+.009*(1-q)+.005*a*(1.-a);
        const z=side*(root*.92+span*a);
        const p=point(x,y,z,6,0,1,0,a,x,z);
        if(i&&j)join(p,11);
      }
    }
  }
  return {vertices:new Float32Array(verts),indices:new Uint16Array(ix)};
}

// Slow sculling on the open side of the channel. The return leg has
// brief faster pulses. Differentiate the orbit for the swimming axis.
export function squidPose(time,out){
  const t=time-1.65,phase=.86*t;
  const a=.214*t-.169*Math.sin(phase)+.012*Math.sin(2*phase);
  const s=Math.sin(a),c=Math.cos(a);
  const jet=(1-Math.cos(phase))**4/16;
  out[0]=-1.11+.54*s;
  out[1]=-2.18+.032*Math.sin(.94*t)+.009*Math.sin(2.7*t);
  out[2]=242.7+.38*c;
  out[3]=jet;
  out[4]=.54*c;
  out[5]=.032*Math.cos(.94*t);
  out[6]=-.38*s+.04*Math.sin(.83*t+.82);
  out[7]=time;
  return out;
}

export const squidShader=/* wgsl */`
struct SquidVertex {
  @builtin(position) clip:vec4f,
  @location(0) world:vec3f,
  @location(1) normal:vec3f,
  @location(2) body:vec4f,
  @location(3) marks:vec4f,
}
@vertex fn squidVS(@location(0) body:vec4f, @location(1) section:vec4f,
                   @location(2) uv:vec2f, @location(3) pose:vec4f,
                   @location(4) swim:vec4f)->SquidVertex{
  let f=normalize(swim.xyz);
  let lateral=normalize(cross(f,vec3f(0.,1.,0.)));
  let time=swim.w;
  let bank=.077*sin(time*1.82)-.105*f.z;
  let side=normalize(lateral-bank*cross(lateral,f));
  let frame=mat3x3f(f,cross(side,f),side);
  let jet=pose.w;
  let flex=section.w;
  let pulse=1.-.081*jet+.012*sin(time*3.8);
  var p=body.xyz;
  var n=section.xyz;
  if(body.w<.5 || body.w>5.5){
    p.y *= pulse;
    p.z *= pulse;
    if(body.w>5.5){
      // Travelling bending wave. Rotate the outer normal with the two
      // local slopes, and draw the trailing edge in as the fin lifts.
      let hand=sign(p.z);
      let wave=8.1*time+52.*p.x-.56*flex+hand*.22;
      let span=max(.0,abs(p.z)-.026);
      let gain=(.33+.088*jet)*flex;
      let lift=gain*span*sin(wave);
      p.y+=lift;
      p.z-=hand*span*gain*gain*.5*sin(wave)*sin(wave);
      n=vec3f(-52.*span*gain*cos(wave),1.,
        -hand*gain*(1.75*sin(wave)-.56*flex*cos(wave)));
    }
  }else if(body.w>2.5 && body.w<4.5){
    let lag=3.15*time-5.*flex+127.*body.z;
    let bend=flex*flex*(1.-.43*jet);
    p.y+=.006*bend*sin(lag);
    p.z+=.007*bend*cos(.78*lag+1.5*body.y);
    n.x+=bend*(.32*cos(lag)*n.y-.27*sin(.78*lag)*n.z);
  }
  let world=pose.xyz+frame*p;
  return SquidVertex(u_w.viewProj*vec4f(world,1.),world,frame*normalize(n),body,vec4f(uv,flex,jet));
}

// Jittered pigment sacs. Filter the smallest cells towards their mean
// coverage when the animal is only a few pixels across in the reef.
fn pigment(st:vec2f,width:f32,growth:f32)->f32{
  var h=fract(floor(st).xyx*vec3f(.1031,.103,.0973));
  h+=dot(h,h.yzx+33.33);
  let r=fract((h.xxy+h.yzz)*h.zyx);
  let q=fract(st)-.5+(r.xy-.5)*.43;
  let radius=(.056+.222*r.z)*growth;
  let d=length(q);
  let k=clamp(width*.52,.013,.24);
  let ink=1.-smoothstep(radius-k,radius+k,d);
  return mix(ink,.111*growth*growth,smoothstep(.27,.86,width));
}
@fragment fn squidFS(i:SquidVertex)->@location(0) vec4f{
  let p=i.body.xyz;
  let kind=i.body.w;
  let uv=i.marks.xy;
  let flex=i.marks.z;
  let jet=i.marks.w;
  let view=normalize(u_w.camPosTime.xyz-i.world);
  var n=normalize(i.normal);
  if(kind>5.5 && dot(view,n)<0.){n=-n;}
  let sun=-refract(-u_w.sunDirBias.xyz,vec3f(0.,1.,0.),.752);
  let viewCos=clamp(dot(n,view),0.,1.);
  let rim=1.-viewCos;
  let incidence=dot(n,sun);
  let shine=max(0.,dot(n,normalize(sun+view)));
  let reflection=reflect(-view,n);
  let glimmer=exp(-12.*(reflection.y-.72)*(reflection.y-.72));
  let width=max(length(dpdx(uv)),length(dpdy(uv)));
  let eyePos=(p.xy-vec2f(.028,.0023))/vec2f(.0143,.0126);
  let eyeWidth=clamp(length(fwidth(eyePos)),.011,.25);
  let trans=exp(u_w.absorptionSkyLod.xyz*(i.world.y/max(sun.y,.2)));
  let entry=i.world.xz-i.world.y*sun.xz/max(sun.y,.2);
  let caustic=clamp(waveCaustic(entry,-i.world.y,.48),.24,3.2);
  let focus=mix(1.,caustic,clamp(.68*u_w.foamTintCaustic.w,0.,.86));
  let shadow=sampleCombinedShadow(vec3f(entry.x,0.,entry.y));
  let direct=u_w.sunColorFloatBias.xyz*trans*focus*shadow;
  let ambient=mix(vec3f(.175,.235,.21),vec3f(.56,.78,.93),.5+.5*n.y)*mix(vec3f(1.),trans,.44);

  let warp=sin(612.*uv.yx+196.*uv)*.00051+cos(174.*uv-85.*uv.yx)*.0026;
  let pore=uv+warp;
  let mottles=sin(151.*pore.x+2.6*sin(pore.y*157.))*cos(164.*pore.y+sin(211.*uv.x));
  let dorsal=smoothstep(-.014,.023,p.y-.006+.007*mottles);
  let bars=smoothstep(-.22,.94,cos(227.*pore.x+1.76*mottles+74.*p.y));
  let display=.87+.31*jet+.19*mottles+.21*bars;
  let spots=pigment(pore*492.,width*492.,display);
  let flecks=pigment(uv*1126.+4.07,width*1126.,display);
  let silver=mix(vec3f(.086,.362,.403),vec3f(.68,.64,.37),glimmer);
  let nacre=pigment(pore*vec2f(206.,359.)+.15,width*359.,.94);
  let pepper=clamp(.61*spots+.56*flecks,0.,1.);
  let back=mix(vec3f(.37,.201,.109),vec3f(.138,.027,.021),.18+.56*bars+.19*mottles+.18*jet);
  var skin=mix(vec3f(.50,.59,.48),back,dorsal);
  var gleam=.057*pow(shine,50.)+.021*rim*rim;
  var sheen=vec3f(.032,.078,.09)*glimmer*(1.-.57*pepper);
  var transmission=.087;
  var alpha=1.;
  if(kind<1.5){
    // An opalescent line along the flanks interrupted at the collar.
    let line=abs(p.y-.004+.018*p.x+.0018*mottles);
    let flank=1.-smoothstep(.001,.009+width,line);
    skin=mix(skin,silver,flank*(.35+.28*glimmer));
    skin=mix(skin,vec3f(.067,.012,.009),pepper);
    skin=mix(skin,silver,(.21+.27*glimmer)*nacre);
    let collar=1.-smoothstep(.0005,.006+width,abs(p.x-.0045));
    skin*=1.-.32*collar;
    if(kind>.5){
      let socket=length(eyePos);
      skin*=.68+.32*smoothstep(.71,1.32,socket);
      skin=mix(skin,silver,.32*(1.-smoothstep(.01,.095+eyeWidth,abs(socket-1.04))));
    }
    sheen+=vec3f(.21,.39,.49)*nacre*(.13+.37*glimmer+.4*flank);
    alpha=1.-.16*rim*(1.-pepper);
  }else if(kind<2.5){
    // Bulged cornea, pale limbus, dark oval aperture and a reflected
    // surface glint which moves as the eye changes its bearing.
    let radius=length(eyePos);
    let pupil=length(eyePos*vec2f(1.08,1.55)+vec2f(-.064,.058-.24*eyePos.x*eyePos.x));
    let aperture=1.-smoothstep(.56-eyeWidth,.56+eyeWidth,pupil);
    let lid=smoothstep(.28,.83,eyePos.y+.58*eyePos.x*eyePos.x);
    let iris=1.-smoothstep(.82-eyeWidth,.82+eyeWidth,radius+.17*lid);
    let line=1.-smoothstep(.72,.75+eyeWidth,radius);
    let angle=atan2(eyePos.y,eyePos.x+.0001);
    let fibre=.5+.32*sin(63.*angle+5.*radius)+.18*cos(137.*angle);
    let irisLight=mix(vec3f(.085,.123,.10),vec3f(.84,.83,.61),
        clamp(.31-.44*eyePos.y+.66*glimmer+.33*fibre,0.,1.));
    skin=mix(skin*(1.-.84*pepper),mix(vec3f(.027,.012,.009),irisLight,line),iris);
    skin=mix(skin,vec3f(.002,.004,.006),aperture);
    skin*=1.-.55*lid;
    let window=smoothstep(.54,.66,reflection.y);
    let imagePos=(eyePos-vec2f(-.23,.16)-.065*view.xy)*vec2f(.93,1.37);
    let image=exp(-135.*dot(imagePos,imagePos));
    sheen=iris*(vec3f(.103,.19,.21)*window+vec3f(.59,.75,.71)*image);
    gleam=.48*pow(shine,144.)+.056*glimmer*glimmer+.012*rim;
    transmission=0.;
  }else if(kind<5.5){
    // Two offset rows on each arm's inner surface. The raised rim
    // catches light opposite the small shadow of the sucker hollow.
    let angle=abs(uv.y)/select(.005,.002,kind>3.5);
    let inside=smoothstep(1.12,2.41,angle);
    let cell=vec2f(fract(24.*flex+.34*sign(uv.y))-.5,angle-2.08)*vec2f(2.7,2.11);
    let disk=length(cell);
    let cups=(1.-smoothstep(.79,1.09,disk))*(1.-smoothstep(.0005,.002,width));
    let lip=smoothstep(.39,.67,disk)*(.82-.31*cell.y);
    skin=mix(vec3f(.29,.10,.052),vec3f(.67,.56,.36),.18+.67*inside);
    skin*=1.-.63*pepper+.14*mottles;
    skin=mix(skin,vec3f(.11,.061,.032)+vec3f(.63,.54,.41)*lip,cups);
    skin=mix(skin,silver,.41*nacre);
    if(kind>4.5 && p.x>.0287){skin*=.14;}
  }else{
    // Transmitted daylight through the fin web, pale free edge, dark
    // pigment along the muscular base. The fins are drawn last.
    let edge=smoothstep(.87,.99,flex);
    skin=mix(back,silver,.24+.32*flex+.24*edge);
    skin=mix(skin,vec3f(.083,.024,.012),pepper);
    skin=mix(skin,silver,.33*nacre);
    transmission=.21;
    alpha=clamp(.87-.34*flex+.29*edge+.27*pepper,.48,.99);
  }
  // The arm crown and the fleshy web share colour where their folds
  // intersect. Fade to individual sucker rows outside the crown.
  if(kind<4.5 && p.x>.036){
    let crown=smoothstep(.036,.048,p.x)*(1.-smoothstep(.057,.085,p.x));
    let web=mix(vec3f(.395,.405,.33),vec3f(.25,.108,.061),smoothstep(-.019,.012,p.y));
    skin=mix(skin,web*(1.-.49*pepper+.12*mottles),.92*crown);
  }
  let diffuse=.086+.48*max(0.,incidence)+transmission*max(0.,-incidence);
  let radiance=skin*(ambient+direct*diffuse)+gleam*direct+sheen*trans;
  return vec4f(radiance*alpha,alpha);
}
`;

function createSquid(device,layout,group,upload,msaa){
  const mesh=buildSquid();
  const body=upload(mesh.vertices,GPUBufferUsage.VERTEX);
  const index=upload(mesh.indices,GPUBufferUsage.INDEX);
  const indexCount=mesh.indices.length;
  const data=new Float32Array(8);
  const axis=device.createBuffer({label:'uw-squid-motion',size:data.byteLength,
    usage:GPUBufferUsage.VERTEX|GPUBufferUsage.COPY_DST});
  const shader=device.createShaderModule({label:'uw-squid',code:SQUID_WGSL});
  const pipelines=new Map();
  function pipeline(samples){
    if(!pipelines.has(samples))pipelines.set(samples,device.createRenderPipeline({
      label:'uw-squid',layout,
      vertex:{module:shader,entryPoint:'squidVS',buffers:[
        {arrayStride:40,attributes:[
          {shaderLocation:0,offset:0,format:'float32x4'},
          {shaderLocation:1,offset:16,format:'float32x4'},
          {shaderLocation:2,offset:32,format:'float32x2'},
        ]},
        {arrayStride:32,stepMode:'instance',attributes:[
          {shaderLocation:3,offset:0,format:'float32x4'},
          {shaderLocation:4,offset:16,format:'float32x4'},
        ]},
      ]},
      fragment:{module:shader,entryPoint:'squidFS',targets:[{
        format:'rgba16float',blend:{
          color:{srcFactor:'one',dstFactor:'one-minus-src-alpha'},
          alpha:{srcFactor:'zero',dstFactor:'one'},
        },
      }]},
      primitive:{topology:'triangle-list',cullMode:'none'},
      depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'greater-equal'},
      multisample:{count:samples},
    }));
    return pipelines.get(samples);
  }
  pipeline(msaa);
  const planes=new Float32Array(24);
  return {
    draw(pass,viewProj,eye,samples,time){
      // Reject the distant habitat before evaluating the pose. All cuts
      // share a continuous world trajectory and its conservative bound.
      if(Math.abs(eye[2]-242.7)>28||Math.abs(eye[0]+1.11)>28||Math.abs(eye[1]+2.18)>28)return;
      squidPose(time,data);
      const x=data[0],y=data[1],z=data[2];
      extractFrustumPlanesRZ(viewProj,planes);
      if(!aabbInFrustum(planes,x-.22,y-.11,z-.22,x+.22,y+.11,z+.22))return;
      device.queue.writeBuffer(axis,0,data);
      pass.setPipeline(pipeline(samples));
      pass.setBindGroup(0,group);
      pass.setVertexBuffer(0,body);
      pass.setVertexBuffer(1,axis);
      pass.setIndexBuffer(index,'uint16');
      pass.drawIndexed(indexCount);
    },
    dispose(){body.destroy();index.destroy();axis.destroy();pipelines.clear();},
  };
}

export function transform(source,id){
  if(id!=='scene/shoal.js')return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(anchor,next){
    if(code.split(anchor).length!==2)throw Error('Check reef squid integration near '+anchor);
    code=code.replace(anchor,()=>next);
  }
  // Share the engine's WaterShared layout, caustics, camera bindings and
  // resolved HDR target with the fish. No new texture or render pass.
  const header='export function createShoal(';
  edit(header,`export const SQUID_WGSL=SHOAL_WGSL.slice(0,SHOAL_WGSL.indexOf('struct FishVertex'))+
    ${JSON.stringify(squidShader)};
${buildSquid}
${squidPose}
${createSquid}

`+header);
  edit('  pipeline(msaa);\n  const planes =','  pipeline(msaa);\n  const squid=createSquid(device,layout,group,upload,msaa);\n  const planes =');
  edit('      if (!visible) return;','      if (!visible) return squid.draw(pass,viewProj,eye,samples,time);');
  const draw='      pass.drawIndexed(indices.length, visible * count);';
  edit(draw,draw+'\n      squid.draw(pass,viewProj,eye,samples,time);');
  edit('dispose() { body.destroy();','dispose() { squid.dispose(); body.destroy();');
  return code;
}
