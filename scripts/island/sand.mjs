// A packed bed of partly exposed quartz, shell and heavier basalt.
// Generate one periodic slice at startup. Keeping it in the existing
// material array avoids a seventeenth sampled texture in the terrain pass.
const bed = `
// RG outward slope in the unrotated tangent plane, B mineral value,
// A exposed height. The two largest heights mark the contact between
// fragments. No sun direction, camera position or clock enters this bake.
fn mineralBed(uv:vec2f) -> vec4f {
  let count=73.;
  let p=uv*count;
  let tile=floor(p);
  let f=fract(p);
  var top=-10.;
  var below=-10.;
  var face=vec2f(0.);
  var mineral=.5;
  for(var j=-1;j<=1;j++){
    for(var k=-1;k<=1;k++){
      let cell=vec2f(f32(k),f32(j));
      let id=mod2(tile+cell,count);
      let centre=.08+.84*hash22(id+17.);
      let form=hash22(id+81.);
      let pigment=hash22(id+133.);
      let packing=hash22(id+211.);
      let axis=normalize(hash22(id+41.)-vec2f(.513,.491));
      // Mix worn chips with fresh, elongated splinters. The largest
      // radius still fits the wrapped 3x3 neighbourhood.
      let radius=.37+.38*form.x+.21*smoothstep(.69,.98,packing.x);
      let d=(f-cell-centre)/radius;
      // Rounded sides and an inclined cleavage plane. The outer
      // silhouette and slope of both pieces share one support function.
      let bevel=d+(.07+2.38*form.y*form.y)*axis*dot(d,axis);
      let dome=1.-dot(d,bevel);
      let cut=.09+.57*packing.x;
      let flatFace=.46+.53*pigment.y-cut*dot(d,axis);
      let h=min(dome,flatFace)+.31*(packing.y-.5)+.11*(form.x-.5);
      below=max(below,min(h,top));
      if(h>top){
        top=h;
        face=select(bevel,.5*cut*axis,flatFace<dome)*(.57/radius);
        mineral=.53+.29*(pigment.x-.5)
                -.32*(1.-smoothstep(.06,.17,pigment.x))
                +.24*smoothstep(.78,.94,pigment.x);
      }
    }
  }
  let buried=1.-smoothstep(-.19,.22,top);
  let socket=(1.-smoothstep(.0,.30,top-below))*(1.-smoothstep(.45,.86,top));
  let lift=clamp(.28+.69*top-.19*socket,0.,1.);
  let value=mix(mineral,.32,buried)-.09*socket;
  return vec4f(.5+.39*face*(1.-buried),value,lift);
}
`;

