// All anatomy lives in the skinned fish's undeformed body coordinates.
// Reuse the existing shadow maps at the point where a refracted sun ray
// enters the water. The water-column pass covers the path to the camera.
export function transform(source,id) {
  if(id!=='scene/shoal.js'&&id!=='main.js')return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(before,after){
    if(code.split(before).length!==2)throw Error('Check fish light near '+before);
    code=code.replace(before,()=>after);
  }
  if(id==='main.js'){
    edit('createShoal(device, sharedBuf, quality.msaa, caustics, samplers)',
      'createShoal(device, sharedBuf, quality.msaa, caustics, samplers, shadows)');
    return code;
  }
  edit('WATER_UNIFORMS_WGSL, CAUSTICS_SAMPLE_WGSL }','WATER_UNIFORMS_WGSL, CAUSTICS_SAMPLE_WGSL, SHADOW_SAMPLING_WGSL }');
  edit('${CAUSTICS_SAMPLE_WGSL}',`\${CAUSTICS_SAMPLE_WGSL}
@group(0) @binding(4) var cmpSmp: sampler_comparison;
@group(0) @binding(5) var sunShadowTex: texture_depth_2d;
@group(0) @binding(6) var floatShadowTex: texture_depth_2d;
\${SHADOW_SAMPLING_WGSL}`);
  edit('createShoal(device, sharedBuf, msaa, caustics, samplers)',
    'createShoal(device, sharedBuf, msaa, caustics, samplers, shadows)');
  const last="    { binding: 3, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float' } },";
  edit(last,last+`
    { binding: 4, visibility: GPUShaderStage.FRAGMENT, sampler: { type: 'comparison' } },
    { binding: 5, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },
    { binding: 6, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'depth' } },`);
  const deep='    { binding: 3, resource: caustics.deepView },';
  edit(deep,deep+`
    { binding: 4, resource: samplers.cmp },
    { binding: 5, resource: shadows.sunDepthView },
    { binding: 6, resource: shadows.floatDepthView },`);
  const start=code.indexOf('@fragment\nfn fs_fish(');
  const end=code.indexOf('\n}',start);
  if(start<0||end<0||!code.includes('let livery=species+variation;'))
    throw Error('Check fish material after reef-fish');
  return code.slice(0,start)+scales+code.slice(end+2);
}

