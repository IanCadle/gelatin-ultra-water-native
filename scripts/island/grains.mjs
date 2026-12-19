// Close coastal ground only. The macroscopic terrain provides coverage of
// each beach triangle. Its fragment shader intersects the embedded mineral
// solids before writing colour and reverse-Z depth in the same opaque draw.
const solids = `
struct SandCrossing {
  height: f32,         // perpendicular clearance in units of one cell
  gradient: vec3f,     // xz in cell axes, y along the triangle normal
  tint: f32,
  facet: f32,
}
struct SandDepth {
  @location(0) color: vec4f,
  @builtin(frag_depth) depth: f32,
}

// Aperiodic seeds are fixed to the beach. Separate the upper and lower
// words so each point of a grain, its shadow, and both eyes see one solid.
fn mineralSeed(id:vec2i)->vec4u {
  let k=bitcast<vec2u>(id);
  let seed=(k.x*0x9e3779b9u)^(k.y*0x63d83595u);
  var h=vec4u(seed)+vec4u(11u,103u,251u,677u);
  h=(h^(h>>vec4u(16u)))*0x7feb352du;
  h=(h^(h>>vec4u(15u)))*0x846ca68bu;
  return h^(h>>vec4u(16u));
}

// Endpoints of the ray are on the coarse triangle at y=0 and above
// all grains at y=.46. Each mineral is a rotated ellipsoid clipped by
// an inclined plane of cleavage. At most .66 radius + .23/.51 travel
// fits inside the .12 centre inset of the nine-cell neighbourhood.
fn intersectSand(base:vec2f, slope:vec2f, floorHeight:f32)->SandCrossing {
  let midpoint=base+.23*slope;
  // Conservative support of the entire ray segment in either axis.
  // Ignore rows and slots that cannot contain a centre even for the
  // roundest 0.66-radius grain. Include the 0.12 inset in each cell.
  // On sun rays the near hit is already known. Below this floor no
  // blocker can affect the shadow. Above the highest possible centre
  // the sphere shrinks monotonically, tightening the search further.
  let cap=max(0.,floorHeight-.055)*2.5;
  let radius=.66*sqrt(max(0.,1.-cap*cap));
  // The extreme horizontal radius and the highest point cannot occur
  // together. Project the largest ellipsoid onto each ray-normal axis
  // to trim the far side as well, including at oblique camera angles.
  let travel=abs(slope);
  let projection=sqrt(vec2f(.66*.66)+(.40*.40)*travel*travel);
  let ahead=min(radius+.46*travel,projection+.055*travel);
  let behind=radius-floorHeight*travel;
  let extent=.5*(ahead+behind)-.12;
  let shift=.5*sign(slope)*(ahead-behind);
  let floorY=floor(midpoint.y);
  let yy=(base.y-floorY)+shift.y;
  let slope2=dot(slope,slope);
  var best=SandCrossing(floorHeight,vec3f(0.,1.,0.),.5,0.);
  let lastRow=select(0,1,yy+extent.y>=1.);
  for(var j=select(0,-1,yy<=extent.y);j<=lastRow;j++){
    // Dislocate adjacent rows by an irrational fraction of the pitch.
    // Search each row about its own origin, including for the sun ray.
    let row=floorY+f32(j);
    let phase=fract(.381966*row);
    let slot=floor(midpoint.x-phase);
    let local=base-vec2f(slot+phase,row);
    let xx=local.x+shift.x;
    let lastSlot=select(0,1,xx+extent.x>=1.);
    for(var k=select(0,-1,xx<=extent.x);k<=lastSlot;k++){
      let key=mineralSeed(vec2i(i32(slot)+k,i32(row)));
      let d=vec4f(key>>vec4u(16u))*(1./65536.);
      let s=vec4f(key&vec4u(65535u))*(1./65536.);
      let delta=local-(vec2f(f32(k),0.)+.12+.76*d.xy);
      let major=.22+.44*d.z;
      let squash=.57+.43*d.w;
      let lift=.11+.29*s.z;
      let centre=.11*(s.w-.5);
      // Evaluate the same rotated ellipsoid as a rank-one quadratic.
      // Clear the common major-axis denominator. The remaining horizontal
      // correction is a single projection on the shorter axis.
      let axis=s.xy-vec2f(.50001);
      let axis2=dot(axis,axis);
      let sq=squash*squash;
      let extra=(1.-sq)/(sq*axis2);
      let onAxis=dot(delta,axis);
      let across=dot(slope,axis);
      let major2=major*major;
      let vertical=major2/(lift*lift);
      let a=slope2+extra*across*across+vertical;
      let b=dot(slope,delta)+extra*across*onAxis-vertical*centre;
      let radial=dot(delta,delta)+extra*onAxis*onAxis+vertical*centre*centre-major2;
      let disc=b*b-a*radial;
      if(disc<=0.) { continue; }
      let root=sqrt(disc);
      if(root<=b+best.height*a) { continue; }
      // Clip the near sphere intersection to the flat face. The lower
      // endpoint rejects a plane entirely beyond the back of the grain.
      let tilt=(.13+.31*s.x)*inverseSqrt(axis2);
      let plane=axis*tilt;
      let denom=1.+tilt*across;
      let intercept=centre+lift*(.54+.79*s.y)-tilt*onAxis;
      // The largest slope is 1/.51 and the steepest tilt .44. Thus
      // denom is positive and the clip can use one interval test.
      let near=(root-b)/a;
      let bevel=near*denom>intercept;
      let t=select(near,intercept/denom,bevel);
      if(t<=best.height || t*a<=-b-root){continue;}
      let sides=delta+t*slope+axis*(extra*(onAxis+t*across));
      let smoothSide=vec3f(sides.x,(t-centre)*vertical,sides.y);
      let facet=vec3f(plane.x,1.,plane.y);
      let tint=f32((key.x>>8u)&255u)*(1./255.);
      best=SandCrossing(t,select(smoothSide,facet,bevel),tint,select(0.,1.,bevel));
    }
  }
  return best;
}

// Project the displacement, avoiding a second subtraction of the large
// world origin. At a fragment, clip.w is already reciprocal clip W.
fn mineralZ(clip:vec4f, shift:vec3f)->f32 {
  let delta=u_w.viewProj*vec4f(shift,0.);
  return clamp((clip.z+delta.z*clip.w)/(1.+delta.w*clip.w),0.,1.);
}
`;

