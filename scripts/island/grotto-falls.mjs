// A ledge-fed spring in cave-local metres. Flight time is the vertical
// material coordinate so that a tuft accelerates as it falls, without a
// simulation buffer to reset on camera cuts. Shared by the pool mirror.
export const fallsWGSL=/* wgsl */`
struct Frame {
  vp:mat4x4f,
  eyeTime:vec4f,
  sun:vec4f,
  lux:vec4f,
}
@group(0) @binding(0) var<uniform> f:Frame;
@group(0) @binding(1) var field:texture_2d<f32>;
@group(0) @binding(2) var wrap:sampler;

// Project each strand back to the opening in the scaled headland. The
// rock lip shades the water behind it, even through the pool mirror.
fn skylight(p:vec3f)->f32{
  let roof=p.xz+f.sun.xz*(max(0.,15.812-p.y)/max(.26,f.sun.y));
  let radius=(roof-vec2f(.806,19.74))/vec2f(9.362,9.73);
  let light=1.-smoothstep(.53,1.08,dot(radius,radius));
  return light*smoothstep(.07,.53,f.sun.y);
}

struct Jet {
  @builtin(position) clip:vec4f,
  @location(0) coords:vec4f,
  @location(1) light:vec4f,
};
fn roll(i:u32)->vec3f{
  var q=(i+53u)*2654435761u;
  q=(q^(q>>16u))*2246822519u;
  q=(q^(q>>13u))*3266489917u;
  q=q^(q>>16u);
  return vec3f(vec3u(q,q>>10u,q>>20u)&vec3u(1023u))/1024.;
}
@vertex fn curtain(@builtin(vertex_index) v:u32, @builtin(instance_index) i:u32)->Jet{
  let r=roll(i);
  let t=f.eyeTime.w;
  let u=f32(v&1u)*2.-1.;
  // Three depths of overlapping sheets. All start inside the same rock
  // channel. Carry the outer stream through its impact, across the step
  // and over its front edge in one continuous strip.
  let seed=roll(129u+i);
  let outer=i>=36u;
  let layer=f32((i%36u)/12u);
  let k=f32(i%12u)/11.;
  let s=k+.038*(seed.x-.5);
  let row=f32(v>>1u);
  let age=select(-.9+row*(2.76/52.),-.9+row*(2.29/30.),outer);
  let flight=max(0.,age);
  let y=16.34-.68*age-4.905*flight*flight;
  let phase=age-t;
  let wave=sin(phase*5.4+s*7.+layer)+.46*sin(13.7*phase+r.x*6.);
  let fold=sin(phase*7.8-s*11.+r.z)+.32*cos(16.3*phase+seed.y*4.);
  let surge=smoothstep(-.25,1.,flight);
  let neck=1.-.41*smoothstep(.0,.85,flight)+.13*smoothstep(.92,1.76,flight);
  let feed=.74+.24*sin(s*12.8+1.6)+.15*cos(s*21.7-1.3);
  let speed=1.02+.25*layer+.24*(seed.x-.5);
  var centre=vec2f(2.51+2.93*s+surge*((s-.6)*.44+.11*wave),
    28.46-speed*age+.122*sin(s*15.)+.086*surge*fold);
  var width=(.26+.18*r.y)*(.97+.21*wave)*neck;
  var depth=(.17*fold+.31*(seed.z-.5))*width;
  var height=y;
  var strength=(.51-.071*layer)*feed;
  var froth=smoothstep(.03,1.31,flight);
  if(outer){
    // Row 30 lands on the sloping basalt bench. The apron widens
    // diagonally across its irregular edge, then returns to free fall.
    let contact=max(0.,age-1.39);
    let flight2=max(0.,contact-.37);
    let turn=min(1.,contact/.37);
    let approach=min(age,1.39);
    let impact=vec2f(5.96+.57*s,27.16+.042*sin(s*8.));
    let lip=vec2f(6.03+.78*s,26.69-.51*s);
    centre=mix(impact,lip,turn)+vec2f(-.12,.95)*(1.39-approach)
      +vec2f(.046*wave,.037*fold)*surge
      +flight2*vec2f(.51*(s-.35)+.127*wave,-1.8+.41*r.z+.14*fold);
    let bench=mix(5.89+.21*s,5.54+.29*s,turn)+.044*sin(3.14159*turn);
    height=mix(y,bench-.88*flight2-4.905*flight2*flight2,smoothstep(1.31,1.39,age));
    width=(.104+.071*r.z)*(.95+.22*wave)*neck*(1.+.66*turn);
    depth=width*(.34*fold+.28*(seed.x-.5)-.53*turn);
    strength=.29+.14*turn;
    froth=max(froth,smoothstep(1.2,1.38,flight));
  }
  let p=vec3f(centre.x+width*u,height,centre.y+depth*u);
  // Turbulence travels with parcels, so bands elongate under gravity.
  // Preserve deep blue shadow inside dense parts and light the aerated skin.
  let roil=vec2f(u*width*.108+seed.y,phase*.456+r.y);
  let fill=.76+.11*layer+.17*smoothstep(3.,16.,p.y);
  let colour=vec3f(.131,.186,.202)*fill+
        vec3f(.204,.23,.207)*skylight(p)*(.69+.31*seed.x);
  return Jet(f.vp*vec4f(p,1.),vec4f(roil,u,froth),vec4f(colour,strength));
}
@fragment fn pour(j:Jet)->@location(0) vec4f{
  let uv=j.coords.xy;
  let large=textureSample(field,wrap,uv*vec2f(.48,.54)).rg-.5;
  let d=textureSample(field,wrap,uv+large*.012).rg-.5;
  let fine=textureSample(field,wrap,uv*vec2f(2.8,3.1)+.018*d.yx).rg-.5;
  let edge=abs(j.coords.z)+.41*large.r+.24*d.r;
  let rim=(1.-smoothstep(.38,.94,edge))*(1.-smoothstep(.84,1.,abs(j.coords.z)));
  let mass=.52+.75*large.x+.88*d.x+.71*fine.x+.32*fine.y;
  let air=smoothstep(.17,.77,mass);
  let holes=mix(.86+.13*d.x,air,j.coords.w);
  let a=j.light.a*rim*holes*clamp(.8+.49*mass,.1,1.39);
  let c=j.light.rgb*(.54+.47*air+.32*fine.y+.22*d.y+.24*j.coords.w);
  return vec4f(c*a,a);
}

// Splash droplets follow ballistics. Slower mist rises and rolls out of
// the plunge pool. Only a few large, soft plumes reach the sides.
@vertex fn plume(@builtin(vertex_index) v:u32, @builtin(instance_index) i:u32)->Jet {
  let r=roll(i+753u);
  let b=roll(i+1691u);
  let fog=i<144u;
  let airborne=i>=960u || (i>=92u && fog);
  let shelf=(i%6u)==0u;
  let cascade=(i%6u)==1u;
  let theta=6.283185*b.x;
  let radial=vec2f(cos(theta),sin(theta));
  let lift=(.84+3.46*b.z*b.z)*select(1.,.61,shelf||cascade);
  let duration=select(lift/4.905,1.86+2.53*b.y,fog);
  let cycle=fract(f.eyeTime.w/duration+r.z);
  let age=duration*cycle;
  var launch=vec2f(4.12+3.44*(r.x-.5),26.46+.68*(r.y-.5));
  if(shelf){launch=vec2f(5.96+.62*r.x,27.04+.24*(r.y-.5));}
  if(cascade){launch=vec2f(5.86+1.33*r.x,24.87-.46*r.x+.56*(r.y-.5));}
  let outflow=radial*(.48+1.13*b.y)+vec2f(0.,-.24);
  var velocity=vec3f(outflow.x,lift-9.81*age,outflow.y);
  var xz=launch+outflow*age;
  var y=.012+age*(lift-4.905*age);
  var radius=.003+.014*r.y*r.y*r.y;
  var strength=.42*(1.-cycle*cycle);
  if(fog){
    xz=launch+outflow*age*.45+vec2f(.38*sin(age*2.+r.x),-.28*age);
    y=.04+cycle*(.24+1.72*b.z*b.z);
    radius=(.31+.95*cycle+.23*b.y)*select(1.,.55,shelf||cascade);
    strength=(.026+.055*r.y)*(1.-smoothstep(.04,.92,cycle))*smoothstep(.0,.15,cycle);
  }
  if(shelf){
    y=5.87+.22*r.x+y*.67;
    // The shelf turns a portion of the sheet into a shallow aerated fan.
    // Keep its spray dense at contact and let the droplets fall away.
    xz.y-=.42*age;
    radius*=select(1.6,1.24,fog);
    strength*=select(1.5,1.9,fog);
  }
  if(airborne){
    // Shared launch times cluster satellites around individual packets
    // of falling water. Finer beads spread farther away from the sheet.
    let packet=roll(i/7u+4713u);
    let elapsed=fract(f.eyeTime.w/1.79+packet.z+.032*(b.x-.5));
    let drift=1.79*elapsed;
    let scatter=(.11+.57*drift)*(1.-r.x*r.x);
    xz=vec2f(2.52+2.9*packet.x,28.46-(1.09+.52*packet.y)*drift)+radial*scatter;
    y=16.34-.68*drift-4.905*drift*drift;
    velocity=vec3f(radial.x*.45,-.68-9.81*drift,radial.y*.45-1.28);
    let envelope=smoothstep(.04,.39,elapsed)*(1.-smoothstep(.91,1.,elapsed));
    radius=select(.005+.018*r.x*r.x,.16+.28*elapsed,fog);
    strength=envelope*select(.58,.096,fog);
  }
  let p=vec3f(xz.x,y,xz.y);
  let eye=f.eyeTime.xyz-p;
  let view=normalize(eye);
  let right=normalize(cross(view,select(velocity,vec3f(.0,1.,.0),fog))+vec3f(.00001,0.,0.));
  let axis=cross(view,right);
  let uv=vec2f(f32(v&1u),f32(v>>1u))*2.-1.;
  let size=max(length(eye)*.00064,radius);
  let streak=select(.0022*length(velocity),0.,fog);
  let world=p+right*(uv.x*size)+axis*(uv.y*(size+streak));
  let light=select(vec3f(.35,.44,.43),vec3f(.141,.19,.183),fog)+
        vec3f(.18,.19,.16)*skylight(p);
  let opacity=strength*radius*radius/(size*(size+streak))*smoothstep(.25,1.25,length(eye));
  return Jet(f.vp*vec4f(world,1.),vec4f(uv,b.xy+.04*age),vec4f(light,opacity));
}
@fragment fn diffuse(j:Jet)->@location(0) vec4f {
  let uv=j.coords.xy;
  let s=max(0.,1.-dot(uv,uv));
  let vapour=textureSample(field,wrap,j.coords.zw+.039*uv).rg;
  let a=s*s*j.light.a*(.3+.86*vapour.r+.53*vapour.g);
  return vec4f(j.light.rgb*a,a);
}
`;