const scales=/* wgsl */`
fn fishLine(d:f32,r:f32,aa:f32)->f32 {
  return (1.-smoothstep(max(0.,r-aa),r+aa,abs(d)))*min(1.,r/aa);
}
fn falseEye(c:vec3f,uv:vec2f,aa:f32)->vec3f {
  // The dark ocellus spans the body and dorsal membrane without a seam.
  let q=(uv-vec2f(-.19,.063))*vec2f(1.,1.71);
  let r=length(q);
  let ring=mix(c,vec3f(.79,.75,.61),fishLine(r,.069,aa));
  return mix(ring,vec3f(.005,.009,.012),fishLine(r,.054,aa));
}
@fragment
fn fs_fish(i: FishVertex) -> @location(0) vec4f {
  let uv=i.markings.xy;
  let fin=i.markings.z;
  let species=u32(i.markings.w);
  let variation=fract(i.markings.w);
  let ux=dpdx(uv);
  let uy=dpdy(uv);
  let dx=dpdx(i.world);
  let dy=dpdy(i.world);
  let span=abs(ux)+abs(uy);
  let pixel=max(span.x,span.y);
  let aa=max(.0009,.58*pixel);
  let fine=1.-smoothstep(.005,.017,pixel);
  let view=normalize(u_w.camPosTime.xyz-i.world);
  let n=normalize(i.normal);
  let sun=-refract(-u_w.sunDirBias.xyz,vec3f(0.,1.,0.),.752);
  let depth=max(.0,-i.world.y);
  let path=depth/max(sun.y,.2);
  let trans=exp(-u_w.absorptionSkyLod.xyz*path);
  let entry=i.world.xz+path*sun.xz;
  let caustic=clamp(waveCaustic(entry,depth,.15+smoothstep(.014,.079,pixel)),.26,3.24);
  let sunlit=sampleCombinedShadow(vec3f(entry.x,0.,entry.y));
  let focused=clamp(caustic*(.67+.33*caustic),.21,4.3);
  let focus=mix(1.,focused,clamp(.94*u_w.foamTintCaustic.w,0.,.97));
  let direct=u_w.sunColorFloatBias.xyz*trans*(focus*sunlit);
  let halfRay=normalize(view+sun);
  let incidence=dot(n,sun);
  let rim=1.-clamp(abs(dot(n,view)),0.,1.);
  let baseLight=mix(vec3f(.21,.27,.23),vec3f(.92,1.24,1.48),.5+.5*n.y);
  let ambient=baseLight*mix(vec3f(1.),trans,.43)*(.73+.27*sunlit);

  if(fin < -.5) {
    // Convex cornea. Pigment radiates from the iris, but both the sun
    // and the surface reflection move with the actual optical normal.
    let pos=uv-vec2f(.339,.028);
    let r=length(pos);
    let spoke=atan2(pos.y,pos.x+.000001);
    let ridges=(.14*cos(31.*spoke)+.09*sin(47.*spoke))*fine;
    let silver=vec3f(.18,.304,.37);
    let copper=vec3f(.62,.315,.072);
    let iris=mix(silver,copper,select(.39+.52*variation,.08,species==2u));
    let edge=fishLine(r,.027,aa);
    let pupil=fishLine(length(pos-vec2f(.002,0.)),.018,aa);
    let tint=mix(vec3f(.012,.018,.019),iris*(.64+ridges-7.*pos.y),edge);
    let lens=mix(tint,vec3f(.001,.002,.005),pupil);
    let spot=pow(max(0.,dot(n,halfRay)),mix(36.,116.,fine));
    let sky=smoothstep(.47,.86,reflect(-view,n).y);
    let sheen=(ambient+.11*direct)*(sky*.16+.047*rim*rim);
    return vec4f(lens*(ambient+direct*(.13+.64*max(0.,incidence)))+sheen+direct*(1.7*spot),1.);
  }

  let yellow=vec3f(.91,.56,.032)*(.78+.26*variation);
  let blue=vec3f(.025,.123,.463)*(.74+.48*variation);
  let pale=vec3f(.64,.724,.68);
  let tail=1.-smoothstep(-.351,-.276,uv.x);
  let juvenile=1.-smoothstep(.23,.52,variation);
  if(fin>.1) {
    // Thin membranes are lit from either side. Fan the leading bones
    // from each fin root. Fade the striations below the pixel footprint.
    let fan=fin>.9;
    let arm=fin<.48;
    let angle=atan2(abs(uv.y),max(.004,-uv.x-.295));
    let sweep=select(uv.x+.68*abs(uv.y),uv.y-.18*uv.x,arm);
    let phase=select(sweep*258.,angle*88.,fan);
    let ray=(.5+.5*cos(phase))*fine;
    let hard=ray*ray*ray;
    let base=select(abs(uv.y)*6.,length(uv-vec2f(.21,0.))*5.6,arm);
    let extent=select(base,-6.*(uv.x+.34),fan);
    let border=smoothstep(.68,1.02,extent);
    var web=mix(vec3f(.087,.189,.193),vec3f(.37,.38,.178),fin*variation);
    if(species==1u){web=mix(vec3f(.31,.33,.135),yellow,select(.34,.96,fan));}
    if(species==2u){web=mix(blue,vec3f(.022,.31,.68),border);
                     web=mix(web,yellow,tail*(.06+.94*juvenile));}
    if(species==3u){web=falseEye(mix(pale*.54,vec3f(.033,.052,.062),.76*border),uv,aa);}
    let film=web*(.74+.31*hard-.17*border);
    let through=max(0.,dot(-view,sun));
    let back=max(-incidence,0.);
    let glowing=(.135+.47*back)*(.71+1.08*through)*(.57+.74*border);
    let scatter=mix(web,vec3f(.16,.31,.31),.28);
    let lit=film*(ambient+direct*(.113+.48*max(0.,incidence)))+scatter*direct*glowing;
    return vec4f(lit+ambient*vec3f(.031,.055,.052)*hard,1.);
  }

  let line=uv.y-.022+.21*uv.x*uv.x;
  let flank=smoothstep(-.34,-.18,uv.x)*(1.-smoothstep(.173,.235,uv.x));
  let shoulder=smoothstep(-.072,.078,line);
  let cheek=smoothstep(.155,.26,uv.x);
  let stripe=fishLine(line,.013,aa)*(1.-smoothstep(.245,.37,uv.x));
  let shade=.78+.38*variation;
  var skin=mix(pale,vec3f(.028,.119,.113)*shade,shoulder);
  if(species==0u){
    // Silver jack. Lateral scutes and the dark opercular spot stay
    // attached to the gill as the body banks through the shoal.
    let macula=length(uv-vec2f(.198,.041));
    skin=mix(skin,vec3f(.25,.43,.39),.5*stripe);
    skin*=1.-.91*fishLine(macula,.017,aa);
  }else if(species==1u){
    let dorsal=mix(vec3f(.084,.188,.238),vec3f(.083,.252,.246),variation);
    skin=mix(pale,dorsal,shoulder);
    let dots=fract(vec2f(uv.x*18.+10.*uv.y,22.*line))-.5;
    let spot=fishLine(length(dots),.135,aa*21.)*smoothstep(.013,.044,line)*flank;
    let streak=fishLine(line,.017+.012*tail,aa)*(1.-smoothstep(.29,.363,uv.x));
    skin=mix(skin,yellow,max(max(streak,tail),spot*.67));
  }else if(species==2u){
    let ribs=sin(392.*(line+.18*uv.x*uv.x))*(1.-smoothstep(.003,.009,pixel));
    skin=mix(vec3f(.048,.228,.469),blue*.73,shoulder)*(.94+.125*flank*ribs);
    skin=mix(skin,yellow,tail*juvenile);
    let spine=length((uv-vec2f(-.266,.004))*vec2f(.64,2.25));
    skin=mix(skin,yellow,fishLine(spine,.013,aa));
  }else{
    let lines=.5+.5*cos(176.*(uv.x+.91*abs(line)));
    let mask=fishLine(uv.x-.341+.33*(uv.y-.028),.036,aa);
    skin=mix(pale,vec3f(.423,.465,.425),shoulder);
    skin*=1.-.48*lines*lines*flank*(1.-smoothstep(.009,.019,pixel));
    skin=falseEye(mix(skin,vec3f(.008,.014,.019),mask),uv,aa);
  }
  // A narrow reflective lip borders the gill slit. Countershade the
  // jaw, keeping the mouth and eye socket readable at close distance.
  let plate=uv.x-.217-4.34*(uv.y+.004)*(uv.y+.004);
  let jaw=1.-smoothstep(.062,.116,abs(uv.y));
  let mouth=fishLine(uv.y+.018-.143*(uv.x-.406),.0034,aa)*smoothstep(.385,.415,uv.x);
  let height=select(select(.98,.78,species==1u)+.21*variation,
                    select(1.69,1.94,species==3u)+.13*variation,species>=2u);
  let socket=fishLine(length((uv-vec2f(.339,.028))*vec2f(1.,height)),.036,aa);
  skin*=1.-.38*jaw*fishLine(plate,.0036,aa)-.79*mouth-.48*socket;
  skin+=vec3f(.029,.039,.046)*fishLine(plate-.009,.004,aa)*jaw;

  // Stagger overlapping scales, letting the posterior border of one
  // row cover the next. Recover the tangent axes from this triangle's
  // UV and position derivatives so each facet rotates with the spine.
  var facets=n;
  let resolved=fine*flank;
  if(resolved>.001){
    let cell=vec2f(53.*(uv.x+.49*uv.y*uv.y),71.*line);
    let row=floor(cell.y);
    let y=fract(cell.y)-.5;
    let x=fract(cell.x+.5*row+.91*y*y)-.5;
    let lip=fishLine(abs(x)-.5,.066,aa*55.);
    let orientation=sign(ux.x*uy.y-ux.y*uy.x);
    let t=dx*uy.y-dy*ux.y;
    let b=dy*ux.x-dx*uy.x;
    let U=t*inverseSqrt(max(1.e-23,dot(t,t)));
    let B=b*inverseSqrt(max(1.e-23,dot(b,b)));
    facets=normalize(n+orientation*resolved*(U*(.21*x-.064*lip)+B*(.187*y)));
    skin*=1.+(.169*x-.22*lip+.052*cos(3.1*row))*resolved;
  }
  let glint=pow(max(dot(halfRay,facets),0.),mix(46.,102.,fine));
  let reflected=reflect(-view,facets);
  // Scales mirror the rim of Snell's window through a broad, tilted
  // lobe. Overlapping lamellae give a second muted seabed reflection.
  let flash=exp(-11.*(reflected.y-.51)*(reflected.y-.51));
  let bed=exp(-19.*(reflected.y+.36)*(reflected.y+.36));
  let nacre=select(.96,.54,species>=2u)*(.56+.44*flank);
  let silvering=smoothstep(.014,.13,max(skin.g,skin.b));
  let gleam=(.022+.37*flash+.088*bed)*nacre*(1.-.77*socket)*silvering;
  let foil=mix(vec3f(.40,.73,.79),vec3f(.91,.84,.58),variation);
  let pearl=select(foil,vec3f(.14,.55,.94),species==2u);
  let broad=max(0.,dot(facets,sun)+.19);
  let diffuse=skin*(ambient+direct*(.11+.71*broad));
  let scatter=skin*direct*(.102*max(0.,-incidence))*(.39+.61*cheek);
  let radiance=diffuse+scatter+pearl*gleam*(ambient+.87*direct)+direct*(.55*glint+.035*rim*rim)*(.14+.86*silvering);
  return vec4f(max(vec3f(0.),radiance),1.);
}`;
