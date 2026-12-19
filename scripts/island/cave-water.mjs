// The cavern uses the same simulated sea, absorption, wake and mirror.
// Specialise the incident radiance and spring spray. A separate entry keeps
// every instruction of the existing ocean shaders intact on other routes.
import {west,north,inletWater} from './cave-site.mjs';
import {shaftWGSL} from './cave-shafts.mjs';
const lighting=`
${shaftWGSL}
// Project every optical path through the same elliptical shaft as the
// rock pass. These distances are in the finished, scaled cave frame.
const ventScale=vec2f(1.)/cenoteRadius;
struct CavernLight {
  p: vec3f,           // across, up, inland
  roof: f32,          // weight under the basalt overhang
  direct: f32,        // visibility towards the actual directional light
  diffuse: vec3f,
  axis: vec2f,        // from the skylight beam at this surface elevation
  glow: f32,
  approach: f32,
}

fn caveDir(w:vec3f)->vec3f {return vec3f(w.z,w.y,-w.x);}

// Project the ray onto the mouth's arch or the hole above the chamber.
// Widen the transition when a rough water facet reflects a cone of rays.
fn caveMouth(p:vec3f,d:vec3f,cone:f32)->f32 {
  let away=max(.032,-d.z);
  let reach=max(0.,p.z)/away;
  let xy=p.xy+d.xy*reach;
  let arch=xy*vec2f(1./9.61,1./10.79);
  let penumbra=.11+min(.33,reach*cone*.122);
  return smoothstep(.012,.075,-d.z)*
    (1.-smoothstep(1.-penumbra,1.+penumbra,dot(arch,arch)));
}
fn caveLight(world:vec3f,sun:vec3f)->CavernLight {
  let p=vec3f(world.z-${north}.,world.y,${west}.-world.x);
  // Reach full strength while the mouth is still distant. At the outer
  // edge even the projected shoal and spring ripples must match open sea.
  let eye=u_w.camPosTime.xz;
  let approach=smoothstep(${inletWater.back}.,${west-53}.,eye.x)
              *(1.-smoothstep(${west+49}.,${inletWater.sea}.,eye.x))
              *(1.-smoothstep(30.,${inletWater.side}.,abs(eye.y-${north}.)));
  // The transition lies under the outer shelf, not across the chamber.
  let roof=approach*smoothstep(-4.83,1.72,p.z)*(1.-smoothstep(38.,49.,p.z))
          *(1.-smoothstep(14.,19.,abs(p.x)));
  let L=caveDir(sun);
  let q=p.xz-cenoteTop.xz;
  let axis=q+L.xz*(max(0.,cenoteTop.y-p.y)/max(.06,L.y));
  let across=axis*ventScale;
  let hole=(1.-smoothstep(.49,1.09,dot(across,across)))*smoothstep(.06,.32,L.y);
  let sky=max(hole,caveMouth(p,L,.006));
  let direct=mix(1.,sky,roof);
  // Approximate solid angle of the two openings for indirect light.
  let portal=(1.-smoothstep(-2.8,12.4,p.z))*(1.-smoothstep(3.8,10.4,abs(p.x)));
  let dome=1./(1.+.008*dot(q,q));
  let energy=1./(1.+.93*dot(across,across));
  let glow=roof*energy*energy*smoothstep(.04,.56,L.y);
  let skyIrradiance=vec3f(.008,.017,.019)+vec3f(.067,.093,.119)*portal
                   +vec3f(.067,.114,.126)*dome*dome;
  let diffuse=mix(vec3f(1.),skyIrradiance,roof)+vec3f(.043,.181,.183)*glow;
  return CavernLight(p,roof,direct,diffuse,axis,glow,approach);
}

// Rays missing the planar image can still see sky through the openings.
// Everywhere else use faint, filtered return from basalt and wet stone.
fn caveReturn(c:CavernLight,worldRay:vec3f,cone:f32,sky:vec3f)->vec3f {
  let d=caveDir(worldRay);
  let reach=max(0.,cenoteTop.y-c.p.y)/max(.04,d.y);
  let cap=(c.p.xz-cenoteTop.xz+d.xz*reach)*ventScale;
  let radius=length(cap);
  let blur=.024+min(.21,.083*cone*reach);
  let skyward=smoothstep(.03,.15,d.y);
  let hole=(1.-smoothstep(.916-blur,.916+blur,radius))*skyward;
  // Unresolved scenery at the edge of the planar render. Return green
  // canopy bounce just beyond the opening, then the darker wet wall.
  let overhang=(1.-smoothstep(.99,1.28+blur,radius))*skyward;
  let rock=vec3f(.066,.096,.086)*c.diffuse+vec3f(.014,.052,.041)*c.glow;
  let leaves=sky*vec3f(.096,.176,.036);
  let ceiling=mix(rock,leaves,overhang);
  return mix(sky,ceiling,c.roof*(1.-max(hole,caveMouth(c.p,d,cone))));
}

// Approximate the illuminated part of a refracted path with two samples.
// Sunlight bends towards vertical as it enters the sea. A moving surface
// normal changes which part of that shaft is visible through this pixel.
fn caveBeam(c:CavernLight,sun:vec3f,ray:vec3f,path:f32)->vec2f {
  let d=caveDir(ray);
  let l=caveDir(sun);
  let t=l.xz*.75;
  let relative=d.xz-t*(d.y*inverseSqrt(max(.41,1.-dot(t,t))));
  let extent=relative*clamp(path,0.,8.);
  let mid=(c.axis+extent*.21)*ventScale;
  let end=(c.axis+extent*.79)*ventScale;
  let radii=vec2f(dot(mid,mid),dot(end,end));
  let lit=(1.-smoothstep(vec2f(.31),vec2f(1.28),radii))*smoothstep(.06,.39,l.y);
  // The two broad gaps in the canopy continue below the surface. Widen
  // their footprints in scattering water and follow the refracted ray,
  // instead of placing two stationary highlights on the interface.
  let column=c.axis+extent*.32;
  let dx=column.x-vec2f(-4.26,3.89);
  let dz=column.y-vec2f(-3.56,2.86);
  let energy=max(vec2f(0.),vec2f(1.)-(dx*dx+dz*dz)*vec2f(.157,.115));
  return lit*(.81+dot(energy*energy,vec2f(.59,.44)));
}
`;

