import {swash} from './swash.mjs';

// Film enclosed by the nearest two bubble walls. Varying pressure and
// radius give both round and squeezed cells. The distance to the second
// wall keeps the three-way Plateau borders continuous across the tile.
// R = optical opening, G = liquid rim, BA = signed radial cap normal.
// All neighbourhood searches run once, during the existing material bake.
const pack=`
fn bubblePack(uv:vec2f)->vec4f{
  let n=31.;
  let pt=uv*n+.58*swell(uv,9.)+.21*swell(uv,17.);
  let tile=floor(pt);
  let f=fract(pt);
  var first=8.;
  var second=8.;
  var cap=vec2f(0.);
  var shape=vec2f(0.);
  for(var j=-1;j<=1;j++){
    for(var k=-1;k<=1;k++){
      let g=vec2f(f32(k),f32(j));
      let id=mod2(tile+g,n);
      let pressure=hash22(id+113.);
      let step=f-g-(.053+.894*hash22(id+217.));
      let scaled=step/(.52+.79*pressure.x);
      let d=dot(scaled,scaled);
      second=min(second,max(d,first));
      if(d<first){first=d;cap=scaled;shape=pressure;}
    }
  }
  let radius=sqrt(first);
  let gap=sqrt(second)-radius;
  let wall=min(.55*gap,.475+.18*shape.y-radius);
  let opening=smoothstep(.018,.136,wall);
  let rim=1.-smoothstep(.011,.097,abs(wall-.043));
  return vec4f(opening*(.44+.56*shape.y),rim,
               .5+.84*cap*smoothstep(.0,.084,wall));
}
`;

