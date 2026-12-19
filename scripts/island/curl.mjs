// A plunging breaker can have three intersections with the same vertical
// probe. Keep the original connected free surface for buoyancy and lens
// queries. The thin falling tongue has an upper, lower and returning side.
// Its profile is sampled once per station in the existing FFT pass.
import {PIER_LIFT} from '../../src/scene/pier.js';
export const curlColumns=384, curlCycles=8, curlSteps=10;

// CPU bounds for a whole rolling crest, evaluated on the same baked
// travel field as the shader. Four texels enclose a bilinear sample.
// Bin adjacent cells at startup so runtime work is a few dot products.
export function curlTiles({size,extent,data,travelData}){
  if(!data || !travelData || !size || !extent)return null;
  const texel=extent/size,step=2,tiles=[];
  const origin=texel*.5-extent*.5;
  for(let j=0;j<size-1;j+=step)for(let i=0;i<size-1;i+=step){
    const x=origin+(i+1)*texel,z=origin+(j+1)*texel;
    if(Math.abs(x)>52.1+texel || z<127.9-texel || z>239.1+texel)continue;
    let lo=Infinity,hi=-Infinity,dMin=Infinity,dMax=-Infinity;
    for(let v=j;v<=Math.min(j+step,size-1);v++)for(let u=i;u<=Math.min(i+step,size-1);u++){
      const k=4*(u+v*size),time=travelData[k],depth=-data[k];
      lo=Math.min(lo,time); hi=Math.max(hi,time);
      dMin=Math.min(dMin,depth); dMax=Math.max(dMax,depth);
    }
    if(dMax>=.43 && dMin<=5.88)tiles.push(x,z,lo,hi);
  }
  return {bounds:new Float32Array(tiles),radius:texel*Math.SQRT2+.1};
}

// The shader uses q = wave*2pi - omega*t, a whole turn apart per
// station row. Preserve original instance indices for both draws, and
// cover both possible rows if the GPU rounds across a phase boundary.
export function curlRange(sheet,tiles,eye,fwd,time,waves,cycles){
  sheet.first=0; sheet.end=cycles;
  if(!tiles || !fwd || !Number.isFinite(time))return;
  let lo=Infinity,hi=-Infinity;
  const {bounds:b,radius:r}=tiles,reach=(44+r)*(44+r);
  for(let i=0;i<b.length;i+=4){
    const x=b[i]-eye[0],z=b[i+1]-eye[2];
    if(x*x+z*z>reach || x*fwd[0]+z*fwd[2]<-7-r)continue;
    lo=Math.min(lo,b[i+2]); hi=Math.max(hi,b[i+3]);
  }
  if(hi<lo){sheet.end=0;return;}
  const tau=2*Math.PI,omega=Math.sqrt(9.81*tau/waves[1])*waves[2];
  const t=Math.fround(time%3600),frame=(omega*(t+10)+5)/tau;
  // shoreNoisePhase lives in [-1.31,11.99]. The six-metre cap in
  // bakeWavePaths delays it by at most 6/sqrt(9.81*.65) seconds.
  // Allow 0.1 s for half-float filtering, 0.33 rad station tolerance
  // and another 0.07 rad for CPU/GPU frequency and phase roundoff.
  const qMin=omega*(lo-2.5)-1.71, qMax=omega*(hi+.1)+12.39;
  sheet.first=Math.max(0,Math.ceil((qMin+omega*t)/tau)-Math.floor(frame+.01)+3);
  sheet.end=Math.min(cycles,Math.floor((qMax+omega*t)/tau)-Math.floor(frame-.01)+4);
}

// Sample the footprint at the top of the arc, where the advancing
// lip is about 0.81 heads from its source. The most energetic profile
// cannot lift the upper face by more than .71 heads. Keep the sheet
// under the joists while letting free droplets travel above the rail.
export function deckLimit(size,origin,dir,height){
  return `
  // The deck envelope extends beyond individual post contact radii.
  // Include the moving crown and its fade on every side of the pier.
  if(all(abs(${origin}-vec2f(16.,143.5))<vec2f(10.,26.))){
    let peakAt=${origin}+.81*${size}*${dir};
    let pierT=clamp((peakAt.y-124.)/39.,0.,1.);
    let pierCentre=vec2f(12.+(2.+6.*pierT)*pierT,124.+39.*pierT);
    let offset=distance(peakAt,pierCentre);
    let shelter=1.-smoothstep(1.65,2.9,offset);
    let joist=1.40+${PIER_LIFT}*min(1.,pierT/.9);
    let clearance=max(0.,joist-${height}-.06);
    ${size}=mix(${size},min(${size},clearance/.71),shelter);
    // Each row of piles interrupts the coherent lip even between two
    // adjacent posts. Hand that volume to the displaced surface, pile
    // run-up and contact spray rather than forming a tiny isolated tube.
    ${size}*=smoothstep(1.98,3.85,offset);
  }`;
}