const coverage = `
            let view=camPos-i.wPos;
            let eye=normalize(view);
            let cosine=dot(eye,grainPlane);
            let resolved=select(0.,detail*smoothstep(.51,.66,cosine)
                          *(1.-smoothstep(.00034,.00094,radius))
                          *(1.-smoothstep(.47,.72,length(view))),solidSand);
`;
const hit = `
              if(resolved>0.){
                // Pitch in metres. Retain the fine sediment between
                // larger quartz, basalt and shell grains.
                let pitch=.00119;
                let axes=mat2x2f(vec2f(.8,.6),vec2f(-.6,.8));
                let start=(axes*p)/pitch;
                let slope=(axes*eye.xz)/cosine;
                let grain=intersectSand(start,slope,0.);
                let height=grain.height;
                let occupation=resolved*smoothstep(.008,.101,height);
                let offset=eye*(pitch*height*resolved/cosine);
                depthOut=mineralZ(i.clip,offset);
                // Trace from the same surface point along the sun. The
                // supporting plane is the common ray origin for both
                // intersections. This also shades the exposed gaps.
                let lightCos=dot(grainPlane,sunDir);
                let light=(axes*sunDir.xz)/max(.51,lightCos);
                var shade=0.;
                if(grainShadow!=0. && lightCos>.51 && height<.427){
                  let shadowHit=intersectSand(start+(slope-light)*height,light,height+.027);
                  shade=smoothstep(.028,.23,shadowHit.height-height)
                         *smoothstep(.51,.65,lightCos);
                }
                let side=transpose(axes)*grain.gradient.xz;
                let gn=normalize(vec3f(side.x,0.,side.y)+grainPlane*grain.gradient.y);
                let dark=1.-smoothstep(.018,.077,grain.tint);
                let pale=smoothstep(.76,.97,grain.tint);
                let amber=smoothstep(.1,.23,grain.tint)*(1.-smoothstep(.24,.43,grain.tint));
                let shell=clamp(.80+.39*grain.tint-.47*dark+.20*pale,.29,1.38);
                // Millimetre contacts receive sky even under occlusion.
                // Use a softened normal for scattering through the grain
                // while the geometrical normal retains its outline.
                let crystal=normalize(gn+grainPlane*(.46-.28*grain.facet));
                let litTip=smoothstep(.03,.37,height);
                let stain=vec3f(1.)+vec3f(.13,-.075,-.17)*amber+vec3f(-.10,.041,.18)*dark;
                let mineralBase=min(vec3f(.96),coarseSand*shell*stain+vec3f(.07,.10,.15)*pale);
                let exposedGrain=occupation*(.90-.10*wash);
                albedo=mix(albedo,mineralBase,exposedGrain);
                N=normalize(mix(N,crystal,exposedGrain));
                // Only a subset of fresh cleavage planes reflect a clear
                // highlight. Broaden their lobe with the projected texel
                // footprint so a receding glint cannot become a firefly.
                let polished=grain.facet*smoothstep(.33,.80,grain.tint);
                let blur=smoothstep(.00013,.00069,radius);
                let crystalRough=.61-.14*pale-.084*wash;
                rough=mix(rough,mix(crystalRough,.194+.25*blur,polished),exposedGrain);
                grainSun=mix(grainSun,1.-(.75-.19*wash)*shade,resolved);
                grainSky=mix(grainSky,.69+.31*litTip,resolved);
                // Raised grains dry first. Recesses stay filled with water
                // between waves, yielding a fragmented glancing reflection.
                settling+=.55*resolved*(.14-height);
                grainPeak=max(grainPeak,resolved*litTip);
                let rim=1.-abs(dot(gn,eye));
                albedo+=exposedGrain*pale*rim*rim*vec3f(.086,.071,.049);
              }
`;

