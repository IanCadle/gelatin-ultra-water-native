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
  // The first second follows the sloping shelf. The stream enters from
  // within basalt, passes over the lip and reaches the pool 1.76 s later.
  let age=(f32(v>>1u)*(2.88/40.))-1.02;
  let flight=max(0.,age);
  let y=16.34-.68*age-4.905*flight*flight;
  let seed=roll(129u+i);
  let secondary=i>=44u;
  let side=i>=29u && !secondary;
  let centre=select((f32(i)+r.y*.35)/28.-.5,seed.z-.5,side);
  let phase=age-t;
  let wave=sin(phase*4.1+r.z*5.2)+.53*sin(7.9*phase+r.x*6.);
  let speed=1.18+(.31*seed.x-.15)+select(0.,(r.z-.5)*.67,side);
  let amount=.63+.31*sin(centre*18.+1.6)+.24*cos(centre*11.-1.3);
  let gap=smoothstep(.015,.11,abs(centre+.16));
  let core=clamp(amount*(.29+.71*gap)+.11*wave,.085,1.);
  // Gravity stretches the strands, leaving gaps through which the
  // viewer can still see wet stone. Preserve the lip and landing paths.
  let neck=1.-.32*smoothstep(.0,.86,flight);
  let width=mix(.032,.104,core)*(.64+.64*seed.y)*(.95+.18*wave)*neck;
  let x=4.4+centre*(3.78+.32*flight)+flight*((seed.z-.5)*.34+.089*wave)+width*u;
  let z=28.48-speed*age+.13*sin(centre*22.)+.12*(r.y-.5)+flight*.057*wave+
        select(0.,(-.2-.35*r.y)*smoothstep(-.2,.6,age),side)+u*.052*(seed.x-.5);
  var p=vec3f(x,y,z);
  var ribbon=u;
  var fallTime=flight;
  var trail=phase;
  var weight=select(1.,.44,side)*(1.-smoothstep(5.55,5.91,x)*(1.-smoothstep(5.75,6.12,y)));
  // A basalt step intercepts the outer filaments. Its fan of rivulets
  // starts above the wet lip, spreading laterally as they separate.
  if(secondary){
    let sub=(f32(i-44u)+seed.y*.7)/17.7;
    let tau=age*.5+.265;
    fallTime=max(0.,tau);
    trail=tau-t;
    let curl=sin(5.2*trail+seed.z*4.)*.061+sin(12.5*trail+r.y*3.)*.018;
    let strip=(u+.15*wave)*(.023+.057*r.z)*(1.-.17*fallTime);
    p=vec3f(5.76+1.52*sub+strip+fallTime*((sub-.36)*.59+curl),
        6.14+.073*sin(sub*11.)-.45*tau-4.905*fallTime*fallTime,
        26.4-tau*(1.3+.7*r.y)+.11*sin(sub*7.5)+fallTime*curl);
    weight=.52+.32*r.x;
    ribbon+=curl*.65;
  }
  let roil=vec2f(ribbon*.013+seed.y,trail*.35+r.y);
  // Soft sky and foliage bounce, with a small backlit edge wherever
  // the spring actually catches sun. All colours are linear radiance.
  let fill=.70+.18*seed.y+.28*smoothstep(3.,16.,p.y);
  let colour=vec3f(.145,.197,.195)*fill+
        vec3f(.245,.259,.224)*skylight(p)*(.56+.44*core);
  let alpha=(.094+.36*core)*weight;
  return Jet(f.vp*vec4f(p,1.),vec4f(roil,ribbon,fallTime),vec4f(colour,alpha));
}
@fragment fn pour(j:Jet)->@location(0) vec4f{
  let uv=j.coords.xy;
  let d=textureSample(field,wrap,uv).rg-.5;
  let fine=textureSample(field,wrap,uv*vec2f(4.3,2.4)+.004*d.yx).rg;
  let edge=abs(j.coords.z+d.x*.39+d.y*.12);
  let filament=1.-smoothstep(.06,.92,edge);
  let mass=.71+1.25*d.x+.47*d.y+.77*(fine.x-.5);
  let veil=mix(.45,.94,smoothstep(.15,1.15,j.coords.w));
  let a=j.light.a*filament*clamp(mix(.86,mass,veil),.02,1.18);
  let c=j.light.rgb*(.71+.38*fine.y+.15*mass);
  return vec4f(c*a,a);
}

// Splash droplets follow ballistics. Slower mist rises and rolls out of
// the plunge pool. Only a few large, soft plumes reach the sides.
@vertex fn plume(@builtin(vertex_index) v:u32, @builtin(instance_index) i:u32)->Jet {
  let r=roll(i+753u);
  let b=roll(i+1691u);
  let fog=i<112u;
  let shelf=(i%6u)==0u;
  let cascade=(i%6u)==1u;
  let theta=6.283185*b.x;
  let radial=vec2f(cos(theta),sin(theta));
  let lift=(.84+3.46*b.z*b.z)*select(1.,.61,shelf||cascade);
  let duration=select(lift/4.905,1.86+2.53*b.y,fog);
  let cycle=fract(f.eyeTime.w/duration+r.z);
  let age=duration*cycle;
  var launch=vec2f(4.12+3.44*(r.x-.5),26.46+.68*(r.y-.5));
  if(shelf){launch=vec2f(5.71+1.1*r.x,26.54+.53*r.y);}
  if(cascade){launch=vec2f(5.61+2.*r.x,24.81+.68*(r.y-.5));}
  let outflow=radial*(.48+1.13*b.y)+vec2f(0.,-.24);
  let velocity=vec3f(outflow.x,lift-9.81*age,outflow.y);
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
  if(shelf){y=6.03+y*.65;}
  let p=vec3f(xz.x,y,xz.y);
  let eye=f.eyeTime.xyz-p;
  let view=normalize(eye);
  let right=normalize(cross(view,select(velocity,vec3f(.0,1.,.0),fog))+vec3f(.00001,0.,0.));
  let axis=cross(view,right);
  let uv=vec2f(f32(v&1u),f32(v>>1u))*2.-1.;
  let size=max(length(eye)*.00064,radius);
  let streak=select(.006*length(velocity),0.,fog);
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
      pass.draw(82,62);
      pass.setPipeline(splashes);
      pass.draw(4,1152);
    };
  }
  return {draw:camera(mainBuffer),mirror:camera(mirrorBuffer),destroy:()=>texture.destroy()};
}