// Each ring starts and finishes inside the parent crest. Duplicate the
// outer fold for opposite normals. Every strip runs along the crest.
export function foldIndices(cols,steps) {
  const rows=2*(steps+1);
  const index=new Uint16Array((cols-1)*steps*2*6);
  let j=0;
  // Submit a continuous band along the whole breaking front, starting
  // with its submerged root. Drawing complete cross sections left to
  // right made alternating translucent stripes in oblique views: the
  // previous column's distant face coloured the next column's root.
  for(let i=0;i<steps;i++)for(let face=0;face<2;face++){
    for(let c=0;c<cols-1;c++){
      const a=rows*c+face*(steps+1)+i, b=a+rows;
      // Point the two faces outwards. Blending the far side through a
      // near side with depth writes otherwise shows through as scallops.
      index[j++]=a; index[j++]=face?a+1:b; index[j++]=face?b:a+1;
      index[j++]=a+1; index[j++]=face?b+1:b; index[j++]=face?b:b+1;
    }
  }
  return index;
}

// Shared byte layout. Reuse this exact curve when spray tears away from
// the loaded lip, including shear and the dipped shoulder at its root.
export const curlStationWGSL=`
struct CurlStation {
  crest: vec4f, // xyz, local breaking head in metres
  travel: vec4f, // forward, dimensionless flight time and aeration
  material: vec4f, // surface coordinates, wind shear and overturn
};
@group(2) @binding(0) var<storage,read> curlRead: array<CurlStation>;

// The jet thickens normal to its trajectory as it turns downward.
// Throw it past the landing point as the pocket closes. Both faces
// still share the exact measured landing point at u=1.
fn curlThrow(s:CurlStation,signY:f32)->f32 {
  return .43+s.material.w*(.59+.08*s.material.z+.095*signY);
}
fn curlSidePoint(s:CurlStation,u:f32,signY:f32,seat:f32)->vec3f {
  let t=u*s.travel.z;
  let run=1.12*t*(1.+.076*s.material.z)*(1.+curlThrow(s,signY)*(1.-u));
  let radial=.158*(1.-u*u)*(.82+.31*s.travel.w);
  let y=-.113+(1.85-1.58*t)*t+signY*radial-seat+.096*s.material.z*u*(2.-u);
  return s.crest.xyz+s.crest.w*vec3f(s.travel.x*run,y,s.travel.y*run);
}
`;
const shader=`
${curlStationWGSL}
@group(1) @binding(12) var<storage,read_write> curlWrite: array<CurlStation>;

// Positive root of the ballistic profile. The lip starts slightly
// inside the water, so its nose seats back into the receiving surface.
fn fallTime(drop:f32)->f32 {
  return (1.85+sqrt(1.85*1.85+6.32*clamp(drop,0.,1.83)))/3.16;
}

@compute @workgroup_size(64)
fn cs_curl(@builtin(global_invocation_id) gid: vec3u) {
  let slot = gid.y*${curlColumns}u+gid.x;
  let eye = u_w.camPosTime.xyz;
  let omega = sqrt(9.81*TWO_PI/u_w.shoreWave.y)*u_w.shoreWave.z;
  // Constant world X slices in the south cove. Its shoaling eikonal
  // descends toward -Z. Fade before the rays turn around the headlands.
  let x = floor(eye.x*4.)*.25 + .25*(f32(gid.x)-${curlColumns/2}.);
  let frame = (omega*(u_w.camPosTime.w+10.)+5.)/TWO_PI;
  let wave = floor(frame)+f32(gid.y)-3.;
  let q = wave*TWO_PI - omega*u_w.camPosTime.w;
  let tau = (q-5.)/omega;
  var p = vec2f(x,clamp(134.+(2.+.16*tau)*tau,130.,236.));
  let none = CurlStation(vec4f(x,0.,p.y,0.), vec4f(0.,-1.,0.,0.), vec4f(p,0.,0.));
  curlWrite[slot] = none;
  if (q< -4. || q>omega*24.+16. || abs(x)>55. || abs(x-eye.x)>46.) {return;}
  // Solve omega*travel + crossing phase - 2*pi*n = 0. Newton
  // correction follows the travel map rather than global wind. Reject
  // incoherent solutions at folds in the eikonal, not the wave itself.
  for (var j=0; j<4; j++) {
    let tr=travelSample(p);
    let h = shoreSample(p).x;
    // On the last correction use the same propagation delay behind
    // rock and pilings as the receiver. A solved crest bends around
    // obstructions instead of disappearing on the lee side.
    var phase = omega*tr.x + shoreNoisePhase(p)-q;
    if(j==3){phase-=rockPhaseLag(p,h);}
    let dz = phase*sqrt(9.81*clamp(-h,.3,8.))/(omega*max(.76,-tr.z));
    p.y = clamp(p.y-clamp(dz,-12.,12.),128.,239.);
  }
  let dif = p-eye.xz;
  let d2=dot(dif,dif);
  let bed = shoreSample(p);
  let depth = -bed.x;
  if (d2>45.*45. || depth<=.40 || depth>=5.95 || dot(dif,u_w.camFwdSide.xz)< -8.) {return;}
  // Reject stations outside the view before the spectral fetches, three
  // shore solutions and two receiver probes. Include the full folding
  // arc and spray outside the grid, as well as both normal neighbours.
  let center=(u_w.viewMat*vec4f(p.x,0.,p.y,1.)).xyz;
  let f=vec2f(u_w.projMat[0][0],u_w.projMat[1][1]);
  if(any(abs(center.xy)*f>vec2f(-center.z)+16.*sqrt(1.+f*f))){return;}
  let tr=travelSample(p);
  if(-tr.z<.68){return;}
  let group=shoreGroup(p);
  let noise=shoreNoisePhase(p);
  let S=surfSample(p);
  let cell=max(1.,sqrt(d2))*u_w.waveDampGrid.w;
  let lod=log2(vec3f(max(.001,cell)*N_TEX)/u_w.cascadeLengths.xyz)+1.;
  let w=waterDisplacementWithShore(p,bed,S,noise,group,lod);
  let origin=p+w.disp.xz;
  // Keep a valid crest for the last tapering column. Never interpolate
  // a visible end down to y=0 if the adjacent phase solution is lost.
  let solved = 1.-smoothstep(.08,.33,abs(omega*tr.x+w.phase-q));
  if(solved==0. || w.disp.y<.042) {
    curlWrite[slot]=CurlStation(vec4f(origin.x,w.disp.y,origin.y,0.),none.travel,none.material);
    return;
  }
  let surface = shoreWavesCore(p,bed,S,w.phase,group,cell);
  // The ray bends as it meets a cross swell or a post. Retain the
  // shoreward component and carry the transverse current into the throw.
  let crossFlow=w.flow-surface.dir*dot(w.flow,surface.dir);
  let launch=surface.dir+.46*crossFlow;
  let dir=launch*inverseSqrt(max(.01,dot(launch,launch)));
  let A=surface.wave0.x;
  let rel=A/max(.32,depth);
  let inc=surface.wave0.w;
  let short = shortPhase(p,inc);
  let spur = .5+.5*cos(short);
  let converge = smoothstep(.41,1.19,w.disp.y/max(.05,A));
  // A finite line of breaking runs along the crest. Advect the group at
  // a fraction of the carrier celerity and use the oblique second train
  // to stagger the onset. The rising and falling flanks have different
  // ages even when the water depth is constant along a sand bar.
  let along=dot(p,vec2f(.981,-.193));
  let drift=along-.34*omega*u_w.shoreWave.y/TWO_PI*u_w.camPosTime.w;
  let lobes=vnoise(vec2f(.113*drift,wave*2.53));
  let peel=.51*drift+2.42*lobes+.51*short+2.38*wave;
  let ramp=.5+.5*cos(peel);
  // The group envelope controls whether a pocket exists. Where two
  // trains overtake each other keep the fold continuous across multiple
  // lobes, and use their phase difference to vary its stage of collapse.
  let press=.50*ramp+.27*lobes+.32*surface.breaking0+.20*spur;
  // A short crest overtaking the main swell can spill across a gap
  // between two peeling sections, especially at a sandbar. Its high
  // pressure shoulder is visible from behind the incoming wave.
  let meeting=smoothstep(.58,.98,spur)*smoothstep(.172,.246,rel);
  let pocket=smoothstep(.11,.75,press+.24*meeting);
  let pitch=smoothstep(.115,.223,rel)*smoothstep(.137,.399,A);
  let roll = clamp(.52*surface.breaking0 + .39*spur + .41*converge,0.,1.);
  let haze = smoothstep(.45,.85,depth)*(1.-smoothstep(4.5,5.85,depth));
  let field = (1.-smoothstep(36.*36.,44.*44.,d2)) * smoothstep(-7.,-2.,dot(dif,u_w.camFwdSide.xz))
            * (1.-smoothstep(42.,52.,abs(x))) * smoothstep(.73,.98,-tr.z)
            * (1.-smoothstep(33.,45.,abs(eye.y)))
            * (1.-smoothstep(3.1,4.,abs(frame-wave)));
  // Keep the entire flight arc clear of hulls, boulders and timber.
  // Rock heights and near-wall waves remain owned by interact().
  let barrier = sampleRockField(origin).z;
  var clear = smoothstep(.40,1.7,barrier);
  if(inPier(origin)) {
    clear*=smoothstep(.35,1.34,length(pierRadial(origin)));
  }
  var height = w.disp.y;
  if(u_w.jet.x>.5) {
    let radius=distance(u_w.jetTrack[0].xy,origin);
    clear*=smoothstep(2.45,4.58,radius);
    height+=wakeWave(wakeCoords(origin),cell).x;
  }
  let energy = haze*field*solved*pitch*clear*pocket*converge;
  var head = min(1.53,A*energy*(1.10+.61*roll+.29*ramp));
  ${deckLimit('head','origin','dir','height')}
  // The break develops as the crest shoals. A meeting short wave
  // pitches the tongue earlier. A spent lip plunges into the trough.
  let progress=smoothstep(.134,.305,rel+.101*sin(peel)+.038*sin(short)-.029*(1.-spur));
  var shear=0.;
  var impact=1.54;
  if(head>.015) {
    // Continuous wind shear per moving station. No short wavelengths
    // above the station Nyquist limit or per-vertex temporal jitter.
    shear=2.*vnoise(vec2f(1.56*x+wave*3.7,.38*p.y+.65*u_w.camPosTime.w))-1.;
    let run=1.12*(1.+.076*shear);
    // The advanced outer rim projects up to 1.008 times the landing
    // distance. Bound that excursion before testing the whole segment.
    let arc=dir*(run*1.84*head);
    let middle=origin+.5*arc;
    if(inPier(middle)){
      let r=pierRadial(middle);
      let extent=length(arc)*.5;
      let gap=length(r-dir*clamp(dot(r,dir),-extent,extent));
      head*=smoothstep(.27,.85,gap);
    }
    if (u_w.jet.x>.5) {
      let toHull=u_w.jetTrack[0].xy-origin;
      let wetGap=length(toHull-dir*clamp(dot(toHull,dir),0.,length(arc)));
      head*=smoothstep(1.75,2.55,wetGap);
    }
    if (barrier<5. && head>.04) {
      // A rock can be clear at the root but block the falling tongue.
      let rimGap=sampleRockField(origin+arc).z;
      head*=smoothstep(.12,.72,min(rimGap,sampleRockField(middle).z));
    }
    // Predict the water under the falling nose, then correct for the
    // horizontal orbit of that receiving wave. Both probes share the
    // parent surface's spectrum and current shore displacement.
    if(head>.04 && progress>0.) {
      let foot=origin+dir*(run*1.54*head);
      let d0=waterDisplacement(foot-.36*w.disp.xz,lod);
      let t0=fallTime((height-d0.y)/head);
      let nose=origin+dir*(run*t0*head);
      let d1=waterDisplacement(nose-d0.xz,lod);
      let t1=fallTime((height-d1.y)/head);
      impact=mix(impact,t1,smoothstep(.04,.27,head));
    }
  }
  let flight=mix(.66+.085*roll,impact,progress);
  let whiten=clamp(surface.breaking0*.69+.26*progress+.14*spur+.31*meeting,0.,1.);
  curlWrite[slot] = CurlStation(vec4f(origin.x,height,origin.y,head),
    vec4f(dir,flight,whiten),vec4f(p,shear,progress));
}

struct CurlVertex {
  @builtin(position) clip: vec4f,
  @location(0) pt: vec3f,
  @location(1) normal: vec3f,
  @location(2) shape: vec4f,
  @location(3) warp: vec2f,
};

@vertex
fn vs_curl(@builtin(vertex_index) vi:u32,@builtin(instance_index) wave:u32)->CurlVertex {
  let row=vi%${2*(curlSteps+1)}u;
  let column=vi/${2*(curlSteps+1)}u;
  let idx=wave*${curlColumns}u+column;
  let s=curlRead[idx];
  // Entirely collapsed cells have zero area. Clip these cells early.
  // Keep interpolants on either side of an active cell so no
  // attribute or gradient changes where the tongue tapers to nothing.
  if(s.crest.w==0.) {
    let left=idx-min(1u,column);
    let right=idx+min(1u,${curlColumns-1}u-column);
    if(curlRead[left].crest.w==0. && curlRead[right].crest.w==0.) {
      return CurlVertex(vec4f(2.,2.,2.,1.),s.crest.xyz,vec3f(0.,1.,0.),vec4f(0.),vec2f(0.));
    }
  }
  let signY=select(1.,-1.,row>${curlSteps}u);
  let u=f32(row%${curlSteps+1}u)/${curlSteps}.;
  let a=s.crest.w;
  let dir=s.travel.xy;
  let load=s.travel.w;
  let period=s.travel.z;
  let damage=s.material.w;
  let p=s.material.xy;
  // Ballistic flight in metres. The advancing crest carries the
  // sheet at celerity, gravity accelerates it down the front.
  let shear=s.material.z;
  let reach=1.12*period*(1.+.076*shear);
  let fall=1.58*period*period;
  // Begin at the measured displaced crest, not a guessed distance
  // behind it. Both faces are embedded at the same horizontal point.
  // Fast orbital flow carries the shoulder forward. The surge eases
  // away before impact, preserving both horizontal endpoints.
  let throwK=curlThrow(s,signY);
  let x=reach*u*(1.+throwK*(1.-u));
  let lift=1.85*period;
  let centre=-.113 + lift*u-fall*u*u;
  let radius=.158*(1.-u*u)*(.82+.31*load);
  // Seat the tongue inside the moving crest even where the polar
  // triangles interpolate between fast, steep wave displacements.
  // Scale this overlap by the head so spent stations still collapse.
  let m=min(1.,3.*u);
  let seat=.31*(1.-m*m*(3.-2.*m));
  let y=centre+signY*radius-seat;
  let proj=s.crest.xz+dir*(a*x);
  let h=s.crest.y+a*(y+.096*shear*u*(2.-u))-.054;
  let world=vec3f(proj.x,h,proj.y);
  // Keep the sign of dx as the lip rolls under. A slope clamped to
  // positive dx would turn the underside into a vertical planar face.
  let dx=reach*(1.+throwK*(1.-2.*u));
  let dy=lift-2.*fall*u-signY*.316*u*(.82+.31*load)+5.58*m*(1.-m)+.192*shear*(1.-u);
  let baseN=normalize(vec3f(-dir.x*dy,dx,-dir.y*dy)+vec3f(0.,1e-6,0.));
  let before=curlRead[idx-min(1u,column)];
  let after=curlRead[idx+min(1u,${curlColumns-1}u-column)];
  let transverse=curlSidePoint(after,u,signY,seat)-curlSidePoint(before,u,signY,seat);
  let across=cross(transverse,vec3f(dir.x*dx,dy,dir.y*dx));
  let crossN=across*inverseSqrt(max(.0001,dot(across,across)));
  let trust=smoothstep(.18,.65,dot(baseN,crossN))*smoothstep(.015,.14,min(before.crest.w,after.crest.w));
  let n=signY*normalize(mix(baseN,crossN,.72*trust));
  // The front accelerates as it falls. Give that part of the sheet
  // more texture length so the bubbles don't stretch into vertical bars.
  let t=u*period;
  let along=t-.59;
  let runout=(1.51*t+.58*along*along*along)*(.49+.51*a);
  let uv=vec2f(p.x+.077*p.y-.07*shear+.16*runout,.18*p.y+runout-.43*u_w.camPosTime.w);
  return CurlVertex(u_w.viewProj*vec4f(world,1.),world,n,vec4f(u,a,load,damage),uv);
}

@fragment
fn fs_curl(i:CurlVertex)->@location(0) vec4f {
  let u=i.shape.x;
  let patchSize=i.shape.y;
  let roll=i.shape.z;
  let phase=i.shape.w;
  let large=textureSample(foamPhoto,linRepSmp,i.warp*vec2f(.42,.46));
  let cells=textureSample(foamTex,linRepSmp,i.warp*vec2f(1.2,.91)+(large.ba-.5)*.24);
  // Fine cells follow the curved world surface. The projected velocity
  // over a steep face needn't match the launch-frame flow of larger foam.
  let film=vec2f(i.pt.x+.42*i.pt.y+.23*i.pt.z,.89*i.pt.y-.44*i.pt.z+.24*i.pt.x);
  let spray=textureSample(foamPhoto,linRepSmp,film*1.72+(cells.ba-.5)*.23+vec2f(.0,-.72*u_w.camPosTime.w));
  let ragged=.34*large.r+.24*large.g+.19*cells.r+.23*spray.r;
  // A torn tip transitions into an uneven line of re-entry. The physical
  // nose remains seated, while foam and impact spray take over gradually
  // along the last part of the descent instead of a straight cut edge.
  let plunge=smoothstep(.52,.91,phase);
  let seam=mix(.62,.52,plunge)+.27*ragged+.09*(spray.b-.5);
  let tear=smoothstep(seam,min(.99,seam+.245),u);
  let hide=smoothstep(.025,.155,patchSize)*(1.-tear);
  if(hide<.018) {discard;}
  let toEye=u_w.camPosTime.xyz-i.pt;
  let dist=max(length(toEye),.0001);
  let V=toEye/dist;
  let chop=.32*(cells.ba-.5)+.44*(spray.ba-.5)+.13*(large.ba-.5);
  let n=normalize(i.normal+vec3f(chop.x,0.,chop.y));
  let viewSide=smoothstep(-.28,.28,dot(V,n));
  let N=select(-n,n,dot(V,n)>=0.);
  let L=u_w.sunDirBias.xyz;
  let shade=sampleCombinedShadow(i.pt);
  let sun=u_w.sunColorFloatBias.xyz*shade;
  let sky=skyLod(vec3f(0.,1.,0.),u_w.absorptionSkyLod.w);
  let NoL=mix(max(0.,dot(-n,L)),max(0.,dot(n,L)),viewSide);
  let NoV=max(.001,dot(N,V));
  let back=pow(max(0.,dot(-V,L)),3.);
  let edge=smoothstep(.47,1.,u);
  // Air entrainment grows across the face. The still-connected root
  // transmits light between streaks of bubbles. Only the torn edge
  // approaches the opacity of fresh impact foam.
  let entrained=smoothstep(.07,.63,u+.26*(large.g-.5));
  let lace=smoothstep(.26,.74,ragged+.11*roll+.14*edge);
  let bubbles=(.22+.43*roll+.16*phase+.34*edge)*(.27+.84*entrained);
  // Capillary streaks roll over the crown before they fall with the
  // jet. A narrow broken line at grazing angles hides the smooth edge
  // where the sheet turns against the bright sky behind it.
  let crown=1.-smoothstep(.025,.22,abs(dot(V,n)));
  let white=clamp(bubbles*lace+.06*cells.g+.29*crown*entrained*lace,.025,.975);
  let F=.0204+.92*pow(1.-min(1.,NoV),5.);
  let R=reflect(-V,N);
  let hemi=sky+sun*(.14+.74*max(0.,L.y));
  let foamTint=u_w.foamTintCaustic.xyz;
  let ocean=u_w.scatterGlint.xyz;
  let scatter=mix(ocean,vec3f(dot(ocean,vec3f(.15,.66,.19))),.16);
  let thickness=(.09+.36*patchSize)*(1.-.63*edge)/max(.23,NoV);
  let transmit=exp(-u_w.absorptionSkyLod.xyz*thickness);
  // Light entering the down-facing side travels through a thin sheet
  // before being redirected by fine entrained air. The lip is a window
  // into the swell until the bubble cover closes over the falling rim.
  let rimLight = clamp(-dot(N,L)+.27,0.,1.);
  let forward = (rimLight+.49*back)*(1.-white);
  let subsurface = scatter*vec3f(.96,1.39,1.04)*hemi*(1.38+.58*roll+1.01*back)
                 + sun*transmit*vec3f(.018,.138,.103)*forward;
  let viewW=mix(.72,1.,viewSide);
  let aerial=skyLod(R,.64+2.24*white);
  var reflection=mix(scatter*hemi,aerial,smoothstep(-.16,.13,R.y));
  if(u_w.underFlags.w>.5 && R.y>-.1) {
    let ray=i.pt-vec3f(u_w.camPosTime.x,-u_w.camPosTime.y,u_w.camPosTime.z)+R*4.;
    let mirror=u_w.reflMatrix*vec4f(ray,0.);
    let uv=mirror.xy/max(.01,mirror.w);
    let d=abs(uv-.5);
    let usable=1.-smoothstep(.39,.50,max(d.x,d.y));
    if(usable>.001 && mirror.w>.01) {
      let terrain=textureSampleLevel(reflTex,linClampSmp,uv,1.22+2.7*white);
      reflection=mix(reflection,terrain.rgb,usable*terrain.a);
    }
  }
  let lobe=pow(max(0.,dot(R,L)),mix(260.,59.,white));
  let sheen=reflection*F+sun*lobe*(1.8+2.*back);
  let base = subsurface*transmit*(1.-F)+sheen;
  let albedo=mix(foamTint,vec3f(.935,.954,.965),.74*white);
  let billow=albedo*(sky*.86+sun*(.18+.76*NoL+.33*back))*(.55+.49*cells.g+.39*spray.g);
  var colour=mix(base,billow,white)*viewW;
  let fog=marineMist(dist,u_w.opticsParams.w);
  colour=mix(colour,marineLight(-V,L,u_w.sunColorFloatBias.xyz,sky),fog);
  // The underlying displaced surface contributes transmitted light.
  // Keep its original wet/dry classification in the HDR alpha channel.
  // A transmitted ray bends into water. The unbent camera ray can miss
  // the sea entirely at the silhouette, and would reveal dry beach or
  // sky through the wave. Reject those receivers and retain the
  // Beer-filtered in-scattering above. Wet receivers still transmit.
  let res=u_w.resolutionNearFar;
  let raw=sampleSceneDepthRZ(i.clip.xy/res.xy,vec2i(res.xy));
  let depth=linearDepthRZ(raw,res.z,res.w);
  let hitY=u_w.camPosTime.y-V.y*depth/max(.05,dot(-V,u_w.camFwdSide.xyz));
  let submerged=select(0.,1.-smoothstep(-.68,-.09,hitY),raw>1e-6);
  let scattered=1.-exp(-thickness*(2.67+3.5*white+1.04*roll-1.75*edge));
  // Merge the wet root into the parent crest without unmasking sand.
  let wetOpacity=min(.985,.23+.76*scattered+.16*F)*mix(.08,1.,smoothstep(.07,.37,u));
  let opacity=hide*mix(1.,wetOpacity,submerged);
  return vec4f(colour,opacity);
}
`;

