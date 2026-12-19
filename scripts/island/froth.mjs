// The island's airborne whitewater follows the same wave field and launch
// history as the waterline. Every mist parcel carries a finite 3D support.
// Reuse existing maps, emitters, depth and blend targets. Distances in metres.
import {curlColumns,curlStationWGSL,deckLimit} from './curl.mjs';
// Four overlapping billows, one ligament and three ballistic droplets
// per active 25 cm station. Empty stations exit before any noise or
// texture fetch. The draw reuses the existing depth and spray pipeline.
const shedCount=8;
const sheetSpray=`
${curlStationWGSL}
const AERATED = 5u;
@vertex
fn vs_spray_sheet(@builtin(vertex_index) vi:u32, @builtin(instance_index) ii:u32)->SprayOut {
  let idx=ii/${shedCount}u;
  let head=curlRead[idx].crest.w;
  if(head<.07){return deadSpray();}
  let station=curlRead[idx];
  let travel=station.travel;
  let phase=station.material.w;
  let group=ii%${shedCount}u;
  let mist=group<4u;
  let kind=select(select(DROP,FILAMENT,group==4u),AERATED,mist);
  let t=u_w.camPosTime.w;
  // Anchor the seed to the physical station across camera recentering
  // and rotation of the wave ring, independent of the instance index.
  let seed=vec2f(station.material.x*4.,f32(group)*7.17);
  let clock=t*select(2.82,3.33,mist)+hash12(seed);
  let jitter=seed+vec2f(.71,1.39)*floor(clock);
  let r=vec3f(hash12(jitter+.97),hash12(jitter+7.41),hash12(jitter+14.83));
  let duration=select(.35461,.30030,mist);
  let age=fract(clock)*duration;
  let plunge=smoothstep(.58,.94,phase);
  let impact=plunge*select(0.,1.,group==3u||group==7u);
  // Sample both sides of the upper sheet before the nose hits, then
  // direct part of the volume from the plunging nose itself. The source
  // is in the moving frame of the crest, so velocity here is relative.
  let crown=clamp(.59/travel.z,.34,.79);
  let sweep=select(0.,.14,group==2u);
  let u=mix(clamp(crown+(r.x-.5)*.31-sweep,.23,.92),.84+.11*r.x,impact);
  let lift=curlSidePoint(station,u,1.,0.)-vec3f(0.,.054,0.);
  let tangent=vec2f(-travel.y,travel.x);
  let side=tangent*((r.z-.5)*.26);
  let source=lift+vec3f(side.x,0.,side.y);
  let pressure=sqrt(min(1.32,head)*GRAVITY);
  // Upward ejection scales with the actual downward speed on the
  // shared parabola. The wind combs water off the back while the
  // denser rebounding spray goes forward and fans out to either side.
  let strike=impact*clamp((3.16*travel.z-1.85)*.35,0.,1.3);
  let comb=.5+.5*station.material.z;
  let backwash=mix(-.47-.43*comb+.57*r.y-2.7*sweep,.41+.57*r.y,impact);
  let v=pressure*(travel.xy*backwash + tangent*((.47+.58*strike)*(r.z-.5)));
  let up=pressure*select(.58+1.14*r.y*r.y,.31+.62*r.y,mist)*(.91+.24*comb+.53*strike);
  let width=select(select(.004+.004*r.y,.017+.014*r.y,kind==FILAMENT),
                  (.087+.07*r.z)*min(1.,.32+head),mist);
  let radius=width*(1.+select(.1,1.47,mist)*age);
  let density=select(.81,.93*width*width/(radius*radius),mist);
  let air=smoothstep(.07,.39,head)*(.31+.53*travel.w+.27*comb+.38*strike);
  return ballistic(source,vec3f(v.x,up,v.y),gust(),age,duration,radius,
                   density*air,kind,r.x,vi);
}
`;
export function transform(source,id) {
  if (!['water/Spray.js','water/OceanSurface.js','main.js'].includes(id)) return source;
  let code=source.replaceAll('\r\n','\n');
  const edit=(a,b)=>{
    if(code.split(a).length!==2) throw Error('Check island spray '+id+' near '+a.slice(0,65));
    code=code.replace(a,()=>b);
  };
  const span=(a,b,value)=>{
    const lo=code.indexOf(a), hi=code.indexOf(b,lo);
    if(lo<0||hi<=lo) throw Error('Missing spray block '+a);
    edit(code.slice(lo,hi),value);
  };
  if(id==='main.js'){
    edit('const spray = new Spray(', 'shore.spraySun = shadows.sunDepthView;\nconst spray = new Spray(');
    return code;
  }
  if(id==='water/OceanSurface.js') {
    // The aerated skin has real thickness. Its effective bubble density
    // comes from the moving wake, film height and active crest. A grazing
    // ray sees farther through this cap than a normal ray. Use the existing
    // filtered gradients for direction and keep clear gaps between patches.
    edit('    let fl = dot(fN, sunDir);',`
    let fl = dot(fN, sunDir);
    let frothDepth = (.21+1.57*dens)*(.48+.99*fh)*(.48+.52*cover);
    let pathFog = frothDepth / max(.43,dot(fN,V));
    let cloudTransmission = exp(-pathFog);`);
    edit('    col = mix(col, foamCol, cover * mix(0.8, 1.0, solid));',`
    // Clear air gaps on the lee of a breaking rib expose its blue-green
    // underside. Multiple scattering returns neutral light in thicker foam.
    let bubblyShade = vec3f(.69,.87,.98)+vec3f(.31,.13,.02)*clamp(fl+.36,0.,1.);
    foamCol *= mix(vec3f(1.),bubblyShade,cloudTransmission);
    let filmOpacity = .52+.48*(1.-cloudTransmission);
    col = mix(col,foamCol,cover*mix(filmOpacity,1.,solid));`);
    return code;
  }
  edit('@group(1) @binding(0) var sceneDepthTex:',`@group(0) @binding(12) var sprayPlate: texture_2d<f32>;
@group(0) @binding(13) var skyDepth: texture_depth_2d;
@group(0) @binding(14) var skyCompare: sampler_comparison;
@group(1) @binding(0) var sceneDepthTex:`);
  const history = "        { binding: 11, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'float', viewDimension: '2d-array' } },";
  edit(history,history+`
        { binding: 12, visibility: GPUShaderStage.FRAGMENT, texture: { sampleType: 'float', viewDimension: '2d' } },
        { binding: 13, visibility: GPUShaderStage.VERTEX, texture: { sampleType: 'depth', viewDimension: '2d' } },
        { binding: 14, visibility: GPUShaderStage.VERTEX, sampler: { type: 'comparison' } },`);
  edit('        { binding: 11, resource: shore.history },',`        { binding: 11, resource: shore.history },
        { binding: 12, resource: shore.foamPhoto },
        { binding: 13, resource: shore.spraySun },
        { binding: 14, resource: samplers.cmp },`);
  edit('  @location(5) viewZ: f32,',`  @location(5) viewZ: f32,
  // View depth gradient, optical half-depth, transverse radius, atlas LOD
  @location(6) @interpolate(flat) parcel: vec4f,`);
  edit('vec3f(0.0), 0.0, 1.0);','vec3f(0.0), 0.0, 1.0, vec4f(0.));');

  // Layout the cove separately at 12 m resolution, in Morton order. Local
  // frustum rejections are cheap, consecutive visible runs still merge. The
  // emitter RNG and number of candidates stay identical to the Photo build.
  edit('  const buckets = new Array(BREAKER_GRID * BREAKER_GRID);',`  const firstFine = BREAKER_GRID * BREAKER_GRID;
  const buckets = new Array(firstFine + 64);
  const interleave = [0,1,4,5,16,17,20,21];`);
  edit('    const cell = Math.floor(v * BREAKER_GRID) * BREAKER_GRID + Math.floor(u * BREAKER_GRID);',`    const cx = Math.floor(((u-.5)*extent + 42)/12);
    const cz = Math.floor(((v-.5)*extent - 111)/12);
    const cell = cx>=0 && cx<8 && cz>=0 && cz<8 ? firstFine+interleave[cx]+2*interleave[cz]
      : Math.floor(v * BREAKER_GRID) * BREAKER_GRID + Math.floor(u * BREAKER_GRID);`);
  edit('  let relative = e - u_w.rockParams.xy;',`
  // The 16 m guard encloses each sector's +/-9.5 m horizontal flight
  // envelope plus the full [-2,7] m vertical extent, even on a dive.
  let viewE = (u_w.viewMat * vec4f(e.x,2.5,e.y,1.)).xyz;
  let f = vec2f(u_w.projMat[0][0],u_w.projMat[1][1]);
  if (any(abs(viewE.xy)*f > vec2f(-viewE.z)+16.*sqrt(1.+f*f))) { return deadSpray(); }
  let relative = e - u_w.rockParams.xy;`);
  // Reuse the near-rock bathymetry sample at launch.
  edit('  var noisePhase = shoreNoisePhase(e);',`  let bed = shoreSample(e);
  var noisePhase = shoreNoisePhase(e);`);
  edit('if (nearRock) { noisePhase -= rockPhaseLag(e, shoreSample(e).x); }',
       'if (nearRock) { noisePhase -= rockPhaseLag(e, bed.x); }');
  edit('  let bed = shoreSample(e);\n  let s = shoreWavesWithSurf(e, bed,','  let s = shoreWavesWithSurf(e, bed,');

  // A flying ligament stretches along the velocity. Project a prolate
  // ellipsoid analytically about the centre ray. Its 2D silhouette and
  // the depth interval through it must use the same covariance.
  span('  let cap = select(select(9.0, 36.0, mist)', '  let fade = smoothstep(0.0, 0.024, age)',`
  let cap = select(select(9.,25.,mist),2.1,drop);
  let width = min(r, select(cap, select(11.5,1.22,drop), jet));
  let tail = select(3.4,.35+.56*seed,jet);
  var extent = width * select(1.,1.33,kind == FILAMENT) + min(width*tail,shutter*speed*scale);
  var parcel = vec4f(0.);
  if (mist) {
    let axial = 1. + (.54+.76*seed)*(1.-.61*age/life);
    let norm = inverseSqrt(max(dot(vScreen,vScreen)+vv.z*vv.z,1e-8));
    let sinA = speed*norm;
    let cosA = -vv.z*norm;
    let stretch2 = axial*axial-1.;
    let projected = sqrt(1.+stretch2*sinA*sinA);
    extent = width * projected;
    let b = width/scale;
    let gradient = b*stretch2*sinA*cosA/projected;
    let chord = b*axial/projected;
    // One tile spans several plumes. Pixel-sized mist uses a filtered mean.
    parcel = vec4f(gradient,chord,b,max(0.,log2(99./max(width,.85))));
  }
  let size = max(vec2f(.85),vec2f(extent,width));
  let cov = width*extent/(size.x*size.y);
`);
  edit('let alpha = min(0.96, opacity * fade * u_w.sprayParams.x);',`
  // Once clear of the wave, bundles of drops spread in both transverse
  // directions. Dilute the veil while retaining individual ballistic drops.
  // A returning crest veil cannot condense back into a bright puff as
  // gravity carries it through the launch elevation. Its turbulent spread
  // follows the integrated upward impulse, before the gravity term.
  let lift = select(max(0.,p.y-origin.y),velocity.y*flight,kind==LIP_SPRAY || kind==AERATED);
  let dilution = select(1.,1./(1.+select(2.9,7.2,jet)*lift*lift),mist);
  let alpha = min(.96,opacity*fade*u_w.sprayParams.x*dilution);`);
  edit('  let light = ambient + sunlight * ((.82+.34*seed+glint)*film);',`
  // A subpixel drop does not justify a PCF lookup, but the mass of an
  // illuminated veil should visibly darken beneath the pier or behind rock.
  var visibility = 1.;
  if (!drop && inPier(p.xz)) {
    let sc = u_w.sunShadowMatrix*vec4f(p,1.);
    let uv = vec2f(.5+.5*sc.x,.5-.5*sc.y);
    if(all(uv>vec2f(0.)) && all(uv<vec2f(1.)) && sc.z>0. && sc.z<1.){
      visibility = textureSampleCompareLevel(skyDepth,skyCompare,uv,
          clamp(sc.z-u_w.sunDirBias.w,0.,1.));
    }
  }
  let light = ambient*mix(.72,1.,visibility) + sunlight*((.82+.34*seed+glint)*film*visibility);`);
  edit('f32(kind) + seed * 0.99, depth);','f32(kind) + seed * 0.99, depth, parcel);');

  span('    let edge = 1.0 - rr;', '      let fork = fract(i.seed)',`
    let d = textureLoad(sceneDepthTex, vec2i(i.clip.xy), 0);
    let sceneZ = linearDepthRZ(d,u_w.resolutionNearFar.z,u_w.resolutionNearFar.w);
    let edge = 1.-rr;
    if (i.seed >= 2.) {
      // Clip the interval to solid geometry before evaluating density.
      // The depth attachment keeps the spray behind passing waves hidden.
      let dz = i.parcel.y*sqrt(edge);
      let mid = i.viewZ + i.uv.x*i.parcel.x;
      let exitZ = min(dz,sceneZ-mid);
      let along = exitZ+dz;
      if (along<=0.) { discard; }
      let seed = fract(i.seed);
      let skew = i.uv.y + (.36*seed-.18)*i.uv.x;
      let pos = vec2f(i.uv.x*.238,skew*.282)+vec2f(seed,seed*3.31);
      let plate = textureSampleLevel(sprayPlate,linRepSmp,pos,i.parcel.w);
      let lace = smoothstep(.37,.81,.67*plate.r+.33*plate.g);
      let stream = skew + .54*(plate.b-.5);
      let rib = max(0.,edge-41.*stream*stream);
      // Entrained air is dense at the core and thins into discrete jets.
      // Beer attenuation uses the clipped path, in units of transverse
      // diameter. The light-facing side scatters more than the dense core.
      // Integrate a parabolic density profile from -dz to exitZ. This
      // polynomial stays continuous when a moving post clips the plume.
      let taper = 1.5*edge-.5*(exitZ*exitZ-exitZ*dz+dz*dz)/max(1e-12,i.parcel.y*i.parcel.y);
      let depth = max(0.,taper)*along/max(.0001,2.*i.parcel.z);
      let dense = select(select(.64,.52,i.seed>=4.),.99,i.seed>=5.);
      let density = dense*(.14+1.32*lace) * (.53+.47*edge)+.17*rib;
      let tau = depth * density * i.alpha * i.cov;
      let alpha = 1.-exp(-tau);
      let back = .94+.09*plate.g-.16*alpha;
      return vec4f(i.light*(back*alpha),alpha);
    } else {
      if (sceneZ<=i.viewZ) { discard; }
`);
  edit(`    let d = textureLoad(sceneDepthTex, vec2i(i.clip.xy), 0);
    let sceneZ = linearDepthRZ(d, u_w.resolutionNearFar.z, u_w.resolutionNearFar.w);
    mask *= clamp`, '    mask *= clamp');

  // Reuse the same material data and the parabolic volume integral for
  // the resolved plunging front. No extra simulation, staging or depth copy.
  edit('// Reconstruct the wet chines',sheetSpray+'\n// Reconstruct the wet chines');
  edit('const mkPipe = vs => device.createRenderPipeline({\n      layout,',`
    const mkPipe = (vs,pipelineLayout=layout) => device.createRenderPipeline({
      layout:pipelineLayout,`);
  edit("    this.breakerPipe = mkPipe('vs_spray_breaker');",`
    this.sheet=shore.breakerSheet;
    if(this.sheet){
      const layoutSheet=device.createPipelineLayout({bindGroupLayouts:[bgl0,this.bgl1,this.sheet.read]});
      this.sheetPipe=mkPipe('vs_spray_sheet',layoutSheet);
    }
    this.breakerPipe = mkPipe('vs_spray_breaker');`);
  edit('    if (this.breakerCount > 0) {',`
    if(this.sheet?.enabled) {
      renderPass.setPipeline(this.sheetPipe);
      renderPass.setBindGroup(0,bg0);
      renderPass.setBindGroup(1,this._bg1);
      renderPass.setBindGroup(2,this.sheet.group);
      renderPass.draw(3,(this.sheet.end-this.sheet.first)*${curlColumns*shedCount},0,this.sheet.first*${curlColumns*shedCount});
    }
    if (this.breakerCount > 0) {`);
  // Spray launches in the phase frame of the rolling crest. A dense ribbon
  // near the turning point follows the lip, overtaking and falling toward
  // the trough. Finer droplets shear off high and accelerate downwind.
  // Keep the lighter fraction of a lower, depth-limited breaker visible.
  // Both height and immersion must support a launch. A low swash alone
  // never starts a spray cloud.
  edit('smoothstep(1.01, 1.53, s.disp.y / max(.1, a))','smoothstep(.94, 1.42, s.disp.y / max(.1, a))');
  edit('smoothstep(.16, .49, a);','smoothstep(.11, .36, a);');
  span('  let kind = select(select(LIP_SPRAY, FILAMENT, packet.y', '  let opacity = select(select(.8, .48, kind == FILAMENT)',`
  let mist = packet.y < .51;
  let kind = select(select(LIP_SPRAY,FILAMENT,!mist),DROP,packet.y>.79);
  let c = min(6.,s.wave0.z/max(s.wave0.y,1e-4));
  let side = vec2f(-s.dir.y,s.dir.x)*(packet.x-.5);
  // Use the same shoaling band and ballistic parabola as the curl strip.
  // Stagger ejection points along the rising and descending limbs.
  let rel = a/max(.32,-bed.x);
  let base = e+s.disp.xz;
  var lip = min(a,1.45)*smoothstep(.16,.265,rel)*smoothstep(.45,.85,-bed.x)
                *(1.-smoothstep(4.5,5.85,-bed.x))*smoothstep(.05,.78,strength)*(.86+.24*strength);
  // The curl itself falls away at piles and at the hull. Don't leave a
  // raised spray source behind when the contact fan has taken over.
  if(inPier(base)){lip*=smoothstep(.35,1.34,length(pierRadial(base)));}
  ${deckLimit('lip','base','s.dir','s.disp.y')}
  if(u_w.jet.x>.5){lip*=smoothstep(2.45,4.58,distance(u_w.jetTrack[0].xy,base));}
  // These parcels leave the upper sheet, before the submerged tip. Use
  // the undisturbed flight time here without repeating the two tip probes.
  let flight = mix(.66+.085*strength,1.54,smoothstep(.14,.32,rel));
  let rim = .16+.54*fract(23.25*r2+packet.y);
  let q = rim*flight;
  let origin = base+side*min(.42,.81*a)+s.dir*(1.12*q*(1.+.54*(1.-rim))*lip);
  let yLaunch = s.disp.y + lip*((1.85-1.58*q)*q-.045)+(.055*r3+.025)*a;
  if (inPier(origin) && length(pierRadial(origin))<.31) { return deadSpray(); }
  let lead = fract(r2*17.3+packet.y);
  let vel = s.dir*c*(.49+.55*lead)+side*(1.14+1.07*lead);
  // Mist entrains more wind than dense ballistic drops. Shorten its
  // vertical path so that the sheet remains attached at the leading edge.
  let up = (1.78+3.24*r3*r3)*sqrt(min(a,1.7))*select(1.,.74,mist);
  let radius = select(select(.005,.013+.021*age,kind==FILAMENT),
                      .099+.209*age,mist);
  // Once atomised (~72 ms), a fixed mass of air-borne water spreads over
  // the increasing projected area. Do not brighten older clouds as they
  // grow. This is evaluated before the randomised particle size multiplier.
  let radiusRatio = min(1.,.114/radius);
`);
  edit('select(select(.8, .48, kind == FILAMENT), .42, kind == LIP_SPRAY)',
       'select(select(.81,.57,kind==FILAMENT),.38*radiusRatio*radiusRatio,kind==LIP_SPRAY)');

  // The moving volume is driven by incidence into the water and pump power.
  // Bank and velocity history come from the same probes as the liquid wash.
  edit('let density = select(select(.42,.63,carried || bow),.38,central);',`
  let churnAge = clamp(age/life,0.,1.);
  let density = select(select(.61,.68,carried || bow),.57,central);`);
  edit('let cloud = (.044+.098*age+.013*r2)*select(1.,.79,central);',`
  let cloud = (.048+.121*age+.021*r2)*select(1.,.92,central)*(.87+.22*power);`);
  edit('let opacity = select(select(.72,.134,kind==MIST),.57,kind==SPINDRIFT)',`
  // A fixed mass of small bubbles expands along the wake. A fading
  // pressure plume should never turn into a large opaque wall of spray.
  let slam = smoothstep(.04,.39,entry);
  let veil = (.77-.40*churnAge)*(.84+.16*min(power,1.))*(1.+.32*slam);
  let opacity = select(select(.76,.32,kind==MIST),veil,kind==SPINDRIFT)`);
  edit('let up = select(lift*(1.09+entry+.26*packet),4.35+2.75*r3+.79*packet,central)*impulse;',`
  // Rising through a steep face produces a short fan at the wetted
  // chine. Airborne and coast-down rails still follow the contact probes.
  let striking=select(.32,.81,bow)*smoothstep(.035,.44,entry);
  let up=select(lift*(1.15+entry+.26*packet+striking),4.55+2.92*r3+.79*packet,central)*impulse;`);

  // Narrow contact fans split around the wet post. Launch from the actual
  // pressure peak and use the energy normal to the pile, preserving lateral
  // momentum. Keep the coarser rock and swash emitters on their own models.
  edit('  if (!mapped && rr < .25 && inPier(c)) {',`
  let pile = !mapped && rr < .25 && inPier(c);
  if (pile) {`);
  span('  let scale = .59 + .41 * broad;', '  // Vary the type independently',`
  let scale = select(.59+.41*broad,.74+.11*face,pile);
  let impulse = min(sqrt(2.*GRAVITY*energy),MAX_ROCK_LIFT)*scale;
  let up = impulse*mix(.34+.66*r3*r3,.47+.53*r3,broad*face);
  let tangent = dir + n*face;
  let along = tangent * (select(.48,.30,mapped)*impulse);
  let vel = n*impulse*(.13+.36*r2)+along;
  let pierSeed = fract(r1*39.431+.41);
  let sprayType = select(r2,pierSeed,pile);
  let analytic = select(select(DROP,FILAMENT,sprayType<.45),MIST,sprayType<select(.10,.29,pile));
`);
  edit('let radius = select(select(0.008, finger, kind == FILAMENT), 0.071 + 0.13 * age, kind >= MIST);',`
  let waterRibbon = select(finger,.024+.026*age,pile);
  let radius = select(select(.008,waterRibbon,kind==FILAMENT),.081+.14*age,kind>=MIST);`);
  edit('select(select(0.91, 0.23, kind == MIST), 0.12, kind == SPINDRIFT)',
       'select(select(.91,select(.32,.62,pile),kind==MIST),.23,kind==SPINDRIFT)');
  return code;
}