// Use the same height field for the camera ray, sun ray and the shading
// sample. All offsets are in metres before the two world-to-UV transforms.
const relief = `
fn grainSurface(p:vec2f,lod:vec2f) -> vec4f {
  let axes=mat2x2f(vec2f(.6,.8),vec2f(-.8,.6));
  let fine=textureSampleLevel(sandTex,linRepSmp,p*18.1+vec2f(.29,.63),22,lod.x);
  let grit=textureSampleLevel(sandTex,linRepSmp,axes*p*8.47,22,lod.y);
  // The tips of a few larger shell fragments rise through the smaller
  // grains. Smooth maximum, with its derivative blending the slopes.
  let bedHeight=.71*fine.a+.14*grit.a;
  let tipHeight=1.34*grit.a-.54;
  let tip=clamp(.5+(tipHeight-bedHeight)/.32,0.,1.);
  let height=mix(bedHeight,tipHeight,tip)+.16*tip*(1.-tip);
  let side=transpose(axes)*(grit.rg-.5);
  let slope=mix(3.35*(fine.rg-.5)+.31*side,2.93*side,tip);
  return vec4f(slope,mix(fine.b,grit.b,tip),height);
}

// First intersection from above the tallest tips. The undisturbed
// plane crosses the mean height, so leaning over the beach exposes
// new pits instead of sliding the whole material over its foundation.
fn grainHit(p:vec2f,span:vec2f,lod:vec2f) -> vec2f {
  // At grazing angles, keep steps near a texel (~0.11 mm) to avoid
  // jumping over narrow peaks as the camera moves along the strand.
  let stride=1./clamp(length(span)*9550.,6.,24.);
  // Both alpha samples are UNORM. The bed is at most .85 and the
  // tip at most .80, so their smooth maximum cannot exceed .868907.
  // Retain the last original step above that ceiling for interpolation.
  let first=i32(.125/stride);
  var previous=1.-f32(first)*stride;
  var last=previous-grainSurface(p+(previous-.45)*span,lod).a;
  for(var k=first+1;k<=24;k++){
    let z=max(0.,1.-f32(k)*stride);
    let point=p+(z-.45)*span;
    let gap=z-grainSurface(point,lod).a;
    if(gap<=0.){
      return point+span*((previous-z)*(-gap)/max(.00001,last-gap));
    }
    last=gap;
    previous=z;
  }
  return p-.45*span;
}

// March from the visible face towards the sun. This masks direct
// illumination only, leaving diffuse sky and the wet film independent.
fn grainShade(hit:vec2f,h:f32,span:vec2f,lod:vec2f) -> f32 {
  var blocker=0.;
  // The old fourth height was .88+.12*h, always above the smooth
  // maximum. No material can block the light beyond this point.
  for(var k=1;k<=3;k++){
    let z=(1.-h)*(.22*f32(k));
    blocker=max(blocker,grainSurface(hit+z*span,lod).a-(h+z));
  }
  return smoothstep(.024,.16,blocker);
}

// At standing distance quartz falls below a pixel. Trace the larger
// fragments and their surrounding compacted beds with a single
// correction, appropriate to the filtered slope at this distance.
fn gritSurface(p:vec2f,lod:vec2f) -> vec4f {
  let a=mat2x2f(vec2f(.6,.8),vec2f(-.8,.6));
  let b=mat2x2f(vec2f(.8,-.6),vec2f(.6,.8));
  let sand=textureSampleLevel(sandTex,linRepSmp,a*p*8.47,22,lod.x);
  let chip=textureSampleLevel(sandTex,linRepSmp,b*p*2.68,22,lod.y);
  let h=.56*sand.a+.44*chip.a;
  let side=3.56*transpose(a)*(sand.rg-.5)+1.75*transpose(b)*(chip.rg-.5);
  let value=.93*(sand.b-.454)+.56*(chip.b-.454);
  return vec4f(side,value,h);
}
`;