const create=`
    const write = device.createBindGroupLayout({entries:[{binding:12,visibility:GPUShaderStage.COMPUTE,buffer:{type:'storage'}}]});
    const read = device.createBindGroupLayout({entries:[{binding:0,visibility:GPUShaderStage.VERTEX,buffer:{type:'read-only-storage'}}]});
    this.curlBuffer=device.createBuffer({label:'Plunging breaker stations',size:${curlColumns*curlCycles*48},usage:GPUBufferUsage.STORAGE});
    this.curlWrite=device.createBindGroup({layout:write,entries:[{binding:12,resource:{buffer:this.curlBuffer}}]});
    this.curlRead=device.createBindGroup({layout:read,entries:[{binding:0,resource:{buffer:this.curlBuffer}}]});
    // The spray draw consumes exactly the stations solved for this frame.
    this.sheet=shore.breakerSheet={read,group:this.curlRead,enabled:false,first:0,end:0};
    this.curlTiles=(${curlTiles.toString()})(shore);
    this.curlSolve=device.createComputePipeline({
      layout:device.createPipelineLayout({bindGroupLayouts:[bgl0,write]}),
      compute:{module:mod,entryPoint:'cs_curl'}
    });
    this.curlScene=device.createRenderPipeline({
      layout:device.createPipelineLayout({bindGroupLayouts:[bgl0,this.bgl1,read]}),
      vertex:{module:mod,entryPoint:'vs_curl'},
      fragment:{module:mod,entryPoint:'fs_curl',targets:[{format:'rgba16float',blend:{
        color:{srcFactor:'src-alpha',dstFactor:'one-minus-src-alpha',operation:'add'},
        alpha:{srcFactor:'zero',dstFactor:'one',operation:'add'}
      }}]},
      primitive:{topology:'triangle-list',cullMode:'back'},
      depthStencil:{format:'depth32float',depthWriteEnabled:true,depthCompare:'greater-equal'},
      multisample:{count:1}
    });
    const indices=(${foldIndices.toString()})(${curlColumns},${curlSteps});
    this.curlIndex=device.createBuffer({label:'Plunging breaker fold',size:indices.byteLength,usage:GPUBufferUsage.INDEX|GPUBufferUsage.COPY_DST});
    device.queue.writeBuffer(this.curlIndex,0,indices);
    this.curlCount=indices.length;
    this.curlActive=false;
`;
const methods=`
  updateCurl(cp,eye,fwd,time) {
    this.curlActive=this.params.shoreWave[0]>.2 && this.params.debug===0 && Math.abs(eye[0])<101 && eye[2]>82 && eye[2]<285 && Math.abs(eye[1])<46;
    if(this.curlActive) {
      selectCurlRange(this.sheet,this.curlTiles,eye,fwd,time,this.params.shoreWave,${curlCycles});
      this.curlActive=this.sheet.end>this.sheet.first;
    }
    this.sheet.enabled=this.curlActive;
    if(!this.curlActive)return;
    cp.setPipeline(this.curlSolve);
    cp.setBindGroup(0,this.bg0[this.ocean.parity]);
    cp.setBindGroup(1,this.curlWrite);
    cp.dispatchWorkgroups(${curlColumns/64},this.sheet.end);
  }

  drawCurl(pass) {
    if(!this.curlActive)return;
    pass.setPipeline(this.curlScene);
    pass.setBindGroup(2,this.curlRead);
    pass.setIndexBuffer(this.curlIndex,'uint16');
    pass.drawIndexed(this.curlCount,this.sheet.end-this.sheet.first,0,0,this.sheet.first);
  }
`;