export function transform(code,id) {
  if(id!=='scene/terrain.js')return code;
  const edit=(at,next)=>{
    if(code.split(at).length!==2)throw Error('Check web mineral depth near '+at);
    code=code.replace(at,()=>next);
  };
  // Only the near pipeline writes fragment depth. Keep early depth
  // rejection for the normal tour, reflected camera and distant seabed.
  edit('@fragment\nfn fs_terrain(i: TerOut) -> @location(0) vec4f {',solids+`
@fragment
fn fs_terrain(i: TerOut) -> @location(0) vec4f {
  return shadeTerrain(i,false).color;
}
@fragment
fn fs_grains(i: TerOut) -> SandDepth {
  return shadeTerrain(i,true);
}
fn shadeTerrain(i: TerOut,solidSand:bool) -> SandDepth {
  var depthOut=i.clip.z;
`);
  for(const value of [
    'valleyLight(i, Ng, camPos, isRefl)',
    'vec4f(albedo * irradiance * exp(-absorption * path), 1.0)',
    'vec4f(bed * (sky * (.9*coveLight(i.wPos.xz,fwXZ)) + light), 1.0)',
    'vec4f(max(outgoing, vec3f(0.0)), 1.0)',
  ])edit('return '+value+';','return SandDepth('+value+',depthOut);');
  edit('  let filmDy = dpdy(i.wPos.xz);',`  let filmDy = dpdy(i.wPos.xz);
  let grainPlane=normalize(cross(dpdy(i.wPos),dpdx(i.wPos)));`);
  edit('albedo=mix(albedo,matrixTone,.48*gritResolvePx);',`albedo=mix(albedo,matrixTone,.48*gritResolvePx);
            let coarseSand=albedo;`+coverage);
  // Where the analytical grain completely replaces the fine-bed
  // illumination, its sun ray is the only contributing shadow trace.
  code=code.replaceAll('if(grainShadow!=0.){','if(grainShadow!=0. && resolved<1.){');
  edit('            settling-=.32*lift;', '            settling-=.32*lift;'+hit);
  edit('coastMirror = false, submerged = false) {','coastMirror = false, submerged = false, grains = false) {');
  edit('const key = (submerged ? 16384 : 0)', 'const key = (grains ? 32768 : 0) + (submerged ? 16384 : 0)');
  edit("entryPoint: 'fs_terrain', constants:", "entryPoint: grains ? 'fs_grains' : 'fs_terrain', constants:");
  edit('    this.getPipeline(msaa, false, 0, true, false, true);',`    this.getPipeline(msaa, false, 0, true, false, true);
    this.getPipeline(msaa, false, 0, true, false, false, true);
    this.getPipeline(1, false, 0, true, false, false, true);`);
  edit('const sand = this.getPipeline(msaa, false, 0, !aboveOnly, aboveOnly);',`const close = !aboveOnly && eye && eye[1] > -.21 && eye[1] < 6 &&
        eye[1]-this.heightAt(eye[0],eye[2]) < .87;
      const sand = this.getPipeline(msaa, false, 0, !aboveOnly, aboveOnly, false, close);`);
  return code;
}