// Periodic correlated turbulence and a fine independent channel. Generate
// once in memory, then box-filter each level to avoid subpixel sparkle.
export function turbulence(size=256){
  let state=0x73b1a4d9;
  const field=new Uint8Array(size*size*2);
  for(let i=0;i<field.length;i++){
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    field[i]=state>>>24;
  }
  for(let y=0;y<size;y++)for(let x=0;x<size;x++){
    const j=2*(y*size+x);
    const at=(x,y)=>field[2*((y%size)*size+x%size)+1];
    const x0=x&~3,y0=y&~3,fx=(x&3)*.25,fy=(y&3)*.25;
    const low=(1-fy)*((1-fx)*at(x0,y0)+fx*at(x0+4,y0))+
      fy*((1-fx)*at(x0,y0+4)+fx*at(x0+4,y0+4));
    field[j]=Math.max(0,Math.min(255,low+.32*(field[j]-128)));
  }
  return field;
}
export function makeGrottoFalls(device,mainBuffer,mirrorBuffer){
  const module=device.createShaderModule({label:'Grotto • falling water',code:fallsWGSL});
  const texture=device.createTexture({label:'Grotto • turbulence',size:[256,256],mipLevelCount:9,
    usage:GPUTextureUsage.TEXTURE_BINDING|GPUTextureUsage.COPY_DST,format:'rg8unorm'});
  const field=turbulence();
  for(let level=0,n=256;n;n>>=1,level++){
    device.queue.writeTexture({texture,mipLevel:level},field,{bytesPerRow:n*2},[n,n]);
    for(let y=0;y<n-1;y+=2)for(let x=0;x<2*n;x+=4)for(let c=0;c<2;c++){
      const j=y*n*2+x+c;
      field[y*n/2+x/2+c]=(field[j]+field[j+2]+field[j+n*2]+field[j+n*2+2]+2)>>2;
    }
  }
  const sampler=device.createSampler({addressModeU:'repeat',addressModeV:'repeat',
    magFilter:'linear',minFilter:'linear',mipmapFilter:'linear'});
  const bgl=device.createBindGroupLayout({entries:[
    {binding:0,visibility:1,buffer:{}},{binding:1,visibility:2,texture:{}},{binding:2,visibility:2,sampler:{}}
  ]});
  const layout=device.createPipelineLayout({bindGroupLayouts:[bgl]});
  function build(v,p){
    return device.createRenderPipeline({label:'Grotto • '+v,layout,vertex:{module,entryPoint:v},
      primitive:{topology:'triangle-strip'},
      fragment:{module,entryPoint:p,targets:[{format:'rgba16float',blend:{
        color:{srcFactor:'one',dstFactor:'one-minus-src-alpha'},alpha:{srcFactor:'zero',dstFactor:'one'}
      }}]},depthStencil:{format:'depth32float',depthWriteEnabled:false,depthCompare:'greater-equal'}});
  }
  const fall=build('curtain','pour'),splashes=build('plume','diffuse');
  const map=texture.createView();
  function camera(buffer){
    const group=device.createBindGroup({layout:bgl,entries:[
      {binding:0,resource:{buffer}},{binding:1,resource:map},{binding:2,resource:sampler}]});
    return pass=>{
      pass.setPipeline(fall);
      pass.setBindGroup(0,group);
      pass.draw(106,48);
      pass.setPipeline(splashes);
      pass.draw(4,1600);
    };
  }
  return {draw:camera(mainBuffer),mirror:camera(mirrorBuffer),destroy:()=>texture.destroy()};
}