// At ~7 texels across a fragment, these scales span 0.76 and 1.6 mm
// grains, shell grit and coarser clusters that resolve at eye level.
// Use the real x/z derivatives, including anisotropic footprints at grazing
// angles. Opposed rotations avoid aligning any of the three tile boundaries.
const sediment = `
          if(!COAST_BED && hgt>-.21 && px<.048) {
            let dryBed=smoothstep(-.21,-.02,hgt)*sandMask;
            let footprint=sqrt(max(.00000001,abs(filmDx.x*filmDy.y-filmDx.y*filmDy.x)));
            let detail=dryBed*(1.-smoothstep(.014,.048,px));
            let major=sqrt(max(dot(filmDx,filmDx),dot(filmDy,filmDy)));
            let radius=max(footprint,.54*major);
            let gritResolvePx=detail*(1.-smoothstep(.0023,.0039,radius));
            let resolve=detail*(1.-smoothstep(.00026,.00084,radius));
            // For the exposed shore the direct-light path uses this exact
            // biased point. Sample it once, before either local sun trace.
            // In full shade only the camera rays and sky occlusion matter.
            if(radius<.00094 && hgt>.05) {
              grainShadow=sampleCombinedShadow(i.wPos+Ng*.04);
            }
            // Decouple low-frequency shadow baked into the colour plate
            // from actual mineral contacts. Keep shell drifts and heavy
            // deposits on the same section of the beach at all distances.
            let matrixTone=mix(shellSand,limestone,.29)*(.99-.19*wetLine-.21*gritPocket-.12*deposit);
            albedo=mix(albedo,matrixTone,.48*gritResolvePx);
            let chips=mat2x2f(vec2f(.96,.28),vec2f(-.28,.96));
            let micro=mat2x2f(vec2f(.6,.8),vec2f(-.8,.6));
            // At unit coverage the filtered ray hit replaces every
            // component of the coarser field. Keep its start height only
            // when tracing the larger grit or blending into distant beds.
            var cluster=vec4f(.5,.5,.454,.453);
            var shard=cluster;
            if(gritResolvePx<1.) {
              cluster=textureSampleGrad(sandTex,linRepSmp,chips*p*1.13,22,
                                        chips*filmDx*1.13,chips*filmDy*1.13);
            }
            if(resolve<1.){
              shard=textureSampleGrad(sandTex,linRepSmp,turn*p*2.68,22,
                                      turn*filmDx*2.68,turn*filmDy*2.68);
            }
            let near=1.-smoothstep(.0016,.0045,footprint);
            var dust=vec4f(.5,.5,.454,.453);
            if(near>0. && resolve<1.){
              dust=textureSampleGrad(sandTex,linRepSmp,micro*p*8.47,22,
                                   micro*filmDx*8.47,micro*filmDy*8.47);
            }
            // At macro distances resolve the finer fraction inside each
            // cluster. Hand off its contrast rather than counting the same
            // cavity at four scales. The finest field costs one filtered
            // lookup only when a pixel is smaller than a coarse grain.
            let fineBed=1.-smoothstep(.00061,.00175,footprint);
            var quartz=vec4f(.5,.5,.454,.453);
            if(fineBed>0. && gritResolvePx<1.){
              quartz=textureSampleGrad(sandTex,linRepSmp,p*18.1+vec2f(.29,.63),22,
                                     filmDx*18.1,filmDy*18.1);
            }
            let quartzWeight=detail*fineBed;
            let bank=.45+.24*gritPocket+.15*deposit;
            let small=1.-smoothstep(.004,.013,footprint);
            let weights=vec3f(bank,.82*small,.92*near)*detail
                       *mix(vec3f(1.),vec3f(.19,.23,.56),fineBed);
            // Centre both quantities on the mean of the 512² bake. A
            // footprint crossing many grains keeps the base exposure.
            var value=dot(weights,vec3f(cluster.b,shard.b,dust.b)-.454)+quartzWeight*(quartz.b-.454);
            var lift=dot(weights,vec3f(cluster.a,shard.a,dust.a)-.453)+quartzWeight*(quartz.a-.453);
            var tilt=transpose(chips)*(cluster.rg-.5)*weights.x
                    +transpose(turn)*(shard.rg-.5)*weights.y
                    +transpose(micro)*(dust.rg-.5)*weights.z
                    +(quartz.rg-.5)*(1.23*quartzWeight);
            // Bound the oblique ray and let the filtered fields take over
            // before the bed projects to less than a pixel. Compute mip
            // widths on the original surface, never across occlusion edges.
            if(gritResolvePx>0. && resolve<1.){
              let eye=normalize(camPos-i.wPos);
              let texels=f32(textureDimensions(sandTex,0).x);
              let lod=log2(max(vec2f(1.),vec2f(8.47,2.68)*(.60*radius*texels)));
              let depth=.00174*(1.-.24*wash);
              let eyeSpan=eye.xz*(depth/max(.30,dot(Ng,eye)));
              let rise=.56*dust.a+.44*shard.a-.453;
              let hit=p+rise*eyeSpan;
              let face=gritSurface(hit,lod);
              let ray=sunDir.xz*(depth/max(.21,dot(Ng,sunDir)));
              if(grainShadow!=0.){
                let wall=gritSurface(hit+.34*ray,lod).a;
                grainSun=1.-.74*gritResolvePx*smoothstep(.20,.47,wall-face.a);
              }
              grainSky=1.-.41*gritResolvePx*(1.-smoothstep(.12,.48,face.a));
              value=mix(value,face.b,gritResolvePx);
              lift=mix(lift,face.a-.453,gritResolvePx);
              tilt=mix(tilt,face.rg*.78,gritResolvePx);
            }
            if(resolve>0.){
              let eye=normalize(camPos-i.wPos);
              let texels=f32(textureDimensions(sandTex,0).x);
              let lod=log2(max(vec2f(1.),vec2f(18.1,8.47)*(.91*radius*texels)));
              let depth=.00063*(1.-.17*wash);
              let eyeSpan=eye.xz*(depth/max(.22,dot(Ng,eye)));
              let hit=grainHit(p,eyeSpan,lod);
              let face=grainSurface(hit,lod);
              let ray=sunDir.xz*(depth/max(.19,dot(Ng,sunDir)));
              if(grainShadow!=0.){
                let blocked=grainShade(hit,face.a,ray,lod);
                grainSun=mix(grainSun,1.-.79*blocked,resolve);
              }
              grainSky=mix(grainSky,1.-.46*(1.-smoothstep(.06,.46,face.a)),resolve);
              value=mix(value,face.b-.454,resolve);
              lift=mix(lift,face.a-.445,resolve);
              tilt=mix(tilt,face.rg*.68,resolve);
            }
            // Retain the broad colour and bedding of the old plate, but
            // use the new relief for cavities, moving highlights and
            // differential drainage instead of painting them into albedo.
            let recess=clamp((.42-.08*fineBed)*lift,-.32,.16);
            let tone=clamp(1.+(1.33+.15*fineBed)*value+recess,.34,1.47);
            let vitreous=smoothstep(.08,.34,value+.32*lift);
            let mineralTint=vec3f(1.)+vec3f(-.092,.025,.31)*value;
            albedo=min(vec3f(.98),albedo*tone*mineralTint);
            let facing=tilt*(1.52-.35*wash);
            N=normalize(N+vec3f(facing.x,0.,facing.y));
            rough=clamp(rough-(.23+.22*fineBed)*vitreous+.07*max(-lift,0.),.285,1.);
            // Clear inclusions soften the falloff on the side facing
            // away from the light. The small, polished cleavage face
            // reflects the actual sun and sky through the terrain BRDF.
            let clearTip=smoothstep(.11,.30,value+.21*lift)*gritResolvePx;
            let transmitted=clearTip*(1.-smoothstep(.10,.91,dot(N,sunDir)));
            albedo=mix(albedo,vec3f(.85,.82,.73),.36*transmitted);
            rough=mix(rough,.213+.073*wash+.088*(1.-fineBed),clearTip);
            grainPeak=gritResolvePx*smoothstep(.014,.25,lift);
            settling-=.32*lift;
          }`;