const transmission=`
  let bent=-eta*V-(cosT-eta*NoV)*Nrm;
  let shaft=caveBeam(cavern,sunDir,bent,opticalPath);
  let beamStrength=dot(shaft,vec2f(.62,.38));
  // The resolved bed already contains full sunlight and caustics. Only
  // a fraction reaches the sand, especially outside the shaft. Use a
  // luminance shoulder for very bright caustics so an occluding rock
  // doesn't cut a stark outline into an otherwise luminous pool.
  let sandLight=vec3f(.001,.004,.004)+vec3f(.008,.041,.044)*cavern.diffuse
                +vec3f(.052,.353,.411)*shaft.y;
  let flux=dot(refracted,vec3f(.21,.72,.07));
  let bedLight=sandLight/(1.+.18*max(0.,flux-1.));
  let nearRock=1.-smoothstep(.05,.38,thick);
  refracted*=mix(vec3f(1.),mix(bedLight,vec3f(.41),nearRock),cavern.roof);
  let incident=u_w.sunColorFloatBias.xyz*max(.0,sunDir.y);
  // Only light that has crossed the water column reaches the observer.
  // Beer loss below weights this by path length, so the teal pool fades
  // to a thin transparent meniscus precisely at the stone contact line.
  inscatter*=mix(vec3f(1.),vec3f(.39,.53,.47),cavern.roof);
  inscatter+=incident*((vec3f(.0037,.088,.121)*beamStrength+
                         vec3f(.00008,.0013,.0014))*cavern.roof+
                       vec3f(.0009,.026,.034)*cavern.glow);
`;