export function transform(source,id){
  if(id!=='water/OceanSurface.js'&&id!=='main.js')return source;
  let code=source.replaceAll('\r\n','\n');
  const edit=(a,b)=>{
    if(code.split(a).length!==2)throw Error('Check breaker hook '+id+' near '+a.slice(0,68));
    code=code.replace(a,()=>b);
  };
  if(id==='main.js'){
    const after='coastMemory.encode(cp, elapsed, _activeCam);';
    edit(after,after+'\n        surface.updateCurl(cp,_activeCam.eye,_activeCam.forward,elapsed);');
    return code;
  }
  const end='return vec4f(col, 2.0);\n}';
  edit(end,end+'\n'+shader);
  const g0=code.slice(code.indexOf('    const bgl0 ='),code.indexOf('    this.bgl1 ='));
  edit(g0,g0.replaceAll('visibility: GPUShaderStage.VERTEX', 'visibility: GPUShaderStage.COMPUTE | GPUShaderStage.VERTEX'));
  edit('    const makeSurface =',create+'    const makeSurface =');
  edit('  getGridParams(camY) {',methods+'\n  getGridParams(camY) {');
  code+='\nconst selectCurlRange='+curlRange.toString()+';\n';
  if (code.includes('// afterPolarGrid')) {
    code=code.replaceAll('// afterPolarGrid','this.drawCurl(renderPass);');
  } else {
    edit('      renderPass.drawIndexed(grid.count);','      renderPass.drawIndexed(grid.count);\n      this.drawCurl(renderPass);');
    edit('      if (count) renderPass.drawIndexed(count, 1, s.firstIndex);\n    }',
         '      if (count) renderPass.drawIndexed(count, 1, s.firstIndex);\n    }\n    this.drawCurl(renderPass);');
  }
  edit('    for (const g of this.grids) {','    this.curlBuffer.destroy(); this.curlIndex.destroy();\n    for (const g of this.grids) {');
  return code;
}