export function transform(source,id){
  if(id!=='water/bakeTextures.js' && id!=='scene/terrain.js')return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(a,b){
    if(code.split(a).length!==2)throw Error('Check browser sand in '+id+' near '+a);
    code=code.replace(a,()=>b);
  }
  if(id==='water/bakeTextures.js'){
    edit("label === 'uw-sand-tex' ? 22 : 1","label === 'uw-sand-tex' ? 23 : 1");
    edit("mipLevelCount, 22, 'rgba8unorm'","mipLevelCount, 23, 'rgba8unorm'");
    edit("viewDimension: '2d'", "viewDimension: binding===1?'2d-array':'2d'");
    edit("dimension: '2d', baseMipLevel: 0, mipLevelCount: 1, arrayLayerCount: 1",
      "dimension: binding===1?'2d-array':'2d', baseMipLevel: 0, mipLevelCount: 1, arrayLayerCount: binding===1?23:1");
    edit('var sandTex: texture_storage_2d<','var sandTex: texture_storage_2d_array<');
    edit('fn sandBed(',bed+'\nfn sandBed(');
    edit('textureStore(sandTex, vec2i(gid.xy), vec4f(',
      'textureStore(sandTex, vec2i(gid.xy), 22, mineralBed(uv));\n  textureStore(sandTex, vec2i(gid.xy), 0, vec4f(');
  }else{
    const settle='let crystal = mix(bedNormal,wetNormal,wetLine);';
    edit(settle,`// Retire the broad painted flecks as the physical grit resolves.
          let lithic=1.-smoothstep(.00045,.0031,px);
          coarse=mix(coarse,vec4f(.783,.688,.570,.852),.52*lithic);
          granular=mix(granular,vec4f(.50,.50,.949,.50),.46*lithic);
          `+settle);
    edit('@fragment\nfn fs_terrain',relief+'\n@fragment\nfn fs_terrain');
    edit('var mineralRough = .76;', 'var mineralRough = .76;\n  var grainSun=1.;\n  var grainSky=1.;\n  var grainPeak=0.;\n  var grainShadow=-1.;');
    edit('let shadow = sampleCombinedShadow(shadowAt);',
      'var shadow=grainShadow;\n    if (shadow<0.) { shadow=sampleCombinedShadow(shadowAt); }');
    // Preserve protruding quartz in the wet fringe. Once a sheet covers
    // the bed its own interface replaces the grain glints.
    edit('let dampRoughness = mix(rough, 0.39 - 0.14 * basin, wet);',
      'let dampRoughness = mix(rough, 0.39 - 0.14 * basin, wet*(1.-.75*grainPeak));');
    edit('mix(N, Ng, glaze * flat_ * 0.83)', 'mix(N, Ng, glaze * flat_ * (.83-.54*grainPeak*(1.-covered)))');
    edit('directSun *= shadow;', 'directSun *= shadow*grainSun;');
    edit('skyVisibility = i.vCol.r * coveLight', 'skyVisibility = i.vCol.r * grainSky * coveLight');
    const anchor='N = normalize(N - vec3f(g.x, 0.0, g.y) * sandMask * (1.0 - 0.53 * wash));';
    edit(anchor,anchor+sediment);
  }
  return code;
}