export function transform(source,id){
  if(id!=='water/OceanSurface.js')return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(a,b){
    if(code.split(a).length!==2)throw Error('Check cave water near '+a.slice(0,64));
    code=code.replace(a,()=>b);
  }
  // Retain byte-identical shader strings for the open ocean. Generate
  // both cave variants from the same source at boot, with no per-frame
  // material upload or extra textures, and reuse the original bindings.
  function shade(a,b){
    edit(a,'${withCave?'+JSON.stringify(b)+':'+JSON.stringify(a)+'}');
  }
  edit('const oceanShader = withCaps =>','const oceanShader = (withCaps,withCave=false) =>');
  const depth='fn sampleSceneDepthRZ(uv: vec2f, dim: vec2i) -> f32 {';
  shade(depth,lighting+'\n'+depth);
  shade('  let sunColor = u_w.sunColorFloatBias.xyz;',`
  let cavern=caveLight(i.worldPos,sunDir);
  let sunColor = u_w.sunColorFloatBias.xyz*cavern.direct;`);
  const shortWaves=`  s2 = vec4f(s2.xy * sl2, s2.zw * (sl2 * sl2));
  s3 = vec4f(s3.xy * sl3, s3.zw * (sl3 * sl3));`;
  shade(shortWaves,`
  // Basalt screens the short wind chop, while the longer swell, current
  // and impacts still move the interface. Scale both LEAN moments so the
  // unresolved variance falls with the square of the shelter factor.
  let windScreen=cavern.roof*smoothstep(.45,8.6,cavern.p.z);
  let windGain=1.-.21*windScreen;
  let slopes=vec2f(sl2,sl3)*windGain;
  s2=vec4f(s2.xy*slopes.x,s2.zw*(slopes.x*slopes.x));
  s3=vec4f(s3.xy*slopes.y,s3.zw*(slopes.y*slopes.y));`);
  // Broad radial ripples break up the reflection underneath the falls.
  // The incoming curtain is wider than it is deep. Stretch the pressure
  // front along the lip, in world coordinates, and soften it with distance.
  const normal='  let Nrm = normalize(vec3f(-slope.x, 1.0, -slope.y));';
  shade(normal,`
  let springDelta=i.worldPos.xz-vec2f(${west-26.46},${north+4.12});
  let springR=length(springDelta*vec2f(1.,.71));
  if(springR<9.) {
    let ring=6.97*springR-8.29*tTime;
    let travel=sin(ring+.73*sin(3.57*springDelta.y+2.05*tTime));
    let width=(1.-smoothstep(.63,9.,springR))*(.54+.46*sin(3.46*springR-5.86*tTime));
    slope+=cavern.approach*.079*travel*width*springDelta/max(.17,springR);
  }
${normal}`);
  const unresolved='unresolved * damp.z * damp.z * sl3 * sl3';
  shade(unresolved,'unresolved * damp.z * damp.z * slopes.y * slopes.y');
  shade('let cone = sqrt(alpha2 + windVariance);',
        'let cone = sqrt(alpha2 + windVariance * windGain * windGain);');
  // The mirror is already prefiltered. Keep narrow reflected gaps between
  // leaves under the sheltered surface without adding another fetch.
  shade('cone*(73.-44.*nearHit)','cone*(73.-44.*nearHit)*(1.-.52*windScreen)');
  const froth='  var foam = clamp((u_w.foamParams.x - jac) * u_w.foamParams.y, 0.0, 1.0);';
  shade(froth,froth+`
  if(springR<4.6) {
    let agitation=textureSampleGrad(foamTex,linRepSmp,i.vXZ*.238+vec2f(.057,-.072)*tTime,
                                   dxXZ*.238,dyXZ*.238);
    let pressure=springR+.54*(agitation.r-.5)+.16*sin(springR*5.7-6.28*tTime);
    let churn=1.-smoothstep(.15,3.49,pressure);
    foam=max(foam,cavern.approach*churn*(.61+.23*agitation.g));
  }`);
  for(const name of ['ambient','ambientU']){
    const sky='let '+name+' = skyLod(vec3f(0.0, 1.0, 0.0), skyMaxLod)';
    shade(sky,sky+'*cavern.diffuse');
  }
  // The illuminated atmosphere in front of the opening belongs to the
  // coast. The roof shadows the surface and the enclosed part of the
  // sight line only. Share the mouth clipping plane with the rock shader.
  const fog='  let fog = marineMist(dist, u_w.opticsParams.w);\n  var haze = marineLight(-V, sunDir, sunColor, ambient);';
  shade(fog,`
  let shoreEye=u_w.camPosTime.x-(${west}.);
  if(cavern.roof>0.) {
    let eyeLocal=vec3f(camPos.z-${north}.,camPos.y,-shoreEye);
    col+=cavern.roof*shaftLight(cavern.p,eyeLocal,caveDir(sunDir),u_w.sunColorFloatBias.xyz);
  }
  let openPath=smoothstep(-1.,18.,shoreEye)*cavern.roof;
  let farMouth=dist*clamp((shoreEye+2.)/max(.01,shoreEye+cavern.p.z),0.,1.);
  let fog=marineMist(mix(dist,farMouth,openPath),u_w.opticsParams.w);
  var haze=marineLight(-V,sunDir,sunColor,ambient);
  if(openPath>0.){
    let skyAir=skyLod(vec3f(0.,1.,0.),skyMaxLod);
    let inlet=marineLight(-V,sunDir,u_w.sunColorFloatBias.xyz,skyAir);
    haze=mix(haze,inlet*(1.-.13*smoothstep(.08,.42,sunDir.y)),openPath);
  }`);
  const below='skyLod(Tdir, clamp(log2(max(alpha * 900., 1.)), 0., skyMaxLod))';
  shade(below,'caveReturn(cavern,Tdir,alpha,'+below+')');
  // At grazing angles the unrefracted ray can hit a submerged wall
  // twelve metres beyond the visible bed. Carry Snell projection all
  // the way to the mouth. Keep the original foreground and UV guards.
  const incidence='let incidence = max(.77*nearWave, smoothstep(.185,.715,viewSlope));';
  shade(incidence,`let shoal=cavern.approach*smoothstep(-27.,-17.,cavern.p.z)*(1.-smoothstep(14.,23.,abs(cavern.p.x)))
                *(1.-smoothstep(32.,40.,cavern.p.z))*smoothstep(.54,2.24,thick);
      let incidence = max(shoal,max(.77*nearWave, smoothstep(.185,.715,viewSlope)));`);
  const radius='let radius = .002 + .010 * smoothstep(.055,.24,viewSlope) + .101 * incidence * incidence;';
  shade(radius,radius.slice(0,-1)+' + .22*shoal;');
  // Near a viewport edge, limit each projected component continuously.
  // An exhausted horizontal margin must not cancel vertical refraction.
  // Keep the depth estimate at the corresponding fraction along the ray.
  const project='let limit = radius * inverseSqrt(radius * radius + dot(shift, shift));';
  shade(project,`let room=max(vec2f(.0001),select(uv,1.-uv,shift>vec2f(0.)));
      let ratioToEdge=shift/(.84*room);
      let guard=smoothstep(0.,.22,shoal);
      let available=inverseSqrt(vec2f(1.+dot(shift,shift)/(radius*radius))+guard*ratioToEdge*ratioToEdge);
      let limit=dot(shift*shift+vec2f(1.e-10),available)/(dot(shift,shift)+2.e-10);`);
  shade('ruv += shift * limit;','ruv += shift * available;');
  // A guarded ray stays strictly inside the image. Fading it again at
  // the last texel would substitute the much longer, unrefracted path
  // and leave a bright vertical band at the sides of a wide-angle shot.
  shade('smoothstep(.486,.5,edge)','smoothstep(.486,.5,edge)*(1.-smoothstep(.75,1.,guard))');
  const solid='let nearSolid = max(max(raised,receiver),crossWave);';
  shade(solid,'let nearSolid = max(max(raised,receiver),max(shoal,crossWave));');
  const scatter='  var inscatter = (filtered * scatterLight * shallows + .014 * ambient) * loss;';
  shade(scatter,scatter+transmission);
  shade('incoming += skyLod(R,lod)*(1.-planar.a);',
        'incoming += caveReturn(cavern,R,cone,skyLod(R,lod))*(1.-planar.a);');
  // bubblemesh emits the cap shading as a JS string inside the template.
  // Switch only the sky lookup, leaving the shell intersection untouched.
  const capSky='skyLod(vec3f(reflection.x,max(.012,reflection.y),reflection.z),2.2)';
  edit(capSky,`"+(withCave?"caveReturn(cavern,reflection,.065,${capSky})":"${capSky}")+"`);
  const regular='export const CAP_OCEAN_WGSL=oceanShader(true);';
  edit(regular,regular+`
export const CAVE_OCEAN_WGSL=oceanShader(false,true);
export const CAVE_CAP_OCEAN_WGSL=oceanShader(true,true);`);
  edit('const makeSurface = (cullMode, noWakeOrDebug = 0, skipDebug = 1, caps = false)',
       'const makeSurface = (cullMode, noWakeOrDebug = 0, skipDebug = 1, caps = false, cave = false)');
  edit('module: caps ? device.createShaderModule({code:CAP_OCEAN_WGSL}) : mod,',`module: cave ? device.createShaderModule({code:caps?CAVE_CAP_OCEAN_WGSL:CAVE_OCEAN_WGSL})
                    : caps ? device.createShaderModule({code:CAP_OCEAN_WGSL}) : mod,`);
  const start="    this.capSurface = makeSurface('none', 1, 1, true);";
  edit(start,start+`
    this.inCave=false;
    this.caveApproach=false;
    this.caveSurface=makeSurface('none',1,1,false,true);
    this.caveCaps=makeSurface('none',1,1,true,true);`);
  const select='renderPass.setPipeline(capView ? this.capSurface : side < -0.5 ? p.pipeline : side > 0.5 ? p.underside : p.crossing);';
  edit(select,`if((this.inCave || this.caveApproach) && p === this.noWakePipelines)renderPass.setPipeline(capView ? this.caveCaps : this.caveSurface);
    else ${select}`);
  return code;
}
