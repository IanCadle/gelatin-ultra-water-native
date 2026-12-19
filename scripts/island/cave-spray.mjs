// A single, stateless draw in the resolved water pass. The drop and its
// satellites use the same event clock, so a camera cut needs no warm-up.
const sources=12,group=8;
const haze=86,motes=408;
export const seepWGSL=/* wgsl */`
struct Frame {
  vp:mat4x4f,
  eyeTime:vec4f,
  sun:vec4f,
}
@group(0) @binding(0) var<uniform> f:Frame;
struct Air {
  @builtin(position) clip:vec4f,
  @location(0) uv:vec2f,
  @location(1) tint:vec4f,
  @location(2) mist:f32,
}

fn random3(index:u32)->vec3f {
  var h=(index+13u)*2654435769u;
  h=(h^(h>>16u))*2246822519u;
  h=(h^(h>>13u))*3266489917u;
  h=h^(h>>16u);
  return vec3f(vec3u(h,h>>10u,h>>20u)&vec3u(1023u))/1024.;
}
fn inactive()->Air {
  return Air(vec4f(2.,2.,2.,1.),vec2f(0.),vec4f(0.),0.);
}

@vertex
fn seepVertex(@builtin(vertex_index) vi:u32,@builtin(instance_index) i:u32)->Air {
  let time=f.eyeTime.w;
  let r=random3(i);
  var p:vec3f;
  var velocity=vec3f(0.);
  var radius:f32;
  var opacity:f32;
  let drop=i<${group*sources}u;
  let fog=!drop && i<${group*sources+haze}u;
  if(drop) {
    let source=i/${group}u;
    let child=i%${group}u;
    let s=random3(738u+source);
    let period=2.9+4.3*s.x;
    let clock=time/period+s.y;
    let event=random3(971u+u32(floor(clock))*47u+source);
    let age=fract(clock)*period-.51*event.x;
    // Three wet joints on the outside of the aperture. Launch in the
    // basalt so depth testing reveals the precise point of detachment.
    let sites=array<vec2f,3>(vec2f(2.76,8.38),vec2f(.64,30.94),vec2f(-6.67,11.28));
    let origin=sites[source%3u]+(s.yz-.5)*vec2f(.48,1.12)+.055*(event.yz-.5);
    let heights=array<f32,3>(14.65,13.95,13.45);
    let height=heights[source%3u];
    // Quadratic drag limits larger falling drops to about 9 m/s.
    // Solve the trajectory for the splash time as well as position.
    let terminal=8.8;
    let tau=terminal/9.81;
    let flight=tau*acosh(exp(height/(tau*terminal)));
    let drift=vec2f(.026,-.018)+.023*(event.zy-.5);
    if(child==0u){
      if(age<0. || age>flight){return inactive();}
      let xz=origin+drift*age;
      p=vec3f(xz.x,height-terminal*tau*log(cosh(age/tau)),xz.y);
      velocity=vec3f(drift.x,-terminal*tanh(age/tau),drift.y);
      radius=.0031+.0024*event.y;
      opacity=.61;
    }else{
      // Sub-centimetre droplets rebound in a short, uneven crown.
      let seconds=age-flight-r.x*.015;
      let up=.77+1.11*r.z;
      if(seconds<=0. || seconds>=up/4.905){return inactive();}
      let theta=6.283185*(r.y+event.z);
      let speed=(.21+.75*r.x)*vec2f(cos(theta),sin(theta));
      let xz=origin+drift*flight+speed*seconds;
      p=vec3f(xz.x,seconds*(up-4.905*seconds),xz.y);
      velocity=vec3f(speed.x,up-9.81*seconds,speed.y);
      radius=.0018+.00135*r.z;
      opacity=.46*(1.-smoothstep(.1,.4,seconds));
    }
  }else{
    // Drift in a weak draught. The cosine envelope keeps each parcel
    // invisible where its position wraps in the chamber.
    let seed=random3(i+1091u);
    let cycle=fract(seed.z+time*(.027+.039*seed.y));
    let phase=6.283185*cycle;
    let init=vec3f(-7.55,.34,10.2)+vec3f(16.72,12.5,16.9)*r;
    p=init+vec3f(.51*sin(phase+seed.x*6.),.25*cos(phase*2.+r.z*6.),3.1*cycle);
    p.y=select(p.y,.24+.88*r.y+.14*sin(phase),fog);
    let pulse=.5-.5*cos(phase);
    radius=select(.0023+.004*seed.x,.67+.78*seed.x,fog);
    opacity=pulse*select(.062,.0014,fog);
  }

  let delta=p-f.eyeTime.xyz;
  let depth=(f.vp*vec4f(p,1.)).w;
  if(depth<.35 || depth>38.){return inactive();}
  let toward=normalize(delta);
  let sun=f.sun.xyz;
  let atRoof=p.xz+sun.xz*((15.812-p.y)/max(.26,sun.y));
  let radiusAtRoof=(atRoof-vec2f(.806,19.74))/vec2f(9.362,9.73);
  let beam=(1.-smoothstep(.53,1.08,dot(radiusAtRoof,radiusAtRoof)))*smoothstep(.07,.53,sun.y);
  let forward=max(0.,dot(toward,sun));
  let daylight=beam*(.45+.83*pow(forward,6.));
  let tint=vec3f(.141,.19,.183)+vec3f(.45,.49,.41)*daylight;
  opacity*=smoothstep(.35,1.22,depth)*(1.-smoothstep(20.,38.,depth));
  opacity*=select(beam,1.,drop);

  // Expand subpixel glints and conserve the projected area. Blur along
  // the projected velocity during a short exposure to soften fast drops.
  let across=velocity-toward*dot(toward,velocity);
  let speed=length(across);
  var axis=across;
  if(speed<.0001){
    let cardinal=select(vec3f(0.,1.,0.),vec3f(1.,0.,0.),abs(toward.y)>.95);
    axis=cross(toward,cardinal);
  }
  axis=normalize(axis);
  let side=cross(toward,axis);
  let size=max(radius,depth*.00088);
  let extent=size+min(.016,speed*.0011);
  opacity*=radius*radius/(size*extent);
  if(opacity<.0007){return inactive();}
  let corners=array<vec2f,3>(vec2f(-1.73205,-1.),vec2f(1.73205,-1.),vec2f(0.,2.));
  let uv=corners[vi];
  let vertex=p+axis*(extent*uv.x)+side*(size*uv.y);
  return Air(f.vp*vec4f(vertex,1.),uv,vec4f(tint,opacity),select(0.,1.,fog));
}

@fragment
fn seepFragment(i:Air)->@location(0) vec4f {
  let d=max(0.,1.-dot(i.uv,i.uv));
  let coverage=mix(d,d*d*d,i.mist);
  let a=i.tint.a*coverage;
  return vec4f(i.tint.rgb*a,a);
}
`;

export function makeSeep(device,format,depthFormat,msaa,uniform){
  const module=device.createShaderModule({label:'Sea cave seepage',code:seepWGSL});
  // Preserve the underwater distance and water-facing tag in alpha.
  const blend={color:{srcFactor:'one',dstFactor:'one-minus-src-alpha'},
    alpha:{srcFactor:'zero',dstFactor:'one'}};
  const pipeline=device.createRenderPipeline({
    label:'Sea cave seepage',layout:'auto',
    vertex:{module,entryPoint:'seepVertex'},
    fragment:{module,entryPoint:'seepFragment',targets:[{format,blend}]},
    depthStencil:{format:depthFormat,depthWriteEnabled:false,depthCompare:'greater-equal'},
    multisample:{count:msaa},
  });
  const group0=device.createBindGroup({
    layout:pipeline.getBindGroupLayout(0),entries:[{binding:0,resource:{buffer:uniform}}],
  });
  return pass=>{
    pass.setPipeline(pipeline);
    pass.setBindGroup(0,group0);
    pass.draw(3,sources*group+haze+motes);
  };
}