// Use the same filtered relief plate for whitecaps, surf, wash and spent
// bubbles. R is the measured film, G the local mean, BA its signed relief.
// Keep all samples inside their original visibility and footprint gates.
export function transform(source,id){
  source=swash(source,id);
  if(!['water/OceanSurface.js','scene/terrain.js','water/bakeTextures.js','main.js'].includes(id))return source;
  let code=source.replaceAll('\r\n','\n');
  function edit(old,updated){
    if(code.split(old).length!==2)throw Error('Check island foam '+id+' near '+old.slice(0,58));
    code=code.replace(old,()=>updated);
  }
  function span(start,end,updated){
    const a=code.indexOf(start),b=code.indexOf(end,a);
    if(a<0||b<=a)throw Error('Missing island foam block '+start);
    edit(code.slice(a,b),updated);
  }
  if(id==='water/bakeTextures.js'){
    edit("label === 'uw-sand-tex' ? 23 : 1","label === 'uw-sand-tex' ? 24 : 1");
    edit('arrayLayerCount: binding===1?23:1','arrayLayerCount: binding===1?24:1');
    edit('preparePow2(sand, size, size, mipLevelCount, 23,','preparePow2(sand, size, size, mipLevelCount, 24,');
    edit('@compute @workgroup_size(8, 8, 1)',pack+'\n@compute @workgroup_size(8, 8, 1)');
    edit('textureStore(sandTex, vec2i(gid.xy), 22, mineralBed(uv));',`textureStore(sandTex, vec2i(gid.xy), 22, mineralBed(uv));
  textureStore(sandTex, vec2i(gid.xy), 23, bubblePack(uv));`);
    edit("sand: sand.createView({dimension:'2d-array'}),",`sand: sand.createView({dimension:'2d-array'}),
    bubbles:sand.createView({dimension:'2d',baseArrayLayer:23,arrayLayerCount:1}),`);
    return code;
  }
  if(id==='main.js'){
    edit('shore.foamPhoto=photoFoam;', 'shore.foamPhoto=photoFoam; shore.foamBubbles=tex.bubbles;');
    return code;
  }
  if(id==='scene/terrain.js'){
    // Only the fringe stranded on exposed sand. Do not paint another
    // opaque white film under the openings in the moving water surface.
    edit('      let lace = smoothstep(0.68 - 0.5 * sw.y, 0.95 - 0.47 * sw.y, fringe.r);',`
      let strandFilm=fringe.r+.78*(fringe.r-fringe.g);
      let lace=smoothstep(.65-.37*sw.y,.89-.34*sw.y,strandFilm+.27*settling);`);
    edit('      albedo = mix(albedo, foamBed, min(sw.y * 1.6, 1.0) * lace * 0.91);',`
      let stranded=min(1.,1.4*sw.y)*lace*(.83-.54*smoothstep(.001,.027,sw.x));
      // Stranded film sits still in tiny hollows while the wash slides
      // away. Shade the raised rims from the same signed wall gradients.
      let rimFacing=clamp(.55+2.5*dot(fringe.ba-.5,sunDir.xz),0.,1.);
      albedo=mix(albedo,foamBed*(.66+.51*rimFacing),stranded);`);
    return code;
  }

  // Last available fragment texture on a baseline WebGPU device. The
  // underlying array already has the complete trilinear mip chain.
  edit('@group(0) @binding(16) var foamPhoto: texture_2d<f32>;',`@group(0) @binding(16) var foamPhoto: texture_2d<f32>;
@group(0) @binding(17) var foamBubbles: texture_2d<f32>;`);
  edit("{ binding: 16, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },",`{ binding: 16, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 17, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },`);
  edit('{ binding: 16, resource: shore.foamPhoto },',`{ binding: 16, resource: shore.foamPhoto },
        { binding: 17, resource: shore.foamBubbles },`);
  // Keep the reflection visible in clear holes in an aerated wave.
  // Opaque bubbles still mask it in the final optical composite.
  edit('let specKeep = 1.0 - 0.76 * smoothstep(0.18, 0.94, air);',
       'let specKeep = 1. - .46*smoothstep(.18,.94,air);');
  edit('    pat = foamSampleA.r * 0.65 + foamSampleB * 0.35;',`
    let capillaryFilm=foamSampleA.r+.54*(foamSampleA.r-foamSampleA.g);
    pat=clamp(.77*capillaryFilm+.23*foamSampleB,0.,1.);`);
  // The centreline backtrace used to fold over itself as the track aged.
  // Widen the stream as the jet spreads. Its minimum lateral derivative
  // is 1 - travel / radius and stays positive down the complete wake.
  span('    let spread = i.wake.x*inverseSqrt(', '    let film = textureSampleGrad(foamPhoto,linRepSmp,shear',`
    let s=max(i.wake.y,0.);
    let speed=1./(1.+.114*s);
    let travel=.163*s*speed;
    let radius=.32+1.31*travel;
    let spread=i.wake.x*inverseSqrt(radius*radius+i.wake.x*i.wake.x);
    let outflow=side*spread;
    let trace=mix(i.vXZ,i.worldPos.xz,.23)-outflow*travel+tangent*(.057*s*speed);
    let sw=textureSampleGrad(foamTex,linRepSmp,trace*.154,dxXZ*.154,dyXZ*.154);
    let shear=trace+(sw.ba-.5)*.052+side*(.042*(sw.r-.5))-outflow*(.068*sw.g);
`);
  edit('    let weight = .61*jetFilm.r+.39*jetFilm.g+.81*(jetSwirl.r-.5);',`
    // Retain the boundaries of air channels in the jet's radial outflow.
    let weight=jetFilm.r+.42*(jetFilm.r-jetFilm.g)+.64*(jetSwirl.r-.5);`);
  // The large film spans the flow, while the advancing breaker stretches
  // it along the direction of transport. Keep the anisotropic basis fixed
  // to the swell. Multiplying a spatially varying current by absolute world
  // coordinates makes distant foam swim. Only the short backtrace varies.
  span('    let shear = .24 + .42 * turnRate;', '    // Coarse billows survive',`
    let axis=u_w.shoreParams.zw;
    let stretch=mat2x2f(vec2f(1.22,0.)-.55*axis.x*axis,
                        vec2f(0.,1.22)-.55*axis.y*axis);
    let shear=.24+.42*max(turnRate,.79*shallow);
    let trace=mix(i.vXZ,i.worldPos.xz,shear)-runTravel
             +.024*localSlope-.16*shore.dir*max(0.,i.worldPos.y);
    let traceDx=mix(dxXZ,dxW,shear);
    let traceDy=mix(dyXZ,dyW,shear);
    let flowUV=stretch*trace;
    let flowStep=stretch*drift;
    let flowDx=stretch*traceDx;
    let flowDy=stretch*traceDy;
    let b0=textureSampleGrad(foamPhoto,linRepSmp,(flowUV-flowStep*(f0-.5))*.238+uv0,
                              flowDx*.238,flowDy*.238);
    let b1=textureSampleGrad(foamPhoto,linRepSmp,turn*(flowUV-flowStep*(f1-.5))*.279+uv1,
                              turn*flowDx*.279,turn*flowDy*.279);
`);
  // The moving sheets crossfade at staggered times. The difference between
  // the film and its low-pass channel restores the narrow joining strands
  // without a second octave or a procedural grid of identical bubbles.
  edit('    let sPattern = film * .64 + sh_ * .36 + (billows.r - .5) * .64;',`
    let membranes=clamp(film+.76*(film-sh_),0.,1.);
    let sPattern=.84*membranes+.16*sh_+.44*(billows.r-.5)+.15*(billows.g-.5);`);
  span('    let filled = smoothstep(.73, 1.0, spill);','    // Gather bubbles into a denser line',`
    // A fresh plunging lip traps much more air than its steep draining
    // face. Use the coarse parcel field to break the front into separate
    // tongues. Keep the contact and swash terms independent of the tilt.
    let waveBand=smoothstep(.09,.36,shore.wave0.x)*(1.-shallow);
    let pouring=waveBand*max(lip,crown*smoothstep(.12,.76,shoreFoam));
    let drainage=waveBand*(1.-crown)*(1.-max(leadingEdge,i.flow.z));
    let raft=clamp(spill*(1.-drainage*(.52-.4*tuft))
                  +pouring*(.08+.29*tuft),0.,1.);
    let filled=smoothstep(.68,.99,raft);
    let net=smoothstep(.72-.57*raft,1.11-.54*raft,sPattern);
    let pockets=smoothstep(.082,.63,membranes+.19*(billows.r-.5));
    let boil=filled*mix(1.,.16+.73*pockets+.26*pouring*(1.-pockets),laceScale);
    var sCover=max(net*sqrt(raft),boil)*(.88+.12*breaking);
`);
  edit('    let rim = leadingEdge * (1.0 - 0.71 * laceScale * (1.0 - pockets));',`
    // A little air piles behind the moving nose. The broken net below
    // stretches into channels on reversal instead of travelling intact
    // backwards. Both motions borrow the existing advected billow field.
    let rollerHead=shallow*flood*leadingEdge;
    let trough=shallow*ebb*(1.-tuft);
    let rim=leadingEdge*mix(1.,.12+.88*pockets,laceScale);
    let bank=rollerHead*smoothstep(.09,.74,.53*membranes+.47*tuft);
    sCover=max(sCover,bank);`);
  edit('    let rockWash = i.flow.z;',`    sCover*=1.-trough*(.54-.36*membranes);
    let rockWash = i.flow.z;`);
  edit('      fh = clamp(sh_ + .56 * (billows.g - .5) + .09 * lip, 0., 1.);',
    '      fh=clamp(sh_+.56*(billows.g-.5)+.09*lip+.24*bank-.18*trough,0.,1.);');
  edit('      fg = mix(n0, n1, wb) * contrast + 2.75 * (billows.ba - 0.5);',
       '      fg=stretch*mix(n0,n1,wb)*contrast+2.75*(billows.ba-.5);');

  // Fine film stays attached to parcels. The lower frequency retains
  // larger holes through oblique footprints. The gradient filters the
  // same rotated field used for coverage. No derivatives in divergent flow.
  edit('  var runTravel = vec2f(0.0);',`  var runTravel = vec2f(0.0);
  var rimLight=0.;
  var washDetail=0.;
  var cellShade=0.;
  var glints=0.;`);
  span('    let fineUV = rot * ((i.vXZ - runTravel)', '  // Composite wind flecks',`
    // Keep a constant world frequency. Varying it with water depth causes
    // sliding and violent screen-space aliasing as the toe moves.
    let fineUV=rot*((i.vXZ-runTravel)*.973+.032*localSlope
                    -.062*shore.dir*max(0.,i.worldPos.y)-.051*u_w.shoreParams.zw*tTime);
    let micro=textureSampleGrad(foamPhoto,linRepSmp,fineUV,rot*dxXZ*.973,rot*dyXZ*.973);
    let resolveCells=(1.-smoothstep(.009,.044,footprint))*(1.-smoothstep(24.,46.,dist));
    let membrane=clamp(micro.r+.82*(micro.r-micro.g),0.,1.);
    let edge=4.*cover*(1.-cover);
    let porous=clamp(cover+.81*edge*(membrane-.5),0.,1.);
    let thread=smoothstep(.14,.82,air)*smoothstep(.48,.87,membrane+.12*air);
    let opened=1.-smoothstep(.058,.45,membrane+.26*(pat-.5));
    // Only the fresh, aerated part of the crest retains much white
    // between the strands. Receding water exposes a wet specular film.
    let fresh=max(max(leadingEdge,i.flow.z),max(shore.lip,bubbles));
    let drained=max(porous,.64*thread)*(1.-opened*(.81-.31*fresh));
    cover=mix(cover,drained,resolveCells);
    let wall=transpose(rot)*(.5-micro.ba);
    fg+=wall*(5.3*resolveCells*cover);
    fh=mix(fh,micro.g,.29*resolveCells);
    // As liquid drains through a shallow raft the windows stay clear
    // even in otherwise dense sheets. Leave a higher meniscus around
    // the holes and light its sunward side from the same signed relief.
    washDetail=resolveCells*(1.-smoothstep(.026,.16,interfaceDepth))*shallow;
    if(washDetail>.001){
      let pore=membrane+.17*(pat-.5);
      let cell=smoothstep(.21,.54,pore);
      let rim=4.*cell*(1.-cell);
      let lace=smoothstep(.205,.735,cover+.31*(membrane-.5))*(.08+.92*cell);
      cover=mix(cover,lace,.91*washDetail);
      fh=mix(fh,clamp(.48*fh+.42*membrane+.25*rim,0.,1.),washDetail);
      rimLight=washDetail*rim*clamp(.55+5.*dot(wall,sunDir.xz),0.,1.);
      fg+=wall*(washDetail*(4.+5.*rim));
    }
    // The same liquid parcels carry all three scales (17, 4 and 1.7 mm).
    // Roll them out before a bubble spans less than two pixels. Explicit
    // gradients filter through oblique views without quad derivatives.
    if(cover>.042 && footprint<.009 && dist<11.){
      let close=(1.-smoothstep(.0028,.009,footprint))
               *(1.-smoothstep(5.,11.,dist))*smoothstep(.042,.26,cover);
      let parcel=(i.vXZ-runTravel)+.013*localSlope
                -.026*shore.dir*max(0.,i.worldPos.y)-.052*u_w.shoreParams.zw*tTime;
      let big=textureSampleGrad(foamBubbles,linRepSmp,parcel*1.92,dxXZ*1.92,dyXZ*1.92);
      var cap=big.ba-.5;
      var cavity=big.r;
      var border=big.g;
      if(footprint<.0034){
        let tiny=textureSampleGrad(foamBubbles,linRepSmp,rot*parcel*7.83,
                                   rot*dxXZ*7.83,rot*dyXZ*7.83);
        // Small cells occupy the spaces between large caps.
        let packed=(1.-smoothstep(.0009,.0034,footprint))*
                   clamp(.77+.34*membrane-.64*big.r,0.,1.);
        cap=mix(cap,transpose(rot)*(tiny.ba-.5),packed);
        cavity=mix(cavity,tiny.r,.71*packed);
        border=mix(border,tiny.g,.75*packed);
      }
      let draining=close*shallow*ebb;
      let depression=close*cavity;
      let wallDepth=close*border;
      let shell=clamp(1.-.68*cavity+.46*border,0.,1.);
      let hole=smoothstep(.46,.86,cavity)*(.88-.24*cover+.24*draining);
      cover=clamp(cover*(1.-close*hole)+wallDepth*.26*(1.-cover),0.,1.);
      fh=mix(fh,.41*fh+.59*shell,.81*close);
      // Use the oriented cap and half-vector for a finite glint lobe.
      // No per-pixel hash and no sparkle left at unresolved distances.
      let gleam=cap-.37*H.xz;
      let pinpoint=max(0.,1.-38.*dot(gleam,gleam));
      let face=clamp(.49+1.41*dot(cap,sunDir.xz),0.,1.);
      // Counterlight catches the far side of the liquid border through
      // each aperture. Clear openings keep a cooler, darker crescent.
      let transmitted=border*(1.-face)*(1.-face);
      glints=close*(border*(.12+.62*face)+.21*transmitted+2.43*pinpoint*pinpoint*(.18+.82*cavity));
      cellShade=(.87-.46*face)*depression-.11*wallDepth;
      fg-=cap*(close*3.6);
      // Only a dense, resolved raft has the tiny bubbles trapped along
      // its borders. Decouple their glints from the normals of the much
      // larger caps. Blending those normals makes the film appear glazed.
      if(footprint<.0009 && cover>.20){
        let spin=mat2x2f(vec2f(.28,.96),vec2f(-.96,.28));
        let beads=textureSampleGrad(foamBubbles,linRepSmp,spin*parcel*18.92,
                                    spin*dxXZ*18.92,spin*dyXZ*18.92);
        let resolved=1.-smoothstep(.0004,.0009,footprint);
        let nest=resolved*smoothstep(.20,.62,cover);
        let trapped=nest*clamp(1.04+.26*border-.76*cavity,0.,1.);
        // Recover contrast lost to normal filtering without a binary
        // coverage threshold. The plate retains optical area in mips.
        let hollow=clamp(.36+1.62*(beads.r-.36),0.,1.);
        let ridge=clamp(.28+1.76*(beads.g-.28),0.,1.);
        let axis=transpose(spin)*(beads.ba-.5);
        let delta=axis-.18*H.xz;
        let spark=max(0.,1.-153.*dot(delta,delta));
        let litRim=ridge*clamp(.51+2.4*dot(axis,sunDir.xz),0.,1.);
        glints=glints*(1.-.65*nest)+trapped*(.7*litRim+.88*spark*spark*hollow);
        cellShade+=trapped*(.52*hollow-.19*ridge-.065);
        cover*=1.-trapped*.31*smoothstep(.39,.97,hollow);
        fg-=axis*(5.4*trapped);
      }
    }
  }
`);
  // The same optical path drives absorption, return colour and opacity.
  // Thin, older films admit light from below. A thick, fresh cell wall
  // approaches the colour of the breaking sheet in the curl pass.
  edit('    let frothDepth = (.21+1.57*dens)*(.48+.99*fh)*(.48+.52*cover);',
       '    let frothDepth=(.14+1.79*dens)*(.47+fh)*(.36+.64*cover);');
  edit('    let solid = smoothstep(0.2, 0.9, dens * (0.55 + 0.7 * fh));',
       '    let solid=smoothstep(.24,.95,dens*(.31+.48*fh+.54*cover));');
  edit('    let filmOpacity = .52+.48*(1.-cloudTransmission);',
       '    let filmOpacity=1.-.72*cloudTransmission;');
  edit('    col *= 1.0 - 0.58 * cover * (1.0 - cover) * max(leadingEdge, i.flow.z);',`
    let boundary=cover*(1.-cover);
    let overhang=shallow*leadingEdge*(1.-smoothstep(.003,.032,vth));
    // Shade the sand through thin gaps under the moving nose. When the
    // film breaks, only an irregular shadow remains in those openings.
    col*=1.-boundary*(.58*max(leadingEdge,i.flow.z)+1.04*washDetail)
           -.31*overhang*(1.-cover)*smoothstep(.04,.53,pat);
    foamCol*=1.-overhang*(.065+.22*clamp(.83-fl,0.,1.));
    foamCol*=1.-washDetail*(.071+.56*boundary+.17*(1.-fh));
    foamCol*=1.-cellShade;
    foamCol+=glints*(vec3f(1.02,1.12,1.23)*sun+vec3f(.85,1.,1.29)*ambient);
    foamCol+=rimLight*(vec3f(.19,.28,.42)*sun+vec3f(.34,.49,.67)*ambient);`);
  edit('    col = mix(col,foamCol,cover*mix(filmOpacity,1.,solid));',
       '    col=mix(col,foamCol,cover*mix(filmOpacity,.987,solid));');
  return code;
}
